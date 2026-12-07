import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../..');
const TSC_BIN = path.join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

interface NativeProbeCase {
  status: number;
  allow?: string | null;
  body: {
    ok: boolean;
    errorCode?: string;
    fallbackAvailable?: boolean;
  };
}

interface NativeProbeResult {
  nodeVersion: string;
  capabilityCount: number;
  decisionCount: number;
  promptLength: number;
  schemaType: string;
  fetchCalls: number;
  cases: Record<string, NativeProbeCase>;
}

describe('Native Node ESM serverless startup regression check', () => {
  it(
    'compiles api/map-request.ts dependency graph, loads registry.json, and handles negative cases in native Node without Vite/Vitest',
    () => {
      const cacheRoot = path.join(REPO_ROOT, 'node_modules', '.cache');
      fs.mkdirSync(cacheRoot, { recursive: true });
      const outDir = fs.mkdtempSync(path.join(cacheRoot, 'native-esm-'));

      try {
        execFileSync(
          process.execPath,
          [
            TSC_BIN,
            '--outDir',
            outDir,
            '--rootDir',
            REPO_ROOT,
            '--module',
            'ESNext',
            '--moduleResolution',
            'bundler',
            '--target',
            'ES2022',
            '--strict',
            '--resolveJsonModule',
            '--esModuleInterop',
            '--skipLibCheck',
            '--noEmit',
            'false',
            path.join(REPO_ROOT, 'api', 'map-request.ts'),
          ],
          { cwd: REPO_ROOT, encoding: 'utf8' }
        );

        fs.writeFileSync(
          path.join(outDir, 'package.json'),
          JSON.stringify({ type: 'module' }),
          'utf8'
        );

        const entryUrl = pathToFileURL(
          path.join(outDir, 'api', 'map-request.js')
        ).href;
        const promptUrl = pathToFileURL(
          path.join(outDir, 'api', '_lib', 'prompt.js')
        ).href;
        const schemaUrl = pathToFileURL(
          path.join(outDir, 'api', '_lib', 'schema.js')
        ).href;
        const registryUrl = pathToFileURL(
          path.join(outDir, 'src', 'engine', 'registry.js')
        ).href;

        const runnerPath = path.join(outDir, 'verify-native-esm.mjs');
        fs.writeFileSync(
          runnerPath,
          `
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  throw new Error('Unexpected outbound fetch during native ESM negative check');
};

const { handleMapRequest } = await import(${JSON.stringify(entryUrl)});
const { buildSemanticMappingPrompt } = await import(${JSON.stringify(promptUrl)});
const { getGeminiMappingResponseSchema } = await import(${JSON.stringify(schemaUrl)});
const { CAPABILITY_IDS, REGISTRY } = await import(${JSON.stringify(registryUrl)});

const endpoint = 'https://example.test/api/map-request';
const runCase = async (req) => {
  const res = await handleMapRequest(req);
  return {
    status: res.status,
    allow: res.headers.get('allow'),
    body: await res.json(),
  };
};

const cases = {
  methodNotAllowed: await runCase(new Request(endpoint, { method: 'GET' })),
  consentRequired: await runCase(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestText: 'Build website', consentGiven: false }),
    })
  ),
  invalidJson: await runCase(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    })
  ),
  unsupportedMediaType: await runCase(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ requestText: 'Build website', consentGiven: false }),
    })
  ),
  emptyRequest: await runCase(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestText: '   ', consentGiven: true }),
    })
  ),
  payloadTooLarge: await runCase(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestText: 'a'.repeat(8001), consentGiven: true }),
    })
  ),
};

const prompt = buildSemanticMappingPrompt();
const schema = getGeminiMappingResponseSchema();

console.log(
  JSON.stringify({
    nodeVersion: process.version,
    capabilityCount: CAPABILITY_IDS.length,
    decisionCount: REGISTRY.decisions.length,
    promptLength: prompt.length,
    schemaType: String(schema.type),
    fetchCalls,
    cases,
  })
);
`,
          'utf8'
        );

        const childEnv = { ...process.env };
        delete childEnv.GEMINI_API_KEY;
        delete childEnv.GEMINI_MODEL;

        const stdout = execFileSync(process.execPath, [runnerPath], {
          cwd: outDir,
          env: childEnv,
          encoding: 'utf8',
        });

        const result = JSON.parse(stdout) as NativeProbeResult;
        expect(result.capabilityCount).toBe(8);
        expect(result.decisionCount).toBeGreaterThan(0);
        expect(result.promptLength).toBeGreaterThan(100);
        expect(result.schemaType).toBe('object');
        expect(result.fetchCalls).toBe(0);

        expect(result.cases.methodNotAllowed).toMatchObject({
          status: 405,
          allow: 'POST',
          body: {
            ok: false,
            errorCode: 'METHOD_NOT_ALLOWED',
            fallbackAvailable: true,
          },
        });
        expect(result.cases.consentRequired).toMatchObject({
          status: 400,
          body: {
            ok: false,
            errorCode: 'CONSENT_REQUIRED',
            fallbackAvailable: true,
          },
        });
        expect(result.cases.invalidJson).toMatchObject({
          status: 400,
          body: {
            ok: false,
            errorCode: 'INVALID_JSON',
            fallbackAvailable: true,
          },
        });
        expect(result.cases.unsupportedMediaType).toMatchObject({
          status: 415,
          body: {
            ok: false,
            errorCode: 'UNSUPPORTED_MEDIA_TYPE',
            fallbackAvailable: true,
          },
        });
        expect(result.cases.emptyRequest).toMatchObject({
          status: 400,
          body: {
            ok: false,
            errorCode: 'INVALID_REQUEST',
            fallbackAvailable: true,
          },
        });
        expect(result.cases.payloadTooLarge).toMatchObject({
          status: 413,
          body: {
            ok: false,
            errorCode: 'PAYLOAD_TOO_LARGE',
            fallbackAvailable: true,
          },
        });
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    },
    30_000
  );
});

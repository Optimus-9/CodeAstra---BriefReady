import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SemanticMappingCandidate } from '../../src/types/brief';
import { LlmAdapterError, type LlmAdapterErrorCode } from '../_lib/llmAdapter';
import { MAX_REQUEST_BODY_BYTES, MAX_REQUEST_TEXT_LENGTH } from '../_lib/requestValidation';
import { handleMapRequest } from '../map-request';

const ENDPOINT_URL = 'https://example.test/api/map-request';

function makeValidMapping(
  overrides?: Partial<SemanticMappingCandidate>
): SemanticMappingCandidate {
  return {
    goal: 'Build a salon booking website',
    capabilities: [
      {
        id: 'display_catalog',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'salon website',
        confidence: 'high',
      },
    ],
    explicitItems: [
      {
        field: 'project_goal',
        value: 'Build a salon booking website',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        quote: 'Build a salon booking website',
        reason: 'Explicit project objective.',
      },
    ],
    vagueTerms: [],
    unmappedCandidates: [],
    ...overrides,
  };
}

function makePostRequest(
  body: unknown,
  contentType: string | null = 'application/json'
): Request {
  const headers = new Headers();
  if (contentType !== null) {
    headers.set('Content-Type', contentType);
  }
  return new Request(ENDPOINT_URL, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/map-request handler', () => {
  it('returns HTTP 200 with { ok: true, mapping }, JSON headers, no-store, and zero internal metadata', async () => {
    const originalText = '  Build a salon website\nwith live reservations.  ';
    const mapping = makeValidMapping();
    const callLlm = vi.fn().mockResolvedValueOnce({
      output: mapping,
      model: 'gemini-3.1-flash-lite',
      latencyMs: 1234,
      usage: { promptTokens: 500, completionTokens: 120, totalTokens: 620 },
    });

    const response = await handleMapRequest(
      makePostRequest({ requestText: originalText, consentGiven: true }),
      { callLlm }
    );

    expect(callLlm).toHaveBeenCalledTimes(1);
    const llmCallArg = callLlm.mock.calls[0]?.[0];
    expect(llmCallArg.requestText).toBe(originalText);
    expect(llmCallArg.systemInstruction).not.toContain(originalText);
    expect(llmCallArg.responseJsonSchema).toBeTypeOf('object');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'application/json; charset=utf-8'
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');

    const rawJson = await response.text();
    expect(rawJson).not.toContain('gemini-3.1-flash-lite');
    expect(rawJson).not.toContain('latencyMs');
    expect(rawJson).not.toContain('promptTokens');

    expect(JSON.parse(rawJson)).toEqual({
      ok: true,
      mapping,
    });
  });

  it('rejects invalid requests before any provider call', async () => {
    const callLlm = vi.fn();

    const invalidCases: Array<{
      req: Request;
      expectedStatus: number;
      expectedCode: string;
      expectedAllow?: string;
    }> = [
      {
        req: new Request(ENDPOINT_URL, { method: 'GET' }),
        expectedStatus: 405,
        expectedCode: 'METHOD_NOT_ALLOWED',
        expectedAllow: 'POST',
      },
      {
        req: new Request(ENDPOINT_URL, { method: 'DELETE' }),
        expectedStatus: 405,
        expectedCode: 'METHOD_NOT_ALLOWED',
        expectedAllow: 'POST',
      },
      {
        req: makePostRequest({ requestText: 'Build a site' }),
        expectedStatus: 400,
        expectedCode: 'CONSENT_REQUIRED',
      },
      {
        req: makePostRequest({
          requestText: 'Build a site',
          consentGiven: false,
        }),
        expectedStatus: 400,
        expectedCode: 'CONSENT_REQUIRED',
      },
      {
        req: makePostRequest('{malformed-json'),
        expectedStatus: 400,
        expectedCode: 'INVALID_JSON',
      },
      {
        req: makePostRequest(
          { requestText: 'Build a site', consentGiven: true },
          'text/plain'
        ),
        expectedStatus: 415,
        expectedCode: 'UNSUPPORTED_MEDIA_TYPE',
      },
      {
        req: makePostRequest({ requestText: '   \n\t  ', consentGiven: true }),
        expectedStatus: 400,
        expectedCode: 'INVALID_REQUEST',
      },
      {
        req: makePostRequest({
          requestText: 'a'.repeat(MAX_REQUEST_TEXT_LENGTH + 1),
          consentGiven: true,
        }),
        expectedStatus: 413,
        expectedCode: 'PAYLOAD_TOO_LARGE',
      },
      {
        req: makePostRequest({
          requestText: 'Build a site',
          consentGiven: true,
          padding: 'x'.repeat(MAX_REQUEST_BODY_BYTES),
        }),
        expectedStatus: 413,
        expectedCode: 'PAYLOAD_TOO_LARGE',
      },
    ];

    for (const testCase of invalidCases) {
      const res = await handleMapRequest(testCase.req, { callLlm });
      expect(res.status).toBe(testCase.expectedStatus);
      expect(res.headers.get('Content-Type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      if (testCase.expectedAllow) {
        expect(res.headers.get('Allow')).toBe(testCase.expectedAllow);
      }

      const body = await res.json();
      expect(body).toMatchObject({
        ok: false,
        errorCode: testCase.expectedCode,
        fallbackAvailable: true,
      });
    }

    expect(callLlm).not.toHaveBeenCalled();
  });

  it('returns HTTP 502 INVALID_MODEL_OUTPUT when model output fails schema or includes unknown fields, with no retries', async () => {
    const invalidOutputs: unknown[] = [
      { goal: 'Missing arrays' },
      {
        ...makeValidMapping(),
        unexpectedField: 'should be rejected by strict schema',
      },
      {
        ...makeValidMapping(),
        capabilities: [
          {
            id: 'not_a_capability',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'site',
            confidence: 'high',
          },
        ],
      },
    ];

    for (const invalidOutput of invalidOutputs) {
      const callLlm = vi.fn().mockResolvedValueOnce({
        output: invalidOutput,
        model: 'gemini-3.1-flash-lite',
        latencyMs: 250,
      });

      const res = await handleMapRequest(
        makePostRequest({
          requestText: 'Build a website',
          consentGiven: true,
        }),
        { callLlm }
      );

      expect(callLlm).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(502);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const raw = await res.text();
      expect(raw).not.toContain('should be rejected by strict schema');
      expect(JSON.parse(raw)).toMatchObject({
        ok: false,
        errorCode: 'INVALID_MODEL_OUTPUT',
        fallbackAvailable: true,
      });
    }
  });

  it('maps every LlmAdapterError category and unknown errors to sanitized responses without leaking secrets', async () => {
    const expectedStatuses: Record<LlmAdapterErrorCode, number> = {
      RATE_LIMITED: 429,
      TIMEOUT: 504,
      NETWORK_ERROR: 502,
      PROVIDER_ERROR: 502,
      INVALID_MODEL_OUTPUT: 502,
      MODEL_BLOCKED: 422,
      CONFIGURATION_ERROR: 500,
    };

    const secretSentinel =
      'AIzaSecretKey999 rawRequest="Build site" providerTrace=stack';

    for (const [code, status] of Object.entries(expectedStatuses) as Array<
      [LlmAdapterErrorCode, number]
    >) {
      const callLlm = vi
        .fn()
        .mockRejectedValueOnce(new LlmAdapterError(code, secretSentinel));

      const res = await handleMapRequest(
        makePostRequest({ requestText: 'Build a site', consentGiven: true }),
        { callLlm }
      );

      expect(callLlm).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(status);
      expect(res.headers.get('Content-Type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');

      const raw = await res.text();
      expect(raw).not.toContain('AIzaSecretKey999');
      expect(raw).not.toContain('rawRequest');
      expect(raw).not.toContain('providerTrace');

      expect(JSON.parse(raw)).toMatchObject({
        ok: false,
        errorCode: code,
        fallbackAvailable: true,
      });
    }

    const unexpectedCallLlm = vi
      .fn()
      .mockRejectedValueOnce(new Error(secretSentinel));
    const internalRes = await handleMapRequest(
      makePostRequest({ requestText: 'Build a site', consentGiven: true }),
      { callLlm: unexpectedCallLlm }
    );
    expect(internalRes.status).toBe(500);
    const internalRaw = await internalRes.text();
    expect(internalRaw).not.toContain('AIzaSecretKey999');
    expect(JSON.parse(internalRaw)).toEqual({
      ok: false,
      errorCode: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred. Please use Manual Mode.',
      fallbackAvailable: true,
    });
  });

  it('keeps only map-request.ts as an un-underscored Vercel serverless route inside api/', () => {
    const apiRoot = path.resolve(process.cwd(), 'api');
    const entries = fs.readdirSync(apiRoot, { withFileTypes: true });
    const publicEndpoints = entries
      .filter((entry) => !entry.name.startsWith('_'))
      .map((entry) => entry.name);

    expect(publicEndpoints).toEqual(['map-request.ts']);
  });
});

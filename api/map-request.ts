import { semanticMappingSchema } from '../src/shared/mappingSchema.js';
import type { SemanticMappingCandidate } from '../src/types/brief.js';
import {
  DEFAULT_MAX_CONCURRENT_GENERATIONS,
  createConcurrencyGuard,
  type ConcurrencyGuard,
} from './_lib/concurrencyGuard.js';
import {
  createJsonHeaders,
  toErrorResponse,
} from './_lib/httpErrors.js';
import {
  LlmAdapterError,
  generateStructuredJson,
} from './_lib/llmAdapter.js';
import { buildSemanticMappingPrompt } from './_lib/prompt.js';
import { getGeminiMappingResponseSchema } from './_lib/schema.js';
import { validateMapRequest } from './_lib/requestValidation.js';
import { normalizeSemanticMappingProposal } from './_lib/semanticNormalizer.js';

export interface MapRequestSuccessBody {
  ok: true;
  mapping: SemanticMappingCandidate;
}

export interface MapRequestDependencies {
  validateRequest?: typeof validateMapRequest;
  getSystemInstruction?: typeof buildSemanticMappingPrompt;
  getResponseSchema?: typeof getGeminiMappingResponseSchema;
  callLlm?: typeof generateStructuredJson;
  normalizeMapping?: typeof normalizeSemanticMappingProposal;
  concurrencyGuard?: ConcurrencyGuard;
}

const defaultConcurrencyGuard = createConcurrencyGuard(
  DEFAULT_MAX_CONCURRENT_GENERATIONS
);

/**
 * Handles `POST /api/map-request` using Web Standard `Request`/`Response`:
 * validates input first, enforces a per-instance in-flight concurrency cap
 * without queueing, invokes Gemini once with structured JSON output, validates
 * and conservatively normalizes the returned structure against the canonical
 * Zod schema, and returns sanitized JSON envelopes with `Cache-Control: no-store`.
 */
export async function handleMapRequest(
  request: Request,
  deps?: MapRequestDependencies
): Promise<Response> {
  try {
    const validate = deps?.validateRequest ?? validateMapRequest;
    const validated = await validate(request);

    const guard = deps?.concurrencyGuard ?? defaultConcurrencyGuard;
    const releaseSlot = guard.tryAcquire();
    if (!releaseSlot) {
      throw new LlmAdapterError(
        'RATE_LIMITED',
        'Server instance concurrency cap reached. Please retry briefly or use Manual Mode.',
        { failureStage: 'concurrency_limit' }
      );
    }

    let llmOutput: unknown;
    try {
      const getPrompt = deps?.getSystemInstruction ?? buildSemanticMappingPrompt;
      const getSchema = deps?.getResponseSchema ?? getGeminiMappingResponseSchema;
      const callLlm = deps?.callLlm ?? generateStructuredJson;

      const llmResult = await callLlm({
        systemInstruction: getPrompt(),
        requestText: validated.requestText,
        responseJsonSchema: getSchema(),
      });
      llmOutput = llmResult.output;
    } finally {
      releaseSlot();
    }

    const parsed = semanticMappingSchema.safeParse(llmOutput);
    if (!parsed.success) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned an invalid mapping structure.',
        { failureStage: 'schema_validation' }
      );
    }

    const normalize = deps?.normalizeMapping ?? normalizeSemanticMappingProposal;
    const normalized = normalize(validated.requestText, parsed.data);
    const revalidated = semanticMappingSchema.safeParse(normalized);
    if (!revalidated.success) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider mapping failed post-normalization schema check.',
        { failureStage: 'schema_validation' }
      );
    }

    const body: MapRequestSuccessBody = {
      ok: true,
      mapping: revalidated.data,
    };

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: createJsonHeaders(),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    return handleMapRequest(request);
  },
};

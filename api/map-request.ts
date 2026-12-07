import { semanticMappingSchema } from '../src/shared/mappingSchema.js';
import type { SemanticMappingCandidate } from '../src/types/brief.js';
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

export interface MapRequestSuccessBody {
  ok: true;
  mapping: SemanticMappingCandidate;
}

export interface MapRequestDependencies {
  validateRequest?: typeof validateMapRequest;
  getSystemInstruction?: typeof buildSemanticMappingPrompt;
  getResponseSchema?: typeof getGeminiMappingResponseSchema;
  callLlm?: typeof generateStructuredJson;
}

/**
 * Handles `POST /api/map-request` using Web Standard `Request`/`Response`:
 * validates input first, invokes Gemini once with structured JSON output,
 * validates the returned structure against the canonical Zod schema, and
 * returns sanitized JSON envelopes with `Cache-Control: no-store`.
 */
export async function handleMapRequest(
  request: Request,
  deps?: MapRequestDependencies
): Promise<Response> {
  try {
    const validate = deps?.validateRequest ?? validateMapRequest;
    const validated = await validate(request);

    const getPrompt = deps?.getSystemInstruction ?? buildSemanticMappingPrompt;
    const getSchema = deps?.getResponseSchema ?? getGeminiMappingResponseSchema;
    const callLlm = deps?.callLlm ?? generateStructuredJson;

    const llmResult = await callLlm({
      systemInstruction: getPrompt(),
      requestText: validated.requestText,
      responseJsonSchema: getSchema(),
    });

    const parsed = semanticMappingSchema.safeParse(llmResult.output);
    if (!parsed.success) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned an invalid mapping structure.',
        { failureStage: 'schema_validation' }
      );
    }

    const body: MapRequestSuccessBody = {
      ok: true,
      mapping: parsed.data,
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

/**
 * Provider-specific Gemini REST adapter for structured JSON generation.
 *
 * Independent of domain schemas (`SemanticMappingCandidate`) and the
 * deterministic reasoning engine. Never logs or exposes API keys, raw
 * provider payloads, raw client requests, or raw model outputs.
 */

export const APPROVED_GEMINI_MODEL = 'gemini-3.5-flash-lite' as const;
export const DEFAULT_GEMINI_TIMEOUT_MS = 22_000;
export const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 4096;

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export type LlmAdapterErrorCode =
  | 'CONFIGURATION_ERROR'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR'
  | 'INVALID_MODEL_OUTPUT'
  | 'MODEL_BLOCKED';

export type LlmFailureStage =
  | 'configuration'
  | 'concurrency_limit'
  | 'fetch_timeout'
  | 'fetch_network'
  | 'upstream_rate_limit'
  | 'upstream_http_error'
  | 'response_timeout'
  | 'response_network'
  | 'envelope_json_parse'
  | 'envelope_shape'
  | 'prompt_blocked'
  | 'candidate_validation'
  | 'output_json_parse'
  | 'schema_validation';

export const LLM_FAILURE_STAGES: readonly LlmFailureStage[] = [
  'configuration',
  'concurrency_limit',
  'fetch_timeout',
  'fetch_network',
  'upstream_rate_limit',
  'upstream_http_error',
  'response_timeout',
  'response_network',
  'envelope_json_parse',
  'envelope_shape',
  'prompt_blocked',
  'candidate_validation',
  'output_json_parse',
  'schema_validation',
];

export interface LlmAdapterErrorOptions {
  statusCode?: number;
  failureStage?: LlmFailureStage;
}

/** Sanitized, typed error thrown by the Gemini adapter. */
export class LlmAdapterError extends Error {
  readonly code: LlmAdapterErrorCode;
  readonly statusCode?: number;
  readonly failureStage?: LlmFailureStage;

  constructor(
    code: LlmAdapterErrorCode,
    message: string,
    options?: LlmAdapterErrorOptions
  ) {
    super(message);
    this.name = 'LlmAdapterError';
    this.code = code;
    this.statusCode = options?.statusCode;
    this.failureStage = options?.failureStage;
  }
}

export interface GenerateStructuredJsonInput {
  systemInstruction: string;
  requestText: string;
  responseJsonSchema: Record<string, unknown>;
}

export interface GenerateStructuredJsonOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

export interface NormalizedTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface GenerateStructuredJsonResult {
  output: unknown;
  model: string;
  latencyMs: number;
  usage?: NormalizedTokenUsage;
}

const BLOCKED_FINISH_REASONS = new Set<string>([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cancelErrorBodySafely(response: Response): void {
  try {
    const body = response.body;
    if (body && typeof body.cancel === 'function') {
      void Promise.resolve(body.cancel()).catch(() => undefined);
    }
  } catch {
    // Ignore synchronous stream cancellation errors.
  }
}

function normalizeTokenUsage(
  raw: unknown
): NormalizedTokenUsage | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }

  const usage: NormalizedTokenUsage = {};
  if (typeof raw.promptTokenCount === 'number') {
    usage.promptTokens = raw.promptTokenCount;
  }
  if (typeof raw.candidatesTokenCount === 'number') {
    usage.completionTokens = raw.candidatesTokenCount;
  }
  if (typeof raw.totalTokenCount === 'number') {
    usage.totalTokens = raw.totalTokenCount;
  }

  return Object.keys(usage).length > 0 ? usage : undefined;
}

function readGeminiConfig(
  env: Record<string, string | undefined>
): { apiKey: string; model: string } {
  const apiKey = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim();

  if (!apiKey || !model) {
    throw new LlmAdapterError(
      'CONFIGURATION_ERROR',
      'Missing required Gemini configuration.',
      { failureStage: 'configuration' }
    );
  }

  if (model !== APPROVED_GEMINI_MODEL) {
    throw new LlmAdapterError(
      'CONFIGURATION_ERROR',
      'Unsupported Gemini model configuration.',
      { failureStage: 'configuration' }
    );
  }

  return { apiKey, model };
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

function raceWithTimeout<T>(
  promise: Promise<T>,
  timeoutPromise: Promise<never>
): Promise<T> {
  return Promise.race([promise, timeoutPromise]);
}

/**
 * Calls the Gemini `generateContent` REST endpoint once (no automatic retries)
 * with structured JSON output enforcement and a unified timeout covering both
 * response headers and body consumption.
 */
export async function generateStructuredJson(
  input: GenerateStructuredJsonInput,
  options?: GenerateStructuredJsonOptions
): Promise<GenerateStructuredJsonResult> {
  const env = options?.env ?? process.env;
  const { apiKey, model } = readGeminiConfig(env);

  if (
    typeof input.systemInstruction !== 'string' ||
    input.systemInstruction.trim().length === 0 ||
    typeof input.requestText !== 'string' ||
    input.requestText.trim().length === 0
  ) {
    throw new LlmAdapterError(
      'CONFIGURATION_ERROR',
      'Invalid adapter input: system instruction and request text are required.',
      { failureStage: 'configuration' }
    );
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const fetchFn = options?.fetchImpl ?? fetch;
  const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`;

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      const timeoutErr = new LlmAdapterError(
        'TIMEOUT',
        'The AI provider request timed out.',
        { failureStage: 'fetch_timeout' }
      );
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  const startedAt = Date.now();

  try {
    let response: Response;
    try {
      response = await raceWithTimeout(
        fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: input.systemInstruction }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: input.requestText }],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              responseJsonSchema: input.responseJsonSchema,
              maxOutputTokens: DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
              thinkingConfig: {
                thinkingLevel: 'MINIMAL',
              },
            },
          }),
        }),
        timeoutPromise
      );
    } catch (error) {
      if (error instanceof LlmAdapterError) {
        throw error;
      }
      if (controller.signal.aborted || isTimeoutError(error)) {
        throw new LlmAdapterError(
          'TIMEOUT',
          'The AI provider request timed out.',
          { failureStage: 'fetch_timeout' }
        );
      }
      throw new LlmAdapterError(
        'NETWORK_ERROR',
        'Network error while contacting the AI provider.',
        { failureStage: 'fetch_network' }
      );
    }

    if (!response.ok) {
      // Initiate non-blocking body cancellation without exposing raw error payload.
      cancelErrorBodySafely(response);

      if (response.status === 429) {
        throw new LlmAdapterError(
          'RATE_LIMITED',
          'AI provider rate limit reached.',
          { statusCode: 429, failureStage: 'upstream_rate_limit' }
        );
      }

      throw new LlmAdapterError(
        'PROVIDER_ERROR',
        'AI provider returned an error response.',
        { statusCode: response.status, failureStage: 'upstream_http_error' }
      );
    }

    let rawBodyText: string;
    try {
      rawBodyText = await raceWithTimeout(response.text(), timeoutPromise);
    } catch (error) {
      if (error instanceof LlmAdapterError) {
        throw new LlmAdapterError(error.code, error.message, {
          statusCode: response.status,
          failureStage: 'response_timeout',
        });
      }
      if (controller.signal.aborted || isTimeoutError(error)) {
        throw new LlmAdapterError(
          'TIMEOUT',
          'The AI provider response timed out.',
          { statusCode: response.status, failureStage: 'response_timeout' }
        );
      }
      throw new LlmAdapterError(
        'NETWORK_ERROR',
        'Failed to read AI provider response.',
        { statusCode: response.status, failureStage: 'response_network' }
      );
    }

    let rawEnvelope: unknown;
    try {
      rawEnvelope = JSON.parse(rawBodyText);
    } catch {
      throw new LlmAdapterError(
        'PROVIDER_ERROR',
        'AI provider returned an invalid JSON envelope.',
        { statusCode: response.status, failureStage: 'envelope_json_parse' }
      );
    }

    if (!isPlainObject(rawEnvelope)) {
      throw new LlmAdapterError(
        'PROVIDER_ERROR',
        'AI provider returned a malformed response envelope.',
        { statusCode: response.status, failureStage: 'envelope_shape' }
      );
    }

    if (rawEnvelope.promptFeedback !== undefined) {
      if (!isPlainObject(rawEnvelope.promptFeedback)) {
        throw new LlmAdapterError(
          'PROVIDER_ERROR',
          'AI provider returned a malformed response envelope.',
          { statusCode: response.status, failureStage: 'envelope_shape' }
        );
      }
      if (
        typeof rawEnvelope.promptFeedback.blockReason === 'string' &&
        rawEnvelope.promptFeedback.blockReason.length > 0
      ) {
        throw new LlmAdapterError(
          'MODEL_BLOCKED',
          'The request was blocked by the AI provider.',
          { statusCode: response.status, failureStage: 'prompt_blocked' }
        );
      }
    }

    if (
      rawEnvelope.candidates !== undefined &&
      !Array.isArray(rawEnvelope.candidates)
    ) {
      throw new LlmAdapterError(
        'PROVIDER_ERROR',
        'AI provider returned a malformed response envelope.',
        { statusCode: response.status, failureStage: 'envelope_shape' }
      );
    }

    const candidates = rawEnvelope.candidates;
    if (!Array.isArray(candidates) || candidates.length === 0) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned no completion candidates.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    const candidate: unknown = candidates[0];
    if (!isPlainObject(candidate)) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned a malformed completion candidate.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    if (
      candidate.finishReason !== undefined &&
      typeof candidate.finishReason !== 'string'
    ) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned a malformed completion candidate.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    const finishReason =
      typeof candidate.finishReason === 'string' ? candidate.finishReason : '';

    if (BLOCKED_FINISH_REASONS.has(finishReason)) {
      throw new LlmAdapterError(
        'MODEL_BLOCKED',
        'The AI response was blocked by safety filters.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    if (finishReason === 'MAX_TOKENS') {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI response was truncated before completion.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    if (finishReason !== 'STOP') {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI response did not complete normally.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    if (!isPlainObject(candidate.content)) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned malformed candidate content.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    const parts = candidate.content.parts;
    if (!Array.isArray(parts)) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned malformed candidate parts.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    const textChunks: string[] = [];
    for (const part of parts) {
      if (!isPlainObject(part)) {
        throw new LlmAdapterError(
          'INVALID_MODEL_OUTPUT',
          'AI provider returned malformed candidate parts.',
          { statusCode: response.status, failureStage: 'candidate_validation' }
        );
      }
      if (part.thought !== undefined && typeof part.thought !== 'boolean') {
        throw new LlmAdapterError(
          'INVALID_MODEL_OUTPUT',
          'AI provider returned malformed candidate parts.',
          { statusCode: response.status, failureStage: 'candidate_validation' }
        );
      }
      if (part.text !== undefined && typeof part.text !== 'string') {
        throw new LlmAdapterError(
          'INVALID_MODEL_OUTPUT',
          'AI provider returned malformed candidate parts.',
          { statusCode: response.status, failureStage: 'candidate_validation' }
        );
      }
      if (part.thought !== true && typeof part.text === 'string') {
        textChunks.push(part.text);
      }
    }

    const text = textChunks.join('');
    if (text.trim().length === 0) {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned an empty response.',
        { statusCode: response.status, failureStage: 'candidate_validation' }
      );
    }

    let output: unknown;
    try {
      output = JSON.parse(text);
    } catch {
      throw new LlmAdapterError(
        'INVALID_MODEL_OUTPUT',
        'AI provider returned malformed JSON.',
        { statusCode: response.status, failureStage: 'output_json_parse' }
      );
    }

    return {
      output,
      model,
      latencyMs: Date.now() - startedAt,
      usage: normalizeTokenUsage(rawEnvelope.usageMetadata),
    };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

import { responseSchema } from '../components/mappingResponse';
import type { SemanticMappingCandidate } from '../types/brief';

export const MAX_REQUEST_CODE_UNITS = 8000;
export const MAX_REQUEST_BODY_BYTES = 65536;
export const CLIENT_REQUEST_TIMEOUT_MS = 30000;

export type RequestValidationResult =
  | { ok: true; byteLength: number }
  | { ok: false; message: string };

export type MapRequestResult =
  | { ok: true; mapping: SemanticMappingCandidate }
  | { ok: false; aborted: true; timedOut: boolean; message: string }
  | {
      ok: false;
      aborted: false;
      status?: number;
      errorCode?: string;
      retryAfterSeconds?: number;
      message: string;
    };

const utf8Encoder = new TextEncoder();

export function getMapRequestBodyBytes(requestText: string): number {
  return utf8Encoder.encode(JSON.stringify({ requestText, consentGiven: true })).length;
}

export function validateMapRequestInput(requestText: string): RequestValidationResult {
  if (!requestText.trim()) {
    return { ok: false, message: 'Enter a client request before running AI analysis.' };
  }
  if (requestText.length > MAX_REQUEST_CODE_UNITS) {
    return {
      ok: false,
      message: `Client request exceeds ${MAX_REQUEST_CODE_UNITS.toLocaleString()} characters (${requestText.length.toLocaleString()} entered). Shorten the text or use Manual Mode.`,
    };
  }
  const byteLength = getMapRequestBodyBytes(requestText);
  if (byteLength > MAX_REQUEST_BODY_BYTES) {
    return {
      ok: false,
      message: `Request payload exceeds the ${MAX_REQUEST_BODY_BYTES.toLocaleString()}-byte limit (${byteLength.toLocaleString()} bytes). Shorten the text or use Manual Mode.`,
    };
  }
  return { ok: true, byteLength };
}

export function sanitizeErrorMessage(raw: string): string {
  const cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/\bAQ\.[0-9A-Za-z._-]{16,}/g, '[redacted]')
    .replace(/\bGEMINI_API_KEY\b/gi, '[redacted]')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^at\s+\S+/i.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return 'Analysis failed. Your request is preserved. Retry or use Manual Mode.';
  }
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}

export function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return undefined;
  return Math.min(parsed, 3600);
}

export function messageForHttpStatus(
  status: number,
  backendMessage?: string,
  errorCode?: string,
  retryAfterSeconds?: number
): string {
  const detail = backendMessage ? sanitizeErrorMessage(backendMessage) : '';
  const suffix = ' Your request is preserved. Retry or use Manual Mode.';
  const waitHint =
    retryAfterSeconds !== undefined ? ` Suggested wait: ~${retryAfterSeconds}s.` : '';

  switch (status) {
    case 400:
      return detail
        ? `Invalid request (${errorCode || '400'}): ${detail}`
        : 'The AI service rejected the request as invalid or missing consent (HTTP 400).' + suffix;
    case 403:
      return 'Live AI access was declined for this region or request origin (HTTP 403). Your request is preserved. Use Offline Demo or Manual Mode.';
    case 404:
      return 'The AI endpoint (/api/map-request) is unavailable in this environment. Use Offline Demo or Manual Mode, or run with Vercel CLI.';
    case 405:
      return 'The AI endpoint rejected the HTTP method (HTTP 405).' + suffix;
    case 413:
      return 'The project request is too large for the AI endpoint (HTTP 413). Shorten the request or use Manual Mode.';
    case 415:
      return 'The AI endpoint rejected the request media type (HTTP 415).' + suffix;
    case 422:
      return detail
        ? `Request could not be processed by the AI provider: ${detail}`
        : 'The AI provider blocked or could not process this request (HTTP 422). Rephrase the request or use Manual Mode.';
    case 429:
      return `AI rate limit exceeded (HTTP 429). Wait briefly before retrying, or switch to Manual Mode.${waitHint}`;
    case 500:
      return 'The AI service encountered an internal or configuration error (HTTP 500). Use Offline Demo or Manual Mode.';
    case 502:
      return detail
        ? `AI provider failure (HTTP 502): ${detail}`
        : 'The AI provider failed or returned unusable output (HTTP 502).' + suffix;
    case 503:
      return `The AI service is temporarily unavailable (HTTP 503).${suffix}${waitHint}`;
    case 504:
      return 'The AI provider timed out (HTTP 504).' + suffix;
    default:
      return detail
        ? `${errorCode ? `${errorCode}: ` : ''}${detail}`
        : `The AI service returned an unexpected error (HTTP ${status}).${suffix}`;
  }
}

export interface SubmitMapRequestParams {
  requestText: string;
  consentGiven: boolean;
  providerDisclosureConfigured: boolean;
  signal: AbortSignal;
  isTimedOut: () => boolean;
  fetchImpl?: typeof fetch;
}

export async function submitMapRequest({
  requestText,
  consentGiven,
  providerDisclosureConfigured,
  signal,
  isTimedOut,
  fetchImpl = fetch,
}: SubmitMapRequestParams): Promise<MapRequestResult> {
  if (!providerDisclosureConfigured) {
    return {
      ok: false,
      aborted: false,
      message: 'Live AI is unavailable because provider disclosure configuration is missing. Use Offline Demo or Manual Mode.',
    };
  }
  if (!consentGiven) {
    return {
      ok: false,
      aborted: false,
      message: 'Explicit privacy consent is required before sending your request to Google Gemini.',
    };
  }
  const validation = validateMapRequestInput(requestText);
  if (!validation.ok) {
    return { ok: false, aborted: false, message: validation.message };
  }

  let response: Response;
  try {
    response = await fetchImpl('/api/map-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestText, consentGiven: true }),
      signal,
    });
  } catch (err) {
    if (signal.aborted) {
      return {
        ok: false,
        aborted: true,
        timedOut: isTimedOut(),
        message: isTimedOut()
          ? 'The AI request timed out waiting for the server. Your request is preserved. Retry or use Manual Mode.'
          : 'Analysis canceled. Your request is preserved.',
      };
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    void err;
    return {
      ok: false,
      aborted: false,
      message: offline
        ? 'You appear to be offline. Reconnect and retry, or continue in Manual Mode.'
        : 'Network error: could not reach /api/map-request. Check your connection and retry, or use Manual Mode.',
    };
  }

  if (signal.aborted) {
    return {
      ok: false,
      aborted: true,
      timedOut: isTimedOut(),
      message: isTimedOut()
        ? 'The AI request timed out waiting for the server. Your request is preserved. Retry or use Manual Mode.'
        : 'Analysis canceled. Your request is preserved.',
    };
  }

  const retryAfterSeconds = parseRetryAfterSeconds(response.headers?.get('retry-after') ?? null);

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return {
      ok: false,
      aborted: false,
      status: response.status,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      message: messageForHttpStatus(response.status, undefined, undefined, retryAfterSeconds),
    };
  }

  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) {
    if (!response.ok) {
      return {
        ok: false,
        aborted: false,
        status: response.status,
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        message: messageForHttpStatus(response.status, undefined, undefined, retryAfterSeconds),
      };
    }
    return {
      ok: false,
      aborted: false,
      status: response.status,
      message: 'The AI API response does not match the supported mapping contract. Your request is preserved. Retry after contract synchronization, or use Manual Mode.',
    };
  }

  if (!parsed.data.ok) {
    return {
      ok: false,
      aborted: false,
      status: response.status,
      errorCode: parsed.data.errorCode,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      message: messageForHttpStatus(
        response.status || 500,
        parsed.data.message,
        parsed.data.errorCode,
        retryAfterSeconds
      ),
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      aborted: false,
      status: response.status,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      message: messageForHttpStatus(response.status, undefined, undefined, retryAfterSeconds),
    };
  }

  return { ok: true, mapping: parsed.data.mapping };
}

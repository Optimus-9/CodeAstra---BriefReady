import {
  LLM_FAILURE_STAGES,
  LlmAdapterError,
  type LlmAdapterErrorCode,
  type LlmFailureStage,
} from './llmAdapter.js';

export const LLM_ERROR_DIAGNOSTIC_EVENT = 'briefready.map_request.llm_error' as const;

export interface SanitizedLlmErrorDiagnostic {
  event: typeof LLM_ERROR_DIAGNOSTIC_EVENT;
  errorCode: LlmAdapterErrorCode | 'UNKNOWN_ADAPTER_CODE';
  statusCode: number | null;
  failureStage: LlmFailureStage | 'unspecified';
}

const VALID_LLM_FAILURE_STAGES = new Set<string>(LLM_FAILURE_STAGES);

/** Standard sanitized failure response envelope returned by `/api/map-request`. */
export interface ApiErrorBody {
  ok: false;
  errorCode: string;
  message: string;
  fallbackAvailable: true;
}

export type HttpRequestErrorCode =
  | 'METHOD_NOT_ALLOWED'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INVALID_JSON'
  | 'INVALID_REQUEST'
  | 'CONSENT_REQUIRED'
  | 'PAYLOAD_TOO_LARGE';

export type ApiErrorCode =
  | HttpRequestErrorCode
  | LlmAdapterErrorCode
  | 'INTERNAL_ERROR';

/** Typed HTTP request/validation error with sanitized client-safe message. */
export class HttpRequestError extends Error {
  readonly status: number;
  readonly errorCode: HttpRequestErrorCode;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    errorCode: HttpRequestErrorCode,
    message: string,
    headers?: Record<string, string>
  ) {
    super(message);
    this.name = 'HttpRequestError';
    this.status = status;
    this.errorCode = errorCode;
    this.headers = headers;
  }
}

const INTERNAL_ERROR_SPEC = {
  status: 500,
  errorCode: 'INTERNAL_ERROR',
  message: 'An unexpected server error occurred. Please use Manual Mode.',
} as const;

const HTTP_REQUEST_ERROR_MAP: Record<
  HttpRequestErrorCode,
  { status: number; message: string; headers?: Record<string, string> }
> = {
  METHOD_NOT_ALLOWED: {
    status: 405,
    message: 'Method not allowed. Use POST.',
    headers: { Allow: 'POST' },
  },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    message: 'Content-Type must be application/json.',
  },
  INVALID_JSON: {
    status: 400,
    message: 'Request body must be valid JSON.',
  },
  INVALID_REQUEST: {
    status: 400,
    message:
      'Request body must include a non-empty requestText string and consentGiven: true.',
  },
  CONSENT_REQUIRED: {
    status: 400,
    message: 'Explicit consent (consentGiven: true) is required.',
  },
  PAYLOAD_TOO_LARGE: {
    status: 413,
    message: 'Request exceeds the maximum allowed size.',
  },
};

const ADAPTER_ERROR_HTTP_MAP: Record<
  LlmAdapterErrorCode,
  { status: number; message: string }
> = {
  RATE_LIMITED: {
    status: 429,
    message:
      'AI mapping is temporarily rate-limited. Please try again shortly or use Manual Mode.',
  },
  TIMEOUT: {
    status: 504,
    message: 'AI mapping timed out. Please try again or use Manual Mode.',
  },
  NETWORK_ERROR: {
    status: 502,
    message:
      'Unable to reach the AI provider. Please try again or use Manual Mode.',
  },
  PROVIDER_ERROR: {
    status: 502,
    message:
      'AI provider failed to process the request. Please try again or use Manual Mode.',
  },
  INVALID_MODEL_OUTPUT: {
    status: 502,
    message:
      'AI provider returned an unusable response. Please try again or use Manual Mode.',
  },
  MODEL_BLOCKED: {
    status: 422,
    message:
      'The request could not be processed by the AI provider. Please use Manual Mode.',
  },
  CONFIGURATION_ERROR: {
    status: 500,
    message: 'AI mapping service is not configured. Please use Manual Mode.',
  },
};

export interface CreateJsonErrorResponseParams {
  status: number;
  errorCode: string;
  message: string;
  headers?: Record<string, string>;
}

/** Builds standard JSON response headers with `Cache-Control: no-store`. */
export function createJsonHeaders(
  extraHeaders?: Record<string, string>
): Headers {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return headers;
}

/** Creates a sanitized JSON error `Response` preserving `fallbackAvailable: true`. */
export function createJsonErrorResponse(
  params: CreateJsonErrorResponseParams
): Response {
  const body: ApiErrorBody = {
    ok: false,
    errorCode: params.errorCode,
    message: params.message,
    fallbackAvailable: true,
  };

  return new Response(JSON.stringify(body), {
    status: params.status,
    headers: createJsonHeaders(params.headers),
  });
}

/** Maps an `LlmAdapterErrorCode` to its HTTP status code and safe message. */
export function mapAdapterErrorToHttp(code: LlmAdapterErrorCode): {
  status: number;
  message: string;
} {
  return ADAPTER_ERROR_HTTP_MAP[code];
}

/**
 * Produces a strictly allowlisted diagnostic payload containing only the fixed
 * event ID, known error code, numeric HTTP status (when available), and fixed
 * failure stage—never messages, stack traces, keys, headers, or payloads.
 */
export function buildSanitizedLlmDiagnostic(
  error: LlmAdapterError
): SanitizedLlmErrorDiagnostic {
  const knownErrorCode = Object.prototype.hasOwnProperty.call(
    ADAPTER_ERROR_HTTP_MAP,
    error.code
  )
    ? error.code
    : 'UNKNOWN_ADAPTER_CODE';

  const statusCode =
    typeof error.statusCode === 'number' &&
    Number.isInteger(error.statusCode) &&
    error.statusCode >= 100 &&
    error.statusCode <= 599
      ? error.statusCode
      : null;

  const failureStage =
    typeof error.failureStage === 'string' &&
    VALID_LLM_FAILURE_STAGES.has(error.failureStage)
      ? (error.failureStage as LlmFailureStage)
      : 'unspecified';

  return {
    event: LLM_ERROR_DIAGNOSTIC_EVENT,
    errorCode: knownErrorCode,
    statusCode,
    failureStage,
  };
}

function logLlmAdapterDiagnostic(error: LlmAdapterError): void {
  console.error(JSON.stringify(buildSanitizedLlmDiagnostic(error)));
}

/**
 * Converts any thrown error (`HttpRequestError`, `LlmAdapterError`, or unknown)
 * into a sanitized Web Standard JSON `Response` using predefined error mappings
 * without leaking secrets, stack traces, arbitrary headers, provider payloads,
 * or raw client text.
 */
export function toErrorResponse(error: unknown): Response {
  if (error instanceof HttpRequestError) {
    if (Object.prototype.hasOwnProperty.call(HTTP_REQUEST_ERROR_MAP, error.errorCode)) {
      const mapped = HTTP_REQUEST_ERROR_MAP[error.errorCode];
      return createJsonErrorResponse({
        status: mapped.status,
        errorCode: error.errorCode,
        message: mapped.message,
        headers: mapped.headers,
      });
    }

    return createJsonErrorResponse(INTERNAL_ERROR_SPEC);
  }

  if (error instanceof LlmAdapterError) {
    logLlmAdapterDiagnostic(error);

    if (Object.prototype.hasOwnProperty.call(ADAPTER_ERROR_HTTP_MAP, error.code)) {
      const mapped = mapAdapterErrorToHttp(error.code);
      return createJsonErrorResponse({
        status: mapped.status,
        errorCode: error.code,
        message: mapped.message,
      });
    }

    return createJsonErrorResponse(INTERNAL_ERROR_SPEC);
  }

  return createJsonErrorResponse(INTERNAL_ERROR_SPEC);
}

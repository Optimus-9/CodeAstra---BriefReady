import { z } from 'zod';
import { HttpRequestError } from './httpErrors.js';

export const MAX_REQUEST_TEXT_LENGTH = 8000;
export const MAX_REQUEST_BODY_BYTES = 65_536;

export interface ValidatedMapRequest {
  requestText: string;
  consentGiven: true;
}

/**
 * Zod schema for the agreed `POST /api/map-request` payload.
 * Preserves the exact original `requestText` string without trimming.
 */
export const mapRequestSchema = z.object({
  requestText: z
    .string({
      required_error: 'requestText is required.',
      invalid_type_error: 'requestText must be a string.',
    })
    .refine((value) => value.trim().length > 0, {
      message: 'requestText must not be empty or whitespace-only.',
    })
    .refine((value) => value.length <= MAX_REQUEST_TEXT_LENGTH, {
      message: 'requestText exceeds the maximum length of 8000 characters.',
      params: { errorCode: 'PAYLOAD_TOO_LARGE' },
    }),
  consentGiven: z.literal(true, {
    errorMap: () => ({
      message: 'Explicit consent (consentGiven: true) is required.',
    }),
  }),
});

function isJsonContentType(contentTypeHeader: string | null): boolean {
  if (!contentTypeHeader) return false;
  const mediaType = contentTypeHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json' || mediaType.endsWith('+json');
}

function parseDeclaredContentLength(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function cancelStreamSafely(stream: ReadableStream<Uint8Array> | null): void {
  if (!stream) return;
  try {
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  } catch {
    // Ignore synchronous stream cancellation errors.
  }
}

function cancelReaderSafely(
  reader: ReadableStreamDefaultReader<Uint8Array>
): void {
  try {
    void Promise.resolve(reader.cancel()).catch(() => undefined);
  } catch {
    // Ignore synchronous reader cancellation errors.
  }
}

async function readBoundedUtf8Body(request: Request): Promise<string> {
  const declaredLength = parseDeclaredContentLength(
    request.headers.get('content-length')
  );
  if (declaredLength !== null && declaredLength > MAX_REQUEST_BODY_BYTES) {
    cancelStreamSafely(request.body);
    throw new HttpRequestError(
      413,
      'PAYLOAD_TOO_LARGE',
      'Request body exceeds the maximum allowed size.'
    );
  }

  const body = request.body;
  if (!body) {
    return '';
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = body.getReader();
  } catch {
    throw new HttpRequestError(
      400,
      'INVALID_JSON',
      'Unable to read JSON request body.'
    );
  }

  const decoder = new TextDecoder('utf-8');
  let totalBytes = 0;
  let text = '';

  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        throw new HttpRequestError(
          400,
          'INVALID_JSON',
          'Unable to read JSON request body.'
        );
      }

      if (chunk.done) {
        break;
      }

      const value = chunk.value;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_REQUEST_BODY_BYTES) {
          cancelReaderSafely(reader);
          throw new HttpRequestError(
            413,
            'PAYLOAD_TOO_LARGE',
            'Request body exceeds the maximum allowed size.'
          );
        }
        text += decoder.decode(value, { stream: true });
      }
    }

    text += decoder.decode();
    return text;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore lock release errors if stream already closed/cancelled.
    }
  }
}

/**
 * Validates a Web Standard `Request` for `/api/map-request` without calling
 * Gemini, logging raw text, or altering original `requestText` whitespace.
 * Enforces a bounded 65536-byte streaming body limit before JSON parsing.
 */
export async function validateMapRequest(
  request: Request
): Promise<ValidatedMapRequest> {
  if (request.method.toUpperCase() !== 'POST') {
    throw new HttpRequestError(
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed. Use POST.',
      { Allow: 'POST' }
    );
  }

  if (!isJsonContentType(request.headers.get('content-type'))) {
    throw new HttpRequestError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json.'
    );
  }

  const rawBodyText = await readBoundedUtf8Body(request);

  if (rawBodyText.trim().length === 0) {
    throw new HttpRequestError(
      400,
      'INVALID_JSON',
      'Request body must be valid JSON.'
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBodyText);
  } catch {
    throw new HttpRequestError(
      400,
      'INVALID_JSON',
      'Request body must be valid JSON.'
    );
  }

  const result = mapRequestSchema.safeParse(parsedBody);
  if (!result.success) {
    const tooLargeIssue = result.error.issues.find(
      (issue) =>
        issue.code === 'custom' &&
        issue.params?.errorCode === 'PAYLOAD_TOO_LARGE'
    );
    if (tooLargeIssue) {
      throw new HttpRequestError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Request text exceeds the maximum length of 8000 characters.'
      );
    }

    const consentOnlyIssue =
      result.error.issues.length > 0 &&
      result.error.issues.every((issue) => issue.path[0] === 'consentGiven');
    if (consentOnlyIssue) {
      throw new HttpRequestError(
        400,
        'CONSENT_REQUIRED',
        'Explicit consent (consentGiven: true) is required.'
      );
    }

    throw new HttpRequestError(
      400,
      'INVALID_REQUEST',
      'Request body must include a non-empty requestText string and consentGiven: true.'
    );
  }

  return result.data;
}

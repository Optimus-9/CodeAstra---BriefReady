import { describe, expect, it, vi } from 'vitest';
import {
  HttpRequestError,
  LLM_ERROR_DIAGNOSTIC_EVENT,
  buildSanitizedLlmDiagnostic,
  createJsonErrorResponse,
  toErrorResponse,
} from '../_lib/httpErrors';
import {
  LlmAdapterError,
  type LlmAdapterErrorCode,
} from '../_lib/llmAdapter';

describe('httpErrors', () => {
  it('returns the agreed failure envelope and security headers', async () => {
    const response = createJsonErrorResponse({
      status: 405,
      errorCode: 'METHOD_NOT_ALLOWED',
      message: 'Method not allowed. Use POST.',
      headers: { Allow: 'POST' },
    });

    expect(response.status).toBe(405);
    expect(response.headers.get('Content-Type')).toBe(
      'application/json; charset=utf-8'
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Allow')).toBe('POST');

    const json = await response.json();
    expect(json).toEqual({
      ok: false,
      errorCode: 'METHOD_NOT_ALLOWED',
      message: 'Method not allowed. Use POST.',
      fallbackAvailable: true,
    });
  });

  it('maps HttpRequestError instances using predefined safe messages and headers', async () => {
    const cases = [
      {
        status: 400,
        errorCode: 'INVALID_REQUEST' as const,
        expectedMessage:
          'Request body must include a non-empty requestText string and consentGiven: true.',
      },
      {
        status: 400,
        errorCode: 'INVALID_JSON' as const,
        expectedMessage: 'Request body must be valid JSON.',
      },
      {
        status: 400,
        errorCode: 'CONSENT_REQUIRED' as const,
        expectedMessage: 'Explicit consent (consentGiven: true) is required.',
      },
      {
        status: 405,
        errorCode: 'METHOD_NOT_ALLOWED' as const,
        expectedAllow: 'POST',
        expectedMessage: 'Method not allowed. Use POST.',
      },
      {
        status: 413,
        errorCode: 'PAYLOAD_TOO_LARGE' as const,
        expectedMessage: 'Request exceeds the maximum allowed size.',
      },
      {
        status: 415,
        errorCode: 'UNSUPPORTED_MEDIA_TYPE' as const,
        expectedMessage: 'Content-Type must be application/json.',
      },
    ];

    for (const testCase of cases) {
      const err = new HttpRequestError(
        999,
        testCase.errorCode,
        'SENSITIVE_RAW_CLIENT_TEXT_OR_STACK',
        { 'X-Debug-Secret': 'leak', 'Set-Cookie': 'bad=1' }
      );
      const res = toErrorResponse(err);
      expect(res.status).toBe(testCase.status);
      expect(res.headers.get('Content-Type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Debug-Secret')).toBeNull();
      expect(res.headers.get('Set-Cookie')).toBeNull();
      if (testCase.expectedAllow) {
        expect(res.headers.get('Allow')).toBe('POST');
      }

      const rawText = await res.text();
      expect(rawText).not.toContain('SENSITIVE_RAW_CLIENT_TEXT_OR_STACK');

      const body = JSON.parse(rawText);
      expect(body).toEqual({
        ok: false,
        errorCode: testCase.errorCode,
        message: testCase.expectedMessage,
        fallbackAvailable: true,
      });
    }
  });

  it('fails safely as INTERNAL_ERROR for unknown HttpRequestErrorCode or LlmAdapterErrorCode values', async () => {
    const unknownHttpErr = new HttpRequestError(
      418,
      'UNKNOWN_HTTP_CODE' as never,
      'SECRET_INTERNAL_DETAIL',
      { 'X-Internal-Header': 'secret' }
    );
    const unknownAdapterErr = new LlmAdapterError(
      'UNKNOWN_ADAPTER_CODE' as never,
      'SECRET_PROVIDER_PAYLOAD'
    );

    for (const err of [unknownHttpErr, unknownAdapterErr]) {
      const res = toErrorResponse(err);
      expect(res.status).toBe(500);
      expect(res.headers.get('Content-Type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Internal-Header')).toBeNull();

      const rawText = await res.text();
      expect(rawText).not.toContain('SECRET_INTERNAL_DETAIL');
      expect(rawText).not.toContain('SECRET_PROVIDER_PAYLOAD');

      expect(JSON.parse(rawText)).toEqual({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred. Please use Manual Mode.',
        fallbackAvailable: true,
      });
    }
  });

  it('maps every LlmAdapterErrorCode to the expected HTTP status and sanitized message', async () => {
    const expectedStatusByCode: Record<LlmAdapterErrorCode, number> = {
      RATE_LIMITED: 429,
      TIMEOUT: 504,
      NETWORK_ERROR: 502,
      PROVIDER_ERROR: 502,
      INVALID_MODEL_OUTPUT: 502,
      MODEL_BLOCKED: 422,
      CONFIGURATION_ERROR: 500,
    };

    const sensitiveLeak =
      'AIzaSySecretKey123 rawClientText="secret" providerPayload={"debug":true}';

    for (const [code, expectedStatus] of Object.entries(
      expectedStatusByCode
    ) as Array<[LlmAdapterErrorCode, number]>) {
      const adapterErr = new LlmAdapterError(code, sensitiveLeak);
      const res = toErrorResponse(adapterErr);

      expect(res.status).toBe(expectedStatus);
      expect(res.headers.get('Content-Type')).toContain('application/json');
      expect(res.headers.get('Cache-Control')).toBe('no-store');

      const text = await res.text();
      expect(text).not.toContain('AIzaSySecretKey123');
      expect(text).not.toContain('rawClientText');
      expect(text).not.toContain('providerPayload');

      const body = JSON.parse(text);
      expect(body).toMatchObject({
        ok: false,
        errorCode: code,
        fallbackAvailable: true,
      });
      expect(typeof body.message).toBe('string');
      expect(body.message.length).toBeGreaterThan(0);
    }
  });

  it('maps unknown internal errors to HTTP 500 INTERNAL_ERROR without leaking stack traces or secrets', async () => {
    const secretErr = new Error(
      'Database/Gemini key=SECRET_KEY_VALUE stacktrace_detail rawRequest=hello'
    );

    for (const unknownErr of [secretErr, 'SECRET_STRING_ERROR', null, 500]) {
      const res = toErrorResponse(unknownErr);
      expect(res.status).toBe(500);
      expect(res.headers.get('Content-Type')).toBe(
        'application/json; charset=utf-8'
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');

      const rawText = await res.text();
      expect(rawText).not.toContain('SECRET_KEY_VALUE');
      expect(rawText).not.toContain('SECRET_STRING_ERROR');
      expect(rawText).not.toContain('stacktrace_detail');
      expect(rawText).not.toContain('rawRequest');

      const body = JSON.parse(rawText);
      expect(body).toEqual({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred. Please use Manual Mode.',
        fallbackAvailable: true,
      });
    }
  });

  it('logs strictly sanitized LlmAdapterError diagnostics without leaking secrets, prompts, payloads, or stack traces', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const err = new LlmAdapterError(
        'PROVIDER_ERROR',
        'AIzaSyLeakyKey999 systemPrompt=secret requestText="Build salon" payload={"raw":1}\n at stackLine',
        { statusCode: 503, failureStage: 'upstream_http_error' }
      );

      const res = toErrorResponse(err);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        ok: false,
        errorCode: 'PROVIDER_ERROR',
        message: 'AI provider failed to process the request. Please try again or use Manual Mode.',
        fallbackAvailable: true,
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const loggedRaw = String(errorSpy.mock.calls[0]?.[0] ?? '');
      expect(loggedRaw).not.toContain('AIzaSyLeakyKey999');
      expect(loggedRaw).not.toContain('systemPrompt');
      expect(loggedRaw).not.toContain('Build salon');
      expect(loggedRaw).not.toContain('stackLine');

      expect(JSON.parse(loggedRaw)).toEqual({
        event: LLM_ERROR_DIAGNOSTIC_EVENT,
        errorCode: 'PROVIDER_ERROR',
        statusCode: 503,
        failureStage: 'upstream_http_error',
      });

      // Untrusted/tampered diagnostic fields fall back safely to allowlisted defaults.
      const tamperedErr = new LlmAdapterError(
        'TAMPERED_CODE AIzaSecret' as never,
        'secret message',
        {
          statusCode: 9999,
          failureStage: 'arbitrary_stage_leak' as never,
        }
      );
      expect(buildSanitizedLlmDiagnostic(tamperedErr)).toEqual({
        event: LLM_ERROR_DIAGNOSTIC_EVENT,
        errorCode: 'UNKNOWN_ADAPTER_CODE',
        statusCode: null,
        failureStage: 'unspecified',
      });
    } finally {
      errorSpy.mockRestore();
    }
  });
});

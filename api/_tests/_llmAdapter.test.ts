import { describe, expect, it, vi } from 'vitest';
import {
  APPROVED_GEMINI_MODEL,
  DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
  LlmAdapterError,
  generateStructuredJson,
} from '../_lib/llmAdapter';

const SAMPLE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    goal: { type: 'string' },
  },
  required: ['goal'],
};

const BASE_INPUT = {
  systemInstruction: 'Extract structured intent only.',
  requestText: 'Build a salon website with appointment requests.',
  responseJsonSchema: SAMPLE_SCHEMA,
};

const VALID_ENV = {
  GEMINI_API_KEY: 'test-secret-api-key-12345',
  GEMINI_MODEL: APPROVED_GEMINI_MODEL,
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('generateStructuredJson (Gemini adapter)', () => {
  it('1. returns parsed structured JSON, model, latency, and normalized token usage', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [{ text: JSON.stringify({ goal: 'Salon website' }) }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 120,
          candidatesTokenCount: 45,
          totalTokenCount: 165,
        },
      })
    );

    const result = await generateStructuredJson(BASE_INPUT, {
      fetchImpl: fetchMock,
      env: VALID_ENV,
    });

    expect(result.output).toEqual({ goal: 'Salon website' });
    expect(result.model).toBe(APPROVED_GEMINI_MODEL);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.usage).toEqual({
      promptTokens: 120,
      completionTokens: 45,
      totalTokens: 165,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('2. throws CONFIGURATION_ERROR when GEMINI_API_KEY or GEMINI_MODEL is missing or unsupported', async () => {
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: { GEMINI_MODEL: APPROVED_GEMINI_MODEL },
      })
    ).rejects.toMatchObject({
      name: 'LlmAdapterError',
      code: 'CONFIGURATION_ERROR',
    });

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: { GEMINI_API_KEY: VALID_ENV.GEMINI_API_KEY },
      })
    ).rejects.toMatchObject({
      name: 'LlmAdapterError',
      code: 'CONFIGURATION_ERROR',
    });

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: {
          GEMINI_API_KEY: VALID_ENV.GEMINI_API_KEY,
          GEMINI_MODEL: 'gemini-2.5-flash',
        },
      })
    ).rejects.toMatchObject({
      name: 'LlmAdapterError',
      code: 'CONFIGURATION_ERROR',
    });

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: {
          GEMINI_API_KEY: VALID_ENV.GEMINI_API_KEY,
          GEMINI_MODEL: 'gemini-3.1-flash-lite',
        },
      })
    ).rejects.toMatchObject({
      name: 'LlmAdapterError',
      code: 'CONFIGURATION_ERROR',
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('3. maps HTTP 429 to RATE_LIMITED without exposing provider payload', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse(
        { error: { message: 'Quota exceeded for secret-project-id' } },
        429
      )
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(LlmAdapterError);
      const adapterErr = err as LlmAdapterError;
      expect(adapterErr.code).toBe('RATE_LIMITED');
      expect(adapterErr.statusCode).toBe(429);
      expect(adapterErr.message).not.toContain('secret-project-id');
      expect(adapterErr.message).not.toContain(VALID_ENV.GEMINI_API_KEY);
      return true;
    });
  });

  it('4. maps HTTP 403 provider rejection to PROVIDER_ERROR with sanitized message', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse(
        { error: { message: 'API key test-secret-api-key-12345 is invalid' } },
        403
      )
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toSatisfy((err: unknown) => {
      const adapterErr = err as LlmAdapterError;
      expect(adapterErr.code).toBe('PROVIDER_ERROR');
      expect(adapterErr.statusCode).toBe(403);
      expect(adapterErr.message).not.toContain(VALID_ENV.GEMINI_API_KEY);
      return true;
    });
  });

  it('5. maps HTTP 503 provider failure to PROVIDER_ERROR', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({ error: { message: 'Service unavailable' } }, 503)
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      statusCode: 503,
    });
  });

  it('6. maps network errors to NETWORK_ERROR', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });

  it('7. maps request header timeout and response body timeout to TIMEOUT', async () => {
    const hangingHeadersFetch = vi.fn<typeof fetch>().mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason);
          });
        })
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: hangingHeadersFetch,
        env: VALID_ENV,
        timeoutMs: 25,
      })
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
    });

    const hangingBodyFetch = vi.fn<typeof fetch>().mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => new Promise<string>(() => undefined),
    } as unknown as Response);

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: hangingBodyFetch,
        env: VALID_ENV,
        timeoutMs: 25,
      })
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('8. rejects empty candidate responses with INVALID_MODEL_OUTPUT', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeJsonResponse({ candidates: [] }))
      .mockResolvedValueOnce(
        makeJsonResponse({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: '   ' }] },
            },
          ],
        })
      );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
  });

  it('9. rejects malformed JSON output with INVALID_MODEL_OUTPUT without leaking raw output', async () => {
    const rawBadOutput = '{"goal": "unterminated-raw-output-secret';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: rawBadOutput }] },
          },
        ],
      })
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toSatisfy((err: unknown) => {
      const adapterErr = err as LlmAdapterError;
      expect(adapterErr.code).toBe('INVALID_MODEL_OUTPUT');
      expect(adapterErr.message).not.toContain('unterminated-raw-output-secret');
      expect(adapterErr.message).not.toContain(BASE_INPUT.requestText);
      return true;
    });
  });

  it('10. rejects truncated model output (MAX_TOKENS) with INVALID_MODEL_OUTPUT', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({
        candidates: [
          {
            finishReason: 'MAX_TOKENS',
            content: { parts: [{ text: '{"goal": "Salon' }] },
          },
        ],
      })
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
  });

  it('11. rejects prompt-blocked and safety-blocked responses with MODEL_BLOCKED', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        makeJsonResponse({
          promptFeedback: { blockReason: 'SAFETY' },
        })
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          candidates: [
            {
              finishReason: 'SAFETY',
              content: { parts: [] },
            },
          ],
        })
      );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({ code: 'MODEL_BLOCKED' });

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({ code: 'MODEL_BLOCKED' });
  });

  it('12. ignores thought parts and concatenates only non-thought text parts', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'internal reasoning {not json}' },
                { text: '{"goal":' },
                { thought: true, text: 'more thoughts' },
                { text: '"Salon website"}' },
              ],
            },
          },
        ],
      })
    );

    const result = await generateStructuredJson(BASE_INPUT, {
      fetchImpl: fetchMock,
      env: VALID_ENV,
    });

    expect(result.output).toEqual({ goal: 'Salon website' });
  });

  it('13. sends exact Gemini REST endpoint, auth headers, separate user/system fields, and structured-output config', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: '{"goal":"ok"}' }] },
          },
        ],
      })
    );

    await generateStructuredJson(BASE_INPUT, {
      fetchImpl: fetchMock,
      env: VALID_ENV,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${APPROVED_GEMINI_MODEL}:generateContent`
    );
    expect(calledInit?.method).toBe('POST');
    expect(calledInit?.headers).toEqual({
      'Content-Type': 'application/json',
      'x-goog-api-key': VALID_ENV.GEMINI_API_KEY,
    });
    expect(calledInit?.signal).toBeInstanceOf(AbortSignal);

    const parsedBody = JSON.parse(String(calledInit?.body));
    expect(parsedBody).toEqual({
      systemInstruction: {
        parts: [{ text: BASE_INPUT.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: BASE_INPUT.requestText }],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: SAMPLE_SCHEMA,
        maxOutputTokens: DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
        thinkingConfig: {
          thinkingLevel: 'MINIMAL',
        },
      },
    });
    expect(JSON.stringify(parsedBody.systemInstruction)).not.toContain(
      BASE_INPUT.requestText
    );
  });

  it('14. performs zero automatic retries on failure', async () => {
    const rateLimitedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(makeJsonResponse({}, 429));
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: rateLimitedFetch,
        env: VALID_ENV,
      })
    ).rejects.toBeInstanceOf(LlmAdapterError);
    expect(rateLimitedFetch).toHaveBeenCalledTimes(1);

    const serverErrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(makeJsonResponse({}, 503));
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: serverErrFetch,
        env: VALID_ENV,
      })
    ).rejects.toBeInstanceOf(LlmAdapterError);
    expect(serverErrFetch).toHaveBeenCalledTimes(1);

    const networkErrFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError('ECONNRESET'));
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: networkErrFetch,
        env: VALID_ENV,
      })
    ).rejects.toBeInstanceOf(LlmAdapterError);
    expect(networkErrFetch).toHaveBeenCalledTimes(1);
  });

  it('15. rejects null, primitive, and array response envelopes with PROVIDER_ERROR', async () => {
    for (const rawEnvelope of ['null', '42', '"text"', 'true', '[1, 2]']) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(rawEnvelope, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      await expect(
        generateStructuredJson(BASE_INPUT, {
          fetchImpl: fetchMock,
          env: VALID_ENV,
        })
      ).rejects.toMatchObject({
        name: 'LlmAdapterError',
        code: 'PROVIDER_ERROR',
      });
    }
  });

  it('16. rejects invalid outer JSON with PROVIDER_ERROR without leaking raw payload', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('{invalid-outer-envelope-secret', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: fetchMock,
        env: VALID_ENV,
      })
    ).rejects.toSatisfy((err: unknown) => {
      const adapterErr = err as LlmAdapterError;
      expect(adapterErr.code).toBe('PROVIDER_ERROR');
      expect(adapterErr.message).not.toContain('invalid-outer-envelope-secret');
      return true;
    });
  });

  it('17. rejects malformed nested candidate, content, parts, and promptFeedback structures', async () => {
    const malformedEnvelopes: Array<{
      payload: unknown;
      expectedCode: LlmAdapterError['code'];
    }> = [
      { payload: { promptFeedback: 'invalid' }, expectedCode: 'PROVIDER_ERROR' },
      { payload: { candidates: 'not-an-array' }, expectedCode: 'PROVIDER_ERROR' },
      { payload: { candidates: [null] }, expectedCode: 'INVALID_MODEL_OUTPUT' },
      {
        payload: { candidates: [{ finishReason: 123 }] },
        expectedCode: 'INVALID_MODEL_OUTPUT',
      },
      {
        payload: { candidates: [{ finishReason: 'STOP', content: null }] },
        expectedCode: 'INVALID_MODEL_OUTPUT',
      },
      {
        payload: {
          candidates: [{ finishReason: 'STOP', content: { parts: 'bad' } }],
        },
        expectedCode: 'INVALID_MODEL_OUTPUT',
      },
      {
        payload: {
          candidates: [{ finishReason: 'STOP', content: { parts: [null] } }],
        },
        expectedCode: 'INVALID_MODEL_OUTPUT',
      },
      {
        payload: {
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text: 123 }] } },
          ],
        },
        expectedCode: 'INVALID_MODEL_OUTPUT',
      },
    ];

    for (const { payload, expectedCode } of malformedEnvelopes) {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(makeJsonResponse(payload));

      await expect(
        generateStructuredJson(BASE_INPUT, {
          fetchImpl: fetchMock,
          env: VALID_ENV,
        })
      ).rejects.toMatchObject({
        name: 'LlmAdapterError',
        code: expectedCode,
      });
    }
  });

  it('18. does not block or leak rejections when error-response body.cancel hangs or rejects', async () => {
    const cancelHangSpy = vi.fn(() => new Promise<void>(() => undefined));
    const hangingCancelFetch = vi.fn<typeof fetch>().mockResolvedValueOnce({
      ok: false,
      status: 503,
      body: { cancel: cancelHangSpy },
    } as unknown as Response);

    const startedAt = Date.now();
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: hangingCancelFetch,
        env: VALID_ENV,
        timeoutMs: 200,
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      statusCode: 503,
    });
    expect(Date.now() - startedAt).toBeLessThan(150);
    expect(cancelHangSpy).toHaveBeenCalledTimes(1);

    const cancelRejectSpy = vi.fn(() =>
      Promise.reject(new Error('stream cancel failed'))
    );
    const rejectingCancelFetch = vi.fn<typeof fetch>().mockResolvedValueOnce({
      ok: false,
      status: 429,
      body: { cancel: cancelRejectSpy },
    } as unknown as Response);

    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: rejectingCancelFetch,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
    });
    expect(cancelRejectSpy).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });

  it('19. attaches distinct failureStage and statusCode across upstream HTTP, envelope, and timeout failures', async () => {
    const httpErrFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({ error: { message: 'secret upstream failure' } }, 502)
    );
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: httpErrFetch,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      statusCode: 502,
      failureStage: 'upstream_http_error',
    });

    const badJsonFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('not-json', { status: 200 })
    );
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: badJsonFetch,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      statusCode: 200,
      failureStage: 'envelope_json_parse',
    });

    const badEnvelopeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      makeJsonResponse({ candidates: 'invalid' }, 200)
    );
    await expect(
      generateStructuredJson(BASE_INPUT, {
        fetchImpl: badEnvelopeFetch,
        env: VALID_ENV,
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      statusCode: 200,
      failureStage: 'envelope_shape',
    });
  });
});

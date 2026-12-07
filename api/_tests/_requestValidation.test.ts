import { describe, expect, it, vi } from 'vitest';
import { HttpRequestError } from '../_lib/httpErrors';
import {
  MAX_REQUEST_BODY_BYTES,
  MAX_REQUEST_TEXT_LENGTH,
  validateMapRequest,
} from '../_lib/requestValidation';

const ENDPOINT_URL = 'https://example.test/api/map-request';

function makePostRequest(
  body: string,
  contentType: string | null = 'application/json'
): Request {
  const headers = new Headers();
  if (contentType !== null) {
    headers.set('Content-Type', contentType);
  }
  return new Request(ENDPOINT_URL, {
    method: 'POST',
    headers,
    body,
  });
}

describe('validateMapRequest', () => {
  it('accepts a valid POST JSON request', async () => {
    const req = makePostRequest(
      JSON.stringify({
        requestText: 'Build a salon booking website.',
        consentGiven: true,
      })
    );

    const validated = await validateMapRequest(req);
    expect(validated).toEqual({
      requestText: 'Build a salon booking website.',
      consentGiven: true,
    });
  });

  it('preserves exact original whitespace without trimming or altering requestText', async () => {
    const originalText = '  Build a website\n\twith a contact form.   \n';
    const req = makePostRequest(
      JSON.stringify({
        requestText: originalText,
        consentGiven: true,
      }),
      'application/json; charset=utf-8'
    );

    const validated = await validateMapRequest(req);
    expect(validated.requestText).toBe(originalText);
  });

  it('rejects GET and other non-POST methods with HTTP 405 and Allow: POST', async () => {
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const req = new Request(ENDPOINT_URL, { method });
      await expect(validateMapRequest(req)).rejects.toMatchObject({
        name: 'HttpRequestError',
        status: 405,
        errorCode: 'METHOD_NOT_ALLOWED',
        headers: { Allow: 'POST' },
      });
    }
  });

  it('rejects missing or non-JSON content types with HTTP 415', async () => {
    const body = JSON.stringify({
      requestText: 'Valid request',
      consentGiven: true,
    });

    for (const contentType of [
      null,
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data',
    ]) {
      await expect(
        validateMapRequest(makePostRequest(body, contentType))
      ).rejects.toMatchObject({
        status: 415,
        errorCode: 'UNSUPPORTED_MEDIA_TYPE',
      });
    }
  });

  it('rejects malformed or empty JSON bodies with HTTP 400', async () => {
    for (const raw of ['', '   ', '{invalid-json', '{"requestText": "hi"']) {
      await expect(
        validateMapRequest(makePostRequest(raw))
      ).rejects.toMatchObject({
        status: 400,
        errorCode: 'INVALID_JSON',
      });
    }
  });

  it('rejects missing, false, or string "true" consentGiven with HTTP 400', async () => {
    const invalidConsentBodies = [
      { requestText: 'Build a landing page.' },
      { requestText: 'Build a landing page.', consentGiven: false },
      { requestText: 'Build a landing page.', consentGiven: 'true' },
      { requestText: 'Build a landing page.', consentGiven: 1 },
    ];

    for (const payload of invalidConsentBodies) {
      await expect(
        validateMapRequest(makePostRequest(JSON.stringify(payload)))
      ).rejects.toMatchObject({
        status: 400,
        errorCode: 'CONSENT_REQUIRED',
      });
    }
  });

  it('rejects missing, empty, whitespace-only, and non-string requestText with HTTP 400', async () => {
    const invalidRequestPayloads = [
      { consentGiven: true },
      { requestText: '', consentGiven: true },
      { requestText: '   \n\t  ', consentGiven: true },
      { requestText: 123, consentGiven: true },
      { requestText: null, consentGiven: true },
      { requestText: ['website'], consentGiven: true },
      { requestText: { text: 'website' }, consentGiven: true },
    ];

    for (const payload of invalidRequestPayloads) {
      await expect(
        validateMapRequest(makePostRequest(JSON.stringify(payload)))
      ).rejects.toMatchObject({
        status: 400,
        errorCode: 'INVALID_REQUEST',
      });
    }
  });

  it('accepts exactly 8000 characters and rejects > 8000 characters with HTTP 413', async () => {
    const exactLimitText = 'a'.repeat(MAX_REQUEST_TEXT_LENGTH);
    const validReq = makePostRequest(
      JSON.stringify({
        requestText: exactLimitText,
        consentGiven: true,
      })
    );

    const validated = await validateMapRequest(validReq);
    expect(validated.requestText).toHaveLength(MAX_REQUEST_TEXT_LENGTH);

    const oversizedText = 'a'.repeat(MAX_REQUEST_TEXT_LENGTH + 1);
    const oversizedReq = makePostRequest(
      JSON.stringify({
        requestText: oversizedText,
        consentGiven: true,
      })
    );

    await expect(validateMapRequest(oversizedReq)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('rejects null, array, and primitive JSON bodies with HTTP 400 without leaking raw input', async () => {
    const sentinel = 'SENSITIVE_SYNTHETIC_CLIENT_TEXT';
    for (const raw of ['null', '[]', '[1, 2]', `"${sentinel}"`, '42', 'true']) {
      await expect(
        validateMapRequest(makePostRequest(raw))
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(HttpRequestError);
        const httpErr = err as HttpRequestError;
        expect(httpErr.status).toBe(400);
        expect(httpErr.errorCode).toBe('INVALID_REQUEST');
        expect(httpErr.message).not.toContain(sentinel);
        return true;
      });
    }
  });

  it('rejects bodies exceeding 65536 bytes via declared Content-Length before reading the stream', async () => {
    const pullSpy = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull: pullSpy,
    });
    const req = new Request(ENDPOINT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(MAX_REQUEST_BODY_BYTES + 1),
      },
      body: stream,
      duplex: 'half',
    } as RequestInit);

    await expect(validateMapRequest(req)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
    expect(pullSpy).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies without Content-Length or with an inaccurately small Content-Length', async () => {
    const oversizedJson = JSON.stringify({
      requestText: 'ok',
      consentGiven: true,
      extra: 'x'.repeat(MAX_REQUEST_BODY_BYTES),
    });
    const bytes = new TextEncoder().encode(oversizedJson);
    expect(bytes.byteLength).toBeGreaterThan(MAX_REQUEST_BODY_BYTES);

    const noLengthReq = new Request(ENDPOINT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);

    await expect(validateMapRequest(noLengthReq)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });

    const fakeSmallLengthReq = new Request(ENDPOINT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '100',
      },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);

    await expect(validateMapRequest(fakeSmallLengthReq)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('stops consuming streamed chunks immediately when cumulative bytes cross 65536', async () => {
    const chunks = [
      new Uint8Array(30_000).fill(0x61),
      new Uint8Array(30_000).fill(0x61),
      new Uint8Array(5_537).fill(0x61), // cumulative 65_537 -> triggers 413
      new Uint8Array(1_000).fill(0x61), // must never be read
    ];
    let index = 0;
    const pullSpy = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    });

    const req = new Request(ENDPOINT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: new ReadableStream<Uint8Array>({ pull: pullSpy }),
      duplex: 'half',
    } as RequestInit);

    await expect(validateMapRequest(req)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
    expect(index).toBe(3);
  });

  it('accepts an exact 65536-byte valid JSON payload and rejects oversized irrelevant properties', async () => {
    const prefix = '{"consentGiven":true,"requestText":"Build site","pad":"';
    const suffix = '"}';
    const padLen =
      MAX_REQUEST_BODY_BYTES -
      Buffer.byteLength(prefix, 'utf8') -
      Buffer.byteLength(suffix, 'utf8');
    const exactBody = `${prefix}${'p'.repeat(padLen)}${suffix}`;
    expect(Buffer.byteLength(exactBody, 'utf8')).toBe(MAX_REQUEST_BODY_BYTES);

    const exactReq = makePostRequest(exactBody);
    const validated = await validateMapRequest(exactReq);
    expect(validated).toEqual({
      requestText: 'Build site',
      consentGiven: true,
    });

    const overByOneBody = `${prefix}${'p'.repeat(padLen + 1)}${suffix}`;
    expect(Buffer.byteLength(overByOneBody, 'utf8')).toBe(
      MAX_REQUEST_BODY_BYTES + 1
    );
    await expect(
      validateMapRequest(makePostRequest(overByOneBody))
    ).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('decodes multibyte UTF-8 characters split across chunks while preserving exact requestText', async () => {
    const originalText = '  Salon 🎉 booking 漢 café  ';
    const fullBytes = new TextEncoder().encode(
      JSON.stringify({ requestText: originalText, consentGiven: true })
    );

    // Find byte offsets inside the 4-byte emoji '🎉' and 3-byte '漢' to force mid-character splits
    const splitPoints = [15, 34, 37, 45];
    const chunkSlices: Uint8Array[] = [];
    let prev = 0;
    for (const point of splitPoints) {
      if (point > prev && point < fullBytes.byteLength) {
        chunkSlices.push(fullBytes.slice(prev, point));
        prev = point;
      }
    }
    chunkSlices.push(fullBytes.slice(prev));

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const slice of chunkSlices) {
          controller.enqueue(slice);
        }
        controller.close();
      },
    });

    const req = new Request(ENDPOINT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);

    const validated = await validateMapRequest(req);
    expect(validated.requestText).toBe(originalText);
  });

  it('handles hanging/rejecting cancellation and stream-read failures safely without converting 413 to 400', async () => {
    const hangingCancelSpy = vi.fn(() => new Promise<void>(() => undefined));
    const hangingCancelRequest = {
      method: 'POST',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: {
        getReader() {
          return {
            read: vi.fn().mockResolvedValueOnce({
              done: false,
              value: new Uint8Array(MAX_REQUEST_BODY_BYTES + 1),
            }),
            cancel: hangingCancelSpy,
            releaseLock: vi.fn(),
          };
        },
      },
    } as unknown as Request;

    await expect(validateMapRequest(hangingCancelRequest)).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
    expect(hangingCancelSpy).toHaveBeenCalledTimes(1);

    const rejectingCancelSpy = vi.fn(() =>
      Promise.reject(new Error('cancel failure'))
    );
    const rejectingCancelRequest = {
      method: 'POST',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: {
        getReader() {
          return {
            read: vi.fn().mockResolvedValueOnce({
              done: false,
              value: new Uint8Array(MAX_REQUEST_BODY_BYTES + 5),
            }),
            cancel: rejectingCancelSpy,
            releaseLock: vi.fn(),
          };
        },
      },
    } as unknown as Request;

    await expect(
      validateMapRequest(rejectingCancelRequest)
    ).rejects.toMatchObject({
      status: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
    expect(rejectingCancelSpy).toHaveBeenCalledTimes(1);

    const readFailureRequest = {
      method: 'POST',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: {
        getReader() {
          return {
            read: vi.fn().mockRejectedValueOnce(new Error('stream aborted')),
            cancel: vi.fn(),
            releaseLock: vi.fn(),
          };
        },
      },
    } as unknown as Request;

    await expect(validateMapRequest(readFailureRequest)).rejects.toMatchObject({
      status: 400,
      errorCode: 'INVALID_JSON',
    });
    await Promise.resolve();
  });
});

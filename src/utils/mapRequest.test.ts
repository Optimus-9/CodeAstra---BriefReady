import { describe, expect, it, vi } from 'vitest';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import {
  getMapRequestBodyBytes,
  MAX_REQUEST_BODY_BYTES,
  MAX_REQUEST_CODE_UNITS,
  sanitizeErrorMessage,
  submitMapRequest,
  validateMapRequestInput,
} from './mapRequest';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html' },
  });
}

describe('mapRequest client and failure handling', () => {
  it('validates empty, character-limit, and UTF-8 byte-limit inputs before submission', () => {
    expect(validateMapRequestInput('   \n\t ').ok).toBe(false);
    const maxChars = validateMapRequestInput('x'.repeat(MAX_REQUEST_CODE_UNITS));
    expect(maxChars.ok).toBe(true);
    if (maxChars.ok) {
      expect(maxChars.byteLength).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
    }
    expect(validateMapRequestInput('x'.repeat(MAX_REQUEST_CODE_UNITS + 1)).ok).toBe(false);
    expect(getMapRequestBodyBytes('hello')).toBe(
      new TextEncoder().encode(JSON.stringify({ requestText: 'hello', consentGiven: true })).length
    );
  });

  it('fails closed without consent or provider disclosure and never calls fetch', async () => {
    const fetchMock = vi.fn();
    const controller = new AbortController();

    const noDisclosure = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: false,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: fetchMock,
    });
    expect(noDisclosure.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const noConsent = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: false,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: fetchMock,
    });
    expect(noConsent.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends exact unnormalized requestText and returns validated mapping once without retries', async () => {
    const rawText = '  Build a salon website where customers can request appointments. No customer accounts.  \n';
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: true, mapping: MOCK_MAPPINGS.salon_scopelens }, 200)
    );
    const controller = new AbortController();

    const result = await submitMapRequest({
      requestText: rawText,
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/map-request');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      requestText: rawText,
      consentGiven: true,
    });
    expect(result).toEqual({ ok: true, mapping: MOCK_MAPPINGS.salon_scopelens });
  });

  it.each([
    [400, 'BAD_REQUEST', 'Missing consent'],
    [405, 'METHOD_NOT_ALLOWED', 'Only POST allowed'],
    [413, 'PAYLOAD_TOO_LARGE', 'Request body too large'],
    [415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json'],
    [422, 'PROVIDER_BLOCKED', 'Safety filter blocked'],
    [429, 'RATE_LIMITED', 'Too many requests'],
    [500, 'CONFIG_ERROR', 'Server misconfiguration'],
    [502, 'PROVIDER_ERROR', 'Invalid model JSON'],
    [504, 'TIMEOUT', 'Provider timed out'],
  ])('handles HTTP %i JSON error envelope without retrying', async (status, errorCode, message) => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: false, errorCode, message, fallbackAvailable: true }, status)
    );
    const controller = new AbortController();

    const result = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    if (!result.ok && !result.aborted) {
      expect(result.status).toBe(status);
      expect(result.message.length).toBeGreaterThan(10);
    }
  });

  it.each([404, 405, 413, 415, 429, 500, 502, 504])(
    'handles non-JSON platform error for HTTP %i cleanly',
    async (status) => {
      const fetchMock = vi.fn(async () => textResponse('<html>Bad Gateway</html>', status));
      const controller = new AbortController();

      const result = await submitMapRequest({
        requestText: 'Build a modern website.',
        consentGiven: true,
        providerDisclosureConfigured: true,
        signal: controller.signal,
        isTimedOut: () => false,
        fetchImpl: fetchMock,
      });

      expect(result.ok).toBe(false);
      if (!result.ok && !result.aborted) {
        expect(result.status).toBe(status);
        expect(result.message).not.toContain('<html>');
      }
    }
  );

  it('rejects malformed 200 success responses and inconsistent ok:true on 500', async () => {
    const controller = new AbortController();

    const malformed = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(async () => jsonResponse({ ok: true, mapping: { goal: 'Incomplete' } }, 200)),
    });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.message).toContain('contract');

    const inconsistent = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(async () => jsonResponse({ ok: true, mapping: MOCK_MAPPINGS.baseline_vague }, 500)),
    });
    expect(inconsistent.ok).toBe(false);
  });

  it('handles network disconnection, user cancellation, and timeout distinctly without retrying', async () => {
    const controller = new AbortController();
    const netFail = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    expect(netFail.ok).toBe(false);
    if (!netFail.ok) {
      expect(netFail.aborted).toBe(false);
      expect(netFail.message).toContain('Manual Mode');
    }

    const cancelCtrl = new AbortController();
    cancelCtrl.abort();
    const canceled = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: cancelCtrl.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(async () => {
        throw new DOMException('Aborted', 'AbortError');
      }),
    });
    expect(canceled.ok).toBe(false);
    if (!canceled.ok && canceled.aborted) {
      expect(canceled.timedOut).toBe(false);
    }

    const timeoutCtrl = new AbortController();
    timeoutCtrl.abort();
    const timedOut = await submitMapRequest({
      requestText: 'Build a modern website.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: timeoutCtrl.signal,
      isTimedOut: () => true,
      fetchImpl: vi.fn(async () => {
        throw new DOMException('Aborted', 'AbortError');
      }),
    });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok && timedOut.aborted) {
      expect(timedOut.timedOut).toBe(true);
      expect(timedOut.message).toContain('timed out');
    }
  });

  it('sanitizes stack traces, HTML, and credential strings from backend messages', () => {
    const dirty =
      '<b>Error</b> AIzaSyDemoSecretKey12345 AQ.Ab8RN6MockSecretTokenForUnitTestCheck012345 GEMINI_API_KEY\n  at handler (/app/api/map.ts:12:3)';
    const clean = sanitizeErrorMessage(dirty);
    expect(clean).not.toContain('<b>');
    expect(clean).not.toContain('AIzaSyDemoSecretKey12345');
    expect(clean).not.toContain('AQ.Ab8RN6');
    expect(clean).not.toContain('GEMINI_API_KEY');
    expect(clean).not.toContain('/app/api/map.ts');
  });

  it('handles HTTP 403 regional/origin denial and valid Retry-After headers without retrying', async () => {
    const controller = new AbortController();
    const denied = await submitMapRequest({
      requestText: 'Build a booking site.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(async () => textResponse('Forbidden', 403)),
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok && !denied.aborted) {
      expect(denied.status).toBe(403);
      expect(denied.message).toContain('Manual Mode');
      expect(denied.retryAfterSeconds).toBeUndefined();
    }

    const rateLimited = await submitMapRequest({
      requestText: 'Build a booking site.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: false,
              errorCode: 'RATE_LIMITED',
              message: 'Too busy',
              fallbackAvailable: true,
            }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'Retry-After': '15',
              },
            }
          )
      ),
    });
    expect(rateLimited.ok).toBe(false);
    if (!rateLimited.ok && !rateLimited.aborted) {
      expect(rateLimited.status).toBe(429);
      expect(rateLimited.retryAfterSeconds).toBe(15);
      expect(rateLimited.message).toContain('15s');
    }

    const badRetryAfter = await submitMapRequest({
      requestText: 'Build a booking site.',
      consentGiven: true,
      providerDisclosureConfigured: true,
      signal: controller.signal,
      isTimedOut: () => false,
      fetchImpl: vi.fn(
        async () =>
          new Response('Service Unavailable', {
            status: 503,
            headers: {
              'Content-Type': 'text/plain',
              'Retry-After': 'not-a-number',
            },
          })
      ),
    });
    expect(badRetryAfter.ok).toBe(false);
    if (!badRetryAfter.ok && !badRetryAfter.aborted) {
      expect(badRetryAfter.status).toBe(503);
      expect(badRetryAfter.retryAfterSeconds).toBeUndefined();
    }
  });
});

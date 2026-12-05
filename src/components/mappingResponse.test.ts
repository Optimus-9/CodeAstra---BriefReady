import { describe, expect, it } from 'vitest';
import { responseSchema } from './mappingResponse';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import { SAMPLE_REQUESTS } from '../data/sampleRequests';
import { evaluateProjectState } from '../engine';

describe('interim mapping contract guard', () => {
  for (const preset of SAMPLE_REQUESTS) {
    it(`preserves the existing mapping for ${preset.id} through engine initialization`, () => {
      const original = structuredClone(MOCK_MAPPINGS[preset.id]);
      const result = responseSchema.safeParse({ ok: true, mapping: original });
      if (!result.success) throw result.error;
      if (!result.data.ok) throw new Error('Expected success response');
      expect(result.data.mapping).toEqual(original);
      const actual = evaluateProjectState({ originalRequest: preset.requestText, mapping: structuredClone(result.data.mapping), mappingMode: 'ai' });
      const expected = evaluateProjectState({ originalRequest: preset.requestText, mapping: structuredClone(original), mappingMode: 'ai' });
      expect(actual).toEqual(expected);
      expect(actual.originalRequest).toBe(preset.requestText);
    });
  }

  it('rejects unsupported decision metadata instead of silently stripping it', () => {
    const fixture = structuredClone(MOCK_MAPPINGS.salon_scopelens);
    // These are deliberate unsupported-field examples, not approved contract additions.
    const explicitItems = fixture.explicitItems.map((item, index) => index === 0
      ? { ...item, decisionId: 'booking_workflow', selectedOptions: ['live_reservation'] }
      : item);
    const parsed = responseSchema.safeParse({ ok: true, mapping: { ...fixture, explicitItems } });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown metadata on capability candidates and the mapping root', () => {
    const fixture = structuredClone(MOCK_MAPPINGS.salon_scopelens);
    const capabilities = fixture.capabilities.map((item, index) => index === 0 ? { ...item, unsupportedField: true } : item);
    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, capabilities } }).success).toBe(false);
    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, unsupportedField: true } }).success).toBe(false);
  });

  it('accepts the agreed failure envelope', () => {
    const failure = { ok: false, errorCode: 'TIMEOUT', message: 'Request timed out', fallbackAvailable: true };
    expect(responseSchema.parse(failure)).toEqual(failure);
  });
});

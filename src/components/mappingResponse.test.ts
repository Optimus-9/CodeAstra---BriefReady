import { describe, expect, it } from 'vitest';
import { responseSchema } from './mappingResponse';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import { SAMPLE_REQUESTS } from '../data/sampleRequests';
import { evaluateProjectState, reviewCapability, reviewRequirementItem } from '../engine';
import type { SemanticMappingCandidate } from '../types/brief';

describe('canonical shared mappingSchema response validation', () => {
  for (const preset of SAMPLE_REQUESTS) {
    it(`preserves the canonical mapping for ${preset.id} through engine initialization`, () => {
      const original = structuredClone(MOCK_MAPPINGS[preset.id]);
      const result = responseSchema.safeParse({ ok: true, mapping: original });
      if (!result.success) throw result.error;
      if (!result.data.ok) throw new Error('Expected success response');
      expect(result.data.mapping).toEqual(original);

      const actual = evaluateProjectState({
        originalRequest: preset.requestText,
        mapping: structuredClone(result.data.mapping),
        mappingMode: 'ai',
      });
      const expected = evaluateProjectState({
        originalRequest: preset.requestText,
        mapping: structuredClone(original),
        mappingMode: 'ai',
      });
      expect(actual).toEqual(expected);
      expect(actual.originalRequest).toBe(preset.requestText);
    });
  }

  it('preserves live reservation decisionId/selectedOptions and actor-specific accessPolicy through engine evaluation and review', () => {
    const requestText = 'Build a salon website with live reservations. Customers do not need accounts, but staff must log in.';
    const mapping: SemanticMappingCandidate = {
      goal: 'Build a salon website with live reservations',
      capabilities: [
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'live reservations',
          confidence: 'high',
        },
        {
          id: 'access',
          actor: 'customer',
          applicability: 'excluded',
          accessPolicy: 'non_mandatory',
          constraint: 'Customers do not need accounts',
          quote: 'Customers do not need accounts',
          confidence: 'high',
        },
        {
          id: 'access',
          actor: 'staff',
          applicability: 'candidate_active',
          accessPolicy: 'required',
          quote: 'staff must log in',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_workflow',
          value: 'Live slot reservations',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'live reservations',
          reason: 'Client explicitly requested live reservations.',
          capabilityId: 'booking',
          decisionId: 'booking_workflow',
          selectedOptions: ['live_reservation'],
        },
        {
          field: 'mandatory_customer_accounts_exclusion',
          value: 'Customers do not need accounts',
          status: 'Confirmed',
          polarity: 'negative_constraint',
          owner: 'shared',
          actor: 'customer',
          quote: 'Customers do not need accounts',
          reason: 'Customer accounts are not mandatory.',
          capabilityId: 'access',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const parsed = responseSchema.safeParse({ ok: true, mapping });
    expect(parsed.success).toBe(true);
    if (!parsed.success || !parsed.data.ok) throw new Error('Expected valid mapping');

    expect(parsed.data.mapping.explicitItems[0].decisionId).toBe('booking_workflow');
    expect(parsed.data.mapping.explicitItems[0].selectedOptions).toEqual(['live_reservation']);
    expect(parsed.data.mapping.capabilities[1].accessPolicy).toBe('non_mandatory');
    expect(parsed.data.mapping.capabilities[2].accessPolicy).toBe('required');

    let state = evaluateProjectState({
      originalRequest: requestText,
      mapping: structuredClone(parsed.data.mapping),
      mappingMode: 'ai',
    });

    const bookingItem = state.requirements.find((r) => r.decisionId === 'booking_workflow');
    expect(bookingItem?.selectedOptions).toEqual(['live_reservation']);

    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewRequirementItem(state, bookingItem!.id, 'human_verified');

    expect(state.questions.some((q) => q.decisionId === 'slot_availability')).toBe(true);
    expect(state.questions.some((q) => q.decisionId === 'reservation_state')).toBe(true);
    expect(
      state.requirements.some((r) => r.decisionId === 'booking_conflict_handling' && r.status === 'Missing')
    ).toBe(true);
    expect(state.questions.some((q) => q.decisionId === 'booking_workflow')).toBe(false);
  });

  it('rejects unknown properties, invalid accessPolicy, and malformed arrays strictly', () => {
    const fixture = structuredClone(MOCK_MAPPINGS.salon_scopelens);

    const badCapUnknown = fixture.capabilities.map((item, idx) =>
      idx === 0 ? { ...item, secretField: true } : item
    );
    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, capabilities: badCapUnknown } }).success).toBe(false);

    const badAccessPolicy = fixture.capabilities.map((item, idx) =>
      idx === 0 ? { ...item, accessPolicy: 'always_free' } : item
    );
    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, capabilities: badAccessPolicy } }).success).toBe(false);

    const badSelectedOpts = fixture.explicitItems.map((item, idx) =>
      idx === 0 ? { ...item, selectedOptions: 'live_reservation' } : item
    );
    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, explicitItems: badSelectedOpts } }).success).toBe(false);

    expect(responseSchema.safeParse({ ok: true, mapping: { ...fixture, extraRoot: 1 } }).success).toBe(false);
  });

  it('accepts the agreed strict failure envelope and rejects unexpected fields', () => {
    const failure = { ok: false, errorCode: 'TIMEOUT', message: 'Request timed out', fallbackAvailable: true };
    expect(responseSchema.parse(failure)).toEqual(failure);
    expect(responseSchema.safeParse({ ...failure, stack: 'leak' }).success).toBe(false);
  });
});

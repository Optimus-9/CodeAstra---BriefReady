import { describe, expect, it } from 'vitest';
import {
  verifyMappingCandidates,
  verifyQuoteSpan,
  type TextRange,
} from '../src/engine/quoteVerifier';
import type { SemanticMappingCandidate } from '../src/types/brief';

describe('quoteVerifier', () => {
  it('enforces the exact substring invariant sourceText.slice(start, end) === quote', () => {
    const source =
      "Need a modern 3-page website with a contact form by Friday. We'll send the logo.";
    const quotes = ['3-page website', 'contact form', "We'll send the logo"];

    for (const quote of quotes) {
      const span = verifyQuoteSpan(source, quote);
      expect(span).not.toBeNull();
      expect(span!.verified).toBe(true);
      expect(source.slice(span!.start, span!.end)).toBe(span!.quote);
      expect(span!.quote).toBe(quote);
    }
  });

  it('disambiguates repeated occurrences using usedRanges without mutating unmatched slices', () => {
    const source = 'No accounts for guests, and no accounts for VIP visitors.';
    const usedRanges: TextRange[] = [];

    const first = verifyQuoteSpan(source, 'accounts', usedRanges);
    const second = verifyQuoteSpan(source, 'accounts', usedRanges);

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first!.start).toBe(3);
    expect(second!.start).toBe(31);
    expect(first!.start).not.toBe(second!.start);
    expect(source.slice(first!.start, first!.end)).toBe('accounts');
    expect(source.slice(second!.start, second!.end)).toBe('accounts');
  });

  it('maps whitespace-normalized quotes back to exact original source indices', () => {
    const source = 'Build a salon   website\nwith   appointment requests.';
    const span = verifyQuoteSpan(source, 'salon website with appointment requests');

    expect(span).not.toBeNull();
    expect(span!.verified).toBe(true);
    expect(source.slice(span!.start, span!.end)).toBe(span!.quote);
    expect(span!.quote).toBe('salon   website\nwith   appointment requests');
  });

  it('rejects paraphrased or hallucinated quotes and flags them unverified_quote', () => {
    const source =
      'Build a salon website where customers can request appointments. No customer accounts.';
    expect(verifyQuoteSpan(source, 'Stripe credit card checkout')).toBeNull();
    expect(verifyQuoteSpan(source, 'customers must sign in')).toBeNull();
    expect(verifyQuoteSpan(source, '   ')).toBeNull();

    const candidate: SemanticMappingCandidate = {
      goal: 'Salon site with payments',
      capabilities: [
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'request appointments',
          confidence: 'high',
        },
        {
          id: 'payments',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'online Stripe payments',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_capability',
          value: 'Appointment requests',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'request appointments',
          reason: 'Verified verbatim quote.',
          capabilityId: 'booking',
        },
        {
          field: 'hallucinated_checkout',
          value: 'Stripe checkout integration',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'clients pay via Stripe online',
          reason: 'Hallucinated payment requirement.',
          capabilityId: 'payments',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const result = verifyMappingCandidates(source, candidate);

    const hallucinatedItem = result.explicitItems.find(
      (i) => i.field === 'hallucinated_checkout'
    );
    expect(hallucinatedItem).toBeDefined();
    expect(hallucinatedItem!.status).toBe('Unclear');
    expect(hallucinatedItem!.reviewState).toBe('unverified_quote');
    expect(hallucinatedItem!.spans).toEqual([]);

    const hallucinatedCap = result.capabilities.find((c) => c.id === 'payments');
    expect(hallucinatedCap).toBeDefined();
    expect(hallucinatedCap!.applicability).toBe('inactive');
    expect(hallucinatedCap!.reviewState).toBe('unverified_quote');

    expect(result.unverifiedQuotes).toHaveLength(2);
    expect(result.unverifiedQuotes.every((u) => u.flag === 'unverified_quote')).toBe(
      true
    );
  });

  it('routes unknown capability IDs into review-only unmappedCandidates', () => {
    const source = 'Build a drone rental booking portal with telemetry tracking.';
    const candidate = {
      goal: 'Drone rental portal',
      capabilities: [
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'booking portal',
          confidence: 'high',
        },
        {
          id: 'drone_telemetry',
          actor: 'general',
          applicability: 'candidate_active',
          quote: 'telemetry tracking',
          confidence: 'uncertain',
        },
      ],
      explicitItems: [
        {
          field: 'flight_logs',
          value: 'Live drone telemetry feed',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'general',
          quote: 'telemetry tracking',
          reason: 'Outside 8-module registry.',
          capabilityId: 'drone_telemetry',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    } as unknown as SemanticMappingCandidate;

    const result = verifyMappingCandidates(source, candidate);

    expect(result.capabilities.some((c) => String(c.id) === 'drone_telemetry')).toBe(
      false
    );
    expect(result.explicitItems).toHaveLength(0);
    expect(result.unmappedCandidates).toHaveLength(2);
    expect(result.unmappedCandidates[0].quoteVerified).toBe(true);
  });
});

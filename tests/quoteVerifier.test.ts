import { describe, expect, it } from 'vitest';
import {
  findAllQuoteSpans,
  verifyMappingCandidates,
  verifyQuoteSpan,
  type TextRange,
} from '../src/engine/quoteVerifier';
import { evaluateProjectState, reviewRequirementItem } from '../src/engine/graphEngine';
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

  it('rejects paraphrased or case-mismatched quotes and flags them unverified_quote / invalid_evidence', () => {
    const source =
      'Build a salon website where customers can request appointments. No customer accounts.';
    expect(verifyQuoteSpan(source, 'Stripe credit card checkout')).toBeNull();
    expect(verifyQuoteSpan(source, 'customers must sign in')).toBeNull();
    expect(verifyQuoteSpan(source, 'no customer accounts')).toBeNull();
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
    expect(hallucinatedItem!.evidenceStatus).toBe('invalid_evidence');
    expect(hallucinatedItem!.spans).toEqual([]);

    const hallucinatedCap = result.capabilities.find((c) => c.id === 'payments');
    expect(hallucinatedCap).toBeDefined();
    expect(hallucinatedCap!.applicability).toBe('inactive');
    expect(hallucinatedCap!.reviewState).toBe('unverified_quote');
    expect(hallucinatedCap!.evidenceStatus).toBe('invalid_evidence');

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

  it('P1-4: flags repeated identical quotes as ambiguous_evidence until explicit span disambiguation while preserving legitimate shared single-span evidence', () => {
    const repeatedSource =
      'Guests need no accounts, while staff use accounts for approvals.';
    const allMatches = findAllQuoteSpans(repeatedSource, 'accounts');
    expect(allMatches).toHaveLength(2);
    for (const span of allMatches) {
      expect(repeatedSource.slice(span.start, span.end)).toBe(span.quote);
    }

    const ambiguousCandidate: SemanticMappingCandidate = {
      goal: 'Portal with staff login',
      capabilities: [
        {
          id: 'access',
          actor: 'staff',
          applicability: 'candidate_active',
          quote: 'accounts',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'staff_accounts',
          value: 'Staff accounts for approvals',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'staff',
          quote: 'accounts',
          reason: 'Ambiguous repeated quotation without actor disambiguation.',
          capabilityId: 'access',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const initial = evaluateProjectState({
      originalRequest: repeatedSource,
      mapping: ambiguousCandidate,
      mappingMode: 'ai',
    });

    const staffItem = initial.requirements.find(
      (r) => r.field === 'staff_accounts'
    );
    expect(staffItem?.hasAmbiguousEvidence).toBe(true);
    expect(staffItem?.evidenceStatus).toBe('ambiguous_evidence');
    expect(staffItem?.candidateSpans).toHaveLength(2);

    // Attempting human_verified without picking selectedSpanIndex must NOT silently confirm
    const withoutIndex = reviewRequirementItem(
      initial,
      staffItem!.id,
      'human_verified'
    );
    expect(withoutIndex.draftBrief.deliverablesChecklist).toEqual([]);
    expect(
      withoutIndex.requirements.find((r) => r.id === staffItem!.id)
        ?.hasAmbiguousEvidence
    ).toBe(true);

    // Explicitly selecting span index 1 ("accounts" in staff clause) verifies cleanly
    const disambiguated = reviewRequirementItem(
      initial,
      staffItem!.id,
      'human_verified',
      { selectedSpanIndex: 1 }
    );
    const resolvedItem = disambiguated.requirements.find(
      (r) => r.id === staffItem!.id
    );
    expect(resolvedItem?.hasAmbiguousEvidence).toBe(false);
    expect(resolvedItem?.evidenceStatus).toBe('verified_source');
    expect(resolvedItem?.spans[0].start).toBe(allMatches[1].start);
    expect(disambiguated.draftBrief.deliverablesChecklist).toHaveLength(1);

    // Legitimate shared overlapping evidence on a unique occurrence stays unambiguous
    const uniqueSource = 'Build a salon website where customers can request appointments.';
    const sharedResult = verifyMappingCandidates(uniqueSource, {
      goal: 'Salon appointments',
      capabilities: [
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'request appointments',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_capability',
          value: 'Appointment request flow',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'request appointments',
          reason: 'Shared single verbatim span.',
          capabilityId: 'booking',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    });
    expect(sharedResult.capabilities[0].hasAmbiguousEvidence).toBe(false);
    expect(sharedResult.explicitItems[0].hasAmbiguousEvidence).toBe(false);
    expect(sharedResult.explicitItems[0].evidenceStatus).toBe('verified_source');
  });
});

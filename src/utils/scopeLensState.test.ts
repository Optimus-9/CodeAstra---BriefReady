import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  reviewCapability,
  reviewRequirementItem,
  simulateScopeLens,
} from '../engine';
import { reconcileScopeLensState } from './scopeLensState';

describe('ScopeLens dependent control reconciliation (integrated 7cdf8d1 engine)', () => {
  const buildSalonState = () =>
    evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

  it('keeps selected dependent controls visible and editable after leaving diff.addedQuestions', () => {
    const actualState = buildSalonState();
    const snapshot = deepClone(actualState);

    const step1 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(step1.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');

    const step2 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
    });
    const diff = simulateScopeLens(actualState, step2.selections);

    expect(diff.addedQuestions.some((q) => q.decisionId === 'booking_conflict_handling')).toBe(false);
    expect(step2.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');
    expect(step2.selections.booking_conflict_handling).toEqual(['lock_on_confirm']);

    const step3 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(step3.selections).toEqual({ booking_workflow: ['live_reservation'] });
    expect(step3.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');

    expect(actualState).toEqual(snapshot);
  });

  it('clears only invalid descendants with reasons when switching parent while preserving independent compatible selections', () => {
    const actualState = buildSalonState();

    const withLiveAndDeposit = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['optional_deposit'],
    });
    expect(withLiveAndDeposit.applicableDecisions.map((d) => d.id)).toContain('payment_requirement');

    const switched = reconcileScopeLensState(actualState, {
      ...withLiveAndDeposit.selections,
      booking_workflow: ['manual_approval'],
    });
    expect(switched.selections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['optional_deposit'],
    });
    expect(switched.clearedReasons).toHaveLength(1);
    expect(switched.clearedReasons[0].toLowerCase()).toContain('booking conflict handling');
    expect(switched.applicableDecisions.map((d) => d.id)).toContain('staff_approval');
    expect(switched.applicableDecisions.map((d) => d.id)).toContain('request_form_fields');
    expect(switched.applicableDecisions.map((d) => d.id)).not.toContain('booking_conflict_handling');
  });

  it('derives baseline from human-verified initial decisions (Scenario D) rather than unreviewed ai_candidates', () => {
    const requestText = 'Build a salon website with live reservations.';
    let state = evaluateProjectState({
      originalRequest: requestText,
      mapping: {
        goal: 'Salon website with live reservations',
        capabilities: [
          {
            id: 'booking',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'live reservations',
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
            reason: 'Explicit live reservation model.',
            capabilityId: 'booking',
            decisionId: 'booking_workflow',
            selectedOptions: ['live_reservation'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    // Before human review, booking_workflow is NOT yet confirmed in scope
    const beforeReview = reconcileScopeLensState(state, {});
    expect(beforeReview.applicableDecisions.map((d) => d.id)).toContain('booking_workflow');
    expect(beforeReview.applicableDecisions.map((d) => d.id)).not.toContain('booking_conflict_handling');

    // After human review, booking_workflow=live_reservation becomes actual baseline -> children activate
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    const bookingItem = state.requirements.find((r) => r.decisionId === 'booking_workflow')!;
    state = reviewRequirementItem(state, bookingItem.id, 'human_verified');

    const afterReview = reconcileScopeLensState(state, {});
    expect(afterReview.applicableDecisions.map((d) => d.id)).not.toContain('booking_workflow');
    expect(afterReview.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');
    expect(afterReview.applicableDecisions.map((d) => d.id)).toContain('slot_availability');
  });

  it('activates child staff_authentication under staff_queue_portal while suppressing excluded customer_authentication', () => {
    let actualState = buildSalonState();
    actualState = reviewCapability(actualState, 'access', 'customer', 'human_verified');

    const sim = reconcileScopeLensState(actualState, {
      booking_workflow: ['manual_approval'],
      staff_approval: ['staff_queue_portal'],
      customer_authentication: ['required_account'],
    });

    expect(sim.selections.customer_authentication).toBeUndefined();
    expect(sim.applicableDecisions.map((d) => d.id)).not.toContain('customer_authentication');
    expect(sim.applicableDecisions.map((d) => d.id)).toContain('staff_authentication');

    const diff = simulateScopeLens(actualState, sim.selections);
    expect(diff.incompatibilityErrors).toEqual([]);
    expect(diff.addedQuestions.map((q) => q.decisionId)).toContain('staff_authentication');
  });
});

import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  reconcileScopeLens,
  reviewCapability,
  reviewRequirementItem,
} from '../engine';
import {
  applyScopeLensChange,
  extractHypotheticalSelections,
  resolveScopeLensView,
} from './scopeLensState';

describe('ScopeLens native engine reconciliation (reconcileScopeLens)', () => {
  const buildSalonState = () =>
    evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

  it('keeps selected applicable child controls visible and clears only invalidated descendants on parent switch (parent-first)', () => {
    const actualState = buildSalonState();
    const snapshot = deepClone(actualState);

    const step1 = applyScopeLensChange(actualState, {}, 'booking_workflow', ['live_reservation']);
    expect(
      step1.reconciliation.applicableDecisions.map((e) => e.decision.id)
    ).toContain('booking_conflict_handling');

    const step2 = applyScopeLensChange(
      actualState,
      step1.nextSelections,
      'booking_conflict_handling',
      ['lock_on_confirm']
    );
    expect(step2.reconciliation.diff.addedQuestions.some((q) => q.decisionId === 'booking_conflict_handling')).toBe(false);
    const conflictEntry = step2.reconciliation.applicableDecisions.find(
      (e) => e.decision.id === 'booking_conflict_handling'
    );
    expect(conflictEntry).toBeDefined();
    expect(conflictEntry?.selectedOptions).toEqual(['lock_on_confirm']);
    expect(conflictEntry?.source).toBe('hypothetical_override');
    expect(conflictEntry?.isAlreadySelected).toBe(true);

    // Add independent compatible selection
    const step3 = applyScopeLensChange(
      actualState,
      step2.nextSelections,
      'booking_deposit',
      ['optional_deposit']
    );
    expect(step3.nextSelections).toEqual({
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['optional_deposit'],
    });
    expect(
      step3.reconciliation.applicableDecisions.map((e) => e.decision.id)
    ).toContain('payment_requirement');

    // Switch parent to manual_approval -> booking_conflict_handling invalidated with reason, booking_deposit survives
    const step4 = applyScopeLensChange(
      actualState,
      step3.nextSelections,
      'booking_workflow',
      ['manual_approval']
    );
    expect(step4.nextSelections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['optional_deposit'],
    });
    expect(step4.invalidatedSelections).toHaveLength(1);
    expect(step4.invalidatedSelections[0].decisionId).toBe('booking_conflict_handling');
    expect(step4.invalidatedSelections[0].reason.length).toBeGreaterThan(10);
    expect(step4.reconciliation.diff.incompatibilityErrors).toEqual([]);
    expect(
      step4.reconciliation.applicableDecisions.map((e) => e.decision.id)
    ).toContain('staff_approval');

    // Clear booking_deposit override cleanly
    const step5 = applyScopeLensChange(actualState, step4.nextSelections, 'booking_deposit', []);
    expect(step5.nextSelections).toEqual({ booking_workflow: ['manual_approval'] });

    expect(actualState).toEqual(snapshot);
  });

  it('clears reservation_state on live_reservation -> manual_approval switch, preserves unrelated valid selections, and exposes manual_approval potential work with zero stale error', () => {
    let actualState = buildSalonState();
    actualState = reviewCapability(actualState, 'display_catalog', 'customer', 'human_verified');
    actualState = reviewCapability(actualState, 'booking', 'customer', 'human_verified');
    actualState = reviewCapability(actualState, 'access', 'customer', 'human_verified');
    for (const req of actualState.requirements.filter((r) => r.id.startsWith('req_exp_'))) {
      actualState = reviewRequirementItem(actualState, req.id, 'human_verified');
    }
    const snapshot = deepClone(actualState);

    const step1 = applyScopeLensChange(actualState, {}, 'booking_workflow', ['live_reservation']);
    const step2 = applyScopeLensChange(
      actualState,
      step1.nextSelections,
      'reservation_state',
      ['managed_db']
    );
    const step3 = applyScopeLensChange(
      actualState,
      step2.nextSelections,
      'booking_deposit',
      ['no_deposit']
    );
    expect(step3.nextSelections).toEqual({
      booking_workflow: ['live_reservation'],
      reservation_state: ['managed_db'],
      booking_deposit: ['no_deposit'],
    });

    // Switch booking_workflow from live_reservation to manual_approval
    const switched = applyScopeLensChange(
      actualState,
      step3.nextSelections,
      'booking_workflow',
      ['manual_approval']
    );

    expect(switched.nextSelections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['no_deposit'],
    });
    expect(switched.nextSelections.reservation_state).toBeUndefined();
    expect(switched.invalidatedSelections.map((i) => i.decisionId)).toEqual(['reservation_state']);
    expect(switched.reconciliation.diff.incompatibilityErrors).toEqual([]);
    expect(switched.reconciliation.diff.addedPotentialWork).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Appointment request submission form'),
        expect.stringContaining('Staff request notification'),
      ])
    );

    // Resolving view model directly also yields clean reconciled work with no blocking error
    const viewModel = resolveScopeLensView(actualState, {
      booking_workflow: ['manual_approval'],
      reservation_state: ['managed_db'],
      booking_deposit: ['no_deposit'],
    });
    expect(viewModel.reconciledHypotheticalSelections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['no_deposit'],
    });
    expect(viewModel.invalidatedSelections.map((i) => i.decisionId)).toEqual(['reservation_state']);
    expect(viewModel.reconciliation.diff.incompatibilityErrors).toEqual([]);
    expect(viewModel.reconciliation.diff.addedPotentialWork.length).toBeGreaterThan(0);

    expect(actualState).toEqual(snapshot);
  });

  it('converges identically under child-first and parent-first selection insertion orders', () => {
    const actualState = buildSalonState();

    const parentFirst = reconcileScopeLens(actualState, {
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
    });
    const childFirst = reconcileScopeLens(actualState, {
      booking_conflict_handling: ['lock_on_confirm'],
      booking_workflow: ['live_reservation'],
    });
    expect(childFirst.reconciledSelections).toEqual(parentFirst.reconciledSelections);
    expect(childFirst.applicableDecisions.map((d) => d.decision.id)).toEqual(
      parentFirst.applicableDecisions.map((d) => d.decision.id)
    );

    const invalidChildFirst = reconcileScopeLens(actualState, {
      booking_conflict_handling: ['lock_on_confirm'],
      booking_workflow: ['manual_approval'],
    });
    expect(invalidChildFirst.reconciledSelections).toEqual({
      booking_workflow: ['manual_approval'],
    });
    expect(invalidChildFirst.invalidatedSelections.map((i) => i.decisionId)).toContain(
      'booking_conflict_handling'
    );
  });

  it('never copies actual_baseline selections into user hypothetical override state and supports child-first review (E1)', () => {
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

    // E1 child-first / capability-later review order: review requirement item BEFORE reviewing capability
    const bookingItem = state.requirements.find((r) => r.decisionId === 'booking_workflow')!;
    state = reviewRequirementItem(state, bookingItem.id, 'human_verified');
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');

    const baselineRec = reconcileScopeLens(state, {});
    expect(baselineRec.actualBaselineSelections).toEqual({
      booking_workflow: ['live_reservation'],
    });
    expect(baselineRec.reconciledSelectionDetails.booking_workflow?.source).toBe('actual_baseline');
    // Actual baseline must NOT leak into hypothetical override selections
    expect(extractHypotheticalSelections(baselineRec)).toEqual({});
    expect(
      baselineRec.applicableDecisions.map((d) => d.decision.id)
    ).toContain('booking_conflict_handling');

    // Simulating an alternative and then clearing restores actual_baseline
    const overridden = applyScopeLensChange(state, {}, 'booking_workflow', ['manual_approval']);
    expect(overridden.nextSelections).toEqual({ booking_workflow: ['manual_approval'] });
    expect(overridden.reconciliation.reconciledSelectionDetails.booking_workflow?.source).toBe(
      'hypothetical_override'
    );

    const cleared = applyScopeLensChange(state, overridden.nextSelections, 'booking_workflow', []);
    expect(cleared.nextSelections).toEqual({});
    expect(cleared.reconciliation.reconciledSelectionDetails.booking_workflow?.source).toBe(
      'actual_baseline'
    );
  });
});

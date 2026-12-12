import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  reconcileScopeLens,
  reviewCapability,
  reviewRequirementItem,
  recordClientReply,
  simulateScopeLens,
} from '../src/engine';
import type { SemanticMappingCandidate } from '../src/types/brief';

describe('scopeLens', () => {
  const buildVerifiedSalonState = () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    return state;
  };

  it('never mutates actualState across any simulated branch', () => {
    const actualState = buildVerifiedSalonState();
    const snapshotBefore = deepClone(actualState);

    const diffs = [
      simulateScopeLens(actualState, { booking_workflow: ['manual_approval'] }),
      simulateScopeLens(actualState, { booking_workflow: ['live_reservation'] }),
      simulateScopeLens(actualState, { booking_workflow: ['hybrid'] }),
      simulateScopeLens(actualState, { booking_workflow: ['other'] }),
      simulateScopeLens(actualState, { booking_workflow: ['undecided'] }),
      simulateScopeLens(actualState, {
        booking_workflow: ['manual_approval', 'live_reservation'],
      }),
    ];

    for (const diff of diffs) {
      expect(diff.isHypothetical).toBe(true);
      expect(diff.bannerText.toLowerCase()).toContain('hypothetical');
    }

    expect(actualState).toEqual(snapshotBefore);
  });

  it('simulates manual_approval, live_reservation, hybrid, and other/undecided accurately', () => {
    const actualState = buildVerifiedSalonState();

    const manualDiff = simulateScopeLens(actualState, {
      booking_workflow: ['manual_approval'],
    });
    expect(manualDiff.incompatibilityErrors).toEqual([]);
    expect(
      manualDiff.addedQuestions.map((q) => q.decisionId)
    ).toEqual(expect.arrayContaining(['staff_approval', 'request_form_fields']));
    expect(
      manualDiff.addedQuestions.some(
        (q) =>
          q.decisionId === 'slot_availability' ||
          q.decisionId === 'reservation_state'
      )
    ).toBe(false);
    expect(manualDiff.suppressedQuestionIds).toContain('q_booking_workflow');
    expect(manualDiff.addedPotentialWork.length).toBeGreaterThan(0);

    const liveDiff = simulateScopeLens(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(liveDiff.incompatibilityErrors).toEqual([]);
    expect(liveDiff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'reservation_state',
        'booking_conflict_handling',
      ])
    );
    expect(
      liveDiff.addedQuestions.some((q) => q.decisionId === 'staff_approval')
    ).toBe(false);

    const hybridDiff = simulateScopeLens(actualState, {
      booking_workflow: ['hybrid'],
    });
    expect(hybridDiff.incompatibilityErrors).toEqual([]);
    expect(hybridDiff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'staff_approval',
        'service_specific_approval',
      ])
    );

    const otherDiff = simulateScopeLens(actualState, {
      booking_workflow: ['other'],
    });
    expect(otherDiff.incompatibilityErrors).toEqual([]);
    expect(otherDiff.addedPotentialWork).toEqual([]);
    expect(otherDiff.addedQuestions).toEqual([]);
    expect(otherDiff.suppressedQuestionIds).toEqual([]);

    const undecidedDiff = simulateScopeLens(actualState, {
      booking_workflow: ['undecided'],
    });
    expect(undecidedDiff.incompatibilityErrors).toEqual([]);
    expect(undecidedDiff.addedPotentialWork).toEqual([]);
    expect(undecidedDiff.addedQuestions).toEqual([]);
    expect(undecidedDiff.suppressedQuestionIds).toEqual([]);
  });

  it('rejects incompatible, inactive, unrelated, and actor-excluded selections while allowing valid parent->child simulations and compatible multi-select', () => {
    const salonState = buildVerifiedSalonState();

    // Incompatible pair
    const incompatible = simulateScopeLens(salonState, {
      booking_workflow: ['manual_approval', 'live_reservation'],
    });
    expect(incompatible.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(incompatible.addedPotentialWork).toEqual([]);

    // Actor-excluded decision
    const excludedActorConflict = simulateScopeLens(salonState, {
      customer_authentication: ['required_account'],
    });
    expect(excludedActorConflict.incompatibilityErrors.length).toBeGreaterThan(0);

    // Inactive child decision without parent option
    const inactiveChild = simulateScopeLens(salonState, {
      slot_availability: ['fixed_business_hours'],
    });
    expect(inactiveChild.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(inactiveChild.addedPotentialWork).toEqual([]);

    // Unrelated inactive module on baseline vague website
    const vagueState = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.baseline_vague.requestText,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
    });
    const unrelatedBooking = simulateScopeLens(vagueState, {
      booking_workflow: ['live_reservation'],
    });
    expect(unrelatedBooking.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(unrelatedBooking.addedPotentialWork).toEqual([]);
    expect(unrelatedBooking.addedQuestions).toEqual([]);

    // Compatible multi-select on capture_destination
    const contactState = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });
    const compatibleMulti = simulateScopeLens(contactState, {
      capture_destination: ['email_forward', 'sheet_or_db_log'],
    });
    expect(compatibleMulti.incompatibilityErrors).toEqual([]);
    expect(compatibleMulti.suppressedQuestionIds).toContain(
      'q_capture_destination'
    );

    // Valid parent + child in the same simulation activates staff_authentication despite customer exclusion
    const staffAuthSim = simulateScopeLens(salonState, {
      booking_workflow: ['manual_approval'],
      staff_approval: ['staff_queue_portal'],
    });
    expect(staffAuthSim.incompatibilityErrors).toEqual([]);
    expect(staffAuthSim.addedQuestions.map((q) => q.decisionId)).toContain(
      'staff_authentication'
    );
  });

  it('uses verified explicit initial decisions as actual-state baseline and respects non_mandatory auth policy', () => {
    const req =
      'Build a salon website with live reservations. Customers should not need accounts.';
    const mapping: SemanticMappingCandidate = {
      goal: 'Salon live booking website',
      capabilities: [
        {
          id: 'display_catalog',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'salon website',
          confidence: 'high',
        },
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
          applicability: 'candidate_active',
          accessPolicy: 'non_mandatory',
          constraint: 'Customer accounts must not be mandatory',
          quote: 'Customers should not need accounts',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_workflow',
          value: 'Live slot reservation',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'live reservations',
          reason: 'Explicit live reservation workflow stated.',
          capabilityId: 'booking',
          decisionId: 'booking_workflow',
          selectedOptions: ['live_reservation'],
        },
        {
          field: 'mandatory_customer_accounts_exclusion',
          value: 'Customer accounts not mandatory (guest access required)',
          status: 'Confirmed',
          polarity: 'negative_constraint',
          owner: 'shared',
          actor: 'customer',
          quote: 'Customers should not need accounts',
          reason: 'Non-mandatory customer accounts requested.',
          capabilityId: 'access',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    let state = evaluateProjectState({
      originalRequest: req,
      mapping,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    const mandatoryItem = state.requirements.find(
      (r) => r.field === 'mandatory_customer_accounts_exclusion'
    );
    state = reviewRequirementItem(
      state,
      mandatoryItem!.id,
      'human_verified'
    );

    // Baseline already has live_reservation -> slot_availability is active and valid in ScopeLens
    const slotSim = simulateScopeLens(state, {
      slot_availability: ['fixed_business_hours'],
    });
    expect(slotSim.incompatibilityErrors).toEqual([]);
    expect(slotSim.suppressedQuestionIds).toContain('q_slot_availability');

    // Non-mandatory policy allows optional_account and guest_only, rejects required_account
    const optionalSim = simulateScopeLens(state, {
      customer_authentication: ['optional_account'],
    });
    expect(optionalSim.incompatibilityErrors).toEqual([]);

    const guestSim = simulateScopeLens(state, {
      customer_authentication: ['guest_only'],
    });
    expect(guestSim.incompatibilityErrors).toEqual([]);

    const mandatorySim = simulateScopeLens(state, {
      customer_authentication: ['required_account'],
    });
    expect(mandatorySim.incompatibilityErrors.length).toBeGreaterThan(0);
  });

  it('E2 & E3: enforces final hypothetical applicability regardless of insertion order, preserves unrelated choices, and returns authoritative reconciliation metadata', () => {
    // Baseline: live_reservation (initial verified) + booking_conflict_handling + booking_deposit (replies)
    const request =
      'Build a salon website with live reservations and a booking deposit policy.';
    let state = evaluateProjectState({
      originalRequest: request,
      mapping: {
        goal: 'Salon booking website',
        capabilities: [
          {
            id: 'display_catalog',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'salon website',
            confidence: 'high',
          },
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
            value: 'Live slot reservation',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'live reservations',
            reason: 'Explicit live reservations.',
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
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    state = recordClientReply(state, {
      id: 'r_conflict',
      decisionId: 'booking_conflict_handling',
      selectedOptions: ['lock_on_confirm'],
      text: 'Atomic slot lock',
      timestamp: '2026-12-07T10:00:00Z',
      sourceNote: 'Client',
    });
    state = recordClientReply(state, {
      id: 'r_deposit',
      decisionId: 'booking_deposit',
      selectedOptions: ['no_deposit'],
      text: 'No deposit required',
      timestamp: '2026-12-07T10:01:00Z',
      sourceNote: 'Client',
    });

    const snapshot = deepClone(state);

    // 1. E2 both insertion orders: child first vs parent first with incompatible final combo
    const childFirstOrder = reconcileScopeLens(state, {
      booking_conflict_handling: ['lock_on_confirm'],
      booking_workflow: ['manual_approval'],
      booking_deposit: ['no_deposit'],
    });
    const parentFirstOrder = reconcileScopeLens(state, {
      booking_workflow: ['manual_approval'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['no_deposit'],
    });

    expect(childFirstOrder.diff.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(parentFirstOrder.diff.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(childFirstOrder.diff.incompatibilityErrors).toEqual(
      parentFirstOrder.diff.incompatibilityErrors
    );
    expect(childFirstOrder.diff.addedPotentialWork).toEqual([]);
    expect(childFirstOrder.diff.addedQuestions).toEqual([]);
    expect(
      childFirstOrder.invalidatedSelections.map((i) => i.decisionId)
    ).toContain('booking_conflict_handling');
    expect(
      parentFirstOrder.invalidatedSelections.map((i) => i.decisionId)
    ).toContain('booking_conflict_handling');
    // Unrelated valid choice (booking_deposit) preserved in reconciledSelections
    expect(childFirstOrder.reconciledSelections.booking_deposit).toEqual([
      'no_deposit',
    ]);
    expect(parentFirstOrder.reconciledSelections.booking_deposit).toEqual([
      'no_deposit',
    ]);

    // 2. E3: Switching parent only reconciles invalidated baseline descendant cleanly while keeping independent booking_deposit
    const switchParent = reconcileScopeLens(state, {
      booking_workflow: ['manual_approval'],
    });
    expect(switchParent.diff.incompatibilityErrors).toEqual([]);
    expect(switchParent.actualBaselineSelections).toEqual({
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['no_deposit'],
    });
    expect(switchParent.reconciledSelections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['no_deposit'],
    });
    expect(
      switchParent.reconciledSelectionDetails.booking_workflow.source
    ).toBe('hypothetical_override');
    expect(
      switchParent.reconciledSelectionDetails.booking_deposit.source
    ).toBe('actual_baseline');
    expect(switchParent.invalidatedSelections).toHaveLength(1);
    expect(switchParent.invalidatedSelections[0].decisionId).toBe(
      'booking_conflict_handling'
    );
    expect(switchParent.invalidatedSelections[0].source).toBe(
      'actual_baseline'
    );

    // 3. E3: Already-selected applicable decisions remain visible in applicableDecisions
    const workflowEntry = switchParent.applicableDecisions.find(
      (e) => e.decision.id === 'booking_workflow'
    );
    const depositEntry = switchParent.applicableDecisions.find(
      (e) => e.decision.id === 'booking_deposit'
    );
    expect(workflowEntry?.isAlreadySelected).toBe(true);
    expect(workflowEntry?.selectedOptions).toEqual(['manual_approval']);
    expect(workflowEntry?.source).toBe('hypothetical_override');
    expect(depositEntry?.isAlreadySelected).toBe(true);
    expect(depositEntry?.selectedOptions).toEqual(['no_deposit']);
    expect(depositEntry?.source).toBe('actual_baseline');

    // 4. Legitimate child-before-parent insertion order in one simulation works cleanly
    const reverseParentChild = reconcileScopeLens(state, {
      staff_approval: ['staff_queue_portal'],
      booking_workflow: ['manual_approval'],
    });
    expect(reverseParentChild.diff.incompatibilityErrors).toEqual([]);
    expect(reverseParentChild.reconciledSelections.staff_approval).toEqual([
      'staff_queue_portal',
    ]);
    expect(
      reverseParentChild.applicableDecisions.some(
        (e) => e.decision.id === 'staff_authentication'
      )
    ).toBe(true);

    // Actual project state strictly immutable
    expect(state).toEqual(snapshot);
  });

  it('reports lower-ranked (>8th) resolved questions in suppressedQuestionIds without false suppression on rank shifts or undecided overrides', () => {
    // 1. Unreviewed Salon Booking + Actor Exclusion fixture (>8 unanswered decisions: visual_references falls outside visible top-8)
    const unreviewedSalon = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    const unreviewedSnapshot = deepClone(unreviewedSalon);
    const unreviewedAll = reconcileScopeLens(unreviewedSalon, {});
    expect(unreviewedAll.applicableDecisions.length).toBeGreaterThan(8);
    expect(
      unreviewedSalon.questions.some((q) => q.decisionId === 'visual_references')
    ).toBe(false);

    const resolveLowerVisual = simulateScopeLens(unreviewedSalon, {
      visual_references: ['client_provides_refs'],
    });
    expect(resolveLowerVisual.incompatibilityErrors).toEqual([]);
    expect(resolveLowerVisual.suppressedQuestionIds).toContain(
      'q_visual_references'
    );
    expect(unreviewedSalon).toEqual(unreviewedSnapshot);

    // 2. Baseline >8 unanswered questions where `booking_deposit` sits outside the visible top-8 list
    const multiModuleSource =
      'Build a salon booking website with a contact inquiry form. No customer accounts.';
    const state = evaluateProjectState({
      originalRequest: multiModuleSource,
      mapping: {
        goal: 'Salon website with booking and inquiry form',
        capabilities: [
          {
            id: 'display_catalog',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'salon booking website',
            confidence: 'high',
          },
          {
            id: 'capture',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'contact inquiry form',
            confidence: 'high',
          },
          {
            id: 'booking',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'booking',
            confidence: 'high',
          },
          {
            id: 'access',
            actor: 'customer',
            applicability: 'excluded',
            accessPolicy: 'prohibited',
            constraint: 'No customer accounts',
            quote: 'No customer accounts',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'customer_accounts_exclusion',
            value: 'No customer accounts',
            status: 'Confirmed',
            polarity: 'negative_constraint',
            owner: 'shared',
            actor: 'customer',
            quote: 'No customer accounts',
            reason: 'Explicit exclusion.',
            capabilityId: 'access',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    const snapshot = deepClone(state);
    const baselineReconcile = reconcileScopeLens(state, {});

    // Case 1: >8 unanswered questions exist while visible `state.questions` is capped at 8 and excludes `q_booking_deposit`
    expect(baselineReconcile.applicableDecisions.length).toBeGreaterThan(8);
    expect(state.questions).toHaveLength(8);
    expect(
      state.questions.some((q) => q.decisionId === 'booking_deposit')
    ).toBe(false);

    // Cases 2 & 3: Resolving lower-ranked `booking_deposit` reports `q_booking_deposit` in `suppressedQuestionIds`
    const depositDiff = simulateScopeLens(state, {
      booking_deposit: ['no_deposit'],
    });
    expect(depositDiff.incompatibilityErrors).toEqual([]);
    expect(depositDiff.suppressedQuestionIds).toEqual(['q_booking_deposit']);

    // Case 4: Adding hypothetical child questions that shift lower-ranked questions down must NOT falsely mark them suppressed
    const liveDiff = simulateScopeLens(state, {
      booking_workflow: ['live_reservation'],
    });
    expect(liveDiff.incompatibilityErrors).toEqual([]);
    expect(liveDiff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'reservation_state',
        'booking_conflict_handling',
      ])
    );
    expect(liveDiff.suppressedQuestionIds).toEqual(['q_booking_workflow']);
    expect(liveDiff.suppressedQuestionIds).not.toContain('q_booking_deposit');
    expect(liveDiff.suppressedQuestionIds).not.toContain('q_visual_references');
    expect(liveDiff.suppressedQuestionIds).not.toContain('q_capture_confirmation');

    // Case 5: Undecided / unresolved selection must NOT suppress any question
    const undecidedDepositDiff = simulateScopeLens(state, {
      booking_deposit: ['undecided'],
    });
    expect(undecidedDepositDiff.incompatibilityErrors).toEqual([]);
    expect(undecidedDepositDiff.suppressedQuestionIds).toEqual([]);

    const otherOpenDiff = simulateScopeLens(state, {
      booking_workflow: ['other'],
    });
    expect(otherOpenDiff.incompatibilityErrors).toEqual([]);
    expect(otherOpenDiff.suppressedQuestionIds).toEqual([]);

    // Case 6: Clearing the hypothetical override restores exact baseline expectation
    const cleared = reconcileScopeLens(state, {});
    expect(cleared.diff.incompatibilityErrors).toEqual([]);
    expect(cleared.diff.suppressedQuestionIds).toEqual([]);
    expect(cleared.diff.addedQuestions).toEqual([]);
    expect(cleared.reconciledSelections).toEqual({});

    // Case 7: Existing booking parent/child pruning (live_reservation + reservation_state -> manual_approval)
    const liveWithChild = reconcileScopeLens(state, {
      booking_workflow: ['live_reservation'],
      reservation_state: ['managed_db'],
      booking_deposit: ['no_deposit'],
    });
    expect(liveWithChild.diff.incompatibilityErrors).toEqual([]);
    expect(liveWithChild.diff.suppressedQuestionIds).toEqual(
      expect.arrayContaining(['q_booking_workflow', 'q_booking_deposit'])
    );

    const prunedSwitch = reconcileScopeLens(state, {
      booking_workflow: ['manual_approval'],
      reservation_state: ['managed_db'],
      booking_deposit: ['no_deposit'],
    });
    expect(prunedSwitch.reconciledSelections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['no_deposit'],
    });
    expect(prunedSwitch.invalidatedSelections.map((i) => i.decisionId)).toEqual([
      'reservation_state',
    ]);

    const afterPrune = reconcileScopeLens(state, prunedSwitch.reconciledSelections);
    expect(afterPrune.diff.incompatibilityErrors).toEqual([]);
    expect(afterPrune.diff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining(['staff_approval', 'request_form_fields'])
    );
    expect(afterPrune.diff.suppressedQuestionIds).toEqual(
      expect.arrayContaining(['q_booking_workflow', 'q_booking_deposit'])
    );

    // Case 8: Actual ProjectState remains completely immutable
    expect(state).toEqual(snapshot);
  });
});

import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  reviewCapability,
  reviewRequirementItem,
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
});

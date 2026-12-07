import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  createManualMapping,
  evaluateProjectState,
  getCapabilityApplicability,
  rankClarificationQuestions,
  recordClientReply,
  resolveActiveDecisionGraph,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  simulateScopeLens,
  TO_BE_CONFIRMED,
  updateManualBriefEdits,
} from '../src/engine';
import type { CapabilityState, SemanticMappingCandidate } from '../src/types/brief';

describe('P0-1 — Human verification gate & capability/item review persistence', () => {
  const source =
    'Build a salon website where customers can request appointments. No customer accounts.';

  it('1 & 2: blocks unreviewed AI candidates from confirmed scope even with verbatim quotes, and admits them only after human verification', () => {
    let state = evaluateProjectState({
      originalRequest: source,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    // Review Audit shows proposed Confirmed items, but draftBrief stays unconfirmed
    expect(
      state.requirements.some(
        (r) => r.reviewState === 'ai_candidate' && r.status === 'Confirmed'
      )
    ).toBe(true);
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.deliverablesScope).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);

    // Human verifies deliverables_scope and booking_capability
    state = reviewRequirementItem(
      state,
      'req_exp_1_deliverables_scope',
      'human_verified'
    );
    state = reviewRequirementItem(
      state,
      'req_exp_2_booking_capability',
      'human_verified'
    );

    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Salon informational website',
      'Customer appointment request flow',
    ]);
  });

  it('3 & 4: rejecting candidates or proposed exclusions removes influence and restores clarification behavior', () => {
    let state = evaluateProjectState({
      originalRequest: source,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    // Reject positive item -> never enters checklist even after other updates
    state = reviewRequirementItem(
      state,
      'req_exp_1_deliverables_scope',
      'rejected'
    );
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);

    // Reject proposed exclusion ("No customer accounts") -> must NOT leave capability excluded; must keep customer_authentication open
    state = reviewCapability(state, 'access', 'customer', 'rejected');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).not.toBe('excluded');
    expect(state.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(true);
  });

  it('5: invalid evidence cannot be promoted to verified client evidence by changing reviewState', () => {
    const hallucinatedMapping: SemanticMappingCandidate = {
      goal: 'Salon website',
      capabilities: [
        {
          id: 'payments',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'Stripe online payments',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'payment_feature',
          value: 'Stripe checkout',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'Stripe online payments',
          reason: 'Hallucinated quote.',
          capabilityId: 'payments',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    let state = evaluateProjectState({
      originalRequest: source,
      mapping: hallucinatedMapping,
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'payments', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_payment_feature',
      'human_verified',
      { status: 'Confirmed' }
    );

    const paymentItem = state.requirements.find(
      (r) => r.field === 'payment_feature'
    );
    expect(paymentItem?.reviewState).toBe('unverified_quote');
    expect(paymentItem?.evidenceStatus).toBe('invalid_evidence');
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
  });

  it('6: recalculating via replies, manual edits, and conflicts preserves prior capability & item approvals/rejections', () => {
    let state = evaluateProjectState({
      originalRequest: source,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_1_deliverables_scope',
      'human_verified'
    );
    state = reviewRequirementItem(
      state,
      'req_exp_2_booking_capability',
      'rejected'
    );

    state = updateManualBriefEdits(state, {
      timelineAndDeadline: 'Maybe next month',
    });
    state = recordClientReply(state, {
      id: 'r_booking',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Manual staff approval',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Client email',
    });

    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('excluded');
    expect(
      state.requirements.find((r) => r.id === 'req_exp_1_deliverables_scope')
        ?.reviewState
    ).toBe('human_verified');
    expect(
      state.requirements.find((r) => r.id === 'req_exp_2_booking_capability')
        ?.reviewState
    ).toBe('rejected');
    expect(
      state.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toContain('Salon informational website');
    expect(
      state.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).not.toContain('Customer appointment request flow');
  });
});

describe('P0-2 — Registry validation for Other, Undecided, and invalid replies', () => {
  const getVerifiedSalon = () => {
    let s = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    s = reviewCapability(s, 'access', 'customer', 'human_verified');
    return s;
  };

  it('1-3: Other without text, Other without explicit acceptance, Undecided, and Undecided with ambiguous text stay open and preserve blockerCount', () => {
    const base = getVerifiedSalon();
    const initialBlockers = base.blockers.blockerCount;

    const otherBlank = recordClientReply(base, {
      id: 'r_other_blank',
      decisionId: 'booking_workflow',
      selectedOptions: ['other'],
      text: '',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(otherBlank.blockers.blockerCount).toBe(initialBlockers);
    expect(
      otherBlank.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    const otherUnaccepted = recordClientReply(base, {
      id: 'r_other_text',
      decisionId: 'booking_workflow',
      selectedOptions: ['other'],
      text: 'Maybe use an external calendar widget',
      timestamp: '2026-12-05T12:01:00Z',
      sourceNote: 'Chat',
    });
    expect(otherUnaccepted.blockers.blockerCount).toBe(initialBlockers);
    expect(
      otherUnaccepted.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    // Other with explanatory text resolves ONLY when explicitly accepted as sufficient
    const otherAccepted = recordClientReply(base, {
      id: 'r_other_accepted',
      decisionId: 'booking_workflow',
      selectedOptions: ['other'],
      text: 'Embed external Square booking widget',
      acceptedAsSufficient: true,
      timestamp: '2026-12-05T12:02:00Z',
      sourceNote: 'Call confirmation',
    });
    expect(otherAccepted.blockers.blockerCount).toBe(initialBlockers - 1);
    expect(
      otherAccepted.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(false);

    const undecidedPlain = recordClientReply(base, {
      id: 'r_undecided_1',
      decisionId: 'booking_workflow',
      selectedOptions: ['undecided'],
      text: '',
      timestamp: '2026-12-05T12:03:00Z',
      sourceNote: 'Chat',
    });
    expect(undecidedPlain.blockers.blockerCount).toBe(initialBlockers);
    expect(
      undecidedPlain.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    const undecidedText = recordClientReply(base, {
      id: 'r_undecided_2',
      decisionId: 'booking_workflow',
      selectedOptions: ['undecided'],
      text: 'We have not decided yet',
      timestamp: '2026-12-05T12:04:00Z',
      sourceNote: 'Chat',
    });
    expect(undecidedText.blockers.blockerCount).toBe(initialBlockers);
    expect(
      undecidedText.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
  });

  it('4-10: rejects unknown decisionId, unknown optionId, multi-select on single-select, incompatible options, and inactive/excluded decisions without reducing blockers', () => {
    const base = getVerifiedSalon();
    const initialBlockers = base.blockers.blockerCount;

    const unknownDec = recordClientReply(base, {
      id: 'r_bad_dec',
      decisionId: 'nonexistent_decision',
      selectedOptions: ['anything'],
      text: 'Yes',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(unknownDec.blockers.blockerCount).toBe(initialBlockers);
    expect(
      unknownDec.requirements.some((r) => r.id === 'req_reply_r_bad_dec')
    ).toBe(false);

    const unknownOpt = recordClientReply(base, {
      id: 'r_bad_opt',
      decisionId: 'booking_workflow',
      selectedOptions: ['instant_ai_scheduler'],
      text: 'Magic',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(unknownOpt.blockers.blockerCount).toBe(initialBlockers);
    expect(
      unknownOpt.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    const multiSingle = recordClientReply(base, {
      id: 'r_multi_single',
      decisionId: 'capture_fields',
      selectedOptions: ['basic_contact', 'custom_intake'],
      text: 'Both',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(multiSingle.blockers.blockerCount).toBe(initialBlockers);

    const incompatible = recordClientReply(base, {
      id: 'r_incompat',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval', 'live_reservation'],
      text: 'Both manual and live',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(incompatible.conflicts.length).toBeGreaterThan(0);
    expect(incompatible.blockers.blockerCount).toBeGreaterThanOrEqual(
      initialBlockers
    );
    expect(
      incompatible.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    const inactiveChild = recordClientReply(base, {
      id: 'r_inactive_child',
      decisionId: 'slot_availability',
      selectedOptions: ['fixed_business_hours'],
      text: '9-5',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(inactiveChild.blockers.blockerCount).toBe(initialBlockers);
    expect(
      inactiveChild.requirements.some((r) => r.id === 'req_reply_r_inactive_child')
    ).toBe(false);

    const excludedActor = recordClientReply(base, {
      id: 'r_excluded',
      decisionId: 'customer_authentication',
      selectedOptions: ['guest_only'],
      text: 'Guest only',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Chat',
    });
    expect(
      excludedActor.requirements.some((r) => r.id === 'req_reply_r_excluded')
    ).toBe(false);

    // Valid concrete reply updates graph & question list
    const validReply = recordClientReply(base, {
      id: 'r_valid',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Staff confirm each appointment manually.',
      timestamp: '2026-12-05T12:00:00Z',
      sourceNote: 'Email',
    });
    expect(
      validReply.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(false);
    expect(
      validReply.questions.some((q) => q.decisionId === 'staff_approval')
    ).toBe(true);
    expect(
      validReply.questions.some((q) => q.decisionId === 'request_form_fields')
    ).toBe(true);
  });
});

describe('P0-3 — Explicit initial decisions activate graph dependencies after verification', () => {
  const buildLiveSalon = (optionId: 'live_reservation' | 'manual_approval' | 'hybrid', phrase: string) => {
    const request = `Build a salon website with ${phrase}.`;
    const mapping: SemanticMappingCandidate = {
      goal: request,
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
          quote: phrase,
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_workflow',
          value: `Booking workflow: ${optionId}`,
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: phrase,
          reason: 'Explicit booking workflow in initial request.',
          capabilityId: 'booking',
          decisionId: 'booking_workflow',
          selectedOptions: [optionId],
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };
    return { request, mapping };
  };

  it('1, 3, 4, 6, 7, 8: activates live_reservation, manual_approval, and hybrid branches ONLY after verification and preserves across replies/conflicts/ScopeLens', () => {
    const live = buildLiveSalon('live_reservation', 'live reservations');
    let state = evaluateProjectState({
      originalRequest: live.request,
      mapping: live.mapping,
      mappingMode: 'ai',
    });

    // Unverified ai_candidate initial decision must NOT resolve booking_workflow or activate slot_availability
    expect(
      state.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
    expect(
      state.questions.some((q) => q.decisionId === 'slot_availability')
    ).toBe(false);

    // Human verifies explicit item
    state = reviewRequirementItem(
      state,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    expect(
      state.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(false);
    expect(state.questions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'reservation_state',
        'booking_conflict_handling',
      ])
    );

    // Selected options survive reply, manual edit, and conflict resolution
    const withReply = recordClientReply(state, {
      id: 'r_slot',
      decisionId: 'slot_availability',
      selectedOptions: ['fixed_business_hours'],
      text: 'Tue-Sat 9am-6pm',
      timestamp: '2026-12-05T12:10:00Z',
      sourceNote: 'Email',
    });
    const conflicted = recordClientReply(withReply, {
      id: 'r_slot_conflict',
      decisionId: 'slot_availability',
      selectedOptions: ['staff_or_calendar_sync'],
      text: 'Actually sync staff Google calendars',
      timestamp: '2026-12-05T12:11:00Z',
      sourceNote: 'Email',
    });
    expect(conflicted.conflicts).toHaveLength(1);
    const resolvedKeep = resolveConflict(
      conflicted,
      conflicted.conflicts[0].id,
      'keep_original'
    );
    expect(resolvedKeep.conflicts[0].resolved).toBe(true);
    expect(
      resolvedKeep.requirements.find(
        (r) => r.id === 'req_exp_0_booking_workflow'
      )?.selectedOptions
    ).toEqual(['live_reservation']);
    expect(
      resolvedKeep.questions.some((q) => q.decisionId === 'reservation_state')
    ).toBe(true);

    // ScopeLens uses accepted initial decision as baseline
    const lens = simulateScopeLens(state, {
      slot_availability: ['fixed_business_hours'],
    });
    expect(lens.incompatibilityErrors).toEqual([]);
    expect(lens.suppressedQuestionIds).toContain('q_slot_availability');

    // Manual approval initial explicit decision
    const manual = buildLiveSalon('manual_approval', 'manual staff approval');
    let manualState = evaluateProjectState({
      originalRequest: manual.request,
      mapping: manual.mapping,
      mappingMode: 'ai',
    });
    manualState = reviewRequirementItem(
      manualState,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    expect(manualState.questions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining(['staff_approval', 'request_form_fields'])
    );

    // Hybrid initial explicit decision
    const hybrid = buildLiveSalon('hybrid', 'hybrid slot approval');
    let hybridState = evaluateProjectState({
      originalRequest: hybrid.request,
      mapping: hybrid.mapping,
      mappingMode: 'ai',
    });
    hybridState = reviewRequirementItem(
      hybridState,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    expect(hybridState.questions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'staff_approval',
        'service_specific_approval',
      ])
    );
  });

  it('E1: parent-first, child-first, and capability-later review orders converge identically without losing valid temporarily inactive bindings', () => {
    const source =
      'Build a salon website with live reservations and a managed database for reservations.';
    const makeMapping = (
      bookingConfidence: 'high' | 'uncertain'
    ): SemanticMappingCandidate => ({
      goal: 'Salon booking website with managed database',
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
          confidence: bookingConfidence,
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
          field: 'reservation_state',
          value: 'Built-in reservation database',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'general',
          quote: 'managed database',
          reason: 'Explicit managed reservation storage stated.',
          capabilityId: 'booking',
          decisionId: 'reservation_state',
          selectedOptions: ['managed_db'],
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    });

    // 1. Parent-first: capability -> parent -> child
    let parentFirst = evaluateProjectState({
      originalRequest: source,
      mapping: makeMapping('high'),
      mappingMode: 'ai',
    });
    parentFirst = reviewCapability(
      parentFirst,
      'booking',
      'customer',
      'human_verified'
    );
    parentFirst = reviewRequirementItem(
      parentFirst,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    parentFirst = reviewRequirementItem(
      parentFirst,
      'req_exp_1_reservation_state',
      'human_verified'
    );

    // 2. Child-first: capability -> child -> parent
    let childFirst = evaluateProjectState({
      originalRequest: source,
      mapping: makeMapping('high'),
      mappingMode: 'ai',
    });
    childFirst = reviewCapability(
      childFirst,
      'booking',
      'customer',
      'human_verified'
    );
    childFirst = reviewRequirementItem(
      childFirst,
      'req_exp_1_reservation_state',
      'human_verified'
    );

    // While parent is unreviewed, child retains valid metadata cleanly as conditional & NOT active
    const pendingChild = childFirst.requirements.find(
      (r) => r.id === 'req_exp_1_reservation_state'
    );
    expect(pendingChild?.reviewState).toBe('human_verified');
    expect(pendingChild?.applicability).toBe('conditional');
    expect(pendingChild?.decisionId).toBe('reservation_state');
    expect(pendingChild?.selectedOptions).toEqual(['managed_db']);
    expect(childFirst.draftBrief.deliverablesChecklist).toEqual([]);
    expect(
      childFirst.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    // Also retains metadata across intermediate reply recalculations while inactive
    childFirst = recordClientReply(childFirst, {
      id: 'r_deadline_mid',
      decisionId: 'target_deadline',
      selectedOptions: ['fixed_date'],
      text: 'December 20, 2026',
      timestamp: '2026-12-07T10:00:00Z',
      sourceNote: 'Client email',
    });
    expect(
      childFirst.requirements.find(
        (r) => r.id === 'req_exp_1_reservation_state'
      )?.selectedOptions
    ).toEqual(['managed_db']);

    // Now approve parent -> child recovers and activates cleanly
    childFirst = reviewRequirementItem(
      childFirst,
      'req_exp_0_booking_workflow',
      'human_verified'
    );

    // 3. Capability-later (booking starts uncertain/conditional): child -> parent -> capability
    let capLater = evaluateProjectState({
      originalRequest: source,
      mapping: makeMapping('uncertain'),
      mappingMode: 'ai',
    });
    capLater = reviewRequirementItem(
      capLater,
      'req_exp_1_reservation_state',
      'human_verified'
    );
    capLater = reviewRequirementItem(
      capLater,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    // While capability is still conditional/uncertain, neither enters confirmed checklist
    expect(capLater.draftBrief.deliverablesChecklist).toEqual([]);
    capLater = reviewCapability(
      capLater,
      'booking',
      'customer',
      'human_verified'
    );

    // All 3 orders converge to identical active checklist, active decisions, and open questions
    expect(
      parentFirst.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toEqual(['Live slot reservation', 'Built-in reservation database']);
    expect(
      childFirst.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toEqual(['Live slot reservation', 'Built-in reservation database']);
    expect(
      capLater.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toEqual(['Live slot reservation', 'Built-in reservation database']);

    expect(
      parentFirst.questions.map((q) => q.decisionId)
    ).toEqual(capLater.questions.map((q) => q.decisionId));
    expect(
      childFirst.questions.some((q) => q.decisionId === 'reservation_state')
    ).toBe(false);
    expect(
      childFirst.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(false);
    expect(
      childFirst.questions.some((q) => q.decisionId === 'slot_availability')
    ).toBe(true);
  });

  it('2 & 5: ambiguous "Customers can request appointments" stays open, and invalid initial decision/option IDs never activate branches', () => {
    let salon = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    salon = reviewRequirementItem(
      salon,
      'req_exp_2_booking_capability',
      'human_verified'
    );
    expect(
      salon.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    const badInitial = evaluateProjectState({
      originalRequest: 'Build a salon website with live reservations.',
      mapping: {
        goal: 'Salon',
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
            value: 'Invalid option',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'live reservations',
            reason: 'Invalid option test.',
            capabilityId: 'booking',
            decisionId: 'booking_workflow',
            selectedOptions: ['bogus_option'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    const verifiedBad = reviewRequirementItem(
      badInitial,
      'req_exp_0_booking_workflow',
      'human_verified'
    );
    expect(
      verifiedBad.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
    expect(
      verifiedBad.questions.some((q) => q.decisionId === 'slot_availability')
    ).toBe(false);
  });
});

describe('P0-4 — Manual Mode evidence integrity & source-backed positive/negative/client items', () => {
  it('1-7: blocks invalid/missing manual quotes from confirming facts, supports positive/negative/client separation, works on arbitrary requests, and preserves reviews', () => {
    const request =
      'Build a yoga studio site with class schedule and inquiry form. We will send studio photos. No customer accounts.';

    // 1. Invalid quote on exclusion MUST NOT become confirmed exclusion
    const invalidManual = createManualMapping(request, [
      {
        id: 'access',
        actor: 'customer',
        excluded: true,
        quote: 'zero client logins allowed anywhere',
      },
    ]);
    let invalidState = evaluateProjectState({
      originalRequest: request,
      mapping: invalidManual,
      mappingMode: 'manual',
    });
    invalidState = reviewCapability(
      invalidState,
      'access',
      'customer',
      'human_verified'
    );
    expect(
      getCapabilityApplicability(invalidState.capabilities, 'access', 'customer')
    ).not.toBe('excluded');
    expect(invalidState.draftBrief.constraintsAndExclusions).toBe(
      TO_BE_CONFIRMED
    );

    // 2. Missing quote MUST NOT silently confirm requirement; stays visibly user_edited_unverified
    const unquotedManual = createManualMapping(
      request,
      [{ id: 'booking', actor: 'customer' }],
      [
        {
          field: 'custom_addition',
          value: 'Unquoted manual feature',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'booking',
        },
      ]
    );
    let unquotedState = evaluateProjectState({
      originalRequest: request,
      mapping: unquotedManual,
      mappingMode: 'manual',
    });
    unquotedState = reviewRequirementItem(
      unquotedState,
      'req_exp_0_custom_addition',
      'human_verified'
    );
    expect(
      unquotedState.requirements.find((r) => r.field === 'custom_addition')
        ?.reviewState
    ).toBe('user_edited_unverified');
    expect(unquotedState.draftBrief.deliverablesChecklist).toEqual([]);
    // Unquoted positive capability still guides provisional clarification
    expect(
      unquotedState.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);

    // 3, 4, 5, 6, 7. Valid positive, negative constraint, and client dependency on arbitrary request
    const validManual = createManualMapping(
      request,
      [
        {
          id: 'display_catalog',
          actor: 'customer',
          quote: 'class schedule',
        },
        {
          id: 'capture',
          actor: 'customer',
          quote: 'inquiry form',
        },
        {
          id: 'access',
          actor: 'customer',
          excluded: true,
          quote: 'No customer accounts',
        },
      ],
      [
        {
          field: 'class_schedule',
          value: 'Yoga class schedule display',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'display_catalog',
          quote: 'class schedule',
        },
        {
          field: 'inquiry_form',
          value: 'Inquiry form',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'capture',
          quote: 'inquiry form',
        },
        {
          field: 'studio_photos',
          value: 'Client sends studio photos',
          polarity: 'positive',
          owner: 'client',
          actor: 'client',
          capabilityId: 'content',
          quote: 'We will send studio photos',
        },
      ]
    );

    let state = evaluateProjectState({
      originalRequest: request,
      mapping: validManual,
      mappingMode: 'manual',
    });
    for (const req of state.requirements.filter((r) =>
      r.id.startsWith('req_exp_')
    )) {
      state = reviewRequirementItem(state, req.id, 'human_verified');
    }

    const checklist = state.draftBrief.deliverablesChecklist.map((c) => c.label);
    expect(checklist).toContain('Yoga class schedule display');
    expect(checklist).toContain('Inquiry form');
    expect(checklist).not.toContain('No customer accounts');
    expect(checklist).not.toContain('Client sends studio photos');

    expect(state.draftBrief.constraintsAndExclusions).toBe(
      'No customer accounts'
    );
    expect(state.draftBrief.clientDependencies).toBe(
      'Client sends studio photos'
    );

    // Survives recalculation via reply
    const recalculated = recordClientReply(state, {
      id: 'r_capture_dest',
      decisionId: 'capture_destination',
      selectedOptions: ['email_forward'],
      text: 'Send to frontdesk@yoga.example',
      timestamp: '2026-12-05T12:20:00Z',
      sourceNote: 'Email',
    });
    expect(
      recalculated.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toContain('Yoga class schedule display');
    expect(recalculated.draftBrief.constraintsAndExclusions).toBe(
      'No customer accounts'
    );
    expect(recalculated.draftBrief.clientDependencies).toBe(
      'Client sends studio photos'
    );
  });
});

describe('P1-1 — Prohibited vs. non-mandatory vs. optional customer accounts and staff login', () => {
  it('1-6: distinguishes prohibited, non-mandatory, and optional customer accounts while keeping staff auth independent', () => {
    // Case 2 & 5: "Customers do not need accounts, but staff must log in."
    const nonMandatoryReq =
      'Build a booking portal. Customers do not need accounts, but staff must log in.';
    let state = evaluateProjectState({
      originalRequest: nonMandatoryReq,
      mapping: {
        goal: 'Booking portal with optional/guest customers and staff login',
        capabilities: [
          {
            id: 'booking',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'booking portal',
            confidence: 'high',
          },
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'non_mandatory',
            constraint: 'Customer accounts must not be mandatory',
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
            field: 'mandatory_customer_accounts_exclusion',
            value: 'Customer accounts not mandatory (guest access required)',
            status: 'Confirmed',
            polarity: 'negative_constraint',
            owner: 'shared',
            actor: 'customer',
            quote: 'Customers do not need accounts',
            reason: 'Customers must not be forced to register.',
            capabilityId: 'access',
          },
          {
            field: 'staff_login_requirement',
            value: 'Mandatory staff login',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'staff',
            quote: 'staff must log in',
            reason:
              'Staff authentication is explicitly required; authentication method (password/SSO vs. magic link) remains to be confirmed.',
            capabilityId: 'access',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'staff', 'human_verified');
    const nonMandatoryItem = state.requirements.find(
      (r) => r.field === 'mandatory_customer_accounts_exclusion'
    );
    state = reviewRequirementItem(
      state,
      nonMandatoryItem!.id,
      'human_verified'
    );
    state = reviewRequirementItem(
      state,
      'req_exp_1_staff_login_requirement',
      'human_verified'
    );

    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('applicable');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'staff')
    ).toBe('applicable');
    expect(
      state.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toContain('Mandatory staff login');
    // "staff must log in" must NOT infer password/SSO vs magic link without explicit method wording
    expect(
      state.questions.some((q) => q.decisionId === 'staff_authentication')
    ).toBe(true);
    expect(
      state.requirements.find((r) => r.field === 'staff_login_requirement')
        ?.selectedOptions
    ).toBeUndefined();

    // Optional accounts MUST remain compatible in replies and ScopeLens
    const optionalReply = recordClientReply(state, {
      id: 'r_opt',
      decisionId: 'customer_authentication',
      selectedOptions: ['optional_account'],
      text: 'Customers can optionally save an account.',
      timestamp: '2026-12-05T12:30:00Z',
      sourceNote: 'Client',
    });
    expect(optionalReply.conflicts).toEqual([]);
    expect(
      optionalReply.questions.some(
        (q) => q.decisionId === 'customer_authentication'
      )
    ).toBe(false);

    // Mandatory customer accounts MUST conflict with non-mandatory constraint
    const mandatoryReply = recordClientReply(state, {
      id: 'r_mand',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create accounts.',
      timestamp: '2026-12-05T12:31:00Z',
      sourceNote: 'Client',
    });
    expect(mandatoryReply.conflicts).toHaveLength(1);

    // Case 3: "Customer accounts are optional." does NOT become mandatory auth
    const optReq = 'Build a store website. Customer accounts are optional.';
    let optState = evaluateProjectState({
      originalRequest: optReq,
      mapping: {
        goal: 'Store with optional customer accounts',
        capabilities: [
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'optional',
            quote: 'Customer accounts are optional',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'customer_authentication',
            value: 'Optional customer accounts',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'Customer accounts are optional',
            reason: 'Explicit optional customer account choice.',
            capabilityId: 'access',
            decisionId: 'customer_authentication',
            selectedOptions: ['optional_account'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    optState = reviewCapability(optState, 'access', 'customer', 'human_verified');
    optState = reviewRequirementItem(
      optState,
      'req_exp_0_customer_authentication',
      'human_verified'
    );
    expect(
      optState.requirements.find((r) => r.field === 'customer_authentication')
        ?.selectedOptions
    ).toEqual(['optional_account']);

    // Case 1 & 4: "No customer accounts" suppresses prohibited customer-account work after verification without disabling staff authentication
    let prohibitedState = evaluateProjectState({
      originalRequest:
        'Build a salon website where customers can request appointments. No customer accounts.',
      mapping: {
        ...MOCK_MAPPINGS.salon_scopelens,
        capabilities: [
          ...MOCK_MAPPINGS.salon_scopelens.capabilities,
          {
            id: 'access',
            actor: 'staff',
            applicability: 'candidate_active',
            quote: 'salon website',
            confidence: 'high',
          },
        ],
      },
      mappingMode: 'ai',
    });
    prohibitedState = reviewCapability(
      prohibitedState,
      'access',
      'customer',
      'human_verified'
    );
    prohibitedState = reviewCapability(
      prohibitedState,
      'access',
      'staff',
      'human_verified'
    );
    expect(
      getCapabilityApplicability(
        prohibitedState.capabilities,
        'access',
        'customer'
      )
    ).toBe('excluded');
    expect(
      prohibitedState.questions.some(
        (q) => q.decisionId === 'customer_authentication'
      )
    ).toBe(false);
    expect(
      prohibitedState.questions.some(
        (q) => q.decisionId === 'staff_authentication'
      )
    ).toBe(true);

    // E5 mixed prohibited + required staff login: staff_login_requirement confirms deliverable while keeping staff_authentication method open
    let prohibitedPlusStaffLogin = evaluateProjectState({
      originalRequest:
        'Build a salon website where customers can request appointments. No customer accounts. Staff must log in.',
      mapping: {
        ...MOCK_MAPPINGS.salon_scopelens,
        capabilities: [
          ...MOCK_MAPPINGS.salon_scopelens.capabilities,
          {
            id: 'access',
            actor: 'staff',
            applicability: 'candidate_active',
            quote: 'Staff must log in',
            confidence: 'high',
          },
        ],
        explicitItems: [
          ...MOCK_MAPPINGS.salon_scopelens.explicitItems,
          {
            field: 'staff_login_requirement',
            value: 'Mandatory staff login',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'staff',
            quote: 'Staff must log in',
            reason: 'Explicit mandatory staff login requirement stated without auth method.',
            capabilityId: 'access',
          },
        ],
      },
      mappingMode: 'ai',
    });
    prohibitedPlusStaffLogin = reviewCapability(
      prohibitedPlusStaffLogin,
      'access',
      'customer',
      'human_verified'
    );
    prohibitedPlusStaffLogin = reviewCapability(
      prohibitedPlusStaffLogin,
      'access',
      'staff',
      'human_verified'
    );
    const staffLoginItem = prohibitedPlusStaffLogin.requirements.find(
      (r) => r.field === 'staff_login_requirement'
    );
    prohibitedPlusStaffLogin = reviewRequirementItem(
      prohibitedPlusStaffLogin,
      staffLoginItem!.id,
      'human_verified'
    );
    expect(
      getCapabilityApplicability(
        prohibitedPlusStaffLogin.capabilities,
        'access',
        'customer'
      )
    ).toBe('excluded');
    expect(
      prohibitedPlusStaffLogin.questions.some(
        (q) => q.decisionId === 'customer_authentication'
      )
    ).toBe(false);
    expect(
      prohibitedPlusStaffLogin.draftBrief.deliverablesChecklist.map(
        (c) => c.label
      )
    ).toContain('Mandatory staff login');
    expect(
      prohibitedPlusStaffLogin.questions.some(
        (q) => q.decisionId === 'staff_authentication'
      )
    ).toBe(true);
    expect(
      prohibitedPlusStaffLogin.requirements.find(
        (r) => r.field === 'staff_login_requirement'
      )?.selectedOptions
    ).toBeUndefined();
  });
});

describe('P1-2 & P1-6 — Uncertain capabilities and non-redundant question ranking', () => {
  it('P1-2: keeps uncertain capabilities conditional until confirmed, activates questions on confirm, removes influence on reject', () => {
    const req = SAMPLE_REQUEST_BY_ID.baseline_vague.requestText;
    let state = evaluateProjectState({
      originalRequest: req,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
    });

    // 1. Does not invent booking, payment, login, or admin modules
    for (const mod of ['booking', 'payments', 'access', 'admin'] as const) {
      expect(getCapabilityApplicability(state.capabilities, mod)).toBe(
        'inactive'
      );
      expect(state.questions.some((q) => q.capabilityId === mod)).toBe(false);
    }

    // 2. Uncertain display_catalog stays conditional & unconfirmed even though quote matches
    expect(
      getCapabilityApplicability(state.capabilities, 'display_catalog', 'customer')
    ).toBe('conditional');
    expect(state.questions.some((q) => q.decisionId === 'catalog_scope')).toBe(
      false
    );
    expect(
      state.questions.some((q) => q.text.includes('Display & Catalog'))
    ).toBe(true);

    // 3. Confirming display_catalog activates catalog_scope & visual_references
    const confirmed = reviewCapability(
      state,
      'display_catalog',
      'customer',
      'human_verified'
    );
    expect(
      getCapabilityApplicability(
        confirmed.capabilities,
        'display_catalog',
        'customer'
      )
    ).toBe('applicable');
    expect(
      confirmed.questions.some((q) => q.decisionId === 'catalog_scope')
    ).toBe(true);
    expect(
      confirmed.questions.some((q) => q.decisionId === 'visual_references')
    ).toBe(true);

    // 4. Rejecting display_catalog removes confirmation question and module influence
    const rejected = reviewCapability(
      state,
      'display_catalog',
      'customer',
      'rejected'
    );
    expect(
      getCapabilityApplicability(
        rejected.capabilities,
        'display_catalog',
        'customer'
      )
    ).toBe('inactive');
    expect(
      rejected.questions.some((q) => q.capabilityId === 'display_catalog')
    ).toBe(false);
  });

  it('P1-6: deduplicates merged ambiguities, clears only resolved questions, and keeps blockerCount accurate beyond display cap', () => {
    let salon = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    salon = reviewCapability(salon, 'access', 'customer', 'human_verified');

    // Valid booking_workflow reply removes BOTH booking_workflow and vague "request appointments", keeping booking_deposit & staff_approval visible
    const replied = recordClientReply(salon, {
      id: 'r_wf',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Manual staff approval',
      timestamp: '2026-12-05T12:40:00Z',
      sourceNote: 'Client',
    });
    expect(
      replied.questions.some(
        (q) =>
          q.decisionId === 'booking_workflow' ||
          q.text.includes('request appointments')
      )
    ).toBe(false);
    expect(
      replied.questions.some((q) => q.decisionId === 'staff_approval')
    ).toBe(true);
    expect(
      replied.questions.some((q) => q.decisionId === 'booking_deposit')
    ).toBe(true);

    // Invalid and undecided replies do NOT remove booking_workflow question
    const undecidedBooking = recordClientReply(salon, {
      id: 'r_undec',
      decisionId: 'booking_workflow',
      selectedOptions: ['undecided'],
      text: 'Still deciding',
      timestamp: '2026-12-05T12:41:00Z',
      sourceNote: 'Client',
    });
    expect(
      undecidedBooking.questions.some(
        (q) => q.decisionId === 'booking_workflow'
      )
    ).toBe(true);
    const invalidBooking = recordClientReply(salon, {
      id: 'r_inv',
      decisionId: 'booking_workflow',
      selectedOptions: ['unknown_opt'],
      text: 'Invalid',
      timestamp: '2026-12-05T12:42:00Z',
      sourceNote: 'Client',
    });
    expect(
      invalidBooking.questions.some(
        (q) => q.decisionId === 'booking_workflow'
      )
    ).toBe(true);

    // Blocker summary remains accurate independently of display cap (maxQuestions: 1)
    const manyCaps: CapabilityState[] = [
      {
        id: 'booking',
        actor: 'customer',
        applicability: 'applicable',
        spans: [],
        evidenceStatus: 'verified_source',
        confidence: 'high',
        reviewState: 'human_verified',
      },
      {
        id: 'capture',
        actor: 'customer',
        applicability: 'applicable',
        spans: [],
        evidenceStatus: 'verified_source',
        confidence: 'high',
        reviewState: 'human_verified',
      },
      {
        id: 'orders',
        actor: 'customer',
        applicability: 'applicable',
        spans: [],
        evidenceStatus: 'verified_source',
        confidence: 'high',
        reviewState: 'human_verified',
      },
      {
        id: 'payments',
        actor: 'customer',
        applicability: 'applicable',
        spans: [],
        evidenceStatus: 'verified_source',
        confidence: 'high',
        reviewState: 'human_verified',
      },
    ];
    const active = resolveActiveDecisionGraph(manyCaps, new Map());
    const capped = rankClarificationQuestions([], active, [], {
      maxQuestions: 1,
      capabilities: manyCaps,
    });
    expect(capped.questions).toHaveLength(1);
    expect(capped.blockers.blockerCount).toBeGreaterThan(1);
    expect(capped.blockers.statusLabel).toBe('Known blockers remain');
  });
});

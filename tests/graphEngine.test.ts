import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  CAPABILITY_IDS,
  createManualMapping,
  evaluateProjectState,
  getCapabilityApplicability,
  recordClientReply,
  REGISTRY,
  resolveActiveDecisionGraph,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  TO_BE_CONFIRMED,
  validateRegistryIntegrity,
} from '../src/engine';
import type { CapabilityState, SemanticMappingCandidate } from '../src/types/brief';

describe('registry & graphEngine', () => {
  it('validates that the 8-module registry has zero cycles, valid references, and valid actor/owner enums', () => {
    const validation = validateRegistryIntegrity();
    expect(validation.errors).toEqual([]);
    expect(validation.valid).toBe(true);
    expect(CAPABILITY_IDS).toHaveLength(8);

    const validActors = new Set([
      'customer',
      'staff',
      'admin',
      'client',
      'builder',
      'general',
    ]);
    const validOwners = new Set(['builder', 'client', 'shared']);
    for (const cap of REGISTRY.capabilities) {
      expect(validActors.has(cap.defaultActor)).toBe(true);
    }
    for (const dec of REGISTRY.decisions) {
      expect(validActors.has(dec.actor)).toBe(true);
      expect(validOwners.has(dec.owner)).toBe(true);
    }
    const dod = REGISTRY.decisions.find((d) => d.id === 'definition_of_done');
    expect(dod?.actor).toBe('general');
    expect(dod?.owner).toBe('shared');
  });

  it('handles official baseline "Build a modern website quickly." with zero silent invention', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.baseline_vague.requestText;
    const state = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
    });

    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.deliverablesScope).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.confirmedFeatures).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.timelineAndDeadline).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.contentAndAssets).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.clientDependencies).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.definitionOfDone).toBe(TO_BE_CONFIRMED);

    // Uncertain display_catalog stays conditional (not full graph) before confirmation
    expect(
      getCapabilityApplicability(state.capabilities, 'display_catalog', 'customer')
    ).toBe('conditional');
    expect(
      state.questions.some((q) => q.text.includes('Display & Catalog'))
    ).toBe(true);
    expect(
      state.questions.some((q) => q.decisionId === 'catalog_scope')
    ).toBe(false);

    // "quickly" merges cleanly into target_deadline instead of creating two deadline questions
    const timelineQuestions = state.questions.filter(
      (q) =>
        q.decisionId === 'target_deadline' ||
        q.text.toLowerCase().includes('quickly')
    );
    expect(timelineQuestions).toHaveLength(1);
    expect(timelineQuestions[0].priority).toBe('Blocker');
    expect(state.blockers.statusLabel).toBe('Known blockers remain');
  });

  it('enforces actor-scoped exclusions in the salon case after verification without disabling staff/admin auth', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText;
    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    // Before human verification, unreviewed exclusion must NOT suppress customer_authentication or confirm scope
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).not.toBe('excluded');
    expect(state.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(true);

    // Human verifies the exclusion constraint
    state = reviewRequirementItem(
      state,
      'req_exp_3_customer_accounts_exclusion',
      'human_verified'
    );

    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('excluded');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'staff')
    ).not.toBe('excluded');

    // Customer login question is now suppressed
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);

    // "No customer accounts" lives in constraintsAndExclusions, NOT builder checklist
    expect(state.draftBrief.constraintsAndExclusions).toContain(
      'No customer accounts'
    );
    expect(
      state.draftBrief.deliverablesChecklist.some((c) =>
        c.label.toLowerCase().includes('no customer accounts')
      )
    ).toBe(false);

    // booking_workflow and request appointments merge cleanly (zero duplicate booking ambiguity questions)
    const bookingAmbiguityQuestions = state.questions.filter(
      (q) =>
        q.decisionId === 'booking_workflow' ||
        q.text.toLowerCase().includes('request appointments')
    );
    expect(bookingAmbiguityQuestions).toHaveLength(1);
    expect(bookingAmbiguityQuestions[0].decisionId).toBe('booking_workflow');
    expect(bookingAmbiguityQuestions[0].priority).toBe('Blocker');
    expect(bookingAmbiguityQuestions[0].dependencyImpact).toBeGreaterThan(3);

    // Admin module or explicit access capability for admin preserves staff_authentication despite customer exclusion
    let staffCheckState = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        ...MOCK_MAPPINGS.salon_scopelens,
        capabilities: [
          ...MOCK_MAPPINGS.salon_scopelens.capabilities,
          {
            id: 'admin',
            actor: 'admin',
            applicability: 'candidate_active',
            quote: 'salon website',
            confidence: 'high',
          },
        ],
      },
      mappingMode: 'ai',
    });
    staffCheckState = reviewCapability(
      staffCheckState,
      'access',
      'customer',
      'human_verified'
    );
    expect(
      staffCheckState.requirements.some(
        (r) => r.decisionId === 'staff_authentication'
      )
    ).toBe(true);
    expect(
      staffCheckState.requirements.some(
        (r) => r.decisionId === 'customer_authentication'
      )
    ).toBe(false);

    let explicitAdminAccessState = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        ...MOCK_MAPPINGS.salon_scopelens,
        capabilities: [
          ...MOCK_MAPPINGS.salon_scopelens.capabilities,
          {
            id: 'access',
            actor: 'admin',
            applicability: 'candidate_active',
            quote: 'salon website',
            confidence: 'high',
          },
        ],
      },
      mappingMode: 'ai',
    });
    explicitAdminAccessState = reviewCapability(
      explicitAdminAccessState,
      'access',
      'customer',
      'human_verified'
    );
    expect(
      explicitAdminAccessState.requirements.some(
        (r) => r.decisionId === 'staff_authentication'
      )
    ).toBe(true);
    expect(
      explicitAdminAccessState.requirements.some(
        (r) => r.decisionId === 'customer_authentication'
      )
    ).toBe(false);
  });

  it('separates client-supplied logo into clientDependencies in the 3-page logo preset after human review', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText;
    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

    // Unreviewed AI candidates stay out of confirmed checklist and clientDependencies
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.clientDependencies).toBe(TO_BE_CONFIRMED);

    // Human verifies extracted items
    state = reviewRequirementItem(state, 'req_exp_1_catalog_scope', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_2_contact_form', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_3_client_logo_asset',
      'human_verified'
    );

    const checklistLabels = state.draftBrief.deliverablesChecklist.map((c) =>
      c.label.toLowerCase()
    );
    expect(checklistLabels).toContain('3-page website');
    expect(checklistLabels).toContain('contact form');
    expect(checklistLabels.some((l) => l.includes('logo'))).toBe(false);

    expect(state.draftBrief.clientDependencies).toContain('Client supplies logo');
    expect(state.draftBrief.timelineAndDeadline).toBe(TO_BE_CONFIRMED);
    expect(
      state.questions.some((q) => q.decisionId === 'capture_destination')
    ).toBe(true);
  });

  it('keeps out-of-domain drone rental unmappedCandidates strictly review-only', () => {
    const droneRequest =
      'Build a drone rental website where pilots reserve drones and log FAA flight telemetry.';
    const mapping = {
      goal: 'Drone rental platform',
      capabilities: [
        {
          id: 'display_catalog',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'drone rental website',
          confidence: 'high',
        },
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'reserve drones',
          confidence: 'high',
        },
        {
          id: 'flight_telemetry',
          actor: 'general',
          applicability: 'candidate_active',
          quote: 'FAA flight telemetry',
          confidence: 'uncertain',
        },
      ],
      explicitItems: [
        {
          field: 'deliverables_scope',
          value: 'Drone rental website',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'drone rental website',
          reason: 'Verified website scope.',
          capabilityId: 'display_catalog',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [
        {
          label: 'FAA flight telemetry logging',
          quote: 'log FAA flight telemetry',
          proposedDecisions: ['Telemetry ingestion format', 'FAA retention compliance'],
          rationale: 'Domain-specific compliance outside the 8 MVP capabilities.',
        },
      ],
    } as unknown as SemanticMappingCandidate;

    const state = evaluateProjectState({
      originalRequest: droneRequest,
      mapping,
      mappingMode: 'ai',
    });

    expect(state.unmappedCandidates.length).toBeGreaterThanOrEqual(2);
    expect(
      state.draftBrief.deliverablesChecklist.some((c) =>
        c.label.toLowerCase().includes('telemetry')
      )
    ).toBe(false);
    expect(
      state.requirements.some((r) =>
        r.value.toLowerCase().includes('faa flight telemetry')
      )
    ).toBe(false);
  });

  it('raises an explicit ConflictFlag on contradictory replies and resolves cleanly without mutating originalRequest', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText;
    let initial = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    initial = reviewRequirementItem(
      initial,
      'req_exp_3_customer_accounts_exclusion',
      'human_verified'
    );

    const contradictory = recordClientReply(initial, {
      id: 'reply_conflict_1',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Actually, customers must create accounts before requesting appointments.',
      timestamp: '2026-12-05T10:00:00Z',
      sourceNote: 'Client email follow-up',
    });

    expect(contradictory.originalRequest).toBe(reqText);
    expect(contradictory.conflicts).toHaveLength(1);
    expect(contradictory.conflicts[0].resolved).toBe(false);
    expect(contradictory.draftBrief.constraintsAndExclusions).toContain(
      'No customer accounts'
    );
    expect(contradictory.blockers.statusLabel).toBe('Known blockers remain');

    const kept = resolveConflict(
      contradictory,
      contradictory.conflicts[0].id,
      'keep_original'
    );
    expect(kept.conflicts[0].resolved).toBe(true);
    expect(kept.conflicts[0].resolution).toBe('keep_original');
    expect(kept.draftBrief.constraintsAndExclusions).toContain(
      'No customer accounts'
    );

    const superseded = resolveConflict(
      contradictory,
      contradictory.conflicts[0].id,
      'supersede_with_reply'
    );
    expect(superseded.conflicts[0].resolved).toBe(true);
    expect(superseded.conflicts[0].resolution).toBe('supersede_with_reply');
    expect(
      getCapabilityApplicability(superseded.capabilities, 'access', 'customer')
    ).toBe('applicable');
    const oldExclusion = superseded.requirements.find(
      (r) => r.field === 'customer_accounts_exclusion'
    );
    expect(oldExclusion?.supersededBy).toBe('reply_conflict_1');

    const followUp = recordClientReply(superseded, {
      id: 'reply_booking_2',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Staff will manually approve each request.',
      timestamp: '2026-12-05T10:05:00Z',
      sourceNote: 'Client chat',
    });
    expect(followUp.conflicts).toHaveLength(1);
    expect(followUp.conflicts[0].resolved).toBe(true);
    expect(
      followUp.requirements.some(
        (r) => r.decisionId === 'staff_approval' && r.status === 'Missing'
      )
    ).toBe(true);

    // Free-text contradiction (no decisionId) must also raise a ConflictFlag
    const freeTextConflict = recordClientReply(initial, {
      id: 'reply_text_conflict',
      text: 'Users must create accounts before booking.',
      timestamp: '2026-12-05T10:10:00Z',
      sourceNote: 'Client call note',
    });
    expect(freeTextConflict.conflicts).toHaveLength(1);
    expect(freeTextConflict.conflicts[0].resolved).toBe(false);
  });

  it('routes confirmed deadline replies strictly to timelineAndDeadline without polluting clientDependencies', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText;
    let initial = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });
    initial = reviewRequirementItem(
      initial,
      'req_exp_3_client_logo_asset',
      'human_verified'
    );

    const withDeadline = recordClientReply(initial, {
      id: 'reply_deadline_1',
      decisionId: 'target_deadline',
      selectedOptions: ['fixed_date'],
      text: 'December 18, 2026',
      timestamp: '2026-12-05T10:15:00Z',
      sourceNote: 'Client email',
    });

    expect(withDeadline.draftBrief.timelineAndDeadline).toContain(
      'December 18, 2026'
    );
    expect(withDeadline.draftBrief.clientDependencies).toBe(
      'Client supplies logo'
    );
  });

  it('deduplicates shared dependencies in graph traversal and marks inline manual edits unverified', () => {
    const caps: CapabilityState[] = [
      {
        id: 'booking',
        actor: 'customer',
        applicability: 'applicable',
        spans: [],
        evidenceStatus: 'verified_source',
        confidence: 'high',
        reviewState: 'human_verified',
      },
    ];
    const selected = new Map<string, string[]>([
      ['booking_workflow', ['hybrid']],
      ['booking_deposit', ['required_deposit']],
    ]);
    const active = resolveActiveDecisionGraph(caps, selected);
    const ids = active.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('slot_availability');
    expect(ids).toContain('staff_approval');
    expect(ids).toContain('payment_requirement');

    const editedState = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.baseline_vague.requestText,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
      manualEdits: {
        timelineAndDeadline: 'Launch next Friday (tentative)',
      },
    });
    const manualItem = editedState.requirements.find(
      (r) => r.reviewState === 'user_edited_unverified'
    );
    expect(manualItem).toBeDefined();
    expect(editedState.draftBrief.timelineAndDeadline).toBe(
      'Launch next Friday (tentative)'
    );
    expect(editedState.draftBrief.deliverablesChecklist).toEqual([]);
  });

  it('supports Manual Mode end-to-end with zero AI calls via createManualMapping after human review', () => {
    const request =
      'Build a salon website where customers can request appointments. No customer accounts.';
    const manualMapping = createManualMapping(request, [
      { id: 'display_catalog', actor: 'customer', quote: 'salon website' },
      { id: 'booking', actor: 'customer', quote: 'request appointments' },
      {
        id: 'access',
        actor: 'customer',
        excluded: true,
        quote: 'No customer accounts',
      },
    ]);

    let state = evaluateProjectState({
      originalRequest: request,
      mapping: manualMapping,
      mappingMode: 'manual',
    });

    // Source-backed manual items must be reviewed before confirming scope
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);

    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_display_catalog_scope',
      'human_verified'
    );
    state = reviewRequirementItem(
      state,
      'req_exp_2_access_customer_exclusion',
      'human_verified'
    );

    expect(state.mappingMode).toBe('manual');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('excluded');
    expect(state.draftBrief.constraintsAndExclusions).toContain(
      'No customer accounts'
    );
    expect(
      state.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toContain('salon website');
    expect(
      state.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
  });
});

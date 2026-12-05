import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  CAPABILITY_IDS,
  createManualMapping,
  evaluateProjectState,
  getCapabilityApplicability,
  recordClientReply,
  resolveActiveDecisionGraph,
  resolveConflict,
  TO_BE_CONFIRMED,
  validateRegistryIntegrity,
} from '../src/engine';
import type { CapabilityState, SemanticMappingCandidate } from '../src/types/brief';

describe('registry & graphEngine', () => {
  it('validates that the 8-module registry has zero cycles and valid references', () => {
    const validation = validateRegistryIntegrity();
    expect(validation.errors).toEqual([]);
    expect(validation.valid).toBe(true);
    expect(CAPABILITY_IDS).toHaveLength(8);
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

    // "quickly" should merge cleanly into target_deadline instead of creating two deadline questions
    const timelineQuestions = state.questions.filter(
      (q) =>
        q.decisionId === 'target_deadline' ||
        q.text.toLowerCase().includes('quickly')
    );
    expect(timelineQuestions).toHaveLength(1);
    expect(timelineQuestions[0].priority).toBe('Blocker');
    expect(state.blockers.statusLabel).toBe('Known blockers remain');
  });

  it('enforces actor-scoped exclusions in the salon case without disabling staff/admin auth', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText;
    const state = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('excluded');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'staff')
    ).not.toBe('excluded');

    // Customer login question must be suppressed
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

    // booking_workflow should be top-ranked Blocker due to highest dependencyImpact
    expect(state.questions[0].decisionId).toBe('booking_workflow');
    expect(state.questions[0].priority).toBe('Blocker');
    expect(state.questions[0].dependencyImpact).toBeGreaterThan(3);

    // If admin module or staff_queue_portal is active alongside customer exclusion, staff auth stays active
    const staffCheckState = evaluateProjectState({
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

    // Explicit access capability for admin actor also preserves staff_authentication when customer access is excluded
    const explicitAdminAccessState = evaluateProjectState({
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

  it('separates client-supplied logo into clientDependencies in the 3-page logo preset', () => {
    const reqText = SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText;
    const state = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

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
    const initial = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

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

    // Keep original constraint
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

    // Supersede with reply and verify follow-up replies preserve resolution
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
    const initial = evaluateProjectState({
      originalRequest: reqText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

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

    // Manual inline brief edit must be marked user_edited_unverified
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

  it('supports Manual Mode end-to-end with zero AI calls via createManualMapping', () => {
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

    const state = evaluateProjectState({
      originalRequest: request,
      mapping: manualMapping,
      mappingMode: 'manual',
    });

    expect(state.mappingMode).toBe('manual');
    expect(
      getCapabilityApplicability(state.capabilities, 'access', 'customer')
    ).toBe('excluded');
    expect(state.draftBrief.constraintsAndExclusions).toContain(
      'No customer accounts'
    );
    expect(
      state.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
  });
});

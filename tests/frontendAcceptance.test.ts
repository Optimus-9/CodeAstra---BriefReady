import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  createManualMapping,
  evaluateProjectState,
  formatBriefForCopy,
  recordClientReply,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  TO_BE_CONFIRMED,
  updateManualBriefEdits,
} from '../src/engine';
import {
  Brief,
  ENGINE_RELEASE_VERIFIED,
  Manual,
  Questions,
  Review,
  ScopeLens,
} from '../src/components/Workspace';

describe('frontend integrated acceptance checks (merged 7cdf8d1 engine)', () => {
  it('preserves the release gate ENGINE_RELEASE_VERIFIED = false until coordinated acceptance', () => {
    expect(ENGINE_RELEASE_VERIFIED).toBe(false);
  });

  it('requires explicit human review before confirmed deliverables enter checklist and supports independent capability + item rejection', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

    // Unreviewed AI candidates must NOT enter deliverablesChecklist in 7cdf8d1 engine
    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.clientDependencies).toBe(TO_BE_CONFIRMED);

    // Approve capability + explicit items individually
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'content', 'client', 'human_verified');
    const catalogItem = state.requirements.find((r) => r.field === 'catalog_scope')!;
    const logoItem = state.requirements.find((r) => r.field === 'client_logo_asset')!;
    const contactItem = state.requirements.find((r) => r.field === 'contact_form')!;

    state = reviewRequirementItem(state, catalogItem.id, 'human_verified');
    state = reviewRequirementItem(state, logoItem.id, 'human_verified');
    state = reviewRequirementItem(state, contactItem.id, 'rejected');

    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual(['3-page website']);
    expect(state.draftBrief.clientDependencies).toBe('Client supplies logo');

    const reviewHtml = renderToStaticMarkup(
      createElement(Review, {
        p: state,
        onReviewRequirement: () => {},
        onReviewCapability: () => {},
        onNext: () => {},
      })
    );
    expect(reviewHtml).toContain('Approve capability');
    expect(reviewHtml).toContain('Reject capability');
  });

  it('renders repeated-span disambiguation picker and enforces span selection on repeated quotes', () => {
    const request = 'Build a portal for accounts now, and later check accounts again.';
    let state = evaluateProjectState({
      originalRequest: request,
      mapping: {
        goal: 'Portal',
        capabilities: [
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'accounts',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'customer_login',
            value: 'Customer accounts',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'accounts',
            reason: 'Repeated quote in request.',
            capabilityId: 'access',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    const reviewHtml = renderToStaticMarkup(
      createElement(Review, {
        p: state,
        onReviewRequirement: () => {},
        onReviewCapability: () => {},
        onNext: () => {},
      })
    );
    expect(reviewHtml).toContain('Disambiguate repeated quote occurrence');
    expect(reviewHtml).toContain('Occurrence 1');
    expect(reviewHtml).toContain('Occurrence 2');

    // Engine requires selectedSpanIndex before verification succeeds
    state = reviewCapability(state, 'access', 'customer', 'human_verified', { selectedSpanIndex: 0 });
    expect(state.capabilities[0].reviewState).toBe('human_verified');
    expect(state.capabilities[0].selectedSpanIndex).toBe(0);
  });

  it('supports arbitrary Manual Mode positive/negative requirements and distinguishes missing/invalid evidence', () => {
    const customRequest =
      'Need a 4-page bakery website with custom cake order requests by May 20. No online payments.';
    const manualMapping = createManualMapping(
      customRequest,
      [
        { id: 'display_catalog', actor: 'customer', excluded: false, quote: '4-page bakery website' },
        { id: 'payments', actor: 'customer', excluded: true, accessPolicy: 'prohibited', quote: 'No online payments' },
      ],
      [
        {
          field: 'deliverables_scope',
          value: '4-page bakery website',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'display_catalog',
          quote: '4-page bakery website',
        },
        {
          field: 'client_photos',
          value: 'Client supplies product photos',
          polarity: 'positive',
          owner: 'client',
          actor: 'client',
          quote: '', // Absent evidence
        },
        {
          field: 'hallucinated_item',
          value: 'Blockchain loyalty tokens',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'pay with crypto tokens', // Invalid evidence
        },
      ]
    );

    let state = evaluateProjectState({
      originalRequest: customRequest,
      mapping: manualMapping,
      mappingMode: 'manual',
    });

    const unquoted = state.requirements.find((r) => r.field === 'client_photos')!;
    const invalid = state.requirements.find((r) => r.field === 'hallucinated_item')!;
    expect(unquoted.evidenceStatus).toBe('absent_evidence');
    expect(unquoted.reviewState).toBe('user_edited_unverified');
    expect(invalid.evidenceStatus).toBe('invalid_evidence');
    expect(invalid.reviewState).toBe('unverified_quote');

    // Approve verified items
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'payments', 'customer', 'human_verified');
    const verifiedItem = state.requirements.find((r) => r.field === 'deliverables_scope')!;
    const exclusionItem = state.requirements.find((r) => r.field === 'payments_customer_exclusion')!;
    state = reviewRequirementItem(state, verifiedItem.id, 'human_verified');
    state = reviewRequirementItem(state, exclusionItem.id, 'human_verified');

    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual(['4-page bakery website']);
    expect(state.draftBrief.constraintsAndExclusions).toContain('No online payments');

    const manualHtml = renderToStaticMarkup(
      createElement(Manual, {
        request: customRequest,
        setRequest: () => {},
        onStart: () => {},
        disabled: false,
      })
    );
    expect(manualHtml).toContain('Explicit requirements &amp; constraints');
    expect(manualHtml).toContain('+ Add explicit requirement');
  });

  it('handles native Other/Undecided replies, conflict resolution, and manualEditRecords export provenance', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'access', 'customer', 'human_verified');

    // Native Undecided keeps booking_workflow open
    state = recordClientReply(state, {
      id: 'reply_undecided_native',
      decisionId: 'booking_workflow',
      selectedOptions: ['undecided'],
      text: 'Client is still deciding.',
      sourceNote: 'Client call',
      timestamp: '2026-12-07T12:00:00Z',
    });
    expect(state.questions.some((q) => q.decisionId === 'booking_workflow')).toBe(true);

    // Native Other without acceptedAsSufficient stays unresolved; with acceptedAsSufficient resolves
    state = recordClientReply(state, {
      id: 'reply_other_sufficient',
      decisionId: 'booking_workflow',
      selectedOptions: ['other'],
      text: 'Client uses an embedded Calendly widget.',
      sourceNote: 'Client email',
      timestamp: '2026-12-07T12:02:00Z',
      acceptedAsSufficient: true,
    });
    expect(state.questions.some((q) => q.decisionId === 'booking_workflow')).toBe(false);

    // Manual edit provenance via updateManualBriefEdits
    state = updateManualBriefEdits(
      state,
      { timelineAndDeadline: 'Target next Friday (tentative)' },
      { timelineAndDeadline: 'unverified_fact' }
    );
    expect(state.manualEditRecords?.timelineAndDeadline?.editKind).toBe('unverified_fact');
    const md = formatBriefForCopy(state, 'markdown');
    expect(md).toContain('Unverified Manual Edits');
    expect(md).toContain('user_edited_unverified');

    // Conflict surfaces and resolves explicitly
    const conflicted = recordClientReply(state, {
      id: 'reply_conflict_2',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create accounts.',
      sourceNote: 'Client email',
      timestamp: '2026-12-07T12:05:00Z',
    });
    expect(conflicted.conflicts).toHaveLength(1);
    const resolved = resolveConflict(conflicted, conflicted.conflicts[0].id, 'keep_original');
    expect(resolved.conflicts[0].resolved).toBe(true);

    const briefHtml = renderToStaticMarkup(
      createElement(Brief, { p: state, onEdit: () => true, mode: 'fixture' })
    );
    expect(briefHtml).toContain('Unverified manual factual edit');

    const questionsHtml = renderToStaticMarkup(
      createElement(Questions, {
        p: resolved,
        onReply: () => true,
        onResolve: () => {},
        onNext: () => {},
      })
    );
    expect(questionsHtml).toContain('Accepted as sufficient');

    const stateWithConcreteReply = recordClientReply(state, {
      id: 'reply_catalog_concrete',
      decisionId: 'catalog_scope',
      selectedOptions: ['fixed_pages'],
      text: 'Home, Services, Contact.',
      sourceNote: 'Client email',
      timestamp: '2026-12-07T12:06:00Z',
    });

    const scopeHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: stateWithConcreteReply,
        selections: { booking_deposit: ['optional_deposit'] },
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(scopeHtml).toContain('Hypothetical choices');
    expect(scopeHtml).toContain('Actual baseline');
    expect(scopeHtml).toContain('Simulated override');
    expect(scopeHtml).toContain('1 hypothetical override active');

    // Pruned descendant in selections prop renders non-blocking invalidation notice + valid manual_approval work immediately
    const salonForParentSwitch = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    const switchedScopeHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: salonForParentSwitch,
        selections: {
          booking_workflow: ['manual_approval'],
          reservation_state: ['managed_db'],
        },
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(switchedScopeHtml).toContain('Appointment request submission form');
    expect(switchedScopeHtml).toContain('Invalidated or incompatible selections cleared:');
    expect(switchedScopeHtml).toContain('reservation_state');
    expect(switchedScopeHtml).not.toContain('Choose compatible options to continue.');
  });
});

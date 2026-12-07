import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  buildDraftBrief,
  evaluateProjectState,
  formatBriefForCopy,
  formatQuestionsForCopy,
  reviewRequirementItem,
  TO_BE_CONFIRMED,
  updateManualBriefEdits,
} from '../src/engine';
import type { RequirementItem } from '../src/types/brief';

describe('briefBuilder', () => {
  it('defaults every unresolved field to "To be confirmed" and blocks ai_candidate/unverified/rejected/client/constraint items from builder checklist', () => {
    const emptyBrief = buildDraftBrief([]);
    expect(emptyBrief.projectGoal).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.deliverablesScope).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.confirmedFeatures).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.timelineAndDeadline).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.contentAndAssets).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.clientDependencies).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.definitionOfDone).toBe(TO_BE_CONFIRMED);
    expect(emptyBrief.deliverablesChecklist).toEqual([]);

    const mixedRequirements: RequirementItem[] = [
      {
        id: '1',
        field: 'catalog_scope',
        value: '3-page website',
        status: 'Confirmed',
        applicability: 'applicable',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        spans: [
          {
            sourceId: 'original',
            start: 0,
            end: 14,
            quote: '3-page website',
            verified: true,
          },
        ],
        evidenceStatus: 'verified_source',
        reason: 'Human-verified builder deliverable.',
        reviewState: 'human_verified',
        capabilityId: 'display_catalog',
      },
      {
        id: '1b',
        field: 'unreviewed_ai_feature',
        value: 'Unreviewed AI booking feature',
        status: 'Confirmed',
        applicability: 'applicable',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        spans: [
          {
            sourceId: 'original',
            start: 0,
            end: 14,
            quote: '3-page website',
            verified: true,
          },
        ],
        evidenceStatus: 'verified_source',
        reason: 'AI candidate not yet verified by human.',
        reviewState: 'ai_candidate',
        capabilityId: 'booking',
      },
      {
        id: '2',
        field: 'customer_accounts_exclusion',
        value: 'No customer accounts',
        status: 'Confirmed',
        applicability: 'excluded',
        polarity: 'negative_constraint',
        owner: 'shared',
        actor: 'customer',
        spans: [
          {
            sourceId: 'original',
            start: 16,
            end: 36,
            quote: 'No customer accounts',
            verified: true,
          },
        ],
        evidenceStatus: 'verified_source',
        reason: 'Explicit exclusion.',
        reviewState: 'human_verified',
        capabilityId: 'access',
      },
      {
        id: '3',
        field: 'client_logo_asset',
        value: 'Client supplies logo',
        status: 'Confirmed',
        applicability: 'applicable',
        polarity: 'positive',
        owner: 'client',
        actor: 'client',
        spans: [
          {
            sourceId: 'original',
            start: 38,
            end: 57,
            quote: "We'll send the logo",
            verified: true,
          },
        ],
        evidenceStatus: 'verified_source',
        reason: 'Client asset dependency.',
        reviewState: 'human_verified',
        capabilityId: 'content',
      },
      {
        id: '4',
        field: 'hallucinated_feature',
        value: 'AI chatbot assistant',
        status: 'Confirmed',
        applicability: 'applicable',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        spans: [],
        evidenceStatus: 'invalid_evidence',
        reason: 'Unverified quote must never enter confirmed checklist.',
        reviewState: 'unverified_quote',
      },
      {
        id: '5',
        field: 'manual_edit_features',
        value: 'Manual unverified edit',
        status: 'Confirmed',
        applicability: 'applicable',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        spans: [],
        evidenceStatus: 'absent_evidence',
        reason: 'Manual edit without client evidence.',
        reviewState: 'user_edited_unverified',
      },
    ];

    const brief = buildDraftBrief(mixedRequirements);
    expect(brief.deliverablesChecklist).toHaveLength(1);
    expect(brief.deliverablesChecklist[0].label).toBe('3-page website');
    expect(brief.constraintsAndExclusions).toBe('No customer accounts');
    expect(brief.clientDependencies).toBe('Client supplies logo');
    expect(brief.confirmedFeatures).toBe('3-page website');
    expect(brief.timelineAndDeadline).toBe(TO_BE_CONFIRMED);
  });

  it('formats plain/markdown draft briefs and chat/email questions cleanly with no ready percentage', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

    // Human-verify the extracted verified requirements
    for (const req of state.requirements.filter(
      (r) => r.id.startsWith('req_exp_') && r.status === 'Confirmed'
    )) {
      state = reviewRequirementItem(state, req.id, 'human_verified');
    }

    const plain = formatBriefForCopy(state, 'plain');
    const markdown = formatBriefForCopy(state, 'markdown');

    expect(plain).toContain('BRIEFREADY PROJECT BRIEF');
    expect(plain).toContain('To be confirmed');
    expect(plain).toContain('Client supplies logo');
    expect(plain).not.toContain('100% ready');

    expect(markdown).toContain('# BriefReady Project Brief');
    expect(markdown).toContain('- [ ] 3-page website');
    expect(markdown).toContain('## Client Dependencies\nClient supplies logo');
    expect(markdown).toContain('## Timeline & Deadline\nTo be confirmed');

    const chatQuestions = formatQuestionsForCopy(state.questions, 'chat');
    const emailQuestions = formatQuestionsForCopy(state.questions, 'email');

    expect(chatQuestions).toContain('[Blocker]');
    expect(emailQuestions).toContain(
      'Subject: Quick Clarifications to Finalize Project Scope'
    );
    expect(emailQuestions).toContain('Must-Confirm Before Starting (Blockers):');
  });

  it('P1-3: labels unverified manual edits clearly in both plain-text and Markdown exports without resolving blockers', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });
    state = reviewRequirementItem(state, 'req_exp_1_catalog_scope', 'human_verified');
    const blockersBeforeEdit = state.blockers.blockerCount;

    const edited = updateManualBriefEdits(state, {
      timelineAndDeadline: 'Launch December 22, 2026',
      deliverablesScope: '3-page marketing site (wording polished)',
    });

    expect(edited.blockers.blockerCount).toBe(blockersBeforeEdit);
    expect(edited.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      '3-page website',
    ]);
    expect(edited.manualEditRecords?.timelineAndDeadline?.editKind).toBe(
      'unverified_fact'
    );
    expect(edited.manualEditRecords?.deliverablesScope?.editKind).toBe(
      'wording_edit'
    );
    expect(edited.manualEditRecords?.deliverablesScope?.baseVerifiedValue).toBe(
      '3-page website'
    );

    const plainExport = formatBriefForCopy(edited, 'plain');
    const mdExport = formatBriefForCopy(edited, 'markdown');

    expect(plainExport).toContain('UNVERIFIED MANUAL EDIT');
    expect(plainExport).toContain('user_edited_unverified');
    expect(plainExport).toContain('Verified baseline: To be confirmed');
    expect(plainExport).toContain('Verified baseline: 3-page website');

    expect(mdExport).toContain('Unverified manual edit — no client evidence');
    expect(mdExport).toContain('user_edited_unverified');
    expect(mdExport).toContain('_Verified baseline:_ To be confirmed');
    expect(mdExport).toContain('_Verified baseline:_ 3-page website');
  });
});

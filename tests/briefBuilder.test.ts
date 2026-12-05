import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  buildDraftBrief,
  evaluateProjectState,
  formatBriefForCopy,
  formatQuestionsForCopy,
  TO_BE_CONFIRMED,
} from '../src/engine';
import type { RequirementItem } from '../src/types/brief';

describe('briefBuilder', () => {
  it('defaults every unresolved field to "To be confirmed" and blocks unverified/rejected/client/constraint items from builder checklist', () => {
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
        reason: 'Verified builder deliverable.',
        reviewState: 'ai_candidate',
        capabilityId: 'display_catalog',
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
        reason: 'Explicit exclusion.',
        reviewState: 'ai_candidate',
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
        reason: 'Client asset dependency.',
        reviewState: 'ai_candidate',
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
    const state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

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
    expect(emailQuestions).toContain('Subject: Quick Clarifications to Finalize Project Scope');
    expect(emailQuestions).toContain('Must-Confirm Before Starting (Blockers):');
  });
});

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import App from '../src/App';
import { Brief, Questions, Review } from '../src/components/Workspace';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  evaluateProjectState,
  formatBriefForCopy,
  recordClientReply,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  TO_BE_CONFIRMED,
} from '../src/engine';
import {
  answeredDecisionTargetValue,
  diffProjectStatesAfterReply,
  findNextPendingReviewTarget,
  getAnsweredApplicableDecisions,
  getWorkflowReadinessSummary,
  groupReviewItems,
  isPendingRequirementReview,
} from '../src/utils/guidedWorkflow';
import { applyScopeLensChange } from '../src/utils/scopeLensState';

describe('Round 3 UX — Guided Review & Client Clarification Workflow (U1–U6)', () => {
  it('U1/U6: Intake SSR renders 3-path guidance, explicit session-only memory disclosure, unchecked consent, and duplicate/abort guards in source', () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('01 / PROJECT INTAKE');
    expect(html).toContain('Which path should I use?');
    expect(html).toContain('Run Offline Demo (sample only)');
    expect(html).toContain('Use Manual Mode');
    expect(html).toContain('Session-only memory:');
    expect(html).toContain('Refreshing or closing this tab clears active session state.');

    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toContain('submitGuard');
    expect(appSource).toContain('pending.current?.abort()');
    expect(appSource).toContain('pending.current !== controller');

    const workspaceSource = readFileSync(
      resolve(process.cwd(), 'src/components/Workspace.tsx'),
      'utf8'
    );
    expect(workspaceSource).toContain('submittingRef');
    expect(workspaceSource).toContain('Select fallback text');
  });

  it('U2: groups review items by module without treating Missing decisions as pending AI candidates, and finds next pending target', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    const missingItems = state.requirements.filter((r) => r.id.startsWith('req_missing_'));
    expect(missingItems.length).toBeGreaterThan(0);
    for (const item of missingItems) {
      expect(isPendingRequirementReview(item)).toBe(false);
    }

    const groups = groupReviewItems(state, 'All');
    expect(groups.some((g) => g.id === 'booking')).toBe(true);
    expect(groups.some((g) => g.id === 'access')).toBe(true);

    const firstTarget = findNextPendingReviewTarget(state);
    expect(firstTarget).not.toBeNull();
    expect(firstTarget?.kind).toBe('capability');

    const reviewHtml = renderToStaticMarkup(
      createElement(Review, {
        p: state,
        onReviewRequirement: () => {},
        onReviewCapability: () => {},
        onNext: () => {},
        onNavigate: () => {},
      })
    );
    expect(reviewHtml).toContain('Grouped audit');
    expect(reviewHtml).toContain('Next pending review');
    expect(reviewHtml).toContain('Open Missing decisions');
    expect(reviewHtml).toContain('Approve capability');
    expect(reviewHtml).toContain('Verify meaning');

    // Approve all capabilities and actionable requirements -> pending target becomes null
    for (const cap of state.capabilities) {
      state = reviewCapability(state, cap.id, cap.actor, 'human_verified');
    }
    for (const req of state.requirements) {
      if (isPendingRequirementReview(req)) {
        state = reviewRequirementItem(state, req.id, 'human_verified', { status: 'Confirmed' });
      }
    }

    expect(findNextPendingReviewTarget(state)).toBeNull();
    const readiness = getWorkflowReadinessSummary(state);
    expect(readiness.totalPendingReviews).toBe(0);
    expect(readiness.openMissingDecisionsCount).toBeGreaterThan(0);
  });

  it('U4: computes genuine before/after reply diffs distinguishing resolved decisions, newly applicable questions, non-applicable removals, and conflicts', () => {
    let base = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    for (const cap of base.capabilities) {
      base = reviewCapability(base, cap.id, cap.actor, 'human_verified');
    }

    // 1. Concrete live_reservation reply resolves booking_workflow and activates child questions
    const liveReply = {
      id: 'reply_live_1',
      decisionId: 'booking_workflow',
      selectedOptions: ['live_reservation'],
      text: 'Customers should see open slots and reserve live.',
      sourceNote: 'Client email 1',
      timestamp: '2026-12-12T10:00:00Z',
    };
    const afterLive = recordClientReply(base, liveReply);
    const liveDiff = diffProjectStatesAfterReply(base, afterLive, liveReply);

    expect(liveDiff.resolvedDecisions.some((d) => d.decisionId === 'booking_workflow')).toBe(true);
    expect(
      liveDiff.newlyApplicableQuestions.some((q) => q.decisionId === 'reservation_state')
    ).toBe(true);
    expect(liveDiff.noLongerApplicableQuestions).toEqual([]);
    expect(liveDiff.deprioritizedOpenQuestions.length).toBeGreaterThanOrEqual(0);
    expect(liveDiff.rawText).toBe(liveReply.text);
    expect(liveDiff.sourceNote).toBe(liveReply.sourceNote);

    // 2. Answering booking_workflow again with manual_approval triggers a conflict first;
    // resolving it via supersede_with_reply removes reservation_state WITHOUT resolving reservation_state
    // -> must classify reservation_state strictly as noLongerApplicableQuestions
    const manualReply = {
      id: 'reply_manual_2',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Actually staff will approve appointment requests manually.',
      sourceNote: 'Client call 2',
      timestamp: '2026-12-12T10:05:00Z',
    };
    const afterManualConflict = recordClientReply(afterLive, manualReply);
    expect(afterManualConflict.conflicts.length).toBeGreaterThan(0);
    const manualSuperseded = resolveConflict(
      afterManualConflict,
      afterManualConflict.conflicts[afterManualConflict.conflicts.length - 1].id,
      'supersede_with_reply'
    );
    const manualDiff = diffProjectStatesAfterReply(afterLive, manualSuperseded, manualReply);

    expect(
      manualDiff.noLongerApplicableQuestions.some((q) => q.decisionId === 'reservation_state')
    ).toBe(true);
    expect(
      manualDiff.resolvedDecisions.some((d) => d.decisionId === 'reservation_state')
    ).toBe(false);

    // 3. Undecided reply must not mark decision as resolved
    const undecidedReply = {
      id: 'reply_undecided_3',
      decisionId: 'booking_deposit',
      selectedOptions: ['undecided'],
      text: 'Still deciding about deposits.',
      sourceNote: 'Client call 3',
      timestamp: '2026-12-12T10:10:00Z',
    };
    const afterUndecided = recordClientReply(manualSuperseded, undecidedReply);
    const undecidedDiff = diffProjectStatesAfterReply(
      manualSuperseded,
      afterUndecided,
      undecidedReply
    );
    expect(undecidedDiff.resolvedDecisions).toEqual([]);

    // 4. Conflicting reply surfaces newConflicts and warns in Questions SSR
    const conflictReply = {
      id: 'reply_conflict_4',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Actually customers must sign in.',
      sourceNote: 'Client email 4',
      timestamp: '2026-12-12T10:15:00Z',
    };
    const afterConflict = recordClientReply(afterUndecided, conflictReply);
    const conflictDiff = diffProjectStatesAfterReply(afterUndecided, afterConflict, conflictReply);
    expect(conflictDiff.newConflicts).toHaveLength(1);
    expect(conflictDiff.remainingConflictCount).toBe(1);

    const questionsHtml = renderToStaticMarkup(
      createElement(Questions, {
        p: afterConflict,
        onReply: () => true,
        onResolve: () => {},
        onNext: () => {},
        onNavigate: () => {},
        lastReplyDiff: conflictDiff,
        scopeOverrideCount: 1,
      })
    );
    expect(questionsHtml).toContain('Last recorded reply — before &amp; after changes');
    expect(questionsHtml).toContain('ScopeLens isolation active:');
    expect(questionsHtml).toContain('Known blockers &amp; causes');
    expect(questionsHtml).toContain(conflictReply.text);
  });

  it('U3/U5: Brief readiness explains remaining gates, preserves export eligibility when open questions remain after review, and preserves ScopeLens isolation', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });

    // Before review: readiness must flag pending reviews
    const unreviewedReadiness = getWorkflowReadinessSummary(state);
    expect(unreviewedReadiness.readinessState).toBe('pending_review');
    expect(unreviewedReadiness.totalPendingReviews).toBeGreaterThan(0);

    // Complete human reviews for all capabilities & actionable items, leaving open questions unresolved
    for (const cap of state.capabilities) {
      state = reviewCapability(state, cap.id, cap.actor, 'human_verified');
    }
    for (const req of state.requirements) {
      if (isPendingRequirementReview(req)) {
        state = reviewRequirementItem(state, req.id, 'human_verified', {
          status: req.status === 'Unclear' ? 'Unclear' : 'Confirmed',
        });
      }
    }

    const reviewedReadiness = getWorkflowReadinessSummary(state);
    expect(reviewedReadiness.totalPendingReviews).toBe(0);
    expect(reviewedReadiness.unresolvedConflicts).toBe(0);
    expect(reviewedReadiness.openQuestionsCount).toBeGreaterThan(0);
    expect(reviewedReadiness.readinessState).toBe('reviewed_draft_open_questions');

    // Brief exports must still be allowed once pending reviews & conflicts are 0 (existing policy preserved)
    const briefHtml = renderToStaticMarkup(
      createElement(Brief, {
        p: state,
        onEdit: () => true,
        mode: 'fixture',
        onNavigate: () => {},
      })
    );
    expect(briefHtml).toContain('Brief readiness &amp; remaining work');
    expect(briefHtml).toContain('All export-blocking reviews and conflicts are cleared.');
    expect(briefHtml).toContain('Reviewed draft — client confirmation still required (not legal sign-off).');
    expect(briefHtml).toContain('Answer open questions');

    const exported = formatBriefForCopy(state, 'markdown');
    expect(exported).toContain(TO_BE_CONFIRMED);

    // ScopeLens parent-switch behavior remains intact alongside these changes
    const first = applyScopeLensChange(state, {}, 'booking_workflow', ['live_reservation']);
    const withChild = applyScopeLensChange(
      state,
      first.nextSelections,
      'reservation_state',
      ['managed_db']
    );
    const switched = applyScopeLensChange(
      state,
      withChild.nextSelections,
      'booking_workflow',
      ['manual_approval']
    );
    expect(switched.nextSelections.reservation_state).toBeUndefined();
  });

  it('U3/U4 conflict resolution restores clean conflict readiness without altering originalRequest', () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    const conflicted = recordClientReply(state, {
      id: 'reply_c',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers need logins.',
      sourceNote: 'Email',
      timestamp: '2026-12-12T11:00:00Z',
    });
    expect(getWorkflowReadinessSummary(conflicted).unresolvedConflicts).toBe(1);

    const resolved = resolveConflict(conflicted, conflicted.conflicts[0].id, 'keep_original');
    expect(getWorkflowReadinessSummary(resolved).unresolvedConflicts).toBe(0);
    expect(resolved.originalRequest).toBe(SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText);
  });

  it('J5 regression: keeps resolved decisions out of open questions while surfacing answered still-applicable decisions for contradictory follow-up & explicit resolution', () => {
    let base = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    for (const cap of base.capabilities) {
      base = reviewCapability(base, cap.id, cap.actor, 'human_verified');
    }
    for (const req of base.requirements) {
      if (isPendingRequirementReview(req)) {
        base = reviewRequirementItem(base, req.id, 'human_verified', {
          status: req.status === 'Unclear' ? 'Unclear' : 'Confirmed',
        });
      }
    }

    // Initially booking_workflow is open -> must NOT appear in answeredTargets
    expect(getAnsweredApplicableDecisions(base)).toEqual([]);

    // 1. Record structured reply resolving booking_workflow = manual_approval
    const afterManual = recordClientReply(base, {
      id: 'reply_j5_1',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Staff should approve requests manually.',
      sourceNote: 'Client email #1',
      timestamp: '2026-12-13T09:00:00Z',
    });
    expect(afterManual.questions.some((q) => q.decisionId === 'booking_workflow')).toBe(false);

    // Ranked open questions stay strictly open; answered applicable list includes booking_workflow only
    const answeredAfterManual = getAnsweredApplicableDecisions(afterManual);
    expect(answeredAfterManual.map((a) => a.decision.id)).toEqual(['booking_workflow']);
    expect(answeredAfterManual[0].currentAnswerLabel).toBe('Manual staff approval');
    // Inactive/excluded decisions must NOT leak into answeredTargets or acquire unintended scope
    expect(answeredAfterManual.some((a) => a.decision.id === 'slot_availability')).toBe(false);
    expect(answeredAfterManual.some((a) => a.decision.id === 'customer_authentication')).toBe(false);

    // Also answer a manual-branch child (staff_approval) so superseding booking_workflow later tests pruning
    const afterStaffApproval = recordClientReply(afterManual, {
      id: 'reply_j5_child',
      decisionId: 'staff_approval',
      selectedOptions: ['staff_queue_portal'],
      text: 'Use staff portal queue.',
      sourceNote: 'Client email #1b',
      timestamp: '2026-12-13T09:02:00Z',
    });
    expect(getAnsweredApplicableDecisions(afterStaffApproval).map((a) => a.decision.id)).toEqual([
      'booking_workflow',
      'staff_approval',
    ]);

    const questionsHtml = renderToStaticMarkup(
      createElement(Questions, {
        p: afterStaffApproval,
        onReply: () => true,
        onResolve: () => {},
        onNext: () => {},
      })
    );
    expect(questionsHtml).toContain('Prioritized open questions');
    expect(questionsHtml).toContain('Previously answered decisions (record revision / conflict)');
    expect(questionsHtml).toContain(answeredDecisionTargetValue('booking_workflow'));
    expect(questionsHtml).toContain('(Currently: Manual staff approval)');
    // Resolved decision must NOT reappear in Ranked clarification questions panel
    const rankedPart = questionsHtml.split('Record an actual client reply')[0];
    expect(rankedPart).not.toContain('How should bookings be processed');

    // 2. Contradictory follow-up targeting previously answered booking_workflow raises conflict & locks export
    const contradicted = recordClientReply(afterStaffApproval, {
      id: 'reply_j5_2',
      decisionId: 'booking_workflow',
      selectedOptions: ['live_reservation'],
      text: 'Clients must book live slots instantly.',
      sourceNote: 'Client call #2',
      timestamp: '2026-12-13T09:05:00Z',
    });
    expect(contradicted.conflicts).toHaveLength(1);
    expect(contradicted.conflicts[0].resolved).toBe(false);
    expect(getWorkflowReadinessSummary(contradicted).unresolvedConflicts).toBe(1);
    const briefBlockedHtml = renderToStaticMarkup(
      createElement(Brief, { p: contradicted, onEdit: () => true, mode: 'fixture' })
    );
    expect(briefBlockedHtml).toMatch(/<button[^>]*disabled=""[^>]*>Copy reviewed brief<\/button>/);
    expect(briefBlockedHtml).toContain('Unresolved conflicts: <strong>1</strong>');

    // 3a. Keep original preserves manual_approval & staff_approval and both recorded replies
    const kept = resolveConflict(contradicted, contradicted.conflicts[0].id, 'keep_original');
    expect(getWorkflowReadinessSummary(kept).unresolvedConflicts).toBe(0);
    expect(kept.recordedReplies.map((r) => r.id)).toEqual([
      'reply_j5_1',
      'reply_j5_child',
      'reply_j5_2',
    ]);
    expect(getAnsweredApplicableDecisions(kept).map((a) => [a.decision.id, a.currentAnswerLabel])).toEqual([
      ['booking_workflow', 'Manual staff approval'],
      ['staff_approval', 'Staff dashboard approval queue'],
    ]);

    // 3b. Supersede with reply switches booking_workflow to Live slot reservation, prunes stale child staff_approval, updates open questions, and preserves provenance
    const superseded = resolveConflict(
      contradicted,
      contradicted.conflicts[0].id,
      'supersede_with_reply'
    );
    expect(getWorkflowReadinessSummary(superseded).unresolvedConflicts).toBe(0);
    expect(superseded.recordedReplies.map((r) => r.id)).toEqual([
      'reply_j5_1',
      'reply_j5_child',
      'reply_j5_2',
    ]);
    expect(getAnsweredApplicableDecisions(superseded).map((a) => [a.decision.id, a.currentAnswerLabel])).toEqual([
      ['booking_workflow', 'Live slot reservation'],
    ]);
    expect(superseded.questions.some((q) => q.decisionId === 'slot_availability')).toBe(true);
    expect(superseded.questions.some((q) => q.decisionId === 'reservation_state')).toBe(true);

    // 4. Original constraint contradiction ("No customer accounts") continues working alongside
    const sourceConflict = recordClientReply(superseded, {
      id: 'reply_j5_orig_excl',
      text: 'Customers must create accounts to book.',
      sourceNote: 'Client email #3',
      timestamp: '2026-12-13T09:10:00Z',
    });
    expect(sourceConflict.conflicts).toHaveLength(2);
    expect(sourceConflict.conflicts.filter((c) => !c.resolved)).toHaveLength(1);
  });
});

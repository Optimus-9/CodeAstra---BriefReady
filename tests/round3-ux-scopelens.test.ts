import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScopeLens } from '../src/components/Workspace';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  reconcileScopeLens,
  reviewCapability,
  reviewRequirementItem,
} from '../src/engine';
import {
  applyScopeLensChange,
  buildScopeLensPresentation,
  resolveScopeLensView,
} from '../src/utils/scopeLensState';

describe('Phase 2 ScopeLens UX Refinement Addendum (UX-SL1 to UX-SL5)', () => {
  const buildBaselineVague = () =>
    evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.baseline_vague.requestText,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
    });

  const buildReviewedSalon = () => {
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    for (const req of state.requirements.filter((r) => r.id.startsWith('req_exp_'))) {
      state = reviewRequirementItem(state, req.id, 'human_verified');
    }
    return state;
  };

  it('Baseline Vague: handles no selection, single_landing, multi_page_site, interactive_workflow, undecided, mixed, identical-count labels, and clearing cleanly', () => {
    const state = buildBaselineVague();
    const snapshot = deepClone(state);

    // 1. No selection -> shows selection prompt
    const emptyView = resolveScopeLensView(state, {});
    const emptyPres = buildScopeLensPresentation(state, emptyView.reconciliation);
    expect(emptyPres.workState).toBe('no_selection');
    expect(emptyPres.questionState).toBe('no_selection');
    expect(emptyPres.workEmptyMessage).toBe('Select a hypothetical option to explore its effects.');

    const emptyHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: state,
        selections: {},
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(emptyHtml).toContain('Select a hypothetical option to explore its effects.');
    expect(emptyHtml).toContain('Jump to full impact');

    // 2. Concrete options without modeled deliverables -> valid_no_added_work, never shows "Select a hypothetical option"
    const labelsSeen: string[] = [];
    for (const optId of ['single_landing', 'multi_page_site', 'interactive_workflow'] as const) {
      const step = applyScopeLensChange(state, {}, 'primary_scope_boundaries', [optId]);
      const pres = buildScopeLensPresentation(
        state,
        step.reconciliation,
        step.invalidatedSelections,
        { kind: 'switched', decisionId: 'primary_scope_boundaries' }
      );
      expect(pres.workState).toBe('valid_no_added_work');
      expect(pres.workEmptyMessage).toBe(
        'Scenario updated. No additional work is modeled for this selection.'
      );
      labelsSeen.push(pres.liveAnnouncement);

      const html = renderToStaticMarkup(
        createElement(ScopeLens, {
          p: state,
          selections: step.nextSelections,
          setSelections: () => {},
          onNext: () => {},
        })
      );
      expect(html).toContain('Scenario updated. No additional work is modeled for this selection.');
      expect(html).not.toContain('Select a hypothetical option to explore its effects.');
      expect(html).toContain(pres.activeOverrides[0].options[0].label);
    }

    // Switching options with identical modeled work/question counts must still yield distinct live feedback
    expect(new Set(labelsSeen).size).toBe(3);

    // 3. Undecided -> unresolved_only
    const undecidedStep = applyScopeLensChange(state, {}, 'primary_scope_boundaries', ['undecided']);
    const undecidedPres = buildScopeLensPresentation(
      state,
      undecidedStep.reconciliation,
      undecidedStep.invalidatedSelections
    );
    expect(undecidedPres.workState).toBe('unresolved_only');
    expect(undecidedPres.selectionMix).toBe('unresolved_only');

    const undecidedHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: state,
        selections: undecidedStep.nextSelections,
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(undecidedHtml).toContain('unresolved open choice');
    expect(undecidedHtml).toContain('Unresolved hypothetical choice active.');

    // 4. Mixed concrete + unresolved choices
    const mixedStep = applyScopeLensChange(
      state,
      { primary_scope_boundaries: ['single_landing'] },
      'target_deadline',
      ['undecided']
    );
    const mixedPres = buildScopeLensPresentation(state, mixedStep.reconciliation);
    expect(mixedPres.selectionMix).toBe('mixed');
    expect(mixedPres.workState).toBe('mixed_no_added_work');

    const mixedHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: state,
        selections: mixedStep.nextSelections,
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(mixedHtml).toContain('Mixed concrete and unresolved selections active');

    // 5. Clearing restores clean empty state & genuine suppression + blocker semantics
    const deadlineStep = applyScopeLensChange(state, {}, 'target_deadline', ['fixed_date']);
    const deadlinePres = buildScopeLensPresentation(state, deadlineStep.reconciliation);
    expect(deadlinePres.reportedSuppressedCount).toBeGreaterThanOrEqual(1);
    expect(deadlinePres.identifiableSuppressedQuestions).toContain(
      'What is the exact target calendar date or launch milestone for this project?'
    );
    // Never leaks raw question ID like q_target_deadline in rendered text
    const deadlineHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: state,
        selections: deadlineStep.nextSelections,
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(deadlineHtml).toContain(
      'What is the exact target calendar date or launch milestone for this project?'
    );
    expect(deadlineHtml).not.toContain('q_target_deadline');
    expect(deadlineHtml).toContain('Actual open blockers');
    expect(deadlineHtml).toContain('Simulated scenario blockers');
    expect(deadlineHtml).toContain('simulated selections never resolve actual blockers or conflicts');

    const cleared = applyScopeLensChange(state, deadlineStep.nextSelections, 'target_deadline', []);
    const clearedPres = buildScopeLensPresentation(
      state,
      cleared.reconciliation,
      cleared.invalidatedSelections,
      { kind: 'cleared_one', decisionId: 'target_deadline' }
    );
    expect(clearedPres.workState).toBe('no_selection');
    expect(clearedPres.liveAnnouncement).toContain('Cleared hypothetical override');

    // Actual state completely unmutated
    expect(state).toEqual(snapshot);
  });

  it('Salon Booking: distinguishes live reservation vs manual approval, prunes invalidated reservation_state cleanly with canonical labels, and preserves unrelated target_deadline', () => {
    const state = buildReviewedSalon();
    const snapshot = deepClone(state);
    const beforeBriefJson = JSON.stringify(state.draftBrief);
    const beforeQuestionsJson = JSON.stringify(state.questions);
    const beforeRequirementsJson = JSON.stringify(state.requirements);

    // 1. Live reservation + child reservation_state + unrelated target_deadline
    const stepLive = applyScopeLensChange(state, {}, 'booking_workflow', ['live_reservation']);
    const livePres = buildScopeLensPresentation(state, stepLive.reconciliation);
    expect(livePres.workState).toBe('modeled_work');
    expect(livePres.deliverables.length).toBeGreaterThan(0);
    expect(
      stepLive.reconciliation.diff.addedQuestions.some((q) => q.decisionId === 'reservation_state')
    ).toBe(true);

    const stepChild = applyScopeLensChange(
      state,
      stepLive.nextSelections,
      'reservation_state',
      ['managed_db']
    );
    const stepUnrelated = applyScopeLensChange(
      state,
      stepChild.nextSelections,
      'target_deadline',
      ['fixed_date']
    );
    expect(stepUnrelated.nextSelections).toEqual({
      booking_workflow: ['live_reservation'],
      reservation_state: ['managed_db'],
      target_deadline: ['fixed_date'],
    });

    // 2. Switch booking_workflow -> manual_approval
    const stepSwitched = applyScopeLensChange(
      state,
      stepUnrelated.nextSelections,
      'booking_workflow',
      ['manual_approval']
    );
    expect(stepSwitched.nextSelections).toEqual({
      booking_workflow: ['manual_approval'],
      target_deadline: ['fixed_date'],
    });
    expect(stepSwitched.invalidatedSelections).toHaveLength(1);
    expect(stepSwitched.invalidatedSelections[0].decisionId).toBe('reservation_state');

    const switchedPres = buildScopeLensPresentation(
      state,
      stepSwitched.reconciliation,
      stepSwitched.invalidatedSelections,
      { kind: 'switched', decisionId: 'booking_workflow' }
    );
    expect(switchedPres.workState).toBe('modeled_work');
    expect(switchedPres.deliverables).toContain('Appointment request submission form');
    expect(switchedPres.invalidationsDisplay[0].decisionTitle).toBe('Reservation state');
    expect(switchedPres.invalidationsDisplay[0].attemptedOptionLabels[0]).toBe(
      'Built-in reservation database'
    );
    expect(switchedPres.activeOverrides.some((o) => o.decisionId === 'target_deadline')).toBe(true);

    // 3. Render ScopeLens with pruned child + preserved target_deadline
    const switchedHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: state,
        selections: stepUnrelated.nextSelections.booking_workflow
          ? {
              booking_workflow: ['manual_approval'],
              reservation_state: ['managed_db'],
              target_deadline: ['fixed_date'],
            }
          : {},
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(switchedHtml).toContain('Invalidated or incompatible selections cleared:');
    expect(switchedHtml).toContain('Reservation state');
    expect(switchedHtml).toContain('reservation_state');
    expect(switchedHtml).toContain('Built-in reservation database');
    expect(switchedHtml).toContain('Appointment request submission form');
    expect(switchedHtml).toContain('Fixed calendar date');
    expect(switchedHtml).toContain('Modeled deliverables');

    // Only one polite aria-live="polite" region in ScopeLens
    const politeMatches = switchedHtml.match(/aria-live="polite"/g) ?? [];
    expect(politeMatches).toHaveLength(1);

    // Actual-state isolation
    expect(state).toEqual(snapshot);
    expect(JSON.stringify(state.draftBrief)).toBe(beforeBriefJson);
    expect(JSON.stringify(state.questions)).toBe(beforeQuestionsJson);
    expect(JSON.stringify(state.requirements)).toBe(beforeRequirementsJson);
  });

  it('honestly reports unavailable suppressed question counts without leaking opaque question IDs when suppressed IDs are not in visible active questions', () => {
    const state = buildBaselineVague();
    const step = applyScopeLensChange(state, {}, 'primary_scope_boundaries', ['single_landing']);

    const syntheticReconciliation = deepClone(step.reconciliation);
    syntheticReconciliation.diff.suppressedQuestionIds = ['q_opaque_hidden_child'];

    const pres = buildScopeLensPresentation(state, syntheticReconciliation, []);
    expect(pres.reportedSuppressedCount).toBe(1);
    expect(pres.identifiableSuppressedQuestions).toEqual([]);
    expect(pres.unavailableSuppressedCount).toBe(1);

    // Must not surface raw ID as label in liveAnnouncement or identifiable list
    expect(pres.liveAnnouncement).not.toContain('q_opaque_hidden_child');
  });

  it('announces incompatibility conflict accurately when valid overrides coexist with an incompatible option', () => {
    const state = buildReviewedSalon();
    const rawIncompat = reconcileScopeLens(state, {
      booking_workflow: ['live_reservation'],
      customer_authentication: ['required_account'],
    });
    const pres = buildScopeLensPresentation(state, rawIncompat);
    expect(pres.workState).toBe('incompatibility_error');
    expect(pres.liveAnnouncement).toContain('incompatible option conflict');
    expect(pres.liveAnnouncement).not.toContain('no additional work modeled');
  });
});

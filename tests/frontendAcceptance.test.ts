import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  createManualMapping,
  evaluateProjectState,
  recordClientReply,
  resolveConflict,
  TO_BE_CONFIRMED,
} from '../src/engine';
import {
  Brief,
  ENGINE_RELEASE_VERIFIED,
  Manual,
  Questions,
  Review,
  ScopeLens,
} from '../src/components/Workspace';

describe('frontend integrated acceptance checks (local deterministic engine)', () => {
  it('preserves the release gate ENGINE_RELEASE_VERIFIED = false until coordinated approval', () => {
    expect(ENGINE_RELEASE_VERIFIED).toBe(false);
  });

  it('renders Review, ScopeLens, Questions, Brief, and Manual screens cleanly for Scenario A, B, and C', () => {
    const stateA = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.baseline_vague.requestText,
      mapping: MOCK_MAPPINGS.baseline_vague,
      mappingMode: 'ai',
    });
    expect(stateA.draftBrief.deliverablesChecklist).toEqual([]);
    expect(stateA.draftBrief.timelineAndDeadline).toBe(TO_BE_CONFIRMED);

    const reviewA = renderToStaticMarkup(
      createElement(Review, { p: stateA, onOverride: () => {}, onNext: () => {} })
    );
    expect(reviewA).toContain('Uncertain interpretation');
    expect(reviewA).toContain('Pending review');

    const stateB = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    const scopeB = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: stateB,
        selections: {
          booking_workflow: ['live_reservation'],
          booking_conflict_handling: ['lock_on_confirm'],
        },
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(scopeB).toContain('double-bookings');
    expect(scopeB).toContain('2 decisions selected');
    expect(scopeB).toContain('Other custom workflow');
    expect(scopeB).toContain('Undecided');

    const questionsB = renderToStaticMarkup(
      createElement(Questions, {
        p: stateB,
        onReply: () => true,
        onResolve: () => {},
        onNext: () => {},
      })
    );
    expect(questionsB).toContain('q_booking_workflow');
    expect(questionsB).toContain('Other');
    expect(questionsB).toContain('Undecided');

    const stateC = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });
    const briefC = renderToStaticMarkup(
      createElement(Brief, { p: stateC, onEdit: () => true, mode: 'fixture' })
    );
    expect(briefC).toContain('Client supplies logo');
    expect(briefC).toContain('To be confirmed');
    expect(briefC).toContain('Diagnostic preview');
  });

  it('supports arbitrary Manual Mode requests offline with positive capabilities and negative exclusions', () => {
    const customRequest =
      'Need a 4-page bakery website with custom cake order requests by May 20. No online payments.';
    const manualMapping = createManualMapping(customRequest, [
      { id: 'display_catalog', actor: 'customer', excluded: false, quote: '4-page bakery website' },
      { id: 'orders', actor: 'customer', excluded: false, quote: 'custom cake order requests' },
      { id: 'payments', actor: 'customer', excluded: true, quote: 'No online payments' },
    ]);

    const state = evaluateProjectState({
      originalRequest: customRequest,
      mapping: manualMapping,
      mappingMode: 'manual',
    });

    expect(state.mappingMode).toBe('manual');
    expect(state.draftBrief.constraintsAndExclusions).toContain('No online payments');
    expect(state.questions.some((q) => q.decisionId === 'order_workflow')).toBe(true);

    const manualHtml = renderToStaticMarkup(
      createElement(Manual, {
        request: customRequest,
        setRequest: () => {},
        onStart: () => {},
        disabled: false,
      })
    );
    expect(manualHtml).toContain('Zero external AI calls or consent required.');
  });

  it('preserves open questions when recording an unresolved note (Other/Undecided workflow) and handles conflict resolution', () => {
    const state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

    // Recording a general unresolved reply (as Questions UI does for Other/Undecided) keeps booking_workflow open
    const afterUndecidedNote = recordClientReply(state, {
      id: 'reply_undecided_1',
      text: 'Client is still deciding between manual approval and live booking.',
      sourceNote: 'Client call (Booking workflow: Undecided — unresolved)',
      timestamp: '2026-12-05T12:00:00Z',
    });
    expect(afterUndecidedNote.questions.some((q) => q.decisionId === 'booking_workflow')).toBe(true);

    // Contradiction surfaces and resolves explicitly
    const conflicted = recordClientReply(afterUndecidedNote, {
      id: 'reply_conflict_2',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create accounts.',
      sourceNote: 'Client email',
      timestamp: '2026-12-05T12:05:00Z',
    });
    expect(conflicted.conflicts).toHaveLength(1);
    expect(conflicted.conflicts[0].resolved).toBe(false);

    const resolved = resolveConflict(conflicted, conflicted.conflicts[0].id, 'keep_original');
    expect(resolved.conflicts[0].resolved).toBe(true);
    expect(resolved.draftBrief.constraintsAndExclusions).toContain('No customer accounts');
  });
});

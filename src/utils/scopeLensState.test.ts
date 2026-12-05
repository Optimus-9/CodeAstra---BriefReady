import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../data/sampleRequests';
import { deepClone, evaluateProjectState, simulateScopeLens } from '../engine';
import { reconcileScopeLensState } from './scopeLensState';

describe('ScopeLens dependent control reconciliation', () => {
  const buildSalonState = () =>
    evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

  it('keeps selected dependent controls visible and editable after their hypothetical question disappears from diff.addedQuestions', () => {
    const actualState = buildSalonState();
    const snapshot = deepClone(actualState);

    const step1 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(step1.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');

    const step2 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
    });
    const diff = simulateScopeLens(actualState, step2.selections);

    // Engine removes booking_conflict_handling from addedQuestions once selected
    expect(diff.addedQuestions.some((q) => q.decisionId === 'booking_conflict_handling')).toBe(false);
    // Yet canonical reconciliation keeps booking_conflict_handling applicable and visible in UI choices
    expect(step2.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');
    expect(step2.selections.booking_conflict_handling).toEqual(['lock_on_confirm']);

    // Clearing the child selection removes only that child
    const step3 = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(step3.selections).toEqual({ booking_workflow: ['live_reservation'] });
    expect(step3.applicableDecisions.map((d) => d.id)).toContain('booking_conflict_handling');

    expect(actualState).toEqual(snapshot);
  });

  it('clears only invalid descendants when switching parent while preserving independent compatible selections', () => {
    const actualState = buildSalonState();

    const withLiveAndDeposit = reconcileScopeLensState(actualState, {
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['optional_deposit'],
    });
    expect(withLiveAndDeposit.selections).toEqual({
      booking_workflow: ['live_reservation'],
      booking_conflict_handling: ['lock_on_confirm'],
      booking_deposit: ['optional_deposit'],
    });
    expect(withLiveAndDeposit.applicableDecisions.map((d) => d.id)).toContain('payment_requirement');

    // Switch parent to manual_approval -> booking_conflict_handling becomes inactive & is cleared,
    // while independent booking_deposit (and payment_requirement) remain intact.
    const switched = reconcileScopeLensState(actualState, {
      ...withLiveAndDeposit.selections,
      booking_workflow: ['manual_approval'],
    });
    expect(switched.selections).toEqual({
      booking_workflow: ['manual_approval'],
      booking_deposit: ['optional_deposit'],
    });
    expect(switched.applicableDecisions.map((d) => d.id)).toContain('staff_approval');
    expect(switched.applicableDecisions.map((d) => d.id)).toContain('request_form_fields');
    expect(switched.applicableDecisions.map((d) => d.id)).not.toContain('booking_conflict_handling');
  });

  it('activates child staff_authentication under staff_queue_portal without allowing excluded customer_authentication', () => {
    const actualState = buildSalonState();

    const sim = reconcileScopeLensState(actualState, {
      booking_workflow: ['manual_approval'],
      staff_approval: ['staff_queue_portal'],
      customer_authentication: ['required_account'],
    });

    // Excluded customer_authentication is pruned and cannot influence simulation
    expect(sim.selections.customer_authentication).toBeUndefined();
    expect(sim.applicableDecisions.map((d) => d.id)).not.toContain('customer_authentication');
    expect(sim.applicableDecisions.map((d) => d.id)).toContain('staff_authentication');

    const diff = simulateScopeLens(actualState, sim.selections);
    expect(diff.incompatibilityErrors).toEqual([]);
    expect(diff.addedQuestions.map((q) => q.decisionId)).toContain('staff_authentication');
  });
});

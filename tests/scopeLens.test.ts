import { describe, expect, it } from 'vitest';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  deepClone,
  evaluateProjectState,
  simulateScopeLens,
} from '../src/engine';

describe('scopeLens', () => {
  const buildSalonState = () =>
    evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });

  it('never mutates actualState across any simulated branch', () => {
    const actualState = buildSalonState();
    const snapshotBefore = deepClone(actualState);

    const diffs = [
      simulateScopeLens(actualState, { booking_workflow: ['manual_approval'] }),
      simulateScopeLens(actualState, { booking_workflow: ['live_reservation'] }),
      simulateScopeLens(actualState, { booking_workflow: ['hybrid'] }),
      simulateScopeLens(actualState, { booking_workflow: ['other'] }),
      simulateScopeLens(actualState, { booking_workflow: ['undecided'] }),
      simulateScopeLens(actualState, {
        booking_workflow: ['manual_approval', 'live_reservation'],
      }),
    ];

    for (const diff of diffs) {
      expect(diff.isHypothetical).toBe(true);
      expect(diff.bannerText.toLowerCase()).toContain('hypothetical');
    }

    expect(actualState).toEqual(snapshotBefore);
  });

  it('simulates manual_approval, live_reservation, hybrid, and other/undecided accurately', () => {
    const actualState = buildSalonState();

    const manualDiff = simulateScopeLens(actualState, {
      booking_workflow: ['manual_approval'],
    });
    expect(manualDiff.incompatibilityErrors).toEqual([]);
    expect(
      manualDiff.addedQuestions.map((q) => q.decisionId)
    ).toEqual(expect.arrayContaining(['staff_approval', 'request_form_fields']));
    expect(
      manualDiff.addedQuestions.some(
        (q) =>
          q.decisionId === 'slot_availability' ||
          q.decisionId === 'reservation_state'
      )
    ).toBe(false);
    expect(manualDiff.suppressedQuestionIds).toContain('q_booking_workflow');
    expect(manualDiff.addedPotentialWork.length).toBeGreaterThan(0);

    const liveDiff = simulateScopeLens(actualState, {
      booking_workflow: ['live_reservation'],
    });
    expect(liveDiff.incompatibilityErrors).toEqual([]);
    expect(liveDiff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'reservation_state',
        'booking_conflict_handling',
      ])
    );
    expect(
      liveDiff.addedQuestions.some((q) => q.decisionId === 'staff_approval')
    ).toBe(false);

    const hybridDiff = simulateScopeLens(actualState, {
      booking_workflow: ['hybrid'],
    });
    expect(hybridDiff.incompatibilityErrors).toEqual([]);
    expect(hybridDiff.addedQuestions.map((q) => q.decisionId)).toEqual(
      expect.arrayContaining([
        'slot_availability',
        'staff_approval',
        'service_specific_approval',
      ])
    );

    const otherDiff = simulateScopeLens(actualState, {
      booking_workflow: ['other'],
    });
    expect(otherDiff.incompatibilityErrors).toEqual([]);
    expect(otherDiff.addedPotentialWork).toEqual([]);
    expect(otherDiff.addedQuestions).toEqual([]);
    expect(otherDiff.suppressedQuestionIds).toEqual([]);

    const undecidedDiff = simulateScopeLens(actualState, {
      booking_workflow: ['undecided'],
    });
    expect(undecidedDiff.incompatibilityErrors).toEqual([]);
    expect(undecidedDiff.addedPotentialWork).toEqual([]);
    expect(undecidedDiff.addedQuestions).toEqual([]);
    expect(undecidedDiff.suppressedQuestionIds).toEqual([]);
  });

  it('rejects incompatible option pairs and supports compatible multi-select options', () => {
    const salonState = buildSalonState();

    const incompatible = simulateScopeLens(salonState, {
      booking_workflow: ['manual_approval', 'live_reservation'],
    });
    expect(incompatible.incompatibilityErrors.length).toBeGreaterThan(0);
    expect(incompatible.addedPotentialWork).toEqual([]);

    const excludedActorConflict = simulateScopeLens(salonState, {
      customer_authentication: ['required_account'],
    });
    expect(excludedActorConflict.incompatibilityErrors.length).toBeGreaterThan(0);

    const contactState = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.constraints_dependencies.requestText,
      mapping: MOCK_MAPPINGS.constraints_dependencies,
      mappingMode: 'ai',
    });
    const compatibleMulti = simulateScopeLens(contactState, {
      capture_destination: ['email_forward', 'sheet_or_db_log'],
    });
    expect(compatibleMulti.incompatibilityErrors).toEqual([]);
    expect(compatibleMulti.suppressedQuestionIds).toContain(
      'q_capture_destination'
    );

    // Simulating staff portal approval activates staff_authentication even when customer accounts are excluded
    const staffAuthSim = simulateScopeLens(salonState, {
      booking_workflow: ['manual_approval'],
      staff_approval: ['staff_queue_portal'],
    });
    expect(staffAuthSim.incompatibilityErrors).toEqual([]);
    expect(staffAuthSim.addedQuestions.map((q) => q.decisionId)).toContain(
      'staff_authentication'
    );
  });
});

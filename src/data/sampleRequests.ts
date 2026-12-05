import type { SampleRequestPreset } from '../types/brief';

/**
 * The 3 canonical Round 2 preset client requests for demos, UI integration,
 * and deterministic verification.
 */
export const SAMPLE_REQUESTS: readonly SampleRequestPreset[] = [
  {
    id: 'baseline_vague',
    title: 'Baseline Vague Website',
    summary:
      'Minimal, ambiguous prompt demonstrating zero silent invention and explicit "To be confirmed" fields.',
    requestText: 'Build a modern website quickly.',
  },
  {
    id: 'salon_scopelens',
    title: 'Salon Booking + Actor Exclusion (ScopeLens)',
    summary:
      'Signature ScopeLens demo showing booking workflow branching and customer-only account exclusion.',
    requestText:
      'Build a salon website where customers can request appointments. No customer accounts.',
  },
  {
    id: 'constraints_dependencies',
    title: '3-Page Site + Contact Form + Client Asset',
    summary:
      'Demonstrates builder deliverables vs. client-owned assets ("logo") vs. ambiguous deadline ("by Friday").',
    requestText:
      "Need a modern 3-page website with a contact form by Friday. We'll send the logo.",
  },
] as const;

/** Convenience lookup map keyed by preset ID. */
export const SAMPLE_REQUEST_BY_ID: Record<
  SampleRequestPreset['id'],
  SampleRequestPreset
> = {
  baseline_vague: SAMPLE_REQUESTS[0],
  salon_scopelens: SAMPLE_REQUESTS[1],
  constraints_dependencies: SAMPLE_REQUESTS[2],
};

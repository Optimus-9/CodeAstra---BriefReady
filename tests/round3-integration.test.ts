import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { handleMapRequest } from '../api/map-request';
import { ENGINE_RELEASE_VERIFIED, ScopeLens } from '../src/components/Workspace';
import { MOCK_MAPPINGS } from '../src/data/mockMappings';
import { SAMPLE_REQUEST_BY_ID } from '../src/data/sampleRequests';
import {
  createManualMapping,
  deepClone,
  evaluateProjectState,
  formatBriefForCopy,
  reconcileScopeLens,
  recordClientReply,
  reviewCapability,
  reviewRequirementItem,
} from '../src/engine';
import { LlmAdapterError } from '../api/_lib/llmAdapter';
import type { SemanticMappingCandidate } from '../src/types/brief';
import {
  diffProjectStatesAfterReply,
  getWorkflowReadinessSummary,
  isPendingRequirementReview,
} from '../src/utils/guidedWorkflow';
import {
  applyScopeLensChange,
  buildScopeLensPresentation,
} from '../src/utils/scopeLensState';

async function mapThroughProxy(
  requestText: string,
  candidate: SemanticMappingCandidate
) {
  const res = await handleMapRequest(
    new Request('https://example.test/api/map-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestText, consentGiven: true }),
    }),
    {
      callLlm: vi.fn().mockResolvedValueOnce({
        output: candidate,
        model: 'gemini-3.5-flash-lite',
        latencyMs: 120,
      }),
    }
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ok: true; mapping: SemanticMappingCandidate };
  const state = evaluateProjectState({
    originalRequest: requestText,
    mapping: body.mapping,
    mappingMode: 'ai',
  });
  return { mapping: body.mapping, state };
}

function approveAllPending(initialState: ReturnType<typeof evaluateProjectState>) {
  let state = initialState;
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
  return state;
}

describe('Round 3 Integrated Verification (I1–I6)', () => {
  it('I2/I3: generic online payments, customization, coexisting delivery+pickup, and digital isolation reconcile cleanly from proxy to engine', async () => {
    const reqText =
      'Build a bakery storefront for custom cakes. Customers pay online and can pick up in store or choose shipping delivery. Client supplies logo; no customer accounts.';

    const { mapping, state } = await mapThroughProxy(reqText, {
      goal: 'Bakery storefront with custom cakes and flexible delivery or pickup',
      capabilities: [
        {
          id: 'orders',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'custom cakes',
          confidence: 'high',
        },
        {
          id: 'payments',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'pay online',
          confidence: 'high',
        },
        {
          id: 'content',
          actor: 'client',
          applicability: 'candidate_active',
          quote: 'Client supplies logo',
          confidence: 'high',
        },
        {
          id: 'access',
          actor: 'customer',
          applicability: 'excluded',
          accessPolicy: 'prohibited',
          constraint: 'no customer accounts',
          quote: 'no customer accounts',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'payment_requirement',
          value: 'Online payment support',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'pay online',
          reason: 'Broad online payment capability.',
          capabilityId: 'payments',
          decisionId: 'payment_requirement',
          selectedOptions: ['online_checkout'],
        },
        {
          field: 'order_customization',
          value: 'Custom cake orders',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'custom cakes',
          reason: 'Custom cakes requested.',
          capabilityId: 'orders',
          decisionId: 'order_customization',
          selectedOptions: ['customization_required'],
        },
        {
          field: 'order_customization_details',
          value: 'Dynamic pricing & lead-time rules',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'custom cakes',
          reason: 'Overclaimed customization pricing rules.',
          capabilityId: 'orders',
          decisionId: 'order_customization_details',
          selectedOptions: ['pricing_lead_time_rules'],
        },
        {
          field: 'order_fulfillment',
          value: 'Shipping and in-store pickup',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'pick up in store or choose shipping delivery',
          reason: 'Both pickup and delivery explicitly requested.',
          capabilityId: 'orders',
          decisionId: 'order_fulfillment',
          selectedOptions: ['delivery', 'pickup_collection'],
        },
        {
          field: 'order_delivery_details',
          value: 'Carrier shipping zones',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'shipping delivery',
          reason: 'Guessed carrier zones.',
          capabilityId: 'orders',
          decisionId: 'order_delivery_details',
          selectedOptions: ['carrier_shipping_zones'],
        },
        {
          field: 'order_pickup_details',
          value: 'Scheduled pickup windows',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'pick up in store',
          reason: 'Guessed pickup windows.',
          capabilityId: 'orders',
          decisionId: 'order_pickup_details',
          selectedOptions: ['scheduled_pickup_slots'],
        },
        {
          field: 'client_logo_asset',
          value: 'Client supplies logo',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'client',
          actor: 'client',
          quote: 'Client supplies logo',
          reason: 'Client asset dependency.',
          capabilityId: 'content',
        },
        {
          field: 'customer_accounts_exclusion',
          value: 'no customer accounts',
          status: 'Confirmed',
          polarity: 'negative_constraint',
          owner: 'shared',
          actor: 'customer',
          quote: 'no customer accounts',
          reason: 'Explicit exclusion.',
          capabilityId: 'access',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    });

    // Supported parent bindings retained
    expect(mapping.explicitItems[0]?.selectedOptions).toEqual(['online_checkout']);
    expect(mapping.explicitItems[1]?.selectedOptions).toEqual(['customization_required']);
    expect(mapping.explicitItems[3]?.selectedOptions).toEqual(['delivery', 'pickup_collection']);

    // Unstated detail sub-decisions stripped and downgraded to Unclear
    for (const idx of [2, 4, 5]) {
      expect(mapping.explicitItems[idx]?.decisionId).toBeUndefined();
      expect(mapping.explicitItems[idx]?.status).toBe('Unclear');
    }

    let reviewed = approveAllPending(state);
    // All 5 conditional child decisions become active in the graph while remaining unresolved
    const activeDecisionIds = reconcileScopeLens(reviewed, {}).applicableDecisions.map(
      (entry) => entry.decision.id
    );
    expect(activeDecisionIds).toContain('payment_methods');
    expect(activeDecisionIds).toContain('payment_gateway');
    expect(activeDecisionIds).toContain('order_customization_details');
    expect(activeDecisionIds).toContain('order_delivery_details');
    expect(activeDecisionIds).toContain('order_pickup_details');
    expect(activeDecisionIds).not.toContain('customer_authentication');

    // Once higher-ranked order_workflow and baseline blockers are answered, payment_methods & payment_gateway surface directly in top-8 questions
    reviewed = recordClientReply(reviewed, {
      id: 'r_deadline',
      decisionId: 'target_deadline',
      selectedOptions: ['flexible_window'],
      text: 'Flexible target window.',
      sourceNote: 'Call',
      timestamp: '2026-12-12T12:00:00Z',
    });
    reviewed = recordClientReply(reviewed, {
      id: 'r_scope',
      decisionId: 'primary_scope_boundaries',
      selectedOptions: ['multi_page_site'],
      text: 'Multi-page storefront.',
      sourceNote: 'Call',
      timestamp: '2026-12-12T12:01:00Z',
    });
    reviewed = recordClientReply(reviewed, {
      id: 'r_order_wf',
      decisionId: 'order_workflow',
      selectedOptions: ['multi_item_cart'],
      text: 'Multi-item cart.',
      sourceNote: 'Call',
      timestamp: '2026-12-12T12:02:00Z',
    });
    const openQuestionDecisionIds = reviewed.questions.map((q) => q.decisionId);
    expect(openQuestionDecisionIds).toContain('payment_methods');
    expect(openQuestionDecisionIds).toContain('payment_gateway');
    expect(openQuestionDecisionIds).toContain('order_customization_details');
    expect(openQuestionDecisionIds).toContain('order_delivery_details');
    expect(openQuestionDecisionIds).toContain('order_pickup_details');
    expect(openQuestionDecisionIds).not.toContain('customer_authentication');

    expect(reviewed.draftBrief.clientDependencies).toBe('Client supplies logo');
    expect(reviewed.draftBrief.constraintsAndExclusions).toBe('no customer accounts');
    expect(
      reviewed.draftBrief.deliverablesChecklist.map((d) => d.label)
    ).toContain('Online payment support');
    expect(
      reviewed.draftBrief.deliverablesChecklist.map((d) => d.label)
    ).not.toContain('Dynamic pricing & lead-time rules');

    // Explicit implementation details + partial payment_methods pruning
    const explicitDetailsReq =
      'Pay via credit card with Stripe. Flat-rate local delivery and scheduled pickup slots; fixed preset option selectors only.';
    const { mapping: detailMap } = await mapThroughProxy(explicitDetailsReq, {
      goal: 'Explicit payment & order sub-details',
      capabilities: [],
      explicitItems: [
        {
          field: 'payment_methods',
          value: 'Credit cards and digital wallets',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'credit card',
          reason: 'Overclaimed wallets alongside cards.',
          capabilityId: 'payments',
          decisionId: 'payment_methods',
          selectedOptions: ['cards', 'digital_wallets'],
        },
        {
          field: 'payment_gateway',
          value: 'Stripe',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'client',
          actor: 'client',
          quote: 'Stripe',
          reason: 'Explicit.',
          capabilityId: 'payments',
          decisionId: 'payment_gateway',
          selectedOptions: ['stripe'],
        },
        {
          field: 'order_delivery_details',
          value: 'Flat-rate local delivery',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'Flat-rate local delivery',
          reason: 'Explicit.',
          capabilityId: 'orders',
          decisionId: 'order_delivery_details',
          selectedOptions: ['flat_local_delivery'],
        },
        {
          field: 'order_pickup_details',
          value: 'Scheduled pickup slots',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'scheduled pickup slots',
          reason: 'Explicit.',
          capabilityId: 'orders',
          decisionId: 'order_pickup_details',
          selectedOptions: ['scheduled_pickup_slots'],
        },
        {
          field: 'order_customization_details',
          value: 'Fixed preset option selectors',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'fixed preset option selectors',
          reason: 'Explicit.',
          capabilityId: 'orders',
          decisionId: 'order_customization_details',
          selectedOptions: ['fixed_preset_options'],
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    });
    expect(detailMap.explicitItems[0]?.status).toBe('Unclear');
    expect(detailMap.explicitItems[0]?.decisionId).toBeUndefined();
    expect(detailMap.explicitItems[1]?.selectedOptions).toEqual(['stripe']);
    expect(detailMap.explicitItems[2]?.selectedOptions).toEqual(['flat_local_delivery']);
    expect(detailMap.explicitItems[3]?.selectedOptions).toEqual(['scheduled_pickup_slots']);
    expect(detailMap.explicitItems[4]?.selectedOptions).toEqual(['fixed_preset_options']);

    // Digital fulfillment keeps delivery & pickup details inactive
    const digitalState = evaluateProjectState({
      originalRequest: 'Sell downloadable templates digitally.',
      mapping: {
        goal: 'Digital download store',
        capabilities: [
          {
            id: 'orders',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'downloadable templates digitally',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'order_fulfillment',
            value: 'Digital downloads',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'shared',
            actor: 'customer',
            quote: 'downloadable templates digitally',
            reason: 'Digital only.',
            capabilityId: 'orders',
            decisionId: 'order_fulfillment',
            selectedOptions: ['digital'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    const reviewedDigital = approveAllPending(digitalState);
    expect(
      reviewedDigital.questions.some(
        (q) =>
          q.decisionId === 'order_delivery_details' ||
          q.decisionId === 'order_pickup_details'
      )
    ).toBe(false);
  });

  it('I4: ScopeLens integrates lower-ranked suppression beyond top 8, accurate UX label counts, zero false rank-shift suppression, and customization/fulfillment pruning', () => {
    // 10+ active questions scenario so lower-ranked decisions sit outside visible top-8
    const requestText =
      'Build a salon website where customers book appointments and buy products.';
    let richState = evaluateProjectState({
      originalRequest: requestText,
      mapping: {
        goal: 'Salon bookings and product orders',
        capabilities: [
          {
            id: 'booking',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'book appointments',
            confidence: 'high',
          },
          {
            id: 'orders',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'buy products',
            confidence: 'high',
          },
        ],
        explicitItems: [],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    richState = approveAllPending(richState);
    const snapshot = deepClone(richState);
    expect(richState.questions).toHaveLength(8);

    const visibleIds = new Set(richState.questions.map((q) => q.id));
    expect(visibleIds.has('q_booking_deposit')).toBe(false);

    // Resolving ONLY lower-ranked q_booking_deposit suppresses it cleanly without fabricating cached labels
    const hiddenOnlyStep = applyScopeLensChange(richState, {}, 'booking_deposit', [
      'no_deposit',
    ]);
    expect(hiddenOnlyStep.reconciliation.diff.suppressedQuestionIds).toContain(
      'q_booking_deposit'
    );
    const hiddenPres = buildScopeLensPresentation(
      richState,
      hiddenOnlyStep.reconciliation
    );
    expect(hiddenPres.reportedSuppressedCount).toBe(1);
    expect(hiddenPres.identifiableSuppressedQuestions).toEqual([]);
    expect(hiddenPres.unavailableSuppressedCount).toBe(1);

    // Resolving one visible Blocker + one hidden Clarification shows accurate total vs visible subset in ScopeLens SSR
    const mixedSuppressedStep = applyScopeLensChange(
      richState,
      hiddenOnlyStep.nextSelections,
      'booking_workflow',
      ['manual_approval']
    );
    const mixedSuppressedHtml = renderToStaticMarkup(
      createElement(ScopeLens, {
        p: richState,
        selections: mixedSuppressedStep.nextSelections,
        setSelections: () => {},
        onNext: () => {},
      })
    );
    expect(mixedSuppressedHtml).toContain('Total suppressed questions:');
    expect(mixedSuppressedHtml).toContain('Shown from visible active list (1 of 2):');
    expect(mixedSuppressedHtml).toContain(
      '1 additional suppressed question ranked outside the visible active top-8 list'
    );
    expect(mixedSuppressedHtml).not.toContain('q_booking_deposit');

    // No false suppression solely from adding new Blockers that push #8 below top 8
    const liveStep = applyScopeLensChange(richState, {}, 'booking_workflow', [
      'live_reservation',
    ]);
    expect(liveStep.reconciliation.diff.suppressedQuestionIds).toEqual([
      'q_booking_workflow',
    ]);

    // Customization & delivery/pickup ScopeLens parent-child pruning without mutating actual state
    const custStep1 = applyScopeLensChange(
      richState,
      {},
      'order_customization',
      ['customization_required']
    );
    const custStep2 = applyScopeLensChange(
      richState,
      custStep1.nextSelections,
      'order_customization_details',
      ['pricing_lead_time_rules']
    );
    const custStep3 = applyScopeLensChange(
      richState,
      custStep2.nextSelections,
      'order_customization',
      ['standard_only']
    );
    expect(custStep3.invalidatedSelections.map((i) => i.decisionId)).toEqual([
      'order_customization_details',
    ]);

    const fulStep1 = applyScopeLensChange(richState, {}, 'order_fulfillment', [
      'delivery',
      'pickup_collection',
    ]);
    const fulStep2 = applyScopeLensChange(
      richState,
      fulStep1.nextSelections,
      'order_delivery_details',
      ['flat_local_delivery']
    );
    const fulStep3 = applyScopeLensChange(
      richState,
      fulStep2.nextSelections,
      'order_pickup_details',
      ['single_store_hours']
    );
    const fulSwitched = applyScopeLensChange(
      richState,
      fulStep3.nextSelections,
      'order_fulfillment',
      ['pickup_collection']
    );
    expect(fulSwitched.invalidatedSelections.map((i) => i.decisionId)).toEqual([
      'order_delivery_details',
    ]);
    expect(fulSwitched.nextSelections).toEqual({
      order_fulfillment: ['pickup_collection'],
      order_pickup_details: ['single_store_hours'],
    });
    expect(richState).toEqual(snapshot);
  });

  it('I5/I6: preserves multiple conflicts separately, honors release gates & Manual Mode, and keeps concurrency cap at 2', async () => {
    expect(ENGINE_RELEASE_VERIFIED).toBe(true);

    // Multiple distinct conflicts remain preserved without overwriting each other
    let state = evaluateProjectState({
      originalRequest: SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText,
      mapping: MOCK_MAPPINGS.salon_scopelens,
      mappingMode: 'ai',
    });
    state = approveAllPending(state);

    const afterLive = recordClientReply(state, {
      id: 'r_booking_live',
      decisionId: 'booking_workflow',
      selectedOptions: ['live_reservation'],
      text: 'Customers pick live open slots.',
      sourceNote: 'Call 1',
      timestamp: '2026-12-12T12:00:00Z',
    });
    const conflict1 = recordClientReply(afterLive, {
      id: 'r_booking_manual_conflict',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Actually staff manually confirm bookings.',
      sourceNote: 'Call 2',
      timestamp: '2026-12-12T12:01:00Z',
    });
    const conflict2 = recordClientReply(conflict1, {
      id: 'r_auth_conflict',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create an account.',
      sourceNote: 'Email 3',
      timestamp: '2026-12-12T12:02:00Z',
    });

    expect(conflict2.conflicts).toHaveLength(2);
    expect(getWorkflowReadinessSummary(conflict2).unresolvedConflicts).toBe(2);
    const replyDiff = diffProjectStatesAfterReply(conflict1, conflict2, {
      id: 'r_auth_conflict',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create an account.',
      sourceNote: 'Email 3',
      timestamp: '2026-12-12T12:02:00Z',
    });
    expect(replyDiff.newConflicts).toHaveLength(1);
    expect(replyDiff.remainingConflictCount).toBe(2);
    expect(conflict2.originalRequest).toBe(
      SAMPLE_REQUEST_BY_ID.salon_scopelens.requestText
    );

    // Manual Mode evaluation works cleanly against the integrated 36-decision engine
    const manualMapping = createManualMapping(
      'Custom cake storefront with pickup only.',
      [{ id: 'orders', actor: 'customer', quote: 'Custom cake storefront' }],
      [
        {
          field: 'custom_order_capability',
          value: 'Custom cake orders',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'orders',
          quote: 'Custom cake storefront',
        },
      ]
    );
    const manualState = approveAllPending(
      evaluateProjectState({
        originalRequest: 'Custom cake storefront with pickup only.',
        mapping: manualMapping,
        mappingMode: 'manual',
      })
    );
    expect(formatBriefForCopy(manualState, 'markdown')).toContain('Custom cake orders');

    // Concurrency cap remains 2 on /api/map-request handler
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const slow = () =>
      vi.fn(async () => {
        await gate;
        return {
          output: MOCK_MAPPINGS.baseline_vague,
          model: 'gemini-3.5-flash-lite',
          latencyMs: 5,
        };
      });

    const p1 = handleMapRequest(
      new Request('https://example.test/api/map-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestText: 'Site A', consentGiven: true }),
      }),
      { callLlm: slow() }
    );
    const p2 = handleMapRequest(
      new Request('https://example.test/api/map-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestText: 'Site B', consentGiven: true }),
      }),
      { callLlm: slow() }
    );
    await new Promise((r) => setTimeout(r, 10));

    const excess = await handleMapRequest(
      new Request('https://example.test/api/map-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestText: 'Site C', consentGiven: true }),
      }),
      {
        callLlm: vi.fn().mockRejectedValue(
          new LlmAdapterError('PROVIDER_ERROR', 'Should not run', {
            failureStage: 'upstream_http_error',
          })
        ),
      }
    );
    expect(excess.status).toBe(429);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });
});

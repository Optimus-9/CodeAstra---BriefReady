import { describe, expect, it } from 'vitest';
import {
  buildDraftBrief,
  createManualMapping,
  deepClone,
  evaluateProjectState,
  formatBriefForCopy,
  getCapabilityApplicability,
  getDecisionNode,
  reconcileScopeLens,
  recordClientReply,
  REGISTRY,
  resolveActiveDecisionGraph,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  simulateScopeLens,
  TO_BE_CONFIRMED,
  updateManualBriefEdits,
  validateDecisionRegistrySyntax,
  validateRegistryIntegrity,
} from '../src/engine';
import type {
  CapabilityState,
  RequirementItem,
  SemanticMappingCandidate,
} from '../src/types/brief';

function assertAllSpansVerbatim(
  sourceText: string,
  items: RequirementItem[],
  capabilities: CapabilityState[]
): void {
  for (const cap of capabilities) {
    for (const span of cap.spans) {
      if (span.sourceId === 'original') {
        expect(sourceText.slice(span.start, span.end)).toBe(span.quote);
      }
    }
  }
  for (const req of items) {
    expect(['Confirmed', 'Unclear', 'Missing']).toContain(req.status);
    for (const span of req.spans) {
      if (span.sourceId === 'original') {
        expect(sourceText.slice(span.start, span.end)).toBe(span.quote);
      }
    }
  }
}

describe('Round 3 E1 — Partial fact vs. unresolved choice & invalid bindings', () => {
  it('keeps verified standalone explicit fact confirmed while leaving related decisions open', () => {
    const requestText =
      'Build a boutique bakery website where buyers can place custom cake orders.';
    const mapping: SemanticMappingCandidate = {
      goal: 'Boutique bakery website with custom cake orders',
      capabilities: [
        {
          id: 'display_catalog',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'bakery website',
          confidence: 'high',
        },
        {
          id: 'orders',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'place custom cake orders',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'bakery_site_scope',
          value: 'Boutique bakery website',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'bakery website',
          reason: 'Standalone storefront requirement.',
          capabilityId: 'display_catalog',
        },
        {
          field: 'custom_cake_orders',
          value: 'Custom cake order intake',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'place custom cake orders',
          reason: 'Standalone order capability fact without picking cart vs. form.',
          capabilityId: 'orders',
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    let state = evaluateProjectState({
      originalRequest: requestText,
      mapping,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_0_bakery_site_scope', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_1_custom_cake_orders', 'human_verified');

    assertAllSpansVerbatim(requestText, state.requirements, state.capabilities);

    expect(
      state.draftBrief.deliverablesChecklist.map((c) => c.label)
    ).toEqual(['Boutique bakery website', 'Custom cake order intake']);

    const cakeReq = state.requirements.find((r) => r.field === 'custom_cake_orders')!;
    expect(cakeReq.actor).toBe('customer');
    expect(cakeReq.owner).toBe('builder');
    expect(cakeReq.polarity).toBe('positive');
    expect(cakeReq.spans[0].quote).toBe('place custom cake orders');

    const openIds = state.questions.map((q) => q.decisionId);
    expect(openIds).toContain('order_workflow');
    expect(openIds).toContain('order_customization');
    expect(openIds).toContain('order_fulfillment');
  });

  it('rejects unknown option, actor mismatch, rejected, unverified quote, and undecided decision bindings without discarding valid standalone facts', () => {
    const requestText =
      'Build a store page with customer orders. Staff approve orders.';
    const mapping: SemanticMappingCandidate = {
      goal: 'Store with customer orders',
      capabilities: [
        {
          id: 'display_catalog',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'store page',
          confidence: 'high',
        },
        {
          id: 'orders',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'customer orders',
          confidence: 'high',
        },
        {
          id: 'access',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'customer',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'valid_storefront',
          value: 'Storefront display page',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'store page',
          reason: 'Valid standalone deliverable.',
          capabilityId: 'display_catalog',
        },
        {
          field: 'bad_unknown_option',
          value: 'Automatic AI order flow',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'customer orders',
          reason: 'Unknown option ID.',
          capabilityId: 'orders',
          decisionId: 'order_workflow',
          selectedOptions: ['ai_auto_cart'],
        },
        {
          field: 'actor_mismatch_auth',
          value: 'Staff login forces customer accounts',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'staff',
          quote: 'Staff approve orders',
          reason: 'Actor mismatch binding staff item to customer_authentication.',
          capabilityId: 'access',
          decisionId: 'customer_authentication',
          selectedOptions: ['required_account'],
        },
        {
          field: 'rejected_fulfillment_guess',
          value: 'Shipping delivery',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'customer orders',
          reason: 'Candidate to be rejected.',
          capabilityId: 'orders',
          decisionId: 'order_fulfillment',
          selectedOptions: ['delivery'],
        },
        {
          field: 'unverified_status_guess',
          value: 'Live multi-stage tracking',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'staff',
          quote: 'real-time GPS SMS notifications',
          reason: 'Unverified quote.',
          capabilityId: 'orders',
          decisionId: 'order_status_updates',
          selectedOptions: ['full_status_tracking'],
        },
        {
          field: 'undecided_customization_binding',
          value: 'Maybe customization',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: 'customer orders',
          reason: 'Open-ended binding cannot resolve decision.',
          capabilityId: 'orders',
          decisionId: 'order_customization',
          selectedOptions: ['undecided'],
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const syntaxMismatch = validateDecisionRegistrySyntax(
      'customer_authentication',
      ['required_account'],
      { itemActor: 'staff', itemCapabilityId: 'access' }
    );
    expect(syntaxMismatch.valid).toBe(false);
    expect(syntaxMismatch.errors[0]).toContain('Actor mismatch');

    const capMismatch = validateDecisionRegistrySyntax(
      'order_workflow',
      ['single_order_form'],
      { itemActor: 'customer', itemCapabilityId: 'booking' }
    );
    expect(capMismatch.valid).toBe(false);
    expect(capMismatch.errors[0]).toContain('Capability mismatch');

    let state = evaluateProjectState({
      originalRequest: requestText,
      mapping,
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');

    state = reviewRequirementItem(state, 'req_exp_0_valid_storefront', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_1_bad_unknown_option', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_2_actor_mismatch_auth', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_3_rejected_fulfillment_guess', 'rejected');
    state = reviewRequirementItem(state, 'req_exp_4_unverified_status_guess', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_5_undecided_customization_binding', 'human_verified');

    // Valid standalone fact remains confirmed while zero invalid/rejected/unverified bindings enter checklist
    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Storefront display page',
    ]);

    // None of those decisions were suppressed or wrongly resolved
    const activeIds = resolveActiveDecisionGraph(
      state.capabilities,
      new Map()
    ).map((d) => d.id);
    expect(activeIds).not.toContain('order_delivery_details');

    const questionIds = state.questions.map((q) => q.decisionId);
    expect(questionIds).toEqual(
      expect.arrayContaining([
        'order_workflow',
        'customer_authentication',
        'order_fulfillment',
        'order_customization',
      ])
    );
    expect(
      state.requirements.some(
        (r) => r.decisionId === 'order_status_updates' && r.status === 'Missing'
      )
    ).toBe(true);
    expect(questionIds).not.toContain('order_delivery_details');
    expect(
      state.requirements.find((r) => r.field === 'bad_unknown_option')?.decisionId
    ).toBeUndefined();
    expect(
      state.requirements.find((r) => r.field === 'actor_mismatch_auth')?.decisionId
    ).toBeUndefined();
  });
});

describe('Round 3 E2 — Independent customization branch on orders', () => {
  const furnitureRequest =
    'Build a custom furniture studio site where shoppers configure bespoke table orders.';

  function buildFurnitureState(withBinding: boolean) {
    const mapping: SemanticMappingCandidate = {
      goal: 'Custom furniture order storefront',
      capabilities: [
        {
          id: 'display_catalog',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'furniture studio site',
          confidence: 'high',
        },
        {
          id: 'orders',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: 'bespoke table orders',
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'custom_order_capability',
          value: 'Bespoke table order specifications',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          quote: 'configure bespoke table orders',
          reason: 'Explicit customizable furniture order request.',
          capabilityId: 'orders',
          ...(withBinding
            ? {
                decisionId: 'order_customization',
                selectedOptions: ['customization_required'],
              }
            : {}),
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    let state = evaluateProjectState({
      originalRequest: furnitureRequest,
      mapping,
      mappingMode: 'ai',
    });
    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_custom_order_capability',
      'human_verified'
    );
    return state;
  }

  it('activates order_customization_details only when customization_required is confirmed, leaving order_workflow open and avoiding invented pricing tasks', () => {
    const withoutBinding = buildFurnitureState(false);
    expect(withoutBinding.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Bespoke table order specifications',
    ]);
    expect(withoutBinding.questions.map((q) => q.decisionId)).toContain(
      'order_customization'
    );
    expect(withoutBinding.questions.map((q) => q.decisionId)).not.toContain(
      'order_customization_details'
    );

    const bound = buildFurnitureState(true);
    expect(bound.questions.map((q) => q.decisionId)).not.toContain(
      'order_customization'
    );
    expect(bound.questions.map((q) => q.decisionId)).toContain(
      'order_customization_details'
    );
    // Independent of order_workflow (cart vs order form stays open)
    expect(bound.questions.map((q) => q.decisionId)).toContain('order_workflow');
    // Does not invent pricing/production deliverables
    expect(bound.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Bespoke table order specifications',
    ]);

    // Standard-only reply must NOT activate order_customization_details
    const standardState = recordClientReply(withoutBinding, {
      id: 'reply_standard',
      decisionId: 'order_customization',
      selectedOptions: ['standard_only'],
      text: 'Standard catalog only after all.',
      timestamp: '2026-12-12T08:30:00Z',
      sourceNote: 'Client',
    });
    expect(
      standardState.requirements.some(
        (r) => r.decisionId === 'order_customization_details' && r.status === 'Missing'
      )
    ).toBe(false);
    expect(standardState.questions.map((q) => q.decisionId)).not.toContain(
      'order_customization_details'
    );
  });

  it('ScopeLens parent switch from customization_required to standard_only prunes order_customization_details, retains unrelated choices, and never mutates actual state', () => {
    const base = buildFurnitureState(false);
    const snapshot = deepClone(base);

    const expanded = reconcileScopeLens(base, {
      order_customization: ['customization_required'],
      order_customization_details: ['pricing_lead_time_rules'],
      order_status_updates: ['confirmation_only'],
    });
    expect(expanded.reconciledSelections).toEqual({
      order_customization: ['customization_required'],
      order_customization_details: ['pricing_lead_time_rules'],
      order_status_updates: ['confirmation_only'],
    });
    expect(expanded.invalidatedSelections).toEqual([]);

    const switched = reconcileScopeLens(base, {
      order_customization: ['standard_only'],
      order_customization_details: ['pricing_lead_time_rules'],
      order_status_updates: ['confirmation_only'],
    });
    expect(switched.reconciledSelections).toEqual({
      order_customization: ['standard_only'],
      order_status_updates: ['confirmation_only'],
    });
    expect(switched.invalidatedSelections).toHaveLength(1);
    expect(switched.invalidatedSelections[0].decisionId).toBe(
      'order_customization_details'
    );
    expect(
      switched.applicableDecisions.map((e) => e.decision.id)
    ).not.toContain('order_customization_details');
    expect(base).toEqual(snapshot);
  });
});

describe('Round 3 E3 — Conditional fulfillment detail questions (order_fulfillment)', () => {
  const source =
    'Build a local shop website where customers can place product orders.';

  function setupOrdersState() {
    const manual = createManualMapping(
      source,
      [{ id: 'orders', actor: 'customer', quote: 'place product orders' }],
      [
        {
          field: 'product_orders',
          value: 'Product order submission',
          polarity: 'positive',
          owner: 'builder',
          actor: 'customer',
          capabilityId: 'orders',
          quote: 'place product orders',
        },
      ]
    );
    let state = evaluateProjectState({
      originalRequest: source,
      mapping: manual,
      mappingMode: 'manual',
    });
    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_0_product_orders', 'human_verified');
    return state;
  }

  it('activates only delivery details for delivery, only pickup details for pickup_collection, both when coexisting, and neither for digital', () => {
    const base = setupOrdersState();
    const hasMissing = (s: ReturnType<typeof setupOrdersState>, decId: string) =>
      s.requirements.some((r) => r.decisionId === decId && r.status === 'Missing');

    // Broad order state keeps fulfillment & details unassumed (no tracking or delivery tasks invented)
    expect(hasMissing(base, 'order_fulfillment')).toBe(true);
    expect(hasMissing(base, 'order_delivery_details')).toBe(false);
    expect(hasMissing(base, 'order_pickup_details')).toBe(false);
    expect(base.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Product order submission',
    ]);

    const deliveryOnly = recordClientReply(base, {
      id: 'r_del',
      decisionId: 'order_fulfillment',
      selectedOptions: ['delivery'],
      text: 'Home delivery only',
      timestamp: '2026-12-12T08:35:00Z',
      sourceNote: 'Client',
    });
    expect(hasMissing(deliveryOnly, 'order_delivery_details')).toBe(true);
    expect(hasMissing(deliveryOnly, 'order_pickup_details')).toBe(false);

    const pickupOnly = recordClientReply(base, {
      id: 'r_pick',
      decisionId: 'order_fulfillment',
      selectedOptions: ['pickup_collection'],
      text: 'Counter collection only',
      timestamp: '2026-12-12T08:36:00Z',
      sourceNote: 'Client',
    });
    expect(hasMissing(pickupOnly, 'order_delivery_details')).toBe(false);
    expect(hasMissing(pickupOnly, 'order_pickup_details')).toBe(true);

    const combined = recordClientReply(base, {
      id: 'r_both',
      decisionId: 'order_fulfillment',
      selectedOptions: ['delivery', 'pickup_collection'],
      text: 'Offer both delivery and pickup collection',
      timestamp: '2026-12-12T08:37:00Z',
      sourceNote: 'Client',
    });
    expect(hasMissing(combined, 'order_delivery_details')).toBe(true);
    expect(hasMissing(combined, 'order_pickup_details')).toBe(true);

    const digitalOnly = recordClientReply(base, {
      id: 'r_dig',
      decisionId: 'order_fulfillment',
      selectedOptions: ['digital'],
      text: 'Instant digital downloads only',
      timestamp: '2026-12-12T08:38:00Z',
      sourceNote: 'Client',
    });
    expect(hasMissing(digitalOnly, 'order_delivery_details')).toBe(false);
    expect(hasMissing(digitalOnly, 'order_pickup_details')).toBe(false);
  });

  it('ScopeLens parent change prunes only newly inactive fulfillment children cleanly', () => {
    const base = setupOrdersState();
    const snapshot = deepClone(base);

    // Drop delivery while keeping pickup_collection: only order_delivery_details prunes
    const switchToPickup = reconcileScopeLens(base, {
      order_fulfillment: ['pickup_collection'],
      order_delivery_details: ['flat_local_delivery'],
      order_pickup_details: ['single_store_hours'],
      order_workflow: ['single_order_form'],
    });
    expect(switchToPickup.reconciledSelections).toEqual({
      order_fulfillment: ['pickup_collection'],
      order_pickup_details: ['single_store_hours'],
      order_workflow: ['single_order_form'],
    });
    expect(switchToPickup.invalidatedSelections.map((i) => i.decisionId)).toEqual([
      'order_delivery_details',
    ]);

    // Switch to digital: prunes both physical detail children, keeps order_workflow
    const switchToDigital = reconcileScopeLens(base, {
      order_fulfillment: ['digital'],
      order_delivery_details: ['flat_local_delivery'],
      order_pickup_details: ['single_store_hours'],
      order_workflow: ['single_order_form'],
    });
    expect(switchToDigital.reconciledSelections).toEqual({
      order_fulfillment: ['digital'],
      order_workflow: ['single_order_form'],
    });
    expect(switchToDigital.invalidatedSelections.map((i) => i.decisionId).sort()).toEqual([
      'order_delivery_details',
      'order_pickup_details',
    ]);
    expect(base).toEqual(snapshot);
  });
});

describe('Round 3 E4 — Distinct customer account semantics (prohibited vs non_mandatory vs optional vs required)', () => {
  it('distinguishes "order without creating an account" (non_mandatory) from guest_only prohibition, optional_account, required_account, and staff auth', () => {
    const reqText =
      'Shoppers can order without creating an account, while managers must log in.';
    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        goal: 'Shop with guest checkout and manager login',
        capabilities: [
          {
            id: 'orders',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'order',
            confidence: 'high',
          },
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'non_mandatory',
            constraint: 'order without creating an account',
            quote: 'order without creating an account',
            confidence: 'high',
          },
          {
            id: 'access',
            actor: 'staff',
            applicability: 'candidate_active',
            accessPolicy: 'required',
            quote: 'managers must log in',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'guest_order_policy',
            value: 'Customers can order without creating an account',
            status: 'Confirmed',
            polarity: 'negative_constraint',
            owner: 'shared',
            actor: 'customer',
            quote: 'order without creating an account',
            reason: 'Guest ordering is permitted without forcing registration.',
            capabilityId: 'access',
          },
          {
            field: 'manager_login_task',
            value: 'Manager login protection',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'staff',
            quote: 'managers must log in',
            reason: 'Mandatory staff access without specifying login mechanism.',
            capabilityId: 'access',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'staff', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_0_guest_order_policy', 'human_verified');
    state = reviewRequirementItem(state, 'req_exp_1_manager_login_task', 'human_verified');

    // non_mandatory leaves customer_authentication open (neither guest_only nor optional_account assumed)
    expect(
      state.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(true);
    // Staff auth stays completely independent and active/open (top-8 cap may push it to index 9 until blockers resolve)
    expect(
      state.requirements.some(
        (r) => r.decisionId === 'staff_authentication' && r.status === 'Missing'
      )
    ).toBe(true);
    expect(
      reconcileScopeLens(state, {}).applicableDecisions.some(
        (e) => e.decision.id === 'staff_authentication' && !e.isAlreadySelected
      )
    ).toBe(true);
    expect(state.draftBrief.constraintsAndExclusions).toContain(
      'Customers can order without creating an account'
    );
    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Manager login protection',
    ]);

    // Both guest_only and optional_account remain valid non-conflicting choices; resolving customer_authentication surfaces staff_authentication in top-8
    const guestReply = recordClientReply(state, {
      id: 'r_guest',
      decisionId: 'customer_authentication',
      selectedOptions: ['guest_only'],
      text: 'No customer accounts needed, purely guest.',
      timestamp: '2026-12-12T08:40:00Z',
      sourceNote: 'Client',
    });
    expect(guestReply.conflicts).toHaveLength(0);
    expect(
      guestReply.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
    expect(
      guestReply.questions.some((q) => q.decisionId === 'staff_authentication')
    ).toBe(true);

    const optionalReply = recordClientReply(state, {
      id: 'r_opt',
      decisionId: 'customer_authentication',
      selectedOptions: ['optional_account'],
      text: 'Allow guest checkout or optional saved accounts.',
      timestamp: '2026-12-12T08:41:00Z',
      sourceNote: 'Client',
    });
    expect(optionalReply.conflicts).toHaveLength(0);
    expect(
      optionalReply.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);

    // Contradicting non_mandatory policy with required_account raises unresolved conflict
    const conflicted = recordClientReply(state, {
      id: 'r_req_conflict',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must register before checkout.',
      timestamp: '2026-12-12T08:42:00Z',
      sourceNote: 'Client',
    });
    expect(conflicted.conflicts).toHaveLength(1);
    expect(conflicted.conflicts[0].resolved).toBe(false);

    // Explicit prohibition vs explicit optional vs explicit required stay distinct
    const prohibitedSource = 'No customer accounts. Admin team must sign in.';
    let prohibited = evaluateProjectState({
      originalRequest: prohibitedSource,
      mapping: createManualMapping(prohibitedSource, [
        {
          id: 'access',
          actor: 'customer',
          excluded: true,
          accessPolicy: 'prohibited',
          quote: 'No customer accounts',
        },
        {
          id: 'access',
          actor: 'admin',
          excluded: false,
          accessPolicy: 'required',
          quote: 'Admin team must sign in',
        },
      ]),
      mappingMode: 'manual',
    });
    prohibited = reviewCapability(prohibited, 'access', 'customer', 'human_verified');
    prohibited = reviewCapability(prohibited, 'access', 'admin', 'human_verified');
    expect(getCapabilityApplicability(prohibited.capabilities, 'access', 'customer')).toBe(
      'excluded'
    );
    expect(getCapabilityApplicability(prohibited.capabilities, 'access', 'admin')).toBe(
      'applicable'
    );
    expect(
      prohibited.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
    expect(
      prohibited.questions.some((q) => q.decisionId === 'staff_authentication')
    ).toBe(true);

    // Explicit optional customer accounts resolves optional_account only after verification (not required_account)
    const optionalSource = 'Customer accounts are optional.';
    let optionalOnly = evaluateProjectState({
      originalRequest: optionalSource,
      mapping: {
        goal: 'Optional customer login',
        capabilities: [
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'optional',
            quote: 'Customer accounts are optional',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'customer_authentication',
            value: 'Optional customer accounts',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'Customer accounts are optional',
            reason: 'Optional customer accounts explicitly requested.',
            capabilityId: 'access',
            decisionId: 'customer_authentication',
            selectedOptions: ['optional_account'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    expect(
      optionalOnly.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(true);
    optionalOnly = reviewCapability(optionalOnly, 'access', 'customer', 'human_verified');
    optionalOnly = reviewRequirementItem(
      optionalOnly,
      'req_exp_0_customer_authentication',
      'human_verified'
    );
    expect(
      optionalOnly.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
    expect(
      optionalOnly.requirements.find((r) => r.field === 'customer_authentication')
        ?.selectedOptions
    ).toEqual(['optional_account']);

    // Explicit required customer accounts resolves required_account only after verification
    const requiredSource = 'Customers must log in before ordering.';
    let requiredOnly = evaluateProjectState({
      originalRequest: requiredSource,
      mapping: {
        goal: 'Mandatory customer login',
        capabilities: [
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'required',
            quote: 'Customers must log in',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'customer_authentication',
            value: 'Mandatory customer accounts',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'Customers must log in',
            reason: 'Mandatory login requested.',
            capabilityId: 'access',
            decisionId: 'customer_authentication',
            selectedOptions: ['required_account'],
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });
    expect(
      requiredOnly.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(true);
    requiredOnly = reviewCapability(requiredOnly, 'access', 'customer', 'human_verified');
    requiredOnly = reviewRequirementItem(
      requiredOnly,
      'req_exp_0_customer_authentication',
      'human_verified'
    );
    expect(
      requiredOnly.questions.some((q) => q.decisionId === 'customer_authentication')
    ).toBe(false);
    expect(
      requiredOnly.requirements.find((r) => r.field === 'customer_authentication')
        ?.selectedOptions
    ).toEqual(['required_account']);
  });
});

describe('Round 3 E5 — Broad online checkout, booking neutrality, and ownership separation', () => {
  it('broadens online_checkout without inferring cards/wallets and activates open payment_methods, gateway, and refund decisions', () => {
    const reqText =
      'Build a store where visitors pay online. We provide photos; you design the website. Maybe add a mobile app in phase 2 later; no SMS tracking.';
    const paymentDec = getDecisionNode('payment_requirement');
    const onlineOpt = paymentDec?.options?.find((o) => o.id === 'online_checkout');
    expect(onlineOpt?.label).toBe('Online payment checkout');
    expect(onlineOpt?.label.toLowerCase()).not.toContain('card/wallet');

    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        goal: 'Online store with design deliverables and client photos',
        capabilities: [
          {
            id: 'display_catalog',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'design the website',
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
            quote: 'We provide photos',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'website_design',
            value: 'Website design',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            quote: 'you design the website',
            reason: 'Explicit builder deliverable.',
            capabilityId: 'display_catalog',
          },
          {
            field: 'client_photos',
            value: 'Client provides photos',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'client',
            actor: 'client',
            quote: 'We provide photos',
            reason: 'Client-owned asset dependency.',
            capabilityId: 'content',
          },
          {
            field: 'payment_requirement',
            value: 'Online payment checkout',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'shared',
            actor: 'customer',
            quote: 'pay online',
            reason: 'Client requires online payment without specifying method or gateway.',
            capabilityId: 'payments',
            decisionId: 'payment_requirement',
            selectedOptions: ['online_checkout'],
          },
          {
            field: 'sms_tracking_exclusion',
            value: 'No SMS tracking',
            status: 'Confirmed',
            polarity: 'negative_constraint',
            owner: 'shared',
            actor: 'general',
            quote: 'no SMS tracking',
            reason: 'Explicit v1 exclusion.',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [
          {
            label: 'Mobile app (phase 2)',
            quote: 'mobile app in phase 2',
            proposedDecisions: ['mobile_platform'],
            rationale: 'Future phase 2 idea outside v1 website deliverables.',
          },
        ],
      },
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'payments', 'customer', 'human_verified');
    state = reviewCapability(state, 'content', 'client', 'human_verified');
    for (const r of state.requirements.filter((x) => x.reviewState === 'ai_candidate')) {
      state = reviewRequirementItem(state, r.id, 'human_verified');
    }

    // Broad online_checkout resolves payment_requirement while payment_methods, gateway, and refund stay open
    const hasMissing = (id: string) =>
      state.requirements.some((r) => r.decisionId === id && r.status === 'Missing');
    expect(hasMissing('payment_requirement')).toBe(false);
    expect(hasMissing('payment_methods')).toBe(true);
    expect(hasMissing('payment_gateway')).toBe(true);
    expect(hasMissing('refund_cancellation_policy')).toBe(true);
    expect(state.questions.some((q) => q.decisionId === 'payment_methods')).toBe(true);

    // Ownership & exclusions strictly separated; mobile app & exclusions never enter deliverablesChecklist
    expect(state.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Website design',
    ]);
    expect(state.draftBrief.clientDependencies).toBe('Client provides photos');
    expect(state.draftBrief.constraintsAndExclusions).toBe('No SMS tracking');
  });

  it('keeps generic booking request open while allowing explicit manual approval or live slots once verified', () => {
    const vagueBooking = 'Clients can request appointments on our studio site.';
    let openState = evaluateProjectState({
      originalRequest: vagueBooking,
      mapping: createManualMapping(
        vagueBooking,
        [{ id: 'booking', actor: 'customer', quote: 'request appointments' }],
        [
          {
            field: 'appointment_requests',
            value: 'Appointment request intake',
            polarity: 'positive',
            owner: 'builder',
            actor: 'customer',
            capabilityId: 'booking',
            quote: 'request appointments',
          },
        ]
      ),
      mappingMode: 'manual',
    });
    openState = reviewCapability(openState, 'booking', 'customer', 'human_verified');
    openState = reviewRequirementItem(
      openState,
      'req_exp_0_appointment_requests',
      'human_verified'
    );
    expect(openState.draftBrief.deliverablesChecklist.map((c) => c.label)).toEqual([
      'Appointment request intake',
    ]);
    expect(
      openState.questions.some((q) => q.decisionId === 'booking_workflow')
    ).toBe(true);
    expect(
      openState.requirements.some(
        (r) =>
          (r.decisionId === 'staff_approval' || r.decisionId === 'slot_availability') &&
          r.status === 'Missing'
      )
    ).toBe(false);
  });
});

describe('Round 3 E6 — Contradictory replies, bypass prevention, and idempotent conflict resolution', () => {
  it('flags contradictions against source constraints (including non_mandatory) and against prior replies, prevents invalid/undecided bypass, and prunes stale descendants on supersede_with_reply', () => {
    const reqText =
      'Build a salon website where customers can request appointments. Customers do not need accounts.';
    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        goal: 'Salon website',
        capabilities: [
          {
            id: 'display_catalog',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'salon website',
            confidence: 'high',
          },
          {
            id: 'booking',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'request appointments',
            confidence: 'high',
          },
          {
            id: 'access',
            actor: 'customer',
            applicability: 'candidate_active',
            accessPolicy: 'non_mandatory',
            constraint: 'Customers do not need accounts',
            quote: 'Customers do not need accounts',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'mandatory_customer_accounts_exclusion',
            value: 'Customers do not need accounts',
            status: 'Confirmed',
            polarity: 'negative_constraint',
            owner: 'shared',
            actor: 'customer',
            quote: 'Customers do not need accounts',
            reason: 'Non-mandatory customer account policy.',
            capabilityId: 'access',
          },
        ],
        vagueTerms: [],
        unmappedCandidates: [],
      },
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'display_catalog', 'customer', 'human_verified');
    state = reviewCapability(state, 'booking', 'customer', 'human_verified');
    state = reviewCapability(state, 'access', 'customer', 'human_verified');
    state = reviewRequirementItem(
      state,
      'req_exp_0_mandatory_customer_accounts_exclusion',
      'human_verified'
    );

    // Reply 1: confirm booking_workflow = manual_approval
    state = recordClientReply(state, {
      id: 'r_manual',
      decisionId: 'booking_workflow',
      selectedOptions: ['manual_approval'],
      text: 'Manual staff review',
      timestamp: '2026-12-12T08:50:00Z',
      sourceNote: 'Client',
    });
    // Reply 2: confirm child staff_approval = staff_queue_portal
    state = recordClientReply(state, {
      id: 'r_staff_q',
      decisionId: 'staff_approval',
      selectedOptions: ['staff_queue_portal'],
      text: 'Staff dashboard approval queue',
      timestamp: '2026-12-12T08:51:00Z',
      sourceNote: 'Client',
    });

    // Bypass attempts with invalid option or undecided on already-confirmed booking_workflow MUST raise conflicts
    const invalidBypass = recordClientReply(state, {
      id: 'r_inv_bypass',
      decisionId: 'booking_workflow',
      selectedOptions: ['magic_bot'],
      text: '',
      timestamp: '2026-12-12T08:52:00Z',
      sourceNote: 'Client',
    });
    expect(invalidBypass.conflicts.some((c) => !c.resolved)).toBe(true);

    const undecidedBypass = recordClientReply(state, {
      id: 'r_undec_bypass',
      decisionId: 'booking_workflow',
      selectedOptions: ['undecided'],
      text: '',
      timestamp: '2026-12-12T08:53:00Z',
      sourceNote: 'Client',
    });
    expect(undecidedBypass.conflicts.some((c) => !c.resolved)).toBe(true);

    // Contradicting reply switches booking_workflow to live_reservation
    const withConflict = recordClientReply(state, {
      id: 'r_live',
      decisionId: 'booking_workflow',
      selectedOptions: ['live_reservation'],
      text: 'Switch to live slot reservation',
      timestamp: '2026-12-12T08:54:00Z',
      sourceNote: 'Client email',
    });
    expect(withConflict.conflicts).toHaveLength(1);
    const conflictId = withConflict.conflicts[0].id;
    expect(withConflict.conflicts[0].resolved).toBe(false);
    // Prior reply remains active until resolved
    expect(
      withConflict.requirements.some(
        (r) => r.decisionId === 'slot_availability' && r.status === 'Missing'
      )
    ).toBe(false);

    // Path A: keep_original preserves manual_approval + staff_queue_portal and is idempotent
    const keptOnce = resolveConflict(withConflict, conflictId, 'keep_original');
    const keptTwice = resolveConflict(keptOnce, conflictId, 'keep_original');
    expect(keptTwice).toEqual(keptOnce);
    expect(keptOnce.conflicts[0].resolved).toBe(true);
    expect(keptOnce.originalRequest).toBe(reqText);
    expect(keptOnce.recordedReplies.map((r) => r.id)).toContain('r_live');
    expect(
      keptOnce.requirements.some(
        (r) => r.id === 'req_reply_r_staff_q' && r.applicability === 'applicable'
      )
    ).toBe(true);

    // Path B: supersede_with_reply activates live_reservation, prunes stale staff_approval child, preserves provenance, and is idempotent
    const supersededOnce = resolveConflict(
      withConflict,
      conflictId,
      'supersede_with_reply'
    );
    const supersededTwice = resolveConflict(
      supersededOnce,
      conflictId,
      'supersede_with_reply'
    );
    expect(supersededTwice).toEqual(supersededOnce);
    expect(supersededOnce.originalRequest).toBe(reqText);
    expect(supersededOnce.recordedReplies.map((r) => r.id)).toEqual(
      expect.arrayContaining(['r_manual', 'r_staff_q', 'r_live'])
    );

    const oldManual = supersededOnce.requirements.find((r) => r.id === 'req_reply_r_manual');
    const oldChild = supersededOnce.requirements.find((r) => r.id === 'req_reply_r_staff_q');
    expect(oldManual?.supersededBy).toBe('r_live');
    expect(oldManual?.applicability).toBe('inactive');
    expect(oldChild?.applicability).toBe('inactive');
    expect(oldChild?.supersededBy).toBeTruthy();

    // Live reservation children active; manual approval children gone
    const activeDecIds = supersededOnce.requirements
      .filter((r) => !r.supersededBy && r.status === 'Missing')
      .map((r) => r.decisionId);
    expect(activeDecIds).toEqual(
      expect.arrayContaining(['slot_availability', 'reservation_state', 'booking_conflict_handling'])
    );
    expect(activeDecIds).not.toContain('staff_approval');
    expect(activeDecIds).not.toContain('request_form_fields');

    // Contradict verified non_mandatory constraint ("Customers do not need accounts") -> supersede_with_reply unlocks required_account cleanly
    const authConflictState = recordClientReply(supersededOnce, {
      id: 'r_req_acc',
      decisionId: 'customer_authentication',
      selectedOptions: ['required_account'],
      text: 'Customers must create accounts to book.',
      timestamp: '2026-12-12T08:55:00Z',
      sourceNote: 'Client',
    });
    expect(authConflictState.conflicts).toHaveLength(2);
    const authConflict = authConflictState.conflicts.find((c) => !c.resolved)!;
    const authSuperseded = resolveConflict(
      authConflictState,
      authConflict.id,
      'supersede_with_reply'
    );
    expect(authSuperseded.conflicts.every((c) => c.resolved)).toBe(true);
    expect(
      authSuperseded.requirements.some(
        (r) =>
          r.id === 'req_reply_r_req_acc' &&
          r.status === 'Confirmed' &&
          r.selectedOptions?.includes('required_account')
      )
    ).toBe(true);
    expect(authSuperseded.draftBrief.constraintsAndExclusions).toBe(TO_BE_CONFIRMED);
  });
});

describe('Round 3 E7 — Registry integrity & Round 2 safety invariants', () => {
  it('passes validateRegistryIntegrity across all 8 modules and Round 3 decision additions with zero cycles', () => {
    const integrity = validateRegistryIntegrity();
    expect(integrity.valid).toBe(true);
    expect(integrity.errors).toEqual([]);
    expect(REGISTRY.decisions.length).toBeGreaterThanOrEqual(36);
    for (const id of [
      'order_customization',
      'order_customization_details',
      'order_delivery_details',
      'order_pickup_details',
      'payment_methods',
    ]) {
      expect(getDecisionNode(id)).toBeDefined();
    }
  });

  it('preserves ScopeLens immutability, unmapped isolation, edit provenance, and TBC placeholders alongside Round 3 branches', () => {
    const reqText = 'Build a shop website with online checkout and phase 2 ERP sync.';
    let state = evaluateProjectState({
      originalRequest: reqText,
      mapping: {
        goal: 'Shop with online checkout',
        capabilities: [
          {
            id: 'orders',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'shop',
            confidence: 'high',
          },
          {
            id: 'payments',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'online checkout',
            confidence: 'high',
          },
        ],
        explicitItems: [],
        vagueTerms: [],
        unmappedCandidates: [
          {
            label: 'ERP sync',
            quote: 'phase 2 ERP sync',
            proposedDecisions: ['erp_connector'],
            rationale: 'Out of domain.',
          },
        ],
      },
      mappingMode: 'ai',
    });

    state = reviewCapability(state, 'orders', 'customer', 'human_verified');
    state = reviewCapability(state, 'payments', 'customer', 'human_verified');
    state = updateManualBriefEdits(
      state,
      { deliverablesScope: 'Custom ERP dashboard (unverified manual note)' },
      { deliverablesScope: 'unverified_fact' }
    );

    const snapshot = deepClone(state);
    const diff = simulateScopeLens(state, {
      payment_requirement: ['online_checkout'],
      order_customization: ['customization_required'],
    });
    expect(diff.isHypothetical).toBe(true);
    expect(state).toEqual(snapshot);

    expect(state.draftBrief.deliverablesChecklist).toEqual([]);
    expect(state.draftBrief.clientDependencies).toBe(TO_BE_CONFIRMED);
    const draft = buildDraftBrief(state.requirements);
    expect(draft.deliverablesScope).toBe(TO_BE_CONFIRMED);
    expect(formatBriefForCopy(state, 'markdown')).toContain('user_edited_unverified');
  });
});

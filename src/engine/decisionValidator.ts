import type {
  ActorType,
  ApplicabilityState,
  CapabilityId,
  CapabilityState,
  DecisionNode,
  RequirementItem,
} from '../types/brief';
import {
  getCapabilityModule,
  getDecisionNode,
  REGISTRY,
} from './registry';

/** Result of validating a decision selection against the canonical registry & graph. */
export interface DecisionValidationResult {
  valid: boolean;
  resolved: boolean;
  concreteOptions: string[];
  openEndedOptions: string[];
  errors: string[];
}

/** Result of static registry-only syntax validation (independent of dynamic graph state). */
export interface DecisionRegistrySyntaxResult {
  valid: boolean;
  decision?: DecisionNode;
  concreteOptions: string[];
  openEndedOptions: string[];
  errors: string[];
}

/** Checks whether an item's actor is semantically compatible with a decision node's actor. */
export function isActorCompatibleWithDecision(
  itemActor: ActorType,
  decisionActor: ActorType
): boolean {
  if (itemActor === decisionActor) return true;
  if (itemActor === 'general' || decisionActor === 'general') return true;
  if (
    (itemActor === 'staff' || itemActor === 'admin') &&
    (decisionActor === 'staff' || decisionActor === 'admin')
  ) {
    return true;
  }
  return false;
}

/**
 * Validates static registry syntax for a decision binding (`decisionId` exists,
 * `selectedOptions` belong to that decision, `allowMultiple` and `incompatiblePairs`
 * are satisfied, plus optional actor/capability compatibility). Independent of dynamic
 * capability/parent activation state so valid temporarily inactive bindings can be retained
 * without premature destruction.
 */
export function validateDecisionRegistrySyntax(
  decisionId: string,
  selectedOptions?: string[],
  options?: {
    itemActor?: ActorType;
    itemCapabilityId?: CapabilityId;
  }
): DecisionRegistrySyntaxResult {
  const decision = getDecisionNode(decisionId);
  if (!decision) {
    return {
      valid: false,
      concreteOptions: [],
      openEndedOptions: [],
      errors: [`Unknown decision '${decisionId}' is not in the canonical registry.`],
    };
  }

  const errors: string[] = [];
  if (
    options?.itemActor &&
    !isActorCompatibleWithDecision(options.itemActor, decision.actor)
  ) {
    errors.push(
      `Actor mismatch: item actor '${options.itemActor}' cannot resolve decision '${decisionId}' (expected '${decision.actor}').`
    );
  }
  if (
    options?.itemCapabilityId &&
    decision.capabilityId &&
    options.itemCapabilityId !== decision.capabilityId
  ) {
    errors.push(
      `Capability mismatch: item capability '${options.itemCapabilityId}' does not match decision '${decisionId}' (expected '${decision.capabilityId}').`
    );
  }
  const uniqueOpts = Array.from(new Set(selectedOptions ?? []));
  const validOptionMap = new Map(
    (decision.options ?? []).map((opt) => [opt.id, opt])
  );

  for (const optId of uniqueOpts) {
    if (!validOptionMap.has(optId)) {
      errors.push(`Unknown option '${optId}' for decision '${decisionId}'.`);
    }
  }

  const pairErrors = new Set<string>();
  for (const [a, b] of decision.incompatiblePairs ?? []) {
    if (uniqueOpts.includes(a) && uniqueOpts.includes(b)) {
      const msg = `Incompatible options selected on '${decisionId}': '${a}' cannot be combined with '${b}'.`;
      pairErrors.add(msg);
      errors.push(msg);
    }
  }

  if (!decision.allowMultiple && uniqueOpts.length > 1 && pairErrors.size === 0) {
    errors.push(
      `Decision '${decisionId}' accepts a single option; cannot combine ${uniqueOpts.join(', ')}.`
    );
  }

  const concreteOptions: string[] = [];
  const openEndedOptions: string[] = [];
  for (const optId of uniqueOpts) {
    const opt = validOptionMap.get(optId);
    if (!opt) continue;
    if (opt.isOpenEnded) {
      openEndedOptions.push(optId);
    } else {
      concreteOptions.push(optId);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      decision,
      concreteOptions: [],
      openEndedOptions: [],
      errors: Array.from(new Set(errors)),
    };
  }

  return {
    valid: true,
    decision,
    concreteOptions,
    openEndedOptions,
    errors: [],
  };
}

/** Inputs required for validating a single decision selection. */
export interface ValidateDecisionSelectionParams {
  decisionId: string;
  selectedOptions?: string[];
  text?: string;
  acceptedAsSufficient?: boolean;
  capabilities: CapabilityState[];
  requirements?: RequirementItem[];
  selectedOptionsByDecision: Map<string, string[]>;
  activeDecisionIds?: Set<string>;
  itemActor?: ActorType;
  itemCapabilityId?: CapabilityId;
}

/** Deterministic deep clone helper (zero external dependencies). */
export function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item)) as unknown as T;
  }
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    copy[k] = cloneValue(v);
  }
  return copy as T;
}

/**
 * Resolves the actor-scoped applicability of a capability module.
 * Unverified quotes, invalid evidence, and rejected capabilities never grant applicability.
 */
export function getCapabilityApplicability(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId,
  actor?: ActorType
): ApplicabilityState {
  const validEntries = capabilities.filter(
    (c) =>
      c.id === capabilityId &&
      c.reviewState !== 'unverified_quote' &&
      c.reviewState !== 'rejected' &&
      c.evidenceStatus !== 'invalid_evidence'
  );
  if (validEntries.length === 0) return 'inactive';

  if (actor) {
    const exactMatch = validEntries.find((c) => c.actor === actor);
    if (exactMatch) return exactMatch.applicability;

    const generalMatch = validEntries.find((c) => c.actor === 'general');
    if (generalMatch) return generalMatch.applicability;

    return 'inactive';
  }

  if (validEntries.some((c) => c.applicability === 'applicable')) {
    return 'applicable';
  }
  if (validEntries.some((c) => c.applicability === 'conditional')) {
    return 'conditional';
  }
  if (validEntries.some((c) => c.applicability === 'excluded')) {
    return 'excluded';
  }
  return 'inactive';
}

/** Checks whether a specific capability+actor pair is explicitly excluded (human-verified). */
export function isCapabilityActorExcluded(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId | undefined,
  actor: ActorType
): boolean {
  if (!capabilityId) return false;
  return getCapabilityApplicability(capabilities, capabilityId, actor) === 'excluded';
}

function isCapabilityApplicableForDecisions(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId
): boolean {
  return capabilities.some((c) => {
    if (c.id !== capabilityId) return false;
    if (
      c.reviewState === 'unverified_quote' ||
      c.reviewState === 'rejected' ||
      c.evidenceStatus === 'invalid_evidence'
    ) {
      return false;
    }
    if (c.applicability === 'applicable') return true;
    // Unquoted manual capability selections guide provisional clarification only (not uncertain AI)
    if (
      c.applicability === 'conditional' &&
      c.evidenceStatus === 'absent_evidence' &&
      c.proposedApplicability !== 'excluded'
    ) {
      return true;
    }
    return false;
  });
}

function hasRejectedProposedExclusion(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId,
  actor: ActorType
): boolean {
  return capabilities.some(
    (c) =>
      c.id === capabilityId &&
      c.actor === actor &&
      c.proposedApplicability === 'excluded' &&
      c.reviewState === 'rejected'
  );
}

function hasUnreviewedProposedExclusion(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId,
  actor: ActorType
): boolean {
  return capabilities.some(
    (c) =>
      c.id === capabilityId &&
      c.actor === actor &&
      c.proposedApplicability === 'excluded' &&
      c.reviewState === 'ai_candidate'
  );
}

/**
 * Checks whether verified scope prohibits mandatory authentication for `actor`
 * while still allowing guest or optional account flows (`non_mandatory` policy).
 */
export function hasNonMandatoryAuthPolicy(
  capabilities: CapabilityState[],
  requirements: RequirementItem[],
  capabilityId: CapabilityId,
  actor: ActorType
): boolean {
  if (isCapabilityActorExcluded(capabilities, capabilityId, actor)) {
    return false;
  }

  const capPolicy = capabilities.some(
    (c) =>
      c.id === capabilityId &&
      c.actor === actor &&
      c.reviewState === 'human_verified' &&
      c.applicability === 'applicable' &&
      c.accessPolicy === 'non_mandatory'
  );
  if (capPolicy) return true;

  return requirements.some(
    (r) =>
      r.status === 'Confirmed' &&
      r.reviewState === 'human_verified' &&
      !r.supersededBy &&
      r.polarity === 'negative_constraint' &&
      r.capabilityId === capabilityId &&
      r.actor === actor &&
      (r.field === 'mandatory_customer_accounts_exclusion' ||
        /\b(not\s+need|not\s+mandatory|not\s+required|non-mandatory|optional)\b/i.test(
          r.value
        ) ||
        /\bwithout\s+(needing\s+|creating\s+|requiring\s+|having\s+)?(an?\s+)?(customer\s+)?accounts?\b/i.test(
          r.value
        ))
  );
}

/**
 * Pure cycle-safe BFS traversal of the curated 8-module decision graph.
 *
 * - Inactive or unconfirmed-uncertain capabilities do NOT generate full module decisions.
 * - Actor-scoped exclusions suppress only verified excluded decisions flagged
 *   `suppressedWhenActorExcluded`.
 * - Rejecting a proposed exclusion restores normal clarification behavior.
 * - Conditional branches expand only when parent options are validated & selected.
 */
export function resolveActiveDecisionGraph(
  capabilities: CapabilityState[],
  selectedOptionsByDecision: Map<string, string[]>
): DecisionNode[] {
  const effectiveCaps = cloneValue(capabilities);
  const suppressed = new Set<string>();

  // Activate extra capabilities unlocked by selected options (e.g. required_deposit -> payments)
  for (const [decId, optionIds] of selectedOptionsByDecision.entries()) {
    const node = getDecisionNode(decId);
    if (!node) continue;
    for (const optId of optionIds) {
      const opt = node.options?.find((o) => o.id === optId);
      if (!opt) continue;
      for (const supId of opt.suppressesDecisions ?? []) {
        suppressed.add(supId);
      }
      for (const extraCap of opt.activatesCapabilities ?? []) {
        if (!isCapabilityApplicableForDecisions(effectiveCaps, extraCap)) {
          const mod = getCapabilityModule(extraCap);
          effectiveCaps.push({
            id: extraCap,
            actor: mod?.defaultActor ?? 'customer',
            applicability: 'applicable',
            spans: [],
            evidenceStatus: 'verified_source',
            confidence: 'high',
            reviewState: 'human_verified',
          });
        }
      }
    }
  }

  // Apply verified actor-scoped exclusions
  for (const dec of REGISTRY.decisions) {
    if (
      dec.suppressedWhenActorExcluded &&
      isCapabilityActorExcluded(effectiveCaps, dec.capabilityId, dec.actor)
    ) {
      suppressed.add(dec.id);
    }
  }

  const queue: string[] = [];
  const enqueued = new Set<string>();

  const enqueue = (decisionId: string): void => {
    if (!enqueued.has(decisionId) && !suppressed.has(decisionId)) {
      enqueued.add(decisionId);
      queue.push(decisionId);
    }
  };

  // Seed baseline decisions
  for (const dec of REGISTRY.decisions) {
    if (dec.isBaseline) {
      enqueue(dec.id);
    }
  }

  // Seed entry decisions of active capabilities
  for (const mod of REGISTRY.capabilities) {
    if (mod.id === 'access') {
      for (const entryId of mod.entryDecisionIds) {
        const entryNode = getDecisionNode(entryId);
        if (!entryNode) continue;
        if (entryId === 'staff_authentication') {
          const staffExcluded =
            isCapabilityActorExcluded(effectiveCaps, 'access', 'staff') ||
            isCapabilityActorExcluded(effectiveCaps, 'access', 'admin');
          if (staffExcluded) continue;
          const staffOrAdminApplicable =
            getCapabilityApplicability(effectiveCaps, 'access', 'staff') ===
              'applicable' ||
            getCapabilityApplicability(effectiveCaps, 'access', 'admin') ===
              'applicable';
          if (staffOrAdminApplicable) {
            enqueue(entryId);
          }
        } else {
          // customer_authentication
          if (isCapabilityActorExcluded(effectiveCaps, 'access', 'customer')) {
            continue;
          }
          const customerApplicable =
            getCapabilityApplicability(effectiveCaps, 'access', 'customer') ===
              'applicable' ||
            getCapabilityApplicability(effectiveCaps, 'access', 'general') ===
              'applicable' ||
            hasRejectedProposedExclusion(effectiveCaps, 'access', 'customer') ||
            hasUnreviewedProposedExclusion(effectiveCaps, 'access', 'customer');
          if (customerApplicable) {
            enqueue(entryId);
          }
        }
      }
      continue;
    }

    if (!isCapabilityApplicableForDecisions(effectiveCaps, mod.id)) continue;

    for (const entryId of mod.entryDecisionIds) {
      enqueue(entryId);
    }
  }

  // If admin module is active and staff access isn't excluded, staff authentication is relevant
  if (
    isCapabilityApplicableForDecisions(effectiveCaps, 'admin') &&
    !isCapabilityActorExcluded(effectiveCaps, 'access', 'staff') &&
    !isCapabilityActorExcluded(effectiveCaps, 'access', 'admin')
  ) {
    enqueue('staff_authentication');
  }

  const reverseDepends = new Map<string, string[]>();
  for (const dec of REGISTRY.decisions) {
    for (const dep of dec.dependsOn ?? []) {
      const list = reverseDepends.get(dep.decisionId) ?? [];
      list.push(dec.id);
      reverseDepends.set(dep.decisionId, list);
    }
  }

  const visited = new Set<string>();
  const activeDecisions: DecisionNode[] = [];

  while (queue.length > 0) {
    const decId = queue.shift()!;
    if (visited.has(decId) || suppressed.has(decId)) continue;

    const dec = getDecisionNode(decId);
    if (!dec) continue;

    if (dec.dependsOn && dec.dependsOn.length > 0) {
      const satisfied = dec.dependsOn.some((dep) => {
        if (suppressed.has(dep.decisionId)) return false;
        const chosen = selectedOptionsByDecision.get(dep.decisionId) ?? [];
        return dep.optionIds.some((reqOpt) => chosen.includes(reqOpt));
      });
      if (!satisfied) continue;
    }

    visited.add(decId);
    activeDecisions.push(dec);

    const chosenOpts = selectedOptionsByDecision.get(decId) ?? [];
    for (const optId of chosenOpts) {
      const opt = dec.options?.find((o) => o.id === optId);
      if (!opt) continue;
      for (const nextId of opt.activatesDecisions ?? []) {
        enqueue(nextId);
      }
    }
    if (chosenOpts.length > 0) {
      for (const dependentId of reverseDepends.get(decId) ?? []) {
        enqueue(dependentId);
      }
    }
  }

  return activeDecisions;
}

function isUndecidedProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  return /^(undecided|tbd|to be confirmed|not sure|unsure|haven't decided|have not decided|we have not decided|not decided yet|open)/i.test(
    trimmed
  );
}

/**
 * Shared deterministic registry validator used across:
 * 1. Initial explicit item decisions (`P0-3`)
 * 2. Recorded client replies (`P0-2`, `P1-1`)
 * 3. ScopeLens hypothetical simulations (`P1-5`)
 */
export function validateDecisionSelection(
  params: ValidateDecisionSelectionParams
): DecisionValidationResult {
  const {
    decisionId,
    selectedOptions,
    text = '',
    acceptedAsSufficient = false,
    capabilities,
    requirements = [],
    selectedOptionsByDecision,
    activeDecisionIds,
    itemActor,
    itemCapabilityId,
  } = params;

  const syntax = validateDecisionRegistrySyntax(decisionId, selectedOptions, {
    itemActor,
    itemCapabilityId,
  });
  const decision = syntax.decision;
  if (!decision) {
    return {
      valid: false,
      resolved: false,
      concreteOptions: [],
      openEndedOptions: [],
      errors: syntax.errors,
    };
  }

  const errors = [...syntax.errors];
  const uniqueOpts = Array.from(new Set(selectedOptions ?? []));

  // Enforce actor-scoped exclusions
  if (
    decision.suppressedWhenActorExcluded &&
    isCapabilityActorExcluded(capabilities, decision.capabilityId, decision.actor)
  ) {
    errors.push(
      `Decision '${decisionId}' is excluded for actor '${decision.actor}'.`
    );
  } else {
    // Enforce applicability and satisfied parent dependencies
    const activeIds =
      activeDecisionIds ??
      new Set(
        resolveActiveDecisionGraph(capabilities, selectedOptionsByDecision).map(
          (d) => d.id
        )
      );
    if (!activeIds.has(decisionId)) {
      errors.push(
        `Decision '${decisionId}' is currently inactive or missing satisfied parent dependencies.`
      );
    }
  }

  // P1-1: non-mandatory auth prohibits required_account while permitting guest_only/optional_account
  if (
    decisionId === 'customer_authentication' &&
    uniqueOpts.includes('required_account') &&
    hasNonMandatoryAuthPolicy(capabilities, requirements, 'access', 'customer')
  ) {
    errors.push(
      `Option 'required_account' on 'customer_authentication' conflicts with the verified non-mandatory customer access constraint.`
    );
  }

  if (errors.length > 0) {
    return {
      valid: false,
      resolved: false,
      concreteOptions: [],
      openEndedOptions: [],
      errors: Array.from(new Set(errors)),
    };
  }

  const { concreteOptions, openEndedOptions } = syntax;

  // Open-ended options (`other` / `undecided`) do NOT auto-resolve
  if (openEndedOptions.length > 0 && concreteOptions.length === 0) {
    if (openEndedOptions.includes('undecided')) {
      return {
        valid: true,
        resolved: false,
        concreteOptions: [],
        openEndedOptions,
        errors: [],
      };
    }
    if (openEndedOptions.includes('other')) {
      const hasSufficientOther =
        acceptedAsSufficient === true &&
        text.trim().length > 0 &&
        !isUndecidedProse(text);
      return {
        valid: true,
        resolved: hasSufficientOther,
        concreteOptions: [],
        openEndedOptions,
        errors: [],
      };
    }
  }

  if (concreteOptions.length > 0) {
    return {
      valid: true,
      resolved: true,
      concreteOptions,
      openEndedOptions,
      errors: [],
    };
  }

  // Free-text reply without option IDs
  const hasConcreteText = text.trim().length > 0 && !isUndecidedProse(text);
  return {
    valid: true,
    resolved: hasConcreteText,
    concreteOptions: [],
    openEndedOptions: [],
    errors: [],
  };
}

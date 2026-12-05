import type {
  ActorType,
  ApplicabilityState,
  CapabilityId,
  CapabilityState,
  ConflictFlag,
  DecisionNode,
  DraftBrief,
  ProjectState,
  RecordedReply,
  RequirementItem,
  SemanticMappingCandidate,
  UserItemOverride,
} from '../types/brief';
import { buildDraftBrief } from './briefBuilder';
import { rankClarificationQuestions } from './questionRanker';
import { verifyMappingCandidates, verifyQuoteSpan } from './quoteVerifier';
import {
  getCapabilityModule,
  getDecisionNode,
  isValidCapabilityId,
  REGISTRY,
} from './registry';

/** Input parameters for evaluating full session project state. */
export interface EvaluateProjectStateParams {
  originalRequest: string;
  mapping: SemanticMappingCandidate;
  mappingMode: 'ai' | 'manual';
  recordedReplies?: RecordedReply[];
  manualEdits?: Partial<DraftBrief>;
  userOverrides?: UserItemOverride[];
  priorConflicts?: ConflictFlag[];
}

/** Deterministic deep clone helper (zero external dependencies). */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    copy[k] = deepClone(v);
  }
  return copy as T;
}

/**
 * Resolves the actor-scoped applicability of a capability module.
 * Exclusions are strictly actor-scoped: e.g., excluding `access` for `customer`
 * returns `'excluded'` for `'customer'`, while leaving `'staff'`/`'admin'` unaffected.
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
      c.reviewState !== 'rejected'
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

/** Checks whether a specific capability+actor pair is explicitly excluded. */
export function isCapabilityActorExcluded(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId | undefined,
  actor: ActorType
): boolean {
  if (!capabilityId) return false;
  return getCapabilityApplicability(capabilities, capabilityId, actor) === 'excluded';
}

function isCapabilityApplicableOverall(
  capabilities: CapabilityState[],
  capabilityId: CapabilityId
): boolean {
  return capabilities.some(
    (c) =>
      c.id === capabilityId &&
      c.applicability === 'applicable' &&
      c.reviewState !== 'unverified_quote' &&
      c.reviewState !== 'rejected'
  );
}

/**
 * Pure cycle-safe BFS traversal of the curated 8-module decision graph.
 *
 * - Inactive capabilities do NOT generate fake Missing decisions.
 * - Actor-scoped exclusions suppress only decisions flagged `suppressedWhenActorExcluded`
 *   for that excluded actor.
 * - Conditional branches expand only when parent options are chosen.
 * - Shared dependencies are deduplicated via a `visited` set.
 */
export function resolveActiveDecisionGraph(
  capabilities: CapabilityState[],
  selectedOptionsByDecision: Map<string, string[]>
): DecisionNode[] {
  const effectiveCaps = deepClone(capabilities);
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
        if (!isCapabilityApplicableOverall(effectiveCaps, extraCap)) {
          const mod = getCapabilityModule(extraCap);
          effectiveCaps.push({
            id: extraCap,
            actor: mod?.defaultActor ?? 'customer',
            applicability: 'applicable',
            spans: [],
            confidence: 'high',
            reviewState: 'human_verified',
          });
        }
      }
    }
  }

  // Apply actor-scoped exclusions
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
    if (!isCapabilityApplicableOverall(effectiveCaps, mod.id)) continue;

    for (const entryId of mod.entryDecisionIds) {
      if (mod.id === 'access') {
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
          if (!staffOrAdminApplicable) continue;
        } else {
          const capState = getCapabilityApplicability(
            effectiveCaps,
            'access',
            entryNode.actor
          );
          if (capState !== 'applicable') continue;
        }
      }
      enqueue(entryId);
    }
  }

  // If admin module is active and staff access isn't excluded, staff authentication is relevant
  if (
    isCapabilityApplicableOverall(effectiveCaps, 'admin') &&
    !isCapabilityActorExcluded(effectiveCaps, 'access', 'staff') &&
    !isCapabilityActorExcluded(effectiveCaps, 'access', 'admin')
  ) {
    enqueue('staff_authentication');
  }

  // Also check any conditional decisions whose parent decision is already selected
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

    // Verify conditional dependencies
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

function validateDecisionOptionSelection(
  decision: DecisionNode,
  selectedOptions: string[]
): string | null {
  const unique = Array.from(new Set(selectedOptions));
  if (unique.length === 0) return null;

  for (const [a, b] of decision.incompatiblePairs ?? []) {
    if (unique.includes(a) && unique.includes(b)) {
      return `Incompatible options selected on '${decision.id}': '${a}' cannot be combined with '${b}'.`;
    }
  }

  if (!decision.allowMultiple && unique.length > 1) {
    return `Decision '${decision.id}' allows only one option, but multiple were selected (${unique.join(', ')}).`;
  }

  return null;
}

function hasNegationPrefix(text: string): boolean {
  return /\b(no|not|without|never|don't|do not|exclude|excluding|disable|none)\b/i.test(
    text
  );
}

function detectCustomerAccountPositiveIntent(text: string): boolean {
  const positiveMatch =
    /\b(customers?|users?|clients?)\b.*\b(must|need|have to|should|will|require|required)\b.*\b(accounts?|logins?|sign[\s-]?in|register|registration)\b/i.test(
      text
    ) ||
    /\b(require|mandatory|enable|add|with)\b.*\b(customer\s+)?(accounts?|login|sign[\s-]?in)\b/i.test(
      text
    );
  if (!positiveMatch) return false;
  return !/\b(no|not|without|never|don't|do not)\s+(customer\s+)?(accounts?|login|sign[\s-]?in)\b/i.test(
    text
  );
}

function extractSubjectKeywords(constraintText: string): string[] {
  const stopWords = new Set([
    'no',
    'not',
    'without',
    'never',
    'exclude',
    'excluded',
    'none',
    'for',
    'the',
    'and',
    'or',
    'to',
    'a',
    'an',
  ]);
  return constraintText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
}

function detectReplyConflict(
  reply: RecordedReply,
  activeRequirements: RequirementItem[],
  capabilities: CapabilityState[]
): ConflictFlag | null {
  const decision = reply.decisionId ? getDecisionNode(reply.decisionId) : undefined;
  const selectedOptions = reply.selectedOptions ?? [];

  // 1. Incompatible options inside the reply itself
  if (decision && selectedOptions.length > 0) {
    const comboErr = validateDecisionOptionSelection(decision, selectedOptions);
    if (comboErr) {
      return {
        id: `conflict_combo_${decision.id}_${reply.id}`,
        existingItemId: `decision:${decision.id}`,
        replyId: reply.id,
        description: comboErr,
        resolved: false,
      };
    }
  }

  // 2. Contradiction with explicit actor-scoped capability exclusions / negative constraints
  const negativeConstraints = activeRequirements.filter(
    (r) =>
      r.status === 'Confirmed' &&
      r.polarity === 'negative_constraint' &&
      !r.supersededBy &&
      r.reviewState !== 'rejected'
  );

  for (const existing of negativeConstraints) {
    // Customer accounts exclusion vs positive customer account selection or text
    if (
      existing.capabilityId === 'access' &&
      existing.actor === 'customer'
    ) {
      const selectsCustomerAccount =
        reply.decisionId === 'customer_authentication' &&
        selectedOptions.some(
          (opt) => opt === 'required_account' || opt === 'optional_account'
        );
      if (
        selectsCustomerAccount ||
        detectCustomerAccountPositiveIntent(reply.text)
      ) {
        return {
          id: `conflict_${existing.id}_${reply.id}`,
          existingItemId: existing.id,
          replyId: reply.id,
          description: `Reply ("${reply.text}") contradicts confirmed constraint "${existing.value}". Human resolution required.`,
          resolved: false,
        };
      }
    }

    // Generic negative constraint vs affirmative reply on same capability or keywords
    if (
      decision &&
      existing.capabilityId &&
      decision.capabilityId === existing.capabilityId &&
      decision.actor === existing.actor &&
      selectedOptions.some(
        (opt) =>
          opt !== 'guest_only' &&
          opt !== 'no_online_payment' &&
          opt !== 'no_deposit' &&
          opt !== 'undecided'
      )
    ) {
      return {
        id: `conflict_${existing.id}_${reply.id}`,
        existingItemId: existing.id,
        replyId: reply.id,
        description: `Reply ("${reply.text}") contradicts confirmed constraint "${existing.value}". Human resolution required.`,
        resolved: false,
      };
    }

    const keywords = extractSubjectKeywords(existing.value);
    if (keywords.length >= 2) {
      const lowerReply = reply.text.toLowerCase();
      const matched = keywords.filter((kw) => lowerReply.includes(kw));
      const affirmative =
        /\b(must|need|require|required|enable|add|include|want|will)\b/i.test(
          reply.text
        ) && !hasNegationPrefix(reply.text);
      if (matched.length >= 2 && affirmative) {
        return {
          id: `conflict_${existing.id}_${reply.id}`,
          existingItemId: existing.id,
          replyId: reply.id,
          description: `Reply ("${reply.text}") contradicts confirmed constraint "${existing.value}". Human resolution required.`,
          resolved: false,
        };
      }
    }
  }

  // Also check excluded capabilities even if no negative_constraint explicitItem existed
  const customerAccessExcluded = isCapabilityActorExcluded(
    capabilities,
    'access',
    'customer'
  );
  if (
    customerAccessExcluded &&
    (detectCustomerAccountPositiveIntent(reply.text) ||
      (reply.decisionId === 'customer_authentication' &&
        selectedOptions.some(
          (o) => o === 'required_account' || o === 'optional_account'
        )))
  ) {
    return {
      id: `conflict_cap_access_customer_${reply.id}`,
      existingItemId: 'cap_access_customer',
      replyId: reply.id,
      description: `Reply ("${reply.text}") contradicts excluded customer access capability. Human resolution required.`,
      resolved: false,
    };
  }

  // 3. Contradiction with existing Confirmed value for the same decision/field
  if (decision) {
    const existingForDecision = activeRequirements.find(
      (r) =>
        r.status === 'Confirmed' &&
        !r.supersededBy &&
        r.reviewState !== 'rejected' &&
        (r.decisionId === decision.id || r.field === decision.field)
    );
    if (existingForDecision) {
      const nextSummary = formatReplyValue(decision, reply);
      if (
        nextSummary.trim().toLowerCase() !==
        existingForDecision.value.trim().toLowerCase()
      ) {
        return {
          id: `conflict_${existingForDecision.id}_${reply.id}`,
          existingItemId: existingForDecision.id,
          replyId: reply.id,
          description: `Reply ("${reply.text}") conflicts with already-confirmed ${decision.field} ("${existingForDecision.value}").`,
          resolved: false,
        };
      }
    }
  }

  return null;
}

function formatReplyValue(
  decision: DecisionNode | undefined,
  reply: RecordedReply
): string {
  const opts = (reply.selectedOptions ?? []).filter((o) => o !== 'undecided');
  if (decision && opts.length > 0) {
    const labels = opts.map((optId) => {
      const found = decision.options?.find((o) => o.id === optId);
      return found ? found.label : optId;
    });
    const labelStr = labels.join(' + ');
    if (reply.text && reply.text.trim().length > 0) {
      return `${labelStr} — ${reply.text.trim()}`;
    }
    return labelStr;
  }
  return reply.text.trim();
}

function isSubstantiveReply(reply: RecordedReply): boolean {
  const opts = reply.selectedOptions ?? [];
  const onlyUndecided =
    opts.length > 0 &&
    opts.every((o) => o === 'undecided') &&
    (!reply.text || /^undecided$/i.test(reply.text.trim()));
  if (onlyUndecided) return false;
  return opts.length > 0 || reply.text.trim().length > 0;
}

function computeStateInternal(
  params: EvaluateProjectStateParams
): ProjectState {
  const {
    originalRequest,
    mapping,
    mappingMode,
    recordedReplies = [],
    manualEdits = {},
    userOverrides = [],
    priorConflicts = [],
  } = params;

  const verified = verifyMappingCandidates(originalRequest, mapping, {
    allowUnquotedManual: mappingMode === 'manual',
  });

  const capabilities = deepClone(verified.capabilities);
  const requirements: RequirementItem[] = [
    ...deepClone(verified.explicitItems),
    ...deepClone(verified.vagueTerms),
  ];

  // Ensure verified excluded capabilities also surface as Confirmed negative constraints
  for (const cap of capabilities) {
    if (
      cap.applicability === 'excluded' &&
      cap.reviewState !== 'unverified_quote'
    ) {
      const alreadyExists = requirements.some(
        (r) =>
          r.polarity === 'negative_constraint' &&
          r.capabilityId === cap.id &&
          r.actor === cap.actor
      );
      if (!alreadyExists) {
        requirements.push({
          id: `req_excl_${cap.id}_${cap.actor}`,
          field: `${cap.id}_${cap.actor}_exclusion`,
          value: cap.constraint || `No ${cap.id} for ${cap.actor}`,
          status: 'Confirmed',
          applicability: 'excluded',
          polarity: 'negative_constraint',
          owner: 'shared',
          actor: cap.actor,
          spans: deepClone(cap.spans),
          reason: `Explicit actor-scoped exclusion for ${cap.actor}.`,
          reviewState: cap.reviewState,
          capabilityId: cap.id,
        });
      }
    }
  }

  // Apply user review overrides (Confirm / Reject), never promoting unverified_quote
  for (const override of userOverrides) {
    const target = requirements.find((r) => r.id === override.itemId);
    if (!target) continue;
    if (target.reviewState === 'unverified_quote') {
      if (override.reviewState === 'rejected') {
        target.reviewState = 'rejected';
        target.applicability = 'inactive';
      }
      continue;
    }
    target.reviewState = override.reviewState;
    if (override.reviewState === 'rejected') {
      target.applicability = 'inactive';
    } else if (override.status) {
      target.status = override.status;
    }
  }

  const priorConflictByReply = new Map<string, ConflictFlag>(
    priorConflicts.map((c) => [c.replyId, deepClone(c)])
  );
  const conflicts: ConflictFlag[] = [];
  const selectedOptionsByDecision = new Map<string, string[]>();

  for (const reply of recordedReplies) {
    const existingConflict = priorConflictByReply.get(reply.id);

    if (existingConflict?.resolved) {
      conflicts.push(existingConflict);
      if (existingConflict.resolution === 'keep_original') {
        continue;
      }
      if (existingConflict.resolution === 'supersede_with_reply') {
        const supersededItem = requirements.find(
          (r) => r.id === existingConflict.existingItemId
        );
        if (supersededItem) {
          supersededItem.supersededBy = reply.id;
          supersededItem.applicability = 'inactive';
        }
        // If superseding an actor exclusion on capability, lift the exclusion
        if (
          supersededItem?.capabilityId &&
          supersededItem.polarity === 'negative_constraint'
        ) {
          for (const cap of capabilities) {
            if (
              cap.id === supersededItem.capabilityId &&
              cap.actor === supersededItem.actor &&
              cap.applicability === 'excluded'
            ) {
              cap.applicability = 'applicable';
              cap.constraint = undefined;
            }
          }
        }
        if (existingConflict.existingItemId === 'cap_access_customer') {
          for (const cap of capabilities) {
            if (cap.id === 'access' && cap.actor === 'customer') {
              cap.applicability = 'applicable';
              cap.constraint = undefined;
            }
          }
        }
      }
    } else {
      const detected = detectReplyConflict(reply, requirements, capabilities);
      if (detected) {
        conflicts.push(
          existingConflict ? { ...detected, id: existingConflict.id } : detected
        );
        continue;
      }
    }

    const decision = reply.decisionId
      ? getDecisionNode(reply.decisionId)
      : undefined;

    if (!isSubstantiveReply(reply)) continue;

    const concreteOptions = (reply.selectedOptions ?? []).filter(
      (o) => o !== 'undecided' && o !== 'other'
    );
    if (decision && concreteOptions.length > 0) {
      selectedOptionsByDecision.set(decision.id, concreteOptions);
    }

    const formattedValue = formatReplyValue(decision, reply);
    const replyReqId = `req_reply_${reply.id}`;
    requirements.push({
      id: replyReqId,
      field: decision?.field ?? `reply_${reply.id}`,
      value: formattedValue,
      status: 'Confirmed',
      applicability: 'applicable',
      polarity: 'positive',
      owner: decision?.owner ?? 'shared',
      actor: decision?.actor ?? 'general',
      spans: [
        {
          sourceId: reply.id,
          start: 0,
          end: reply.text.length,
          quote: reply.text,
          verified: true,
        },
      ],
      reason: `Confirmed via recorded client reply (${reply.sourceNote}).`,
      reviewState: 'human_verified',
      decisionId: decision?.id,
      capabilityId: decision?.capabilityId,
      mergeGroup: decision?.mergeGroup,
    });

    // Supersede vague terms in the same mergeGroup once answered by a reply
    if (decision?.mergeGroup) {
      for (const req of requirements) {
        if (
          req.status === 'Unclear' &&
          req.mergeGroup === decision.mergeGroup &&
          !req.supersededBy
        ) {
          req.supersededBy = reply.id;
        }
      }
    }
  }

  // Record manual brief edits explicitly as user_edited_unverified without client evidence
  const cleanManualEdits: Partial<DraftBrief> = {};
  for (const [key, val] of Object.entries(manualEdits)) {
    if (key === 'deliverablesChecklist') continue;
    if (typeof val === 'string' && val.trim().length > 0) {
      (cleanManualEdits as Record<string, string>)[key] = val.trim();
      requirements.push({
        id: `req_manual_edit_${key}`,
        field: `manual_edit_${key}`,
        value: val.trim(),
        status: 'Unclear',
        applicability: 'conditional',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        spans: [],
        reason: `Inline manual brief edit to '${key}' without supporting client evidence.`,
        reviewState: 'user_edited_unverified',
      });
    }
  }

  // Traverse active decision graph
  const activeDecisions = resolveActiveDecisionGraph(
    capabilities,
    selectedOptionsByDecision
  );

  // Materialize Missing gap items for unanswered active decisions
  for (const decision of activeDecisions) {
    const alreadyAnswered = requirements.some(
      (r) =>
        r.status === 'Confirmed' &&
        !r.supersededBy &&
        r.reviewState !== 'rejected' &&
        r.reviewState !== 'unverified_quote' &&
        r.reviewState !== 'user_edited_unverified' &&
        (r.decisionId === decision.id || r.field === decision.field)
    );
    if (!alreadyAnswered) {
      requirements.push({
        id: `req_missing_${decision.id}`,
        field: decision.field,
        value: 'To be confirmed',
        status: 'Missing',
        applicability: 'applicable',
        polarity: 'positive',
        owner: decision.owner,
        actor: decision.actor,
        spans: [],
        reason: decision.reason,
        reviewState: 'human_verified',
        decisionId: decision.id,
        capabilityId: decision.capabilityId,
        mergeGroup: decision.mergeGroup,
      });
    }
  }

  const { questions, blockers } = rankClarificationQuestions(
    requirements,
    activeDecisions,
    recordedReplies,
    { conflicts }
  );

  const draftBrief = buildDraftBrief(requirements, cleanManualEdits);

  return {
    originalRequest,
    mappingMode,
    capabilities,
    requirements,
    unmappedCandidates: verified.unmappedCandidates,
    recordedReplies: deepClone(recordedReplies),
    conflicts,
    manualBriefEdits: cleanManualEdits,
    questions,
    blockers,
    draftBrief,
  };
}

/**
 * Evaluates a client request + mapping + recorded replies + manual edits into a
 * complete, deterministic `ProjectState` in memory (<100ms, zero network/DOM access).
 */
export function evaluateProjectState(
  params: EvaluateProjectStateParams
): ProjectState {
  return computeStateInternal(params);
}

/**
 * Appends a client clarification reply to `recordedReplies` without mutating
 * `originalRequest` or earlier constraints. Contradictory replies emit an unresolved
 * `ConflictFlag` instead of silently overwriting confirmed requirements.
 */
export function recordClientReply(
  state: ProjectState,
  reply: RecordedReply
): ProjectState {
  const nextReplies = [...deepClone(state.recordedReplies), deepClone(reply)];
  const reconstructedMapping = reconstructMappingFromState(state);

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructedMapping,
    mappingMode: state.mappingMode,
    recordedReplies: nextReplies,
    manualEdits: state.manualBriefEdits,
    userOverrides: extractOverridesFromState(state),
    priorConflicts: state.conflicts,
  });
}

/**
 * Resolves an explicit `ConflictFlag` by either keeping the original requirement/constraint
 * or superseding it with the contradicting reply (preserving provenance via `supersededBy`).
 */
export function resolveConflict(
  state: ProjectState,
  conflictId: string,
  action: 'keep_original' | 'supersede_with_reply'
): ProjectState {
  const nextConflicts = deepClone(state.conflicts).map((c) =>
    c.id === conflictId ? { ...c, resolved: true, resolution: action } : c
  );

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: state.recordedReplies,
    manualEdits: state.manualBriefEdits,
    userOverrides: extractOverridesFromState(state),
    priorConflicts: nextConflicts,
  });
}

/**
 * Constructs a `SemanticMappingCandidate` directly from user-selected capabilities
 * in Manual Mode so the full reasoning graph runs locally with zero AI calls.
 */
export function createManualMapping(
  originalRequest: string,
  selectedCapabilities: Array<{
    id: CapabilityId;
    actor: ActorType;
    excluded?: boolean;
    quote?: string;
  }>
): SemanticMappingCandidate {
  const capabilities: SemanticMappingCandidate['capabilities'] = [];
  const explicitItems: SemanticMappingCandidate['explicitItems'] = [];
  const unmappedCandidates: SemanticMappingCandidate['unmappedCandidates'] = [];

  for (const sel of selectedCapabilities) {
    if (!isValidCapabilityId(sel.id)) {
      unmappedCandidates.push({
        label: String(sel.id),
        quote: sel.quote ?? '',
        proposedDecisions: [],
        rationale: `Unknown capability ID '${String(sel.id)}' outside 8-module registry.`,
      });
      continue;
    }

    const span = sel.quote ? verifyQuoteSpan(originalRequest, sel.quote) : null;
    const verifiedQuote = span ? span.quote : '';

    capabilities.push({
      id: sel.id,
      actor: sel.actor,
      applicability: sel.excluded ? 'excluded' : 'candidate_active',
      constraint: sel.excluded
        ? verifiedQuote || `Excluded ${sel.id} for ${sel.actor}`
        : undefined,
      quote: verifiedQuote,
      confidence: 'high',
    });

    if (sel.excluded) {
      explicitItems.push({
        field: `${sel.id}_${sel.actor}_exclusion`,
        value: verifiedQuote || `No ${sel.id} for ${sel.actor}`,
        status: 'Confirmed',
        polarity: 'negative_constraint',
        owner: 'shared',
        actor: sel.actor,
        quote: verifiedQuote,
        reason: `Manual Mode exclusion for ${sel.id} (${sel.actor}).`,
        capabilityId: sel.id,
      });
    }
  }

  return {
    goal: originalRequest.trim(),
    capabilities,
    explicitItems,
    vagueTerms: [],
    unmappedCandidates,
  };
}

function reconstructMappingFromState(
  state: ProjectState
): SemanticMappingCandidate {
  const capabilities: SemanticMappingCandidate['capabilities'] = [];
  for (const cap of state.capabilities) {
    // Only preserve original/verified or unverified candidate entries (exclude runtime option activations without spans unless manual)
    if (
      cap.spans.length === 0 &&
      cap.reviewState === 'human_verified' &&
      state.mappingMode === 'ai'
    ) {
      continue;
    }
    capabilities.push({
      id: cap.id,
      actor: cap.actor,
      applicability:
        cap.applicability === 'excluded' ? 'excluded' : 'candidate_active',
      constraint: cap.constraint,
      quote:
        cap.spans[0]?.quote ??
        cap.unverifiedQuote ??
        '',
      confidence: cap.confidence,
    });
  }

  const explicitItems: SemanticMappingCandidate['explicitItems'] = [];
  const vagueTerms: SemanticMappingCandidate['vagueTerms'] = [];

  for (const req of state.requirements) {
    if (
      req.id.startsWith('req_missing_') ||
      req.id.startsWith('req_reply_') ||
      req.id.startsWith('req_manual_edit_') ||
      req.id.startsWith('req_excl_')
    ) {
      continue;
    }
    if (req.id.startsWith('req_vague_')) {
      const catMatch = req.field.match(/^vague_([a-z_]+?)_/);
      const category = (catMatch?.[1] ??
        'open_scope') as SemanticMappingCandidate['vagueTerms'][number]['category'];
      vagueTerms.push({
        term: req.value,
        category,
        quote: req.spans[0]?.quote ?? req.unverifiedQuote ?? '',
        reason: req.reason,
      });
      continue;
    }
    explicitItems.push({
      field: req.field,
      value: req.value,
      status: req.status === 'Confirmed' ? 'Confirmed' : 'Unclear',
      polarity: req.polarity,
      owner: req.owner,
      actor: req.actor,
      quote: req.spans[0]?.quote ?? req.unverifiedQuote ?? '',
      reason: req.reason,
      capabilityId: req.capabilityId,
    });
  }

  const unmappedCandidates: SemanticMappingCandidate['unmappedCandidates'] =
    state.unmappedCandidates.map((u) => ({
      label: u.label,
      quote: u.quote,
      proposedDecisions: [...u.proposedDecisions],
      rationale: u.rationale,
    }));

  return {
    goal: state.draftBrief.projectGoal,
    capabilities,
    explicitItems,
    vagueTerms,
    unmappedCandidates,
  };
}

function extractOverridesFromState(state: ProjectState): UserItemOverride[] {
  const overrides: UserItemOverride[] = [];
  for (const req of state.requirements) {
    if (
      req.id.startsWith('req_exp_') &&
      (req.reviewState === 'human_verified' || req.reviewState === 'rejected')
    ) {
      overrides.push({
        itemId: req.id,
        reviewState: req.reviewState,
        status: req.status,
      });
    }
  }
  return overrides;
}

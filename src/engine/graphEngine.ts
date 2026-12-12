import type {
  ActorType,
  CapabilityId,
  CapabilityReviewOverride,
  CapabilityState,
  ConflictFlag,
  DecisionNode,
  DraftBrief,
  EditableBriefField,
  ManualEditRecord,
  ManualExplicitItemInput,
  ProjectState,
  RecordedReply,
  RequirementItem,
  RequirementStatus,
  SemanticMappingCandidate,
  UserItemOverride,
} from '../types/brief';
import {
  buildDraftBrief,
  buildVerifiedBaseBrief,
  TO_BE_CONFIRMED,
} from './briefBuilder';
import {
  cloneValue,
  hasNonMandatoryAuthPolicy,
  isCapabilityActorExcluded,
  resolveActiveDecisionGraph,
  validateDecisionRegistrySyntax,
  validateDecisionSelection,
} from './decisionValidator';
import {
  isItemConfirmedInScope,
  rankClarificationQuestions,
} from './questionRanker';
import { verifyMappingCandidates } from './quoteVerifier';
import {
  getCapabilityModule,
  getDecisionNode,
  isValidCapabilityId,
  REGISTRY,
} from './registry';

export {
  getCapabilityApplicability,
  isCapabilityActorExcluded,
  resolveActiveDecisionGraph,
} from './decisionValidator';

/** Input parameters for evaluating full session project state. */
export interface EvaluateProjectStateParams {
  originalRequest: string;
  mapping: SemanticMappingCandidate;
  mappingMode: 'ai' | 'manual';
  recordedReplies?: RecordedReply[];
  manualEdits?: Partial<DraftBrief>;
  manualEditKinds?: Partial<Record<EditableBriefField, 'wording_edit' | 'unverified_fact'>>;
  userOverrides?: UserItemOverride[];
  capabilityOverrides?: CapabilityReviewOverride[];
  priorConflicts?: ConflictFlag[];
}

/** Deterministic deep clone helper (zero external dependencies). */
export function deepClone<T>(value: T): T {
  return cloneValue(value);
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
    ) ||
    /\bmake\s+(customer\s+)?(accounts?|login)\s+(required|mandatory)\b/i.test(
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
    'must',
    'should',
    'need',
  ]);
  return constraintText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
}

function formatReplyValue(
  decision: DecisionNode | undefined,
  reply: RecordedReply
): string {
  const opts = (reply.selectedOptions ?? []).filter(
    (o) => o !== 'undecided' && o !== 'other'
  );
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

function detectReplyConflict(
  reply: RecordedReply,
  activeRequirements: RequirementItem[],
  capabilities: CapabilityState[],
  selectedOptionsByDecision: Map<string, string[]>
): ConflictFlag | null {
  const decision = reply.decisionId ? getDecisionNode(reply.decisionId) : undefined;
  const selectedOptions = reply.selectedOptions ?? [];

  // 1. Incompatible options inside the reply itself on an active decision
  if (decision && selectedOptions.length > 0) {
    const activeIds = new Set(
      resolveActiveDecisionGraph(capabilities, selectedOptionsByDecision).map(
        (d) => d.id
      )
    );
    if (activeIds.has(decision.id)) {
      const unique = Array.from(new Set(selectedOptions));
      for (const [a, b] of decision.incompatiblePairs ?? []) {
        if (unique.includes(a) && unique.includes(b)) {
          return {
            id: `conflict_combo_${decision.id}_${reply.id}`,
            existingItemId: `decision:${decision.id}`,
            replyId: reply.id,
            description: `Incompatible options selected on '${decision.id}': '${a}' cannot be combined with '${b}'.`,
            resolved: false,
          };
        }
      }
      if (!decision.allowMultiple && unique.length > 1) {
        return {
          id: `conflict_combo_${decision.id}_${reply.id}`,
          existingItemId: `decision:${decision.id}`,
          replyId: reply.id,
          description: `Decision '${decision.id}' allows only one option, but multiple were selected (${unique.join(', ')}).`,
          resolved: false,
        };
      }
    }
  }

  // 2. Contradiction with verified negative constraints (prohibited vs non-mandatory)
  const verifiedConstraints = activeRequirements.filter((r) =>
    isItemConfirmedInScope(r) && r.polarity === 'negative_constraint'
  );

  const isNonMandatoryCustomerAuth = hasNonMandatoryAuthPolicy(
    capabilities,
    activeRequirements,
    'access',
    'customer'
  );

  for (const existing of verifiedConstraints) {
    if (existing.capabilityId === 'access' && existing.actor === 'customer') {
      if (isNonMandatoryCustomerAuth) {
        // Non-mandatory policy allows optional_account / guest_only; only mandatory accounts conflict
        const selectsMandatory =
          reply.decisionId === 'customer_authentication' &&
          selectedOptions.includes('required_account');
        if (
          selectsMandatory ||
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
        continue;
      }

      // Prohibited customer accounts
      const selectsCustomerAccount =
        reply.decisionId === 'customer_authentication' &&
        selectedOptions.some(
          (opt) =>
            opt === 'required_account' ||
            opt === 'optional_account' ||
            (opt !== 'guest_only' &&
              reply.text.trim().length > 0 &&
              !hasNegationPrefix(reply.text))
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
      continue;
    }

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
          opt !== 'standard_only' &&
          opt !== 'undecided' &&
          opt !== 'other'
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
        /\b(must|need|require|required|enable|add|include|want|will|support|build|create|accept|allow|launch|offer|provide|use)\b/i.test(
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

  if (
    isNonMandatoryCustomerAuth &&
    ((reply.decisionId === 'customer_authentication' &&
      selectedOptions.some(
        (opt) =>
          opt === 'required_account' ||
          (opt !== 'guest_only' &&
            opt !== 'optional_account' &&
            opt !== 'other' &&
            opt !== 'undecided')
      )) ||
      detectCustomerAccountPositiveIntent(reply.text))
  ) {
    return {
      id: `conflict_non_mandatory_access_customer_${reply.id}`,
      existingItemId: 'cap_access_customer_non_mandatory',
      replyId: reply.id,
      description: `Reply ("${reply.text}") contradicts verified non-mandatory customer access policy. Human resolution required.`,
      resolved: false,
    };
  }

  // Verified excluded capability even without separate explicit negative item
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
          (o) =>
            o === 'required_account' ||
            o === 'optional_account' ||
            (o !== 'guest_only' &&
              reply.text.trim().length > 0 &&
              !hasNegationPrefix(reply.text))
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

  // 3. Contradiction with existing human-verified Confirmed value for the same decision/field
  if (decision) {
    const existingForDecision = activeRequirements.find(
      (r) =>
        isItemConfirmedInScope(r) &&
        ((r.decisionId === decision.id &&
          (r.id.startsWith('req_reply_') ||
            Boolean(r.selectedOptions?.some((o) => o !== 'undecided' && o !== 'other')))) ||
          (!r.decisionId && r.field === decision.field))
    );
    if (existingForDecision) {
      const replySyntax = validateDecisionRegistrySyntax(
        decision.id,
        selectedOptions
      );

      if (selectedOptions.length > 0 && !replySyntax.valid) {
        return {
          id: `conflict_${existingForDecision.id}_${reply.id}`,
          existingItemId: existingForDecision.id,
          replyId: reply.id,
          description: `Reply contains invalid option(s) (${selectedOptions.join(', ')}) conflicting with already-confirmed ${decision.field} ("${existingForDecision.value}").`,
          resolved: false,
        };
      }

      const isUndecidedAttempt =
        replySyntax.openEndedOptions.includes('undecided') ||
        (selectedOptions.length === 0 &&
          /^(undecided|tbd|to be confirmed|not sure|unsure|haven't decided|have not decided|we have not decided|not decided yet|open)/i.test(
            reply.text.trim()
          ));
      if (isUndecidedAttempt) {
        return {
          id: `conflict_${existingForDecision.id}_${reply.id}`,
          existingItemId: existingForDecision.id,
          replyId: reply.id,
          description: `Reply leaves already-confirmed ${decision.field} ("${existingForDecision.value}") undecided. Human resolution required.`,
          resolved: false,
        };
      }

      const sameConcreteSet =
        replySyntax.concreteOptions.length > 0 &&
        existingForDecision.selectedOptions &&
        existingForDecision.selectedOptions.length === replySyntax.concreteOptions.length &&
        replySyntax.concreteOptions.every((o) =>
          existingForDecision.selectedOptions!.includes(o)
        );
      if (
        sameConcreteSet &&
        (reply.text.trim().length === 0 ||
          formatReplyValue(decision, reply).trim().toLowerCase() ===
            existingForDecision.value.trim().toLowerCase())
      ) {
        return null;
      }

      const nextSummary = formatReplyValue(decision, reply);
      if (
        replySyntax.openEndedOptions.includes('other') ||
        (nextSummary.trim().length > 0 &&
          nextSummary.trim().toLowerCase() !==
            existingForDecision.value.trim().toLowerCase())
      ) {
        return {
          id: `conflict_${existingForDecision.id}_${reply.id}`,
          existingItemId: existingForDecision.id,
          replyId: reply.id,
          description: `Reply ("${reply.text || selectedOptions.join(', ')}") conflicts with already-confirmed ${decision.field} ("${existingForDecision.value}").`,
          resolved: false,
        };
      }
    }
  }

  return null;
}

function applyCapabilityOverride(
  cap: CapabilityState,
  override: CapabilityReviewOverride
): void {
  // Invalid or absent evidence can never be promoted to verified client capability facts
  if (
    cap.evidenceStatus === 'invalid_evidence' ||
    cap.reviewState === 'unverified_quote'
  ) {
    if (override.reviewState === 'rejected') {
      cap.reviewState = 'rejected';
      cap.applicability = 'inactive';
    }
    return;
  }

  if (cap.evidenceStatus === 'absent_evidence') {
    if (override.reviewState === 'rejected') {
      cap.reviewState = 'rejected';
      cap.applicability = 'inactive';
    }
    // Absent evidence cannot establish confirmed exclusions or verified positive requirements
    return;
  }

  if (override.reviewState === 'rejected') {
    cap.reviewState = 'rejected';
    // Rejecting a proposed exclusion restores normal clarification behavior instead of leaving it excluded
    cap.applicability =
      cap.proposedApplicability === 'excluded' ? 'conditional' : 'inactive';
    return;
  }

  // Ambiguous repeated spans require explicit span selection before semantic verification
  if (cap.hasAmbiguousEvidence && cap.candidateSpans?.length) {
    const idx = override.selectedSpanIndex;
    if (
      idx === undefined ||
      idx < 0 ||
      idx >= cap.candidateSpans.length
    ) {
      return;
    }
    cap.spans = [cap.candidateSpans[idx]];
    cap.selectedSpanIndex = idx;
    cap.hasAmbiguousEvidence = false;
    cap.evidenceStatus = 'verified_source';
  }

  cap.reviewState = 'human_verified';
  if (cap.proposedApplicability === 'excluded') {
    cap.applicability =
      cap.accessPolicy === 'non_mandatory' ? 'applicable' : 'excluded';
  } else {
    cap.applicability = 'applicable';
  }
}

function computeStateInternal(params: EvaluateProjectStateParams): ProjectState {
  const {
    originalRequest,
    mapping,
    mappingMode,
    recordedReplies = [],
    manualEdits = {},
    manualEditKinds = {},
    userOverrides = [],
    capabilityOverrides = [],
    priorConflicts = [],
  } = params;

  const verified = verifyMappingCandidates(originalRequest, mapping, {
    mappingMode,
  });

  const capabilities = cloneValue(verified.capabilities);
  const requirements: RequirementItem[] = [
    ...cloneValue(verified.explicitItems),
    ...cloneValue(verified.vagueTerms),
  ];

  // 1. Apply capability-level human review overrides
  for (const capOverride of capabilityOverrides) {
    const targetCap = capabilities.find(
      (c) => c.id === capOverride.capabilityId && c.actor === capOverride.actor
    );
    if (!targetCap) continue;
    applyCapabilityOverride(targetCap, capOverride);
  }

  // 2. Apply item-level human review overrides (strictly respecting evidence integrity & capability status)
  for (const override of userOverrides) {
    const target = requirements.find((r) => r.id === override.itemId);
    if (!target) continue;

    if (
      target.evidenceStatus === 'invalid_evidence' ||
      target.evidenceStatus === 'absent_evidence' ||
      target.reviewState === 'unverified_quote'
    ) {
      if (override.reviewState === 'rejected') {
        target.reviewState = 'rejected';
        target.applicability = 'inactive';
      }
      continue;
    }

    if (override.reviewState === 'rejected') {
      target.reviewState = 'rejected';
      target.applicability = 'inactive';
      // Rejecting a proposed negative constraint exclusion restores capability clarification
      if (
        target.polarity === 'negative_constraint' &&
        target.capabilityId
      ) {
        const linkedCap = capabilities.find(
          (c) =>
            c.id === target.capabilityId &&
            c.actor === target.actor &&
            c.proposedApplicability === 'excluded'
        );
        if (linkedCap) {
          linkedCap.reviewState = 'rejected';
          linkedCap.applicability = 'conditional';
        }
      }
      continue;
    }

    // Ambiguous repeated spans require explicit selectedSpanIndex before verification
    if (target.hasAmbiguousEvidence && target.candidateSpans?.length) {
      const idx = override.selectedSpanIndex;
      if (
        idx === undefined ||
        idx < 0 ||
        idx >= target.candidateSpans.length
      ) {
        continue;
      }
      target.spans = [target.candidateSpans[idx]];
      target.selectedSpanIndex = idx;
      target.hasAmbiguousEvidence = false;
      target.evidenceStatus = 'verified_source';
    }

    // Cannot approve an item belonging to an explicitly rejected positive capability
    if (target.capabilityId && target.polarity === 'positive') {
      const matchingCap = capabilities.find(
        (c) =>
          c.id === target.capabilityId &&
          (c.actor === target.actor || c.actor === 'general' || target.owner === 'shared')
      );
      if (matchingCap && matchingCap.reviewState === 'rejected') {
        continue;
      }
    }

    target.reviewState = 'human_verified';
    if (override.status) {
      target.status = override.status;
    }
    if (!target.decisionId && target.status === 'Confirmed') {
      target.applicability =
        target.polarity === 'negative_constraint' ? 'excluded' : 'applicable';
    }

    // Approving a verified exclusion item also verifies its linked capability exclusion
    if (target.polarity === 'negative_constraint' && target.capabilityId) {
      const linkedCap = capabilities.find(
        (c) =>
          c.id === target.capabilityId &&
          c.actor === target.actor &&
          c.proposedApplicability === 'excluded' &&
          c.reviewState === 'ai_candidate' &&
          c.evidenceStatus === 'verified_source'
      );
      if (linkedCap) {
        linkedCap.reviewState = 'human_verified';
        linkedCap.applicability =
          linkedCap.accessPolicy === 'non_mandatory'
            ? 'applicable'
            : 'excluded';
      }
    }
  }

  // Propagate capability rejections to unreviewed items on that capability
  for (const cap of capabilities) {
    if (cap.reviewState !== 'rejected') continue;
    for (const req of requirements) {
      if (req.capabilityId !== cap.id || req.actor !== cap.actor) continue;
      if (req.reviewState !== 'ai_candidate') continue;
      if (cap.proposedApplicability === 'excluded') {
        if (req.polarity === 'negative_constraint') {
          req.reviewState = 'rejected';
          req.applicability = 'inactive';
        }
      } else {
        req.reviewState = 'rejected';
        req.applicability = 'inactive';
      }
    }
  }

  // 3. Ensure human-verified excluded capabilities surface as Confirmed negative constraints
  for (const cap of capabilities) {
    if (
      cap.applicability === 'excluded' &&
      cap.reviewState === 'human_verified' &&
      cap.evidenceStatus === 'verified_source'
    ) {
      const alreadyExists = requirements.some(
        (r) =>
          r.polarity === 'negative_constraint' &&
          r.capabilityId === cap.id &&
          r.actor === cap.actor &&
          r.reviewState !== 'rejected'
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
          spans: cloneValue(cap.spans),
          evidenceStatus: 'verified_source',
          reason: `Verified actor-scoped exclusion for ${cap.actor}.`,
          reviewState: 'human_verified',
          capabilityId: cap.id,
        });
      }
    }

    // P1-2: Uncertain capability asks for human confirmation before activating full module graph
    if (
      cap.confidence === 'uncertain' &&
      cap.reviewState === 'ai_candidate' &&
      cap.applicability === 'conditional' &&
      cap.evidenceStatus === 'verified_source'
    ) {
      const mod = getCapabilityModule(cap.id);
      requirements.push({
        id: `req_confirm_cap_${cap.id}_${cap.actor}`,
        field: `confirm_capability_${cap.id}`,
        value: mod?.name ?? cap.id,
        status: 'Unclear',
        applicability: 'conditional',
        polarity: 'positive',
        owner: 'shared',
        actor: cap.actor,
        spans: cloneValue(cap.spans),
        evidenceStatus: 'verified_source',
        reason: `AI mapped "${cap.spans[0]?.quote ?? cap.id}" with uncertain confidence; confirm whether ${mod?.name ?? cap.id} is actually needed.`,
        reviewState: 'ai_candidate',
        capabilityId: cap.id,
      });
    }
  }

  // 4. Validate and apply accepted initial explicit decisions (E1 / P0-3) via shared validator
  const selectedOptionsByDecision = new Map<string, string[]>();

  // 4a. Reject ONLY permanently invalid static registry bindings; retain valid temporarily inactive metadata
  for (const item of requirements) {
    if (!item.decisionId && !item.selectedOptions?.length) continue;
    if (!item.decisionId) {
      item.selectedOptions = undefined;
      continue;
    }

    const syntax = validateDecisionRegistrySyntax(
      item.decisionId,
      item.selectedOptions,
      {
        itemActor: item.actor,
        itemCapabilityId: item.capabilityId,
      }
    );
    if (!syntax.valid) {
      item.status = 'Unclear';
      item.applicability = 'conditional';
      item.reason = `${syntax.errors.join(' ')} ${item.reason}`;
      item.decisionId = undefined;
      item.selectedOptions = undefined;
    }
  }

  // 4b. Keep positive items tied to inactive, excluded, or unconfirmed uncertain capabilities pending
  for (const item of requirements) {
    if (item.reviewState !== 'human_verified' || item.status !== 'Confirmed') {
      continue;
    }
    if (item.polarity !== 'positive' || !item.capabilityId) continue;
    const matchingCap = capabilities.find(
      (c) =>
        c.id === item.capabilityId &&
        (c.actor === item.actor || c.actor === 'general' || item.owner === 'shared')
    );
    if (!matchingCap) continue;
    const capBlocked =
      matchingCap.applicability === 'inactive' ||
      matchingCap.applicability === 'excluded' ||
      (matchingCap.applicability === 'conditional' &&
        (matchingCap.confidence === 'uncertain' ||
          matchingCap.proposedApplicability === 'excluded'));
    if (capBlocked) {
      item.applicability = 'conditional';
    }
  }

  // 4c. Mark decision-bound items temporarily conditional before fixpoint activation (prevents inactive child leak)
  for (const item of requirements) {
    if (
      item.decisionId &&
      item.reviewState === 'human_verified' &&
      item.status === 'Confirmed'
    ) {
      item.applicability = 'conditional';
    }
  }

  // 4d. Fixpoint topological activation: parent-first, child-first, and capability-later converge identically
  const activatedDecisionItemIds = new Set<string>();
  let progressed = true;
  let iterations = 0;
  const maxIterations = REGISTRY.decisions.length + 2;

  while (progressed && iterations < maxIterations) {
    progressed = false;
    iterations++;
    const activeIds = new Set(
      resolveActiveDecisionGraph(capabilities, selectedOptionsByDecision).map(
        (d) => d.id
      )
    );

    for (const item of requirements) {
      if (activatedDecisionItemIds.has(item.id)) continue;
      if (!item.decisionId) continue;
      if (item.reviewState !== 'human_verified' || item.status !== 'Confirmed') {
        continue;
      }
      if (item.supersededBy || item.hasAmbiguousEvidence) continue;
      if (item.evidenceStatus !== 'verified_source') continue;

      const validation = validateDecisionSelection({
        decisionId: item.decisionId,
        selectedOptions: item.selectedOptions,
        text: item.value,
        capabilities,
        requirements,
        selectedOptionsByDecision,
        activeDecisionIds: activeIds,
        itemActor: item.actor,
        itemCapabilityId: item.capabilityId,
      });

      if (!validation.valid || !validation.resolved || validation.concreteOptions.length === 0) {
        continue;
      }

      item.applicability =
        item.polarity === 'negative_constraint' ? 'excluded' : 'applicable';
      activatedDecisionItemIds.add(item.id);

      selectedOptionsByDecision.set(
        item.decisionId,
        validation.concreteOptions
      );
      progressed = true;
      const dec = getDecisionNode(item.decisionId);
      if (dec?.mergeGroup) {
        for (const req of requirements) {
          if (
            req.status === 'Unclear' &&
            req.mergeGroup === dec.mergeGroup &&
            !req.supersededBy
          ) {
            req.supersededBy = item.id;
          }
        }
      }
    }
  }

  // 5. Process recorded client replies cleanly using shared validator & conflict detection
  const priorConflictByReply = new Map<string, ConflictFlag>(
    priorConflicts.map((c) => [c.replyId, cloneValue(c)])
  );
  const conflicts: ConflictFlag[] = [];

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
          if (supersededItem.decisionId) {
            selectedOptionsByDecision.delete(supersededItem.decisionId);
          }
        }
        if (
          supersededItem?.capabilityId &&
          supersededItem.polarity === 'negative_constraint'
        ) {
          for (const cap of capabilities) {
            if (
              cap.id === supersededItem.capabilityId &&
              cap.actor === supersededItem.actor &&
              (cap.applicability === 'excluded' ||
                cap.accessPolicy === 'non_mandatory')
            ) {
              cap.applicability = 'applicable';
              cap.accessPolicy = undefined;
              cap.constraint = undefined;
            }
          }
        }
        if (
          existingConflict.existingItemId === 'cap_access_customer' ||
          existingConflict.existingItemId === 'cap_access_customer_non_mandatory'
        ) {
          for (const cap of capabilities) {
            if (cap.id === 'access' && cap.actor === 'customer') {
              cap.applicability = 'applicable';
              cap.accessPolicy = undefined;
              cap.constraint = undefined;
            }
          }
        }
      }
    } else {
      const detected = detectReplyConflict(
        reply,
        requirements,
        capabilities,
        selectedOptionsByDecision
      );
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

    if (reply.decisionId) {
      const validation = validateDecisionSelection({
        decisionId: reply.decisionId,
        selectedOptions: reply.selectedOptions,
        text: reply.text,
        acceptedAsSufficient: reply.acceptedAsSufficient,
        capabilities,
        requirements,
        selectedOptionsByDecision,
      });

      if (!validation.valid) {
        // Invalid decision/option/inactive reply must NOT create confirmed requirement or resolve anything
        continue;
      }

      if (!validation.resolved) {
        // Unresolved replies (`Other` without acceptance, `Undecided`, ambiguous text) stay Unclear and open
        requirements.push({
          id: `req_reply_${reply.id}`,
          field: decision?.field ?? `reply_${reply.id}`,
          value: reply.text.trim() || (reply.selectedOptions ?? []).join(', ') || 'Undecided',
          status: 'Unclear',
          applicability: 'conditional',
          polarity: 'positive',
          owner: decision?.owner ?? 'shared',
          actor: decision?.actor ?? 'general',
          spans:
            reply.text.trim().length > 0
              ? [
                  {
                    sourceId: reply.id,
                    start: 0,
                    end: reply.text.length,
                    quote: reply.text,
                    verified: true,
                  },
                ]
              : [],
          evidenceStatus:
            reply.text.trim().length > 0 ? 'verified_source' : 'absent_evidence',
          reason: `Open/unresolved client reply recorded (${reply.sourceNote}); clarification still required.`,
          reviewState: 'human_verified',
          decisionId: decision?.id,
          selectedOptions: reply.selectedOptions
            ? [...reply.selectedOptions]
            : undefined,
          capabilityId: decision?.capabilityId,
          mergeGroup: decision?.mergeGroup,
        });
        continue;
      }

      if (decision && validation.concreteOptions.length > 0) {
        selectedOptionsByDecision.set(decision.id, validation.concreteOptions);
      }

      const formattedValue = formatReplyValue(decision, reply);
      requirements.push({
        id: `req_reply_${reply.id}`,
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
        evidenceStatus: 'verified_source',
        reason: `Confirmed via recorded client reply (${reply.sourceNote}).`,
        reviewState: 'human_verified',
        decisionId: decision?.id,
        selectedOptions:
          validation.concreteOptions.length > 0
            ? validation.concreteOptions
            : reply.selectedOptions
              ? [...reply.selectedOptions]
              : undefined,
        capabilityId: decision?.capabilityId,
        mergeGroup: decision?.mergeGroup,
      });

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
      continue;
    }

    // Non-decision free-text reply (no decisionId)
    if (reply.text.trim().length === 0) continue;
    requirements.push({
      id: `req_reply_${reply.id}`,
      field: `reply_${reply.id}`,
      value: reply.text.trim(),
      status: 'Confirmed',
      applicability: 'applicable',
      polarity: 'positive',
      owner: 'shared',
      actor: 'general',
      spans: [
        {
          sourceId: reply.id,
          start: 0,
          end: reply.text.length,
          quote: reply.text,
          verified: true,
        },
      ],
      evidenceStatus: 'verified_source',
      reason: `Confirmed via recorded client reply (${reply.sourceNote}).`,
      reviewState: 'human_verified',
    });
  }

  // 5b. Prune stale descendant choices or inactive decision-bound replies after conflict supersession
  let pruned = true;
  let pruneIter = 0;
  while (pruned && pruneIter < REGISTRY.decisions.length + 2) {
    pruned = false;
    pruneIter++;
    const activeAfterReplies = resolveActiveDecisionGraph(
      capabilities,
      selectedOptionsByDecision
    );
    const activeIdSetAfterReplies = new Set(activeAfterReplies.map((d) => d.id));

    for (const req of requirements) {
      if (!req.decisionId || req.supersededBy) continue;
      if (req.status !== 'Confirmed' || req.applicability !== 'applicable') continue;
      if (req.polarity === 'negative_constraint') continue;

      const stillActive = activeIdSetAfterReplies.has(req.decisionId);
      const recheck = stillActive
        ? validateDecisionSelection({
            decisionId: req.decisionId,
            selectedOptions: req.selectedOptions,
            text: req.value,
            acceptedAsSufficient: true,
            capabilities,
            requirements,
            selectedOptionsByDecision,
            activeDecisionIds: activeIdSetAfterReplies,
            itemActor: req.actor,
            itemCapabilityId: req.capabilityId,
          })
        : { valid: false };

      if (!stillActive || !recheck.valid) {
        if (selectedOptionsByDecision.has(req.decisionId)) {
          selectedOptionsByDecision.delete(req.decisionId);
        }
        if (req.id.startsWith('req_reply_')) {
          req.applicability = 'inactive';
          req.supersededBy = 'superseded_branch';
        } else {
          req.applicability = 'conditional';
        }
        pruned = true;
      }
    }
  }

  // 6. Record manual brief edits with provenance distinguishing wording edits vs unsupported factual edits (P1-3)
  const verifiedBaseBrief = buildVerifiedBaseBrief(requirements);
  const cleanManualEdits: Partial<DraftBrief> = {};
  const manualEditRecords: Partial<Record<EditableBriefField, ManualEditRecord>> = {};

  for (const [key, val] of Object.entries(manualEdits)) {
    if (key === 'deliverablesChecklist') continue;
    if (typeof val === 'string' && val.trim().length > 0) {
      const fieldKey = key as EditableBriefField;
      const trimmed = val.trim();
      cleanManualEdits[fieldKey] = trimmed;

      const baseValue = verifiedBaseBrief[fieldKey];
      const hasVerifiedBase =
        typeof baseValue === 'string' && baseValue !== TO_BE_CONFIRMED;
      const explicitKind = manualEditKinds[fieldKey];
      const editKind: ManualEditRecord['editKind'] =
        explicitKind ?? (hasVerifiedBase ? 'wording_edit' : 'unverified_fact');

      manualEditRecords[fieldKey] = {
        field: fieldKey,
        value: trimmed,
        editKind,
        baseVerifiedValue: hasVerifiedBase ? baseValue : undefined,
        reviewState: 'user_edited_unverified',
      };

      requirements.push({
        id: `req_manual_edit_${key}`,
        field: `manual_edit_${key}`,
        value: trimmed,
        status: 'Unclear',
        applicability: 'conditional',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        spans: [],
        evidenceStatus: 'absent_evidence',
        reason:
          editKind === 'wording_edit'
            ? `Unverified wording edit to '${key}' (verified baseline: ${baseValue}).`
            : `Inline manual factual edit to '${key}' without supporting client evidence.`,
        reviewState: 'user_edited_unverified',
      });
    }
  }

  // 7. Traverse active decision graph
  const activeDecisions = resolveActiveDecisionGraph(
    capabilities,
    selectedOptionsByDecision
  );

  // Materialize Missing gap items for unanswered active decisions
  for (const decision of activeDecisions) {
    const alreadyAnswered = requirements.some(
      (r) =>
        isItemConfirmedInScope(r) &&
        (r.decisionId === decision.id || r.field === decision.field)
    );
    if (!alreadyAnswered) {
      requirements.push({
        id: `req_missing_${decision.id}`,
        field: decision.field,
        value: TO_BE_CONFIRMED,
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
    {
      conflicts,
      capabilities,
      selectedOptionsByDecision,
    }
  );

  const draftBrief = buildDraftBrief(requirements, cleanManualEdits);

  return {
    originalRequest,
    mappingMode,
    capabilities,
    requirements,
    unmappedCandidates: verified.unmappedCandidates,
    recordedReplies: cloneValue(recordedReplies),
    conflicts,
    manualBriefEdits: cleanManualEdits,
    manualEditRecords:
      Object.keys(manualEditRecords).length > 0 ? manualEditRecords : undefined,
    questions,
    blockers,
    draftBrief,
  };
}

/**
 * Evaluates a client request + mapping + review overrides + recorded replies + manual edits
 * into a complete, deterministic `ProjectState` in memory (<100ms, zero network/DOM access).
 */
export function evaluateProjectState(
  params: EvaluateProjectStateParams
): ProjectState {
  return computeStateInternal(params);
}

/**
 * Applies a human review decision (`human_verified` or `rejected`) to a requirement item
 * (plus optional `selectedSpanIndex` for ambiguous repeated quotes) and recalculates state.
 */
export function reviewRequirementItem(
  state: ProjectState,
  itemId: string,
  decision: 'human_verified' | 'rejected',
  options?: { status?: RequirementStatus; selectedSpanIndex?: number }
): ProjectState {
  const userOverrides = extractOverridesFromState(state).filter(
    (o) => o.itemId !== itemId
  );
  const existing = state.requirements.find((r) => r.id === itemId);
  userOverrides.push({
    itemId,
    reviewState: decision,
    status: options?.status ?? existing?.status,
    selectedSpanIndex: options?.selectedSpanIndex ?? existing?.selectedSpanIndex,
  });

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: state.recordedReplies,
    manualEdits: state.manualBriefEdits,
    manualEditKinds: extractManualEditKinds(state),
    userOverrides,
    capabilityOverrides: extractCapabilityOverridesFromState(state),
    priorConflicts: state.conflicts,
  });
}

/**
 * Applies a human review decision (`human_verified` or `rejected`) to a capability candidate
 * (`capabilityId` + `actor`), propagating approvals/rejections cleanly across the graph.
 */
export function reviewCapability(
  state: ProjectState,
  capabilityId: CapabilityId,
  actor: ActorType,
  decision: 'human_verified' | 'rejected',
  options?: { selectedSpanIndex?: number }
): ProjectState {
  const capabilityOverrides = extractCapabilityOverridesFromState(state).filter(
    (c) => !(c.capabilityId === capabilityId && c.actor === actor)
  );
  const existing = state.capabilities.find(
    (c) => c.id === capabilityId && c.actor === actor
  );
  capabilityOverrides.push({
    capabilityId,
    actor,
    reviewState: decision,
    selectedSpanIndex: options?.selectedSpanIndex ?? existing?.selectedSpanIndex,
  });

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: state.recordedReplies,
    manualEdits: state.manualBriefEdits,
    manualEditKinds: extractManualEditKinds(state),
    userOverrides: extractOverridesFromState(state),
    capabilityOverrides,
    priorConflicts: state.conflicts,
  });
}

/**
 * Updates inline manual brief edits while preserving existing human reviews, replies,
 * and `user_edited_unverified` provenance.
 */
export function updateManualBriefEdits(
  state: ProjectState,
  manualEdits: Partial<DraftBrief>,
  editKinds?: Partial<Record<EditableBriefField, 'wording_edit' | 'unverified_fact'>>
): ProjectState {
  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: state.recordedReplies,
    manualEdits,
    manualEditKinds: editKinds ?? extractManualEditKinds(state),
    userOverrides: extractOverridesFromState(state),
    capabilityOverrides: extractCapabilityOverridesFromState(state),
    priorConflicts: state.conflicts,
  });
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
  const nextReplies = [...cloneValue(state.recordedReplies), cloneValue(reply)];

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: nextReplies,
    manualEdits: state.manualBriefEdits,
    manualEditKinds: extractManualEditKinds(state),
    userOverrides: extractOverridesFromState(state),
    capabilityOverrides: extractCapabilityOverridesFromState(state),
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
  const nextConflicts = cloneValue(state.conflicts).map((c) =>
    c.id === conflictId ? { ...c, resolved: true, resolution: action } : c
  );

  return computeStateInternal({
    originalRequest: state.originalRequest,
    mapping: reconstructMappingFromState(state),
    mappingMode: state.mappingMode,
    recordedReplies: state.recordedReplies,
    manualEdits: state.manualBriefEdits,
    manualEditKinds: extractManualEditKinds(state),
    userOverrides: extractOverridesFromState(state),
    capabilityOverrides: extractCapabilityOverridesFromState(state),
    priorConflicts: nextConflicts,
  });
}

/**
 * Constructs a `SemanticMappingCandidate` directly from user-selected capabilities
 * and/or explicit manual requirements in Manual Mode so the full reasoning graph runs
 * locally with zero AI calls.
 *
 * - Never discards invalid quotes (preserves them so `verifyMappingCandidates` flags `invalid_evidence`).
 * - Never fabricates quotes when absent (`absent_evidence`).
 * - Generates source-backed positive and negative manual items ready for human review.
 */
export function createManualMapping(
  originalRequest: string,
  selectedCapabilities: Array<{
    id: CapabilityId;
    actor: ActorType;
    excluded?: boolean;
    quote?: string;
    confidence?: 'high' | 'uncertain';
    accessPolicy?: CapabilityState['accessPolicy'];
  }>,
  manualItems?: ManualExplicitItemInput[]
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

    const rawQuote = typeof sel.quote === 'string' ? sel.quote : '';

    capabilities.push({
      id: sel.id,
      actor: sel.actor,
      applicability: sel.excluded ? 'excluded' : 'candidate_active',
      accessPolicy: sel.accessPolicy,
      constraint: sel.excluded
        ? rawQuote.trim() || `Excluded ${sel.id} for ${sel.actor}`
        : undefined,
      quote: rawQuote,
      confidence: sel.confidence ?? 'high',
    });

    if (sel.excluded) {
      explicitItems.push({
        field: `${sel.id}_${sel.actor}_exclusion`,
        value: rawQuote.trim() || `No ${sel.id} for ${sel.actor}`,
        status: 'Confirmed',
        polarity: 'negative_constraint',
        owner: 'shared',
        actor: sel.actor,
        quote: rawQuote,
        reason: `Manual Mode exclusion for ${sel.id} (${sel.actor}).`,
        capabilityId: sel.id,
      });
    } else if (
      rawQuote.trim().length > 0 &&
      !(manualItems ?? []).some((m) => m.capabilityId === sel.id)
    ) {
      const mod = getCapabilityModule(sel.id);
      explicitItems.push({
        field: `${sel.id}_scope`,
        value: rawQuote.trim(),
        status: 'Confirmed',
        polarity: 'positive',
        owner: mod?.defaultActor === 'client' ? 'client' : 'builder',
        actor: sel.actor,
        quote: rawQuote,
        reason: `Manual source-backed requirement for ${mod?.name ?? sel.id}.`,
        capabilityId: sel.id,
      });
    }
  }

  for (const item of manualItems ?? []) {
    explicitItems.push({
      field: item.field,
      value: item.value,
      status: 'Confirmed',
      polarity: item.polarity,
      owner: item.owner,
      actor: item.actor,
      quote: item.quote ?? '',
      reason: item.reason ?? 'Manual Mode source-backed requirement.',
      capabilityId: item.capabilityId,
      decisionId: item.decisionId,
      selectedOptions: item.selectedOptions
        ? [...item.selectedOptions]
        : undefined,
    });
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
    if (
      cap.spans.length === 0 &&
      cap.reviewState === 'human_verified' &&
      cap.evidenceStatus !== 'absent_evidence' &&
      state.mappingMode === 'ai'
    ) {
      continue;
    }
    capabilities.push({
      id: cap.id,
      actor: cap.actor,
      applicability:
        cap.proposedApplicability ??
        (cap.applicability === 'excluded' ? 'excluded' : 'candidate_active'),
      accessPolicy: cap.accessPolicy,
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
      req.id.startsWith('req_excl_') ||
      req.id.startsWith('req_confirm_cap_')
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
      decisionId: req.decisionId,
      selectedOptions: req.selectedOptions
        ? [...req.selectedOptions]
        : undefined,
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
      (req.id.startsWith('req_exp_') || req.id.startsWith('req_vague_')) &&
      (req.reviewState === 'human_verified' || req.reviewState === 'rejected')
    ) {
      overrides.push({
        itemId: req.id,
        reviewState: req.reviewState,
        status: req.status,
        selectedSpanIndex: req.selectedSpanIndex,
      });
    }
  }
  return overrides;
}

function extractCapabilityOverridesFromState(
  state: ProjectState
): CapabilityReviewOverride[] {
  const overrides: CapabilityReviewOverride[] = [];
  for (const cap of state.capabilities) {
    if (cap.reviewState === 'human_verified' || cap.reviewState === 'rejected') {
      overrides.push({
        capabilityId: cap.id,
        actor: cap.actor,
        reviewState: cap.reviewState,
        selectedSpanIndex: cap.selectedSpanIndex,
      });
    }
  }
  return overrides;
}

function extractManualEditKinds(
  state: ProjectState
): Partial<Record<EditableBriefField, 'wording_edit' | 'unverified_fact'>> {
  const kinds: Partial<
    Record<EditableBriefField, 'wording_edit' | 'unverified_fact'>
  > = {};
  for (const [field, rec] of Object.entries(state.manualEditRecords ?? {})) {
    if (rec) {
      kinds[field as EditableBriefField] = rec.editKind;
    }
  }
  return kinds;
}

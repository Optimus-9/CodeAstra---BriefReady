import type {
  CapabilityState,
  ClarificationQuestion,
  ConflictFlag,
  DecisionNode,
  KnownBlockerSummary,
  QuestionPriority,
  RecordedReply,
  RequirementItem,
} from '../types/brief';
import { validateDecisionSelection } from './decisionValidator';
import { getDecisionDependencyImpact } from './registry';

const PRIORITY_RANK: Record<QuestionPriority, number> = {
  Blocker: 0,
  Important: 1,
  Clarification: 2,
};

const DEFAULT_MAX_QUESTIONS = 8;

/**
 * Only human-verified, non-ambiguous, source-backed items can count as confirmed
 * answers that resolve decisions or suppress clarification questions.
 */
export function isItemConfirmedInScope(item: RequirementItem): boolean {
  if (item.status !== 'Confirmed') return false;
  if (
    item.applicability !== 'applicable' &&
    !(item.polarity === 'negative_constraint' && item.applicability === 'excluded')
  ) {
    return false;
  }
  if (item.supersededBy) return false;
  if (item.reviewState !== 'human_verified') return false;
  if (item.hasAmbiguousEvidence) return false;
  if (
    item.evidenceStatus === 'invalid_evidence' ||
    item.evidenceStatus === 'absent_evidence' ||
    item.evidenceStatus === 'ambiguous_evidence'
  ) {
    return false;
  }
  if (item.spans.length > 0) {
    return item.spans.every((span) => span.verified);
  }
  return false;
}

/**
 * Ranks unresolved decisions, gaps, and ambiguous terms into a capped, transparent
 * list of high-leverage clarification questions plus an honest Known Blockers summary.
 *
 * Ranking order:
 * 1. `Blocker` priority first
 * 2. Higher downstream `dependencyImpact` (decisions unlocking/suppressing more nodes)
 * 3. `Important`
 * 4. `Clarification`
 */
export function rankClarificationQuestions(
  items: RequirementItem[],
  activeDecisions: DecisionNode[],
  recordedReplies: RecordedReply[],
  options?: {
    conflicts?: ConflictFlag[];
    maxQuestions?: number;
    capabilities?: CapabilityState[];
    selectedOptionsByDecision?: Map<string, string[]>;
  }
): { questions: ClarificationQuestion[]; blockers: KnownBlockerSummary } {
  const conflicts = options?.conflicts ?? [];
  const maxQuestions = options?.maxQuestions ?? DEFAULT_MAX_QUESTIONS;
  const capabilities = options?.capabilities ?? [];

  const blockedReplyIds = new Set<string>(
    conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  const confirmedDecisionIds = new Set<string>();
  const confirmedFields = new Set<string>();
  const resolvedMergeGroups = new Set<string>();

  const effectiveSelected = new Map<string, string[]>(
    options?.selectedOptionsByDecision ?? []
  );

  for (const item of items) {
    if (!isItemConfirmedInScope(item)) continue;
    if (item.decisionId) {
      const hasConcreteSelection = Boolean(
        item.selectedOptions?.some((o) => o !== 'undecided' && o !== 'other')
      );
      const resolvedByReply = item.id.startsWith('req_reply_');
      if (hasConcreteSelection || resolvedByReply) {
        confirmedDecisionIds.add(item.decisionId);
        if (item.field) confirmedFields.add(item.field);
      }
    } else if (item.field) {
      confirmedFields.add(item.field);
    }
    if (item.mergeGroup) resolvedMergeGroups.add(item.mergeGroup);
    if (item.decisionId && item.selectedOptions?.length) {
      effectiveSelected.set(item.decisionId, item.selectedOptions);
    }
  }

  const activeDecisionIdSet = new Set(activeDecisions.map((d) => d.id));

  for (const reply of recordedReplies) {
    if (blockedReplyIds.has(reply.id)) continue;
    if (!reply.decisionId) continue;

    // Use shared deterministic validator whenever capabilities/graph context is present
    // or fallback consistently when called standalone with activeDecisions
    const validation = validateDecisionSelection({
      decisionId: reply.decisionId,
      selectedOptions: reply.selectedOptions,
      text: reply.text,
      acceptedAsSufficient: reply.acceptedAsSufficient,
      capabilities,
      requirements: items,
      selectedOptionsByDecision: effectiveSelected,
      activeDecisionIds: activeDecisionIdSet,
    });

    if (!validation.valid || !validation.resolved) continue;

    confirmedDecisionIds.add(reply.decisionId);
    const matchingDecision = activeDecisions.find(
      (d) => d.id === reply.decisionId
    );
    if (matchingDecision) {
      confirmedFields.add(matchingDecision.field);
      if (matchingDecision.mergeGroup) {
        resolvedMergeGroups.add(matchingDecision.mergeGroup);
      }
    }
  }

  const activeItems = items.filter(
    (item) =>
      !item.supersededBy &&
      item.reviewState !== 'rejected' &&
      item.applicability !== 'inactive'
  );

  const unresolvedItems = activeItems.filter(
    (item) => item.status === 'Unclear' || item.status === 'Missing'
  );

  const claimedItemIds = new Set<string>();
  const candidates: Array<{
    question: ClarificationQuestion;
    order: number;
    mergeGroup?: string;
  }> = [];

  const seenMergeGroupDecision = new Map<string, number>();

  activeDecisions.forEach((decision, index) => {
    const isAnswered =
      confirmedDecisionIds.has(decision.id) ||
      confirmedFields.has(decision.field);
    if (isAnswered) return;

    const matchingItems = unresolvedItems.filter(
      (item) =>
        item.decisionId === decision.id ||
        item.field === decision.field ||
        (decision.mergeGroup !== undefined &&
          item.mergeGroup === decision.mergeGroup)
    );

    const resolveIds = Array.from(new Set(matchingItems.map((m) => m.id)));
    for (const id of resolveIds) claimedItemIds.add(id);

    const vaguePhrases = matchingItems
      .filter((m) => m.status === 'Unclear' && m.value.trim().length > 0)
      .map((m) => `"${m.value}"`);

    const reasonText =
      vaguePhrases.length > 0
        ? `Clarifies ${Array.from(new Set(vaguePhrases)).join(', ')}. ${decision.reason}`
        : decision.reason;

    const impact = getDecisionDependencyImpact(decision.id);

    if (decision.mergeGroup && seenMergeGroupDecision.has(decision.mergeGroup)) {
      const existingIdx = seenMergeGroupDecision.get(decision.mergeGroup)!;
      const existingEntry = candidates[existingIdx];
      existingEntry.question.resolvesItemIds = Array.from(
        new Set([...existingEntry.question.resolvesItemIds, ...resolveIds])
      );
      if (
        PRIORITY_RANK[decision.priority] <
        PRIORITY_RANK[existingEntry.question.priority]
      ) {
        existingEntry.question.priority = decision.priority;
      }
      return;
    }

    const question: ClarificationQuestion = {
      id: `q_${decision.id}`,
      decisionId: decision.id,
      capabilityId: decision.capabilityId,
      priority: decision.priority,
      dependencyImpact: impact,
      text: decision.question,
      reason: reasonText,
      resolvesItemIds: resolveIds,
    };

    if (decision.mergeGroup) {
      seenMergeGroupDecision.set(decision.mergeGroup, candidates.length);
    }

    candidates.push({
      question,
      order: index,
      mergeGroup: decision.mergeGroup,
    });
  });

  // Add standalone clarification questions for remaining unclaimed Unclear/unverified/uncertain items
  unresolvedItems.forEach((item, idx) => {
    if (claimedItemIds.has(item.id)) return;
    if (item.mergeGroup && resolvedMergeGroups.has(item.mergeGroup)) return;
    // Manual inline brief edits keep their provenance in draftBrief/exports without creating duplicate questions
    if (item.field.startsWith('manual_edit_')) return;

    const isCapabilityConfirm = item.field.startsWith('confirm_capability_');
    const isUnverified = item.reviewState === 'unverified_quote';
    const isAmbiguousSpan = item.hasAmbiguousEvidence === true;

    const priority: QuestionPriority = isUnverified || isCapabilityConfirm
      ? 'Important'
      : item.field.startsWith('vague_temporal') ||
          item.field.startsWith('vague_conditional') ||
          item.field.startsWith('vague_conflict') ||
          isAmbiguousSpan
        ? 'Important'
        : 'Clarification';

    const text = isCapabilityConfirm
      ? `Is ${item.value} functionality actually required for v1 scope?`
      : isUnverified
        ? `Did you intend "${item.value}"? (Not found verbatim in the original request — please confirm explicitly.)`
        : isAmbiguousSpan
          ? `Which occurrence of "${item.spans[0]?.quote ?? item.value}" applies to "${item.value}"?`
          : `Could you clarify what you mean by "${item.value}" in concrete, verifiable terms?`;

    candidates.push({
      question: {
        id: `q_item_${item.id}`,
        capabilityId: item.capabilityId,
        priority,
        dependencyImpact: 0,
        text,
        reason: item.reason,
        resolvesItemIds: [item.id],
      },
      order: activeDecisions.length + idx,
    });
  });

  // Sort strictly by Priority -> Dependency Impact DESC -> Resolves Count DESC -> Order ASC
  candidates.sort((a, b) => {
    const pDiff =
      PRIORITY_RANK[a.question.priority] - PRIORITY_RANK[b.question.priority];
    if (pDiff !== 0) return pDiff;

    const impactDiff =
      b.question.dependencyImpact - a.question.dependencyImpact;
    if (impactDiff !== 0) return impactDiff;

    const resolveDiff =
      b.question.resolvesItemIds.length - a.question.resolvesItemIds.length;
    if (resolveDiff !== 0) return resolveDiff;

    return a.order - b.order;
  });

  const allSortedQuestions = candidates.map((c) => c.question);
  const cappedQuestions = allSortedQuestions.slice(0, Math.max(0, maxQuestions));

  const blockerTexts: string[] = [];
  for (const q of allSortedQuestions) {
    if (q.priority === 'Blocker') {
      blockerTexts.push(q.text);
    }
  }
  for (const conflict of conflicts) {
    if (!conflict.resolved) {
      blockerTexts.push(`Unresolved conflict: ${conflict.description}`);
    }
  }

  const blockerCount = blockerTexts.length;
  const statusLabel: KnownBlockerSummary['statusLabel'] =
    blockerCount > 0
      ? 'Known blockers remain'
      : 'No known critical blockers (human review still required)';

  return {
    questions: cappedQuestions,
    blockers: {
      blockerCount,
      statusLabel,
      blockers: blockerTexts,
    },
  };
}

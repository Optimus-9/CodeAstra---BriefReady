import type {
  ClarificationQuestion,
  ConflictFlag,
  DecisionNode,
  KnownBlockerSummary,
  QuestionPriority,
  RecordedReply,
  RequirementItem,
} from '../types/brief';
import { getDecisionDependencyImpact } from './registry';

const PRIORITY_RANK: Record<QuestionPriority, number> = {
  Blocker: 0,
  Important: 1,
  Clarification: 2,
};

const DEFAULT_MAX_QUESTIONS = 8;

function isReplySubstantive(reply: RecordedReply): boolean {
  const opts = reply.selectedOptions ?? [];
  const onlyUndecided =
    opts.length > 0 &&
    opts.every((opt) => opt === 'undecided') &&
    (!reply.text || /^undecided$/i.test(reply.text.trim()));
  if (onlyUndecided) return false;
  return opts.length > 0 || reply.text.trim().length > 0;
}

function isConfirmedActive(item: RequirementItem): boolean {
  return (
    item.status === 'Confirmed' &&
    item.applicability !== 'inactive' &&
    !item.supersededBy &&
    item.reviewState !== 'rejected' &&
    item.reviewState !== 'unverified_quote' &&
    item.reviewState !== 'user_edited_unverified'
  );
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
  options?: { conflicts?: ConflictFlag[]; maxQuestions?: number }
): { questions: ClarificationQuestion[]; blockers: KnownBlockerSummary } {
  const conflicts = options?.conflicts ?? [];
  const maxQuestions = options?.maxQuestions ?? DEFAULT_MAX_QUESTIONS;

  const blockedReplyIds = new Set<string>(
    conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  const confirmedDecisionIds = new Set<string>();
  const confirmedFields = new Set<string>();
  const resolvedMergeGroups = new Set<string>();

  for (const item of items) {
    if (!isConfirmedActive(item)) continue;
    if (item.decisionId) confirmedDecisionIds.add(item.decisionId);
    if (item.field) confirmedFields.add(item.field);
    if (item.mergeGroup) resolvedMergeGroups.add(item.mergeGroup);
  }

  for (const reply of recordedReplies) {
    if (blockedReplyIds.has(reply.id)) continue;
    if (!reply.decisionId) continue;
    if (!isReplySubstantive(reply)) continue;
    confirmedDecisionIds.add(reply.decisionId);
    const matchingDecision = activeDecisions.find((d) => d.id === reply.decisionId);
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

  // Deduplicate open decisions sharing the same mergeGroup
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

  // Add standalone clarification questions for remaining unclaimed Unclear/unverified items
  unresolvedItems.forEach((item, idx) => {
    if (claimedItemIds.has(item.id)) return;
    if (item.mergeGroup && resolvedMergeGroups.has(item.mergeGroup)) return;

    const isUnverified = item.reviewState === 'unverified_quote';
    const priority: QuestionPriority = isUnverified
      ? 'Important'
      : item.field.startsWith('vague_temporal') ||
          item.field.startsWith('vague_conditional') ||
          item.field.startsWith('vague_conflict')
        ? 'Important'
        : 'Clarification';

    const text = isUnverified
      ? `Did you intend "${item.value}"? (Not found verbatim in the original request — please confirm explicitly.)`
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

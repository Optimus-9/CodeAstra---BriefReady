import {
  REGISTRY,
  TO_BE_CONFIRMED,
  isItemConfirmedInScope,
  reconcileScopeLens,
} from '../engine';
import type {
  CapabilityId,
  CapabilityState,
  ClarificationQuestion,
  ConflictFlag,
  DecisionNode,
  EditableBriefField,
  ProjectState,
  RecordedReply,
  RequirementItem,
} from '../types/brief';

const BRIEF_FIELD_LABELS: Record<EditableBriefField, string> = {
  projectGoal: 'Project goal',
  deliverablesScope: 'Deliverables scope',
  confirmedFeatures: 'Confirmed features',
  timelineAndDeadline: 'Timeline and deadline',
  contentAndAssets: 'Content and assets',
  constraintsAndExclusions: 'Constraints and exclusions',
  clientDependencies: 'Client dependencies',
  definitionOfDone: 'Definition of done',
};

export interface ReviewGroup {
  id: string;
  capabilityId?: CapabilityId;
  title: string;
  description: string;
  capabilities: CapabilityState[];
  requirements: RequirementItem[];
  pendingCapabilityCount: number;
  pendingRequirementCount: number;
  openDecisionCount: number;
}

export type PendingReviewTarget =
  | {
      kind: 'capability';
      id: string;
      groupId: string;
      label: string;
      elementId: string;
    }
  | {
      kind: 'requirement';
      id: string;
      groupId: string;
      label: string;
      elementId: string;
    };

export interface ResolvedReplyDecisionSummary {
  question: ClarificationQuestion;
  decisionId?: string;
  resolvedValue?: string;
}

export interface ClientReplyDiffSummary {
  replyId: string;
  rawText: string;
  sourceNote: string;
  timestamp: string;
  decisionId?: string;
  selectedOptions?: string[];
  acceptedAsSufficient?: boolean;
  newlyApplicableQuestions: ClarificationQuestion[];
  noLongerApplicableQuestions: ClarificationQuestion[];
  deprioritizedOpenQuestions: ClarificationQuestion[];
  resolvedDecisions: ResolvedReplyDecisionSummary[];
  newConflicts: ConflictFlag[];
  remainingConflictCount: number;
  blockerBefore: number;
  blockerAfter: number;
  blockerDelta: number;
  openQuestionsBefore: number;
  openQuestionsAfter: number;
  addedConfirmedRequirements: RequirementItem[];
}

export type WorkflowReadinessState =
  | 'pending_review'
  | 'unresolved_conflicts'
  | 'reviewed_draft_open_questions'
  | 'reviewed_draft_no_blockers';

export interface WorkflowReadinessSummary {
  pendingCapabilities: number;
  pendingReviewableRequirements: number;
  pendingConfirmRequirements: number;
  totalPendingReviews: number;
  unresolvedConflicts: number;
  blockerCount: number;
  openQuestionsCount: number;
  openMissingDecisionsCount: number;
  unverifiedManualEditsCount: number;
  toBeConfirmedFields: { field: EditableBriefField; label: string }[];
  confirmedChecklistCount: number;
  readinessState: WorkflowReadinessState;
  readinessLabel: string;
  recommendedView: 'review' | 'questions' | 'brief';
}

export function reviewCapabilityDomId(capabilityId: CapabilityId, actor: string): string {
  return `review-cap-${capabilityId}-${actor}`;
}

export function reviewRequirementDomId(requirementId: string): string {
  return `review-req-${requirementId}`;
}

export function isActionableReviewRequirement(item: RequirementItem): boolean {
  return (
    !item.supersededBy &&
    (item.id.startsWith('req_exp_') || item.id.startsWith('req_vague_'))
  );
}

export function isPendingRequirementReview(item: RequirementItem): boolean {
  return isActionableReviewRequirement(item) && item.reviewState === 'ai_candidate';
}

export function groupReviewItems(
  project: ProjectState,
  filter: 'All' | 'Pending' | 'Confirmed' | 'Unclear' | 'Missing' = 'All'
): ReviewGroup[] {
  const capById = new Map<string, typeof REGISTRY.capabilities[number]>(
    REGISTRY.capabilities.map((cap) => [cap.id, cap])
  );

  const buckets = new Map<string, ReviewGroup>();

  function ensureGroup(groupId: string, capabilityId?: CapabilityId): ReviewGroup {
    const existing = buckets.get(groupId);
    if (existing) return existing;

    const moduleMeta = capabilityId ? capById.get(capabilityId) : undefined;
    const group: ReviewGroup =
      groupId === 'general'
        ? {
            id: 'general',
            title: 'Project baseline & general evidence',
            description:
              'Project-level goals, timelines, assets, and general constraints not tied to a single feature module.',
            capabilities: [],
            requirements: [],
            pendingCapabilityCount: 0,
            pendingRequirementCount: 0,
            openDecisionCount: 0,
          }
        : {
            id: groupId,
            capabilityId,
            title: moduleMeta?.name ?? groupId.replace(/_/g, ' '),
            description:
              moduleMeta?.semanticDescription ??
              'Related capability evidence and requirements.',
            capabilities: [],
            requirements: [],
            pendingCapabilityCount: 0,
            pendingRequirementCount: 0,
            openDecisionCount: 0,
          };

    buckets.set(groupId, group);
    return group;
  }

  for (const cap of project.capabilities) {
    const group = ensureGroup(cap.id, cap.id);
    if (filter === 'All' || (filter === 'Pending' && cap.reviewState === 'ai_candidate')) {
      group.capabilities.push(cap);
    }
    if (cap.reviewState === 'ai_candidate') {
      group.pendingCapabilityCount += 1;
    }
  }

  for (const req of project.requirements) {
    const groupId = req.capabilityId ?? 'general';
    const group = ensureGroup(groupId, req.capabilityId);

    const isPending = isPendingRequirementReview(req);
    if (isPending) {
      group.pendingRequirementCount += 1;
    }
    if (!req.supersededBy && req.status === 'Missing') {
      group.openDecisionCount += 1;
    }

    const matchesFilter =
      filter === 'All' ||
      (filter === 'Pending' && isPending) ||
      (filter !== 'Pending' && req.status === filter);

    if (matchesFilter) {
      group.requirements.push(req);
    }
  }

  const ordered: ReviewGroup[] = [];
  for (const mod of REGISTRY.capabilities) {
    const group = buckets.get(mod.id);
    if (group && (group.capabilities.length > 0 || group.requirements.length > 0)) {
      ordered.push(group);
    }
  }
  for (const [id, group] of buckets.entries()) {
    if (
      id !== 'general' &&
      !capById.has(id) &&
      (group.capabilities.length > 0 || group.requirements.length > 0)
    ) {
      ordered.push(group);
    }
  }
  const general = buckets.get('general');
  if (general && (general.capabilities.length > 0 || general.requirements.length > 0)) {
    ordered.push(general);
  }

  return ordered;
}

export function findNextPendingReviewTarget(
  project: ProjectState
): PendingReviewTarget | null {
  const groups = groupReviewItems(project, 'All');

  for (const group of groups) {
    const pendingCap = group.capabilities.find((c) => c.reviewState === 'ai_candidate');
    if (pendingCap) {
      return {
        kind: 'capability',
        id: `${pendingCap.id}:${pendingCap.actor}`,
        groupId: group.id,
        label: `${group.title} (${pendingCap.actor})`,
        elementId: reviewCapabilityDomId(pendingCap.id, pendingCap.actor),
      };
    }
    const pendingReq = group.requirements.find((r) => isPendingRequirementReview(r));
    if (pendingReq) {
      return {
        kind: 'requirement',
        id: pendingReq.id,
        groupId: group.id,
        label: pendingReq.value || pendingReq.field.replace(/_/g, ' '),
        elementId: reviewRequirementDomId(pendingReq.id),
      };
    }
  }

  return null;
}

export function getWorkflowReadinessSummary(project: ProjectState): WorkflowReadinessSummary {
  const pendingCapabilities = project.capabilities.filter(
    (c) => c.reviewState === 'ai_candidate'
  ).length;
  const pendingReviewableRequirements = project.requirements.filter((r) =>
    isPendingRequirementReview(r)
  ).length;
  const pendingConfirmRequirements = project.requirements.filter(
    (r) =>
      r.reviewState === 'ai_candidate' &&
      (r.status === 'Confirmed' || r.id.startsWith('req_confirm_cap_'))
  ).length;
  const totalPendingReviews = pendingCapabilities + pendingReviewableRequirements;
  const unresolvedConflicts = project.conflicts.filter((c) => !c.resolved).length;
  const blockerCount = project.blockers.blockerCount;
  const openQuestionsCount = project.questions.length;
  const openMissingDecisionsCount = project.requirements.filter(
    (r) => !r.supersededBy && r.status === 'Missing'
  ).length;
  const unverifiedManualEditsCount = Object.keys(
    project.manualEditRecords ?? project.manualBriefEdits
  ).length;

  const toBeConfirmedFields: { field: EditableBriefField; label: string }[] = [];
  for (const [field, label] of Object.entries(BRIEF_FIELD_LABELS) as [
    EditableBriefField,
    string,
  ][]) {
    if (project.draftBrief[field] === TO_BE_CONFIRMED) {
      toBeConfirmedFields.push({ field, label });
    }
  }

  let readinessState: WorkflowReadinessState;
  let readinessLabel: string;
  let recommendedView: 'review' | 'questions' | 'brief';

  if (totalPendingReviews > 0) {
    readinessState = 'pending_review';
    readinessLabel = `Needs human review (${totalPendingReviews} pending item${
      totalPendingReviews === 1 ? '' : 's'
    })`;
    recommendedView = 'review';
  } else if (unresolvedConflicts > 0) {
    readinessState = 'unresolved_conflicts';
    readinessLabel = `Blocked by ${unresolvedConflicts} unresolved conflict${
      unresolvedConflicts === 1 ? '' : 's'
    }`;
    recommendedView = 'questions';
  } else if (blockerCount > 0 || openQuestionsCount > 0) {
    readinessState = 'reviewed_draft_open_questions';
    readinessLabel =
      blockerCount > 0
        ? `Reviewed draft · ${blockerCount} critical blocker${
            blockerCount === 1 ? '' : 's'
          } remain`
        : `Reviewed draft · ${openQuestionsCount} clarification question${
            openQuestionsCount === 1 ? '' : 's'
          } remain`;
    recommendedView = 'questions';
  } else {
    readinessState = 'reviewed_draft_no_blockers';
    readinessLabel =
      'Reviewed draft · no known critical blockers (client confirmation still required)';
    recommendedView = 'brief';
  }

  return {
    pendingCapabilities,
    pendingReviewableRequirements,
    pendingConfirmRequirements,
    totalPendingReviews,
    unresolvedConflicts,
    blockerCount,
    openQuestionsCount,
    openMissingDecisionsCount,
    unverifiedManualEditsCount,
    toBeConfirmedFields,
    confirmedChecklistCount: project.draftBrief.deliverablesChecklist.length,
    readinessState,
    readinessLabel,
    recommendedView,
  };
}

export interface AnsweredDecisionTarget {
  decision: DecisionNode;
  selectedOptionIds: string[];
  currentAnswerLabel: string;
}

export const ANSWERED_DECISION_TARGET_PREFIX = 'answered:';

export function answeredDecisionTargetValue(decisionId: string): string {
  return `${ANSWERED_DECISION_TARGET_PREFIX}${decisionId}`;
}

/**
 * Computes currently applicable structured decisions that already have confirmed scope
 * (either from verified source requirements or from prior client replies), excluding any
 * unresolved/missing open questions. Uses canonical `reconcileScopeLens` rather than
 * re-implementing applicability logic in the UI.
 */
export function getAnsweredApplicableDecisions(
  project: ProjectState
): AnsweredDecisionTarget[] {
  const reconciliation = reconcileScopeLens(project, {});
  const missingDecisionIds = new Set(
    project.requirements
      .filter((r) => !r.supersededBy && r.status === 'Missing' && r.decisionId)
      .map((r) => r.decisionId!)
  );
  const openQuestionDecisionIds = new Set(
    project.questions
      .map((q) => q.decisionId)
      .filter((id): id is string => Boolean(id))
  );

  const results: AnsweredDecisionTarget[] = [];

  for (const entry of reconciliation.applicableDecisions) {
    const d = entry.decision;
    if (!d.options?.length) continue;
    if (missingDecisionIds.has(d.id) || openQuestionDecisionIds.has(d.id)) continue;

    const baselineIds = reconciliation.actualBaselineSelections[d.id] ?? [];
    const confirmedReq = project.requirements.find(
      (r) =>
        isItemConfirmedInScope(r) &&
        (r.decisionId === d.id || (!r.decisionId && r.field === d.field))
    );
    const hasReplyOrConcreteAnswer =
      baselineIds.length > 0 ||
      Boolean(
        confirmedReq &&
          (confirmedReq.id.startsWith('req_reply_') ||
            Boolean(
              confirmedReq.selectedOptions?.some(
                (opt) => opt !== 'undecided' && opt !== 'other'
              )
            ) ||
            (!confirmedReq.decisionId && confirmedReq.field === d.field))
      );

    if (!hasReplyOrConcreteAnswer) continue;

    const selectedOptionIds =
      baselineIds.length > 0
        ? baselineIds
        : [...(confirmedReq?.selectedOptions ?? [])];

    const currentAnswerLabel =
      baselineIds.length > 0
        ? baselineIds
            .map(
              (optId) =>
                d.options?.find((opt) => opt.id === optId)?.label ?? optId
            )
            .join(', ')
        : confirmedReq?.value ?? 'Confirmed';

    results.push({
      decision: d,
      selectedOptionIds,
      currentAnswerLabel,
    });
  }

  return results;
}

function isConfirmedHumanVerified(item: RequirementItem): boolean {
  return (
    !item.supersededBy &&
    item.status === 'Confirmed' &&
    item.reviewState === 'human_verified'
  );
}

export function diffProjectStatesAfterReply(
  before: ProjectState,
  after: ProjectState,
  reply: RecordedReply
): ClientReplyDiffSummary {
  const beforeQuestionIds = new Set(before.questions.map((q) => q.id));
  const afterQuestionIds = new Set(after.questions.map((q) => q.id));
  const beforeConflictIds = new Set(before.conflicts.map((c) => c.id));
  const beforeConfirmedIds = new Set(
    before.requirements.filter(isConfirmedHumanVerified).map((r) => r.id)
  );

  const newlyApplicableQuestions = after.questions.filter(
    (q) => !beforeQuestionIds.has(q.id)
  );
  const removedQuestions = before.questions.filter((q) => !afterQuestionIds.has(q.id));

  const resolvedDecisions: ResolvedReplyDecisionSummary[] = [];
  const noLongerApplicableQuestions: ClarificationQuestion[] = [];
  const deprioritizedOpenQuestions: ClarificationQuestion[] = [];

  for (const question of removedQuestions) {
    let resolvedItem: RequirementItem | undefined;

    if (question.decisionId) {
      resolvedItem = after.requirements.find(
        (r) => r.decisionId === question.decisionId && isConfirmedHumanVerified(r)
      );
    }

    if (!resolvedItem && question.resolvesItemIds.length > 0) {
      const targetItems = question.resolvesItemIds
        .map((id) => after.requirements.find((r) => r.id === id))
        .filter((item): item is RequirementItem => Boolean(item));

      if (
        targetItems.length > 0 &&
        targetItems.every(
          (item) =>
            isConfirmedHumanVerified(item) ||
            (Boolean(item.supersededBy) &&
              after.requirements.some(
                (rep) =>
                  rep.id === `req_reply_${item.supersededBy}` &&
                  isConfirmedHumanVerified(rep)
              ))
        )
      ) {
        resolvedItem =
          targetItems.find(isConfirmedHumanVerified) ??
          after.requirements.find(
            (rep) =>
              rep.id === `req_reply_${reply.id}` && isConfirmedHumanVerified(rep)
          );
      }
    }

    if (resolvedItem) {
      resolvedDecisions.push({
        question,
        decisionId: question.decisionId,
        resolvedValue: resolvedItem.value,
      });
    } else {
      const stillOpenInRequirements =
        (question.decisionId
          ? after.requirements.some(
              (r) =>
                !r.supersededBy &&
                r.decisionId === question.decisionId &&
                (r.status === 'Missing' || r.status === 'Unclear')
            )
          : false) ||
        question.resolvesItemIds.some((id) =>
          after.requirements.some(
            (r) =>
              !r.supersededBy &&
              r.id === id &&
              (r.status === 'Missing' || r.status === 'Unclear')
          )
        );

      if (stillOpenInRequirements) {
        deprioritizedOpenQuestions.push(question);
      } else {
        noLongerApplicableQuestions.push(question);
      }
    }
  }

  const newConflicts = after.conflicts.filter((c) => !beforeConflictIds.has(c.id));
  const remainingConflictCount = after.conflicts.filter((c) => !c.resolved).length;
  const addedConfirmedRequirements = after.requirements.filter(
    (r) => isConfirmedHumanVerified(r) && !beforeConfirmedIds.has(r.id)
  );

  return {
    replyId: reply.id,
    rawText: reply.text,
    sourceNote: reply.sourceNote,
    timestamp: reply.timestamp,
    decisionId: reply.decisionId,
    selectedOptions: reply.selectedOptions ? [...reply.selectedOptions] : undefined,
    acceptedAsSufficient: reply.acceptedAsSufficient,
    newlyApplicableQuestions,
    noLongerApplicableQuestions,
    deprioritizedOpenQuestions,
    resolvedDecisions,
    newConflicts,
    remainingConflictCount,
    blockerBefore: before.blockers.blockerCount,
    blockerAfter: after.blockers.blockerCount,
    blockerDelta: after.blockers.blockerCount - before.blockers.blockerCount,
    openQuestionsBefore: before.questions.length,
    openQuestionsAfter: after.questions.length,
    addedConfirmedRequirements,
  };
}

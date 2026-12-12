import { getDecisionNode, reconcileScopeLens } from '../engine';
import type {
  InvalidatedScopeLensSelection,
  ProjectState,
  ScopeLensReconciliation,
  ScopeLensSelection,
} from '../types/brief';

const DELIVERABLE_PREFIX = 'Potential deliverable: ';
const DEPENDENCY_PREFIX = 'Potential dependency: ';

const prettyDecisionText = (raw: string): string =>
  raw.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export interface ResolvedOptionLabel {
  id: string;
  label: string;
  isOpenEnded: boolean;
}

export interface ActiveScopeLensOverrideSummary {
  decisionId: string;
  decisionTitle: string;
  decisionQuestion: string;
  options: ResolvedOptionLabel[];
  hasConcrete: boolean;
  hasOpenEnded: boolean;
}

export interface InvalidatedScopeLensDisplay {
  decisionId: string;
  decisionTitle: string;
  attemptedOptionLabels: string[];
  source: InvalidatedScopeLensSelection['source'];
  reason: string;
}

export type ScopeLensWorkState =
  | 'no_selection'
  | 'incompatibility_error'
  | 'modeled_work'
  | 'valid_no_added_work'
  | 'unresolved_only'
  | 'mixed_no_added_work';

export type ScopeLensQuestionState =
  | 'no_selection'
  | 'incompatibility_error'
  | 'added_questions'
  | 'valid_no_added_questions';

export type ScopeLensSelectionMix =
  | 'none'
  | 'concrete_only'
  | 'unresolved_only'
  | 'mixed';

export interface ScopeLensLastAction {
  kind: 'selected' | 'switched' | 'deselected' | 'cleared_one' | 'cleared_all';
  decisionId?: string;
}

export interface ScopeLensPresentation {
  activeOverrides: ActiveScopeLensOverrideSummary[];
  selectionMix: ScopeLensSelectionMix;
  workState: ScopeLensWorkState;
  questionState: ScopeLensQuestionState;
  workEmptyMessage: string;
  questionsEmptyMessage: string;
  deliverables: string[];
  dependencies: string[];
  otherModeledWork: string[];
  reportedSuppressedCount: number;
  identifiableSuppressedQuestions: string[];
  unavailableSuppressedCount: number;
  invalidationsDisplay: InvalidatedScopeLensDisplay[];
  blockerComparison: {
    actualCount: number;
    simulatedCount: number;
    delta: number;
    actualStatusLabel: string;
    simulatedStatusLabel: string;
    simulatedItems: string[];
    semanticsNote: string;
  };
  liveAnnouncement: string;
}

export function resolveCanonicalDecisionLabels(
  decisionId: string,
  optionIds: string[]
): {
  decisionTitle: string;
  decisionQuestion: string;
  options: ResolvedOptionLabel[];
} {
  const node = getDecisionNode(decisionId);
  const decisionTitle = prettyDecisionText(node?.field ?? decisionId);
  const decisionQuestion = node?.question ?? decisionTitle;

  const options: ResolvedOptionLabel[] = optionIds.map((optId) => {
    const opt = node?.options?.find((o) => o.id === optId);
    return {
      id: optId,
      label: opt?.label ?? prettyDecisionText(optId),
      isOpenEnded: Boolean(opt?.isOpenEnded || optId === 'undecided' || optId === 'other'),
    };
  });

  return { decisionTitle, decisionQuestion, options };
}

export function buildScopeLensPresentation(
  actualState: ProjectState,
  reconciliation: ScopeLensReconciliation,
  displayedInvalidations: InvalidatedScopeLensSelection[] = reconciliation.invalidatedSelections,
  lastAction?: ScopeLensLastAction | null
): ScopeLensPresentation {
  const { diff, reconciledSelectionDetails, applicableDecisions } = reconciliation;

  const activeOverrides: ActiveScopeLensOverrideSummary[] = [];
  for (const entry of applicableDecisions) {
    const detail = reconciledSelectionDetails[entry.decision.id];
    if (!detail || detail.source !== 'hypothetical_override' || detail.selectedOptions.length === 0) {
      continue;
    }
    const resolved = resolveCanonicalDecisionLabels(entry.decision.id, detail.selectedOptions);
    const hasOpenEnded = resolved.options.some((o) => o.isOpenEnded) || detail.isOpenEnded;
    const hasConcrete = resolved.options.some((o) => !o.isOpenEnded);
    activeOverrides.push({
      decisionId: entry.decision.id,
      decisionTitle: resolved.decisionTitle,
      decisionQuestion: resolved.decisionQuestion,
      options: resolved.options,
      hasConcrete,
      hasOpenEnded,
    });
  }

  // Defensive pass in case a hypothetical override exists outside applicableDecisions order
  for (const [decId, detail] of Object.entries(reconciledSelectionDetails)) {
    if (detail.source !== 'hypothetical_override' || detail.selectedOptions.length === 0) {
      continue;
    }
    if (activeOverrides.some((item) => item.decisionId === decId)) continue;
    const resolved = resolveCanonicalDecisionLabels(decId, detail.selectedOptions);
    const hasOpenEnded = resolved.options.some((o) => o.isOpenEnded) || detail.isOpenEnded;
    const hasConcrete = resolved.options.some((o) => !o.isOpenEnded);
    activeOverrides.push({
      decisionId: decId,
      decisionTitle: resolved.decisionTitle,
      decisionQuestion: resolved.decisionQuestion,
      options: resolved.options,
      hasConcrete,
      hasOpenEnded,
    });
  }

  const anyConcrete = activeOverrides.some((o) => o.hasConcrete);
  const anyUnresolved = activeOverrides.some((o) => o.hasOpenEnded);
  const selectionMix: ScopeLensSelectionMix =
    activeOverrides.length === 0
      ? 'none'
      : anyConcrete && anyUnresolved
        ? 'mixed'
        : anyUnresolved
          ? 'unresolved_only'
          : 'concrete_only';

  const deliverables: string[] = [];
  const dependencies: string[] = [];
  const otherModeledWork: string[] = [];

  for (const rawItem of diff.addedPotentialWork) {
    if (rawItem.startsWith(DELIVERABLE_PREFIX)) {
      deliverables.push(rawItem.slice(DELIVERABLE_PREFIX.length));
    } else if (rawItem.startsWith(DEPENDENCY_PREFIX)) {
      dependencies.push(rawItem.slice(DEPENDENCY_PREFIX.length));
    } else {
      otherModeledWork.push(rawItem);
    }
  }

  let workState: ScopeLensWorkState;
  let workEmptyMessage = '';

  if (diff.incompatibilityErrors.length > 0) {
    workState = 'incompatibility_error';
  } else if (activeOverrides.length === 0) {
    workState = 'no_selection';
    workEmptyMessage =
      displayedInvalidations.length > 0
        ? 'Hypothetical choices were cleared because dependencies or policies changed. Select a hypothetical option to explore its effects.'
        : 'Select a hypothetical option to explore its effects.';
  } else if (diff.addedPotentialWork.length > 0) {
    workState = 'modeled_work';
  } else if (selectionMix === 'mixed') {
    workState = 'mixed_no_added_work';
    workEmptyMessage =
      'Scenario includes active concrete and unresolved choices. No additional work is modeled yet, and unresolved choices keep scope open.';
  } else if (selectionMix === 'unresolved_only') {
    workState = 'unresolved_only';
    workEmptyMessage =
      'Unresolved hypothetical choice active. Keeps scope open for discovery without modeling additional deliverables.';
  } else {
    workState = 'valid_no_added_work';
    workEmptyMessage = 'Scenario updated. No additional work is modeled for this selection.';
  }

  let questionState: ScopeLensQuestionState;
  let questionsEmptyMessage = '';

  if (diff.incompatibilityErrors.length > 0) {
    questionState = 'incompatibility_error';
    questionsEmptyMessage = 'Resolve incompatible options above to compute simulated follow-up questions.';
  } else if (activeOverrides.length === 0) {
    questionState = 'no_selection';
    questionsEmptyMessage =
      'Select a hypothetical option to see whether new follow-up questions would apply.';
  } else if (diff.addedQuestions.length > 0) {
    questionState = 'added_questions';
  } else {
    questionState = 'valid_no_added_questions';
    questionsEmptyMessage =
      'No newly applicable follow-up questions triggered by the active hypothetical selection.';
  }

  const visibleQuestionById = new Map(actualState.questions.map((q) => [q.id, q.text]));
  const identifiableSuppressedQuestions: string[] = [];
  for (const id of diff.suppressedQuestionIds) {
    const label = visibleQuestionById.get(id);
    if (label) {
      identifiableSuppressedQuestions.push(label);
    }
  }
  const reportedSuppressedCount = diff.suppressedQuestionIds.length;
  const unavailableSuppressedCount = Math.max(
    0,
    reportedSuppressedCount - identifiableSuppressedQuestions.length
  );

  const invalidationsDisplay: InvalidatedScopeLensDisplay[] = displayedInvalidations.map(
    (inv) => {
      const resolved = resolveCanonicalDecisionLabels(inv.decisionId, inv.attemptedOptions);
      return {
        decisionId: inv.decisionId,
        decisionTitle: resolved.decisionTitle,
        attemptedOptionLabels: resolved.options.map((o) => o.label),
        source: inv.source,
        reason: inv.reason,
      };
    }
  );

  const blockerComparison = {
    actualCount: actualState.blockers.blockerCount,
    simulatedCount: diff.simulatedBlockers.blockerCount,
    delta: diff.simulatedBlockers.blockerCount - actualState.blockers.blockerCount,
    actualStatusLabel: actualState.blockers.statusLabel,
    simulatedStatusLabel: diff.simulatedBlockers.statusLabel,
    simulatedItems: diff.simulatedBlockers.blockers,
    semanticsNote:
      'Both counts use unanswered Blocker questions plus unresolved conflicts; simulated selections never resolve actual blockers or conflicts.',
  };

  let liveAnnouncement = '';
  if (activeOverrides.length === 0) {
    if (invalidationsDisplay.length > 0) {
      liveAnnouncement = `Hypothetical selection cleared (${invalidationsDisplay
        .map((i) => i.decisionTitle)
        .join(', ')}). No hypothetical selections active.`;
    } else if (lastAction?.kind === 'cleared_all') {
      liveAnnouncement = 'Cleared all hypothetical simulations. Actual scope remains unchanged.';
    } else if (
      (lastAction?.kind === 'cleared_one' || lastAction?.kind === 'deselected') &&
      lastAction.decisionId
    ) {
      const decMeta = resolveCanonicalDecisionLabels(lastAction.decisionId, []);
      liveAnnouncement = `Cleared hypothetical override for ${decMeta.decisionTitle}. No hypothetical selections active.`;
    } else {
      liveAnnouncement = 'No hypothetical selections active.';
    }
  } else {
    const selectionSummary = activeOverrides
      .map((o) => `${o.decisionTitle}: ${o.options.map((opt) => opt.label).join(', ')}`)
      .join('; ');
    const actionPrefix =
      lastAction?.decisionId &&
      activeOverrides.find((o) => o.decisionId === lastAction.decisionId)
        ? `Updated ${
            activeOverrides.find((o) => o.decisionId === lastAction.decisionId)?.decisionTitle
          }. `
        : lastAction?.kind === 'cleared_one' && lastAction.decisionId
          ? `Cleared ${resolveCanonicalDecisionLabels(lastAction.decisionId, []).decisionTitle}. `
          : '';
    const workSummary =
      workState === 'incompatibility_error'
        ? 'incompatible option conflict — choose compatible options'
        : workState === 'modeled_work'
          ? `${diff.addedPotentialWork.length} modeled additional work item${
              diff.addedPotentialWork.length === 1 ? '' : 's'
            }`
          : workState === 'unresolved_only'
            ? 'unresolved open choice, 0 modeled deliverables'
            : workState === 'mixed_no_added_work'
              ? 'mixed concrete and unresolved choices, 0 modeled deliverables'
              : 'no additional work modeled';
    liveAnnouncement = `${actionPrefix}Active simulation — ${selectionSummary}. ${workSummary}, ${
      diff.addedQuestions.length
    } new question${diff.addedQuestions.length === 1 ? '' : 's'}, simulated blockers ${
      blockerComparison.simulatedCount
    } (actual ${blockerComparison.actualCount}).`;
  }

  return {
    activeOverrides,
    selectionMix,
    workState,
    questionState,
    workEmptyMessage,
    questionsEmptyMessage,
    deliverables,
    dependencies,
    otherModeledWork,
    reportedSuppressedCount,
    identifiableSuppressedQuestions,
    unavailableSuppressedCount,
    invalidationsDisplay,
    blockerComparison,
    liveAnnouncement,
  };
}

/**
 * Extracts strictly user hypothetical overrides from `reconcileScopeLens`
 * so `actual_baseline` selections are never copied into hypothetical UI state.
 */
export function extractHypotheticalSelections(
  reconciliation: ScopeLensReconciliation
): ScopeLensSelection {
  const next: ScopeLensSelection = {};
  for (const [decisionId, detail] of Object.entries(
    reconciliation.reconciledSelectionDetails
  )) {
    if (
      detail.source === 'hypothetical_override' &&
      detail.selectedOptions.length > 0
    ) {
      next[decisionId] = [...detail.selectedOptions];
    }
  }
  return next;
}

/**
 * Evaluates a ScopeLens option change exclusively through the canonical engine
 * `reconcileScopeLens` API and returns the clean converged reconciliation (with
 * pruned descendants removed) alongside any non-blocking invalidation notices.
 */
export function applyScopeLensChange(
  actualState: ProjectState,
  currentSelections: ScopeLensSelection,
  decisionId: string,
  options: string[]
): {
  reconciliation: ScopeLensReconciliation;
  nextSelections: ScopeLensSelection;
  invalidatedSelections: InvalidatedScopeLensSelection[];
} {
  const rawNext: ScopeLensSelection = { ...currentSelections };
  if (options.length > 0) {
    rawNext[decisionId] = [...options];
  } else {
    delete rawNext[decisionId];
  }

  const initial = reconcileScopeLens(actualState, rawNext);
  const nextSelections = extractHypotheticalSelections(initial);
  const reconciliation =
    initial.invalidatedSelections.length > 0
      ? reconcileScopeLens(actualState, nextSelections)
      : initial;

  return {
    reconciliation,
    nextSelections,
    invalidatedSelections: initial.invalidatedSelections,
  };
}

/**
 * Resolves the authoritative ScopeLens view model from `reconcileScopeLens`,
 * ensuring invalidated selections never block valid reconciled potential work.
 */
export function resolveScopeLensView(
  actualState: ProjectState,
  selections: ScopeLensSelection
): {
  reconciliation: ScopeLensReconciliation;
  reconciledHypotheticalSelections: ScopeLensSelection;
  invalidatedSelections: InvalidatedScopeLensSelection[];
} {
  const initial = reconcileScopeLens(actualState, selections);
  const reconciledHypotheticalSelections = extractHypotheticalSelections(initial);
  const reconciliation =
    initial.invalidatedSelections.length > 0
      ? reconcileScopeLens(actualState, reconciledHypotheticalSelections)
      : initial;

  return {
    reconciliation,
    reconciledHypotheticalSelections,
    invalidatedSelections: initial.invalidatedSelections,
  };
}

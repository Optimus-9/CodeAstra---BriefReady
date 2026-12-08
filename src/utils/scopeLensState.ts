import { reconcileScopeLens } from '../engine';
import type {
  InvalidatedScopeLensSelection,
  ProjectState,
  ScopeLensReconciliation,
  ScopeLensSelection,
} from '../types/brief';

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

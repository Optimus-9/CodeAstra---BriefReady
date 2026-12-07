import { reconcileScopeLens } from '../engine';
import type {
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
 * `reconcileScopeLens` API and returns the reconciled hypothetical overrides.
 */
export function applyScopeLensChange(
  actualState: ProjectState,
  currentSelections: ScopeLensSelection,
  decisionId: string,
  options: string[]
): {
  reconciliation: ScopeLensReconciliation;
  nextSelections: ScopeLensSelection;
} {
  const rawNext: ScopeLensSelection = { ...currentSelections };
  if (options.length > 0) {
    rawNext[decisionId] = [...options];
  } else {
    delete rawNext[decisionId];
  }

  const reconciliation = reconcileScopeLens(actualState, rawNext);
  return {
    reconciliation,
    nextSelections: extractHypotheticalSelections(reconciliation),
  };
}

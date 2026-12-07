import {
  getDecisionNode,
  isItemConfirmedInScope,
  resolveActiveDecisionGraph,
  validateDecisionSelection,
} from '../engine';
import type { DecisionNode, ProjectState, ScopeLensSelection } from '../types/brief';

function buildActualBaselineSelections(p: ProjectState): Map<string, string[]> {
  const baseline = new Map<string, string[]>();

  for (const req of p.requirements) {
    if (!isItemConfirmedInScope(req) || !req.decisionId || !req.selectedOptions?.length) {
      continue;
    }
    const validation = validateDecisionSelection({
      decisionId: req.decisionId,
      selectedOptions: req.selectedOptions,
      text: req.value,
      capabilities: p.capabilities,
      requirements: p.requirements,
      selectedOptionsByDecision: baseline,
    });
    if (validation.valid && validation.resolved && validation.concreteOptions.length > 0) {
      baseline.set(req.decisionId, validation.concreteOptions);
    }
  }

  const blockedReplyIds = new Set(
    p.conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  for (const reply of p.recordedReplies) {
    if (blockedReplyIds.has(reply.id) || !reply.decisionId) continue;
    const validation = validateDecisionSelection({
      decisionId: reply.decisionId,
      selectedOptions: reply.selectedOptions,
      text: reply.text,
      acceptedAsSufficient: reply.acceptedAsSufficient,
      capabilities: p.capabilities,
      requirements: p.requirements,
      selectedOptionsByDecision: baseline,
    });
    if (validation.valid && validation.resolved && validation.concreteOptions.length > 0) {
      baseline.set(reply.decisionId, validation.concreteOptions);
    }
  }

  return baseline;
}

function isDecisionAlreadyConfirmed(
  p: ProjectState,
  decision: DecisionNode,
  baselineSelections: Map<string, string[]>
): boolean {
  if (baselineSelections.has(decision.id)) return true;
  return p.requirements.some(
    (r) =>
      isItemConfirmedInScope(r) &&
      (r.decisionId === decision.id || r.field === decision.field)
  );
}

function buildCombinedSelectionMap(
  p: ProjectState,
  baselineSelections: Map<string, string[]>,
  selections: ScopeLensSelection
): Map<string, string[]> {
  const combined = new Map(baselineSelections);
  for (const [decisionId, rawOptions] of Object.entries(selections)) {
    const node = getDecisionNode(decisionId);
    if (!node) continue;
    const concrete = rawOptions.filter((optId) => {
      const opt = node.options?.find((o) => o.id === optId);
      return !!opt && !opt.isOpenEnded;
    });
    if (concrete.length > 0) {
      combined.set(decisionId, concrete);
    }
  }
  // Keep unused parameter reference clean if future validation needs p
  void p;
  return combined;
}

/**
 * Interim ScopeLens UI adapter built strictly on canonical engine exports
 * (`isItemConfirmedInScope`, `validateDecisionSelection`, `resolveActiveDecisionGraph`).
 * Keeps selected applicable controls visible after leaving `diff.addedQuestions`,
 * preserves independent compatible selections, and clears inactive/invalidated children
 * with human-readable reasons until Siddharth publishes an engine-owned ScopeLensDiff
 * applicability/reconciliation field.
 */
export function reconcileScopeLensState(
  p: ProjectState,
  rawSelections: ScopeLensSelection
): {
  selections: ScopeLensSelection;
  applicableDecisions: DecisionNode[];
  clearedReasons: string[];
} {
  const baselineSelections = buildActualBaselineSelections(p);
  const next: ScopeLensSelection = {};
  const clearedReasons: string[] = [];

  for (const [decId, opts] of Object.entries(rawSelections)) {
    if (!opts?.length) continue;
    const node = getDecisionNode(decId);
    if (!node?.options?.length) continue;
    const validOptIds = new Set(node.options.map((o) => o.id));
    const filtered = Array.from(new Set(opts)).filter((id) => validOptIds.has(id));
    if (filtered.length > 0) {
      next[decId] = filtered;
    }
  }

  let activeNodes: DecisionNode[] = [];
  for (let pass = 0; pass < 32; pass++) {
    activeNodes = resolveActiveDecisionGraph(
      p.capabilities,
      buildCombinedSelectionMap(p, baselineSelections, next)
    );
    const editableIds = new Set(
      activeNodes
        .filter((d) => !!d.options?.length && !isDecisionAlreadyConfirmed(p, d, baselineSelections))
        .map((d) => d.id)
    );

    let changed = false;
    for (const decId of Object.keys(next)) {
      if (!editableIds.has(decId)) {
        const node = getDecisionNode(decId);
        const label = node?.field ? node.field.replace(/_/g, ' ') : decId;
        clearedReasons.push(
          `Cleared "${label}" because its parent dependency or actor applicability is no longer active.`
        );
        delete next[decId];
        changed = true;
      }
    }
    if (!changed) break;
  }

  const applicableDecisions = activeNodes.filter(
    (d) => !!d.options?.length && !isDecisionAlreadyConfirmed(p, d, baselineSelections)
  );

  return { selections: next, applicableDecisions, clearedReasons };
}

export function getDecisionIncompatibilityErrors(
  node: DecisionNode,
  selected: string[]
): string[] {
  const errors: string[] = [];
  for (const [a, b] of node.incompatiblePairs ?? []) {
    if (selected.includes(a) && selected.includes(b)) {
      const labelA = node.options?.find((o) => o.id === a)?.label ?? a;
      const labelB = node.options?.find((o) => o.id === b)?.label ?? b;
      errors.push(`"${labelA}" cannot be combined with "${labelB}".`);
    }
  }
  return errors;
}

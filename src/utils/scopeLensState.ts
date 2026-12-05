import { getDecisionNode, resolveActiveDecisionGraph } from '../engine';
import type { DecisionNode, ProjectState, ScopeLensSelection } from '../types/brief';

function isDecisionAlreadyConfirmed(p: ProjectState, decision: DecisionNode): boolean {
  const confirmedInReqs = p.requirements.some(
    (r) =>
      r.status === 'Confirmed' &&
      !r.supersededBy &&
      r.reviewState !== 'rejected' &&
      r.reviewState !== 'unverified_quote' &&
      r.reviewState !== 'user_edited_unverified' &&
      (r.decisionId === decision.id || r.field === decision.field)
  );
  if (confirmedInReqs) return true;

  const blockedReplyIds = new Set(
    p.conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  return p.recordedReplies.some((reply) => {
    if (blockedReplyIds.has(reply.id) || reply.decisionId !== decision.id) return false;
    const opts = (reply.selectedOptions ?? []).filter((o) => o !== 'undecided' && o !== 'other');
    return opts.length > 0;
  });
}

function getActualConcreteSelections(p: ProjectState): Map<string, string[]> {
  const blockedReplyIds = new Set(
    p.conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );
  const map = new Map<string, string[]>();
  for (const reply of p.recordedReplies) {
    if (blockedReplyIds.has(reply.id) || !reply.decisionId || !reply.selectedOptions?.length) {
      continue;
    }
    const concrete = reply.selectedOptions.filter((o) => o !== 'undecided' && o !== 'other');
    if (concrete.length > 0) {
      map.set(reply.decisionId, concrete);
    }
  }
  return map;
}

function buildCombinedSelectionMap(
  p: ProjectState,
  selections: ScopeLensSelection
): Map<string, string[]> {
  const combined = getActualConcreteSelections(p);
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
  return combined;
}

/**
 * Reconciles hypothetical ScopeLens selections against the canonical engine decision graph
 * (`resolveActiveDecisionGraph`) so that:
 * - Active selected controls remain visible even after their hypothetical question resolves.
 * - Independent compatible selections are preserved when another decision changes.
 * - Inactive or invalid descendant selections are cleared without hiding active controls.
 */
export function reconcileScopeLensState(
  p: ProjectState,
  rawSelections: ScopeLensSelection
): {
  selections: ScopeLensSelection;
  applicableDecisions: DecisionNode[];
} {
  const next: ScopeLensSelection = {};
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
    activeNodes = resolveActiveDecisionGraph(p.capabilities, buildCombinedSelectionMap(p, next));
    const editableIds = new Set(
      activeNodes
        .filter((d) => !!d.options?.length && !isDecisionAlreadyConfirmed(p, d))
        .map((d) => d.id)
    );

    let changed = false;
    for (const decId of Object.keys(next)) {
      if (!editableIds.has(decId)) {
        delete next[decId];
        changed = true;
      }
    }
    if (!changed) break;
  }

  const applicableDecisions = activeNodes.filter(
    (d) => !!d.options?.length && !isDecisionAlreadyConfirmed(p, d)
  );

  return { selections: next, applicableDecisions };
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

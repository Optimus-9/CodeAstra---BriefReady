import type {
  ClarificationQuestion,
  ProjectState,
  RecordedReply,
  ScopeLensDiff,
  ScopeLensSelection,
} from '../types/brief';
import {
  deepClone,
  isCapabilityActorExcluded,
  resolveActiveDecisionGraph,
} from './graphEngine';
import { rankClarificationQuestions } from './questionRanker';
import { getDecisionNode } from './registry';

const SCOPELENS_BANNER =
  'Hypothetical ScopeLens Preview — Not confirmed scope. Actual requirements, deliverables, and draft brief remain unchanged.';

/**
 * Non-mutating ScopeLens what-if simulation engine.
 *
 * Deep-clones all relevant state inputs before evaluating hypothetical option selections
 * (`manual_approval`, `live_reservation`, `hybrid`, `other`, `undecided`, or compatible
 * multi-option combinations). NEVER mutates `actualState`.
 */
export function simulateScopeLens(
  actualState: ProjectState,
  selections: ScopeLensSelection
): ScopeLensDiff {
  const clonedCapabilities = deepClone(actualState.capabilities);
  const clonedRequirements = deepClone(actualState.requirements);
  const clonedReplies = deepClone(actualState.recordedReplies);
  const clonedConflicts = deepClone(actualState.conflicts);
  const clonedSelections = deepClone(selections);

  const incompatibilityErrors: string[] = [];
  const concreteSelections = new Map<string, string[]>();

  // Validate selections against registry & existing actor exclusions
  for (const [decisionId, rawOptions] of Object.entries(clonedSelections)) {
    const uniqueOpts = Array.from(new Set(rawOptions ?? []));
    if (uniqueOpts.length === 0) continue;

    const decision = getDecisionNode(decisionId);
    if (!decision) {
      incompatibilityErrors.push(
        `Unknown decision '${decisionId}' in ScopeLens selection.`
      );
      continue;
    }

    const validOptIds = new Set((decision.options ?? []).map((o) => o.id));
    for (const optId of uniqueOpts) {
      if (!validOptIds.has(optId)) {
        incompatibilityErrors.push(
          `Unknown option '${optId}' for decision '${decisionId}'.`
        );
      }
    }

    const pairErrorMessages = new Set<string>();
    for (const [a, b] of decision.incompatiblePairs ?? []) {
      if (uniqueOpts.includes(a) && uniqueOpts.includes(b)) {
        const msg = `Incompatible options on '${decisionId}': '${a}' cannot be combined with '${b}'.`;
        pairErrorMessages.add(msg);
        incompatibilityErrors.push(msg);
      }
    }

    if (
      !decision.allowMultiple &&
      uniqueOpts.length > 1 &&
      pairErrorMessages.size === 0
    ) {
      incompatibilityErrors.push(
        `Decision '${decisionId}' accepts a single option; cannot combine ${uniqueOpts.join(', ')}.`
      );
    }

    if (
      decision.suppressedWhenActorExcluded &&
      isCapabilityActorExcluded(
        clonedCapabilities,
        decision.capabilityId,
        decision.actor
      ) &&
      uniqueOpts.some((o) => o !== 'guest_only' && o !== 'undecided')
    ) {
      incompatibilityErrors.push(
        `Cannot simulate '${uniqueOpts.join(', ')}' on '${decisionId}' because '${decision.capabilityId}' is explicitly excluded for actor '${decision.actor}'.`
      );
    }

    const concreteOpts = uniqueOpts.filter((optId) => {
      const opt = decision.options?.find((o) => o.id === optId);
      return opt && !opt.isOpenEnded;
    });

    if (concreteOpts.length > 0) {
      concreteSelections.set(decisionId, concreteOpts);
    }
  }

  if (incompatibilityErrors.length > 0) {
    return {
      isHypothetical: true,
      bannerText: SCOPELENS_BANNER,
      selections: clonedSelections,
      addedPotentialWork: [],
      addedQuestions: [],
      suppressedQuestionIds: [],
      incompatibilityErrors: Array.from(new Set(incompatibilityErrors)),
      simulatedBlockers: deepClone(actualState.blockers),
    };
  }

  // Merge existing substantive replies with hypothetical concrete ScopeLens selections
  const combinedSelections = new Map<string, string[]>();
  const blockedReplyIds = new Set<string>(
    clonedConflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  for (const reply of clonedReplies) {
    if (blockedReplyIds.has(reply.id)) continue;
    if (!reply.decisionId || !reply.selectedOptions?.length) continue;
    const concrete = reply.selectedOptions.filter(
      (o) => o !== 'undecided' && o !== 'other'
    );
    if (concrete.length > 0) {
      combinedSelections.set(reply.decisionId, concrete);
    }
  }

  const simulatedReplies: RecordedReply[] = [...clonedReplies];
  const addedPotentialWorkSet = new Set<string>();

  for (const [decId, opts] of concreteSelections.entries()) {
    combinedSelections.set(decId, opts);
    const decision = getDecisionNode(decId);
    if (!decision) continue;

    for (const optId of opts) {
      const opt = decision.options?.find((o) => o.id === optId);
      if (!opt) continue;
      for (const work of opt.potentialDeliverables ?? []) {
        addedPotentialWorkSet.add(`Potential deliverable: ${work}`);
      }
      for (const dep of opt.potentialDependencies ?? []) {
        addedPotentialWorkSet.add(`Potential dependency: ${dep}`);
      }
    }

    simulatedReplies.push({
      id: `scopelens_sim_${decId}`,
      decisionId: decId,
      selectedOptions: opts,
      text: `Hypothetical ScopeLens selection: ${opts.join(', ')}`,
      timestamp: 'scopelens-simulation',
      sourceNote: 'Hypothetical ScopeLens preview',
    });
  }

  // Evaluate simulated decision graph
  const simActiveDecisions = resolveActiveDecisionGraph(
    clonedCapabilities,
    combinedSelections
  );

  // Also ensure baseline Baseline/Actual comparison uses consistent uncapped baseline questions
  const actualActiveDecisions = resolveActiveDecisionGraph(
    clonedCapabilities,
    (() => {
      const m = new Map<string, string[]>();
      for (const reply of clonedReplies) {
        if (blockedReplyIds.has(reply.id)) continue;
        if (reply.decisionId && reply.selectedOptions?.length) {
          const concrete = reply.selectedOptions.filter(
            (o) => o !== 'undecided' && o !== 'other'
          );
          if (concrete.length > 0) m.set(reply.decisionId, concrete);
        }
      }
      return m;
    })()
  );

  const actualFull = rankClarificationQuestions(
    clonedRequirements,
    actualActiveDecisions,
    clonedReplies,
    { conflicts: clonedConflicts, maxQuestions: 50 }
  );

  const simulatedFull = rankClarificationQuestions(
    clonedRequirements,
    simActiveDecisions,
    simulatedReplies,
    { conflicts: clonedConflicts, maxQuestions: 50 }
  );

  const actualQuestionIdSet = new Set(actualFull.questions.map((q) => q.id));
  const simQuestionIdSet = new Set(simulatedFull.questions.map((q) => q.id));

  const addedQuestions: ClarificationQuestion[] = simulatedFull.questions.filter(
    (q) => !actualQuestionIdSet.has(q.id)
  );

  const suppressedQuestionIds: string[] = actualState.questions
    .filter((q) => !simQuestionIdSet.has(q.id))
    .map((q) => q.id);

  return {
    isHypothetical: true,
    bannerText: SCOPELENS_BANNER,
    selections: clonedSelections,
    addedPotentialWork: Array.from(addedPotentialWorkSet),
    addedQuestions,
    suppressedQuestionIds,
    incompatibilityErrors: [],
    simulatedBlockers: simulatedFull.blockers,
  };
}

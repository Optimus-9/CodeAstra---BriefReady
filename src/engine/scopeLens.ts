import type {
  ClarificationQuestion,
  ProjectState,
  RecordedReply,
  ScopeLensDiff,
  ScopeLensSelection,
} from '../types/brief';
import {
  cloneValue,
  resolveActiveDecisionGraph,
  validateDecisionSelection,
} from './decisionValidator';
import {
  isItemConfirmedInScope,
  rankClarificationQuestions,
} from './questionRanker';
import { getDecisionNode } from './registry';

const SCOPELENS_BANNER =
  'Hypothetical ScopeLens Preview — Not confirmed scope. Actual requirements, deliverables, and draft brief remain unchanged.';

/**
 * Non-mutating ScopeLens what-if simulation engine.
 *
 * Deep-clones all relevant state inputs before validating and evaluating hypothetical
 * option selections against the shared deterministic registry validator.
 * Rejects inactive, unrelated, actor-excluded, and incompatible selections, and NEVER
 * mutates `actualState`.
 */
export function simulateScopeLens(
  actualState: ProjectState,
  selections: ScopeLensSelection
): ScopeLensDiff {
  const clonedCapabilities = cloneValue(actualState.capabilities);
  const clonedRequirements = cloneValue(actualState.requirements);
  const clonedReplies = cloneValue(actualState.recordedReplies);
  const clonedConflicts = cloneValue(actualState.conflicts);
  const clonedSelections = cloneValue(selections);

  const blockedReplyIds = new Set<string>(
    clonedConflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  // Build actual-state baseline selections from verified initial explicit decisions + valid replies
  const baselineSelections = new Map<string, string[]>();
  for (const req of clonedRequirements) {
    if (!isItemConfirmedInScope(req) || !req.decisionId || !req.selectedOptions?.length) {
      continue;
    }
    const validation = validateDecisionSelection({
      decisionId: req.decisionId,
      selectedOptions: req.selectedOptions,
      text: req.value,
      capabilities: clonedCapabilities,
      requirements: clonedRequirements,
      selectedOptionsByDecision: baselineSelections,
    });
    if (validation.valid && validation.resolved && validation.concreteOptions.length > 0) {
      baselineSelections.set(req.decisionId, validation.concreteOptions);
    }
  }

  for (const reply of clonedReplies) {
    if (blockedReplyIds.has(reply.id)) continue;
    if (!reply.decisionId) continue;
    const validation = validateDecisionSelection({
      decisionId: reply.decisionId,
      selectedOptions: reply.selectedOptions,
      text: reply.text,
      acceptedAsSufficient: reply.acceptedAsSufficient,
      capabilities: clonedCapabilities,
      requirements: clonedRequirements,
      selectedOptionsByDecision: baselineSelections,
    });
    if (validation.valid && validation.resolved && validation.concreteOptions.length > 0) {
      baselineSelections.set(reply.decisionId, validation.concreteOptions);
    }
  }

  const incompatibilityErrors: string[] = [];
  const combinedSelections = new Map<string, string[]>(baselineSelections);
  const pendingDecisionIds = Object.keys(clonedSelections).filter(
    (decId) => (clonedSelections[decId] ?? []).length > 0
  );
  const validatedDecisionIds = new Set<string>();

  // Topological validation loop: allows child decisions activated by a parent selected in the same simulation
  let madeProgress = true;
  while (madeProgress) {
    madeProgress = false;
    const currentActiveIds = new Set(
      resolveActiveDecisionGraph(clonedCapabilities, combinedSelections).map(
        (d) => d.id
      )
    );

    for (const decisionId of pendingDecisionIds) {
      if (validatedDecisionIds.has(decisionId)) continue;
      const rawOptions = Array.from(new Set(clonedSelections[decisionId] ?? []));
      if (rawOptions.length === 0) {
        validatedDecisionIds.add(decisionId);
        continue;
      }

      const validation = validateDecisionSelection({
        decisionId,
        selectedOptions: rawOptions,
        capabilities: clonedCapabilities,
        requirements: clonedRequirements,
        selectedOptionsByDecision: combinedSelections,
        activeDecisionIds: currentActiveIds,
      });

      if (!validation.valid) {
        // Defer inactive errors until parent options in this batch have had a chance to activate them
        const isOnlyInactiveError = validation.errors.every((err) =>
          err.includes('is currently inactive or missing satisfied parent dependencies')
        );
        if (!isOnlyInactiveError) {
          for (const err of validation.errors) {
            incompatibilityErrors.push(err);
          }
          validatedDecisionIds.add(decisionId);
        }
        continue;
      }

      validatedDecisionIds.add(decisionId);
      if (validation.resolved && validation.concreteOptions.length > 0) {
        combinedSelections.set(decisionId, validation.concreteOptions);
        madeProgress = true;
      }
    }
  }

  // Any remaining pending decision ID was never activated in the simulated graph -> collect its exact error
  const finalActiveIds = new Set(
    resolveActiveDecisionGraph(clonedCapabilities, combinedSelections).map(
      (d) => d.id
    )
  );
  for (const decisionId of pendingDecisionIds) {
    if (validatedDecisionIds.has(decisionId)) continue;
    const rawOptions = Array.from(new Set(clonedSelections[decisionId] ?? []));
    const validation = validateDecisionSelection({
      decisionId,
      selectedOptions: rawOptions,
      capabilities: clonedCapabilities,
      requirements: clonedRequirements,
      selectedOptionsByDecision: combinedSelections,
      activeDecisionIds: finalActiveIds,
    });
    if (!validation.valid) {
      for (const err of validation.errors) {
        incompatibilityErrors.push(err);
      }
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
      simulatedBlockers: cloneValue(actualState.blockers),
    };
  }

  // Collect potential deliverables/dependencies and simulated replies strictly for resolved concrete options
  const simulatedReplies: RecordedReply[] = [...clonedReplies];
  const addedPotentialWorkSet = new Set<string>();

  for (const decisionId of pendingDecisionIds) {
    const concreteOpts = combinedSelections.get(decisionId);
    const rawOpts = Array.from(new Set(clonedSelections[decisionId] ?? []));
    // Only include options explicitly selected in this simulation (when resolved)
    const decision = getDecisionNode(decisionId);
    if (!decision) continue;

    const chosenConcrete = rawOpts.filter((optId) => {
      const opt = decision.options?.find((o) => o.id === optId);
      return opt && !opt.isOpenEnded;
    });
    if (chosenConcrete.length === 0 || !concreteOpts) continue;

    for (const optId of chosenConcrete) {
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
      id: `scopelens_sim_${decisionId}`,
      decisionId,
      selectedOptions: chosenConcrete,
      text: `Hypothetical ScopeLens selection: ${chosenConcrete.join(', ')}`,
      timestamp: 'scopelens-simulation',
      sourceNote: 'Hypothetical ScopeLens preview',
    });
  }

  const actualActiveDecisions = resolveActiveDecisionGraph(
    clonedCapabilities,
    baselineSelections
  );
  const simActiveDecisions = resolveActiveDecisionGraph(
    clonedCapabilities,
    combinedSelections
  );

  const actualFull = rankClarificationQuestions(
    clonedRequirements,
    actualActiveDecisions,
    clonedReplies,
    {
      conflicts: clonedConflicts,
      maxQuestions: 50,
      capabilities: clonedCapabilities,
      selectedOptionsByDecision: baselineSelections,
    }
  );

  const simulatedFull = rankClarificationQuestions(
    clonedRequirements,
    simActiveDecisions,
    simulatedReplies,
    {
      conflicts: clonedConflicts,
      maxQuestions: 50,
      capabilities: clonedCapabilities,
      selectedOptionsByDecision: combinedSelections,
    }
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

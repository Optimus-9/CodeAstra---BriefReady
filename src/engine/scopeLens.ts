import type {
  ClarificationQuestion,
  InvalidatedScopeLensSelection,
  ProjectState,
  ReconciledScopeLensSelection,
  RecordedReply,
  ScopeLensDecisionEntry,
  ScopeLensDiff,
  ScopeLensReconciliation,
  ScopeLensSelection,
} from '../types/brief';
import {
  cloneValue,
  hasNonMandatoryAuthPolicy,
  isCapabilityActorExcluded,
  resolveActiveDecisionGraph,
  validateDecisionRegistrySyntax,
  validateDecisionSelection,
} from './decisionValidator';
import {
  isItemConfirmedInScope,
  rankClarificationQuestions,
} from './questionRanker';
import { getDecisionNode, REGISTRY } from './registry';

const SCOPELENS_BANNER =
  'Hypothetical ScopeLens Preview — Not confirmed scope. Actual requirements, deliverables, and draft brief remain unchanged.';

function buildActualBaselineSelections(
  actualState: ProjectState
): {
  baselineSelections: Map<string, string[]>;
  blockedReplyIds: Set<string>;
} {
  const capabilities = cloneValue(actualState.capabilities);
  const requirements = cloneValue(actualState.requirements);
  const replies = cloneValue(actualState.recordedReplies);
  const conflicts = cloneValue(actualState.conflicts);

  const blockedReplyIds = new Set<string>(
    conflicts
      .filter((c) => !c.resolved || c.resolution === 'keep_original')
      .map((c) => c.replyId)
  );

  const baselineSelections = new Map<string, string[]>();
  const applied = new Set<string>();
  let progressed = true;
  let iterations = 0;
  const maxIter = REGISTRY.decisions.length + 2;

  while (progressed && iterations < maxIter) {
    progressed = false;
    iterations++;
    const activeIds = new Set(
      resolveActiveDecisionGraph(capabilities, baselineSelections).map(
        (d) => d.id
      )
    );

    for (const req of requirements) {
      if (applied.has(`req:${req.id}`)) continue;
      if (!isItemConfirmedInScope(req) || !req.decisionId || !req.selectedOptions?.length) {
        continue;
      }
      const validation = validateDecisionSelection({
        decisionId: req.decisionId,
        selectedOptions: req.selectedOptions,
        text: req.value,
        capabilities,
        requirements,
        selectedOptionsByDecision: baselineSelections,
        activeDecisionIds: activeIds,
      });
      if (
        validation.valid &&
        validation.resolved &&
        validation.concreteOptions.length > 0
      ) {
        baselineSelections.set(req.decisionId, validation.concreteOptions);
        applied.add(`req:${req.id}`);
        progressed = true;
      }
    }

    for (const reply of replies) {
      if (applied.has(`reply:${reply.id}`)) continue;
      if (blockedReplyIds.has(reply.id) || !reply.decisionId) continue;
      const validation = validateDecisionSelection({
        decisionId: reply.decisionId,
        selectedOptions: reply.selectedOptions,
        text: reply.text,
        acceptedAsSufficient: reply.acceptedAsSufficient,
        capabilities,
        requirements,
        selectedOptionsByDecision: baselineSelections,
        activeDecisionIds: activeIds,
      });
      if (
        validation.valid &&
        validation.resolved &&
        validation.concreteOptions.length > 0
      ) {
        baselineSelections.set(reply.decisionId, validation.concreteOptions);
        applied.add(`reply:${reply.id}`);
        progressed = true;
      }
    }
  }

  return { baselineSelections, blockedReplyIds };
}

/**
 * Authoritative engine-owned ScopeLens applicability and reconciliation API.
 *
 * Returns:
 * - `actualBaselineSelections`: concrete baseline selections from verified initial items and valid replies
 * - `applicableDecisions`: all active hypothetical decisions (including already-selected ones)
 * - `reconciledSelections` & `reconciledSelectionDetails`: valid reconciled choices with provenance
 * - `invalidatedSelections`: requested or baseline selections that became invalid/inactive, with reasons
 * - `diff`: backward-compatible `ScopeLensDiff` preview
 *
 * Validation is strictly order-independent against the final converged hypothetical graph.
 * NEVER mutates `actualState` or makes network calls.
 */
export function reconcileScopeLens(
  actualState: ProjectState,
  selections: ScopeLensSelection
): ScopeLensReconciliation {
  const clonedCapabilities = cloneValue(actualState.capabilities);
  const clonedRequirements = cloneValue(actualState.requirements);
  const clonedReplies = cloneValue(actualState.recordedReplies);
  const clonedConflicts = cloneValue(actualState.conflicts);
  const clonedSelections = cloneValue(selections);

  const { baselineSelections, blockedReplyIds } =
    buildActualBaselineSelections(actualState);

  const actualBaselineSelections: ScopeLensSelection = {};
  for (const [decId, opts] of baselineSelections.entries()) {
    actualBaselineSelections[decId] = [...opts];
  }

  const invalidatedMap = new Map<string, InvalidatedScopeLensSelection>();
  const incompatibilityErrors: string[] = [];

  const workingConcrete = new Map<string, string[]>(baselineSelections);
  const workingOpenEnded = new Map<string, string[]>();
  const requestedSet = new Set<string>();

  // Step 1: Static registry & policy check for every explicitly provided selection (order-independent)
  for (const [decisionId, rawOptions] of Object.entries(clonedSelections)) {
    const uniqueOpts = Array.from(new Set(rawOptions ?? []));
    if (uniqueOpts.length === 0) continue;
    requestedSet.add(decisionId);

    const syntax = validateDecisionRegistrySyntax(decisionId, uniqueOpts);
    const localErrors = [...syntax.errors];
    const decision = syntax.decision;

    if (
      decision &&
      decision.suppressedWhenActorExcluded &&
      isCapabilityActorExcluded(
        clonedCapabilities,
        decision.capabilityId,
        decision.actor
      )
    ) {
      localErrors.push(
        `Decision '${decisionId}' is excluded for actor '${decision.actor}'.`
      );
    }

    if (
      decisionId === 'customer_authentication' &&
      uniqueOpts.includes('required_account') &&
      hasNonMandatoryAuthPolicy(
        clonedCapabilities,
        clonedRequirements,
        'access',
        'customer'
      )
    ) {
      localErrors.push(
        `Option 'required_account' on 'customer_authentication' conflicts with the verified non-mandatory customer access constraint.`
      );
    }

    if (localErrors.length > 0) {
      const uniqueErrs = Array.from(new Set(localErrors));
      invalidatedMap.set(decisionId, {
        decisionId,
        attemptedOptions: uniqueOpts,
        source: 'hypothetical_override',
        reason: uniqueErrs.join(' '),
      });
      for (const err of uniqueErrs) {
        incompatibilityErrors.push(err);
      }
      continue;
    }

    if (syntax.concreteOptions.length === 0 && syntax.openEndedOptions.length > 0) {
      workingConcrete.delete(decisionId);
      workingOpenEnded.set(decisionId, syntax.openEndedOptions);
    } else if (syntax.concreteOptions.length > 0) {
      workingOpenEnded.delete(decisionId);
      workingConcrete.set(decisionId, syntax.concreteOptions);
    }
  }

  // Step 2: Fixpoint reconciliation against the FINAL converged hypothetical graph
  // Ensures insertion order never hides a parent-change invalidation of a child selection.
  let changed = true;
  let iter = 0;
  const maxIter = REGISTRY.decisions.length + 2;

  while (changed && iter < maxIter) {
    changed = false;
    iter++;
    const activeNodes = resolveActiveDecisionGraph(
      clonedCapabilities,
      workingConcrete
    );
    const activeIds = new Set(activeNodes.map((d) => d.id));

    const candidateKeys = Array.from(
      new Set([...workingConcrete.keys(), ...workingOpenEnded.keys()])
    );

    for (const decisionId of candidateKeys) {
      const concreteOpts = workingConcrete.get(decisionId);
      const openOpts = workingOpenEnded.get(decisionId);
      const attempted = concreteOpts ?? openOpts ?? [];
      const isRequested = requestedSet.has(decisionId);

      const validation = validateDecisionSelection({
        decisionId,
        selectedOptions: attempted,
        capabilities: clonedCapabilities,
        requirements: clonedRequirements,
        selectedOptionsByDecision: workingConcrete,
        activeDecisionIds: activeIds,
      });

      if (!validation.valid) {
        workingConcrete.delete(decisionId);
        workingOpenEnded.delete(decisionId);
        changed = true;

        const reason = validation.errors.join(' ');
        if (isRequested) {
          invalidatedMap.set(decisionId, {
            decisionId,
            attemptedOptions: [...attempted],
            source: 'hypothetical_override',
            reason,
          });
          for (const err of validation.errors) {
            incompatibilityErrors.push(err);
          }
        } else {
          invalidatedMap.set(decisionId, {
            decisionId,
            attemptedOptions: [...attempted],
            source: 'actual_baseline',
            reason: `Baseline selection for '${decisionId}' became inactive under hypothetical parent choices.`,
          });
        }
      }
    }
  }

  const finalActiveNodes = resolveActiveDecisionGraph(
    clonedCapabilities,
    workingConcrete
  );

  const reconciledSelections: ScopeLensSelection = {};
  const reconciledSelectionDetails: Record<string, ReconciledScopeLensSelection> =
    {};

  for (const [decId, opts] of workingConcrete.entries()) {
    const source = requestedSet.has(decId)
      ? 'hypothetical_override'
      : 'actual_baseline';
    reconciledSelections[decId] = [...opts];
    reconciledSelectionDetails[decId] = {
      decisionId: decId,
      selectedOptions: [...opts],
      source,
      isOpenEnded: false,
    };
  }

  for (const [decId, openOpts] of workingOpenEnded.entries()) {
    reconciledSelections[decId] = [...openOpts];
    reconciledSelectionDetails[decId] = {
      decisionId: decId,
      selectedOptions: [...openOpts],
      source: 'hypothetical_override',
      isOpenEnded: true,
    };
  }

  const applicableDecisions: ScopeLensDecisionEntry[] = finalActiveNodes.map(
    (decision) => {
      const detail = reconciledSelectionDetails[decision.id];
      return {
        decision,
        selectedOptions: detail ? [...detail.selectedOptions] : [],
        source: detail?.source,
        isAlreadySelected: Boolean(detail && detail.selectedOptions.length > 0),
      };
    }
  );

  const invalidatedSelections = Array.from(invalidatedMap.values());
  const uniqueIncompatibilityErrors = Array.from(new Set(incompatibilityErrors));

  if (uniqueIncompatibilityErrors.length > 0) {
    return {
      actualBaselineSelections,
      applicableDecisions,
      reconciledSelections,
      reconciledSelectionDetails,
      invalidatedSelections,
      diff: {
        isHypothetical: true,
        bannerText: SCOPELENS_BANNER,
        selections: clonedSelections,
        addedPotentialWork: [],
        addedQuestions: [],
        suppressedQuestionIds: [],
        incompatibilityErrors: uniqueIncompatibilityErrors,
        simulatedBlockers: cloneValue(actualState.blockers),
        reconciledSelections,
        applicableDecisionIds: finalActiveNodes.map((d) => d.id),
        invalidatedSelections,
      },
    };
  }

  // Mask hypothetically overridden or invalidated decision answers in cloned simulation state
  const maskedDecisionIds = new Set<string>([
    ...requestedSet,
    ...invalidatedMap.keys(),
  ]);
  const simRequirements = clonedRequirements.map((req) => {
    if (req.decisionId && maskedDecisionIds.has(req.decisionId)) {
      return { ...req, supersededBy: 'scopelens_override' };
    }
    return req;
  });

  const baseRepliesForSim = clonedReplies.filter(
    (r) =>
      !blockedReplyIds.has(r.id) &&
      !(r.decisionId && maskedDecisionIds.has(r.decisionId))
  );
  const simulatedReplies: RecordedReply[] = [...baseRepliesForSim];
  const addedPotentialWorkSet = new Set<string>();

  for (const [decisionId, detail] of Object.entries(reconciledSelectionDetails)) {
    if (detail.source !== 'hypothetical_override') continue;
    if (detail.isOpenEnded) continue;

    const decision = getDecisionNode(decisionId);
    if (!decision) continue;

    for (const optId of detail.selectedOptions) {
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
      selectedOptions: [...detail.selectedOptions],
      text: `Hypothetical ScopeLens selection: ${detail.selectedOptions.join(', ')}`,
      timestamp: 'scopelens-simulation',
      sourceNote: 'Hypothetical ScopeLens preview',
    });
  }

  const actualActiveDecisions = resolveActiveDecisionGraph(
    clonedCapabilities,
    baselineSelections
  );

  const actualFull = rankClarificationQuestions(
    clonedRequirements,
    actualActiveDecisions,
    clonedReplies,
    {
      conflicts: clonedConflicts,
      maxQuestions: Number.POSITIVE_INFINITY,
      capabilities: clonedCapabilities,
      selectedOptionsByDecision: baselineSelections,
    }
  );

  const simulatedFull = rankClarificationQuestions(
    simRequirements,
    finalActiveNodes,
    simulatedReplies,
    {
      conflicts: clonedConflicts,
      maxQuestions: Number.POSITIVE_INFINITY,
      capabilities: clonedCapabilities,
      selectedOptionsByDecision: workingConcrete,
    }
  );

  const actualQuestionIdSet = new Set(actualFull.questions.map((q) => q.id));
  const simQuestionIdSet = new Set(simulatedFull.questions.map((q) => q.id));

  const addedQuestions: ClarificationQuestion[] = simulatedFull.questions.filter(
    (q) => !actualQuestionIdSet.has(q.id)
  );

  const suppressedQuestionIds: string[] = actualFull.questions
    .filter((q) => !simQuestionIdSet.has(q.id))
    .map((q) => q.id);

  return {
    actualBaselineSelections,
    applicableDecisions,
    reconciledSelections,
    reconciledSelectionDetails,
    invalidatedSelections,
    diff: {
      isHypothetical: true,
      bannerText: SCOPELENS_BANNER,
      selections: clonedSelections,
      addedPotentialWork: Array.from(addedPotentialWorkSet),
      addedQuestions,
      suppressedQuestionIds,
      incompatibilityErrors: [],
      simulatedBlockers: simulatedFull.blockers,
      reconciledSelections,
      applicableDecisionIds: finalActiveNodes.map((d) => d.id),
      invalidatedSelections,
    },
  };
}

/**
 * Non-mutating ScopeLens what-if simulation engine (backward-compatible wrapper
 * delegating to `reconcileScopeLens`).
 */
export function simulateScopeLens(
  actualState: ProjectState,
  selections: ScopeLensSelection
): ScopeLensDiff {
  return reconcileScopeLens(actualState, selections).diff;
}

export {
  REGISTRY,
  CAPABILITY_IDS,
  isValidCapabilityId,
  getCapabilityModule,
  getDecisionNode,
  getDecisionDependencyImpact,
  validateRegistryIntegrity,
} from './registry';

export {
  cloneValue,
  getCapabilityApplicability,
  isActorCompatibleWithDecision,
  isCapabilityActorExcluded,
  hasNonMandatoryAuthPolicy,
  resolveActiveDecisionGraph,
  validateDecisionRegistrySyntax,
  validateDecisionSelection,
  type DecisionRegistrySyntaxResult,
  type DecisionValidationResult,
  type ValidateDecisionSelectionParams,
} from './decisionValidator';

export {
  findAllQuoteSpans,
  verifyQuoteSpan,
  verifyMappingCandidates,
  type TextRange,
  type VerifiedMappingResult,
} from './quoteVerifier';

export {
  deepClone,
  evaluateProjectState,
  reviewRequirementItem,
  reviewCapability,
  updateManualBriefEdits,
  recordClientReply,
  resolveConflict,
  createManualMapping,
  type EvaluateProjectStateParams,
} from './graphEngine';

export { reconcileScopeLens, simulateScopeLens } from './scopeLens';

export {
  isItemConfirmedInScope,
  rankClarificationQuestions,
} from './questionRanker';

export {
  TO_BE_CONFIRMED,
  getSeparatedBriefLists,
  buildVerifiedBaseBrief,
  buildDraftBrief,
  formatBriefForCopy,
  formatQuestionsForCopy,
} from './briefBuilder';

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
  verifyQuoteSpan,
  verifyMappingCandidates,
  type TextRange,
  type VerifiedMappingResult,
} from './quoteVerifier';

export {
  deepClone,
  getCapabilityApplicability,
  isCapabilityActorExcluded,
  resolveActiveDecisionGraph,
  evaluateProjectState,
  recordClientReply,
  resolveConflict,
  createManualMapping,
  type EvaluateProjectStateParams,
} from './graphEngine';

export { simulateScopeLens } from './scopeLens';

export { rankClarificationQuestions } from './questionRanker';

export {
  TO_BE_CONFIRMED,
  getSeparatedBriefLists,
  buildDraftBrief,
  formatBriefForCopy,
  formatQuestionsForCopy,
} from './briefBuilder';

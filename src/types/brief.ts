/**
 * BriefReady Frozen Shared Contracts
 *
 * Shared across:
 * - Deterministic Reasoning Engine (`src/engine/`)
 * - React Frontend UI (owned by Sneha)
 * - Live LLM Mapping Serverless Proxy (`api/`, owned by Sushovan)
 */

/** Exact 8 MVP capability modules supported by the curated graph registry. */
export type CapabilityId =
  | 'display_catalog'
  | 'capture'
  | 'booking'
  | 'orders'
  | 'payments'
  | 'access'
  | 'admin'
  | 'content';

/** Actor scope for capabilities, constraints, and decision questions. */
export type ActorType =
  | 'customer'
  | 'staff'
  | 'admin'
  | 'client'
  | 'builder'
  | 'general';

/** Applicability state of a capability or requirement within the project scope. */
export type ApplicabilityState =
  | 'applicable'
  | 'conditional'
  | 'inactive'
  | 'excluded';

/** Epistemic status of a requirement or decision node. */
export type RequirementStatus = 'Confirmed' | 'Unclear' | 'Missing';

/** Distinguishes positive build/dependency statements from negative exclusions. */
export type Polarity = 'positive' | 'negative_constraint';

/** Clarifies who owns execution or delivery of an item. */
export type OwnerRole = 'builder' | 'client' | 'shared';

/** Provenance and human-review state for extracted or edited items. */
export type ReviewState =
  | 'ai_candidate'
  | 'human_verified'
  | 'rejected'
  | 'user_edited_unverified'
  | 'unverified_quote';

/** Categories of ambiguous phrasing detected in a client request. */
export type VagueTermCategory =
  | 'subjective'
  | 'temporal'
  | 'open_scope'
  | 'conditional'
  | 'dependency'
  | 'conflict';

/** Priority levels for clarification questions and blocker computation. */
export type QuestionPriority = 'Blocker' | 'Important' | 'Clarification';

/** Distinguishes verified verbatim source evidence from absent, invalid, or ambiguous spans. */
export type EvidenceStatus =
  | 'verified_source'
  | 'absent_evidence'
  | 'invalid_evidence'
  | 'ambiguous_evidence';

/** Actor-scoped authentication policy distinguishing prohibition from optional or non-mandatory auth. */
export type AccessPolicy =
  | 'prohibited'
  | 'non_mandatory'
  | 'optional'
  | 'required';

/**
 * Verbatim provenance span linking a requirement back to a source string.
 * Whenever `verified === true`, `sourceText.slice(start, end) === quote` holds.
 */
export interface EvidenceSpan {
  sourceId: 'original' | string;
  start: number;
  end: number;
  quote: string;
  verified: boolean;
}

/** Candidate capability activation or exclusion emitted by AI or Manual Mode. */
export interface CandidateCapability {
  id: CapabilityId;
  actor: ActorType;
  applicability: 'candidate_active' | 'excluded';
  accessPolicy?: AccessPolicy;
  constraint?: string;
  quote: string;
  confidence: 'high' | 'uncertain';
}

/** Candidate explicit requirement or constraint extracted from the initial request. */
export interface ExplicitItemCandidate {
  field: string;
  value: string;
  status: 'Confirmed' | 'Unclear';
  polarity: Polarity;
  owner: OwnerRole;
  actor: ActorType;
  quote: string;
  reason: string;
  capabilityId?: CapabilityId;
  decisionId?: string;
  selectedOptions?: string[];
}

/** Ambiguous term or phrase flagged in the initial request. */
export interface VagueTermCandidate {
  term: string;
  category: VagueTermCategory;
  quote: string;
  reason: string;
}

/**
 * Out-of-domain or unknown capability candidate.
 * Strictly review-only: never auto-added to confirmed brief or deliverables checklist.
 */
export interface UnmappedCandidate {
  label: string;
  quote: string;
  proposedDecisions: string[];
  rationale: string;
}

/**
 * Exact JSON payload produced by `/api/map-request` (Zod schema)
 * and constructed locally by Manual Mode.
 */
export interface SemanticMappingCandidate {
  goal: string;
  capabilities: CandidateCapability[];
  explicitItems: ExplicitItemCandidate[];
  vagueTerms: VagueTermCandidate[];
  unmappedCandidates: UnmappedCandidate[];
}

/** Verified or flagged requirement item evaluated by the deterministic engine. */
export interface RequirementItem {
  id: string;
  field: string;
  value: string;
  status: RequirementStatus;
  applicability: ApplicabilityState;
  polarity: Polarity;
  owner: OwnerRole;
  actor: ActorType;
  spans: EvidenceSpan[];
  candidateSpans?: EvidenceSpan[];
  hasAmbiguousEvidence?: boolean;
  selectedSpanIndex?: number;
  evidenceStatus?: EvidenceStatus;
  reason: string;
  reviewState: ReviewState;
  supersededBy?: string;
  capabilityId?: CapabilityId;
  decisionId?: string;
  selectedOptions?: string[];
  mergeGroup?: string;
  unverifiedQuote?: string;
}

/** Option inside a decision node in `registry.json`. */
export interface DecisionOption {
  id: string;
  label: string;
  description: string;
  activatesDecisions?: string[];
  activatesCapabilities?: CapabilityId[];
  suppressesDecisions?: string[];
  potentialDeliverables?: string[];
  potentialDependencies?: string[];
  isOpenEnded?: boolean;
}

/** Conditional parent dependency gating when a decision node activates. */
export interface DecisionDependency {
  decisionId: string;
  optionIds: string[];
}

/** Structured decision node inside `registry.json`. */
export interface DecisionNode {
  id: string;
  capabilityId?: CapabilityId;
  isBaseline?: boolean;
  actor: ActorType;
  owner: OwnerRole;
  priority: QuestionPriority;
  field: string;
  question: string;
  reason: string;
  allowMultiple?: boolean;
  options?: DecisionOption[];
  incompatiblePairs?: Array<[string, string]>;
  dependsOn?: DecisionDependency[];
  suppressedWhenActorExcluded?: boolean;
  mergeGroup?: string;
}

/** Curated reusable capability module inside `registry.json`. */
export interface CapabilityModule {
  id: CapabilityId;
  name: string;
  semanticDescription: string;
  defaultActor: ActorType;
  supportsActorExclusion: boolean;
  entryDecisionIds: string[];
  keywords: string[];
}

/** Root schema of `src/engine/registry.json`. */
export interface CapabilityRegistry {
  version: string;
  capabilities: CapabilityModule[];
  decisions: DecisionNode[];
}

/** Evaluated state of a capability module for a specific actor. */
export interface CapabilityState {
  id: CapabilityId;
  actor: ActorType;
  applicability: ApplicabilityState;
  proposedApplicability?: 'candidate_active' | 'excluded';
  accessPolicy?: AccessPolicy;
  constraint?: string;
  spans: EvidenceSpan[];
  candidateSpans?: EvidenceSpan[];
  hasAmbiguousEvidence?: boolean;
  selectedSpanIndex?: number;
  evidenceStatus?: EvidenceStatus;
  confidence: 'high' | 'uncertain';
  reviewState: ReviewState;
  unverifiedQuote?: string;
}

/** Verified review-only record for unmapped or unknown-capability items. */
export interface UnmappedCandidateRecord extends UnmappedCandidate {
  spans: EvidenceSpan[];
  quoteVerified: boolean;
}

/** Client clarification reply recorded separately from `originalRequest`. */
export interface RecordedReply {
  id: string;
  decisionId?: string;
  selectedOptions?: string[];
  text: string;
  timestamp: string;
  sourceNote: string;
  acceptedAsSufficient?: boolean;
}

/** Explicit contradiction raised when a reply conflicts with confirmed scope or constraints. */
export interface ConflictFlag {
  id: string;
  existingItemId: string;
  replyId: string;
  description: string;
  resolved: boolean;
  resolution?: 'keep_original' | 'supersede_with_reply';
}

/** Ranked clarification question surfaced to resolve gaps or ambiguities. */
export interface ClarificationQuestion {
  id: string;
  decisionId?: string;
  capabilityId?: CapabilityId;
  priority: QuestionPriority;
  dependencyImpact: number;
  text: string;
  reason: string;
  resolvesItemIds: string[];
}

/** Honest blocker summary — never reports a percentage or "100% ready" score. */
export interface KnownBlockerSummary {
  blockerCount: number;
  statusLabel:
    | 'Known blockers remain'
    | 'No known critical blockers (human review still required)';
  blockers: string[];
}

/** Single confirmed builder deliverable checklist entry. */
export interface ChecklistItem {
  id: string;
  label: string;
  capabilityId?: CapabilityId;
  actor: ActorType;
  sourceItemId: string;
  verified: boolean;
}

/** Editable brief field names (excluding the structured checklist). */
export type EditableBriefField =
  | 'projectGoal'
  | 'deliverablesScope'
  | 'confirmedFeatures'
  | 'timelineAndDeadline'
  | 'contentAndAssets'
  | 'constraintsAndExclusions'
  | 'clientDependencies'
  | 'definitionOfDone';

/** Generated draft brief where any unconfirmed field defaults literally to `"To be confirmed"`. */
export interface DraftBrief {
  projectGoal: string;
  deliverablesScope: string;
  confirmedFeatures: string;
  timelineAndDeadline: string;
  contentAndAssets: string;
  constraintsAndExclusions: string;
  clientDependencies: string;
  definitionOfDone: string;
  deliverablesChecklist: ChecklistItem[];
}

/** ScopeLens hypothetical option selections keyed by `decisionId`. */
export type ScopeLensSelection = Record<string, string[]>;

/** Provenance of an active selection inside a ScopeLens simulation. */
export type ScopeLensSelectionSource =
  | 'actual_baseline'
  | 'hypothetical_override';

/** Annotated selection entry distinguishing verified baseline facts from hypothetical overrides. */
export interface ReconciledScopeLensSelection {
  decisionId: string;
  selectedOptions: string[];
  source: ScopeLensSelectionSource;
  isOpenEnded: boolean;
}

/** Describes a baseline or requested ScopeLens selection that became invalid or inactive. */
export interface InvalidatedScopeLensSelection {
  decisionId: string;
  attemptedOptions: string[];
  source: ScopeLensSelectionSource;
  reason: string;
}

/** Authoritative ScopeLens decision node entry combining node metadata with active selection state. */
export interface ScopeLensDecisionEntry {
  decision: DecisionNode;
  selectedOptions: string[];
  source?: ScopeLensSelectionSource;
  isAlreadySelected: boolean;
}

/** Non-mutating ScopeLens simulation output. */
export interface ScopeLensDiff {
  isHypothetical: true;
  bannerText: string;
  selections: ScopeLensSelection;
  addedPotentialWork: string[];
  addedQuestions: ClarificationQuestion[];
  suppressedQuestionIds: string[];
  incompatibilityErrors: string[];
  simulatedBlockers: KnownBlockerSummary;
  reconciledSelections?: ScopeLensSelection;
  applicableDecisionIds?: string[];
  invalidatedSelections?: InvalidatedScopeLensSelection[];
}

/** Authoritative engine-owned ScopeLens reconciliation and simulation result. */
export interface ScopeLensReconciliation {
  actualBaselineSelections: ScopeLensSelection;
  applicableDecisions: ScopeLensDecisionEntry[];
  reconciledSelections: ScopeLensSelection;
  reconciledSelectionDetails: Record<string, ReconciledScopeLensSelection>;
  invalidatedSelections: InvalidatedScopeLensSelection[];
  diff: ScopeLensDiff;
}

/** Human review action overriding an AI or Manual candidate requirement item. */
export interface UserItemOverride {
  itemId: string;
  reviewState: 'human_verified' | 'rejected';
  status?: RequirementStatus;
  selectedSpanIndex?: number;
}

/** Shared human review action overriding a capability candidate (`id` + `actor`). */
export interface CapabilityReviewOverride {
  capabilityId: CapabilityId;
  actor: ActorType;
  reviewState: 'human_verified' | 'rejected';
  selectedSpanIndex?: number;
}

/** Structured Manual Mode item authored by the user alongside capability chips. */
export interface ManualExplicitItemInput {
  field: string;
  value: string;
  polarity: Polarity;
  owner: OwnerRole;
  actor: ActorType;
  capabilityId?: CapabilityId;
  quote?: string;
  reason?: string;
  decisionId?: string;
  selectedOptions?: string[];
}

/** Provenance record distinguishing inline wording edits from unsupported factual edits. */
export interface ManualEditRecord {
  field: EditableBriefField;
  value: string;
  editKind: 'wording_edit' | 'unverified_fact';
  baseVerifiedValue?: string;
  reviewState: 'user_edited_unverified';
}

/** Full session-local BriefReady project state. */
export interface ProjectState {
  originalRequest: string;
  mappingMode: 'ai' | 'manual';
  capabilities: CapabilityState[];
  requirements: RequirementItem[];
  unmappedCandidates: UnmappedCandidateRecord[];
  recordedReplies: RecordedReply[];
  conflicts: ConflictFlag[];
  manualBriefEdits: Partial<DraftBrief>;
  manualEditRecords?: Partial<Record<EditableBriefField, ManualEditRecord>>;
  questions: ClarificationQuestion[];
  blockers: KnownBlockerSummary;
  draftBrief: DraftBrief;
}

/** Preset fixture metadata for quick frontend demos and testing. */
export interface SampleRequestPreset {
  id: 'baseline_vague' | 'salon_scopelens' | 'constraints_dependencies';
  title: string;
  summary: string;
  requestText: string;
}

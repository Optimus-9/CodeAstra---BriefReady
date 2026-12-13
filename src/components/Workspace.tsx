import { useState, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import {
  REGISTRY,
  TO_BE_CONFIRMED,
  buildVerifiedBaseBrief,
  getDecisionNode,
  formatBriefForCopy,
  formatQuestionsForCopy,
  getSeparatedBriefLists,
} from '../engine';
import type {
  AccessPolicy,
  ActorType,
  CapabilityId,
  DecisionNode,
  EvidenceSpan,
  EditableBriefField,
  InvalidatedScopeLensSelection,
  ManualExplicitItemInput,
  OwnerRole,
  Polarity,
  ProjectState,
  RequirementItem,
  RequirementStatus,
  ScopeLensSelection,
  RecordedReply,
} from '../types/brief';
import { getProviderDisclosureConfig } from '../utils/privacy';
import { getMapRequestBodyBytes, MAX_REQUEST_BODY_BYTES, MAX_REQUEST_CODE_UNITS } from '../utils/mapRequest';
import {
  applyScopeLensChange,
  buildScopeLensPresentation,
  resolveCanonicalDecisionLabels,
  resolveScopeLensView,
  type ScopeLensLastAction,
} from '../utils/scopeLensState';
import {
  ANSWERED_DECISION_TARGET_PREFIX,
  answeredDecisionTargetValue,
  findNextPendingReviewTarget,
  getAnsweredApplicableDecisions,
  getWorkflowReadinessSummary,
  groupReviewItems,
  isActionableReviewRequirement,
  reviewCapabilityDomId,
  reviewRequirementDomId,
  type ClientReplyDiffSummary,
} from '../utils/guidedWorkflow';

export type WorkspaceView = 'intake' | 'review' | 'scope' | 'questions' | 'brief' | 'manual';

// Integration gates: change only after the engine/API owners confirm fixes and acceptance tests pass.
// These are not runtime switches: a demo must not misrepresent old engine output as final scope.
export const ENGINE_RELEASE_VERIFIED = true;
export const PROVIDER_DISCLOSURE = getProviderDisclosureConfig();
export const actors: ActorType[] = ['customer', 'staff', 'admin', 'client', 'builder', 'general'];
export const owners: OwnerRole[] = ['builder', 'client', 'shared'];
export const accessPolicies: AccessPolicy[] = ['prohibited', 'non_mandatory', 'optional', 'required'];

export type ManualSelection = {
  id: CapabilityId;
  actor: ActorType;
  excluded: boolean;
  quote: string;
  confidence: 'high' | 'uncertain';
  accessPolicy?: AccessPolicy;
};

export const pretty = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function Notice({ children, kind = 'info' }: { children: ReactNode; kind?: 'info' | 'warning' | 'error' }) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : undefined}>
      {children}
    </div>
  );
}

export function Panel({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function Heading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return (
    <header className="page-heading">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </header>
  );
}

export function List({ values, empty = 'None identified.' }: { values: string[]; empty?: string }) {
  return values.length ? (
    <ul className="clean-list">
      {values.map((v, i) => (
        <li key={i}>{v}</li>
      ))}
    </ul>
  ) : (
    <p className="muted">{empty}</p>
  );
}

export function CopyBox({ label, text, disabled = false }: { label: string; text: string; disabled?: boolean }) {
  const [message, setMessage] = useState('');
  const [fallback, setFallback] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const copyVersion = useRef(0);

  useEffect(() => {
    copyVersion.current++;
    setMessage('');
    setFallback(false);
    return () => {
      copyVersion.current++;
    };
  }, [text, disabled]);

  useEffect(() => {
    if (fallback) {
      field.current?.focus();
      field.current?.select();
    }
  }, [fallback]);

  async function copy() {
    if (disabled || !text) return;
    const version = ++copyVersion.current;
    setMessage('');
    setFallback(false);
    try {
      if (!navigator.clipboard) throw new Error('Unavailable');
      await navigator.clipboard.writeText(text);
      if (copyVersion.current === version) setMessage('Copied to clipboard.');
    } catch {
      if (copyVersion.current === version) {
        setFallback(true);
        setMessage('Clipboard unavailable. Select and copy the text below.');
      }
    }
  }

  function selectFallbackText() {
    field.current?.focus();
    field.current?.select();
    setMessage('Text selected. Press Ctrl+C or Cmd+C to copy.');
  }

  return (
    <div className="copy-box">
      <button type="button" className="button" disabled={disabled || !text} onClick={() => void copy()}>
        {label}
      </button>
      <span role="status" aria-live="polite" className="small">
        {message}
      </span>
      {fallback && !disabled && (
        <div className="stack">
          <div className="toolbar">
            <button type="button" className="button" onClick={selectFallbackText}>
              Select fallback text
            </button>
            <span className="small muted">Press Ctrl+C (Windows) or Cmd+C (Mac) to copy.</span>
          </div>
          <textarea ref={field} aria-label="Copyable text" readOnly value={text} rows={6} />
        </div>
      )}
    </div>
  );
}

function sourceFor(p: ProjectState, id: string) {
  return id === 'original' ? p.originalRequest : p.recordedReplies.find((r) => r.id === id)?.text;
}

function validSpan(p: ProjectState, s: EvidenceSpan) {
  const t = sourceFor(p, s.sourceId);
  return (
    s.verified &&
    t !== undefined &&
    Number.isInteger(s.start) &&
    Number.isInteger(s.end) &&
    s.start >= 0 &&
    s.end > s.start &&
    s.end <= t.length &&
    t.slice(s.start, s.end) === s.quote
  );
}

function spanContext(source: string, span: EvidenceSpan): string {
  const before = source.slice(Math.max(0, span.start - 18), span.start).replace(/\s+/g, ' ');
  const after = source.slice(span.end, Math.min(source.length, span.end + 18)).replace(/\s+/g, ' ');
  return `${span.start > 0 ? '…' : ''}${before}[${span.quote}]${after}${span.end < source.length ? '…' : ''}`;
}

function Evidence({
  p,
  spans,
  evidenceStatus,
  unverifiedQuote,
  onPick,
}: {
  p: ProjectState;
  spans: EvidenceSpan[];
  evidenceStatus?: string;
  unverifiedQuote?: string;
  onPick: (span: EvidenceSpan) => void;
}) {
  if (evidenceStatus === 'invalid_evidence' || (unverifiedQuote && !spans.length)) {
    return (
      <div className="evidence">
        <p className="warning-text">
          Invalid evidence (not found verbatim in source): &ldquo;{unverifiedQuote ?? 'Unknown quote'}&rdquo;
        </p>
      </div>
    );
  }
  if (evidenceStatus === 'absent_evidence' && !spans.length) {
    return (
      <div className="evidence">
        <span className="small muted">Absent evidence: no source quotation supplied.</span>
      </div>
    );
  }
  return (
    <div className="evidence">
      {spans.length ? (
        spans.map((s, i) =>
          validSpan(p, s) ? (
            <button key={i} type="button" className="quote" onClick={() => onPick(s)}>
              “{s.quote}” <span aria-hidden="true">↗</span>
              <small className="muted"> · chars {s.start}–{s.end}</small>
            </button>
          ) : (
            <p key={i} className="warning-text">
              Unverified source: {s.quote}
            </p>
          )
        )
      ) : (
        <span className="small muted">No verified source quote.</span>
      )}
    </div>
  );
}

function RepeatedSpanPicker({
  idPrefix,
  p,
  spans,
  selectedIndex,
  onSelect,
}: {
  idPrefix: string;
  p: ProjectState;
  spans: EvidenceSpan[];
  selectedIndex: number | undefined;
  onSelect: (idx: number, span: EvidenceSpan) => void;
}) {
  return (
    <fieldset className="options">
      <legend>Disambiguate repeated quote occurrence (required before verification)</legend>
      {spans.map((span, idx) => {
        const src = sourceFor(p, span.sourceId) ?? '';
        return (
          <label className={`option ${selectedIndex === idx ? 'chosen' : ''}`} key={`${span.start}-${span.end}`}>
            <input
              type="radio"
              name={`span-${idPrefix}`}
              checked={selectedIndex === idx}
              onChange={() => onSelect(idx, span)}
            />
            <span>
              <strong>
                Occurrence {idx + 1} (chars {span.start}–{span.end})
              </strong>
              <small className="preserve">{spanContext(src, span)}</small>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function statusClass(r: RequirementItem) {
  if (r.supersededBy || r.reviewState === 'rejected') return 'neutral';
  if (
    r.reviewState === 'ai_candidate' ||
    r.reviewState === 'unverified_quote' ||
    r.reviewState === 'user_edited_unverified' ||
    r.hasAmbiguousEvidence
  ) {
    return 'pending';
  }
  return r.status.toLowerCase();
}

function statusFor(r: RequirementItem) {
  if (r.supersededBy) return 'Superseded';
  if (r.reviewState === 'rejected') return 'Rejected';
  if (r.reviewState === 'unverified_quote') {
    return r.evidenceStatus === 'absent_evidence' ? 'Absent evidence' : 'Invalid evidence';
  }
  if (r.reviewState === 'user_edited_unverified') return 'Unverified manual entry';
  if (r.hasAmbiguousEvidence) return `Ambiguous span · pending review`;
  if (r.reviewState === 'ai_candidate') return `Pending review · proposed ${r.status}`;
  if (r.id.startsWith('req_missing_') || r.status === 'Missing') return 'Missing · open decision';
  return r.status;
}

function evidenceInterpretationLabel(p: ProjectState, r: RequirementItem): string {
  const hasValidQuote = r.spans.length > 0 && r.spans.every((s) => validSpan(p, s));
  if (r.reviewState === 'rejected') return 'Rejected by human reviewer';
  if (r.evidenceStatus === 'invalid_evidence') return 'Invalid evidence · cannot be promoted to confirmed scope';
  if (r.evidenceStatus === 'absent_evidence' || r.reviewState === 'user_edited_unverified') {
    return 'Absent client evidence · unverified manual addition';
  }
  if (r.hasAmbiguousEvidence || r.evidenceStatus === 'ambiguous_evidence') {
    return 'Repeated quote · select intended occurrence before approving';
  }
  if (r.reviewState === 'ai_candidate') {
    return hasValidQuote
      ? 'Quote verified in source · semantic interpretation pending human approval'
      : 'No verified quote · interpretation pending human review';
  }
  return hasValidQuote ? 'Quote verified · human-verified interpretation' : 'Engine / decision record';
}

export function Review({
  p,
  onReviewRequirement,
  onReviewCapability,
  onNext,
  onNavigate,
}: {
  p: ProjectState;
  onReviewRequirement: (
    itemId: string,
    decision: 'human_verified' | 'rejected',
    options?: { status?: RequirementStatus; selectedSpanIndex?: number }
  ) => void;
  onReviewCapability: (
    capabilityId: CapabilityId,
    actor: ActorType,
    decision: 'human_verified' | 'rejected',
    options?: { selectedSpanIndex?: number }
  ) => void;
  onNext: () => void;
  onNavigate?: (view: WorkspaceView) => void;
}) {
  const [pick, setPick] = useState<EvidenceSpan | null>(null);
  const [sourceId, setSourceId] = useState('original');
  const [filter, setFilter] = useState<'All' | 'Pending' | 'Confirmed' | 'Unclear' | 'Missing'>('All');
  const [capSpanChoices, setCapSpanChoices] = useState<Record<string, number>>({});
  const [reqSpanChoices, setReqSpanChoices] = useState<Record<string, number>>({});
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const sourceRef = useRef<HTMLDivElement>(null);

  const source = sourceFor(p, sourceId) ?? '';
  const current = pick && pick.sourceId === sourceId && validSpan(p, pick) ? pick : null;
  const readiness = getWorkflowReadinessSummary(p);
  const nextPending = findNextPendingReviewTarget(p);
  const groups = groupReviewItems(p, filter);

  useEffect(() => {
    if (!pendingFocusId) return;
    const targetId = pendingFocusId;
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(targetId);
      if (el) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        setHighlightedId(targetId);
      }
      setPendingFocusId(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingFocusId, filter]);

  function select(s: EvidenceSpan) {
    setSourceId(s.sourceId);
    setPick(s);
    requestAnimationFrame(() => {
      sourceRef.current?.focus({ preventScroll: true });
      (sourceRef.current?.querySelector('mark') ?? sourceRef.current)?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      });
    });
  }

  function jumpToNextPending() {
    if (!nextPending) return;
    if (filter !== 'All' && filter !== 'Pending') {
      setFilter('Pending');
    }
    setPendingFocusId(nextPending.elementId);
  }

  const filterCounts: Record<'All' | 'Pending' | 'Confirmed' | 'Unclear' | 'Missing', number> = {
    All: p.capabilities.length + p.requirements.length,
    Pending: readiness.totalPendingReviews,
    Confirmed: p.requirements.filter((r) => r.status === 'Confirmed').length,
    Unclear: p.requirements.filter((r) => r.status === 'Unclear').length,
    Missing: p.requirements.filter((r) => r.status === 'Missing').length,
  };

  return (
    <>
      <Heading
        eyebrow="02 / EVIDENCE REVIEW"
        title="AI proposes. You verify."
        subtitle="Inspect capabilities and requirements grouped by module alongside the exact client source. Matching quotes still require human verification."
      />
      {!ENGINE_RELEASE_VERIFIED && (
        <Notice kind="warning">
          <strong>Release verification pending.</strong> Native capability and requirement review is active. Final export remains gated until integrated browser/live QA and coordinated team acceptance complete.
        </Notice>
      )}
      <div className="split review-grid">
        <Panel title="Original sources" className="source-panel">
          <label htmlFor="source-select">Source</label>
          <select
            id="source-select"
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value);
              setPick(null);
            }}
          >
            <option value="original">Original client request (read only)</option>
            {p.recordedReplies.map((r, i) => (
              <option key={r.id} value={r.id}>
                Recorded reply {i + 1}
              </option>
            ))}
          </select>
          <div ref={sourceRef} tabIndex={-1} className="source-text" aria-label="Read-only source">
            {current ? (
              <>
                {source.slice(0, current.start)}
                <mark>{source.slice(current.start, current.end)}</mark>
                {source.slice(current.end)}
              </>
            ) : (
              source
            )}
          </div>
          <p className="small muted">
            Click any quoted span on the right to highlight its exact position here. Original client wording is read-only.
          </p>

          <div className="review-side-summary">
            <h3>Review status</h3>
            <p className="small">
              Pending capabilities: <strong>{readiness.pendingCapabilities}</strong> · Pending requirements:{' '}
              <strong>{readiness.pendingReviewableRequirements}</strong>
            </p>
            <p className="small muted">
              Open Missing decisions ({readiness.openMissingDecisionsCount}) do not need approval here—answer them in Questions &amp; Replies.
            </p>
            {nextPending ? (
              <button type="button" className="button selected" onClick={jumpToNextPending}>
                Next pending review →
              </button>
            ) : (
              <p className="small">
                All capability and requirement candidates have been reviewed.
              </p>
            )}
          </div>
        </Panel>

        <div className="stack">
          <Panel title="Grouped audit">
            <div className="toolbar item-heading">
              <div className="toolbar filter-bar" role="group" aria-label="Filter grouped review items">
                {(['All', 'Pending', 'Confirmed', 'Unclear', 'Missing'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`button ${filter === s ? 'selected' : ''}`}
                    aria-pressed={filter === s}
                    onClick={() => setFilter(s)}
                  >
                    {s} ({filterCounts[s]})
                  </button>
                ))}
              </div>
              {nextPending && (
                <button type="button" className="button" onClick={jumpToNextPending}>
                  Next pending ({readiness.totalPendingReviews}) ↓
                </button>
              )}
            </div>
            <p className="small muted" role="status" aria-live="polite">
              Pending human verification: {readiness.totalPendingReviews} ({readiness.pendingCapabilities} capability,{' '}
              {readiness.pendingReviewableRequirements} requirement). Open decisions awaiting client answers:{' '}
              {readiness.openMissingDecisionsCount}.
            </p>

            {groups.map((group) => {
              const groupPending = group.pendingCapabilityCount + group.pendingRequirementCount;
              return (
                <section
                  className="group-card"
                  key={group.id}
                  aria-labelledby={`review-group-${group.id}`}
                >
                  <header className="group-header">
                    <div>
                      <h3 id={`review-group-${group.id}`}>{group.title}</h3>
                      <p className="small muted">{group.description}</p>
                    </div>
                    <div className="toolbar">
                      {groupPending > 0 && (
                        <span className="tag pending">{groupPending} pending review</span>
                      )}
                      {groupPending === 0 && (group.capabilities.length > 0 || group.requirements.length > 0) && (
                        <span className="tag confirmed">Candidates reviewed</span>
                      )}
                      {group.openDecisionCount > 0 && (
                        <span className="tag missing">{group.openDecisionCount} open decision</span>
                      )}
                    </div>
                  </header>

                  {group.capabilities.map((c, i) => {
                    const capKey = `${c.id}:${c.actor}`;
                    const capDomId = reviewCapabilityDomId(c.id, c.actor);
                    const capName = REGISTRY.capabilities.find((x) => x.id === c.id)?.name ?? c.id;
                    const chosenIdx = capSpanChoices[capKey] ?? c.selectedSpanIndex;
                    const blockedByEvidence =
                      c.evidenceStatus === 'invalid_evidence' ||
                      c.evidenceStatus === 'absent_evidence' ||
                      c.reviewState === 'unverified_quote';
                    const needsDisambiguation = Boolean(c.hasAmbiguousEvidence && c.candidateSpans?.length);
                    const canApproveCap = !blockedByEvidence && (!needsDisambiguation || chosenIdx !== undefined);

                    return (
                      <div
                        id={capDomId}
                        tabIndex={-1}
                        className={`mini-card capability-card ${highlightedId === capDomId ? 'guided-focus' : ''}`}
                        key={`${capKey}-${i}`}
                      >
                        <div className="item-heading">
                          <strong>Capability: {capName}</strong>
                          <span
                            className={`tag ${
                              c.reviewState === 'ai_candidate' || c.confidence === 'uncertain' || c.hasAmbiguousEvidence
                                ? 'pending'
                                : c.reviewState === 'rejected' || c.reviewState === 'unverified_quote'
                                  ? 'neutral'
                                  : 'confirmed'
                            }`}
                          >
                            {c.reviewState === 'ai_candidate' ? 'Pending review' : pretty(c.reviewState)}
                          </span>
                        </div>
                        <p className="small">
                          Actor: {pretty(c.actor)} · State: {pretty(c.applicability)}
                          {c.proposedApplicability ? ` (proposed ${pretty(c.proposedApplicability)})` : ''}
                          {c.accessPolicy ? ` · Access policy: ${pretty(c.accessPolicy)}` : ''}
                          {c.confidence === 'uncertain' ? ' · Uncertain confidence' : ''}
                        </p>
                        {c.confidence === 'uncertain' && (
                          <p className="warning-text">
                            Uncertain capability candidate — stays conditional until human-approved.
                          </p>
                        )}
                        {c.constraint && <p>{c.constraint}</p>}
                        <Evidence
                          p={p}
                          spans={c.spans}
                          evidenceStatus={c.evidenceStatus}
                          unverifiedQuote={c.unverifiedQuote}
                          onPick={select}
                        />
                        {needsDisambiguation && c.candidateSpans && (
                          <RepeatedSpanPicker
                            idPrefix={`cap-${capKey}`}
                            p={p}
                            spans={c.candidateSpans}
                            selectedIndex={chosenIdx}
                            onSelect={(idx, span) => {
                              setCapSpanChoices((old) => ({ ...old, [capKey]: idx }));
                              select(span);
                            }}
                          />
                        )}
                        <div className="toolbar">
                          <button
                            type="button"
                            className={`button ${c.reviewState === 'human_verified' ? 'selected' : ''}`}
                            aria-pressed={c.reviewState === 'human_verified'}
                            aria-label={`Approve capability ${capName} (${pretty(c.actor)})`}
                            disabled={!canApproveCap}
                            onClick={() =>
                              onReviewCapability(
                                c.id,
                                c.actor,
                                'human_verified',
                                chosenIdx !== undefined ? { selectedSpanIndex: chosenIdx } : undefined
                              )
                            }
                          >
                            Approve capability
                          </button>
                          <button
                            type="button"
                            className={`button ${c.reviewState === 'rejected' ? 'selected' : ''}`}
                            aria-pressed={c.reviewState === 'rejected'}
                            aria-label={`Reject capability ${capName} (${pretty(c.actor)})`}
                            onClick={() => onReviewCapability(c.id, c.actor, 'rejected')}
                          >
                            Reject capability
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {group.requirements.map((r) => {
                    const reqDomId = reviewRequirementDomId(r.id);
                    const reqLabel = pretty(r.field);
                    const hasValidEvidence = r.spans.length > 0 && r.spans.every((s) => validSpan(p, s));
                    const needsDisambiguation = Boolean(r.hasAmbiguousEvidence && r.candidateSpans?.length);
                    const chosenIdx = reqSpanChoices[r.id] ?? r.selectedSpanIndex;
                    const linkedCapRejected =
                      Boolean(r.capabilityId && r.polarity === 'positive') &&
                      p.capabilities.some(
                        (c) =>
                          c.id === r.capabilityId &&
                          (c.actor === r.actor || c.actor === 'general' || r.owner === 'shared') &&
                          c.reviewState === 'rejected'
                      );

                    const canVerify =
                      hasValidEvidence &&
                      r.reviewState !== 'unverified_quote' &&
                      r.evidenceStatus !== 'invalid_evidence' &&
                      r.evidenceStatus !== 'absent_evidence' &&
                      !linkedCapRejected &&
                      (!needsDisambiguation || chosenIdx !== undefined);

                    const reviewable = isActionableReviewRequirement(r);

                    return (
                      <article
                        id={reqDomId}
                        tabIndex={-1}
                        className={`requirement ${highlightedId === reqDomId ? 'guided-focus' : ''}`}
                        key={r.id}
                      >
                        <div className="item-heading">
                          <h4>{reqLabel}</h4>
                          <span className={`tag ${statusClass(r)}`}>{statusFor(r)}</span>
                        </div>
                        <p className="value">{r.value}</p>
                        <p className="small">
                          {pretty(r.owner)} owner · {pretty(r.actor)} actor ·{' '}
                          {r.polarity === 'negative_constraint' ? 'Exclusion / constraint' : 'Positive item'} ·{' '}
                          {pretty(r.applicability)}
                        </p>
                        {r.decisionId && (
                          <p className="small">
                            Decision binding: <code>{r.decisionId}</code>
                            {r.selectedOptions?.length ? ` → ${r.selectedOptions.join(', ')}` : ''}
                          </p>
                        )}
                        <p className="small muted">{evidenceInterpretationLabel(p, r)}</p>
                        <p className="muted">{r.reason}</p>
                        <Evidence
                          p={p}
                          spans={r.spans}
                          evidenceStatus={r.evidenceStatus}
                          unverifiedQuote={r.unverifiedQuote}
                          onPick={select}
                        />
                        {needsDisambiguation && r.candidateSpans && reviewable && (
                          <RepeatedSpanPicker
                            idPrefix={`req-${r.id}`}
                            p={p}
                            spans={r.candidateSpans}
                            selectedIndex={chosenIdx}
                            onSelect={(idx, span) => {
                              setReqSpanChoices((old) => ({ ...old, [r.id]: idx }));
                              select(span);
                            }}
                          />
                        )}
                        {linkedCapRejected && reviewable && (
                          <p className="warning-text">
                            Linked capability is rejected; approve the capability first to verify this requirement.
                          </p>
                        )}
                        {r.id.startsWith('req_confirm_cap_') && (
                          <p className="small muted">
                            Approve or reject the matching capability candidate above.
                          </p>
                        )}
                        {r.id.startsWith('req_missing_') && onNavigate && (
                          <p className="small">
                            Unanswered project decision.{' '}
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => onNavigate('questions')}
                            >
                              Answer in Questions &amp; Replies
                            </button>
                          </p>
                        )}
                        {r.id.startsWith('req_excl_') && (
                          <p className="small muted">
                            Derived from the verified actor exclusion; reject the capability candidate to restore clarification.
                          </p>
                        )}
                        {reviewable && (
                          <div className="toolbar">
                            <button
                              type="button"
                              className={`button ${
                                r.reviewState === 'human_verified' && r.status === 'Confirmed' ? 'selected' : ''
                              }`}
                              aria-pressed={r.reviewState === 'human_verified' && r.status === 'Confirmed'}
                              aria-label={`Verify meaning for ${reqLabel}`}
                              disabled={!canVerify}
                              onClick={() =>
                                onReviewRequirement(r.id, 'human_verified', {
                                  status: 'Confirmed',
                                  ...(chosenIdx !== undefined ? { selectedSpanIndex: chosenIdx } : {}),
                                })
                              }
                            >
                              Verify meaning
                            </button>
                            <button
                              type="button"
                              className={`button ${
                                r.reviewState === 'human_verified' && r.status === 'Unclear' ? 'selected' : ''
                              }`}
                              aria-pressed={r.reviewState === 'human_verified' && r.status === 'Unclear'}
                              aria-label={`Mark unclear for ${reqLabel}`}
                              disabled={!canVerify}
                              onClick={() =>
                                onReviewRequirement(r.id, 'human_verified', {
                                  status: 'Unclear',
                                  ...(chosenIdx !== undefined ? { selectedSpanIndex: chosenIdx } : {}),
                                })
                              }
                            >
                              Mark unclear
                            </button>
                            <button
                              type="button"
                              className={`button ${r.reviewState === 'rejected' ? 'selected' : ''}`}
                              aria-pressed={r.reviewState === 'rejected'}
                              aria-label={`Reject ${reqLabel}`}
                              onClick={() => onReviewRequirement(r.id, 'rejected')}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </section>
              );
            })}
            {!groups.length && (
              <p className="muted">
                {filter === 'Pending'
                  ? 'No items remain pending human review.'
                  : 'No items in this category.'}
              </p>
            )}
          </Panel>

          <Panel title="Unmapped · review only">
            {p.unmappedCandidates.map((u, i) => (
              <article className="mini-card" key={i}>
                <strong>{u.label}</strong>
                <p>{u.rationale}</p>
                <Evidence p={p} spans={u.spans} onPick={select} />
                <List values={u.proposedDecisions} empty="No proposed decisions." />
              </article>
            ))}
            {!p.unmappedCandidates.length && <p className="muted">No unmapped candidates.</p>}
          </Panel>

          <div className="stack actions">
            {onNavigate ? (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  onNavigate(
                    readiness.openQuestionsCount > 0 || readiness.unresolvedConflicts > 0
                      ? 'questions'
                      : 'brief'
                  )
                }
              >
                {readiness.openQuestionsCount > 0 || readiness.unresolvedConflicts > 0
                  ? `Continue to prioritized questions (${readiness.openQuestionsCount}) →`
                  : 'Continue to Brief & Checklist →'}
              </button>
            ) : null}
            <button
              type="button"
              className={onNavigate ? 'button' : 'primary'}
              onClick={onNext}
            >
              Explore ScopeLens →
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function Options({
  node,
  values,
  onChange,
  openEndedNotice,
  allowClear = true,
  clearLabel = 'Clear selection',
}: {
  node: DecisionNode;
  values: string[];
  onChange: (v: string[]) => void;
  openEndedNotice?: string;
  allowClear?: boolean;
  clearLabel?: string;
}) {
  const options = node.options ?? [];
  return (
    <fieldset className="options">
      <legend>{node.allowMultiple ? 'Select compatible options' : 'Choose one option'}</legend>
      {options.map((o) => (
        <label className={`option ${values.includes(o.id) ? 'chosen' : ''}`} key={o.id}>
          <input
            type={node.allowMultiple ? 'checkbox' : 'radio'}
            name={`option-${node.id}`}
            checked={values.includes(o.id)}
            onChange={() =>
              onChange(
                node.allowMultiple
                  ? values.includes(o.id)
                    ? values.filter((v) => v !== o.id)
                    : [...values, o.id]
                  : [o.id]
              )
            }
          />
          <span>
            <strong>{o.label}</strong>
            <small>{o.description}</small>
          </span>
        </label>
      ))}
      {!options.length && <p className="muted">No structured options; use a recorded text reply.</p>}
      {openEndedNotice && <p className="small warning-text">{openEndedNotice}</p>}
      {allowClear && values.length > 0 && (
        <button type="button" className="link-button" onClick={() => onChange([])}>
          {clearLabel}
        </button>
      )}
    </fieldset>
  );
}

export function ScopeLens({
  p,
  selections,
  setSelections,
  onNext,
}: {
  p: ProjectState;
  selections: ScopeLensSelection;
  setSelections: (s: ScopeLensSelection) => void;
  onNext: () => void;
}) {
  const [lastInvalidations, setLastInvalidations] = useState<InvalidatedScopeLensSelection[]>([]);
  const [lastAction, setLastAction] = useState<ScopeLensLastAction | null>(null);
  const impactRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLastInvalidations([]);
    setLastAction(null);
  }, [p]);

  let viewModel: ReturnType<typeof resolveScopeLensView>;
  try {
    viewModel = resolveScopeLensView(p, selections);
  } catch {
    return (
      <>
        <Heading
          eyebrow="03 / SCOPELENS"
          title="Explore before committing."
          subtitle="Hypothetical scenarios never record real client decisions."
        />
        <Notice kind="error">
          The local engine could not evaluate this scenario. No simulated result is available. Clear the scenario and retry; if this persists, report it to the engine owner.
        </Notice>
        <div className="toolbar">
          <button
            type="button"
            className="button"
            onClick={() => {
              setSelections({});
              setLastInvalidations([]);
              setLastAction({ kind: 'cleared_all' });
            }}
          >
            Clear all simulations
          </button>
          <button type="button" className="button" onClick={onNext}>
            Review questions
          </button>
        </div>
      </>
    );
  }

  const { reconciliation, reconciledHypotheticalSelections, invalidatedSelections } = viewModel;
  const { diff, applicableDecisions, reconciledSelectionDetails } = reconciliation;
  const activeHypotheticalCount = Object.values(reconciledSelectionDetails).filter(
    (d) => d.source === 'hypothetical_override' && d.selectedOptions.length > 0
  ).length;
  const unexpectedBaselineDiff =
    activeHypotheticalCount === 0 &&
    (diff.addedPotentialWork.length > 0 ||
      diff.addedQuestions.length > 0 ||
      diff.suppressedQuestionIds.length > 0);

  const displayedInvalidations =
    invalidatedSelections.length > 0 ? invalidatedSelections : lastInvalidations;

  const presentation = buildScopeLensPresentation(
    p,
    reconciliation,
    displayedInvalidations,
    lastAction
  );

  const optionEntries = applicableDecisions.filter((entry) => !!entry.decision.options?.length);

  function change(id: string, options: string[]) {
    const hadBefore = (reconciledHypotheticalSelections[id]?.length ?? 0) > 0;
    const result = applyScopeLensChange(p, reconciledHypotheticalSelections, id, options);
    setLastInvalidations(result.invalidatedSelections);
    setLastAction({
      kind:
        options.length === 0
          ? hadBefore
            ? 'cleared_one'
            : 'deselected'
          : hadBefore
            ? 'switched'
            : 'selected',
      decisionId: id,
    });
    setSelections(result.nextSelections);
  }

  function jumpToImpact() {
    const target = impactRef.current;
    if (!target) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  }

  return (
    <>
      <Heading
        eyebrow="03 / SCOPELENS"
        title="Explore before committing."
        subtitle="Test architectural branches in a safe sandbox. Hypothetical choices preview modeled work, questions, and blocker shifts without altering actual requirements or briefs."
      />
      <Notice kind="warning">{diff.bannerText}</Notice>
      {presentation.invalidationsDisplay.length > 0 && (
        <Notice>
          <strong>Invalidated or incompatible selections cleared:</strong>
          <ul className="clean-list">
            {presentation.invalidationsDisplay.map((inv, idx) => (
              <li key={`${inv.decisionId}-${idx}`}>
                <strong>{inv.decisionTitle}</strong> (<code>{inv.decisionId}</code>) —{' '}
                {inv.attemptedOptionLabels.join(', ')}: {inv.reason}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {unexpectedBaselineDiff && (
        <Notice kind="warning">
          The engine reports changes with no hypothetical choices selected. These diagnostic results require engine-owner verification; do not interpret them as a scenario outcome.
        </Notice>
      )}

      <section className="scopelens-summary-strip" aria-label="ScopeLens live simulation status">
        <div className="scopelens-summary-copy">
          <span className="small">
            <strong>
              {activeHypotheticalCount} hypothetical override
              {activeHypotheticalCount === 1 ? '' : 's'} active
            </strong>
          </span>
          <p role="status" aria-live="polite" className="small muted">
            {presentation.liveAnnouncement}
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="button impact-jump"
            onClick={jumpToImpact}
          >
            Jump to full impact ↓
          </button>
        </div>
      </section>

      <div className="split">
        <Panel title="Hypothetical choices">
          <div className="toolbar">
            <button
              type="button"
              className="button"
              disabled={activeHypotheticalCount === 0 && displayedInvalidations.length === 0}
              onClick={() => {
                setSelections({});
                setLastInvalidations([]);
                setLastAction({ kind: 'cleared_all' });
              }}
            >
              Clear all simulations
            </button>
            <span className="small muted">
              {presentation.activeOverrides.length > 0
                ? `Active: ${presentation.activeOverrides
                    .map((o) => o.options.map((opt) => opt.label).join(', '))
                    .join(' · ')}`
                : 'No hypothetical overrides active.'}
            </span>
          </div>
          {optionEntries.map((entry) => {
            const n = entry.decision;
            const detail = reconciledSelectionDetails[n.id];
            const isHypothetical = detail?.source === 'hypothetical_override';
            const isBaseline = detail?.source === 'actual_baseline';
            const resolvedSummary = isHypothetical
              ? resolveCanonicalDecisionLabels(n.id, entry.selectedOptions)
              : null;
            const isLatestChangedCard = lastAction?.decisionId === n.id && isHypothetical;
            return (
              <article className="requirement" key={n.id}>
                <div className="item-heading">
                  <h3>{n.question}</h3>
                  {isHypothetical && <span className="tag pending">Simulated override</span>}
                  {isBaseline && <span className="tag confirmed">Actual baseline</span>}
                </div>
                <p className="muted">{n.reason}</p>
                {isBaseline && (
                  <p className="small muted">
                    Currently confirmed in actual scope; select another option to preview a hypothetical alternative.
                  </p>
                )}
                {resolvedSummary && (
                  <p className="small">
                    Simulated choice:{' '}
                    <strong>{resolvedSummary.options.map((opt) => opt.label).join(', ')}</strong>
                    {resolvedSummary.options.some((opt) => opt.isOpenEnded)
                      ? ' (unresolved open choice)'
                      : ''}
                  </p>
                )}
                <Options
                  node={n}
                  values={entry.selectedOptions}
                  allowClear={isHypothetical}
                  clearLabel="Clear hypothetical override"
                  onChange={(v) => change(n.id, v)}
                />
                {isLatestChangedCard && (
                  <div className="scopelens-inline-impact">
                    <span className="small">
                      <strong>Latest selection effect:</strong>{' '}
                      {presentation.workState === 'modeled_work'
                        ? `${diff.addedPotentialWork.length} modeled additional item${
                            diff.addedPotentialWork.length === 1 ? '' : 's'
                          }`
                        : presentation.workEmptyMessage}{' '}
                      · {diff.addedQuestions.length} new question
                      {diff.addedQuestions.length === 1 ? '' : 's'} · Simulated blockers:{' '}
                      {presentation.blockerComparison.simulatedCount}
                    </span>{' '}
                    <button type="button" className="link-button" onClick={jumpToImpact}>
                      Inspect impact ↓
                    </button>
                  </div>
                )}
              </article>
            );
          })}
          {!optionEntries.length && (
            <p className="muted">No applicable structured decisions.</p>
          )}
        </Panel>

        <div
          id="scopelens-impact"
          ref={impactRef}
          tabIndex={-1}
          className="stack scopelens-impact"
          aria-label="ScopeLens simulated impact results"
        >
          <Panel title="Active simulation summary">
            {presentation.activeOverrides.length > 0 ? (
              <ul className="clean-list small">
                {presentation.activeOverrides.map((item) => (
                  <li key={item.decisionId}>
                    <strong>{item.decisionTitle}:</strong>{' '}
                    {item.options.map((opt) => opt.label).join(', ')}
                    {item.hasOpenEnded && !item.hasConcrete ? ' (unresolved choice)' : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                No active hypothetical selections. Select an option on the left to compare impact.
              </p>
            )}
            {presentation.selectionMix === 'mixed' && (
              <p className="small warning-text">
                Mixed concrete and unresolved selections active: concrete choices model dependencies above/below while unresolved choices keep those areas open.
              </p>
            )}
          </Panel>

          <Panel title="Potential additional work">
            {diff.incompatibilityErrors.length > 0 ? (
              <>
                <Notice kind="error">Choose compatible options to continue.</Notice>
                <List values={diff.incompatibilityErrors} empty="" />
              </>
            ) : presentation.workState === 'modeled_work' ? (
              <div className="stack">
                {presentation.deliverables.length > 0 && (
                  <div>
                    <strong>Modeled deliverables ({presentation.deliverables.length})</strong>
                    <List values={presentation.deliverables} empty="" />
                  </div>
                )}
                {presentation.dependencies.length > 0 && (
                  <div>
                    <strong>Modeled dependencies ({presentation.dependencies.length})</strong>
                    <List values={presentation.dependencies} empty="" />
                  </div>
                )}
                {presentation.otherModeledWork.length > 0 && (
                  <div>
                    <strong>Other modeled scope items ({presentation.otherModeledWork.length})</strong>
                    <List values={presentation.otherModeledWork} empty="" />
                  </div>
                )}
              </div>
            ) : (
              <p className={presentation.workState === 'no_selection' ? 'muted' : 'small'}>
                {presentation.workEmptyMessage}
              </p>
            )}
          </Panel>

          <Panel title="Additional questions">
            {diff.addedQuestions.length > 0 ? (
              <List values={diff.addedQuestions.map((q) => `[${q.priority}] ${q.text}`)} />
            ) : (
              <p className={presentation.questionState === 'no_selection' ? 'muted' : 'small'}>
                {presentation.questionsEmptyMessage}
              </p>
            )}

            <div className="readiness-mini">
              <p className="small">
                <strong>Total suppressed questions:</strong>{' '}
                {presentation.reportedSuppressedCount}
              </p>
              {presentation.identifiableSuppressedQuestions.length > 0 && (
                <>
                  {presentation.unavailableSuppressedCount > 0 && (
                    <p className="small muted">
                      Shown from visible active list ({presentation.identifiableSuppressedQuestions.length} of{' '}
                      {presentation.reportedSuppressedCount}):
                    </p>
                  )}
                  <List values={presentation.identifiableSuppressedQuestions} empty="" />
                </>
              )}
              {presentation.unavailableSuppressedCount > 0 && (
                <p className="small muted">
                  {presentation.unavailableSuppressedCount} additional suppressed question
                  {presentation.unavailableSuppressedCount === 1 ? '' : 's'} ranked outside the visible active top-8 list (canonical label not cached in active summary).
                </p>
              )}
            </div>

            <div className="readiness-mini">
              <div className="blocker-compare">
                <div className="mini-card">
                  <span className="small muted">Actual open blockers</span>
                  <div className="compare-count">{presentation.blockerComparison.actualCount}</div>
                  <p className="small">{presentation.blockerComparison.actualStatusLabel}</p>
                </div>
                <div className="mini-card">
                  <span className="small muted">Simulated scenario blockers</span>
                  <div className="compare-count">{presentation.blockerComparison.simulatedCount}</div>
                  <p className="small">{presentation.blockerComparison.simulatedStatusLabel}</p>
                </div>
              </div>
              <p className="small muted">{presentation.blockerComparison.semanticsNote}</p>
              {presentation.blockerComparison.simulatedItems.length > 0 && (
                <List values={presentation.blockerComparison.simulatedItems} empty="" />
              )}
            </div>
          </Panel>

          <Panel title="Actual scope · unchanged">
            <p>{p.blockers.statusLabel}</p>
            <p className="small muted">Real replies must be recorded in Questions &amp; Replies.</p>
            <button type="button" className="primary" onClick={onNext}>
              Review questions →
            </button>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function Questions({
  p,
  onReply,
  onResolve,
  onNext,
  onNavigate,
  lastReplyDiff,
  onDismissReplyDiff,
  scopeOverrideCount = 0,
}: {
  p: ProjectState;
  onReply: (r: RecordedReply) => boolean;
  onResolve: (id: string, action: 'keep_original' | 'supersede_with_reply') => void;
  onNext: () => void;
  onNavigate?: (view: WorkspaceView) => void;
  lastReplyDiff?: ClientReplyDiffSummary | null;
  onDismissReplyDiff?: () => void;
  scopeOverrideCount?: number;
}) {
  const [text, setText] = useState('');
  const [questionId, setQuestionId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [acceptedAsSufficient, setAcceptedAsSufficient] = useState(false);
  const [sourceNote, setSourceNote] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [tone, setTone] = useState<'chat' | 'email'>('chat');
  const submittingRef = useRef(false);

  const readiness = getWorkflowReadinessSummary(p);
  const answeredTargets = getAnsweredApplicableDecisions(p);
  const question = p.questions.find((q) => q.id === questionId);
  const answeredTarget = questionId.startsWith(ANSWERED_DECISION_TARGET_PREFIX)
    ? answeredTargets.find(
        (item) => answeredDecisionTargetValue(item.decision.id) === questionId
      )
    : undefined;
  const targetExists = Boolean(question || answeredTarget);

  useEffect(() => {
    if (questionId && !targetExists) {
      setQuestionId('');
      setSelected([]);
      setAcceptedAsSufficient(false);
      setReviewed(false);
    }
  }, [questionId, targetExists]);

  useEffect(() => {
    submittingRef.current = false;
    return () => {
      submittingRef.current = false;
    };
  }, [p]);

  const node = question?.decisionId
    ? getDecisionNode(question.decisionId)
    : answeredTarget?.decision;
  const includesOther = selected.includes('other');
  const includesUndecided = selected.includes('undecided');
  const openEndedChosen = selected.some((s) => {
    const opt = node?.options?.find((o) => o.id === s);
    return !!opt?.isOpenEnded || s === 'other' || s === 'undecided';
  });
  const concreteChosen = selected.some((s) => {
    const opt = node?.options?.find((o) => o.id === s);
    return !!opt && !opt.isOpenEnded && s !== 'other' && s !== 'undecided';
  });

  const incompatible =
    Boolean(node?.incompatiblePairs?.some(([a, b]) => selected.includes(a) && selected.includes(b))) ||
    (openEndedChosen && concreteChosen) ||
    (!node?.allowMultiple && selected.length > 1);

  const validOptions = selected.every((s) => node?.options?.some((o) => o.id === s));
  const canRecord =
    text.trim().length > 0 &&
    sourceNote.trim().length > 0 &&
    reviewed &&
    !incompatible &&
    validOptions &&
    (!questionId || targetExists) &&
    (!node?.options?.length || selected.length > 0);

  function changeQuestion(id: string) {
    submittingRef.current = false;
    setQuestionId(id);
    setSelected([]);
    setAcceptedAsSufficient(false);
    setReviewed(false);
  }

  function submit() {
    if (!canRecord || submittingRef.current) return;
    submittingRef.current = true;
    const replyPayload: RecordedReply = {
      id: crypto.randomUUID(),
      text,
      sourceNote: sourceNote.trim(),
      timestamp: new Date().toISOString(),
      ...(node ? { decisionId: node.id } : {}),
      ...(selected.length ? { selectedOptions: selected } : {}),
      ...(includesOther && !includesUndecided && acceptedAsSufficient
        ? { acceptedAsSufficient: true }
        : {}),
    };

    try {
      if (onReply(replyPayload)) {
        setText('');
        setSourceNote('');
        changeQuestion('');
      }
    } finally {
      queueMicrotask(() => {
        submittingRef.current = false;
      });
    }
  }

  return (
    <>
      <Heading
        eyebrow="04 / QUESTIONS & REPLIES"
        title="Ask what matters."
        subtitle="Use the engine-ranked questions. Record real client replies, inspect exact before/after changes, and resolve conflicts."
      />
      {scopeOverrideCount > 0 && (
        <Notice>
          <strong>ScopeLens isolation active:</strong> You have {scopeOverrideCount} hypothetical ScopeLens override
          {scopeOverrideCount === 1 ? '' : 's'}. Real client replies recorded here come strictly from client evidence and do not copy hypothetical simulations.
        </Notice>
      )}
      {lastReplyDiff && (
        <Panel title="Last recorded reply — before & after changes" className="reply-diff-box">
          <div className="item-heading">
            <span className="small muted">
              Source: <strong>{lastReplyDiff.sourceNote}</strong> ·{' '}
              {new Date(lastReplyDiff.timestamp).toLocaleString()}
            </span>
            {onDismissReplyDiff && (
              <button type="button" className="link-button" onClick={onDismissReplyDiff}>
                Dismiss summary
              </button>
            )}
          </div>
          <p className="source-text">{lastReplyDiff.rawText}</p>
          <div className="toolbar small">
            <span className="tag confirmed">
              Critical blockers: {lastReplyDiff.blockerBefore} → {lastReplyDiff.blockerAfter} (
              {lastReplyDiff.blockerDelta > 0
                ? `+${lastReplyDiff.blockerDelta}`
                : lastReplyDiff.blockerDelta}
              )
            </span>
            <span className="tag pending">
              Open questions: {lastReplyDiff.openQuestionsBefore} → {lastReplyDiff.openQuestionsAfter}
            </span>
            {lastReplyDiff.remainingConflictCount > 0 && (
              <span className="tag missing">
                {lastReplyDiff.remainingConflictCount} unresolved conflict
                {lastReplyDiff.remainingConflictCount === 1 ? '' : 's'} require resolution
              </span>
            )}
          </div>
          <div className="diff-columns">
            <div>
              <strong>Genuinely resolved decisions ({lastReplyDiff.resolvedDecisions.length})</strong>
              <List
                values={lastReplyDiff.resolvedDecisions.map(
                  (d) =>
                    `${d.question.text}${d.resolvedValue ? ` → ${d.resolvedValue}` : ''}`
                )}
                empty="No decisions became confirmed from this reply."
              />
            </div>
            <div>
              <strong>Newly applicable questions ({lastReplyDiff.newlyApplicableQuestions.length})</strong>
              <List
                values={lastReplyDiff.newlyApplicableQuestions.map(
                  (q) => `[${q.priority}] ${q.text}`
                )}
                empty="No new follow-up questions added."
              />
            </div>
            <div>
              <strong>Questions no longer applicable ({lastReplyDiff.noLongerApplicableQuestions.length})</strong>
              <List
                values={lastReplyDiff.noLongerApplicableQuestions.map((q) => q.text)}
                empty="No questions suppressed or removed without confirmation."
              />
            </div>
            <div>
              <strong>New conflicts raised ({lastReplyDiff.newConflicts.length})</strong>
              <List
                values={lastReplyDiff.newConflicts.map((c) => c.description)}
                empty="No conflicts raised by this reply."
              />
            </div>
          </div>
          {lastReplyDiff.deprioritizedOpenQuestions.length > 0 && (
            <p className="small muted">
              Still open (shifted below the top-{lastReplyDiff.openQuestionsAfter} visible list):{' '}
              {lastReplyDiff.deprioritizedOpenQuestions.map((q) => q.text).join('; ')}
            </p>
          )}
          {lastReplyDiff.remainingConflictCount > 0 && lastReplyDiff.resolvedDecisions.length > 0 && (
            <p className="warning-text">
              Resolving a question does not finalize sign-off while an unresolved conflict remains below.
            </p>
          )}
        </Panel>
      )}
      <div className="split">
        <div className="stack">
          <Panel title="Known blockers & causes">
            <div className="big-number">{p.blockers.blockerCount}</div>
            <strong>{p.blockers.statusLabel}</strong>
            <List values={p.blockers.blockers} />
            <div className="readiness-mini">
              <p className="small">
                <strong>What remains across your workflow:</strong>
              </p>
              <ul className="clean-list small">
                <li>
                  Pending human verification in Review Audit:{' '}
                  <strong>{readiness.totalPendingReviews}</strong>
                  {readiness.totalPendingReviews > 0 && onNavigate && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => onNavigate('review')}
                      >
                        Go to Review Audit
                      </button>
                    </>
                  )}
                </li>
                <li>
                  Unresolved conflicts: <strong>{readiness.unresolvedConflicts}</strong>
                </li>
                <li>
                  Unanswered critical blockers: <strong>{readiness.blockerCount}</strong> (open questions total:{' '}
                  {readiness.openQuestionsCount})
                </li>
                <li>
                  Unverified manual brief edits: <strong>{readiness.unverifiedManualEditsCount}</strong>
                  {readiness.unverifiedManualEditsCount > 0 && onNavigate && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => onNavigate('brief')}
                      >
                        Inspect in Brief
                      </button>
                    </>
                  )}
                </li>
              </ul>
            </div>
          </Panel>
          <Panel title="Ranked clarification questions">
            <div className="toolbar">
              <label htmlFor="tone">Copy format</label>
              <select
                id="tone"
                value={tone}
                onChange={(e) => setTone(e.target.value === 'email' ? 'email' : 'chat')}
              >
                <option value="chat">Chat</option>
                <option value="email">Email</option>
              </select>
            </div>
            <CopyBox
              label="Copy all draft questions"
              text={formatQuestionsForCopy(p.questions, tone)}
              disabled={!p.questions.length}
            />
            {p.questions.map((q, i) => (
              <article className="requirement" key={q.id}>
                <span className="tag pending">{q.priority}</span>
                <h3>
                  {i + 1}. {q.text}
                </h3>
                <p className="muted">{q.reason}</p>
                <p className="small">Dependency impact: {q.dependencyImpact}</p>
                <div className="toolbar">
                  <button
                    type="button"
                    className="button"
                    aria-label={`Record answer for question ${i + 1}: ${q.text}`}
                    onClick={() => {
                      changeQuestion(q.id);
                      requestAnimationFrame(() => document.getElementById('reply-text')?.focus());
                    }}
                  >
                    Record answer
                  </button>
                  <CopyBox label="Copy question" text={formatQuestionsForCopy([q], tone)} />
                </div>
              </article>
            ))}
            {!p.questions.length && (
              <p>No open questions reported by the deterministic engine. Human review and client sign-off remain required.</p>
            )}
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Record an actual client reply">
            <label htmlFor="reply-question">Related question or answered decision (optional)</label>
            <select
              id="reply-question"
              value={questionId}
              onChange={(e) => changeQuestion(e.target.value)}
            >
              <option value="">General clarification / conflict</option>
              {p.questions.length > 0 && (
                <optgroup label="Prioritized open questions">
                  {p.questions.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.text}
                    </option>
                  ))}
                </optgroup>
              )}
              {answeredTargets.length > 0 && (
                <optgroup label="Previously answered decisions (record revision / conflict)">
                  {answeredTargets.map((item) => {
                    const value = answeredDecisionTargetValue(item.decision.id);
                    return (
                      <option key={value} value={value}>
                        {item.decision.question} (Currently: {item.currentAnswerLabel})
                      </option>
                    );
                  })}
                </optgroup>
              )}
            </select>
            {answeredTarget && (
              <Notice kind="warning">
                <strong>Updating an answered decision:</strong> Currently confirmed as{' '}
                <strong>{answeredTarget.currentAnswerLabel}</strong>. Recording a different option
                or &ldquo;Undecided&rdquo; raises an explicit conflict in Conflicts rather than
                silently overwriting confirmed scope.
              </Notice>
            )}
            {node?.options?.length ? (
              <Options
                node={node}
                values={selected}
                onChange={(v) => {
                  setSelected(v);
                  if (!v.includes('other') || v.includes('undecided')) {
                    setAcceptedAsSufficient(false);
                  }
                  setReviewed(false);
                }}
                openEndedNotice={
                  includesUndecided && !incompatible
                    ? 'Undecided keeps this decision Unclear and leaves the question open.'
                    : includesOther && !incompatible
                      ? 'Other stays unresolved unless you enter concrete details and explicitly mark it sufficient below.'
                      : undefined
                }
              />
            ) : null}
            {includesOther && !includesUndecided && !incompatible && (
              <label className="checkline">
                <input
                  type="checkbox"
                  checked={acceptedAsSufficient}
                  disabled={!text.trim()}
                  onChange={(e) => {
                    setAcceptedAsSufficient(e.target.checked);
                    setReviewed(false);
                  }}
                />
                <span>
                  Accept this custom &ldquo;Other&rdquo; reply as sufficient to resolve this decision
                </span>
              </label>
            )}
            {incompatible && (
              <Notice kind="error">
                The chosen options are incompatible and cannot be recorded together.
              </Notice>
            )}
            <label htmlFor="reply-text">Exact client reply</label>
            <textarea
              id="reply-text"
              rows={5}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setReviewed(false);
              }}
              placeholder="Paste what the client actually said."
            />
            <label htmlFor="reply-source">Source note (e.g. client email)</label>
            <input
              id="reply-source"
              placeholder="Client email, meeting, or chat"
              value={sourceNote}
              onChange={(e) => {
                setSourceNote(e.target.value);
                setReviewed(false);
              }}
            />
            <label className="checkline">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              <span>I reviewed the text and selected options; this records an actual client reply.</span>
            </label>
            <button type="button" className="primary" disabled={!canRecord} onClick={submit}>
              Record reviewed reply
            </button>
            {!canRecord && (
              <p className="small muted">
                Enter the exact reply and source note, choose compatible options if a structured question is selected, and confirm review.
              </p>
            )}
          </Panel>

          <Panel title="Conflicts">
            {p.conflicts.map((c) => {
              const existing = p.requirements.find((r) => r.id === c.existingItemId);
              const replyItem = p.recordedReplies.find((r) => r.id === c.replyId);
              return (
                <article className="requirement" key={c.id}>
                  <span className="tag pending">
                    {c.resolved ? `Resolved: ${pretty(c.resolution ?? '')}` : 'Unresolved conflict'}
                  </span>
                  <p>{c.description}</p>
                  <strong>Existing item / evidence</strong>
                  <p>{existing?.value ?? c.existingItemId}</p>
                  {existing?.spans.map((s, i) => (
                    <p className="small" key={i}>
                      “{s.quote}”
                    </p>
                  ))}
                  <strong>New reply</strong>
                  <p className="source-text">{replyItem?.text ?? 'Reply unavailable'}</p>
                  {!c.resolved && (
                    <div className="toolbar">
                      <button
                        type="button"
                        className="button"
                        onClick={() => onResolve(c.id, 'keep_original')}
                      >
                        Keep original
                      </button>
                      <button
                        type="button"
                        className="button"
                        onClick={() => onResolve(c.id, 'supersede_with_reply')}
                      >
                        Supersede with reply
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            {!p.conflicts.length && <p className="muted">No conflicts reported.</p>}
          </Panel>

          <Panel title="Recorded replies">
            {p.recordedReplies.map((r) => (
              <article className="mini-card" key={r.id}>
                <p className="small">
                  {r.sourceNote} · {new Date(r.timestamp).toLocaleString()}
                </p>
                <p className="source-text">{r.text}</p>
                {r.selectedOptions?.length && (
                  <p className="small">
                    Options: {r.selectedOptions.join(', ')}
                    {r.acceptedAsSufficient ? ' · Accepted as sufficient' : ''}
                  </p>
                )}
              </article>
            ))}
            {!p.recordedReplies.length && <p className="muted">No replies recorded.</p>}
          </Panel>

          <button type="button" className="primary" onClick={onNext}>
            Open brief preview →
          </button>
        </div>
      </div>
    </>
  );
}

const fields: [EditableBriefField, string][] = [
  ['projectGoal', 'Project goal'],
  ['deliverablesScope', 'Deliverables scope'],
  ['confirmedFeatures', 'Confirmed features'],
  ['timelineAndDeadline', 'Timeline and deadline'],
  ['contentAndAssets', 'Content and assets'],
  ['constraintsAndExclusions', 'Constraints and exclusions'],
  ['clientDependencies', 'Client dependencies'],
  ['definitionOfDone', 'Definition of done'],
];

function BriefField({
  name,
  label,
  p,
  verifiedBaseline,
  onEdit,
}: {
  name: EditableBriefField;
  label: string;
  p: ProjectState;
  verifiedBaseline: string;
  onEdit: (
    k: EditableBriefField,
    v: string,
    editKind?: 'wording_edit' | 'unverified_fact'
  ) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const hasVerifiedBase = verifiedBaseline !== TO_BE_CONFIRMED;
  const existingRecord = p.manualEditRecords?.[name];
  const [editKind, setEditKind] = useState<'wording_edit' | 'unverified_fact'>(
    existingRecord?.editKind ?? (hasVerifiedBase ? 'wording_edit' : 'unverified_fact')
  );

  return (
    <article className="requirement">
      <div className="item-heading">
        <h3>{label}</h3>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setDraft(p.draftBrief[name]);
            setEditKind(
              existingRecord?.editKind ?? (hasVerifiedBase ? 'wording_edit' : 'unverified_fact')
            );
            setEditing(!editing);
          }}
        >
          {editing ? 'Cancel' : 'Edit'}
        </button>
      </div>
      {editing ? (
        <>
          <label className="small" htmlFor={`edit-kind-${name}`}>
            Edit classification
          </label>
          <select
            id={`edit-kind-${name}`}
            value={editKind}
            onChange={(e) =>
              setEditKind(e.target.value === 'wording_edit' ? 'wording_edit' : 'unverified_fact')
            }
          >
            <option value="wording_edit">Wording edit (rephrases verified scope)</option>
            <option value="unverified_fact">Unverified factual addition (no client evidence)</option>
          </select>
          <label className="small" htmlFor={`edit-${name}`}>
            Draft wording (marked unverified in exports)
          </label>
          <textarea
            id={`edit-${name}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={4}
          />
          <button
            type="button"
            className="button"
            onClick={() => {
              if (onEdit(name, draft, editKind)) setEditing(false);
            }}
          >
            Save unverified edit
          </button>
        </>
      ) : (
        <p className="preserve">{p.draftBrief[name]}</p>
      )}
      {existingRecord && (
        <p className="warning-text">
          {existingRecord.editKind === 'wording_edit'
            ? 'User-edited wording (unverified)'
            : 'Unverified manual factual edit (no client evidence)'}
          {existingRecord.baseVerifiedValue
            ? ` · Verified baseline: ${existingRecord.baseVerifiedValue}`
            : ' · Verified baseline: To be confirmed'}{' '}
          <button type="button" className="link-button" onClick={() => onEdit(name, '')}>
            Remove edit
          </button>
        </p>
      )}
    </article>
  );
}

export function Brief({
  p,
  onEdit,
  mode,
  onNavigate,
}: {
  p: ProjectState;
  onEdit: (
    k: EditableBriefField,
    v: string,
    editKind?: 'wording_edit' | 'unverified_fact'
  ) => boolean;
  mode: string;
  onNavigate?: (view: WorkspaceView) => void;
}) {
  const lists = getSeparatedBriefLists(p.requirements);
  const verifiedBase = buildVerifiedBaseBrief(p.requirements);
  const readiness = getWorkflowReadinessSummary(p);
  const [format, setFormat] = useState<'plain' | 'markdown'>('markdown');
  const pendingReqCount = p.requirements.filter(
    (r) =>
      r.reviewState === 'ai_candidate' &&
      (r.status === 'Confirmed' || r.id.startsWith('req_confirm_cap_'))
  ).length;
  const pendingCapCount = p.capabilities.filter((c) => c.reviewState === 'ai_candidate').length;
  const unresolvedConflictCount = p.conflicts.filter((c) => !c.resolved).length;
  const manualEditCount = Object.keys(p.manualEditRecords ?? p.manualBriefEdits).length;

  const canExport =
    ENGINE_RELEASE_VERIFIED &&
    pendingReqCount === 0 &&
    pendingCapCount === 0 &&
    unresolvedConflictCount === 0;

  return (
    <>
      <Heading
        eyebrow="05 / BRIEF & CHECKLIST"
        title="A brief you can review."
        subtitle="Only human-verified, source-backed builder deliverables enter the checklist. Client dependencies and exclusions stay separate."
      />
      <Notice kind="warning">
        <strong>
          {canExport ? 'Reviewed draft — client confirmation still required (not legal sign-off).' : 'Brief preview — export gated pending required reviews.'}
        </strong>{' '}
        {!ENGINE_RELEASE_VERIFIED
          ? 'ENGINE_RELEASE_VERIFIED remains false until integrated browser/live QA and coordinated team release acceptance pass.'
          : !canExport
            ? 'Complete all pending AI capability/requirement reviews and resolve conflicts before exporting.'
            : readiness.openQuestionsCount > 0 || readiness.toBeConfirmedFields.length > 0
              ? 'Unresolved questions and "To be confirmed" fields remain clearly marked in the exported draft.'
              : ''}{' '}
        {mode === 'fixture' ? 'This session uses an offline fixture.' : ''}
      </Notice>

      <Panel title="Brief readiness & remaining work" className="readiness-panel">
        <div className="readiness-grid">
          <div className="mini-card">
            <strong>Export gates</strong>
            <p className="small">
              Pending capability reviews: <strong>{pendingCapCount}</strong> · Pending AI requirements:{' '}
              <strong>{pendingReqCount}</strong> · Unresolved conflicts:{' '}
              <strong>{unresolvedConflictCount}</strong>
            </p>
            {(pendingCapCount > 0 || pendingReqCount > 0) && onNavigate && (
              <button type="button" className="button" onClick={() => onNavigate('review')}>
                Finish pending reviews in Review Audit
              </button>
            )}
            {unresolvedConflictCount > 0 && onNavigate && (
              <button type="button" className="button" onClick={() => onNavigate('questions')}>
                Resolve conflicts in Questions
              </button>
            )}
            {canExport && (
              <p className="small muted">All export-blocking reviews and conflicts are cleared.</p>
            )}
          </div>
          <div className="mini-card">
            <strong>Open client clarifications</strong>
            <p className="small">
              Critical blockers: <strong>{readiness.blockerCount}</strong> · Open questions:{' '}
              <strong>{readiness.openQuestionsCount}</strong> · Unresolved &ldquo;To be confirmed&rdquo; fields:{' '}
              <strong>{readiness.toBeConfirmedFields.length}</strong>
            </p>
            {readiness.toBeConfirmedFields.length > 0 && (
              <p className="small muted">
                To be confirmed: {readiness.toBeConfirmedFields.map((f) => f.label).join(', ')}
              </p>
            )}
            {readiness.openQuestionsCount > 0 && onNavigate && (
              <button type="button" className="button" onClick={() => onNavigate('questions')}>
                Answer open questions ({readiness.openQuestionsCount})
              </button>
            )}
          </div>
          <div className="mini-card">
            <strong>Confirmed deliverables &amp; edits</strong>
            <p className="small">
              Verified builder checklist items: <strong>{lists.deliverablesChecklist.length}</strong> · Unverified manual edits:{' '}
              <strong>{manualEditCount}</strong>
            </p>
            <p className="small muted">
              {manualEditCount > 0
                ? 'Manual edits retain verified baselines and provenance warnings.'
                : 'No unverified manual field edits.'}
            </p>
          </div>
        </div>
      </Panel>
      <div className="split">
        <Panel title="Draft fields">
          {fields.map(([name, label]) => (
            <BriefField
              key={name}
              name={name}
              label={label}
              p={p}
              verifiedBaseline={String(verifiedBase[name])}
              onEdit={onEdit}
            />
          ))}
        </Panel>
        <div className="stack">
          <Panel title="Confirmed deliverables checklist (builder tasks)">
            {lists.deliverablesChecklist.map((i) => (
              <div className="checklist-row" key={i.id}>
                <span aria-hidden="true">□</span>
                <span>
                  {i.label}
                  <small>
                    {pretty(i.actor)} · {i.sourceItemId} · Verified
                  </small>
                </span>
              </div>
            ))}
            {!lists.deliverablesChecklist.length && <p>To be confirmed</p>}
          </Panel>
          <Panel title="Constraints and exclusions">
            <List values={lists.constraintsAndExclusions} empty="To be confirmed" />
          </Panel>
          <Panel title="Client dependencies">
            <List values={lists.clientDependencies} empty="To be confirmed" />
          </Panel>
          <Panel title="Export brief">
            <p className="small muted">
              Pending AI requirements: {pendingReqCount} · Pending capabilities: {pendingCapCount} · Unresolved conflicts: {unresolvedConflictCount}
              {manualEditCount > 0 ? ` · Unverified manual edits: ${manualEditCount}` : ''}
            </p>
            <label htmlFor="brief-format">Format</label>
            <select
              id="brief-format"
              value={format}
              onChange={(e) => setFormat(e.target.value === 'plain' ? 'plain' : 'markdown')}
            >
              <option value="markdown">Markdown</option>
              <option value="plain">Plain text</option>
            </select>
            <CopyBox label="Copy reviewed brief" text={formatBriefForCopy(p, format)} disabled={!canExport} />
            <p className="small muted">
              {canExport
                ? 'Export includes engine-generated provenance warnings for any manual edits.'
                : 'Export unlocks after coordinated team release approval and completed human review.'}
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}

type ManualItemDraft = ManualExplicitItemInput & { decisionOptionId?: string };

const MANUAL_FIELD_OPTIONS = [
  'project_goal',
  'deliverables_scope',
  'catalog_scope',
  'contact_form',
  'booking_capability',
  'client_logo_asset',
  'target_deadline_raw',
  'customer_accounts_exclusion',
] as const;

export function Manual({
  request,
  setRequest,
  onStart,
  disabled,
}: {
  request: string;
  setRequest: (s: string) => void;
  onStart: (items: ManualSelection[], manualItems: ManualExplicitItemInput[]) => void;
  disabled: boolean;
}) {
  const [items, setItems] = useState<ManualSelection[]>([]);
  const [manualItems, setManualItems] = useState<ManualItemDraft[]>([]);

  function updateCap(i: number, patch: Partial<ManualSelection>) {
    setItems((old) => old.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  }

  function updateManualItem(i: number, patch: Partial<ManualItemDraft>) {
    setManualItems((old) => old.map((m, j) => (i === j ? { ...m, ...patch } : m)));
  }

  const duplicates = new Set(items.map((s) => `${s.id}-${s.actor}`)).size !== items.length;
  const byteLength = getMapRequestBodyBytes(request);
  const manualItemsValid = manualItems.every(
    (m) => m.field.trim().length > 0 && m.value.trim().length > 0
  );
  const valid =
    Boolean(request.trim()) &&
    request.length <= MAX_REQUEST_CODE_UNITS &&
    byteLength <= MAX_REQUEST_BODY_BYTES &&
    manualItemsValid &&
    !duplicates;

  function submitManual() {
    if (!valid || disabled) return;
    const cleanedItems: ManualExplicitItemInput[] = manualItems.map((m) => ({
      field: m.field.trim(),
      value: m.value.trim(),
      polarity: m.polarity,
      owner: m.owner,
      actor: m.actor,
      ...(m.capabilityId ? { capabilityId: m.capabilityId } : {}),
      ...(m.quote ? { quote: m.quote } : {}),
      ...(m.reason?.trim() ? { reason: m.reason.trim() } : {}),
      ...(m.decisionId ? { decisionId: m.decisionId } : {}),
      ...(m.decisionId && m.decisionOptionId ? { selectedOptions: [m.decisionOptionId] } : {}),
    }));
    onStart(items, cleanedItems);
  }

  return (
    <>
      <Heading
        eyebrow="06 / MANUAL MODE"
        title="Scope it yourself."
        subtitle="Build capabilities and explicit requirements offline for any client request. Zero external AI calls or consent required."
      />
      <Notice>
        <strong>Offline Manual Mode:</strong> Items with an exact verbatim quotation enter Review Audit for your verification. Items without a quotation or with a non-matching quotation remain clearly flagged as unverified (`absent_evidence` / `invalid_evidence`) and cannot enter confirmed scope.
      </Notice>
      <div className="split">
        <Panel title="Client request">
          <label htmlFor="manual-request">Original text to analyze</label>
          <textarea
            id="manual-request"
            rows={10}
            maxLength={MAX_REQUEST_CODE_UNITS}
            disabled={disabled}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            placeholder="Paste any client request here for offline deterministic evaluation…"
          />
          <p className="small muted">
            {request.length.toLocaleString()} / {MAX_REQUEST_CODE_UNITS.toLocaleString()} characters
            {byteLength > MAX_REQUEST_BODY_BYTES ? ` (${byteLength.toLocaleString()} bytes — over limit)` : ''}
          </p>
        </Panel>

        <div className="stack">
          <Panel title="Capability selections">
            {items.map((s, i) => {
              const quoteTrimmed = s.quote.trim();
              const hasExactQuote = quoteTrimmed.length > 0 && request.includes(s.quote);
              const repeated =
                hasExactQuote && request.indexOf(s.quote) !== request.lastIndexOf(s.quote);
              return (
                <article className="requirement" key={i}>
                  <div className="item-heading">
                    <strong>Capability {i + 1}</strong>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setItems((old) => old.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </div>
                  <label htmlFor={`mod-${i}`}>Capability</label>
                  <select
                    id={`mod-${i}`}
                    value={s.id}
                    onChange={(e) => {
                      const nextId = e.target.value as CapabilityId;
                      updateCap(i, {
                        id: nextId,
                        ...(nextId !== 'access' ? { accessPolicy: undefined } : {}),
                      });
                    }}
                  >
                    {REGISTRY.capabilities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`actor-${i}`}>Actor</label>
                  <select
                    id={`actor-${i}`}
                    value={s.actor}
                    onChange={(e) => updateCap(i, { actor: e.target.value as ActorType })}
                  >
                    {actors.map((a) => (
                      <option key={a} value={a}>
                        {pretty(a)}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`conf-${i}`}>Confidence</label>
                  <select
                    id={`conf-${i}`}
                    value={s.confidence}
                    onChange={(e) =>
                      updateCap(i, { confidence: e.target.value === 'uncertain' ? 'uncertain' : 'high' })
                    }
                  >
                    <option value="high">High (supported by source)</option>
                    <option value="uncertain">Uncertain (needs confirmation)</option>
                  </select>
                  {s.id === 'access' && (
                    <>
                      <label htmlFor={`policy-${i}`}>Access policy</label>
                      <select
                        id={`policy-${i}`}
                        value={s.accessPolicy ?? ''}
                        onChange={(e) =>
                          updateCap(i, {
                            accessPolicy: (e.target.value || undefined) as AccessPolicy | undefined,
                          })
                        }
                      >
                        <option value="">Default</option>
                        {accessPolicies.map((pol) => (
                          <option key={pol} value={pol}>
                            {pretty(pol)}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <label className="checkline">
                    <input
                      type="checkbox"
                      checked={s.excluded}
                      onChange={(e) =>
                        updateCap(i, {
                          excluded: e.target.checked,
                          ...(s.id === 'access' && e.target.checked && !s.accessPolicy
                            ? { accessPolicy: 'prohibited' }
                            : {}),
                        })
                      }
                    />
                    <span>Explicitly excluded for this actor</span>
                  </label>
                  <p className="small muted">
                    Only mark excluded for a genuine prohibition; use access policy &ldquo;Non mandatory&rdquo; when accounts are optional/unneeded.
                  </p>
                  <label htmlFor={`quote-${i}`}>Source quotation (verbatim from request)</label>
                  <textarea
                    id={`quote-${i}`}
                    rows={2}
                    value={s.quote}
                    onChange={(e) => updateCap(i, { quote: e.target.value })}
                    placeholder="Paste exact phrase from the request, or leave blank if unquoted."
                  />
                  {!quoteTrimmed ? (
                    <p className="small muted">
                      No quote entered — engine will keep this capability conditional (`absent_evidence`).
                    </p>
                  ) : !hasExactQuote ? (
                    <p className="warning-text">
                      Quote not found verbatim in request — engine will flag `invalid_evidence` (`unverified_quote`).
                    </p>
                  ) : repeated ? (
                    <p className="warning-text">
                      This quotation occurs multiple times; you can select the exact occurrence in Review Audit.
                    </p>
                  ) : (
                    <p className="small muted">Exact source match verified.</p>
                  )}
                </article>
              );
            })}
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() =>
                setItems((old) => [
                  ...old,
                  {
                    id: REGISTRY.capabilities[0].id,
                    actor: REGISTRY.capabilities[0].defaultActor,
                    excluded: false,
                    quote: '',
                    confidence: 'high',
                  },
                ])
              }
            >
              + Add capability
            </button>
            {duplicates && (
              <Notice kind="error">
                A capability and actor combination is repeated. Remove the duplicate or choose a different actor.
              </Notice>
            )}
          </Panel>

          <Panel title="Explicit requirements & constraints">
            {manualItems.map((m, i) => {
              const quoteTrimmed = (m.quote ?? '').trim();
              const hasExactQuote = quoteTrimmed.length > 0 && request.includes(m.quote ?? '');
              const decNode = m.decisionId ? getDecisionNode(m.decisionId) : undefined;
              return (
                <article className="requirement" key={i}>
                  <div className="item-heading">
                    <strong>Requirement {i + 1}</strong>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setManualItems((old) => old.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </div>
                  <label htmlFor={`m-field-${i}`}>Field key</label>
                  <input
                    id={`m-field-${i}`}
                    list={`manual-fields-${i}`}
                    value={m.field}
                    onChange={(e) => updateManualItem(i, { field: e.target.value })}
                    placeholder="e.g. deliverables_scope, client_logo_asset, project_goal"
                  />
                  <datalist id={`manual-fields-${i}`}>
                    {MANUAL_FIELD_OPTIONS.map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                  <label htmlFor={`m-val-${i}`}>Requirement / constraint value</label>
                  <input
                    id={`m-val-${i}`}
                    value={m.value}
                    onChange={(e) => updateManualItem(i, { value: e.target.value })}
                    placeholder="e.g. 4-page bakery website, Client supplies photos, No online payments"
                  />
                  <label htmlFor={`m-pol-${i}`}>Polarity</label>
                  <select
                    id={`m-pol-${i}`}
                    value={m.polarity}
                    onChange={(e) => updateManualItem(i, { polarity: e.target.value as Polarity })}
                  >
                    <option value="positive">Positive requirement / dependency</option>
                    <option value="negative_constraint">Negative constraint / exclusion</option>
                  </select>
                  <label htmlFor={`m-owner-${i}`}>Owner</label>
                  <select
                    id={`m-owner-${i}`}
                    value={m.owner}
                    onChange={(e) => updateManualItem(i, { owner: e.target.value as OwnerRole })}
                  >
                    {owners.map((o) => (
                      <option key={o} value={o}>
                        {pretty(o)}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`m-actor-${i}`}>Actor</label>
                  <select
                    id={`m-actor-${i}`}
                    value={m.actor}
                    onChange={(e) => updateManualItem(i, { actor: e.target.value as ActorType })}
                  >
                    {actors.map((a) => (
                      <option key={a} value={a}>
                        {pretty(a)}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`m-cap-${i}`}>Linked capability (optional)</label>
                  <select
                    id={`m-cap-${i}`}
                    value={m.capabilityId ?? ''}
                    onChange={(e) =>
                      updateManualItem(i, {
                        capabilityId: (e.target.value || undefined) as CapabilityId | undefined,
                      })
                    }
                  >
                    <option value="">None</option>
                    {REGISTRY.capabilities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`m-dec-${i}`}>Decision binding (optional)</label>
                  <select
                    id={`m-dec-${i}`}
                    value={m.decisionId ?? ''}
                    onChange={(e) =>
                      updateManualItem(i, {
                        decisionId: e.target.value || undefined,
                        decisionOptionId: undefined,
                      })
                    }
                  >
                    <option value="">None</option>
                    {REGISTRY.decisions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.field} ({d.id})
                      </option>
                    ))}
                  </select>
                  {decNode?.options?.length ? (
                    <>
                      <label htmlFor={`m-opt-${i}`}>Selected decision option (optional)</label>
                      <select
                        id={`m-opt-${i}`}
                        value={m.decisionOptionId ?? ''}
                        onChange={(e) =>
                          updateManualItem(i, { decisionOptionId: e.target.value || undefined })
                        }
                      >
                        <option value="">None</option>
                        {decNode.options
                          .filter((o) => !o.isOpenEnded)
                          .map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label}
                            </option>
                          ))}
                      </select>
                    </>
                  ) : null}
                  <label htmlFor={`m-quote-${i}`}>Source quotation (verbatim from request)</label>
                  <textarea
                    id={`m-quote-${i}`}
                    rows={2}
                    value={m.quote ?? ''}
                    onChange={(e) => updateManualItem(i, { quote: e.target.value })}
                    placeholder="Paste exact phrase from the request, or leave blank for unverified manual item."
                  />
                  {!quoteTrimmed ? (
                    <p className="small muted">
                      No quote entered — engine marks this `user_edited_unverified` (`absent_evidence`).
                    </p>
                  ) : !hasExactQuote ? (
                    <p className="warning-text">
                      Quote not found verbatim in request — engine flags `invalid_evidence` (`unverified_quote`).
                    </p>
                  ) : (
                    <p className="small muted">Exact source match verified.</p>
                  )}
                </article>
              );
            })}
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() =>
                setManualItems((old) => [
                  ...old,
                  {
                    field: 'deliverables_scope',
                    value: '',
                    polarity: 'positive',
                    owner: 'builder',
                    actor: 'customer',
                    quote: '',
                  },
                ])
              }
            >
              + Add explicit requirement
            </button>
            {!manualItemsValid && (
              <p className="warning-text">
                Every added explicit requirement needs a field key and value.
              </p>
            )}
            {!request.trim() && (
              <p className="warning-text">Enter a client request before evaluating locally.</p>
            )}
            <button
              type="button"
              className="primary"
              disabled={!valid || disabled}
              onClick={submitManual}
            >
              Evaluate locally →
            </button>
          </Panel>
        </div>
      </div>
    </>
  );
}

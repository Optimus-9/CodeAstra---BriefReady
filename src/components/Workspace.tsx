import { useState, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import {
  REGISTRY,
  getDecisionNode,
  simulateScopeLens,
  formatBriefForCopy,
  formatQuestionsForCopy,
  getSeparatedBriefLists,
} from '../engine';
import type {
  ActorType,
  CapabilityId,
  DecisionNode,
  EvidenceSpan,
  EditableBriefField,
  ProjectState,
  RequirementItem,
  ScopeLensSelection,
  UserItemOverride,
  RecordedReply,
} from '../types/brief';
import { getProviderDisclosureConfig } from '../utils/privacy';
import { getMapRequestBodyBytes, MAX_REQUEST_BODY_BYTES, MAX_REQUEST_CODE_UNITS } from '../utils/mapRequest';
import { getDecisionIncompatibilityErrors, reconcileScopeLensState } from '../utils/scopeLensState';

// Integration gates: change only after the engine/API owners confirm fixes and acceptance tests pass.
// These are not runtime switches: a demo must not misrepresent old engine output as final scope.
export const ENGINE_RELEASE_VERIFIED = false;
export const PROVIDER_DISCLOSURE = getProviderDisclosureConfig();
export const actors: ActorType[] = ['customer', 'staff', 'admin', 'client', 'builder', 'general'];
export type ManualSelection = { id: CapabilityId; actor: ActorType; excluded: boolean; quote: string };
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

  return (
    <div className="copy-box">
      <button type="button" className="button" disabled={disabled || !text} onClick={() => void copy()}>
        {label}
      </button>
      <span role="status" aria-live="polite" className="small">
        {message}
      </span>
      {fallback && !disabled && <textarea ref={field} aria-label="Copyable text" readOnly value={text} rows={6} />}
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

function Evidence({ p, spans, onPick }: { p: ProjectState; spans: EvidenceSpan[]; onPick: (span: EvidenceSpan) => void }) {
  return (
    <div className="evidence">
      {spans.length ? (
        spans.map((s, i) =>
          validSpan(p, s) ? (
            <button key={i} type="button" className="quote" onClick={() => onPick(s)}>
              “{s.quote}” <span aria-hidden="true">↗</span>
              {sourceFor(p, s.sourceId)?.indexOf(s.quote) !== sourceFor(p, s.sourceId)?.lastIndexOf(s.quote) && (
                <small className="warning-text"> · Repeated quote; verify occurrence</small>
              )}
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

function statusClass(r: RequirementItem) {
  if (r.supersededBy || r.reviewState === 'rejected') return 'neutral';
  if (
    r.reviewState === 'ai_candidate' ||
    r.reviewState === 'unverified_quote' ||
    r.reviewState === 'user_edited_unverified'
  ) {
    return 'pending';
  }
  return r.status.toLowerCase();
}

function statusFor(r: RequirementItem) {
  if (r.supersededBy) return 'Superseded';
  if (r.reviewState === 'rejected') return 'Rejected';
  if (r.reviewState === 'unverified_quote') return 'Unverified evidence';
  if (r.reviewState === 'user_edited_unverified') return 'Unverified edit';
  if (r.reviewState === 'ai_candidate') return `Pending review · proposed ${r.status}`;
  return r.status;
}

function evidenceInterpretationLabel(p: ProjectState, r: RequirementItem): string {
  const hasValidQuote = r.spans.length > 0 && r.spans.every((s) => validSpan(p, s));
  if (r.reviewState === 'rejected') return 'Rejected by human reviewer';
  if (r.reviewState === 'unverified_quote') return 'Quote not verified in source · cannot confirm scope';
  if (r.reviewState === 'user_edited_unverified') return 'Manual draft edit · no client source quote';
  if (r.reviewState === 'ai_candidate') {
    return hasValidQuote
      ? 'Quote verified in source · AI interpretation pending human review'
      : 'No verified quote · AI interpretation pending human review';
  }
  return hasValidQuote ? 'Quote verified · Human-reviewed interpretation' : 'Engine / decision record';
}

export function Review({
  p,
  onOverride,
  onNext,
}: {
  p: ProjectState;
  onOverride: (o: UserItemOverride) => void;
  onNext: () => void;
}) {
  const [pick, setPick] = useState<EvidenceSpan | null>(null);
  const [sourceId, setSourceId] = useState('original');
  const [filter, setFilter] = useState('All');
  const sourceRef = useRef<HTMLDivElement>(null);

  const source = sourceFor(p, sourceId) ?? '';
  const current = pick && pick.sourceId === sourceId && validSpan(p, pick) ? pick : null;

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

  const rows = p.requirements.filter((r) => filter === 'All' || r.status === filter);
  const pendingReqs = p.requirements.filter((r) => r.reviewState === 'ai_candidate').length;
  const pendingCaps = p.capabilities.filter((c) => c.reviewState === 'ai_candidate').length;

  return (
    <>
      <Heading
        eyebrow="02 / EVIDENCE REVIEW"
        title="AI proposes. You verify."
        subtitle="Compare each interpretation with the exact client source. A matching quote alone does not prove semantic meaning."
      />
      {!ENGINE_RELEASE_VERIFIED && (
        <Notice kind="warning">
          <strong>Engine integration preview.</strong> Some candidate items can enter the old engine&apos;s confirmed output before approval. Requirement review is available; capability-level approval and corrected final output are pending the engine owner.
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
            Select an evidence quote to highlight its verified location. The original request never changes.
          </p>

          <h3>Capability candidates ({pendingCaps} pending review)</h3>
          {p.capabilities.map((c, i) => {
            const capName = REGISTRY.capabilities.find((x) => x.id === c.id)?.name ?? c.id;
            return (
              <div className="mini-card" key={`${c.id}-${c.actor}-${i}`}>
                <div className="item-heading">
                  <strong>{capName}</strong>
                  <span className={`tag ${c.reviewState === 'ai_candidate' || c.confidence === 'uncertain' ? 'pending' : c.reviewState === 'rejected' ? 'neutral' : 'confirmed'}`}>
                    {c.reviewState === 'ai_candidate' ? 'Pending review' : pretty(c.reviewState)}
                  </span>
                </div>
                <p className="small">
                  Actor: {pretty(c.actor)} · {pretty(c.applicability)}
                  {c.confidence === 'uncertain' ? ' · Uncertain interpretation' : ''}
                </p>
                {c.confidence === 'uncertain' && (
                  <p className="warning-text">
                    Uncertain capability candidate — do not treat as established scope without confirmation.
                  </p>
                )}
                {c.constraint && <p>{c.constraint}</p>}
                <Evidence p={p} spans={c.spans} onPick={select} />
                {c.unverifiedQuote && <p className="warning-text">Unverified: {c.unverifiedQuote}</p>}
              </div>
            );
          })}
          {!p.capabilities.length && <p className="muted">No capabilities mapped.</p>}
        </Panel>

        <div className="stack">
          <Panel title="Requirement audit">
            <div className="toolbar filter-bar" role="group" aria-label="Filter by proposed status">
              {['All', 'Confirmed', 'Unclear', 'Missing'].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`button ${filter === s ? 'selected' : ''}`}
                  aria-pressed={filter === s}
                  onClick={() => setFilter(s)}
                >
                  {s} ({s === 'All' ? p.requirements.length : p.requirements.filter((r) => r.status === s).length})
                </button>
              ))}
            </div>
            <p className="small muted">
              Pending requirement reviews: {pendingReqs}. Filters show engine-reported status, not final human approval.
            </p>
            {rows.map((r) => {
              const hasValidEvidence = r.spans.length > 0 && r.spans.every((s) => validSpan(p, s));
              const canVerify = hasValidEvidence && r.reviewState !== 'unverified_quote';
              const reviewable =
                !r.supersededBy &&
                !r.id.startsWith('req_missing_') &&
                !r.id.startsWith('req_reply_') &&
                !r.id.startsWith('req_manual_edit_') &&
                !r.id.startsWith('req_excl_');

              return (
                <article className="requirement" key={r.id}>
                  <div className="item-heading">
                    <h3>{pretty(r.field)}</h3>
                    <span className={`tag ${statusClass(r)}`}>{statusFor(r)}</span>
                  </div>
                  <p className="value">{r.value}</p>
                  <p className="small">
                    {pretty(r.owner)} owner · {pretty(r.actor)} actor ·{' '}
                    {r.polarity === 'negative_constraint' ? 'Exclusion / constraint' : 'Positive item'} ·{' '}
                    {pretty(r.applicability)}
                  </p>
                  <p className="small muted">{evidenceInterpretationLabel(p, r)}</p>
                  <p className="muted">{r.reason}</p>
                  <Evidence p={p} spans={r.spans} onPick={select} />
                  {r.unverifiedQuote && <p className="warning-text">Unverified: {r.unverifiedQuote}</p>}
                  {reviewable && (
                    <div className="toolbar">
                      <button
                        type="button"
                        className={`button ${r.reviewState === 'human_verified' && r.status === 'Confirmed' ? 'selected' : ''}`}
                        aria-pressed={r.reviewState === 'human_verified' && r.status === 'Confirmed'}
                        disabled={!canVerify}
                        onClick={() => onOverride({ itemId: r.id, reviewState: 'human_verified', status: 'Confirmed' })}
                      >
                        Verify meaning
                      </button>
                      <button
                        type="button"
                        className={`button ${r.reviewState === 'human_verified' && r.status === 'Unclear' ? 'selected' : ''}`}
                        aria-pressed={r.reviewState === 'human_verified' && r.status === 'Unclear'}
                        disabled={!canVerify}
                        onClick={() => onOverride({ itemId: r.id, reviewState: 'human_verified', status: 'Unclear' })}
                      >
                        Mark unclear
                      </button>
                      <button
                        type="button"
                        className={`button ${r.reviewState === 'rejected' ? 'selected' : ''}`}
                        aria-pressed={r.reviewState === 'rejected'}
                        onClick={() => onOverride({ itemId: r.id, reviewState: 'rejected' })}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            {!rows.length && <p className="muted">No items in this category.</p>}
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

          <button type="button" className="primary" onClick={onNext}>
            Explore ScopeLens →
          </button>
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
}: {
  node: DecisionNode;
  values: string[];
  onChange: (v: string[]) => void;
  openEndedNotice?: string;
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
      {values.length > 0 && (
        <button type="button" className="link-button" onClick={() => onChange([])}>
          Clear selection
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
  const reconciled = reconcileScopeLensState(p, selections);
  const activeSelections = reconciled.selections;

  let diff: ReturnType<typeof simulateScopeLens>;
  try {
    diff = simulateScopeLens(p, activeSelections);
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
          <button type="button" className="button" onClick={() => setSelections({})}>
            Clear all simulations
          </button>
          <button type="button" className="button" onClick={onNext}>
            Review questions
          </button>
        </div>
      </>
    );
  }

  const selectionCount = Object.values(activeSelections).filter((v) => v.length > 0).length;
  const unexpectedBaselineDiff =
    selectionCount === 0 &&
    (diff.addedPotentialWork.length > 0 ||
      diff.addedQuestions.length > 0 ||
      diff.suppressedQuestionIds.length > 0);

  // Use canonical engine active decisions from reconcileScopeLensState (NOT diff.addedQuestions alone),
  // plus any option-bearing decision surfaced in diff.addedQuestions.
  const extraFromQuestions = diff.addedQuestions
    .flatMap((q) => (q.decisionId ? [getDecisionNode(q.decisionId)] : []))
    .filter(
      (d): d is DecisionNode =>
        !!d && !!d.options?.length && !reconciled.applicableDecisions.some((n) => n.id === d.id)
    );
  const choices = [
    ...reconciled.applicableDecisions,
    ...extraFromQuestions.filter((d, i, a) => a.findIndex((x) => x.id === d.id) === i),
  ];

  function change(id: string, options: string[]) {
    const rawNext: ScopeLensSelection = { ...activeSelections };
    if (options.length) rawNext[id] = options;
    else delete rawNext[id];
    const nextReconciled = reconcileScopeLensState(p, rawNext);
    setSelections(nextReconciled.selections);
  }

  return (
    <>
      <Heading
        eyebrow="03 / SCOPELENS"
        title="Explore before committing."
        subtitle="Compare how different decisions might change the work. Nothing here records a client decision."
      />
      <Notice kind="warning">{diff.bannerText}</Notice>
      {unexpectedBaselineDiff && (
        <Notice kind="warning">
          The engine reports changes with no hypothetical choices selected. These diagnostic results require engine-owner verification; do not interpret them as a scenario outcome.
        </Notice>
      )}
      {!ENGINE_RELEASE_VERIFIED && (
        <p className="small warning-text">
          Preview: engine ScopeLensDiff does not yet expose authoritative applicable-decision metadata; UI control visibility is derived via canonical engine graph traversal.
        </p>
      )}
      <div className="split">
        <Panel title="Hypothetical choices">
          <div className="toolbar">
            <button
              type="button"
              className="button"
              disabled={selectionCount === 0}
              onClick={() => setSelections({})}
            >
              Clear all simulations
            </button>
            <span role="status" className="small muted">
              {selectionCount} decision{selectionCount === 1 ? '' : 's'} selected
            </span>
          </div>
          {choices.map((n) => {
            const currentValues = activeSelections[n.id] ?? [];
            const nodeIncompat = getDecisionIncompatibilityErrors(n, currentValues);
            return (
              <article className="requirement" key={n.id}>
                <div className="item-heading">
                  <h3>{n.question}</h3>
                  {currentValues.length > 0 && <span className="tag pending">Simulated</span>}
                </div>
                <p className="muted">{n.reason}</p>
                {nodeIncompat.map((errMsg, idx) => (
                  <p key={idx} className="warning-text">
                    {errMsg}
                  </p>
                ))}
                <Options node={n} values={currentValues} onChange={(v) => change(n.id, v)} />
              </article>
            );
          })}
          {!choices.length && <p className="muted">No applicable unresolved structured decisions.</p>}
        </Panel>

        <div className="stack">
          <Panel title="Potential additional work">
            {diff.incompatibilityErrors.length > 0 ? (
              <>
                <Notice kind="error">Choose compatible options to continue.</Notice>
                <List values={diff.incompatibilityErrors} empty="" />
              </>
            ) : (
              <List values={diff.addedPotentialWork} empty="Select an option to explore its effects." />
            )}
          </Panel>
          <Panel title="Additional questions">
            <List values={diff.addedQuestions.map((q) => `[${q.priority}] ${q.text}`)} />
            <p className="small">Suppressed questions: {diff.suppressedQuestionIds.length}</p>
            <p className="small">Simulated blocker count: {diff.simulatedBlockers.blockerCount}</p>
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
}: {
  p: ProjectState;
  onReply: (r: RecordedReply) => boolean;
  onResolve: (id: string, action: 'keep_original' | 'supersede_with_reply') => void;
  onNext: () => void;
}) {
  const [text, setText] = useState('');
  const [questionId, setQuestionId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [sourceNote, setSourceNote] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [tone, setTone] = useState<'chat' | 'email'>('chat');

  const question = p.questions.find((q) => q.id === questionId);
  useEffect(() => {
    if (questionId && !question) {
      setQuestionId('');
      setSelected([]);
      setReviewed(false);
    }
  }, [questionId, question]);

  const node = question?.decisionId ? getDecisionNode(question.decisionId) : undefined;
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
    (!questionId || !!question) &&
    (!node?.options?.length || selected.length > 0);

  function changeQuestion(id: string) {
    setQuestionId(id);
    setSelected([]);
    setReviewed(false);
  }

  function submit() {
    if (!canRecord) return;
    // Open-ended selections ("Other" / "Undecided") must NOT suppress the question or falsely mark the decision Confirmed.
    const resolvesDecision = Boolean(node && !openEndedChosen && selected.length > 0);
    const provenanceNote =
      node && openEndedChosen
        ? `${sourceNote.trim()} (${pretty(node.field)}: ${selected.map((s) => node.options?.find((o) => o.id === s)?.label ?? s).join(', ')} — unresolved)`
        : sourceNote.trim();

    if (
      onReply({
        id: crypto.randomUUID(),
        text,
        sourceNote: provenanceNote,
        timestamp: new Date().toISOString(),
        ...(resolvesDecision && node ? { decisionId: node.id, selectedOptions: selected } : {}),
      })
    ) {
      setText('');
      setSourceNote('');
      changeQuestion('');
    }
  }

  return (
    <>
      <Heading
        eyebrow="04 / QUESTIONS & REPLIES"
        title="Ask what matters."
        subtitle="Use the engine-ranked questions. Record real client replies, not assumptions or simulations."
      />
      {!ENGINE_RELEASE_VERIFIED && (
        <Notice kind="warning">
          Engine preview. Structured reply validation and preservation of all review decisions still require the owner&apos;s fixes. Selecting &ldquo;Other&rdquo; or &ldquo;Undecided&rdquo; records the reply locally without marking that decision resolved.
        </Notice>
      )}
      <div className="split">
        <div className="stack">
          <Panel title="Known blockers">
            <div className="big-number">{p.blockers.blockerCount}</div>
            <strong>{p.blockers.statusLabel}</strong>
            <List values={p.blockers.blockers} />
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
              <p>No open questions reported by this engine snapshot. Human review remains required.</p>
            )}
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Record an actual client reply">
            <label htmlFor="reply-question">Related question (optional)</label>
            <select
              id="reply-question"
              value={questionId}
              onChange={(e) => changeQuestion(e.target.value)}
            >
              <option value="">General clarification / conflict</option>
              {p.questions.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.text}
                </option>
              ))}
            </select>
            {node?.options?.length ? (
              <Options
                node={node}
                values={selected}
                onChange={(v) => {
                  setSelected(v);
                  setReviewed(false);
                }}
                openEndedNotice={
                  openEndedChosen && !incompatible
                    ? 'Other / Undecided keeps this decision unresolved and keeps the question open while preserving the client reply.'
                    : undefined
                }
              />
            ) : null}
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
                  <p className="small">Options: {r.selectedOptions.join(', ')}</p>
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
  ['confirmedFeatures', 'Features (engine-reported)'],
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
  onEdit,
}: {
  name: EditableBriefField;
  label: string;
  p: ProjectState;
  onEdit: (k: EditableBriefField, v: string) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  return (
    <article className="requirement">
      <div className="item-heading">
        <h3>{label}</h3>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setDraft(p.draftBrief[name]);
            setEditing(!editing);
          }}
        >
          {editing ? 'Cancel' : 'Edit'}
        </button>
      </div>
      {editing ? (
        <>
          <label className="small" htmlFor={`edit-${name}`}>
            Draft wording (not new verified evidence)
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
              if (onEdit(name, draft)) setEditing(false);
            }}
          >
            Save unverified edit
          </button>
        </>
      ) : (
        <p className="preserve">{p.draftBrief[name]}</p>
      )}
      {p.manualBriefEdits[name] !== undefined && (
        <p className="warning-text">
          User-edited / unverified.{' '}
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
}: {
  p: ProjectState;
  onEdit: (k: EditableBriefField, v: string) => boolean;
  mode: string;
}) {
  const lists = getSeparatedBriefLists(p.requirements);
  const [format, setFormat] = useState<'plain' | 'markdown'>('markdown');
  const pendingReqCount = p.requirements.filter(
    (r) => r.reviewState === 'ai_candidate' && r.status === 'Confirmed'
  ).length;
  const pendingCapCount = p.capabilities.filter((c) => c.reviewState === 'ai_candidate').length;
  const unresolvedConflictCount = p.conflicts.filter((c) => !c.resolved).length;
  const manualEditCount = Object.keys(p.manualBriefEdits).length;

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
        subtitle="Builder tasks, client dependencies and exclusions stay separate."
      />
      <Notice kind="warning">
        <strong>
          {canExport ? 'Reviewed draft — client sign-off still required.' : 'Diagnostic preview — not an approved brief.'}
        </strong>{' '}
        {!ENGINE_RELEASE_VERIFIED
          ? 'The older engine may put pending candidates into the confirmed lists and omit edit warnings in exports. Raw engine output is displayed below for integration testing; final brief export is disabled.'
          : !canExport
            ? 'Resolve all pending AI reviews and conflicts first.'
            : ''}{' '}
        {mode === 'fixture' ? 'This session uses an offline fixture.' : ''}
      </Notice>
      <div className="split">
        <Panel title="Draft fields">
          {fields.map(([name, label]) => (
            <BriefField key={name} name={name} label={label} p={p} onEdit={onEdit} />
          ))}
        </Panel>
        <div className="stack">
          <Panel title="Builder checklist · engine output">
            {lists.deliverablesChecklist.map((i) => {
              const sourceItem = p.requirements.find((r) => r.id === i.sourceItemId);
              const pending = sourceItem?.reviewState === 'ai_candidate';
              return (
                <div className="checklist-row" key={i.id}>
                  <span aria-hidden="true">□</span>
                  <span>
                    {i.label}
                    <small>
                      {pretty(i.actor)} · {i.sourceItemId}
                      {pending ? ' · Pending human review' : ''}
                    </small>
                  </span>
                </div>
              );
            })}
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
                ? 'Export includes engine-generated review context.'
                : 'Export requires the corrected engine and completed human review.'}
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function Manual({
  request,
  setRequest,
  onStart,
  disabled,
}: {
  request: string;
  setRequest: (s: string) => void;
  onStart: (items: ManualSelection[]) => void;
  disabled: boolean;
}) {
  const [items, setItems] = useState<ManualSelection[]>([]);

  function update(i: number, patch: Partial<ManualSelection>) {
    setItems((old) => old.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  }

  const duplicates = new Set(items.map((s) => `${s.id}-${s.actor}`)).size !== items.length;
  const byteLength = getMapRequestBodyBytes(request);
  const valid =
    Boolean(request.trim()) &&
    request.length <= MAX_REQUEST_CODE_UNITS &&
    byteLength <= MAX_REQUEST_BODY_BYTES &&
    items.every((s) => s.quote.trim().length > 0 && request.includes(s.quote)) &&
    !duplicates;

  return (
    <>
      <Heading
        eyebrow="06 / MANUAL MODE"
        title="Scope it yourself."
        subtitle="Choose only the capabilities actually supported by the client request. Zero external AI calls or consent required."
      />
      {!ENGINE_RELEASE_VERIFIED && (
        <Notice kind="warning">
          The existing manual mapper does not yet support positive explicit requirements, owner selection, or unverified-quote preservation. This runs locally as a review preview; final export remains gated until the engine is updated.
        </Notice>
      )}
      <div className="split">
        <Panel title="Client request">
          <label htmlFor="manual-request">Original text to analyze</label>
          <textarea
            id="manual-request"
            rows={9}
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
        <Panel title="Capability selections">
          {items.map((s, i) => {
            const hasExactQuote = s.quote.trim().length > 0 && request.includes(s.quote);
            const repeated =
              hasExactQuote && request.indexOf(s.quote) !== request.lastIndexOf(s.quote);
            return (
              <article className="requirement" key={i}>
                <div className="item-heading">
                  <strong>Selection {i + 1}</strong>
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
                  onChange={(e) => update(i, { id: e.target.value as CapabilityId })}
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
                  onChange={(e) => update(i, { actor: e.target.value as ActorType })}
                >
                  {actors.map((a) => (
                    <option key={a} value={a}>
                      {pretty(a)}
                    </option>
                  ))}
                </select>
                <label className="checkline">
                  <input
                    type="checkbox"
                    checked={s.excluded}
                    onChange={(e) => update(i, { excluded: e.target.checked })}
                  />
                  <span>Explicitly excluded for this actor</span>
                </label>
                <p className="small muted">
                  Only select this for an explicit prohibition; optional or not required is not the same as prohibited.
                </p>
                <label htmlFor={`quote-${i}`}>Exact source quotation</label>
                <textarea
                  id={`quote-${i}`}
                  rows={2}
                  value={s.quote}
                  onChange={(e) => update(i, { quote: e.target.value })}
                />
                {!hasExactQuote && (
                  <p className="warning-text">Enter an exact nonempty quotation from the request.</p>
                )}
                {repeated && (
                  <p className="warning-text">
                    This quotation occurs more than once. Include more surrounding text to identify its intended source.
                  </p>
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
                },
              ])
            }
          >
            + Add capability
          </button>
          <p className="small muted">
            You can evaluate without selections for a baseline gap analysis. Add capabilities only when supported by the source.
          </p>
          {duplicates && (
            <Notice kind="error">
              A capability and actor combination is repeated. Remove the duplicate or choose a different actor.
            </Notice>
          )}
          {!request.trim() && (
            <p className="warning-text">Enter a client request before evaluating locally.</p>
          )}
          <button
            type="button"
            className="primary"
            disabled={!valid || disabled}
            onClick={() => onStart(items)}
          >
            Evaluate locally →
          </button>
        </Panel>
      </div>
    </>
  );
}

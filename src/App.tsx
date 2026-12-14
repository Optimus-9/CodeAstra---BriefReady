import { useEffect, useRef, useState } from 'react';
import { SAMPLE_REQUESTS } from './data/sampleRequests';
import { MOCK_MAPPINGS } from './data/mockMappings';
import {
  createManualMapping,
  evaluateProjectState,
  recordClientReply,
  resolveConflict,
  reviewCapability,
  reviewRequirementItem,
  updateManualBriefEdits,
} from './engine';
import type {
  ActorType,
  CapabilityId,
  EditableBriefField,
  ManualExplicitItemInput,
  ProjectState,
  RecordedReply,
  RequirementStatus,
  ScopeLensSelection,
  SemanticMappingCandidate,
} from './types/brief';
import {
  Brief,
  Heading,
  Manual,
  Notice,
  Panel,
  PROVIDER_DISCLOSURE,
  Questions,
  Review,
  ScopeLens,
  type ManualSelection,
} from './components/Workspace';
import {
  CLIENT_REQUEST_TIMEOUT_MS,
  getMapRequestBodyBytes,
  MAX_REQUEST_BODY_BYTES,
  MAX_REQUEST_CODE_UNITS,
  submitMapRequest,
  validateMapRequestInput,
} from './utils/mapRequest';
import {
  CONSENT_CHECKBOX_LABEL,
  ELIGIBILITY_NOTICE,
  GEMINI_TERMS_URL,
  PROVIDER_DISCLOSURE_PARAGRAPHS,
} from './utils/privacy';
import {
  diffProjectStatesAfterReply,
  getWorkflowReadinessSummary,
  type ClientReplyDiffSummary,
} from './utils/guidedWorkflow';

type View = 'intake' | 'review' | 'scope' | 'questions' | 'brief' | 'manual';
type Mode = 'fixture' | 'live' | 'manual';
type Session = { project: ProjectState; mode: Mode };

const tabs: { id: View; label: string; icon: string; needsProject?: boolean }[] = [
  { id: 'intake', label: 'Project Intake', icon: '▦' },
  { id: 'review', label: 'Review Audit', icon: '▤', needsProject: true },
  { id: 'scope', label: 'ScopeLens', icon: '◇', needsProject: true },
  { id: 'questions', label: 'Questions & Replies', icon: '▱', needsProject: true },
  { id: 'brief', label: 'Brief & Checklist', icon: '☑', needsProject: true },
  { id: 'manual', label: 'Manual Mode', icon: '⊕' },
];

export default function App() {
  const [view, setView] = useState<View>('intake');
  const [request, setRequest] = useState('');
  const [consent, setConsent] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [selections, setSelections] = useState<ScopeLensSelection>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sessionId, setSessionId] = useState(0);
  const [lastReplyDiff, setLastReplyDiff] = useState<ClientReplyDiffSummary | null>(null);

  const pending = useRef<AbortController | null>(null);
  const submitGuard = useRef(false);
  const content = useRef<HTMLElement>(null);

  const preset = SAMPLE_REQUESTS.find((p) => p.requestText === request);
  const requestValidation = validateMapRequestInput(request);
  const valid = requestValidation.ok;
  const byteLength = getMapRequestBodyBytes(request);
  const project = session?.project;
  const draftChanged = !!project && request !== project.originalRequest;
  const readiness = project ? getWorkflowReadinessSummary(project) : null;
  const scopeOverrideCount = Object.values(selections).filter((v) => v.length > 0).length;

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  function navigate(next: View) {
    setView(next);
    requestAnimationFrame(() => {
      content.current?.focus();
      window.scrollTo({ top: 0 });
    });
  }

  function cancelPending() {
    pending.current?.abort();
    pending.current = null;
    submitGuard.current = false;
    setBusy(false);
  }

  function reset() {
    const hasProgress = Boolean(session || request || error || notice);
    if (
      hasProgress &&
      !window.confirm(
        'Reset this session? BriefReady stores drafts and reviews in browser memory only—this removes local drafts, analysis, replies, simulations and consent, and does not delete data already sent to an external provider.'
      )
    ) {
      return;
    }
    cancelPending();
    setRequest('');
    setConsent(false);
    setSession(null);
    setSelections({});
    setLastReplyDiff(null);
    setError('');
    setNotice('');
    setSessionId((n) => n + 1);
    navigate('intake');
  }

  function changeRequest(s: string) {
    cancelPending();
    setRequest(s);
    setConsent(false);
    setError('');
  }

  function replaceAllowed() {
    return (
      !session ||
      window.confirm(
        'Replace the analyzed project? Current review, replies, edits and simulations will be discarded if the new analysis succeeds.'
      )
    );
  }

  function start(mapping: SemanticMappingCandidate, source: string, mode: Mode) {
    const nextProject = evaluateProjectState({
      originalRequest: source,
      mapping: structuredClone(mapping),
      mappingMode: mode === 'manual' ? 'manual' : 'ai',
    });
    setSession({ project: nextProject, mode });
    setSelections({});
    setLastReplyDiff(null);
    setConsent(false);
    setNotice('');
    setError('');
    setSessionId((n) => n + 1);
    navigate('review');
  }

  function offline() {
    if (!preset || busy || submitGuard.current || !replaceAllowed()) return;
    submitGuard.current = true;
    try {
      start(MOCK_MAPPINGS[preset.id], request, 'fixture');
    } catch {
      setError('The local engine could not evaluate this fixture. Your draft has been preserved.');
    } finally {
      submitGuard.current = false;
    }
  }

  function manual(items: ManualSelection[], manualItems: ManualExplicitItemInput[]) {
    if (!valid || busy || submitGuard.current || !replaceAllowed()) return;
    submitGuard.current = true;
    try {
      const mapping = createManualMapping(
        request,
        items.map((item) => ({
          id: item.id,
          actor: item.actor,
          excluded: item.excluded,
          quote: item.quote,
          confidence: item.confidence,
          accessPolicy: item.accessPolicy,
        })),
        manualItems
      );
      start(mapping, request, 'manual');
    } catch {
      setError('The manual mapping could not be evaluated. Your draft has been preserved.');
    } finally {
      submitGuard.current = false;
    }
  }

  async function analyze() {
    if (
      !valid ||
      !consent ||
      !PROVIDER_DISCLOSURE ||
      pending.current ||
      submitGuard.current ||
      !replaceAllowed()
    ) {
      return;
    }
    const source = request;
    const controller = new AbortController();
    pending.current = controller;
    submitGuard.current = true;
    setBusy(true);
    setError('');

    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_REQUEST_TIMEOUT_MS);

    try {
      const result = await submitMapRequest({
        requestText: source,
        consentGiven: consent,
        providerDisclosureConfigured: Boolean(PROVIDER_DISCLOSURE),
        signal: controller.signal,
        isTimedOut: () => timedOut,
      });

      if (pending.current !== controller) return;

      if (!result.ok) {
        if (!result.aborted || result.timedOut) {
          setError(result.message);
        }
        return;
      }

      start(result.mapping, source, 'live');
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) {
        pending.current = null;
        submitGuard.current = false;
        setBusy(false);
      }
    }
  }

  function handleReviewRequirement(
    itemId: string,
    decision: 'human_verified' | 'rejected',
    options?: { status?: RequirementStatus; selectedSpanIndex?: number }
  ) {
    if (!session) return;
    try {
      setSession((prev) =>
        prev
          ? { ...prev, project: reviewRequirementItem(prev.project, itemId, decision, options) }
          : prev
      );
      setSelections({});
      setNotice(
        decision === 'human_verified'
          ? 'Requirement review saved.'
          : 'Requirement candidate rejected and removed from active scope.'
      );
      setError('');
    } catch {
      setError('The engine could not apply that requirement review. No change was saved.');
    }
  }

  function handleReviewCapability(
    capabilityId: CapabilityId,
    actor: ActorType,
    decision: 'human_verified' | 'rejected',
    options?: { selectedSpanIndex?: number }
  ) {
    if (!session) return;
    try {
      setSession((prev) =>
        prev
          ? {
              ...prev,
              project: reviewCapability(prev.project, capabilityId, actor, decision, options),
            }
          : prev
      );
      setSelections({});
      setNotice(
        decision === 'human_verified'
          ? 'Capability review saved.'
          : 'Capability candidate rejected and clarification graph updated.'
      );
      setError('');
    } catch {
      setError('The engine could not apply that capability review. No change was saved.');
    }
  }

  function editBriefField(
    field: EditableBriefField,
    value: string,
    editKind?: 'wording_edit' | 'unverified_fact'
  ) {
    if (!session) return false;
    try {
      setSession((prev) => {
        if (!prev) return prev;
        const nextEdits = { ...prev.project.manualBriefEdits };
        const nextKinds: Partial<Record<EditableBriefField, 'wording_edit' | 'unverified_fact'>> = {};
        for (const [k, rec] of Object.entries(prev.project.manualEditRecords ?? {})) {
          if (rec) nextKinds[k as EditableBriefField] = rec.editKind;
        }
        if (value.trim()) {
          nextEdits[field] = value;
          if (editKind) nextKinds[field] = editKind;
        } else {
          delete nextEdits[field];
          delete nextKinds[field];
        }
        return {
          ...prev,
          project: updateManualBriefEdits(prev.project, nextEdits, nextKinds),
        };
      });
      setNotice(
        value.trim()
          ? 'Draft brief edit saved with unverified provenance.'
          : 'Manual edit removed; verified engine output restored.'
      );
      setError('');
      return true;
    } catch {
      setError('The engine could not apply the brief edit.');
      return false;
    }
  }

  function reply(r: RecordedReply) {
    if (!session) return false;
    try {
      const beforeProject = session.project;
      const nextProject = recordClientReply(beforeProject, r);
      const diff = diffProjectStatesAfterReply(beforeProject, nextProject, r);
      setSession((prev) => (prev ? { ...prev, project: nextProject } : prev));
      setSelections({});
      setLastReplyDiff(diff);
      setNotice('Client reply recorded locally. Inspect the before/after summary and remaining blockers below.');
      setError('');
      return true;
    } catch {
      setError('The engine could not record this reply.');
      return false;
    }
  }

  function conflict(id: string, action: 'keep_original' | 'supersede_with_reply') {
    if (!session) return;
    if (
      !window.confirm(
        action === 'keep_original'
          ? 'Keep the original interpretation and record this conflict resolution?'
          : 'Supersede the original interpretation with the recorded client reply? The original source remains unchanged.'
      )
    ) {
      return;
    }
    try {
      setSession((prev) =>
        prev ? { ...prev, project: resolveConflict(prev.project, id, action) } : prev
      );
      setSelections({});
      setNotice('Conflict resolution recorded. Recheck the updated scope.');
      setError('');
    } catch {
      setError('The engine could not resolve the conflict.');
    }
  }

  const canRetryLive = view === 'intake' && valid && consent && Boolean(PROVIDER_DISCLOSURE) && !busy;

  return (
    <div className="app">
      <a className="skip" href="#main-workspace">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28" fill="none" focusable="false">
              <rect width="32" height="32" rx="8" fill="#191A23" />
              <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" stroke="#2F3242" strokeWidth="1" />
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M6.8 6.8H14.6C17.9 6.8 19.9 8.5 19.9 11.2C19.9 13.1 18.7 14.5 17 15.1C19.3 15.7 20.6 17.4 20.6 19.9C20.6 23 18.4 24.9 14.9 24.9H6.8V6.8ZM10.5 9.9V13.6H14.2C15.5 13.6 16.3 12.9 16.3 11.7C16.3 10.6 15.5 9.9 14.2 9.9H10.5ZM10.5 16.8V21.7H14.6C16.1 21.7 17 20.9 17 19.3C17 17.7 16.1 16.8 14.6 16.8H10.5Z"
                fill="#B9FF66"
              />
              <path d="M17.2 19.4L19.8 22L25.6 14" stroke="#191A23" strokeWidth="5.6" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M17.2 19.4L19.8 22L25.6 14" stroke="#B9FF66" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          BriefReady<span className="brand-period">.</span>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav aria-label="Workspace navigation">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`nav-item ${view === t.id ? 'active' : ''}`}
              aria-current={view === t.id ? 'page' : undefined}
              disabled={t.needsProject && !project}
              onClick={() => navigate(t.id)}
            >
              <span aria-hidden="true">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <strong>See the scope before you build.</strong>
          <p>Evidence first. Human review always. Progress lives in memory only; refreshing clears the session.</p>
          <button type="button" className="button" onClick={reset}>
            Start over
          </button>
        </div>
      </aside>

      <div className="work">
        <header className="topbar">
          <span>
            Workspace <span className="muted">/</span> {tabs.find((t) => t.id === view)?.label}
          </span>
          <div className="toolbar">
            <span className="session-label">
              {session
                ? session.mode === 'fixture'
                  ? 'Offline fixture'
                  : session.mode === 'manual'
                    ? 'Manual session'
                    : 'Live AI session'
                : 'New session'}
            </span>
            <button type="button" className="button" onClick={reset}>
              Reset session
            </button>
          </div>
        </header>

        <main id="main-workspace" ref={content} tabIndex={-1} className="workspace">
          <div role="status" aria-live="polite" className="status-region">
            {notice && (
              <Notice>
                {notice}
                <button type="button" className="link-button" onClick={() => setNotice('')}>
                  Dismiss
                </button>
              </Notice>
            )}
          </div>

          {error && (
            <Notice kind="error">
              <p>{error}</p>
              <div className="toolbar">
                <button type="button" className="link-button" onClick={() => setError('')}>
                  Dismiss
                </button>
                {canRetryLive && (
                  <button type="button" className="button" onClick={() => void analyze()}>
                    Retry AI analysis
                  </button>
                )}
                {view === 'intake' && request.trim() && !busy && (
                  <button type="button" className="button" onClick={() => navigate('manual')}>
                    Use Manual Mode
                  </button>
                )}
              </div>
            </Notice>
          )}

          {draftChanged && (view === 'intake' || view === 'manual') && (
            <Notice kind="warning">
              The intake text differs from your analyzed project. Existing review, replies and brief remain unchanged until a new evaluation succeeds.{' '}
              <button type="button" className="link-button" onClick={() => navigate('review')}>
                Return to analyzed project
              </button>
            </Notice>
          )}

          {project && readiness && view !== 'intake' && view !== 'manual' && (
            <section className="workflow-bar" aria-label="Guided review progress">
              <div className="workflow-summary">
                <span className={`tag ${readiness.readinessState === 'reviewed_draft_no_blockers' ? 'confirmed' : readiness.unresolvedConflicts > 0 ? 'missing' : 'pending'}`}>
                  {readiness.readinessLabel}
                </span>
                <span className="small">
                  Pending reviews: <strong>{readiness.totalPendingReviews}</strong> · Conflicts:{' '}
                  <strong>{readiness.unresolvedConflicts}</strong> · Critical blockers:{' '}
                  <strong>{readiness.blockerCount}</strong> · Open questions:{' '}
                  <strong>{readiness.openQuestionsCount}</strong>
                </span>
              </div>
              <div className="toolbar">
                {view !== 'review' && readiness.totalPendingReviews > 0 && (
                  <button type="button" className="button" onClick={() => navigate('review')}>
                    Finish pending review ({readiness.totalPendingReviews})
                  </button>
                )}
                {view !== 'questions' &&
                  (readiness.unresolvedConflicts > 0 || readiness.openQuestionsCount > 0) && (
                    <button type="button" className="button" onClick={() => navigate('questions')}>
                      {readiness.unresolvedConflicts > 0
                        ? `Resolve conflicts (${readiness.unresolvedConflicts})`
                        : `Prioritized questions (${readiness.openQuestionsCount})`}
                    </button>
                  )}
                {view !== 'brief' && (
                  <button type="button" className="button" onClick={() => navigate('brief')}>
                    Brief readiness →
                  </button>
                )}
              </div>
            </section>
          )}

          {view === 'intake' && (
            <>
              <Heading
                eyebrow="01 / PROJECT INTAKE"
                title="Start with the request."
                subtitle="Turn a client message into an evidence-backed scope, decision map and clarification questions."
              />
              <div className="split intake-grid">
                <Panel title="What did your client ask for?">
                  <label htmlFor="request">Client request</label>
                  <textarea
                    id="request"
                    rows={7}
                    maxLength={MAX_REQUEST_CODE_UNITS}
                    readOnly={busy}
                    value={request}
                    onChange={(e) => changeRequest(e.target.value)}
                    placeholder="Paste the original client request here…"
                  />
                  <div className="item-heading small muted">
                    <span>
                      {request.length.toLocaleString()} / {MAX_REQUEST_CODE_UNITS.toLocaleString()} characters
                      {byteLength > MAX_REQUEST_BODY_BYTES
                        ? ` (${byteLength.toLocaleString()} / ${MAX_REQUEST_BODY_BYTES.toLocaleString()} bytes — over limit)`
                        : ''}
                    </span>
                    <button
                      type="button"
                      className="link-button"
                      disabled={!request || busy}
                      onClick={() => changeRequest('')}
                    >
                      Clear text
                    </button>
                  </div>
                  {request.trim() && !valid && !requestValidation.ok && (
                    <p className="warning-text">{requestValidation.message}</p>
                  )}

                  <h3>Try a sample request</h3>
                  <div className="preset-list">
                    {SAMPLE_REQUESTS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`button preset ${preset?.id === p.id ? 'selected' : ''}`}
                        aria-pressed={preset?.id === p.id}
                        disabled={busy}
                        onClick={() => changeRequest(p.requestText)}
                      >
                        <strong>{p.title}</strong>
                        <small>{p.summary}</small>
                      </button>
                    ))}
                  </div>

                  <Notice>
                    <strong>Privacy &amp; AI consent</strong>
                    {PROVIDER_DISCLOSURE_PARAGRAPHS.map((paragraph, i) => (
                      <p key={i}>{paragraph}</p>
                    ))}
                    <p>
                      <a href={GEMINI_TERMS_URL} target="_blank" rel="noopener noreferrer">
                        Review Google Gemini API Terms
                      </a>
                    </p>
                    <p className="small muted">{ELIGIBILITY_NOTICE}</p>
                    {PROVIDER_DISCLOSURE ? (
                      <p className="small muted">{PROVIDER_DISCLOSURE}</p>
                    ) : (
                      <p className="warning-text">
                        <strong>Live AI unavailable:</strong> the required provider disclosure configuration (
                        <code>VITE_BRIEFREADY_PROVIDER_DISCLOSURE</code>) has not been set by the deployment owner. Use
                        Offline Demo or Manual Mode.
                      </p>
                    )}
                    <label className="checkline">
                      <input
                        type="checkbox"
                        checked={consent}
                        disabled={!PROVIDER_DISCLOSURE || busy}
                        onChange={(e) => setConsent(e.target.checked)}
                      />
                      <span>{CONSENT_CHECKBOX_LABEL}</span>
                    </label>
                  </Notice>

                  <div className="stack actions" aria-busy={busy}>
                    <button
                      type="button"
                      className="primary"
                      disabled={!valid || !consent || !PROVIDER_DISCLOSURE || busy}
                      onClick={() => void analyze()}
                    >
                      {busy ? 'Analyzing with Gemini…' : 'Analyze with AI →'}
                    </button>
                    {busy && (
                      <>
                        <p role="status" className="small muted">
                          Sending your consented request to /api/map-request. Your original text is preserved.
                        </p>
                        <button
                          type="button"
                          className="button"
                          onClick={() => {
                            cancelPending();
                            setNotice('Analysis canceled. Your request is preserved.');
                          }}
                        >
                          Cancel analysis
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="button selected"
                      disabled={!preset || busy}
                      onClick={offline}
                    >
                      Run Offline Demo (sample only)
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={() => navigate('manual')}
                    >
                      Use Manual Mode
                    </button>
                  </div>

                  {!busy && (
                    <div className="intake-guidance">
                      <p className="small">
                        <strong>Which path should I use?</strong>{' '}
                        <strong>Analyze with AI</strong> uses the live server endpoint once consent is checked;{' '}
                        <strong>Offline Demo</strong> evaluates an unmodified sample using local repo fixtures (zero network calls);{' '}
                        <strong>Manual Mode</strong> lets you map any custom request completely offline.
                      </p>
                      {(!valid || !consent || !PROVIDER_DISCLOSURE || !preset) && (
                        <p className="small muted" role="status">
                          {!request.trim()
                            ? 'Enter or select a client request above to enable evaluation.'
                            : !valid
                              ? 'Shorten the request below the length/byte limit to enable AI or Manual evaluation.'
                              : !PROVIDER_DISCLOSURE
                                ? 'Live AI is unavailable in this environment; choose Offline Demo (with an unmodified sample) or Manual Mode.'
                                : !consent
                                  ? 'Check the privacy consent box above for Live AI, or choose Offline Demo / Manual Mode with no consent needed.'
                                  : !preset
                                    ? 'Custom or edited text uses Analyze with AI or Manual Mode (Offline Demo applies only to unmodified sample presets).'
                                    : ''}
                        </p>
                      )}
                    </div>
                  )}

                  <Notice kind="warning">
                    <strong>Session-only memory:</strong> BriefReady does not save drafts, reviews, or briefs to browser storage or a database. Refreshing or closing this tab clears active session state.
                  </Notice>
                  {!project && (
                    <p className="small muted">
                      The review, ScopeLens, questions and brief unlock after a successful local or live evaluation.
                    </p>
                  )}
                  {project && (
                    <button type="button" className="link-button" onClick={() => navigate('review')}>
                      Return to current analyzed project
                    </button>
                  )}
                </Panel>

                <Panel title="Clarity in 3 steps." className="lime-panel">
                  <span className="eyebrow dark-eyebrow">HOW IT WORKS</span>
                  {[
                    ['Review', 'Separate explicit evidence from unclear and missing decisions.'],
                    ['Explore', 'Compare hypothetical workflows with ScopeLens.'],
                    ['Clarify', 'Ask ranked questions and prepare a reviewed project brief.'],
                  ].map(([h, d], i) => (
                    <div className="step" key={h}>
                      <span className="step-number">0{i + 1}</span>
                      <div>
                        <h3>{h}</h3>
                        <p>{d}</p>
                      </div>
                    </div>
                  ))}
                  <div className="principle">
                    AI proposes.
                    <br />
                    People approve.
                  </div>
                  <p>You stay in control. No assumptions become facts.</p>
                </Panel>
              </div>
            </>
          )}

          {view === 'review' && project && (
            <Review
              key={sessionId}
              p={project}
              onReviewRequirement={handleReviewRequirement}
              onReviewCapability={handleReviewCapability}
              onNext={() => navigate('scope')}
              onNavigate={navigate}
            />
          )}
          {view === 'scope' && project && (
            <ScopeLens
              key={sessionId}
              p={project}
              selections={selections}
              setSelections={setSelections}
              onNext={() => navigate('questions')}
            />
          )}
          {view === 'questions' && project && (
            <Questions
              key={sessionId}
              p={project}
              onReply={reply}
              onResolve={conflict}
              onNext={() => navigate('brief')}
              onNavigate={navigate}
              lastReplyDiff={lastReplyDiff}
              onDismissReplyDiff={() => setLastReplyDiff(null)}
              scopeOverrideCount={scopeOverrideCount}
            />
          )}
          {view === 'brief' && project && session && (
            <Brief
              key={sessionId}
              p={project}
              mode={session.mode}
              onEdit={editBriefField}
              onNavigate={navigate}
            />
          )}
          {view === 'manual' && (
            <Manual key={sessionId} request={request} setRequest={changeRequest} onStart={manual} disabled={busy} />
          )}
        </main>
      </div>
    </div>
  );
}

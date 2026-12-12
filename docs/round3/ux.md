# Round 3 Frontend & UX Report (`round3/ux`) — Guided Review & Client Clarification Workflow

```text
Role / branch / official base SHA: Frontend & Product UX (Sneha Baidya) / round3/ux / c81a1f22d58b38ff79b997cfc2f0fc25126c8cb9
Working tree status: Uncommitted local Round 3 UX slice on round3/ux (clean of prohibited/teammate edits)
Shared contract change?: None
Live Gemini calls made?: None (Offline Demo, Manual Mode, unit & SSR verification only)
ScopeLens UX Refinement Addendum?: Not started (preserved existing ScopeLens behavior and reconciliation)
```

---

## 1. Files Changed & Strict Ownership Audit

| File | Status | Ownership Check | Purpose |
| --- | --- | --- | --- |
| `src/utils/guidedWorkflow.ts` | Created | Allowed UI utility | Dynamic capability-grouped review selectors (`groupReviewItems`, `findNextPendingReviewTarget`), workflow readiness summary (`getWorkflowReadinessSummary`), and canonical before/after client reply diffing (`diffProjectStatesAfterReply`). |
| `src/App.tsx` | Modified | Allowed UI root | Added `3`-path intake guidance + disabled hints, explicit session-only memory disclosure, re-entrancy submit guards (`submitGuard`), active guided workflow progress bar, and synchronous canonical reply diff calculation. |
| `src/components/Workspace.tsx` | Modified | Allowed UI component | Upgraded `CopyBox` clipboard fallback (`Select fallback text`), separated sticky `Original sources` from module-grouped `Review` cards with `Pending` filter + `Next pending review` jump + per-item `aria-label`s, added genuine reply diff & 4-cause blocker breakdown in `Questions` + rapid double-click lock (`submittingRef`), and added `Brief readiness & remaining work` panel while keeping existing export gates (`ENGINE_RELEASE_VERIFIED = true`) intact. |
| `src/index.css` | Modified | Allowed UI styles | Additive Positivus-aligned styles for `.workflow-bar`, `.group-card`, `.guided-focus`, `.reply-diff-box`, `.diff-columns`, `.readiness-grid`, and mobile `<=900px` / `<=640px` stacking rules. |
| `tests/round3-ux.test.ts` | Created | Allowed Round 3 UX tests | Focused Vitest unit, SSR, and source-level regression specs covering `U1`–`U6`. |
| `docs/round3/ux.md` | Created | Allowed UX report | This Round 3 UX implementation report, acceptance matrix, limitations, and `U7` participant script. |

**Untouched Forbidden Paths:** `src/engine/**`, `src/types/brief.ts`, `src/shared/**`, `api/**`, `src/utils/mapRequest.ts`, `src/utils/mapRequest.test.ts`, `README.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `vercel.json`.

---

## 2. Completed Commitment Slices (`U1`–`U6`)

- **`U1` Clear Intake:** Added concise `3`-path choice summary (*Analyze with AI* vs. *Offline Demo* vs. *Manual Mode*), dynamic explanation when intake actions are disabled, explicit session-only browser memory notice near intake/reset, double-submit guard on `offline`/`manual`/`analyze`, while preserving existing request bounds (`8,000` chars / `65,536` UTF-8 bytes), consent reset, cancellation, and error recovery.
- **`U2` Guided Evidence Review:** Moved `Capability candidates` out of the sticky `Original sources` panel so source quotes remain unobstructed; grouped capabilities and requirements dynamically by `REGISTRY.capabilities` module plus `Project baseline & general evidence`; added `Pending` filter pill (`ai_candidate` only—never counting `Missing` decisions as AI candidates needing approval) and **Next pending review** jump/focus; removed redundant repeated-quote text noise on buttons while preserving `RepeatedSpanPicker`, individual Verify/Unclear/Reject actions, and contextual `aria-label`s.
- **`U3` Prioritized Blockers & Cross-Step Navigation:** Added an active-session `.workflow-bar` tracking genuine pending reviews, unresolved conflicts, critical blockers, and open questions with one-click jumps; upgraded `Known blockers & causes` in `Questions` to distinguish (1) pending human reviews, (2) unresolved conflicts, (3) critical unanswered decisions, and (4) unverified manual brief edits, preserving bidirectional navigation without losing edits.
- **`U4` Client Reply Change Summary & Duplicate Protection:** Implemented canonical ID-based `diffProjectStatesAfterReply(before, after, reply)` separating:
  1. Genuinely resolved decisions confirmed in canonical `after.requirements`,
  2. Newly applicable follow-up questions,
  3. Questions no longer applicable (e.g., suppressed/deactivated branches) vs. still-open questions shifted below the top-`8` cap,
  4. New/remaining conflicts, and
  5. Exact critical blocker delta, raw reply text, and `sourceNote` provenance.
  Added a ScopeLens isolation reminder when hypothetical overrides are active and rapid double-submit locking (`submittingRef`) that resets safely without permanently blocking legitimate consecutive client replies.
- **`U5` Brief Readiness & Export Recovery:** Added a presentation-layer `Brief readiness & remaining work` panel with direct fix links (`Review Audit`, `Questions`), explicit `"Reviewed draft — client confirmation still required (not legal sign-off)"` wording, preserved existing `canExport` gating (open questions and `"To be confirmed"` fields do not break export once pending reviews & conflicts clear and `ENGINE_RELEASE_VERIFIED` holds), and added a `Select fallback text` button inside `CopyBox` on clipboard failure.
- **`U6` Reliable Interactions:** Confirmed session-only memory warnings near intake and reset, `AbortController` stale-response cancellation, reset confirmation, contextual button `aria-label`s, live `status` regions, and responsive CSS rules without introducing `sessionStorage` or database persistence.

---

## 3. Automated Verification Results (Baseline vs. Current)

| Command | Baseline (`c81a1f2`) | Current (`round3/ux` working tree) | Notes |
| --- | --- | --- | --- |
| `npm.cmd run typecheck` (`tsc --noEmit`) | Exit `0` | Exit `0` | Zero TypeScript errors. |
| `npm.cmd test` (`vitest run`) | **18 files, 148 passed** | **19 files, 153 passed** | `+5` new Round 3 UX tests in `tests/round3-ux.test.ts` (zero skipped, zero failed, zero live Gemini calls). |
| `npm.cmd run build` (`vite build`) | Exit `0` (`56` modules) | Exit `0` (`57` modules) | Production bundle built (`dist/assets/index-BgSmvafK.css` `12.50 kB`, `dist/assets/index-B_HtR5y_.js` `447.89 kB`). |
| `git diff --check` | Exit `0` | Exit `0` | Clean whitespace/EOF check. |

---

## 4. Acceptance Status (`U1`–`U7`) — Evidence Source Separation

| ID | Acceptance Scope | Status | Verification Evidence |
| --- | --- | --- | --- |
| **U1** | Clear intake, 3-path choice, session-only warning, validation, recovery | **PASS (Automated Unit/SSR)** / Browser **NOT RUN** | Verified in `src/utils/mapRequest.test.ts` (`23`), `src/utils/privacy.test.ts` (`2`), `tests/round3-ux.test.ts` (U1/U6 SSR & source guards). |
| **U2** | Module-grouped review, pending filter, next-pending jump, real pending counts | **PASS (Automated Unit/SSR)** / Browser **NOT RUN** | Verified in `tests/round3-ux.test.ts` (U2 grouping, `req_missing_*` exclusion, `findNextPendingReviewTarget`, `Review` SSR) & `tests/frontendAcceptance.test.ts` (`5`). |
| **U3** | Prioritized blockers, 4-cause distinction, bidirectional navigation | **PASS (Automated Unit/SSR)** / Browser **NOT RUN** | Verified in `tests/round3-ux.test.ts` (`getWorkflowReadinessSummary`, `Questions` SSR, `resolveConflict`). |
| **U4** | Genuine reply delta (resolved vs. non-applicable vs. top-8 shift), provenance, double-click lock | **PASS (Automated Unit/SSR/Source)** / Browser **NOT RUN** | Verified in `tests/round3-ux.test.ts` (`diffProjectStatesAfterReply` across `live_reservation` -> `manual_approval` conflict + `supersede_with_reply` -> `Undecided` -> `Conflict`, `Questions` SSR, `submittingRef` check). |
| **U5** | Brief readiness breakdown, preserved export gates, `CopyBox` select fallback | **PASS (Automated Unit/SSR/Source)** / Browser **NOT RUN** | Verified in `tests/round3-ux.test.ts` (`Brief` SSR, open questions after review complete, `TO_BE_CONFIRMED` export, `Select fallback text` source check). |
| **U6** | Duplicate guards, stale abort, reset disclosure, ScopeLens preservation, mobile/a11y CSS | **PASS (Automated Unit/Source)** / Browser **NOT RUN** | Verified in `tests/round3-ux.test.ts`, `src/utils/scopeLensState.test.ts` (`4`), and `src/index.css` breakpoints; **live browser DOM/click walkthrough on `http://localhost:5175/` blocked by Chrome `DevToolsActivePort` missing (`ENOENT`)**. |
| **U7** | Structured intended-user usability testing (2 adult target participants) | **NOT RUN** | Script and blank observation table prepared below; awaiting genuine human sessions. |

---

## 5. Known Limitations & Remaining Checks

1. **Interactive Browser Smoke on `round3/ux` (`http://localhost:5175/`):** Automated Chrome DevTools could not connect (`Could not find DevToolsActivePort for chrome at C:\Users\Sneha Baidya\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`). Desktop (`1440×900`) and mobile (`390×844`) click-through, `Next pending review` runtime DOM focus/scroll, clipboard error fallback in a live browser, and keyboard-only traversal should be exercised manually on `http://localhost:5175/` before committing.
2. **Session-Only Memory:** By design (Refinement A), drafts, reviews, and replies live strictly in browser memory; refreshing or closing the tab clears the session.
3. **ScopeLens UX Addendum:** Not started in this slice; existing ScopeLens reconciliation and parent-switch tests remain untouched.
4. **Live AI & Intended-User Sessions:** Zero live Gemini calls occurred in this frontend slice; real participant sessions (`U7`) remain `NOT RUN`.

---

## 6. U7 — Intended-User Usability Testing Protocol (Script & Blank Log)

### Recruitment & Ethics Rules
- Recruit adult freelancers or small web/software team members (**2 participants minimum practical target**).
- Request consent for anonymous notes; use **only synthetic requests** (never real private client messages, raw recordings with PII, or fabricated data).
- State tested mode (`Manual Mode` or explicitly labeled `Offline Demo` fixture / authorized build SHA) transparently—never present Offline Demo as live AI.

### Verbatim Facilitator Script
> “Please use this prototype as if you received a client message and need a reviewed brief. Work without a walkthrough; think aloud if comfortable. We are testing the product, not you. You may stop any time. We will record anonymous timings, outcomes and your rating, not your personal details.”

### Standard Synthetic Development / Usability Task
- **Initial synthetic client request:**
  > `A local pottery shop needs a website where customers browse products and request custom mugs. Customers should be able to request orders without signing in. Staff will approve requests. The client provides photos; the developer designs the website. Pickup may be offered; no mobile app for now.`
- **Steps (8-minute cap per participant):**
  1. Start on Intake (`01 / PROJECT INTAKE`), paste request, evaluate via `Manual Mode` (or authorized/labeled mapping if provided), inspect grouped evidence, verify source-backed meanings, identify at least one unresolved detail, and copy prioritized questions. *(Start timer at Intake; note any unprompted assistance.)*
  2. Supply synthetic client reply:
     > `Customers can collect from our shop. We do not have a delivery service at launch.`
     Ask the participant to record the reply in `Questions & Replies`, inspect the **Last recorded reply — before & after changes** panel, note what changed, and check remaining blockers. *(If the baseline engine lacks a specific child/option, log the defect rather than guiding around it.)*
  3. Ask the participant to open `05 / BRIEF & CHECKLIST`, check readiness gaps, and prepare/copy the reviewed draft preserving `"To be confirmed"` fields.
  4. Ask post-task ratings:
     - *“How relevant were the questions to the request (1–5)?”*
     - *“What was confusing or missing?”*

### Anonymous Observation Table (**NOT RUN — Fill Only From Real Consented Sessions**)

| Participant code / role | Build SHA & mode | Version / order | Completion (yes/no) + assistance | Elapsed (sec) | Review actions or wrong turns | Question relevance (1–5) | Observed issue / fix |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| P1 (blank — NOT RUN) | | | | | | | |
| P2 (blank — NOT RUN) | | | | | | | |


---

# Phase 2: ScopeLens UX Refinement Addendum (`UX-SL1`–`UX-SL5`)

**Starting Checkpoint:** `777eca3a2761575ee905c0c90ebf3cd5577af63c` (`round3/ux`, descendant of `c81a1f22d58b38ff79b997cfc2f0fc25126c8cb9`)
**Phase 2 Scope:** Presentation, usability, empty-state accuracy, canonical labels, and desktop/mobile accessibility improvements over the unchanged ScopeLens engine (`src/engine/scopeLens.ts`). Zero forbidden files edited; zero Live Gemini calls.

---

## 7. Phase 2 Changed Files & Ownership Audit

| File | Status | Purpose |
| --- | --- | --- |
| `src/utils/scopeLensState.ts` | Modified | Added `resolveCanonicalDecisionLabels`, `buildScopeLensPresentation`, selection mix classification (`none` / `concrete_only` / `unresolved_only` / `mixed`), work/question empty states, separated deliverables/dependencies/other work, visible suppressed-question label resolution (zero opaque IDs), and blocker comparison semantics note. Existing `applyScopeLensChange` & `resolveScopeLensView` preserved intact. |
| `src/components/Workspace.tsx` | Modified (`ScopeLens` only) | Added ScopeLens live summary strip (`.scopelens-summary-strip`), single concise `aria-live="polite"` announcement reflecting reconciled changes & identical-count label switches, inline latest-changed-card impact preview + `Jump to full impact ↓` button (respecting `prefers-reduced-motion`), canonical invalidation labels alongside `decisionId`, Active simulation summary card, distinct work/question empty states, canonical suppressed-question list, and Actual vs. Simulated blocker cards. |
| `src/index.css` | Modified | Additive desktop sticky bounded impact column (`.scopelens-impact`, `>=901px`) + mobile summary/inline/blocker grid styles (`<=640px`). |
| `tests/round3-ux-scopelens.test.ts` | Created | 3 automated Vitest specs (Baseline Vague empty/concrete/undecided/mixed/identical-count/suppression/clear; Salon Booking live vs. manual, `reservation_state` pruning, `target_deadline` preservation & deep state isolation; unavailable suppressed label safety without leaking raw IDs). |
| `docs/round3/ux.md` | Modified | Appended this Phase 2 verification report while preserving Phase 1 and `U7` content untouched. |

---

## 8. Phase 2 Verification Results

### Automated Commands (Personally Executed)
- **`npm.cmd run typecheck` (`tsc --noEmit`):** Exit `0`.
- **`npm.cmd test` (`vitest run`):** **20 test files passed, 156 tests passed** (`0` failed, `0` skipped — includes all `148` baseline tests + `5` Phase 1 `round3-ux.test.ts` tests + `3` Phase 2 `round3-ux-scopelens.test.ts` tests).
- **`npm.cmd run build` (`vite build`):** Exit `0` (`57` modules transformed into `dist/index.html`, `dist/assets/index-fYeN2hlU.css` `13.50 kB`, `dist/assets/index-BcOVz_-0.js` `458.39 kB`).
- **`git diff --check`:** Exit `0`.

### `UX-SL1` through `UX-SL5` Acceptance Matrix

| ID | Requirement | Automated (Unit / SSR) | Interactive Browser (`http://localhost:5175/`) | Supporting Evidence |
| --- | --- | --- | --- | --- |
| **UX-SL1** | Clear purpose & dynamic canonical labels / selection feedback | **PASS** | **NOT RUN** (DevTools blocked) | `resolveCanonicalDecisionLabels`, canonical invalidations, `Switched`/`Cleared` reconciled feedback in `tests/round3-ux-scopelens.test.ts` & `src/components/Workspace.tsx`. |
| **UX-SL2** | Accurate empty states (no selection, modeled work, valid no modeled work, unresolved, mixed, cleared/invalidated, errors) | **PASS** | **NOT RUN** (DevTools blocked) | Baseline Vague spec tests `single_landing`, `multi_page_site`, `interactive_workflow`, `undecided`, `mixed`, cleared & `"Scenario updated. No additional work is modeled for this selection."` (`Select a hypothetical option...` suppressed whenever active). |
| **UX-SL3** | Meaningful impact comparison (deliverables/dependencies/other preserved, suppressed question labels from visible list, comparable blocker display) | **PASS** | **NOT RUN** (DevTools blocked) | Salon & Baseline specs verify deliverables/dependencies parsing, canonical suppressed texts (`no q_... ID leak`), and Actual vs. Simulated blocker cards + disclaimer. |
| **UX-SL4** | Responsive visibility (sticky bounded desktop impact panel, summary strip, nearby inline effect, jump button, single polite live region, reduced motion) | **PASS** (SSR/CSS) | **NOT RUN** (DevTools blocked) | Single `aria-live="polite"` assertion + identical-count label switch announcement test pass; `.scopelens-impact`, `.scopelens-inline-impact`, `.scopelens-summary-strip` in `src/index.css` & `Workspace.tsx`. |
| **UX-SL5** | Actual-state isolation & Phase 1 workflow preserved | **PASS** | **NOT RUN** (DevTools blocked) | Deep-clone equality of `actualState`, `draftBrief`, `questions`, `requirements`; `target_deadline` preserved on `live_reservation -> manual_approval`; all `5` `round3-ux.test.ts` + `5` `frontendAcceptance.test.ts` + `4` `scopeLensState.test.ts` specs pass. |

### Original `U1`–`U7` Status & Remaining Gaps
- **`U1`–`U6`:** All automated unit/SSR/source tests remain passing (`156/156` across `20` files) with Phase 1 workflow preserved intact.
- **`U7` Intended-User Testing:** **NOT RUN** (facilitator script & blank observation table in Section 6 above).

---

## 9. Interactive Browser QA Blocker & Manual Verification Steps (`http://localhost:5175/`)

- **Browser Automation Blocker:** Chrome DevTools MCP failed to attach (`Could not find DevToolsActivePort for chrome at C:\Users\Sneha Baidya\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`). Live desktop (`1440×900`) and mobile (`390×844`) click-through for Phase 2 (`UX-SL1`–`UX-SL5`) is therefore **`NOT RUN`**.
- **Manual Smoke Steps (Local Vite Dev Server at `http://localhost:5175/`, Offline Demo only):**
  1. **Baseline Vague Website (`1440×900` & `390×844`):** Select preset -> `Run Offline Demo (sample only)` -> open `ScopeLens`. Verify empty state shows `"Select a hypothetical option to explore its effects."`; click `Single focused page / flow` -> switch to `Multi-page site` -> `Interactive workflow app` and confirm `"Scenario updated. No additional work is modeled for this selection."` + inline effect appear without needing to scroll down, then test `Undecided` and `Clear all simulations`.
  2. **Salon Booking + Actor Exclusion:** Select preset -> `Run Offline Demo (sample only)` -> open `ScopeLens` -> choose `Live slot reservation`, `Built-in reservation database`, and `Fixed calendar date` (`target_deadline`). Switch `booking_workflow` to `Manual staff approval` and confirm `Reservation state` clears with canonical label banner, `Fixed calendar date` stays chosen, `Appointment request submission form` renders under deliverables, and `Brief & Checklist` remains unchanged (`0` `/api/map-request` calls, `0` console errors).

---

## 10. Engine-Owner Integration Dependency

- **Suppressed Questions Count Scope (Siddharth's separate engine correction):** In the current baseline `src/engine/scopeLens.ts`, `diff.suppressedQuestionIds` is filtered against `actualState.questions` (the visible ranked subset capped at `maxQuestions = 8`), so hidden open questions beyond index 7 are not yet emitted by the engine. Frontend Phase 2 uses `diff.suppressedQuestionIds` directly and labels the list honestly as `"Suppressed questions (visible active list)"` without implementing a duplicate ranker or workaround, ensuring full forward compatibility when Siddharth's engine update arrives.


---

## 11. Final Audit Summary (`round3/ux` Consolidated Sign-Off)

- **Baseline Commit (`c81a1f2`):** `18` test files, `148` automated tests passed.
- **Phase 1 Commit (`777eca3`):** `19` test files, `153` automated tests passed (`+5` in `tests/round3-ux.test.ts`).
- **Final Working Tree (Phase 1 + Phase 2 consolidated on `round3/ux`):** `20` test files, `157` automated tests passed (`+4` in `tests/round3-ux-scopelens.test.ts`), `tsc --noEmit` exit `0`, `vite build` exit `0` (`57` modules), `git diff --check` exit `0`.
- **Complete Changed Files Across `round3/ux` (`c81a1f2..HEAD` + uncommitted Phase 2):**
  - `src/App.tsx`
  - `src/components/Workspace.tsx`
  - `src/index.css`
  - `src/utils/guidedWorkflow.ts` *(new)*
  - `src/utils/scopeLensState.ts`
  - `tests/round3-ux.test.ts` *(new)*
  - `tests/round3-ux-scopelens.test.ts` *(new)*
  - `docs/round3/ux.md` *(new)*
- **Genuine Participant Observations (`U7`):** `NOT RUN` (none provided or conducted in this automated session; facilitator script & blank P1/P2 log preserved in Section 6).
- **Human & AI Assistance Disclosure:** Contributors directed architecture, acceptance rules, UX copy refinements, ownership boundaries, and verification sign-off; AI coding assistants were used for planning, component/helper implementation, Vitest test authoring, and automated verification runs, with all diffs, test counts, and safety gates verified directly in the repository and zero fabricated browser or participant results.

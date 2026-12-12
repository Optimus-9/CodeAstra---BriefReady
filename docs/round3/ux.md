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

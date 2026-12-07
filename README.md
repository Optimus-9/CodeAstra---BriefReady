# BriefReady — See the Scope Before You Build

> **CodeAstra Round 2 Submission** — **AI understands intent. Our deterministic engine reasons about scope. Humans approve.**

BriefReady turns messy, ambiguous client project requests into evidence-backed deliverables checklists, explicit constraints & exclusions, prioritized clarification questions, and non-mutating **ScopeLens** what-if simulations — with zero silent invention.

---

## Live Deployment & Judge Demo Link

- **Deployment / Demo URL:** *Pending final judge-verified deployment (awaiting ScopeLens UI fix, `ENGINE_RELEASE_VERIFIED` release sign-off, and coordinated Vercel deployment from the verified release candidate).*

---

## Core Thesis & Round 2 Improvements

Freelance and agency discovery fails when an LLM quietly fills in missing decisions — turning *"modern website"* into five unrequested pages, *"request appointments"* into live calendar locking, or client-supplied assets into developer tasks.

BriefReady separates **untrusted semantic extraction** from **deterministic scope reasoning**, adding three core Round 2 capabilities:

1. **Context-Aware Deterministic Decision Graph ([`src/engine/registry.json`](src/engine/registry.json), [`src/engine/decisionValidator.ts`](src/engine/decisionValidator.ts), [`src/engine/graphEngine.ts`](src/engine/graphEngine.ts)):**
   Reasons across **8 curated capability modules** (`display_catalog`, `capture`, `booking`, `orders`, `payments`, `access`, `admin`, `content`) plus **4 baseline project decisions**, handling actor-scoped exclusions (e.g., `No customer accounts` suppresses `customer_authentication` while keeping `staff_authentication` open), conditional parent-child branching, merge-group deduplication, and review-order-independent fixpoint activation.
2. **Non-Mutating ScopeLens Simulation ([`src/engine/scopeLens.ts`](src/engine/scopeLens.ts)):**
   Lets builders compare architectural branches (such as `manual_approval` vs. `live_reservation` vs. `hybrid`) over deep-cloned state. Uses `reconcileScopeLens` for order-independent validation against the final converged graph, pruning newly inactive descendants while preserving unrelated baseline choices and keeping confirmed project state untouched.
3. **Adaptive Clarification Questions & Known Blockers ([`src/engine/questionRanker.ts`](src/engine/questionRanker.ts), [`src/engine/briefBuilder.ts`](src/engine/briefBuilder.ts)):**
   Dynamically ranks follow-up questions as replies are recorded, detects contradictory replies as unresolved `ConflictFlag` items rather than silently overwriting facts, tracks unresolved critical dependencies via `KnownBlockersSummary`, and strictly isolates builder deliverables, explicit exclusions, and client dependencies.

---

## Architecture & Safety Invariants

- **Immutable Original Request:** `originalRequest` is preserved verbatim and never overwritten by AI guesses, human edits, replies, or ScopeLens simulations.
- **Verbatim Substring Verification ([`src/engine/quoteVerifier.ts`](src/engine/quoteVerifier.ts)):** Every AI-extracted capability, item, and vague term must pass exact substring matching (`sourceText.slice(start, end) === quote`). LLM character offsets are never trusted; unverified quotes are downgraded as `unverified_quote` and blocked from confirmed scope, while repeated matches require explicit span disambiguation (`ambiguous_evidence`).
- **Human-Review Gate:** AI candidates (`ai_candidate`), rejected items, and unverified manual brief edits (`user_edited_unverified`) never enter confirmed deliverables checklist output. Unresolved brief fields render literally as **`"To be confirmed"`**, and export remains disabled while `ENGINE_RELEASE_VERIFIED === false` ([`src/components/Workspace.tsx`](src/components/Workspace.tsx)).
- **Offline Manual Mode:** [`createManualMapping`](src/engine/graphEngine.ts) and local fixture presets ([`src/data/mockMappings.ts`](src/data/mockMappings.ts)) run the complete reasoning engine in-browser with zero network calls.
- **Non-Mutating ScopeLens:** `reconcileScopeLens` and `simulateScopeLens` execute strictly on deep clones in memory with zero confirmed-state mutation and zero API calls.
- **Server-Held Gemini Key:** `GEMINI_API_KEY` stays strictly server-side inside [`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts) behind Vercel serverless endpoint [`api/map-request.ts`](api/map-request.ts) and is never bundled into frontend code.

### 8-Module Capability Graph Overview

| Module ID | Scope Covered | Key Decisions / Branching |
|---|---|---|
| `display_catalog` | Pages, sitemap, page count, listings, visual direction | `catalog_scope`, `visual_references` |
| `capture` | Contact/lead forms, fields, destination, confirmation | `capture_fields`, `capture_destination`, `capture_confirmation` |
| `booking` | Appointment requests, live reservations, hybrid approval, deposits | `booking_workflow` (`manual_approval` \| `live_reservation` \| `hybrid` \| `other` \| `undecided`), `booking_deposit` |
| `orders` | Cart vs. direct orders, delivery vs. pickup, status updates | `order_workflow`, `order_fulfillment`, `order_status_updates` |
| `payments` | Online checkout vs. offline/invoice, gateway, refund policy | `payment_requirement`, `payment_gateway`, `refund_cancellation_policy` |
| `access` | Actor-scoped authentication (`customer` vs. `staff`/`admin`) | `customer_authentication`, `staff_authentication` |
| `admin` | Staff roles, operational handling queues/dashboards | `admin_roles_permissions`, `admin_operational_handling` |
| `content` | Client vs. builder copy/assets, hosting/domain, editing ownership | `content_copy_source`, `content_visual_assets`, `hosting_and_domain`, `ongoing_editing_ownership` |

---

## Tech Stack, APIs, Models & Libraries

- **Frontend:** React (`^19.3.1`), TypeScript (`^5.7.3`), Vite (`^6.4.6`)
- **Schema Validation:** Zod (`^3.24.2`, strict canonical schema in [`src/shared/mappingSchema.ts`](src/shared/mappingSchema.ts))
- **Testing:** Vitest (`^3.0.9`)
- **Serverless Proxy:** Vercel Web Standard function `POST /api/map-request` configured via [`vercel.json`](vercel.json)
- **LLM Integration:** Google Gemini free-tier model **`gemini-3.1-flash-lite`** via [`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts) (structured JSON output, single call per consented analyze request)

---

## Local Setup & Verification Status

### Commands

```bash
npm ci              # Install exact dependencies from package-lock.json
npm run typecheck   # TypeScript typecheck (tsc --noEmit)
npm test            # Full Vitest suite (engine + API proxy + frontend helpers)
npm run build       # Production Vite bundle (dist/)
npm run dev         # Local Vite dev server (http://localhost:5173/)
```

### Verified Offline Results (on `release/round2-candidate`, `bcf9fee`)

- **`npm ci`:** Exited `0`
- **`npm run typecheck` (`tsc --noEmit`):** Exited `0` (0 errors)
- **`npm test` (`vitest run`):** Exited `0` — **144 automated tests passed across 17 suites** (`tests/`, `api/_tests/`, and `src/**/*.test.ts`)
- **`npm run build` (`vite build`):** Exited `0` (`dist/` bundle built cleanly)
- **Live Latency / Token Cost / Held-Out Accuracy Benchmarks:** Not yet measured against a deployed live `/api/map-request` endpoint; unmeasured metrics are intentionally omitted.

### Integrated Local Browser QA Status (`http://localhost:5173/`, Desktop `1440x900` & Mobile `390x844`)

Executed via Chrome DevTools against the local Vite dev server in offline mode:

- **Passed:** Offline Manual Mode (`Build a salon website...` with zero network calls, human review controls, open `booking_workflow` before reply), local client replies updating adaptive follow-up questions & Known Blockers, actual confirmed brief/deliverables/blockers remaining non-mutated during ScopeLens simulation, unreviewed items excluded from deliverables, `"To be confirmed"` fallback rendering, unverified inline edit warnings without resolving blockers, `ENGINE_RELEASE_VERIFIED === false` export gate enforcement, zero horizontal overflow across `1440x900` & `390x844`, visible keyboard `Tab` focus rings, and zero uncaught page errors.
- **Open Defects / Blocked Items Held Behind `ENGINE_RELEASE_VERIFIED = false`:**
  1. **ScopeLens Child-Invalidation UI Bug (Desktop & Mobile):** Switching `booking_workflow` from `live_reservation` (with `reservation_state` selected) back to `manual_approval` prunes `reservation_state` in state cleanly, but the `"Potential additional work"` panel displays a stale incompatibility alert until a view change or subsequent update re-renders it.
  2. **Local Vite Live AI Fallback & Raw Export Text:** Live `/api/map-request` fallback testing stayed gated on local Vite while `VITE_BRIEFREADY_PROVIDER_DISCLOSURE` is unset, and copying/inspecting raw Markdown/Plain-text export output stays disabled while `ENGINE_RELEASE_VERIFIED === false`.
  3. **Minor UI Polish:** Initial `GET /favicon.ico` 404 console error, disabled `Run Offline Demo` button retaining enabled-looking green styling when intake is empty, Review Audit sticky source card clipping the 3rd capability item inside its scroll fold at initial desktop scroll position, and duplicate button labels across cards without distinguishing `aria-label` attributes.

---

## Privacy, Free-Tier & AI Assistance Disclosures

- **Privacy & Synthetic Input Only ([`src/utils/privacy.ts`](src/utils/privacy.ts)):** AI analysis sends requests to Google's Gemini free-tier API, where Google may process submitted requests and responses to improve services and via human reviewers. Only synthetic or appropriately redacted requests should be entered — never PII, confidential client data, or credentials.
- **Explicit Opt-In Consent & Regional Eligibility:** The consent checkbox defaults to **unchecked** (`false`), stays disabled unless `VITE_BRIEFREADY_PROVIDER_DISCLOSURE` is configured by the deployment owner, and discloses free-tier eligibility (intended for eligible adults in supported regions including India, and not intended for users in the EEA, Switzerland, or the UK).
- **Offline No-AI Path:** **Manual Mode** evaluates requests purely locally with zero network requests.
- **AI Coding Assistance Disclosure:** Contributors used AI coding assistants as engineering aids for drafting, refactoring, test authoring, and interactive QA inspection; all contracts, deterministic engine rules, safety boundaries, and automated verification outputs were reviewed and verified directly by the team.

---

## Team Contributions

- **Siddharth Nigam** — Deterministic reasoning engine ([`src/engine/`](src/engine/)), canonical 8-module capability & decision registry ([`src/engine/registry.json`](src/engine/registry.json)), frozen engine types ([`src/types/brief.ts`](src/types/brief.ts)), non-mutating ScopeLens & `reconcileScopeLens` API, Vitest regression suite, and release-candidate QA verification.
- **Sushovan Baksi** — Serverless AI mapping proxy ([`api/map-request.ts`](api/map-request.ts)), strict canonical Zod schema ([`src/shared/mappingSchema.ts`](src/shared/mappingSchema.ts)), `gemini-3.1-flash-lite` adapter ([`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts)), request/privacy/rate/error safeguards, and live provider harness/deployment configuration.
- **Sneha Baidya** — React workspace UI ([`src/App.tsx`](src/App.tsx), [`src/components/Workspace.tsx`](src/components/Workspace.tsx)), privacy & consent disclosure flow, interactive human-review cards, ScopeLens controls integration, Manual Mode builder, and copy/export safety gating.

---

## Known Limitations

- **Session-Local Persistence Only:** BriefReady uses in-memory session state with no database or user accounts.
- **Curated 8-Module Scope:** Domain requests outside the 8 MVP modules stay surfaced strictly as review-only `unmappedCandidates` and never become builder deliverables automatically.
- **Blocker Status Is Not Sign-Off Proof:** `"No known critical blockers (human review still required)"` indicates zero open `Blocker` decisions or unresolved conflicts in the active graph — human sign-off and client confirmation are always mandatory.

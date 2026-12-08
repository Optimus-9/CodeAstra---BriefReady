# BriefReady — See the Scope Before You Build

> **CodeAstra Round 2 Submission** — **AI understands intent. Our deterministic engine reasons about scope. Humans approve.**

BriefReady turns messy, ambiguous client project requests into evidence-backed deliverables checklists, explicit constraints & exclusions, prioritized clarification questions, and non-mutating **ScopeLens** what-if simulations — with zero silent invention.

---

## Live Deployment & Judge Demo Link

- **Public Production URL:** https://briefready-teal.vercel.app/ (`dpl_GFwWUTnUcvu8Ps6vumA34oMswLN7`, deployed from verified application source [`dcc6d60`](https://github.com/Optimus-9/CodeAstra---BriefReady/commit/dcc6d603c74cd8c5be991272747121709642d97b) / `8ada7d78aa402270528dbd2d741f002942f18533`)
- **Public Repository:** https://github.com/Optimus-9/CodeAstra---BriefReady (**Public** on GitHub, `main` branch)
- **Access & Protection Model:** Configured with Vercel **Standard Protection** (`all_except_custom_domains`): the assigned production domain `https://briefready-teal.vercel.app/` is anonymously accessible (`HTTP 200`) with zero login required, while all historical Preview deployments and per-deployment URLs (such as `https://briefready-3rujzazcj-optimus-9.vercel.app/`, `https://briefready-fu5vclz7g-optimus-9.vercel.app/`, and `https://briefready-optimus-9.vercel.app/`) remain protected behind Vercel Authentication (`HTTP 302`).
- **Live AI Scope & International Access:** **Analyze with AI** (`/api/map-request`) uses server-only free-tier Gemini credentials (`gemini-3.5-flash-lite`) protected by Vercel WAF rules (`5 req / 60s` per IP rate limit, **India (`IN`) allowlist** on `/api/map-request` for this Indian national hackathon, and same-origin `POST` request filtering). The web workspace, **Offline Demo**, and **Manual Mode** remain accessible internationally with zero AI calls.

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
- **Human-Review Gate:** AI candidates (`ai_candidate`), rejected items, and unverified manual brief edits (`user_edited_unverified`) never enter confirmed deliverables checklist output. Unresolved brief fields render literally as **`"To be confirmed"`**, and with **`ENGINE_RELEASE_VERIFIED = true`** enabled after coordinated team acceptance ([`src/components/Workspace.tsx`](src/components/Workspace.tsx)), export unlocks only when all pending capabilities, confirmed requirements, and conflicts are resolved.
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
- **LLM Integration:** Google Gemini free-tier model **`gemini-3.5-flash-lite`** via [`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts) (V3 registry-grounded structured JSON prompt in [`api/_lib/prompt.ts`](api/_lib/prompt.ts), 22s provider timeout, 30s client/function limits, 4096 max output tokens, `MINIMAL` thinking mode, zero automatic retries — single call per consented request)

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

### Verified Offline Results (on `release/round2-final`)

- **`npm run typecheck` (`tsc --noEmit`):** Exited `0` (0 errors)
- **`npm test` (`vitest run`):** Exited `0` — **148 automated tests passed across 18 suites** (`tests/`, `api/_tests/`, `src/**/*.test.ts`, including native Node ESM startup regression [`api/_tests/_nativeNodeEsm.test.ts`](api/_tests/_nativeNodeEsm.test.ts))
- **`npm run build` (`vite build`):** Exited `0` (`dist/` production bundle built cleanly)
- **`git diff --check`:** Exited `0`
- **Live Latency, Token Usage & Accuracy Disclosure:** In pre-merge hosted testing on Vercel, **one protected Vercel `/api/map-request` generation succeeded (HTTP 200, function duration `6378 ms`)**. A single hosted HTTP 200 does **not** establish comprehensive live reliability, latency bounds, or held-out extraction accuracy; notably, that live response **exposed an unsupported `manual_approval` interpretation**, reinforcing why deterministic engine validation and mandatory human review are non-negotiable. Zero comprehensive benchmark or live accuracy metrics are claimed.

### Integrated Local Browser QA Status (`http://localhost:5173/`, Offline Mode)

Executed via Chrome DevTools against the local Vite dev server (`0` `/api/map-request` calls, `0` uncaught JS/page errors):

- **Release-Gate & Core Offline Workflow (`ENGINE_RELEASE_VERIFIED = true`):**
  1. Empty-intake `"Run Offline Demo (sample only)"` button renders with muted disabled styling.
  2. Offline Manual Mode (`Build a salon website where customers can request appointments. No customer accounts.`), capability/item review controls, local client replies updating adaptive follow-ups & Known Blockers, unresolved `"To be confirmed"` fields, and unverified inline edit provenance.
  3. **ScopeLens 4-step regression (Desktop `1440x900` & Mobile `390x844`):** switching `booking_workflow` from `live_reservation` (with `reservation_state = managed_db`) back to `manual_approval` prunes `reservation_state` cleanly via `reconcileScopeLens`, preserves unrelated compatible selections (`target_deadline`), updates **`"Potential additional work"` immediately** with `manual_approval` deliverables and zero stale incompatibility errors, surfaces genuine policy and multi-select incompatibility errors, and leaves confirmed scope/brief/blockers 100% immutable.
  4. **Plain-text & Markdown Export Verification (`1440x900`, `0` console errors):** Verified `"Copy reviewed brief"` stays disabled while pending reviews remain (`Pending AI requirements: 4 · Pending capabilities: 3`), unlocks once reviews complete (`Reviewed draft — client sign-off still required.`), and confirmed via both **Markdown** and **Plain-text** clipboard outputs:
     - Confirmed-only deliverables (approved items included; rejected `"Extra catalog gallery"` and unquoted unreviewed `"Client supplies salon photos"` excluded).
     - Exclusions (`"No customer accounts."`) and client dependencies (`"To be confirmed"`) kept in separate sections.
     - Unresolved fields literally rendered as `"To be confirmed"`.
     - Inline `Timeline & Deadline` factual edit (`"Target launch: December 20, 2026"`) preserved explicit `user_edited_unverified` / `unverified_fact` warnings and `Verified baseline: To be confirmed` without resolving the deadline blocker.
     - Zero hypothetical ScopeLens deliverables or dependencies leaked into either export format.
- **Public Production Release Verification (`dpl_GFwWUTnUcvu8Ps6vumA34oMswLN7`, `https://briefready-teal.vercel.app/`):**
  1. Verified anonymous `HTTP 200` on `https://briefready-teal.vercel.app/`, `HTTP 302` Vercel Authentication gates on historical/per-deployment URLs (`briefready-3rujzazcj-optimus-9.vercel.app`, `briefready-fu5vclz7g-optimus-9.vercel.app`, `briefready-optimus-9.vercel.app`, `briefready-641twxtcx-optimus-9.vercel.app`), `ENGINE_RELEASE_VERIFIED` active in the served JS bundle (`/assets/index-C7qLDZPx.js`), `VITE_BRIEFREADY_PROVIDER_DISCLOSURE` + adult/region disclosures compiled in, zero exposed API keys, and live WAF edge filtering (`403` for `GET`, missing `Origin`, foreign `Origin`, missing `Sec-Fetch-Site`; `400 CONSENT_REQUIRED` on unconsented same-origin `POST` from `IN` with zero Gemini quota consumed).
  2. Live interactive Chrome DevTools playback directly against `https://briefready-teal.vercel.app/` remains to be run once Chrome remote debugging is active (`DevToolsActivePort` was unavailable on the release host; identical local browser QA passed on the exact deployed application code).
  3. Non-blocking UI polish items (`GET /favicon.ico` asset on initial load without cache/reload, Review Audit desktop sticky source card internal fold on 3+ items, generic repeated action button `aria-label`s, and the unquoted item reason prefix repetition noted under Known Limitations).

---

## Privacy, Free-Tier & AI Assistance Disclosures

- **Privacy & Synthetic Input Only ([`src/utils/privacy.ts`](src/utils/privacy.ts)):** AI analysis sends requests to Google's Gemini free-tier API, where Google may process submitted requests and responses to improve services and via human reviewers. Only synthetic or appropriately redacted requests should be entered — never PII, confidential client data, or credentials.
- **Explicit Opt-In Consent & Regional Eligibility:** The consent checkbox defaults to **unchecked** (`false`), stays disabled unless `VITE_BRIEFREADY_PROVIDER_DISCLOSURE` is configured by the deployment owner, and discloses free-tier eligibility (intended for eligible adults in supported regions including India, and not intended for users in the EEA, Switzerland, or the UK).
- **Offline No-AI Path:** **Manual Mode** evaluates requests purely locally with zero network requests.
- **AI Coding Assistance Disclosure:** Contributors used AI coding assistants as engineering aids for drafting, refactoring, test authoring, and interactive QA inspection; all contracts, deterministic engine rules, safety boundaries, and automated verification outputs were reviewed and verified directly by the team.

---

## Team Contributions

- **Siddharth Nigam** — Deterministic reasoning engine ([`src/engine/`](src/engine/)), canonical 8-module capability & decision registry ([`src/engine/registry.json`](src/engine/registry.json)), frozen engine types ([`src/types/brief.ts`](src/types/brief.ts)), non-mutating ScopeLens & `reconcileScopeLens` API, Vitest regression suite, and release-candidate QA verification.
- **Sushovan Baksi** — Serverless AI mapping proxy ([`api/map-request.ts`](api/map-request.ts)), strict canonical Zod schema ([`src/shared/mappingSchema.ts`](src/shared/mappingSchema.ts)), `gemini-3.5-flash-lite` adapter & V3 prompt ([`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts), [`api/_lib/prompt.ts`](api/_lib/prompt.ts)), native Node ESM & failure-stage diagnostics, request/privacy/rate/error safeguards, and live provider harness/deployment configuration.
- **Sneha Baidya** — React workspace UI ([`src/App.tsx`](src/App.tsx), [`src/components/Workspace.tsx`](src/components/Workspace.tsx)), privacy & consent disclosure flow, interactive human-review cards, ScopeLens controls integration, Manual Mode builder, and copy/export safety gating.

---

## Known Limitations

- **Live AI Free-Tier Quota, Regional Gate & Same-Origin Friction:** Public Live AI (`/api/map-request`) runs on a shared Google AI Studio free-tier project quota (`gemini-3.5-flash-lite`, `15 RPM` / `250,000 TPM` / `500 RPD` at release) with Vercel Hobby WAF enforcement (`5 req / 60s` per IP, an **India (`IN`) allowlist** on `/api/map-request`, and same-origin `POST` header checks as abuse friction rather than authentication). Because Vercel Hobby functions are stateless with no external KV store and no global cross-IP WAF quota rule, heavy multi-IP usage can exhaust the daily project quota (`HTTP 429`), and requests outside India or without same-origin browser headers receive `HTTP 403` on `/api/map-request`. Whenever Live AI is unavailable, blocked, or unconsented, **Offline Demo** and **Manual Mode** remain fully functional in-browser worldwide with zero AI calls.
- **Eligible Adult & Synthetic-Input Scope Only:** Under Google Gemini Unpaid Services terms, Live AI is intended strictly for eligible adults (`18+`) using synthetic or appropriately redacted inputs (no PII, confidential client material, or credentials).
- **Session-Local Persistence Only:** BriefReady uses in-memory session state with no database or user accounts.
- **Curated 8-Module Scope:** Domain requests outside the 8 MVP modules stay surfaced strictly as review-only `unmappedCandidates` and never become builder deliverables automatically.
- **Blocker Status Is Not Sign-Off Proof:** `"No known critical blockers (human review still required)"` indicates zero open `Blocker` decisions or unresolved conflicts in the active graph — human sign-off and client confirmation are always mandatory.
- **Repeated Prefix on Unquoted Manual Items:** When an unquoted Manual Mode requirement (`absent_evidence` / `user_edited_unverified`) stays in session state across subsequent review or reply updates, [`reconstructMappingFromState`](src/engine/graphEngine.ts) re-evaluates through `verifyMappingCandidates` ([`src/engine/quoteVerifier.ts`](src/engine/quoteVerifier.ts)), prepending `"Unverified addition without source quote: "` again onto that item's `reason` string. Confirmation blocking, evidence status, and exported briefs remain unaffected; left untouched to avoid modifying frozen engine files post-freeze.

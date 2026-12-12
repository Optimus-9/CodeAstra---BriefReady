# BriefReady Round 3 — AI / Backend Implementation Report

- **Role / branch / official base SHA:** AI & Backend / Release Lead (`Sushovan Baksi`) · branch `round3/backend` · official `origin/main` base `c81a1f22d58b38ff79b997cfc2f0fc25126c8cb9` (verified ancestor `8ada7d78aa402270528dbd2d741f002942f18533`)
- **Final commit SHA or patch path:** Uncommitted working-tree patch on `round3/backend` (pending owner review before committing; untracked `gemini-smoke.mjs` and `.gitignore`d `.env.local` preserved untouched)
- **Files changed (ownership check — all within `api/**`, `src/utils/mapRequest*`, and `docs/round3/backend.md`):**
  - `api/_lib/prompt.ts` *(modified)* — Strengthened semantic conservatism, decision-field non-collision, non-mandatory guest access, generic online payment, order customization/fulfillment, negation/future-phase filtering, and client/builder separation guidance while keeping dynamic `REGISTRY` projection.
  - `api/_lib/semanticNormalizer.ts` *(new)* — Conservative deterministic proposal guard `normalizeSemanticMappingProposal(requestText, candidate)`.
  - `api/_lib/concurrencyGuard.ts` *(new)* — Per-instance fail-fast concurrency admission limiter (`DEFAULT_MAX_CONCURRENT_GENERATIONS = 2`, no queue).
  - `api/_lib/llmAdapter.ts` *(modified)* — Added `'concurrency_limit'` to allowlisted `LLM_FAILURE_STAGES` (preserving `gemini-3.5-flash-lite`, `4096` max output tokens, `MINIMAL` thinking, `22_000 ms` timeout, and `0` retries).
  - `api/map-request.ts` *(modified)* — Enforces per-instance concurrency admission after request validation and before outbound generation with guaranteed `finally` slot release, runs `normalizeSemanticMappingProposal` after Zod parsing, and re-validates strictly against `semanticMappingSchema`.
  - `src/utils/mapRequest.ts` *(modified)* — Added `AQ.` key prefix redaction in `sanitizeErrorMessage`, explicit `403` regional/origin guidance preserving Manual Mode fallback, and optional informational `retryAfterSeconds` parsing on `429`/`503` without auto-retries.
  - `api/_tests/_round3SemanticAndConcurrency.test.ts` *(new)* — 18 mocked unit/integration tests covering Round 2 overbinding reproduction, B1–B3 normalizer/prompt/engine compatibility, targeted A–E semantic corrections, B4 error recovery, and B5 concurrency admission/slot release.
  - `src/utils/mapRequest.test.ts` *(modified)* — Added 1 test covering `AQ.` token redaction, `403`, and `Retry-After` handling.
  - `docs/round3/backend.md` *(new)* — This handoff report.
  - **Untouched owner paths:** Zero changes to `src/engine/**`, `src/types/brief.ts`, `src/shared/mappingSchema.ts`, `src/App.tsx`, `src/components/**`, `src/utils/privacy.ts`, `package.json`, `vercel.json`, or `README.md`.

---

## Completed Commitment Slices & User-Visible Behavior

1. **B1–B3 — Semantic Mapping & Proposal Normalization Guard:**
   - Generic appointment requests (`"request appointments"`, `"book consultations"`) no longer resolve `booking_workflow` as `manual_approval` or `live_reservation`; the broad scope fact (`Customer appointment request flow`) survives using non-colliding `field: "booking_capability"`, keeping `booking_workflow` open in clarification questions.
   - Non-mandatory guest access phrases (`"without creating an account"`, `"do not force customer accounts"`, `"guest checkout allowed"`) normalize overly strict `access` `excluded`/`prohibited` proposals to `candidate_active` + `non_mandatory`, strip unsupported `guest_only` bindings, and rename colliding `field: "customer_authentication"` while preserving true explicit bans (`"No customer accounts"`).
   - Generic `"pay online"` strips guessed gateways (`stripe` / `razorpay_or_local`) and strips narrower `online_checkout` (`"Online card/wallet checkout"`) under current registry semantics (`online_payment_capability` broad fact preserved) while adapting automatically once the engine branch generalizes `online_checkout` and preserving explicit card/wallet/gateway mentions.
   - Preserves bare-`decisionId` stripping (never leaving `decisionId` without non-empty concrete `selectedOptions`), avoids `Confirmed` unbound `item.field === decision.field` collisions in `questionRanker.ts`, preserves explicit customization/builder design/client assets/exclusions/deferred items without fabricating replacement `value` text (downgrading self-asserted unsupported claims across all guarded families—including `delivery`, `digital`, `invoice_or_offline`, `no_online_payment`, and `single_order_form`—as well as partial-prune inconsistent propositions such as `"Pickup and shipping"` on `"Pickup only"` to `status: 'Unclear'`), enforces post-match negation, conditional/deferred, and actor-scoped auth boundaries (preventing `"No customer accounts are required"` bans, `"We do not allow guest checkout"` false `non_mandatory`, netbanking/UPI false `online_checkout`, and staff-login bleed), and uses `confidence: 'uncertain'` on contradictory/speculative auth capabilities without inventing policies.
2. **B4–B6 — Bounded Concurrency, Recovery & Native Production Compatibility:**
   - Added fail-fast per-instance cap of `2` concurrent generations in [`api/map-request.ts`](../../api/map-request.ts) after request validation and before `callLlm`, returning typed `HTTP 429 RATE_LIMITED` (`fallbackAvailable: true`, `Cache-Control: no-store`, diagnostic `failureStage: 'concurrency_limit'`) without queueing, releasing slots in `finally` across success, failure, and timeout.
   - Preserved `22 s` provider / `30 s` client deadlines, `0` automatic retries, `gemini-3.5-flash-lite`, `4096` output token limit, Node 24 native ESM `.js` imports, credential isolation, and Manual Mode fallback.

---

## Acceptance IDs & Proof

| ID | Status | Evidence / Proof |
|---|---|---|
| **B1** | **PASS** (mocked) | [`api/_tests/_round3SemanticAndConcurrency.test.ts`](../../api/_tests/_round3SemanticAndConcurrency.test.ts) — generic booking, without-account/guest paraphrases, generic online payment vs explicit `live_reservation`, `manual_approval`, `No customer accounts`, `optional_account`, `Stripe`, `Razorpay`, and `pickup_collection` / `multi_item_cart`, plus negation & Phase-2 tests. |
| **B2** | **PASS** (mocked) | Same suite — self-asserted unsupported claims (`"Manual staff approval workflow"`, `"No customer accounts allowed"`) strip invalid binding and downgrade `status` to `'Unclear'` without rewriting `value`; valid client photo vs builder website design vs exclusion vs deferred loyalty tracking stay cleanly separated. |
| **B3** | **PASS** (mocked) | [`api/_tests/_schemaAndPrompt.test.ts`](../../api/_tests/_schemaAndPrompt.test.ts) (6 tests), [`api/_tests/_mappingSchema.test.ts`](../../api/_tests/_mappingSchema.test.ts) (8 tests), [`api/_tests/_engineCompatibility.test.ts`](../../api/_tests/_engineCompatibility.test.ts) (12 tests), plus Round 3 bare-`decisionId` + field-collision + ungrounded-quote regressions verified end-to-end against `evaluateProjectState` / `reviewRequirementItem`. |
| **B4** | **PASS** (mocked) | [`api/_tests/_httpErrors.test.ts`](../../api/_tests/_httpErrors.test.ts) (6 tests), [`api/_tests/_llmAdapter.test.ts`](../../api/_tests/_llmAdapter.test.ts) (19 tests), [`api/_tests/_mapRequest.test.ts`](../../api/_tests/_mapRequest.test.ts) (5 tests), [`src/utils/mapRequest.test.ts`](../../src/utils/mapRequest.test.ts) (24 tests), and Round 3 `429`/`502`/`503`/blocked/malformed JSON tests. |
| **B5** | **PASS** (mocked) | [`api/_tests/_round3SemanticAndConcurrency.test.ts`](../../api/_tests/_round3SemanticAndConcurrency.test.ts) — 2 slow concurrent `handleMapRequest` calls hold slots, invalid `400` bypasses slot acquisition cleanly, 3rd concurrent request fails fast with `429 RATE_LIMITED` and `0` `callLlm` invocations, slots release cleanly on `200`, `504` timeout, and `502`/`503` provider failures so subsequent calls return `200`. |
| **B6** | **PASS** (offline + Node ESM) | [`api/_tests/_nativeNodeEsm.test.ts`](../../api/_tests/_nativeNodeEsm.test.ts) compiles `api/map-request.ts` + imports `semanticNormalizer.js` + `concurrencyGuard.js` + `registry.json` under native Node 24 ESM with `0` outbound `fetch` calls; `src/utils/mapRequest.test.ts` verifies non-JSON `403`/platform HTML responses, cancellation, `Retry-After`, and `AQ.`/`AIza` redaction. |

---

## Commands, Exit Codes, Test Count & Build Result

Run after final edit (`zero` live Gemini calls):
- `npm.cmd run typecheck` (`tsc --noEmit`): exit `0` (`0` errors)
- `npm.cmd test` (`vitest run`): exit `0` — **`19` passed test files (`167` tests passed)** vs `18` files / `148` tests baseline (`18` tests in `api/_tests/_round3SemanticAndConcurrency.test.ts`, including 5 targeted A–E regressions)
- `npm.cmd run build` (`vite build`): exit `0`
- `git diff --check`: exit `0`

---

## Shared Contract Change

**None.** Wire payload (`SemanticMappingCandidate`), error envelope (`ApiErrorBody`), `src/types/brief.ts`, `src/shared/mappingSchema.ts`, and `src/engine/index.ts` remain unmodified and backwards-compatible (`MapRequestDependencies` and `MapRequestResult` additions are strictly optional).

---

## Known Gaps, Blockers & Unverified Items

- **Live Gemini API Not Executed:** Zero live calls were made per authorization rules; prompt updates against real model output await final integrated candidate approval.
- **Per-Instance vs. Distributed Quotas:** `createConcurrencyGuard(2)` limits in-flight concurrency per running Node serverless instance only — it does **not** enforce distributed cross-instance RPM/RPD limits across Vercel instances or replace Vercel WAF.
- **Narrow Deterministic Heuristics (False Positive/Negative Trade-off):** `semanticNormalizer.ts` uses narrowly scoped lexical evidence rules for known Round 2/3 overbinding defects rather than a general NLP parser:
  - Decisions outside the 8 explicitly guarded families in `isOptionSupportedByEvidence` fall through to `default: return true`, relying on prompt rules, quote verification, static syntax validation, and human review.
  - Same-sentence clauses without `;` or a recognized coordinated actor/domain boundary can still share lexical context, while rare non-standard paraphrases outside enumerated regexes strip conservatively rather than guessing sub-options.
  - Contradictory/speculative `access` normalization targets `actor: 'customer'` capabilities conservatively; free-text `value` checks run when an unsupported or partially pruned binding is stripped (`NARROW_VALUE_CLAIM_RULES`).
- **Cross-Owner Note (UI/Engine Review UX):** `Workspace.tsx` (`Review`) currently renders `decisionId`/`selectedOptions` read-only without an interactive UI button to approve an explicit item while detaching an unwanted AI decision binding, and `graphEngine.ts` retains the known unquoted manual-item reason prefix repetition.

---

## Next Integration Check

After merging `round3/engine` (`Siddharth`) and `round3/ux` (`Sneha`), add/run an integrated compatibility test verifying:
1. Updated `registry.json` nodes (`order_customization`, `order_delivery_details`, `order_pickup_details`, `payment_methods`, and generalized `online_checkout`) project cleanly into [`buildSemanticMappingPrompt()`](../../api/_lib/prompt.ts) and [`getGeminiMappingResponseSchema()`](../../api/_lib/schema.ts).
2. Generic `"pay online"` resolves generalized `payment_requirement: ['online_checkout']` while keeping `payment_methods` & `payment_gateway` open, and `"custom order"` / `"delivery"` activate the expanded child questions cleanly.

---

## Human & AI Assistance Summary

- **Human Author / Reviewer (`Sushovan Baksi`):** Directed Round 3 preflight, approved `round3/backend` scope boundaries, compatibility invariants, and safety constraints.
- **AI Coding Assistant:** Implemented B1–B6 prompt adjustments, `semanticNormalizer.ts`, `concurrencyGuard.ts`, `map-request.ts` integration, client resilience updates, mocked tests, and `docs/round3/backend.md`; verified all offline checks directly on this host with zero live Gemini calls.

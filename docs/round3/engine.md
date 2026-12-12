# BriefReady Round 3 — Engine Workstream Handoff Report (`round3/engine`)

## 1. Workstream & Git Anchor

- **Role:** Engine Workstream Lead (`round3/engine`)
- **Branch:** `round3/engine`
- **Official Base SHA (`upstream/main`):** `c81a1f22d58b38ff79b997cfc2f0fc25126c8cb9` (verified ancestor of Round 2 submitted commit `8ada7d78aa402270528dbd2d741f002942f18533`)
- **Final Commit / Patch Path:** Pending final commit after Siddharth's review (working tree uncommitted cleanly on `round3/engine`)

---

## 2. Files Changed & Ownership Check

Only engine-owned files, the Round 3 regression suite, and this handoff report were created or modified:

| File | Change Type | Purpose |
|---|---|---|
| [`src/engine/registry.json`](../../src/engine/registry.json) | Modified | Added E2 (`order_customization`, `order_customization_details`), E3 (`order_delivery_details`, `order_pickup_details` on `order_fulfillment`), and E5 (`payment_methods` + generic `online_checkout` label on `payment_requirement`). |
| [`src/engine/decisionValidator.ts`](../../src/engine/decisionValidator.ts) | Modified | Added `isActorCompatibleWithDecision`, optional `itemActor`/`itemCapabilityId` syntax/capability validation, and `"without creating an account"` matching in `hasNonMandatoryAuthPolicy` (still suppressed on global `prohibited` exclusions). |
| [`src/engine/graphEngine.ts`](../../src/engine/graphEngine.ts) | Modified | Enforced actor/capability binding checks and non-resolution of open/empty initial bindings (`E1`), hardened conflict detection against invalid/`undecided`/prose constraint contradictions, cleared `selectedOptionsByDecision` + `non_mandatory` caps on `supersede_with_reply`, and added Step 5b descendant pruning (`E6`). |
| [`src/engine/questionRanker.ts`](../../src/engine/questionRanker.ts) | Modified | Guarded `confirmedDecisionIds`/`confirmedFields` so `decisionId` items lacking concrete selections (unless resolved via `recordClientReply`) cannot suppress decision questions (`E1`). |
| [`src/engine/index.ts`](../../src/engine/index.ts) | Modified | Additive export of `isActorCompatibleWithDecision`. |
| [`tests/round3-engine.test.ts`](../../tests/round3-engine.test.ts) | Added | 12 targeted regression tests covering `E1`–`E7`. |
| [`docs/round3/engine.md`](engine.md) | Added | Round 3 Engine Workstream report. |

**Ownership Verification (`0` edits outside allowed scope):** `api/**`, `src/types/brief.ts`, `src/shared/**`, `src/components/**`, `src/App.tsx`, `src/utils/**`, `tests/frontendAcceptance.test.ts`, `README.md`, `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, and `vercel.json` were not touched.

---

## 3. Completed Commitment Slices & User-Visible Behavior

- **E1 — Partial Fact vs. Unresolved Choice:** Standalone human-verified positive facts without `decisionId`/`selectedOptions` enter `deliverablesChecklist` and `confirmedFeatures` cleanly while open implementation decisions stay surfaced in `questions`. Unknown options, actor mismatches (`staff` -> `customer_authentication`), capability mismatches (`booking` -> `order_workflow`), rejected items, unverified quotes, and `undecided`/empty bindings never resolve decisions or suppress clarification questions — and never discard separate valid confirmed facts. Zero `Partial` status added; exact `quote`, `actor`, `owner`, `polarity` preserved.
- **E2 — Independent Customization Branch (`orders`):** Added `order_customization` (`customization_required` | `standard_only` | `undecided`) as an `orders` entry decision independent of `order_workflow` (`multi_item_cart` vs `single_order_form`), plus conditional child `order_customization_details` activated solely by `customization_required`. Confirming customization resolves only `order_customization` and avoids inventing pricing or production tasks. Switching `order_customization` -> `standard_only` in ScopeLens prunes `order_customization_details` cleanly and retains unrelated choices without mutating `ProjectState`.
- **E3 — Conditional Fulfillment Details (`order_fulfillment`):** Kept `delivery`, `pickup_collection`, `digital`, and `undecided` (`delivery` + `pickup_collection` coexisting under `allowMultiple: true`). Selecting `delivery` activates `order_delivery_details`; selecting `pickup_collection` activates `order_pickup_details`; selecting both activates both; selecting `digital` activates neither. Switching options in ScopeLens prunes only newly inactive fulfillment children.
- **E4 — Distinct Customer Account Semantics (`customer_authentication`):** Preserved `guest_only`, `optional_account`, and `required_account`. Verified `non_mandatory` wording such as `"order without creating an account"` preserves open `customer_authentication` (allowing either `guest_only` or `optional_account`, blocking `required_account` as a conflict) without conflating it with `prohibited` (`"No customer accounts"`). Staff/admin authentication remains completely independent.
- **E5 — Broad Online Checkout, Neutral Booking & Ownership Separation:** Broadened `online_checkout` label to `"Online payment checkout"` (removed `"card/wallet"`) and added conditional multi-select child `payment_methods` alongside `payment_gateway` and `refund_cancellation_policy`. Resolving `payment_requirement = online_checkout` leaves `payment_methods`, `payment_gateway`, and `refund_cancellation_policy` open. Kept `"request appointments"` open on `booking_workflow`, client-owned inputs isolated in `clientDependencies`, and future phase-2/excluded ideas outside `deliverablesChecklist`.
- **E6 — Contradictory Client Replies & Explicit Conflict Resolution:** Contradictions against verified initial constraints (including `non_mandatory` customer access and non-`access` exclusions), confirmed initial decisions, or previous recorded replies raise an unresolved `ConflictFlag`. Invalid options and `undecided` cannot bypass conflict checks on already-confirmed decisions or constraints. Both `keep_original` and `supersede_with_reply` preserve `originalRequest` and `recordedReplies` provenance, clear stale decision bindings and inactive descendant reply tasks (e.g., `staff_approval` after switching `booking_workflow` -> `live_reservation`), avoid double-counting, and execute idempotently when repeated.
- **E7 — Safety Invariants & Regression Suite:** Added `tests/round3-engine.test.ts` (12 tests) covering `E1`–`E7`, passing `validateRegistryIntegrity()` cleanly across all 8 capabilities and 36 decision nodes with zero cycles.

---

## 4. Exact Registry Additions & Updates Table

All additions are strictly backward-compatible and stay within the existing 8 capability modules (`REG_DECISIONS`: `31 -> 36`).

| Decision / Capability ID | Change | Options / Activation Rules | Existing vs. New Behavior & Integration Expectation |
|---|---|---|---|
| `orders` (capability) | Updated | `entryDecisionIds`: `["order_workflow", "order_fulfillment", "order_customization", "order_status_updates"]` | Adds `order_customization` as parallel entry decision; preserves all existing `orders` keywords and decisions. |
| `order_customization` (decision) | **New** (`orders`, `customer`, `shared`, `Important`) | `customization_required` -> activates `order_customization_details`; `standard_only` -> suppresses `order_customization_details`; `undecided` (`isOpenEnded: true`) | Resolves whether orders are customizable independently of cart vs. form (`order_workflow`). **Integration note:** Update hardcoded decision count `31 -> 36` in `api/_tests/_schemaAndPrompt.test.ts:142`. |
| `order_customization_details` (decision) | **New** (`orders`, `customer`, `shared`, `Important`) | `fixed_preset_options`, `pricing_lead_time_rules`, `other` (`isOpenEnded`), `undecided` (`isOpenEnded`); `dependsOn: order_customization in [customization_required]` | Surfaces attribute/pricing/lead-time/validation follow-up only when customization is selected. |
| `order_fulfillment` (decision) | Updated | Existing options kept: `delivery` -> activates `order_delivery_details`; `pickup_collection` -> activates `order_pickup_details`; `digital`, `undecided` unchanged | Existing `delivery` + `pickup_collection` coexistence unchanged; now opens physical logistics details only for active modes. |
| `order_delivery_details` (decision) | **New** (`orders`, `customer`, `shared`, `Important`) | `flat_local_delivery`, `carrier_shipping_zones`, `other` (`isOpenEnded`), `undecided` (`isOpenEnded`); `dependsOn: order_fulfillment in [delivery]` | Clarifies coverage zones, fees, and address validation without inventing tracking automation. |
| `order_pickup_details` (decision) | **New** (`orders`, `customer`, `shared`, `Important`) | `single_store_hours`, `scheduled_pickup_slots`, `other` (`isOpenEnded`), `undecided` (`isOpenEnded`); `dependsOn: order_fulfillment in [pickup_collection]` | Clarifies pickup locations, hours, and ready notice without assuming shipping. |
| `payment_requirement` (decision) | Updated | `online_checkout` label broadened from `"Online card/wallet checkout"` to `"Online payment checkout"`, activating `["payment_methods", "payment_gateway", "refund_cancellation_policy"]`; added single-select conflict pairs for `invoice_or_offline` | Broad online checkout keeps method, gateway, and refund decisions conditional and open. |
| `payment_methods` (decision) | **New** (`payments`, `customer`, `shared`, `Important`, `allowMultiple: true`) | `cards`, `digital_wallets`, `bank_or_local_methods`, `other` (`isOpenEnded`), `undecided` (`isOpenEnded`); `dependsOn: payment_requirement in [online_checkout]` | Prevents assuming credit cards/wallets solely from `"pay online"`. |

---

## 5. Concrete Synthetic Mapping Fixture Example (`E2` + `E5` Verified Flow)

Synthetic input (from [`tests/round3-engine.test.ts`](../../tests/round3-engine.test.ts), `Round 3 E2` & `E5` patterns):
`"Build a custom furniture studio site where shoppers configure bespoke table orders."`

- **Input Mapping Payload (`SemanticMappingCandidate`):**
  ```json
  {
    "goal": "Custom furniture order storefront",
    "capabilities": [
      { "id": "display_catalog", "actor": "customer", "applicability": "candidate_active", "quote": "furniture studio site", "confidence": "high" },
      { "id": "orders", "actor": "customer", "applicability": "candidate_active", "quote": "bespoke table orders", "confidence": "high" }
    ],
    "explicitItems": [
      {
        "field": "custom_order_capability",
        "value": "Bespoke table order specifications",
        "status": "Confirmed",
        "polarity": "positive",
        "owner": "builder",
        "actor": "customer",
        "quote": "configure bespoke table orders",
        "reason": "Explicit customizable furniture order request.",
        "capabilityId": "orders",
        "decisionId": "order_customization",
        "selectedOptions": ["customization_required"]
      }
    ],
    "vagueTerms": [],
    "unmappedCandidates": []
  }
  ```
- **Before Binding (`decisionId` omitted) After Human Review:**
  - `draftBrief.deliverablesChecklist`: `["Bespoke table order specifications"]`
  - Open `questions` include `order_customization` (`Important`), `order_workflow` (`Blocker`), `order_fulfillment` (`Important`); `order_customization_details` is **absent**.
- **After Binding (`order_customization = ["customization_required"]`) + Human Review:**
  - `draftBrief.deliverablesChecklist`: `["Bespoke table order specifications"]` (unchanged — zero invented pricing/production deliverables)
  - `order_customization` is **resolved** (removed from `questions`); `order_customization_details` **activates** as open (`Important`), while `order_workflow` (`Blocker`) and `order_fulfillment` (`Important`) stay open.
- **After `order_customization -> standard_only` in ScopeLens:**
  - `reconciledSelections` prunes `order_customization_details`; `invalidatedSelections` lists `order_customization_details`; actual `ProjectState` remains byte-for-byte unchanged (`expect(base).toEqual(snapshot)`).

---

## 6. Acceptance Matrix (`E1`–`E7`)

| ID | Criterion | Status | Proof |
|---|---|---|---|
| `E1` | Standalone confirmed fact retained while open decisions remain; invalid/mismatched/rejected/unverified/`undecided` bindings never resolve or suppress | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E1`, 2 tests) |
| `E2` | Independent `order_customization` + conditional `order_customization_details`; ScopeLens pruning & immutability | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E2`, 2 tests) |
| `E3` | Conditional `order_delivery_details` & `order_pickup_details`; coexistence & `digital` suppression; ScopeLens pruning | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E3`, 2 tests) |
| `E4` | Distinct `prohibited` / `non_mandatory` / `optional` / `required` customer auth + independent staff auth + conflict enforcement | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E4`, 1 test) + `tests/auditRegressions.test.ts` (`P1-1`) |
| `E5` | Generic `online_checkout`, conditional open `payment_methods`/gateway/refund, open generic booking, strict client dependency & exclusion isolation | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E5`, 2 tests) |
| `E6` | Contradictions against constraints (`non_mandatory` & exclusions) and prior replies, invalid/`undecided` bypass blocked, `keep_original` & `supersede_with_reply` descendant pruning & idempotence | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E6`, 1 test) + `tests/graphEngine.test.ts` |
| `E7` | `validateRegistryIntegrity()`, Round 2 invariants preserved (ScopeLens immutability, unmapped isolation, edit provenance, `To be confirmed`) | **PASS** | `tests/round3-engine.test.ts` (`Round 3 E7`, 2 tests) + all engine/frontend suites |

---

## 7. Commands, Exit Codes & Build Results

- `npm.cmd run typecheck` (`tsc --noEmit`): **Exit `0`** (`0` errors)
- `npx.cmd vitest run tests/round3-engine.test.ts`: **Exit `0`** (`1` file, `12/12` passed)
- `npm.cmd test` (`vitest run`): **Exit `1`** — **`18` of `19` test files passed (`159/160` tests passed)**:
  - All `7` suites in `tests/` (`53/53` tests: `48/48` across the 6 engine suites plus `5/5` in `frontendAcceptance.test.ts`), all `4` component/util test files in `src/` (`35/35` tests), and `7` of `8` test files in `api/_tests/` (`71/72` tests, including `_engineCompatibility.test.ts` and `_nativeNodeEsm.test.ts`) passed.
  - Sole failure: `api/_tests/_schemaAndPrompt.test.ts:142` (`expected REGISTRY.decisions to have a length of 31, got 36`) because `api/**` is owned by the AI workstream and was intentionally left untouched. Dynamic schema parity, option enums, and system prompt generation in `_schemaAndPrompt.test.ts` (`5/6` tests) all passed cleanly.
- `npm.cmd run build` (`vite build`): **Exit `0`** (`56` modules transformed, `dist/` built cleanly)
- `git --no-pager diff --check`: **Exit `0`**

---

## 8. Shared Contract Change?

- **None** on `src/types/brief.ts` or `SemanticMappingCandidate` (`0` changes to frozen contracts or Zod schemas).
- Additive helper export only: `isActorCompatibleWithDecision` exported from [`src/engine/decisionValidator.ts`](../../src/engine/decisionValidator.ts) / [`src/engine/index.ts`](../../src/engine/index.ts), with optional `itemActor` and `itemCapabilityId` fields added to `ValidateDecisionSelectionParams` and optional `options` on `validateDecisionRegistrySyntax`.

---

## 9. Known Gaps, Blockers & Unexecuted Checks

- **Integration Blocker (`api/_tests/_schemaAndPrompt.test.ts:142`):** The AI workstream test asserts `expect(REGISTRY.decisions).toHaveLength(31)`, while Round 3 (`E2`, `E3`, `E5`) adds 5 registry decision nodes (`36` total). Since `api/**` is outside `round3/engine` ownership, this single count assertion awaits update during AI/integration coordination.
- **Unexecuted Checks in Engine-Only Workstream:** Live Gemini `/api/map-request` calls, live browser UI interactions, and held-out prompt accuracy/latency measurements were intentionally not run here (zero API calls, zero unmeasured numbers).

---

## 10. Next Integration Check & Human/AI Contribution Summary

- **Next Integration Check:** When integrating `round3/engine` with `round3/ai`, update `api/_tests/_schemaAndPrompt.test.ts:142` from `31` to `36` (and optionally add prompt contrast examples in `api/_lib/prompt.ts` covering `order_customization`, `order_delivery_details`/`order_pickup_details`, and `payment_methods`), then re-run full `npm.cmd test`.
- **Contributions & Disclosures:**
  - **Human (Siddharth Nigam):** Round 3 Engine architecture direction, `E1`–`E7` scoping/ownership guardrails, conflict & actor policy rules, and final diff/merge sign-off.
  - **AI Coding Assistance:** Used for preflight verification, registry additions, validator/conflict/ScopeLens updates, TypeScript test authoring (`tests/round3-engine.test.ts`), and compiling verified outputs in this report; all behavior was checked against deterministic offline Vitest, `tsc --noEmit`, and `vite build` runs with synthetic non-PII fixtures only.

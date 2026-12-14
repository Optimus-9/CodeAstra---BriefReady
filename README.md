<div align="center">
  <img src="public/favicon.svg" alt="BriefReady monogram" width="56" height="56" />
  <h1>BriefReady</h1>
  <p><strong>See the scope before you build.</strong></p>
  <p><em>AI understands intent. Our deterministic engine reasons about scope. Humans approve.</em></p>
  <p>
    <a href="https://briefready-teal.vercel.app/">Live Judge Demo</a> ·
    <a href="https://github.com/Optimus-9/CodeAstra---BriefReady">GitHub Repository</a> ·
    <a href="#judge-quick-start">Judge Quick-Start</a> ·
    <a href="#all-36-decision-nodes">36 Decision Nodes</a> ·
    <a href="#round-2-vs-round-3-evolution">Round 3 Upgrade</a>
  </p>
</div>

---

**CodeAstra Round 3 Submission** — BriefReady turns unstructured, ambiguous client project requests into evidence-backed deliverables checklists, explicit constraints & exclusions, separated client dependencies, prioritized clarification questions, and non-mutating **ScopeLens** architectural simulations—designed to surface unverified assumptions explicitly rather than silently finalizing unrequested scope.

---

## Navigation

1. [Public Deployment & Authoritative Release](#public-deployment--authoritative-release)
2. [Judge Quick-Start](#judge-quick-start)
3. [Problem Statement & Solution](#problem-statement--solution)
4. [Implemented Feature Inventory](#implemented-feature-inventory)
5. [Three Operating Modes](#three-operating-modes)
6. [Guided Product Workflow](#guided-product-workflow)
7. [Technical Architecture & Stack](#technical-architecture--stack)
8. [Deterministic Reasoning Engine & Decision Graph](#deterministic-reasoning-engine--decision-graph)
9. [ScopeLens & Hypothetical-State Isolation](#scopelens--hypothetical-state-isolation)
10. [All 36 Decision Nodes](#all-36-decision-nodes)
11. [Round 3 Commitments & Implementation Evidence](#round-3-commitments--implementation-evidence)
12. [Round 2 vs. Round 3 Evolution](#round-2-vs-round-3-evolution)
13. [Backend Reliability, Privacy & Security Safeguards](#backend-reliability-privacy--security-safeguards)
14. [Installation, Development, Testing & Build](#installation-development-testing--build)
15. [Optional Live AI Environment Configuration](#optional-live-ai-environment-configuration)
16. [Verification Evidence & Evaluations](#verification-evidence--evaluations)
17. [Team Contributions & Responsible AI Disclosure](#team-contributions--responsible-ai-disclosure)
18. [Known Limitations & Future Roadmap](#known-limitations--future-roadmap)

---

## Public Deployment & Authoritative Release

| Property | Verified Release Value |
|---|---|
| **Public Website (Judge URL)** | **https://briefready-teal.vercel.app/** |
| **Production Deployment ID** | `dpl_AQHD1W7j2QC8BRaCM5FuoonhR1MJ` (`READY` / `PROMOTED`, `iad1`, Node `24.x`) |
| **Repository** | https://github.com/Optimus-9/CodeAstra---BriefReady (`main` & `round3/integration` branches) |
| **Deployed Branded Application SHA** | `2fe0d9b59b08dfabe07403f5493a2d708a7353dd` *(latest documentation commit adds `README.md` only)* |
| **Pre-Branding Tested SHA** | `14632a3375f0704cff83179295093c1da8e8eb14` *(live Preview AI & clean-clone benchmarked baseline)* |
| **Capabilities / Decision Nodes** | **8 curated modules** / **36 decision nodes** (`4` baseline + `32` capability-scoped) |
| **Automated Test Coverage** | **193 / 193 tests passed across 23 suites** (`tsc --noEmit` & `vite build` clean) |
| **AI Model (`POST /api/map-request`)** | **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`, free tier, `MINIMAL` thinking, zero retries) |
| **Access Model** | Vercel Standard Protection (`all_except_custom_domains`): `https://briefready-teal.vercel.app/` serves anonymous `HTTP 200`; historical preview/deployment URLs require Vercel login (`HTTP 302`) |

---

## Judge Quick-Start

Explore the full production application at **https://briefready-teal.vercel.app/** with zero sign-in required:

### Option A — Keyless Walkthrough (No AI Calls After Page Load)
1. Open **https://briefready-teal.vercel.app/** on `01 / PROJECT INTAKE`.
2. Select the preset **Salon Booking + Actor Exclusion (ScopeLens)** and click **`Run Offline Demo (sample only)`**. *(No consent checkbox or outbound AI call occurs after initial static page assets load; the workspace banner marks the session `Offline fixture`.)*
3. In **`02 / REVIEW AUDIT`**, use the `Pending` filter pill and **`Next pending review`** to inspect verbatim source quotes alongside capability/requirement cards (`Approve capability` / `Verify meaning`). Notice **Customer** account exclusion suppresses `customer_authentication` while leaving **Staff** authentication open.
4. Open **`03 / SCOPELENS`** and switch `Booking workflow` between **`Live slot reservation`** (adding slot persistence) and **`Manual staff approval`**, watching modeled deliverables, new questions, and blocker counts update live without mutating the confirmed brief. Click **`Clear all simulations`**.
5. Open **`04 / QUESTIONS & REPLIES`**, record a structured client reply (including contradictory follow-ups against previously answered decisions), and inspect the **before/after delta panel** (`What changed` & `Known blockers & causes`).
6. Open **`05 / BRIEF & CHECKLIST`**, confirm `Pending capability reviews: 0` & `Pending AI requirements: 0`, and test copying the reviewed draft in **Markdown** and **Plain text** formats (preserving `"To be confirmed"` fields).

### Option B — Custom Synthetic Manual Mode (No AI Calls After Page Load)
Switch to **`⊕ Manual Mode`**, enter any synthetic project brief, add capabilities/requirements with verbatim quotes (live-checked in-browser before evaluation), and run the local engine (`Manual session`).

### Option C — Live AI Mode (Eligible Adults `18+` in India, Synthetic Input Only)
Paste a synthetic client brief in `01 / PROJECT INTAKE`, review the Google Gemini free-tier privacy notice, check the consent box, and click **`Analyze with AI →`**. (`/api/map-request` applies Vercel WAF rules: an India (`IN`) allowlist, `5 req / 60s` per-IP rate limit, and same-origin request header checks used as additional abuse friction rather than authentication.)

---

## Problem Statement & Solution

### The Discovery Problem
Freelancers, agencies, and product engineers lose time and margin when client onboarding starts with vague requests like *"Build a salon website where customers can request appointments"* or *"Let customers pay online without creating an account."* General-purpose LLMs routinely introduce silent assumptions during summarization:
- Treating generic **appointment requests** as either **manual staff queues** or **real-time slot reservation databases**.
- Treating **no account required / guest flow** as a blanket prohibition against optional accounts or staff authentication.
- Guessing **credit card / Stripe / Razorpay** checkouts solely from generic *"pay online"* wording.
- Mixing **builder deliverables**, **client-supplied assets**, and **explicit exclusions** into a single unverified checklist, or hallucinating missing timelines and scope boundaries.

### The BriefReady Solution
BriefReady separates concerns across three strict layers:

1. **Constrained Candidate Extraction + Normalization Guard:** An LLM (or offline fixture/manual form) only proposes structured `SemanticMappingCandidate` JSON paired with verbatim quotes. In Round 3, [`api/_lib/prompt.ts`](api/_lib/prompt.ts) and deterministic guard [`api/_lib/semanticNormalizer.ts`](api/_lib/semanticNormalizer.ts) strip unsupported narrow bindings while preserving verified broad facts under non-colliding fields and downgrading unsupported self-asserted claims to `Unclear`. Because exact source substring presence checks textual provenance rather than semantic truth, normalized proposals remain gated for mandatory human review.
2. **Deterministic Verbatim Verification & Decision Graph Engine:** Client-side TypeScript checks exact substrings (`quoteVerifier.ts`), runs fixpoint graph resolution across `8` capabilities and `36` decision nodes (`graphEngine.ts`, `decisionValidator.ts`), isolates hypothetical exploration (`scopeLens.ts`), ranks highest-leverage blockers (`questionRanker.ts`), and detects conflicting client replies.
3. **Human Verification & Export Governance:** AI candidates (`ai_candidate`), rejected items, unverified manual edits (`user_edited_unverified`), and hypothetical ScopeLens selections are blocked by engine gates from entering the confirmed builder checklist automatically. Unresolved items render explicitly as **`"To be confirmed"`**.

---

## Implemented Feature Inventory

| Area | Implemented Capabilities |
|---|---|
| **Intake & Safety** | `8,000`-character / `65,536`-byte input validation, `3` interactive sample scenarios, explicit unchecked privacy consent gated on `VITE_BRIEFREADY_PROVIDER_DISCLOSURE`, session-only memory disclosures, double-submit guards, `AbortController` request cancellation, and HTTP status-specific error recovery preserving user input |
| **Semantic Guard** | Dynamic registry prompt generation (omitting `potentialDeliverables`/`potentialDependencies` so suggested architecture items stay out of model prompts), untrusted-input instructions, deterministic `normalizeSemanticMappingProposal` stripping overbound booking/payment/auth/fulfillment/customization options without fabricating replacements |
| **Evidence Review Audit** | Capability-grouped audit cards (`REGISTRY.capabilities`), read-only sticky `Original sources` pane with interactive span highlighting, `RepeatedSpanPicker` for ambiguous repeated substring occurrences, `Pending` filter (`ai_candidate` only), **`Next pending review`** focus jump, and per-item `Verify meaning` / `Mark unclear` / `Reject` controls |
| **Decision Graph (`8` Modules / `36` Nodes)** | Fixpoint parent-child activation/suppression, `allowMultiple` compatibility pairs, actor-scoped exclusions (`customer` vs. `staff`/`admin`), distinct `prohibited` vs. `non_mandatory` vs. `optional` vs. `required` customer auth rules, `mergeGroup` deduplication, and `isActorCompatibleWithDecision` + capability checks |
| **Non-Mutating ScopeLens** | Deep-cloned simulation sandbox, `reconcileScopeLens` order-independent pruning on converged graphs, canonical option labels & invalidation notices, distinct empty-state semantics (no selection vs. valid zero modeled work vs. unresolved choices vs. incompatibility errors), visible suppressed questions, Actual vs. Simulated blocker cards, sticky impact pane |
| **Questions & Client Replies** | Priority ranking (`Blocker` → `dependencyImpact` → `Important` → `Clarification`), top-`8` active question cap, **Before & After change diff** (`diffProjectStatesAfterReply`), follow-up replies targeting previously answered applicable decisions (`14632a3`), contradictory reply `ConflictFlag` detection, explicit `Keep original` / `Supersede with reply` resolution with descendant pruning, and raw `sourceNote` provenance |
| **Brief & Gated Export** | Separated **Confirmed Deliverables Checklist (Builder Tasks)**, **Explicit Constraints & Exclusions**, and **Client Dependencies**; literal `"To be confirmed"` placeholders; inline wording vs. unverified-fact edit warnings; release/review gating (`ENGINE_RELEASE_VERIFIED = true`); Markdown & Plain text exports; `CopyBox` clipboard write + **`Select fallback text`** recovery |
| **Manual Mode** | Offline authoring for any client brief: add capabilities with actor/confidence/access-policy/exclusion flags, add explicit requirements with owner/polarity/optional decision bindings, real-time verbatim quote checking (`absent_evidence` / `invalid_evidence` / verified match preview), zero outbound AI calls after page load |
| **Brand Identity** | Custom charcoal & `#B9FF66` geometric `B`-monogram with integrated verification checkmark ([`public/favicon.svg`](public/favicon.svg), [`public/favicon.ico`](public/favicon.ico), [`index.html`](index.html), [`src/App.tsx`](src/App.tsx)) |

---

## Three Operating Modes

| Mode | Session Label | Input Source | Outbound Requests After Page Load | Primary Use Case |
|---|---|---|---|---|
| **Live AI Mode** | `Live AI session` | Arbitrary synthetic client request + opt-in consent | Single `POST /api/map-request` (`gemini-3.5-flash-lite`) | Live AI-assisted structured extraction in eligible regions (`IN` WAF + rate limits active) |
| **Offline Demo** | `Offline fixture` | `3` curated presets (`SAMPLE_REQUESTS` + `MOCK_MAPPINGS`) | **None** *(no AI calls)* | Reproducible judge & contributor walkthrough after loading the web app without API keys or quota |
| **Manual Mode** | `Manual session` | Any custom text + structured local capability/item builder | **None** *(no AI calls)* | Local offline scoping, privacy-sensitive drafts, and fallback when Live AI is unavailable |

---

## Guided Product Workflow

```text
  01 / PROJECT INTAKE ──▶ 02 / REVIEW AUDIT ──▶ 03 / SCOPELENS ──▶ 04 / QUESTIONS & REPLIES ──▶ 05 / BRIEF & CHECKLIST
   (Live AI / Offline       (Approve/Verify       (What-if         (Ask Top-8 Ranked &         (Readiness Gates +
    Demo / Manual Mode)      Verbatim Evidence)    Sandbox)         Resolve Conflicts)          Markdown / Plain Export)
```

Throughout steps `02`–`05`, an active **Guided Workflow Readiness Bar** monitors real-time counts for:
1. **Pending reviews** (human capability/requirement verifications still needed)
2. **Unresolved conflicts** (client replies contradicting prior facts or selections)
3. **Critical blockers** (unresolved `Blocker` decisions in the active graph)
4. **Open questions** (ranked clarification prompts awaiting client input)

Drafts, reviews, replies, and simulations stay strictly in **browser memory only** (zero `localStorage`, `sessionStorage`, or backend persistence).

---

## Technical Architecture & Stack

### End-to-End Pipeline

```mermaid
flowchart LR
  User["Client Request Text"] --> Intake["React Workspace UI (Vite + TS)"]
  Intake -->|"Live AI + Consent"| ClientApi["mapRequest.ts (8K chars / 65KB + 30s Abort)"]
  Intake -->|"Offline Demo / Manual"| Engine

  subgraph Server["Vercel Serverless Proxy (POST /api/map-request, Node 24 ESM)"]
    ClientApi --> ReqVal["requestValidation.ts (UTF-8 Streaming + Zod)"]
    ReqVal --> Guard["concurrencyGuard.ts (Cap 2 / Instance)"]
    Guard --> Adapter["llmAdapter.ts (Gemini 3.5 Flash-Lite, 22s, MINIMAL)"]
    Adapter --> StrictZod["mappingSchema.ts (Strict Zod Parse)"]
    StrictZod --> Normalizer["semanticNormalizer.ts (Round 3 Guard)"]
    Normalizer --> PostZod["Re-Validate Strict Schema"]
  end

  PostZod -->|"200 JSON / Sanitized Error"| Engine

  subgraph Engine["Deterministic Client Engine (src/engine/)"]
    QuoteVer["quoteVerifier.ts (Verbatim Span Proof)"] --> Graph["graphEngine.ts + decisionValidator.ts (36-Node Fixpoint)"]
    Graph --> Ranker["questionRanker.ts (Top-8 + Blockers)"]
    Graph --> Lens["scopeLens.ts (Deep-Clone Sandbox)"]
    Graph --> Brief["briefBuilder.ts (Separated Checklists + TBC)"]
  end

  Brief --> ReviewGate["Human Review & Conflict Gate"]
  ReviewGate -->|"ENGINE_RELEASE_VERIFIED = true"| Export["Markdown / Plain Text Export"]
```

### Technology Stack

| Layer | Technology | Role & Notes |
|---|---|---|
| **UI Framework** | React `^19.3.1`, TypeScript `^5.7.3` | Interactive single-page workspace ([`src/App.tsx`](src/App.tsx), [`src/components/Workspace.tsx`](src/components/Workspace.tsx)) |
| **Build & Bundling** | Vite `^6.4.6` | Production client bundle in `dist/`, SPA rewrites in [`vercel.json`](vercel.json) |
| **Schema Validation** | Zod `^3.24.2` | Strict shared mapping contract in [`src/shared/mappingSchema.ts`](src/shared/mappingSchema.ts) & request validation |
| **Serverless API** | Vercel Functions (`Node.js 24.x` ESM) | Web Standard fetch handler [`api/map-request.ts`](api/map-request.ts) deployed in `iad1` (`2048 MB`, `30s` max) |
| **AI Model** | Google Gemini `gemini-3.5-flash-lite` | Direct REST `generateContent` via [`api/_lib/llmAdapter.ts`](api/_lib/llmAdapter.ts) (`responseJsonSchema`, `4096` output tokens, `MINIMAL` thinking, `22,000 ms` timeout, `0` retries) |
| **Edge Security** | Vercel Standard Protection & Custom WAF | Anonymous `briefready-teal.vercel.app`, protected preview URLs, rate limit + geo + same-origin rules |
| **Test Suite** | Vitest `^3.0.9` | **23 test files / 193 tests**, including React SSR checks and native Node ESM serverless boot test |

---

## Deterministic Reasoning Engine & Decision Graph

BriefReady's engine ([`src/engine/`](src/engine/)) performs deterministic, order-independent scope evaluation across the canonical registry without LLM calls during reasoning:

1. **Verbatim Quote Verification ([`quoteVerifier.ts`](src/engine/quoteVerifier.ts)):** LLM-supplied offsets are never trusted. Every item's `quote` is matched against `originalRequest` (exact or whitespace-normalized span alignment without overlapping range reuse). Unmatched quotes trigger `invalid_evidence` (`unverified_quote`); empty quotes trigger `absent_evidence`; multiple source matches flag `ambiguous_evidence` (`hasAmbiguousEvidence: true`) requiring explicit user disambiguation before entering scope. *Verbatim substring presence establishes exact textual provenance only—it does not prove semantic truth, which requires conservative normalization and mandatory human review.*
2. **Evidence & Review Gate ([`questionRanker.ts`](src/engine/questionRanker.ts)):** `isItemConfirmedInScope` admits an item **only** when `status === 'Confirmed'`, `applicability` is valid, `reviewState === 'human_verified'`, `hasAmbiguousEvidence === false`, evidence status is clean, and every `EvidenceSpan` has `verified: true`.
3. **Fixpoint Graph Resolution ([`decisionValidator.ts`](src/engine/decisionValidator.ts), [`graphEngine.ts`](src/engine/graphEngine.ts)):**
   - Starts from baseline decisions + human-verified capabilities (applying actor-scoped exclusions where `suppressedWhenActorExcluded: true`, and enforcing `non_mandatory` customer access compatibility).
   - Iteratively converges `resolveActiveDecisionGraph` across verified initial requirement bindings (`validateDecisionSelection`, verifying actor compatibility via `isActorCompatibleWithDecision` and module alignment) and valid recorded client replies.
   - Prevents open bindings (`decisionId` without concrete non-`undecided` `selectedOptions`, unknown options, actor mismatches, or colliding unbound `item.field` names) from falsely resolving decisions.
4. **Conflict Detection & Descendant Pruning (`E6`):** Contradictory replies—against verified constraints (`non_mandatory`, exclusions), confirmed initial selections, or earlier replies—create explicit `ConflictFlag` entries blocking automatic scope changes until resolved via `Keep original` or `Supersede with reply` (which prunes orphaned downstream reply facts and re-evaluates cleanly).
5. **Priority Question Ranking & Brief Assembly ([`briefBuilder.ts`](src/engine/briefBuilder.ts)):** Orders open decisions (`Blocker` → `dependencyImpact` → `Important` → `Clarification`, capped at `8` visible questions), isolates Builder deliverables / Explicit exclusions / Client dependencies, renders unresolved sections literally as `"To be confirmed"`, and appends provenance notices for unverified manual edits.

---

## ScopeLens & Hypothetical-State Isolation

ScopeLens ([`src/engine/scopeLens.ts`](src/engine/scopeLens.ts), [`src/utils/scopeLensState.ts`](src/utils/scopeLensState.ts)) enables safe architectural exploration before asking or locking client decisions:

- **Deep-Clone Isolation:** Both `reconcileScopeLens` and `simulateScopeLens` clone capabilities, requirements, recorded replies, conflicts, and selections (`cloneValue`) so real `ProjectState` (`draftBrief`, `requirements`, `questions`, `blockers`) stays unmodified during simulated exploration.
- **Two-Phase Convergent Reconciliation:**
  - *Step 1 (Static Validation):* Validates every hypothetical option against `REGISTRY`, checks `incompatiblePairs`, enforces `allowMultiple`, and blocks selections on actor-excluded or `non_mandatory`-conflicting decisions (`required_account`).
  - *Step 2 (Fixpoint Graph Convergence):* Repeatedly evaluates active decisions against the final converged graph (`resolveActiveDecisionGraph`), ensuring insertion order never hides a parent switch that invalidates a child decision (e.g., switching `booking_workflow` from `live_reservation` -> `manual_approval` automatically prunes `reservation_state` while keeping unrelated `target_deadline` overrides intact).
- **Round 3 Suppressed-Question & UX Clarity:** Updated `reconcileScopeLens` (`df58a23`) compares unbounded full open question sets rather than truncating against the visible top-`8` preview list, while [`buildScopeLensPresentation`](src/utils/scopeLensState.ts) explicitly communicates zero-modeled-work outcomes (such as `primary_scope_boundaries`), canonical invalidation messages, and Actual vs. Simulated blocker counts.

---

## All 36 Decision Nodes

The canonical registry ([`src/engine/registry.json`](src/engine/registry.json)) organizes **36 decision nodes** (`4` project baseline + `32` capability-scoped across `8` modules). Bolded **(Round 3)** badges mark Round 3 additions and generalizations:

### Project Baseline Decisions (`4` nodes — always active)

| ID | Priority | Actor / Owner | Key Options & Modeling Role |
|---|---|---|---|
| `target_deadline` | Blocker | `general` / `client` | `fixed_date`, `flexible_window`, `undecided` (`mergeGroup: timeline`) |
| `primary_scope_boundaries` | Blocker | `general` / `shared` | `single_landing`, `multi_page_site`, `interactive_workflow`, `undecided` |
| `content_ownership` | Important | `client` / `client` | `client_provides_all`, `builder_placeholder_copy`, `shared_ownership`, `undecided` (`mergeGroup: content_assets`) |
| `definition_of_done` | Important | `general` / `shared` | `staging_signoff`, `production_launch`, `other`, `undecided` |

### Module Capability Decisions (`32` nodes across `8` modules)

| Capability Module | Decision ID | Priority | Activation / Dependency Rule | Options |
|---|---|---|---|---|
| **1. `display_catalog`** | `catalog_scope` | Important | Entry | `fixed_pages`, `service_listing`, `filterable_catalog`, `undecided` |
| *Display & Catalog* | `visual_references` | Clarification | Entry (`mergeGroup: visual_style`) | `client_provides_refs`, `existing_brand_guide`, `undecided` |
| **2. `capture`** | `capture_fields` | Important | Entry | `basic_contact`, `custom_intake`, `undecided` |
| *Lead & Data Capture* | `capture_destination` | Blocker | Entry (`allowMultiple`) | `email_forward`, `sheet_or_db_log`, `crm_webhook`, `undecided` |
| | `capture_confirmation` | Clarification | Entry | `inline_message`, `auto_reply_email`, `undecided` |
| **3. `booking`** | `booking_workflow` | Blocker | Entry (`mergeGroup: booking_workflow`) | `manual_approval` → activates `staff_approval`, `request_form_fields`; `live_reservation` → `slot_availability`, `reservation_state`, `booking_conflict_handling`; `hybrid` → `slot_availability`, `staff_approval`, `service_specific_approval`; `other`, `undecided` |
| *Booking & Scheduling* | `staff_approval` | Important | `booking_workflow` ∈ `[manual_approval, hybrid]` | `email_or_calendar_manual`, `staff_queue_portal` (activates `staff_authentication`), `undecided` |
| | `request_form_fields` | Important | `booking_workflow` ∈ `[manual_approval]` | `service_date_contact`, `with_staff_preference`, `undecided` |
| | `slot_availability` | Blocker | `booking_workflow` ∈ `[live_reservation, hybrid]` | `fixed_business_hours`, `staff_or_calendar_sync`, `undecided` |
| | `reservation_state` | Blocker | `booking_workflow` ∈ `[live_reservation]` | `managed_db`, `external_provider`, `undecided` |
| | `booking_conflict_handling` | Important | `booking_workflow` ∈ `[live_reservation]` | `lock_on_confirm`, `self_service_reschedule`, `undecided` |
| | `service_specific_approval` | Important | `booking_workflow` ∈ `[hybrid]` | `rule_by_service`, `rule_by_lead_time`, `undecided` |
| | `booking_deposit` | Clarification | Entry | `no_deposit`, `optional_deposit` / `required_deposit` (activates `payment_requirement`), `undecided` |
| **4. `orders`** | `order_workflow` | Blocker | Entry | `multi_item_cart`, `single_order_form`, `undecided` |
| *Orders & Fulfillment* | `order_fulfillment` | Important | Entry (`allowMultiple`) | `delivery` → `order_delivery_details`; `pickup_collection` → `order_pickup_details`; `digital`, `undecided` |
| | `order_delivery_details` **(Round 3)** | Important | `order_fulfillment` ∈ `[delivery]` | `flat_local_delivery`, `carrier_shipping_zones`, `other`, `undecided` |
| | `order_pickup_details` **(Round 3)** | Important | `order_fulfillment` ∈ `[pickup_collection]` | `single_store_hours`, `scheduled_pickup_slots`, `other`, `undecided` |
| | `order_customization` **(Round 3)** | Important | Entry | `customization_required` → `order_customization_details`; `standard_only`, `undecided` |
| | `order_customization_details` **(Round 3)** | Important | `order_customization` ∈ `[customization_required]` | `fixed_preset_options`, `pricing_lead_time_rules`, `other`, `undecided` |
| | `order_status_updates` | Clarification | Entry | `confirmation_only`, `full_status_tracking`, `undecided` |
| **5. `payments`** | `payment_requirement` **(Round 3 Updated)** | Blocker | Entry (`online_checkout` broadened) | `online_checkout` → `payment_methods`, `payment_gateway`, `refund_cancellation_policy`; `invoice_or_offline` → `refund_cancellation_policy`; `no_online_payment`, `undecided` |
| *Payments & Billing* | `payment_methods` **(Round 3)** | Important | `payment_requirement` ∈ `[online_checkout]` (`allowMultiple`) | `cards`, `digital_wallets`, `bank_or_local_methods`, `other`, `undecided` |
| | `payment_gateway` | Important | `payment_requirement` ∈ `[online_checkout]` | `stripe`, `razorpay_or_local`, `undecided` |
| | `refund_cancellation_policy` | Important | `payment_requirement` ∈ `[online_checkout, invoice_or_offline]` | `manual_refund_policy`, `automated_cutoff_refund`, `undecided` |
| **6. `access`** | `customer_authentication` | Blocker | Entry (`suppressedWhenActorExcluded: true`) | `guest_only`, `optional_account`, `required_account`, `undecided` |
| *Access & Auth* | `staff_authentication` | Important | Entry (`suppressedWhenActorExcluded: false`) | `staff_password_or_sso`, `magic_link_or_external`, `undecided` |
| **7. `admin`** | `admin_roles_permissions` | Important | Entry | `single_admin`, `multi_role`, `undecided` |
| *Admin & Ops* | `admin_operational_handling` | Important | Entry | `basic_queue`, `full_management`, `undecided` |
| **8. `content`** | `content_copy_source` | Important | Entry (`mergeGroup: content_assets`) | `client_copy`, `builder_copy`, `undecided` |
| *Content, Assets & Hosting* | `content_visual_assets` | Important | Entry (`mergeGroup: content_assets`) | `client_assets`, `stock_supplemented`, `undecided` |
| | `hosting_and_domain` | Clarification | Entry | `client_domain_ready`, `needs_domain_setup`, `undecided` |
| | `ongoing_editing_ownership` | Clarification | Entry | `static_dev_updates`, `client_cms`, `undecided` |

---

## Round 3 Commitments & Implementation Evidence

Round 3 executed across three parallel workstreams branched from official Round 2 baseline `c81a1f22d58b38ff79b997cfc2f0fc25126c8cb9` and integrated onto `round3/integration`:

### Commitment 1 — Expanded Reasoning Engine & Decision Graph (`round3/engine` · [`docs/round3/engine.md`](docs/round3/engine.md))

> “Expand and validate the deterministic reasoning engine to handle more complex client requirements, particularly customized orders, fulfillment workflows and optional customer accounts. Introduce richer conditional dependencies and distinguish partially specified requirements from fully resolved decisions. Users will receive more relevant clarification questions, broader scope coverage and fewer unsupported assumptions. We will evaluate the expanded engine using a held-out set of client requests and compare its results against direct LLM prompting.”

- **Completed Implementation:** Expanded `registry.json` from `31` to `36` decisions (`order_customization`, `order_customization_details`, `order_delivery_details`, `order_pickup_details`, `payment_methods`), broadened `payment_requirement.online_checkout` to `"Online payment checkout"`, added actor/capability binding checks (`isActorCompatibleWithDecision`), separated partial broad facts from open choices (`E1`), distinguished `non_mandatory` customer access (`"without creating an account"`) from exclusion bans (`E4`), hardened contradictory-reply descendant pruning (`E6`), and switched `reconcileScopeLens` suppression diffs to compare unbounded full open question sets (`df58a23`).
- **Offline Verification:** `tests/round3-engine.test.ts` (`12` tests) and `tests/round3-integration.test.ts` (`3` tests) pass (`0` failures).
- **Partial Empirical Comparison:** Full six-case comparative validation remains **unfinished** (`1 / 6` matched pairs completed across two stopped pilot runs with `0` automatic retries): Run 1 executed `2` attempts (`1` `HTTP 200`, `1` upstream `HTTP 503`, `0` pairs); the separately documented Run 2 follow-up pilot executed `4` attempts (`3` successes, `1` upstream `HTTP 503`, `1` completed pair, `8` unattempted slots; see [Section B](#b-comparative-evaluation-results)). One genuine matched comparison is available, establishing no general superiority claim.

### Commitment 2 — Semantic Mapping Hardening & Provider Reliability (`round3/backend` · [`docs/round3/backend.md`](docs/round3/backend.md))

> “Strengthen AI-to-engine semantic mapping by detecting unsupported decision bindings, preserving partially confirmed requirements and improving the handling of contradictory client replies. Add targeted recovery controls for provider failures and clearer quota-aware fallback behavior. Users will experience fewer incorrect AI interpretations, more reliable requirement verification and a smoother transition to Manual Mode when Live AI is unavailable. Regression tests will validate these improvements against ambiguous, conflicting and incomplete requests.”

- **Completed Implementation:** Added deterministic proposal guard [`api/_lib/semanticNormalizer.ts`](api/_lib/semanticNormalizer.ts) alongside tightened V3 prompt rules ([`api/_lib/prompt.ts`](api/_lib/prompt.ts)) to strip unsupported bindings (`booking_workflow`, `customer_authentication`, guessed payment methods/gateways, negated/conditional phrases), keep broad verified facts under non-colliding fields (`booking_capability`, `online_payment_capability`, `customer_access_preference`, etc.), and downgrade unsupported self-asserted claims to `Unclear`; added fail-fast per-instance concurrency admission (`DEFAULT_MAX_CONCURRENT_GENERATIONS = 2`, guaranteed `finally` slot release) in [`api/_lib/concurrencyGuard.ts`](api/_lib/concurrencyGuard.ts) and [`api/map-request.ts`](api/map-request.ts), `concurrency_limit` failure diagnostics, client `AQ.`/`AIza` redaction, `403` guidance, and `Retry-After` display without auto-retries in [`src/utils/mapRequest.ts`](src/utils/mapRequest.ts); added follow-up contradictory reply targeting via coordinator-led integration (`14632a3`).
- **Offline & Mocked Regression Validation:** `api/_tests/_round3SemanticAndConcurrency.test.ts` (`18` tests), `src/utils/mapRequest.test.ts` (`24` tests), `api/_tests/_schemaAndPrompt.test.ts` (`6` tests), `api/_tests/_nativeNodeEsm.test.ts` (`1` test), and `tests/round3-ux.test.ts` (`6` tests) pass. *(Pre-branding Preview Live AI ran twice—`HTTP 502` from upstream `503` on attempt 1, `HTTP 200` in `2080 ms` on attempt 2—and was not systematically benchmarked on final Production.)*

### Commitment 3 — Guided Review Workflow, ScopeLens UX & Readiness (`round3/ux` + integration · [`docs/round3/ux.md`](docs/round3/ux.md))

> “Build a guided requirement-review workflow that prioritizes critical blockers, groups related evidence, tracks unresolved decisions and helps users work through complex client requests with less manual navigation. Improve the connection between client replies, resolved decisions and brief readiness so users can clearly understand what changed, what remains unanswered and what prevents final sign-off. Validate the improved workflow through structured usability testing with intended users, measuring clarification effort, review completion and question relevance.”

- **Completed Implementation:** Added capability-grouped Evidence Review, `.workflow-bar`, **`Next pending review`** focus jump, 4-cause blocker diagnosis, canonical client-reply change diff (`diffProjectStatesAfterReply` in [`src/utils/guidedWorkflow.ts`](src/utils/guidedWorkflow.ts)), `Select fallback text` copy recovery, ScopeLens UX Refinement (`UX-SL1`–`UX-SL5` in [`src/utils/scopeLensState.ts`](src/utils/scopeLensState.ts)), contradictory follow-up reply selection (`14632a3`), and monogram/favicon branding (`2fe0d9b`).
- **Automated, Acceptance & Browser Verification:** `tests/round3-ux.test.ts` (`6` tests), `tests/round3-ux-scopelens.test.ts` (`4` tests), anonymous unauthenticated headless Chrome E2E verification on Production (`https://briefready-teal.vercel.app/`), and Sneha Baidya's internal `15/15` Production acceptance pass (`0` failures, `0` untested checks).
- **Formative Empirical Validation (`U7`):** Completed formative observation with two consented external adult participants (`P1`, `P2`) on SHA `2fe0d9b59b08dfabe07403f5493a2d708a7353dd` using genuine Manual Mode (`mean total time: 400.5s`, `mean question relevance: 4.5/5`, both completed all five tasks unassisted and copied the reviewed brief cleanly; see [Section C](#c-intended-user-usability-testing-u7)).

---

## Round 2 vs. Round 3 Evolution

| Dimension | Round 2 (`c81a1f2`) | Round 3 (`2fe0d9b`) |
|---|---|---|
| **Decision Graph Size** | `8` capabilities / `31` decision nodes | `8` capabilities / **`36` decision nodes** (+customization, delivery/pickup details, payment methods) |
| **Test Suite** | `148` tests / `18` suites | **`193` tests / `23` suites** |
| **Semantic Overbinding Guard** | Prompt rules + schema validation | Prompt + deterministic **`semanticNormalizer.ts`**, non-colliding broad fields, `Unclear` downgrade on self-asserted claims, negation/conditional scoping |
| **Customer Account Semantics** | Excluded vs. open vs. required | Distinct **`prohibited`** vs. **`non_mandatory`** vs. **`optional`** vs. **`required`** (guest/optional allowed without conflating with ban) |
| **Concurrency & Resilience** | Per-request timeout & error codes | Per-instance **concurrency cap `2`** (fail-fast `429`), `concurrency_limit` telemetry, `AQ.` token redaction, `403` & `Retry-After` guidance |
| **Evidence Review & Replies** | Flat review list; resolved decisions omitted from reply dropdown | **Capability-grouped Audit**, `Next pending review`, **4-cause blockers**, **before/after reply diff**, follow-up replies on answered decisions (`14632a3`) |
| **ScopeLens Exploration** | Basic simulation diff; truncated suppression | Full **unbounded suppression diff**, zero-work vs. unresolved empty states, canonical invalidation banners, sticky impact column |
| **Product Branding** | Wordmark text only (`favicon.ico` 404) | Custom `#191A23` / `#B9FF66` **`B`-monogram SVG & `.ico` favicons** |

---

## Backend Reliability, Privacy & Security Safeguards

- **Server-Side Input & Size Enforcement ([`requestValidation.ts`](api/_lib/requestValidation.ts)):** Enforces `POST`-only requests (`405`), `application/json` media types (`415`), streaming UTF-8 byte capping at **`65,536` bytes** (`413`), non-empty `requestText` ≤ **`8,000` characters**, and explicit `consentGiven: true` (`400 CONSENT_REQUIRED`), preserving raw whitespace without coercion.
- **Per-Instance Admission Cap & Single-Attempt Execution ([`concurrencyGuard.ts`](api/_lib/concurrencyGuard.ts), [`llmAdapter.ts`](api/_lib/llmAdapter.ts)):** Allows at most **`2` concurrent Gemini calls per running serverless instance** without queueing (releasing slots in `finally` on success, timeout, or error) and executes strictly **one call per consented click** (`22,000 ms` server timeout, `30,000 ms` client abort timeout, `4096` max output tokens, `thinkingLevel: MINIMAL`, zero auto-retries).
- **Untrusted Input Prompting & Strict Schema Controls ([`prompt.ts`](api/_lib/prompt.ts), [`mappingSchema.ts`](src/shared/mappingSchema.ts)):** Combines `Untrusted Source Boundary` system prompt instructions with strict `.strict()` Zod object validation (rejecting unknown keys), verbatim quote matching, and human review gates as defense-in-depth mitigation—rather than claiming universal immunity against adversarial prompt manipulation.
- **Zero-Secret Sanitization & Cache Prevention ([`httpErrors.ts`](api/_lib/httpErrors.ts)):** Every response sets `Cache-Control: no-store`. Server error logs emit only the allowlisted JSON event `briefready.map_request.llm_error` (`errorCode`, numeric `statusCode`, allowlisted `failureStage`)—never prompts, model text, stack traces, headers, or credentials. Client UI sanitizers redact `AIza*`, `AQ.*`, and `GEMINI_API_KEY`.
- **Edge & Deployment Protection:** Production domain `https://briefready-teal.vercel.app/` serves anonymously while historical/direct deployment URLs remain behind Vercel SSO (`302`). Three Vercel Custom WAF rules apply to `/api/map-request`: `rule_rate_limit_api_map_request_ihQyfY` (`5 req / 60s` per IP), `rule_india_only_on_api_map_request_r1zgdV` (`IN` allowlist for the Live AI demo endpoint), and `rule_same_origin_friction_on_api_map_request_0CDw0g` (**additional abuse friction, not cryptographic authentication**).

---

## Installation, Development, Testing & Build

- **Recommended Runtime:** **Node.js 24** (matching the deployed `nodejs24.x` Vercel serverless environment).
- **Also Verified:** Independent clean-clone installation, offline verification, and dev/build checks also succeeded on **Node.js 26.14.0** with **npm 11.21.3**. Other Node.js versions have not been independently verified.

### macOS / Linux / Git Bash

```bash
git clone https://github.com/Optimus-9/CodeAstra---BriefReady.git
cd CodeAstra---BriefReady
npm ci              # Install exact dependencies from package-lock.json
npm run typecheck   # TypeScript static verification (tsc --noEmit)
npm test            # Execute all 23 Vitest suites (193 tests, 0 live AI calls)
npm run build       # Production Vite bundle into dist/
npm run dev         # Start local Vite dev server (http://localhost:5173/)
```

### Windows PowerShell (`npm.cmd`)

```powershell
git clone https://github.com/Optimus-9/CodeAstra---BriefReady.git
cd CodeAstra---BriefReady
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run dev
```

> **Note:** After initial local static assets load, `npm run dev` runs the full React client application (Project Intake, Offline Demo, Manual Mode, ScopeLens, Brief Export) with zero outbound AI calls. Exercising the serverless endpoint `/api/map-request` locally requires a Node 24 ESM / Vercel environment configured with the variables below.

---

## Optional Live AI Environment Configuration

Live AI is strictly optional; **Offline Demo** and **Manual Mode** operate completely without environment variables. To enable `POST /api/map-request` and the opt-in consent checkbox in a deployment or Vercel environment:

| Variable | Visibility | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | **Server-only** *(never `VITE_`)* | Google Gemini API key read exclusively inside `api/_lib/llmAdapter.ts` (`x-goog-api-key` header) |
| `GEMINI_MODEL` | **Server-only** *(never `VITE_`)* | Must match `APPROVED_GEMINI_MODEL` (`gemini-3.5-flash-lite`); unsupported models fail cleanly (`CONFIGURATION_ERROR`) |
| `VITE_BRIEFREADY_PROVIDER_DISCLOSURE` | Public build-time string | Deployment-owner disclosure text enabling the opt-in consent checkbox on `01 / PROJECT INTAKE`; when unset, Live AI stays safely disabled |

Secret-bearing local env files (`.env`, `.env.local`, `.env.*`) are excluded in [`.gitignore`](.gitignore) and must never be committed.

---

## Verification Evidence & Evaluations

To maintain strict traceability across Round 3 milestones, verification results explicitly distinguish the **pre-branding tested SHA `14632a3375f0704cff83179295093c1da8e8eb14`** from the **deployed branded application SHA `2fe0d9b59b08dfabe07403f5493a2d708a7353dd`** (which differs only by logo & favicon assets across `index.html`, `src/App.tsx`, `src/index.css`, `public/favicon.svg`, and `public/favicon.ico`) and subsequent documentation updates to `README.md`.

### A. Established Automated, Clean-Clone, Live AI & Production Verification

- **Automated Verification (`2fe0d9b59b08dfabe07403f5493a2d708a7353dd`):**
  - `npm run typecheck`: exited `0` (`0` TypeScript errors)
  - `npm test`: **23 / 23 suites passed, 193 / 193 tests passed** (`0` failed, `0` skipped; includes `api/_tests/_nativeNodeEsm.test.ts` compiling `api/map-request.ts` + importing `registry.json` under native Node ESM)
  - `npm run build`: exited `0` (`58` modules transformed into `dist/`)
  - `git diff --check`: exited `0`
- **Cross-Team & Integration Verification:** Engine (`round3/engine`), AI/Backend (`round3/backend`), and UX (`round3/ux`) tracks were independently verified against their workstream checks, integrated onto `round3/integration` (`02ec9eb`), and updated with coordinator-led integration fixes (`14632a3`, `2fe0d9b`).
- **Independent Clean-Clone Reproducibility (`14632a3375f0704cff83179295093c1da8e8eb14`):** Independent clean-clone installation (`Node.js 26.14.0`, `npm 11.21.3`) and full keyless **Offline Demo** workflow passed on the pre-branding integrated checkpoint.
- **Hosted Protected Preview Live AI Validation (`14632a3375f0704cff83179295093c1da8e8eb14` on `dpl_DjJsciC2ifAP9YCuKRGg5zLPszP4`):**
  - **Attempt 1 (Dec 14, 2026, `20:35:10 IST`):** Upstream Gemini returned `HTTP 503`, safely mapped to application `HTTP 502` (`1858 ms` function duration), preserving the client's original input with Retry and Manual Mode controls intact.
  - **Attempt 2 (Dec 14, 2026, `20:52:47.064 IST`):** `POST /api/map-request` succeeded with **`HTTP 200`** and a **`2080 ms`** function duration. Owner-observed interactive review completed all pending items (`5 → 0`), reduced open questions (`7 → 6`) and critical blockers (`4 → 3`), suppressed customer-authentication questions after reviewing customer account exclusion, preserved ScopeLens isolation, and exported reviewed Markdown cleanly. *(Two hosted invocations do not establish an uptime SLA or held-out accuracy rate.)*
- **Final Branded Production Release Verification (`2fe0d9b59b08dfabe07403f5493a2d708a7353dd` → `dpl_AQHD1W7j2QC8BRaCM5FuoonhR1MJ`):**
  - **Keyless-Only Production Scope:** Final Production was verified anonymously through keyless workflows (`Offline Demo` and `Manual Mode`); **Live AI was not invoked again on final Production** (`0` outbound calls to `/api/map-request`).
  - **Internal Team Acceptance (Sneha Baidya):** Personally confirmed **15 / 15** acceptance checks passed (`0` failures, `0` untested checks) on the final public Production website (`https://briefready-teal.vercel.app/`). Exact browser and viewport details were not supplied; this reflects internal acceptance testing rather than independent participant research.
  - **Platform, Security & Assets:** Anonymous HTTP `200` on `https://briefready-teal.vercel.app/`, `/favicon.svg` (`image/svg+xml`, `200`), `/favicon.ico` (`image/vnd.microsoft.icon`, `200`), historical/direct deployment URLs locked behind Vercel SSO (`302`), rollback target `dpl_GFwWUTnUcvu8Ps6vumA34oMswLN7` preserved, and all `3` WAF rules enforcing (`403` on un-referered API probes). Static inspection of the served Production client bundle found no exposed API key patterns (`AIzaSy`), internal evaluation paths, or direct provider endpoints *(confirming absence of exposed credentials in scanned assets rather than proving universal security)*.
  - **Anonymous Isolated Browser E2E Check:** Verified `28×28` px monogram at `1440×900` desktop and `24×24` px monogram at the mobile breakpoint (`504 px` minimum Chromium headless viewport width triggered on `resize_page(390, 844)`, with `scrollWidth <= innerWidth` and `0` console errors), full **Offline Demo** flow (`8/8` review approvals, ScopeLens sandbox + clear, `q_booking_workflow` reply, `822`-char Markdown & `795`-char Plain text clipboard export), and full synthetic **Manual Mode** veterinary clinic flow (`6/6` reviews, ScopeLens isolation, `q_booking_workflow` reply, `886`-char Markdown & `859`-char Plain text export).

---

### B. Comparative Evaluation Results

> **Status: UNFINISHED SIX-CASE VALIDATION (`1 / 6` MATCHED PAIR COMPLETED ACROSS TWO STOPPED PILOT RUNS)** — Both runs followed their predefined stop rules with zero automatic retries against SHA `2fe0d9b59b08dfabe07403f5493a2d708a7353dd`. While one genuine matched pair comparison (`n = 1`) is available from the Run 2 follow-up pilot, full six-case comparative validation remains unfinished and establishes **no general superiority claim**.

- **Pre-Approved Reference Set:** Planned `6` paired synthetic cases (maximum `12` generation attempts per run, `0` automatic retries). The reference set comprised `43` explicit fact units and `29` critical-gap groups, approved prior to execution through an AI-assisted internal human review.
- **Pilot Run Accounting (`0` automatic retries · stop rules triggered by upstream `HTTP 503`):**
  - **Run 1 (`2` attempts · `10` unexecuted · `0` completed pairs):** BriefReady succeeded once (`HTTP 200`, `7139 ms` handler duration; `7648` prompt, `1115` completion, `8763` total tokens; `4` capability candidates, `23` requirement items, `8` clarification questions, `4` blockers; `8/8` requirement and `4/4` capability quotes matched verbatim; observed conservative fulfillment downgrading & redundant pre-review questions); the direct LLM baseline hit `1` upstream `HTTP 503` failure.
  - **Run 2 Follow-Up Pilot (`4` attempts · `8` unattempted slots · `1` completed pair):** `3` successful executions and `1` upstream `HTTP 503` failure stopping the run.
- **Completed Pair Comparison (Run 2, `1` matched pair — exploratory `n = 1`):**

| Measure (Run 2 Completed Pair) | BriefReady | Direct LLM Prompting |
|---|---:|---:|
| **Exact requirement quotations** | `8/8` | `9/9` |
| **Clarification question rows** | `8` | `2` |
| **Preliminary AI-assisted critical-gap assessment** | `2/5` | `2/5` |
| **Adapter duration** | `4766 ms` | `3389 ms` |
| **Total tokens** | `8773` | `1055` |

- **Qualitative Trade-Off on the Completed Pair:** BriefReady conservatively downgraded two supported requirements, whereas direct prompting preserved them more explicitly; both approaches missed important operational gaps (`2/5` preliminary critical-gap assessment each).
- **Disclosure Scope:** No broader superiority metrics, private cases, gold annotations, or private file paths are published here.

---

### C. Intended-User Usability Testing (`U7`)

Two anonymized adult external participants (`P1`, `P2`) consented to observation and tested the final application SHA `2fe0d9b59b08dfabe07403f5493a2d708a7353dd` using genuine **Manual Mode** (`0` Gemini calls; facilitator protocol in [`docs/round3/ux.md`](docs/round3/ux.md#L79-L109)). Both completed all five tasks unassisted and copied the reviewed brief cleanly:

| Metric | P1 | P2 |
|---|---:|---:|
| **Primary workflow** | 275s | 342s |
| **ScopeLens task** | 78s | 106s |
| **Total elapsed** | 353s | 448s |
| **Review actions** | 4 | 5 |
| **Questions inspected** | 6 | 8 |
| **Wrong turns** | 0 | 1 |
| **Hints** | 0 | 0 |
| **Question relevance** | 5/5 | 4/5 |
| **Export success** | Yes | Yes |

- **Aggregate Formative Measures:** Mean total time: **400.5 seconds** · Mean question relevance: **4.5 / 5**.
- **ScopeLens Comprehension & Observed Friction:** Both participants understood hypothetical-state isolation and cleared ScopeLens simulations cleanly. Observed friction points were **manual quote capture**, **mode discoverability**, **technical vocabulary**, and **below-fold ScopeLens controls**.
- **Study Scope Note:** This is a small formative evaluation, not a controlled experiment against Round 2. Exact session dates and participant browser configurations were not supplied.

---

## Team Contributions & Responsible AI Disclosure

- **Siddharth Nigam (`round3/engine`)** — Deterministic reasoning engine ownership ([`src/engine/`](src/engine/)), `36`-node canonical registry ([`src/engine/registry.json`](src/engine/registry.json)), canonical types ([`src/types/brief.ts`](src/types/brief.ts)), non-mutating **ScopeLens** & `reconcileScopeLens`, conflict descendant pruning, unbounded ScopeLens suppression diffs, and Round 2/3 engine regression suites ([`docs/round3/engine.md`](docs/round3/engine.md)).
- **Sushovan Baksi (`round3/backend` & Release)** — Serverless AI mapping proxy ([`api/map-request.ts`](api/map-request.ts)), `gemini-3.5-flash-lite` adapter & V3 dynamic prompt (`api/_lib/`), strict shared schema ([`src/shared/mappingSchema.ts`](src/shared/mappingSchema.ts)), Round 3 deterministic `semanticNormalizer.ts` overbinding guard, per-instance concurrency guard, client error recovery ([`src/utils/mapRequest.ts`](src/utils/mapRequest.ts)), Node 24 ESM & Vercel Production/WAF release orchestration ([`docs/round3/backend.md`](docs/round3/backend.md)).
- **Sneha Baidya (`round3/ux`)** — Frontend and UX workspace ownership ([`src/App.tsx`](src/App.tsx), [`src/components/Workspace.tsx`](src/components/Workspace.tsx)), capability-grouped Review Audit, `.workflow-bar`, canonical reply diffing ([`src/utils/guidedWorkflow.ts`](src/utils/guidedWorkflow.ts)), ScopeLens UX Refinement & impact presentation ([`src/utils/scopeLensState.ts`](src/utils/scopeLensState.ts)), privacy/consent & Manual Mode UX, `CopyBox` fallback recovery, UX/SSR/ScopeLens regression suites ([`docs/round3/ux.md`](docs/round3/ux.md)), and internal `15/15` Production acceptance verification.
- **Coordinator-Led Integration & Final Release Work** — Controlled integration of the three Round 3 tracks onto `round3/integration` (`02ec9eb`), the integrated **J5** contradictory follow-up reply workflow correction & regression coverage (`14632a3`), the custom geometric SVG/ICO brand identity patch (`2fe0d9b`), anonymous Production/reproducibility verification, and execution of the comparative pilot runs (Run 1 stopped at `2/12` attempts; Run 2 follow-up pilot completed `1` matched pair across `4` attempts before stopping under its rule).

### Responsible AI & Development Disclosures
- **Free-Tier Data Usage & Adult Eligibility:** When using **Live AI**, requests go to Google Gemini's free-tier API, where Google may use submitted content and responses to improve products and services, and human reviewers may process submitted inputs ([`src/utils/privacy.ts`](src/utils/privacy.ts)). Only eligible adults (`18+`) in supported regions should run Live AI, using **synthetic or properly redacted requests only** (never PII, real client confidential documents, or credentials). After initial page assets load, **Offline Demo** and **Manual Mode** do not transmit project requests or review data off-device.
- **AI Coding Assistance:** The team used AI coding assistants during architecture exploration, drafting, refactoring, documentation, and automated test creation. All security invariants, deterministic graph behavior, registry definitions, tests, and deployment configurations were independently reviewed and directly verified by the team.

---

## Known Limitations & Future Roadmap

### Known Limitations
- **Free-Tier Live AI Volatility, Regional Gate & Per-Instance Concurrency:** Public Live AI uses a shared free-tier `gemini-3.5-flash-lite` quota (`15 RPM` / `250,000 TPM` / `500 RPD` were historical observed limits during release preparation, not guaranteed current availability), can experience transient upstream `503` failures, allows `2` concurrent generations per Vercel Node instance without cross-instance distributed KV tracking, and restricts `/api/map-request` via an India (`IN`) WAF allowlist, `5 req / 60s` per-IP limit, and same-origin request headers (used as additional abuse friction, not authentication). After initial static web-asset loading, **Offline Demo** and **Manual Mode** require no AI calls or quota.
- **In-Memory Session Scope Only:** Refreshing or closing the browser clears current work by design (`no database` / `no web storage`).
- **Curated 8-Module Web App Domain:** Domain capabilities outside the `8` supported modules stay quarantined in `unmappedCandidates` and cannot enter confirmed deliverables automatically.
- **Lexical Normalizer Trade-Off & Read-Only Review Bindings:** [`semanticNormalizer.ts`](api/_lib/semanticNormalizer.ts) uses conservative rule coverage over the `8` guarded decision families while letting unguarded families fall back cleanly to prompt instructions, verbatim quote verification, and human review; `Workspace` Review renders AI-proposed `decisionId`/`selectedOptions` read-only rather than providing a one-click button to accept text while detaching a decision binding; and [`reconstructMappingFromState`](src/engine/graphEngine.ts) prepends the unquoted-item warning prefix repeatedly if an unquoted manual requirement remains across edits (without impacting scope blocking or exports).
- **Readiness ≠ Legal Sign-Off:** `"No known critical blockers"` reflects zero open `Blocker` nodes or unresolved conflicts in the decision graph—human client confirmation is still mandatory.

### Future Roadmap
1. **Optional Encrypted Project Persistence & Shareable Client Clarification Links** so builders can send ranked questions directly to clients and ingest verified replies.
2. **Interactive Binding Controls in Review Audit** letting reviewers approve an extracted feature while explicitly detaching or swapping an overbound `decisionId`.
3. **Expanded Domain Registries** (e.g., B2B SaaS portals, mobile companion scopes, API/webhook integrations) built cleanly on the same data-driven registry contract.
4. **Structured PDF / Issue-Tracker Exports** (Markdown checklist directly into GitHub Issues, Linear, or client approval PDFs).
5. **Completed Comparative Evaluation & Addressing `U7` Formative Friction:** Execute all `6` paired comparative cases cleanly (plus tune conservative downgrading of supported requirements and pre-review redundant clarification questions while improving critical-gap recall), and streamline manual quote capture, mode discoverability, client-facing terminology, and above-the-fold ScopeLens controls observed in `U7`.

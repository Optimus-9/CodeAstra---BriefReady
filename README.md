# BriefReady — See the Scope Before You Build

> **Round 2 Hackathon MVP**  
> Turn vague client requests into verified, actor-scoped deliverables, explicit exclusions, prioritized clarification questions, and non-mutating **ScopeLens** what-if simulations — with zero silent invention.

---

## Architecture Justification

Freelance and agency discovery fails when an LLM quietly fills in missing requirements ("modern website" becomes 5 unrequested pages, "request appointments" becomes live calendar locking, and client assets look like developer deliverables).

BriefReady separates **untrusted semantic extraction** from **deterministic scope reasoning**:

1. **LLM / Manual Mapping Boundary (`SemanticMappingCandidate`):**  
   A single structured proxy call (`/api/map-request`, or offline **Manual Mode** with zero AI calls) maps the raw request onto 8 curated capability modules, explicit items, vague phrases, and out-of-domain `unmappedCandidates`.
2. **Exact Verbatim Quote Verification (`src/engine/quoteVerifier.ts`):**  
   Every AI-extracted capability, item, and vague term must pass verbatim substring verification (`sourceText.slice(start, end) === quote`). LLM character offsets are never trusted; unverified quotes are downgraded/flagged as `unverified_quote` so they cannot enter confirmed scope.
3. **Deterministic Local Graph Core (`src/engine/`):**  
   Pure in-memory TypeScript (`<100ms`, zero React/DOM/network calls) handles actor-scoped exclusions (`No customer accounts` suppresses customer login while preserving staff/admin auth), conditional branching, cycle-safe dependency deduplication, reply conflict detection, question ranking, and draft brief generation.
4. **Non-Mutating ScopeLens (`src/engine/scopeLens.ts`):**  
   Simulates hypothetical architecture branches (`manual_approval`, `live_reservation`, `hybrid`, `other`, `undecided`) on a deep-cloned state without ever mutating confirmed requirements or the draft brief.

---

## 8-Module Capability Graph Overview

All reasoning runs over 8 curated modules defined in [`src/engine/registry.json`](src/engine/registry.json) plus 4 core baseline decisions (`target_deadline`, `primary_scope_boundaries`, `content_ownership`, `definition_of_done`):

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

### Strict Output Separation

BriefReady never mixes obligations into a single list. Every verified item is routed into one of three distinct sections:

1. **Confirmed Deliverables Checklist** — Builder tasks only (`polarity: 'positive'`, `owner: 'builder'`).
2. **Explicit Constraints & Exclusions** — Negative boundaries (e.g., `No customer accounts`).
3. **Client Dependencies** — Client-owned inputs (e.g., `Client supplies logo`).

Any unresolved field renders literally as **`"To be confirmed"`**, and readiness is reported strictly via **`KnownBlockersSummary`** (`Known blockers remain` vs. `No known critical blockers (human review still required)`) — never as a `"100% ready"` score.

---

## API, Library & AI Disclosure

- **Runtime & Build Libraries:** TypeScript, Zod (`zod` for schema validation), Vitest (`vitest` for unit/integration tests), React + Vite (frontend UI, owned separately), Vercel Serverless Functions (`/api/*`, owned separately).
- **Live LLM Proxy (`/api/map-request`):**
  - **Provider / Model:** Pending integration of Sushovan Baksi's serverless `/api/map-request` proxy (not yet connected in this core-engine workspace).
  - **Prompt / Schema Contract:** Outputs strict `SemanticMappingCandidate` JSON validated via Zod (`src/types/brief.ts`).
  - **Measured Latency, Cost & Accuracy:** Not yet measured — live latency, token cost, and extraction accuracy benchmarks will be recorded only after `/api/map-request` is integrated and tested against the live model endpoint.
- **Offline / No-AI Fallback:** Manual Mode (`createManualMapping`) and pre-verified fixture presets (`src/data/mockMappings.ts`) execute the complete reasoning pipeline locally with zero external API calls.

---

## Team Contributions

- **Sneha Baidya** — React Frontend UI, ScopeLens Interactive Controls, Manual Mode Builder & Clipboard Workflows
- **Sushovan Baksi** — Serverless LLM Mapping Proxy (`/api/map-request`), Zod Output Validation & Prompt Engineering
- **Siddharth Nigam** — Frozen TypeScript Contracts (`src/types/brief.ts`), 8-Module Graph Registry (`registry.json`), Deterministic Reasoning Engine (`src/engine/`), Verification Fixtures, Vitest Suite & Vercel Release Config

---

## Verification Commands

```bash
npm run typecheck   # Runs tsc --noEmit
npm test            # Runs Vitest unit & integration suite
```

---

## Known Limitations

- **Session-Local State:** No database or user authentication; state lives in browser session memory and exports via plain text / Markdown copy.
- **Curated 8-Module Boundary:** Specialized domain workflows outside the 8 MVP modules (e.g., drone telemetry or HIPAA storage) are surfaced strictly as review-only `unmappedCandidates` and never auto-converted into builder checklist items.
- **Deterministic Conflict Detection:** Reply contradiction detection checks structured `decisionId` / `capabilityId` conflicts, actor-scoped exclusions, and deterministic linguistic patterns; nuanced prose contradictions outside those patterns require human review in the UI.
- **Blocker Status Is Not Completeness Proof:** `"No known critical blockers (human review still required)"` confirms no open `Blocker` decisions or unresolved conflicts remain in the active graph — human sign-off is always required.

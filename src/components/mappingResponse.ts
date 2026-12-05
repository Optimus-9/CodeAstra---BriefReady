import { z } from 'zod';

// Interim guard for the original frozen contract, not the future shared schema.
// Reject unsupported metadata rather than silently dropping it. Replace this
// validator with the agreed browser-safe shared schema during integration.
const capability = z.enum(['display_catalog', 'capture', 'booking', 'orders', 'payments', 'access', 'admin', 'content']);
const actor = z.enum(['customer', 'staff', 'admin', 'client', 'builder', 'general']);

const mappingSchema = z.object({
  goal: z.string(),
  capabilities: z.array(z.object({
    id: capability,
    actor,
    applicability: z.enum(['candidate_active', 'excluded']),
    constraint: z.string().optional(),
    quote: z.string(),
    confidence: z.enum(['high', 'uncertain']),
  }).strict()),
  explicitItems: z.array(z.object({
    field: z.string(),
    value: z.string(),
    status: z.enum(['Confirmed', 'Unclear']),
    polarity: z.enum(['positive', 'negative_constraint']),
    owner: z.enum(['builder', 'client', 'shared']),
    actor,
    quote: z.string(),
    reason: z.string(),
    capabilityId: capability.optional(),
  }).strict()),
  vagueTerms: z.array(z.object({
    term: z.string(),
    category: z.enum(['subjective', 'temporal', 'open_scope', 'conditional', 'dependency', 'conflict']),
    quote: z.string(),
    reason: z.string(),
  }).strict()),
  unmappedCandidates: z.array(z.object({
    label: z.string(),
    quote: z.string(),
    proposedDecisions: z.array(z.string()),
    rationale: z.string(),
  }).strict()),
}).strict();

export const responseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), mapping: mappingSchema }),
  z.object({ ok: z.literal(false), errorCode: z.string(), message: z.string(), fallbackAvailable: z.literal(true) }),
]);

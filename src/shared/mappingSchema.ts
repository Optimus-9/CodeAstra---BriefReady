/**
 * Canonical Browser-Safe Zod Mapping Schema
 *
 * Owned by the AI/backend team and shared across backend (`/api/map-request`)
 * and frontend (React UI integration by Sneha).
 *
 * Example frontend import:
 * ```ts
 * import {
 *   semanticMappingSchema,
 *   type SemanticMappingCandidatePayload,
 * } from '../shared/mappingSchema';
 * ```
 *
 * Notes for callers:
 * - Strict object validation rejects unknown properties instead of stripping them.
 * - Preserves exact string evidence (`quote`, `goal`, etc.) with zero coercion or trimming.
 * - Structural validity only: evidence verification, invalid decision-binding downgrade,
 *   dynamic applicability, and human approval remain the deterministic engine's job.
 */

import { z } from 'zod';
import type {
  AccessPolicy,
  ActorType,
  CapabilityId,
  CandidateCapability,
  ExplicitItemCandidate,
  OwnerRole,
  Polarity,
  SemanticMappingCandidate,
  UnmappedCandidate,
  VagueTermCandidate,
  VagueTermCategory,
} from '../types/brief';

export const capabilityIdSchema = z.enum([
  'display_catalog',
  'capture',
  'booking',
  'orders',
  'payments',
  'access',
  'admin',
  'content',
]);

export const actorTypeSchema = z.enum([
  'customer',
  'staff',
  'admin',
  'client',
  'builder',
  'general',
]);

export const polaritySchema = z.enum(['positive', 'negative_constraint']);

export const ownerRoleSchema = z.enum(['builder', 'client', 'shared']);

export const accessPolicySchema = z.enum([
  'prohibited',
  'non_mandatory',
  'optional',
  'required',
]);

export const vagueTermCategorySchema = z.enum([
  'subjective',
  'temporal',
  'open_scope',
  'conditional',
  'dependency',
  'conflict',
]);

export const candidateCapabilitySchema = z
  .object({
    id: capabilityIdSchema,
    actor: actorTypeSchema,
    applicability: z.enum(['candidate_active', 'excluded']),
    accessPolicy: accessPolicySchema.optional(),
    constraint: z.string().optional(),
    quote: z.string(),
    confidence: z.enum(['high', 'uncertain']),
  })
  .strict();

export const explicitItemCandidateSchema = z
  .object({
    field: z.string(),
    value: z.string(),
    status: z.enum(['Confirmed', 'Unclear']),
    polarity: polaritySchema,
    owner: ownerRoleSchema,
    actor: actorTypeSchema,
    quote: z.string(),
    reason: z.string(),
    capabilityId: capabilityIdSchema.optional(),
    decisionId: z.string().optional(),
    selectedOptions: z.array(z.string()).optional(),
  })
  .strict();

export const vagueTermCandidateSchema = z
  .object({
    term: z.string(),
    category: vagueTermCategorySchema,
    quote: z.string(),
    reason: z.string(),
  })
  .strict();

export const unmappedCandidateSchema = z
  .object({
    label: z.string(),
    quote: z.string(),
    proposedDecisions: z.array(z.string()),
    rationale: z.string(),
  })
  .strict();

export const semanticMappingSchema = z
  .object({
    goal: z.string(),
    capabilities: z.array(candidateCapabilitySchema),
    explicitItems: z.array(explicitItemCandidateSchema),
    vagueTerms: z.array(vagueTermCandidateSchema),
    unmappedCandidates: z.array(unmappedCandidateSchema),
  })
  .strict();

export type SemanticMappingCandidatePayload = z.infer<
  typeof semanticMappingSchema
>;

// Compile-time bidirectional contract parity assertions against `src/types/brief.ts`.
type AssertExact<T, U> = [T] extends [U] ? ([U] extends [T] ? true : never) : never;

type _ParityCapabilityId = AssertExact<
  z.infer<typeof capabilityIdSchema>,
  CapabilityId
>;
type _ParityActorType = AssertExact<z.infer<typeof actorTypeSchema>, ActorType>;
type _ParityPolarity = AssertExact<z.infer<typeof polaritySchema>, Polarity>;
type _ParityOwnerRole = AssertExact<z.infer<typeof ownerRoleSchema>, OwnerRole>;
type _ParityAccessPolicy = AssertExact<
  z.infer<typeof accessPolicySchema>,
  AccessPolicy
>;
type _ParityVagueCategory = AssertExact<
  z.infer<typeof vagueTermCategorySchema>,
  VagueTermCategory
>;
type _ParityCandidateCapability = AssertExact<
  z.infer<typeof candidateCapabilitySchema>,
  CandidateCapability
>;
type _ParityExplicitItem = AssertExact<
  z.infer<typeof explicitItemCandidateSchema>,
  ExplicitItemCandidate
>;
type _ParityVagueTerm = AssertExact<
  z.infer<typeof vagueTermCandidateSchema>,
  VagueTermCandidate
>;
type _ParityUnmapped = AssertExact<
  z.infer<typeof unmappedCandidateSchema>,
  UnmappedCandidate
>;
type _ParitySemanticMapping = AssertExact<
  SemanticMappingCandidatePayload,
  SemanticMappingCandidate
>;

export type {
  _ParityAccessPolicy,
  _ParityActorType,
  _ParityCandidateCapability,
  _ParityCapabilityId,
  _ParityExplicitItem,
  _ParityOwnerRole,
  _ParityPolarity,
  _ParitySemanticMapping,
  _ParityUnmapped,
  _ParityVagueCategory,
  _ParityVagueTerm,
};

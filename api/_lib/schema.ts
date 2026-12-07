/**
 * Server-only Gemini-compatible `responseJsonSchema` definition matching the
 * canonical `SemanticMappingCandidate` contract (`src/shared/mappingSchema.ts`).
 *
 * Uses standard JSON Schema features supported by Gemini `generateContent`
 * (`type`, `properties`, `required`, `items`, `enum`, `additionalProperties`).
 * Gemini structured output does not replace independent Zod validation.
 */

import { CAPABILITY_IDS, REGISTRY } from '../../src/engine/registry.js';

const ACTOR_TYPES = [
  'customer',
  'staff',
  'admin',
  'client',
  'builder',
  'general',
] as const;

const POLARITIES = ['positive', 'negative_constraint'] as const;

const OWNER_ROLES = ['builder', 'client', 'shared'] as const;

const ACCESS_POLICIES = [
  'prohibited',
  'non_mandatory',
  'optional',
  'required',
] as const;

const VAGUE_TERM_CATEGORIES = [
  'subjective',
  'temporal',
  'open_scope',
  'conditional',
  'dependency',
  'conflict',
] as const;

const REGISTRY_DECISION_IDS: readonly string[] = REGISTRY.decisions.map(
  (decision) => decision.id
);

const REGISTRY_CONCRETE_OPTION_IDS: readonly string[] = Array.from(
  new Set(
    REGISTRY.decisions.flatMap((decision) =>
      (decision.options ?? [])
        .map((opt) => opt.id)
        .filter((id) => id !== 'other' && id !== 'undecided')
    )
  )
);

const GEMINI_MAPPING_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    goal: {
      type: 'string',
      description: 'Concise top-level project goal stated by the client.',
    },
    capabilities: {
      type: 'array',
      description:
        'Candidate capability module activations or actor-scoped exclusions grounded in verbatim quotes.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: {
            type: 'string',
            enum: [...CAPABILITY_IDS],
          },
          actor: {
            type: 'string',
            enum: [...ACTOR_TYPES],
          },
          applicability: {
            type: 'string',
            enum: ['candidate_active', 'excluded'],
          },
          accessPolicy: {
            type: 'string',
            enum: [...ACCESS_POLICIES],
          },
          constraint: {
            type: 'string',
          },
          quote: {
            type: 'string',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'uncertain'],
          },
        },
        required: ['id', 'actor', 'applicability', 'quote', 'confidence'],
      },
    },
    explicitItems: {
      type: 'array',
      description:
        'Explicit positive requirements, negative constraints, or client dependencies backed by verbatim quotes.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          field: {
            type: 'string',
          },
          value: {
            type: 'string',
          },
          status: {
            type: 'string',
            enum: ['Confirmed', 'Unclear'],
          },
          polarity: {
            type: 'string',
            enum: [...POLARITIES],
          },
          owner: {
            type: 'string',
            enum: [...OWNER_ROLES],
          },
          actor: {
            type: 'string',
            enum: [...ACTOR_TYPES],
          },
          quote: {
            type: 'string',
          },
          reason: {
            type: 'string',
          },
          capabilityId: {
            type: 'string',
            enum: [...CAPABILITY_IDS],
          },
          decisionId: {
            type: 'string',
            enum: [...REGISTRY_DECISION_IDS],
          },
          selectedOptions: {
            type: 'array',
            items: {
              type: 'string',
              enum: [...REGISTRY_CONCRETE_OPTION_IDS],
            },
          },
        },
        required: [
          'field',
          'value',
          'status',
          'polarity',
          'owner',
          'actor',
          'quote',
          'reason',
        ],
      },
    },
    vagueTerms: {
      type: 'array',
      description:
        'Ambiguous, subjective, temporal, conditional, or conflicting phrases cited verbatim.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          term: {
            type: 'string',
          },
          category: {
            type: 'string',
            enum: [...VAGUE_TERM_CATEGORIES],
          },
          quote: {
            type: 'string',
          },
          reason: {
            type: 'string',
          },
        },
        required: ['term', 'category', 'quote', 'reason'],
      },
    },
    unmappedCandidates: {
      type: 'array',
      description:
        'Out-of-domain features genuinely requested by the client that do not fit the 8 curated capabilities.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: {
            type: 'string',
          },
          quote: {
            type: 'string',
          },
          proposedDecisions: {
            type: 'array',
            items: {
              type: 'string',
            },
          },
          rationale: {
            type: 'string',
          },
        },
        required: ['label', 'quote', 'proposedDecisions', 'rationale'],
      },
    },
  },
  required: [
    'goal',
    'capabilities',
    'explicitItems',
    'vagueTerms',
    'unmappedCandidates',
  ],
};

/** Returns a fresh copy of the Gemini structured JSON response schema. */
export function getGeminiMappingResponseSchema(): Record<string, unknown> {
  return structuredClone(GEMINI_MAPPING_RESPONSE_SCHEMA);
}

export {
  ACCESS_POLICIES,
  ACTOR_TYPES,
  GEMINI_MAPPING_RESPONSE_SCHEMA,
  OWNER_ROLES,
  POLARITIES,
  REGISTRY_CONCRETE_OPTION_IDS,
  REGISTRY_DECISION_IDS,
  VAGUE_TERM_CATEGORIES,
};

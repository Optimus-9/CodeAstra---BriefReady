import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { MOCK_MAPPINGS } from '../../src/data/mockMappings';
import {
  semanticMappingSchema,
  type SemanticMappingCandidatePayload,
} from '../../src/shared/mappingSchema';
import type {
  AccessPolicy,
  SemanticMappingCandidate,
} from '../../src/types/brief';

function makeValidBase(): SemanticMappingCandidate {
  return {
    goal: 'Build a salon booking website',
    capabilities: [
      {
        id: 'display_catalog',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'salon website',
        confidence: 'high',
      },
    ],
    explicitItems: [
      {
        field: 'project_goal',
        value: 'Build a salon booking website',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        quote: 'Build a salon booking website',
        reason: 'Explicit top-level objective.',
      },
    ],
    vagueTerms: [
      {
        term: 'modern',
        category: 'subjective',
        quote: 'modern',
        reason: 'Requires concrete style references.',
      },
    ],
    unmappedCandidates: [],
  };
}

describe('canonical browser-safe semanticMappingSchema', () => {
  it('satisfies exact compile-time compatibility with SemanticMappingCandidate', () => {
    expectTypeOf<SemanticMappingCandidatePayload>().toEqualTypeOf<SemanticMappingCandidate>();
  });

  it('accepts all existing MOCK_MAPPINGS presets without mutation', () => {
    for (const preset of Object.values(MOCK_MAPPINGS)) {
      const parsed = semanticMappingSchema.safeParse(preset);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data).toEqual(preset);
      }
    }
  });

  it('accepts all three newly introduced optional fields and all four accessPolicy values', () => {
    const policies: AccessPolicy[] = [
      'prohibited',
      'non_mandatory',
      'optional',
      'required',
    ];

    for (const policy of policies) {
      const candidate: SemanticMappingCandidate = {
        ...makeValidBase(),
        capabilities: [
          {
            id: 'access',
            actor: 'customer',
            applicability:
              policy === 'prohibited' ? 'excluded' : 'candidate_active',
            accessPolicy: policy,
            constraint:
              policy === 'prohibited' ? 'No customer accounts' : undefined,
            quote: 'customer accounts',
            confidence: 'high',
          },
        ],
        explicitItems: [
          {
            field: 'booking_workflow',
            value: 'Live slot reservation',
            status: 'Confirmed',
            polarity: 'positive',
            owner: 'shared',
            actor: 'customer',
            quote: 'live reservations',
            reason: 'Explicitly specifies live slot reservations.',
            capabilityId: 'booking',
            decisionId: 'booking_workflow',
            selectedOptions: ['live_reservation'],
          },
        ],
      };

      const parsed = semanticMappingSchema.safeParse(candidate);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.capabilities[0]?.accessPolicy).toBe(policy);
        expect(parsed.data.explicitItems[0]?.decisionId).toBe(
          'booking_workflow'
        );
        expect(parsed.data.explicitItems[0]?.selectedOptions).toEqual([
          'live_reservation',
        ]);
      }
    }
  });

  it('accepts legitimate empty arrays', () => {
    const emptyPayload: SemanticMappingCandidate = {
      goal: 'Build a site',
      capabilities: [],
      explicitItems: [],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const parsed = semanticMappingSchema.safeParse(emptyPayload);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual(emptyPayload);
    }
  });

  it('rejects unknown properties on root and nested candidate objects rather than stripping them', () => {
    const withUnknownRoot = {
      ...makeValidBase(),
      extraRoot: true,
    };
    expect(semanticMappingSchema.safeParse(withUnknownRoot).success).toBe(
      false
    );

    const withUnknownCapabilityField = {
      ...makeValidBase(),
      capabilities: [
        {
          ...makeValidBase().capabilities[0],
          reviewState: 'human_verified',
        },
      ],
    };
    expect(
      semanticMappingSchema.safeParse(withUnknownCapabilityField).success
    ).toBe(false);

    const withUnknownItemField = {
      ...makeValidBase(),
      explicitItems: [
        {
          ...makeValidBase().explicitItems[0],
          spans: [],
        },
      ],
    };
    expect(semanticMappingSchema.safeParse(withUnknownItemField).success).toBe(
      false
    );

    const withUnknownVagueField = {
      ...makeValidBase(),
      vagueTerms: [
        {
          ...makeValidBase().vagueTerms[0],
          extra: 'nope',
        },
      ],
    };
    expect(semanticMappingSchema.safeParse(withUnknownVagueField).success).toBe(
      false
    );

    const withUnknownUnmappedField = {
      ...makeValidBase(),
      unmappedCandidates: [
        {
          label: 'Drone telemetry',
          quote: 'drone telemetry',
          proposedDecisions: ['telemetry_rate'],
          rationale: 'Out of domain',
          unexpected: 1,
        },
      ],
    };
    expect(
      semanticMappingSchema.safeParse(withUnknownUnmappedField).success
    ).toBe(false);
  });

  it('rejects missing required fields, invalid enums, null values, and incorrect types', () => {
    const invalidCases: unknown[] = [
      null,
      [],
      'string',
      { capabilities: [], explicitItems: [], vagueTerms: [], unmappedCandidates: [] },
      { ...makeValidBase(), goal: 123 },
      { ...makeValidBase(), capabilities: null },
      {
        ...makeValidBase(),
        capabilities: [
          {
            id: 'unknown_cap',
            actor: 'customer',
            applicability: 'candidate_active',
            quote: 'foo',
            confidence: 'high',
          },
        ],
      },
      {
        ...makeValidBase(),
        capabilities: [
          {
            ...makeValidBase().capabilities[0],
            accessPolicy: 'always',
          },
        ],
      },
      {
        ...makeValidBase(),
        capabilities: [
          {
            ...makeValidBase().capabilities[0],
            accessPolicy: null,
          },
        ],
      },
      {
        ...makeValidBase(),
        explicitItems: [
          {
            ...makeValidBase().explicitItems[0],
            status: 'Missing',
          },
        ],
      },
      {
        ...makeValidBase(),
        explicitItems: [
          {
            ...makeValidBase().explicitItems[0],
            selectedOptions: 'live_reservation',
          },
        ],
      },
      {
        ...makeValidBase(),
        vagueTerms: [
          {
            term: 'fast',
            category: 'invalid_category',
            quote: 'fast',
            reason: 'unclear',
          },
        ],
      },
      {
        ...makeValidBase(),
        unmappedCandidates: [
          {
            label: 'Telemetry',
            quote: 'telemetry',
            proposedDecisions: [123],
            rationale: 'out of domain',
          },
        ],
      },
    ];

    for (const testCase of invalidCases) {
      expect(semanticMappingSchema.safeParse(testCase).success).toBe(false);
    }
  });

  it('preserves exact quotation text and decision metadata without coercion or trimming', () => {
    const exactQuote = '  "Live\n  Reservations" — Book NOW!  ';
    const candidate: SemanticMappingCandidate = {
      goal: '  Preserve exact spacing  ',
      capabilities: [
        {
          id: 'booking',
          actor: 'customer',
          applicability: 'candidate_active',
          quote: exactQuote,
          confidence: 'high',
        },
      ],
      explicitItems: [
        {
          field: 'booking_workflow',
          value: 'Live reservations',
          status: 'Confirmed',
          polarity: 'positive',
          owner: 'shared',
          actor: 'customer',
          quote: exactQuote,
          reason: '  Unedited reason  ',
          capabilityId: 'booking',
          decisionId: 'custom_or_pending_decision_id',
          selectedOptions: ['live_reservation'],
        },
      ],
      vagueTerms: [],
      unmappedCandidates: [],
    };

    const parsed = semanticMappingSchema.parse(candidate);
    expect(parsed.goal).toBe('  Preserve exact spacing  ');
    expect(parsed.capabilities[0]?.quote).toBe(exactQuote);
    expect(parsed.explicitItems[0]?.quote).toBe(exactQuote);
    expect(parsed.explicitItems[0]?.decisionId).toBe(
      'custom_or_pending_decision_id'
    );
    expect(parsed.explicitItems[0]?.selectedOptions).toEqual([
      'live_reservation',
    ]);
  });

  it('remains browser-safe with zero server-only imports or secrets', () => {
    const filePath = path.resolve(
      process.cwd(),
      'src/shared/mappingSchema.ts'
    );
    const source = fs.readFileSync(filePath, 'utf8');

    expect(source).not.toMatch(/node:/);
    expect(source).not.toMatch(/process\.env/);
    expect(source).not.toMatch(/GEMINI_API_KEY/);
    expect(source).not.toMatch(/from\s+['"]\.\.?\/.*api/);
  });
});

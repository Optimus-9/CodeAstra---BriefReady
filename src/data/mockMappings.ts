import type {
  SampleRequestPreset,
  SemanticMappingCandidate,
} from '../types/brief';
import { SAMPLE_REQUEST_BY_ID } from './sampleRequests';

/**
 * Pre-built `SemanticMappingCandidate` fixtures matching the 3 canonical presets
 * so the React UI and full reasoning engine can run offline or before live API integration.
 *
 * Every quote matches the corresponding preset's `requestText` verbatim.
 */
export const MOCK_MAPPINGS: Record<
  SampleRequestPreset['id'],
  SemanticMappingCandidate
> = {
  baseline_vague: {
    goal: 'Build a website',
    capabilities: [
      {
        id: 'display_catalog',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'website',
        confidence: 'uncertain',
      },
    ],
    explicitItems: [
      {
        field: 'project_goal',
        value: 'Build a website',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        quote: 'Build a modern website',
        reason:
          'High-level website goal stated; visual style, scope boundaries, features, and timeline remain unconfirmed.',
        capabilityId: 'display_catalog',
      },
    ],
    vagueTerms: [
      {
        term: 'modern',
        category: 'subjective',
        quote: 'modern',
        reason:
          'Subjective style adjective requires concrete reference examples or brand direction.',
      },
      {
        term: 'quickly',
        category: 'temporal',
        quote: 'quickly',
        reason:
          'Ambiguous timeline requires an exact target calendar date or launch milestone.',
      },
    ],
    unmappedCandidates: [],
  },

  salon_scopelens: {
    goal: 'Build a salon website where customers can request appointments',
    capabilities: [
      {
        id: 'display_catalog',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'salon website',
        confidence: 'high',
      },
      {
        id: 'booking',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'request appointments',
        confidence: 'high',
      },
      {
        id: 'access',
        actor: 'customer',
        applicability: 'excluded',
        accessPolicy: 'prohibited',
        constraint: 'No customer accounts',
        quote: 'No customer accounts',
        confidence: 'high',
      },
    ],
    explicitItems: [
      {
        field: 'project_goal',
        value: 'Build a salon website where customers can request appointments',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        quote: 'Build a salon website where customers can request appointments',
        reason: 'Explicit project objective in client request.',
      },
      {
        field: 'deliverables_scope',
        value: 'Salon informational website',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        quote: 'salon website',
        reason: 'Client explicitly requested a salon website.',
        capabilityId: 'display_catalog',
      },
      {
        field: 'booking_capability',
        value: 'Customer appointment request flow',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        quote: 'customers can request appointments',
        reason:
          'Appointment request capability requested; exact processing model (manual approval vs. live reservation vs. hybrid) still needs confirmation.',
        capabilityId: 'booking',
      },
      {
        field: 'customer_accounts_exclusion',
        value: 'No customer accounts',
        status: 'Confirmed',
        polarity: 'negative_constraint',
        owner: 'shared',
        actor: 'customer',
        quote: 'No customer accounts',
        reason: 'Explicit negative constraint excluding customer authentication.',
        capabilityId: 'access',
      },
    ],
    vagueTerms: [
      {
        term: 'request appointments',
        category: 'conditional',
        quote: 'request appointments',
        reason:
          'Could require manual staff approval, live slot reservation, or a hybrid flow.',
      },
    ],
    unmappedCandidates: [],
  },

  constraints_dependencies: {
    goal: 'Build a 3-page website with a contact form',
    capabilities: [
      {
        id: 'display_catalog',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: '3-page website',
        confidence: 'high',
      },
      {
        id: 'capture',
        actor: 'customer',
        applicability: 'candidate_active',
        quote: 'contact form',
        confidence: 'high',
      },
      {
        id: 'content',
        actor: 'client',
        applicability: 'candidate_active',
        quote: "We'll send the logo",
        confidence: 'high',
      },
    ],
    explicitItems: [
      {
        field: 'project_goal',
        value: 'Build a 3-page website with a contact form',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        quote: '3-page website with a contact form',
        reason: 'Core scope stated explicitly by client.',
      },
      {
        field: 'catalog_scope',
        value: '3-page website',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        quote: '3-page website',
        reason: 'Page count explicitly specified as 3 pages.',
        capabilityId: 'display_catalog',
      },
      {
        field: 'contact_form',
        value: 'Contact form',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'builder',
        actor: 'customer',
        quote: 'contact form',
        reason: 'Lead/contact capture form explicitly requested.',
        capabilityId: 'capture',
      },
      {
        field: 'client_logo_asset',
        value: 'Client supplies logo',
        status: 'Confirmed',
        polarity: 'positive',
        owner: 'client',
        actor: 'client',
        quote: "We'll send the logo",
        reason: 'Client committed to providing the brand logo.',
        capabilityId: 'content',
      },
      {
        field: 'target_deadline_raw',
        value: 'by Friday (exact date to be confirmed)',
        status: 'Unclear',
        polarity: 'positive',
        owner: 'client',
        actor: 'general',
        quote: 'by Friday',
        reason:
          'Relative weekday ("by Friday") needs an exact calendar date and cutoff time.',
      },
    ],
    vagueTerms: [
      {
        term: 'modern',
        category: 'subjective',
        quote: 'modern',
        reason:
          'Subjective style descriptor requires visual references or brand examples.',
      },
      {
        term: 'by Friday',
        category: 'temporal',
        quote: 'by Friday',
        reason:
          'Relative deadline ("by Friday") requires exact calendar date confirmation.',
      },
    ],
    unmappedCandidates: [],
  },
};

/**
 * Finds a matching offline `SemanticMappingCandidate` for a request string
 * (exact trimmed match against the 3 canonical presets). Returns `null` if unmatched.
 */
export function getMockMappingForRequest(
  requestText: string
): SemanticMappingCandidate | null {
  const normalized = requestText.trim();
  for (const presetId of Object.keys(SAMPLE_REQUEST_BY_ID) as Array<
    SampleRequestPreset['id']
  >) {
    if (SAMPLE_REQUEST_BY_ID[presetId].requestText.trim() === normalized) {
      return MOCK_MAPPINGS[presetId];
    }
  }
  return null;
}

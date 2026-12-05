import type {
  CapabilityState,
  EvidenceSpan,
  RequirementItem,
  SemanticMappingCandidate,
  UnmappedCandidateRecord,
} from '../types/brief';
import { isValidCapabilityId } from './registry';

/** Range occupied by an earlier verified quote span. */
export interface TextRange {
  start: number;
  end: number;
}

/** Result returned by `verifyMappingCandidates`. */
export interface VerifiedMappingResult {
  capabilities: CapabilityState[];
  explicitItems: RequirementItem[];
  vagueTerms: RequirementItem[];
  unmappedCandidates: UnmappedCandidateRecord[];
  unverifiedQuotes: Array<{
    kind: 'capability' | 'explicitItem' | 'vagueTerm';
    label: string;
    quote: string;
    flag: 'unverified_quote';
  }>;
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && b.start < a.end;
}

function pickBestRange(
  matches: TextRange[],
  usedRanges?: TextRange[]
): TextRange | null {
  if (matches.length === 0) return null;
  if (!usedRanges || usedRanges.length === 0) {
    if (usedRanges) usedRanges.push(matches[0]);
    return matches[0];
  }
  const unused = matches.find(
    (candidate) => !usedRanges.some((used) => rangesOverlap(candidate, used))
  );
  const chosen = unused ?? matches[0];
  if (unused) {
    usedRanges.push(chosen);
  }
  return chosen;
}

function findWhitespaceNormalizedMatches(
  sourceText: string,
  quote: string
): TextRange[] {
  const normQuote = quote.trim().replace(/\s+/g, ' ');
  if (normQuote.length === 0) return [];

  const normChars: Array<{ ch: string; origStart: number; origEnd: number }> = [];
  for (let i = 0; i < sourceText.length; i++) {
    const ch = sourceText[i];
    if (/\s/.test(ch)) {
      if (normChars.length === 0) continue;
      const prev = normChars[normChars.length - 1];
      if (prev.ch === ' ') {
        prev.origEnd = i + 1;
      } else {
        normChars.push({ ch: ' ', origStart: i, origEnd: i + 1 });
      }
    } else {
      normChars.push({ ch, origStart: i, origEnd: i + 1 });
    }
  }
  if (normChars.length > 0 && normChars[normChars.length - 1].ch === ' ') {
    normChars.pop();
  }

  const normSource = normChars.map((c) => c.ch).join('');
  const matches: TextRange[] = [];
  let searchFrom = 0;
  while (searchFrom <= normSource.length - normQuote.length) {
    const idx = normSource.indexOf(normQuote, searchFrom);
    if (idx === -1) break;
    const start = normChars[idx].origStart;
    const end = normChars[idx + normQuote.length - 1].origEnd;
    matches.push({ start, end });
    searchFrom = idx + 1;
  }
  return matches;
}

/**
 * Verifies that `quote` occurs verbatim inside `sourceText` and computes exact character
 * offsets without ever trusting LLM-provided indices.
 *
 * Invariant: whenever a non-null `EvidenceSpan` is returned,
 * `sourceText.slice(span.start, span.end) === span.quote` is guaranteed true.
 */
export function verifyQuoteSpan(
  sourceText: string,
  quote: string,
  usedRanges?: TextRange[]
): EvidenceSpan | null {
  if (typeof sourceText !== 'string' || typeof quote !== 'string') {
    return null;
  }
  if (quote.trim().length === 0 || sourceText.length === 0) {
    return null;
  }

  // 1. Exact case-sensitive match
  const exactMatches: TextRange[] = [];
  let idx = sourceText.indexOf(quote);
  while (idx !== -1) {
    exactMatches.push({ start: idx, end: idx + quote.length });
    idx = sourceText.indexOf(quote, idx + 1);
  }

  const exactChosen = pickBestRange(exactMatches, usedRanges);
  if (exactChosen) {
    const verifiedQuote = sourceText.slice(exactChosen.start, exactChosen.end);
    return {
      sourceId: 'original',
      start: exactChosen.start,
      end: exactChosen.end,
      quote: verifiedQuote,
      verified: verifiedQuote === quote,
    };
  }

  // 2. Case-sensitive whitespace-normalized match mapped cleanly back to exact indices
  const normMatches = findWhitespaceNormalizedMatches(sourceText, quote);
  const normChosen = pickBestRange(normMatches, usedRanges);
  if (normChosen) {
    const exactSlice = sourceText.slice(normChosen.start, normChosen.end);
    return {
      sourceId: 'original',
      start: normChosen.start,
      end: normChosen.end,
      quote: exactSlice,
      verified: true,
    };
  }

  return null;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

function mergeGroupForVagueCategory(category: string): string | undefined {
  switch (category) {
    case 'temporal':
      return 'timeline';
    case 'subjective':
      return 'visual_style';
    case 'dependency':
      return 'content_assets';
    case 'conditional':
      return 'booking_workflow';
    default:
      return undefined;
  }
}

/**
 * Verifies every capability, explicit item, vague term, and unmapped candidate against
 * `sourceText` and the 8-module registry.
 *
 * - Unknown capability IDs are routed into `unmappedCandidates` (review-only).
 * - Any item whose quote fails exact substring matching is downgraded/flagged as
 *   `unverified_quote` so it can NEVER enter confirmed scope.
 */
export function verifyMappingCandidates(
  sourceText: string,
  candidate: SemanticMappingCandidate,
  options?: { allowUnquotedManual?: boolean }
): VerifiedMappingResult {
  const allowUnquotedManual = options?.allowUnquotedManual ?? false;
  const usedCapabilityRanges: TextRange[] = [];
  const usedItemRanges: TextRange[] = [];
  const usedVagueRanges: TextRange[] = [];

  const capabilities: CapabilityState[] = [];
  const explicitItems: RequirementItem[] = [];
  const vagueTerms: RequirementItem[] = [];
  const unmappedCandidates: UnmappedCandidateRecord[] = [];
  const unverifiedQuotes: VerifiedMappingResult['unverifiedQuotes'] = [];

  for (const cap of candidate.capabilities ?? []) {
    if (!isValidCapabilityId(cap.id)) {
      const span = verifyQuoteSpan(sourceText, cap.quote ?? '');
      unmappedCandidates.push({
        label: String(cap.id),
        quote: span ? span.quote : (cap.quote ?? ''),
        proposedDecisions: [],
        rationale: `Unknown capability ID '${String(cap.id)}' is not in the 8-module registry; kept review-only.`,
        spans: span ? [span] : [],
        quoteVerified: span !== null,
      });
      continue;
    }

    const hasQuote = typeof cap.quote === 'string' && cap.quote.trim().length > 0;
    const span = hasQuote
      ? verifyQuoteSpan(sourceText, cap.quote, usedCapabilityRanges)
      : null;

    if (!span && allowUnquotedManual && !hasQuote) {
      capabilities.push({
        id: cap.id,
        actor: cap.actor,
        applicability: cap.applicability === 'excluded' ? 'excluded' : 'applicable',
        constraint: cap.constraint,
        spans: [],
        confidence: cap.confidence,
        reviewState: 'human_verified',
      });
      continue;
    }

    if (!span) {
      unverifiedQuotes.push({
        kind: 'capability',
        label: `${cap.id} (${cap.actor})`,
        quote: cap.quote,
        flag: 'unverified_quote',
      });
      capabilities.push({
        id: cap.id,
        actor: cap.actor,
        applicability: 'inactive',
        constraint: cap.constraint,
        spans: [],
        confidence: 'uncertain',
        reviewState: 'unverified_quote',
        unverifiedQuote: cap.quote,
      });
      continue;
    }

    capabilities.push({
      id: cap.id,
      actor: cap.actor,
      applicability: cap.applicability === 'excluded' ? 'excluded' : 'applicable',
      constraint: cap.constraint,
      spans: [span],
      confidence: cap.confidence,
      reviewState: allowUnquotedManual ? 'human_verified' : 'ai_candidate',
    });
  }

  (candidate.explicitItems ?? []).forEach((item, idx) => {
    if (item.capabilityId !== undefined && !isValidCapabilityId(item.capabilityId)) {
      const span = verifyQuoteSpan(sourceText, item.quote ?? '');
      unmappedCandidates.push({
        label: `${item.field}: ${item.value}`,
        quote: span ? span.quote : (item.quote ?? ''),
        proposedDecisions: [],
        rationale: `Unknown capabilityId '${String(item.capabilityId)}' routed to review-only unmapped candidates.`,
        spans: span ? [span] : [],
        quoteVerified: span !== null,
      });
      return;
    }

    const hasQuote = typeof item.quote === 'string' && item.quote.trim().length > 0;
    const span = hasQuote
      ? verifyQuoteSpan(sourceText, item.quote, usedItemRanges)
      : null;
    const itemId = `req_exp_${idx}_${slugify(item.field || 'item')}`;

    if (!span && allowUnquotedManual && !hasQuote) {
      explicitItems.push({
        id: itemId,
        field: item.field,
        value: item.value,
        status: item.status,
        applicability: item.polarity === 'negative_constraint' ? 'excluded' : 'applicable',
        polarity: item.polarity,
        owner: item.owner,
        actor: item.actor,
        spans: [],
        reason: item.reason,
        reviewState: 'human_verified',
        capabilityId: item.capabilityId,
      });
      return;
    }

    if (!span) {
      unverifiedQuotes.push({
        kind: 'explicitItem',
        label: `${item.field}: ${item.value}`,
        quote: item.quote,
        flag: 'unverified_quote',
      });
      explicitItems.push({
        id: itemId,
        field: item.field,
        value: item.value,
        status: 'Unclear',
        applicability: 'conditional',
        polarity: item.polarity,
        owner: item.owner,
        actor: item.actor,
        spans: [],
        reason: `Downgraded (unverified_quote): "${item.quote}" could not be matched verbatim in the client request. ${item.reason}`,
        reviewState: 'unverified_quote',
        capabilityId: item.capabilityId,
        unverifiedQuote: item.quote,
      });
      return;
    }

    explicitItems.push({
      id: itemId,
      field: item.field,
      value: item.value,
      status: item.status,
      applicability: item.polarity === 'negative_constraint' ? 'excluded' : 'applicable',
      polarity: item.polarity,
      owner: item.owner,
      actor: item.actor,
      spans: [span],
      reason: item.reason,
      reviewState: allowUnquotedManual ? 'human_verified' : 'ai_candidate',
      capabilityId: item.capabilityId,
    });
  });

  (candidate.vagueTerms ?? []).forEach((vague, idx) => {
    const span = verifyQuoteSpan(sourceText, vague.quote, usedVagueRanges);
    const itemId = `req_vague_${idx}_${slugify(vague.term || 'term')}`;

    if (!span) {
      unverifiedQuotes.push({
        kind: 'vagueTerm',
        label: vague.term,
        quote: vague.quote,
        flag: 'unverified_quote',
      });
      vagueTerms.push({
        id: itemId,
        field: `vague_${vague.category}_${slugify(vague.term)}`,
        value: vague.term,
        status: 'Unclear',
        applicability: 'conditional',
        polarity: 'positive',
        owner: 'shared',
        actor: 'general',
        spans: [],
        reason: `Downgraded (unverified_quote): ${vague.reason}`,
        reviewState: 'unverified_quote',
        mergeGroup: mergeGroupForVagueCategory(vague.category),
        unverifiedQuote: vague.quote,
      });
      return;
    }

    vagueTerms.push({
      id: itemId,
      field: `vague_${vague.category}_${slugify(vague.term)}`,
      value: vague.term,
      status: 'Unclear',
      applicability: 'applicable',
      polarity: 'positive',
      owner: 'shared',
      actor: 'general',
      spans: [span],
      reason: vague.reason,
      reviewState: allowUnquotedManual ? 'human_verified' : 'ai_candidate',
      mergeGroup: mergeGroupForVagueCategory(vague.category),
    });
  });

  for (const unmapped of candidate.unmappedCandidates ?? []) {
    const span = verifyQuoteSpan(sourceText, unmapped.quote);
    unmappedCandidates.push({
      label: unmapped.label,
      quote: span ? span.quote : unmapped.quote,
      proposedDecisions: [...(unmapped.proposedDecisions ?? [])],
      rationale: unmapped.rationale,
      spans: span ? [span] : [],
      quoteVerified: span !== null,
    });
  }

  return {
    capabilities,
    explicitItems,
    vagueTerms,
    unmappedCandidates,
    unverifiedQuotes,
  };
}

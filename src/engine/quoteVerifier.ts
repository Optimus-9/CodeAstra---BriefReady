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
 * Finds all verbatim case-sensitive occurrences of `quote` inside `sourceText`
 * (falling back to case-sensitive whitespace-normalized spans mapped back to exact
 * original source indices).
 *
 * Invariant: every returned span satisfies `sourceText.slice(span.start, span.end) === span.quote`.
 */
export function findAllQuoteSpans(
  sourceText: string,
  quote: string
): EvidenceSpan[] {
  if (typeof sourceText !== 'string' || typeof quote !== 'string') {
    return [];
  }
  if (quote.trim().length === 0 || sourceText.length === 0) {
    return [];
  }

  const ranges: TextRange[] = [];
  let idx = sourceText.indexOf(quote);
  while (idx !== -1) {
    ranges.push({ start: idx, end: idx + quote.length });
    idx = sourceText.indexOf(quote, idx + 1);
  }

  const effectiveRanges =
    ranges.length > 0
      ? ranges
      : findWhitespaceNormalizedMatches(sourceText, quote);

  const seen = new Set<string>();
  const spans: EvidenceSpan[] = [];
  for (const r of effectiveRanges) {
    const key = `${r.start}:${r.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const exactSlice = sourceText.slice(r.start, r.end);
    spans.push({
      sourceId: 'original',
      start: r.start,
      end: r.end,
      quote: exactSlice,
      verified: true,
    });
  }

  return spans;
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
 * - Distinguishes `verified_source`, `absent_evidence`, `invalid_evidence`, and `ambiguous_evidence`.
 * - Unknown capability IDs are routed into `unmappedCandidates` (review-only).
 * - Invalid/missing quotes are never silently promoted to confirmed client evidence.
 * - Verified AI candidates remain `reviewState: 'ai_candidate'` until human-verified.
 */
export function verifyMappingCandidates(
  sourceText: string,
  candidate: SemanticMappingCandidate,
  options?: { mappingMode?: 'ai' | 'manual' }
): VerifiedMappingResult {
  const mappingMode = options?.mappingMode ?? 'ai';

  const capabilities: CapabilityState[] = [];
  const explicitItems: RequirementItem[] = [];
  const vagueTerms: RequirementItem[] = [];
  const unmappedCandidates: UnmappedCandidateRecord[] = [];
  const unverifiedQuotes: VerifiedMappingResult['unverifiedQuotes'] = [];

  for (const cap of candidate.capabilities ?? []) {
    if (!isValidCapabilityId(cap.id)) {
      const spans = findAllQuoteSpans(sourceText, cap.quote ?? '');
      unmappedCandidates.push({
        label: String(cap.id),
        quote: spans[0] ? spans[0].quote : (cap.quote ?? ''),
        proposedDecisions: [],
        rationale: `Unknown capability ID '${String(cap.id)}' is not in the 8-module registry; kept review-only.`,
        spans: spans.length > 0 ? [spans[0]] : [],
        quoteVerified: spans.length > 0,
      });
      continue;
    }

    const hasQuote = typeof cap.quote === 'string' && cap.quote.trim().length > 0;
    const allSpans = hasQuote ? findAllQuoteSpans(sourceText, cap.quote) : [];
    const accessPolicy =
      cap.accessPolicy ??
      (cap.applicability === 'excluded' ? 'prohibited' : undefined);

    if (!hasQuote) {
      if (mappingMode === 'manual') {
        capabilities.push({
          id: cap.id,
          actor: cap.actor,
          // Unquoted manual exclusions cannot exclude capability; positive chips guide provisional clarification only
          applicability: 'conditional',
          proposedApplicability: cap.applicability,
          accessPolicy,
          constraint: cap.constraint,
          spans: [],
          evidenceStatus: 'absent_evidence',
          confidence: cap.confidence,
          reviewState: 'user_edited_unverified',
        });
      } else {
        unverifiedQuotes.push({
          kind: 'capability',
          label: `${cap.id} (${cap.actor})`,
          quote: cap.quote ?? '',
          flag: 'unverified_quote',
        });
        capabilities.push({
          id: cap.id,
          actor: cap.actor,
          applicability: 'inactive',
          proposedApplicability: cap.applicability,
          accessPolicy,
          constraint: cap.constraint,
          spans: [],
          evidenceStatus: 'absent_evidence',
          confidence: 'uncertain',
          reviewState: 'unverified_quote',
          unverifiedQuote: cap.quote ?? '',
        });
      }
      continue;
    }

    if (allSpans.length === 0) {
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
        proposedApplicability: cap.applicability,
        accessPolicy,
        constraint: cap.constraint,
        spans: [],
        evidenceStatus: 'invalid_evidence',
        confidence: 'uncertain',
        reviewState: 'unverified_quote',
        unverifiedQuote: cap.quote,
      });
      continue;
    }

    const isAmbiguous = allSpans.length > 1;
    // Unreviewed exclusions and uncertain capabilities remain conditional until human-verified
    const initialApplicability = isAmbiguous
      ? 'conditional'
      : cap.applicability === 'excluded'
        ? 'conditional'
        : cap.confidence === 'uncertain'
          ? 'conditional'
          : 'applicable';

    capabilities.push({
      id: cap.id,
      actor: cap.actor,
      applicability: initialApplicability,
      proposedApplicability: cap.applicability,
      accessPolicy,
      constraint: cap.constraint,
      spans: [allSpans[0]],
      candidateSpans: isAmbiguous ? allSpans : undefined,
      hasAmbiguousEvidence: isAmbiguous,
      evidenceStatus: isAmbiguous ? 'ambiguous_evidence' : 'verified_source',
      confidence: cap.confidence,
      reviewState: 'ai_candidate',
    });
  }

  (candidate.explicitItems ?? []).forEach((item, idx) => {
    if (item.capabilityId !== undefined && !isValidCapabilityId(item.capabilityId)) {
      const spans = findAllQuoteSpans(sourceText, item.quote ?? '');
      unmappedCandidates.push({
        label: `${item.field}: ${item.value}`,
        quote: spans[0] ? spans[0].quote : (item.quote ?? ''),
        proposedDecisions: [],
        rationale: `Unknown capabilityId '${String(item.capabilityId)}' routed to review-only unmapped candidates.`,
        spans: spans.length > 0 ? [spans[0]] : [],
        quoteVerified: spans.length > 0,
      });
      return;
    }

    const hasQuote = typeof item.quote === 'string' && item.quote.trim().length > 0;
    const allSpans = hasQuote ? findAllQuoteSpans(sourceText, item.quote) : [];
    const itemId = `req_exp_${idx}_${slugify(item.field || 'item')}`;

    if (!hasQuote) {
      if (mappingMode === 'manual') {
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
          evidenceStatus: 'absent_evidence',
          reason: `Unverified addition without source quote: ${item.reason}`,
          reviewState: 'user_edited_unverified',
          capabilityId: item.capabilityId,
          decisionId: item.decisionId,
          selectedOptions: item.selectedOptions
            ? [...item.selectedOptions]
            : undefined,
        });
      } else {
        unverifiedQuotes.push({
          kind: 'explicitItem',
          label: `${item.field}: ${item.value}`,
          quote: item.quote ?? '',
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
          evidenceStatus: 'absent_evidence',
          reason: `Downgraded (unverified_quote): missing verbatim quote. ${item.reason}`,
          reviewState: 'unverified_quote',
          capabilityId: item.capabilityId,
          decisionId: item.decisionId,
          selectedOptions: item.selectedOptions
            ? [...item.selectedOptions]
            : undefined,
          unverifiedQuote: item.quote ?? '',
        });
      }
      return;
    }

    if (allSpans.length === 0) {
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
        evidenceStatus: 'invalid_evidence',
        reason: `Downgraded (unverified_quote): "${item.quote}" could not be matched verbatim in the client request. ${item.reason}`,
        reviewState: 'unverified_quote',
        capabilityId: item.capabilityId,
        decisionId: item.decisionId,
        selectedOptions: item.selectedOptions
          ? [...item.selectedOptions]
          : undefined,
        unverifiedQuote: item.quote,
      });
      return;
    }

    const isAmbiguous = allSpans.length > 1;
    explicitItems.push({
      id: itemId,
      field: item.field,
      value: item.value,
      status: item.status,
      applicability: item.polarity === 'negative_constraint' ? 'excluded' : 'applicable',
      polarity: item.polarity,
      owner: item.owner,
      actor: item.actor,
      spans: [allSpans[0]],
      candidateSpans: isAmbiguous ? allSpans : undefined,
      hasAmbiguousEvidence: isAmbiguous,
      evidenceStatus: isAmbiguous ? 'ambiguous_evidence' : 'verified_source',
      reason: isAmbiguous
        ? `Ambiguous quotation (${allSpans.length} matching spans in request — human disambiguation required). ${item.reason}`
        : item.reason,
      reviewState: 'ai_candidate',
      capabilityId: item.capabilityId,
      decisionId: item.decisionId,
      selectedOptions: item.selectedOptions
        ? [...item.selectedOptions]
        : undefined,
    });
  });

  (candidate.vagueTerms ?? []).forEach((vague, idx) => {
    const allSpans = findAllQuoteSpans(sourceText, vague.quote ?? '');
    const itemId = `req_vague_${idx}_${slugify(vague.term || 'term')}`;

    if (allSpans.length === 0) {
      unverifiedQuotes.push({
        kind: 'vagueTerm',
        label: vague.term,
        quote: vague.quote ?? '',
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
        evidenceStatus:
          typeof vague.quote === 'string' && vague.quote.trim().length > 0
            ? 'invalid_evidence'
            : 'absent_evidence',
        reason: `Downgraded (unverified_quote): ${vague.reason}`,
        reviewState: 'unverified_quote',
        mergeGroup: mergeGroupForVagueCategory(vague.category),
        unverifiedQuote: vague.quote ?? '',
      });
      return;
    }

    const isAmbiguous = allSpans.length > 1;
    vagueTerms.push({
      id: itemId,
      field: `vague_${vague.category}_${slugify(vague.term)}`,
      value: vague.term,
      status: 'Unclear',
      applicability: 'applicable',
      polarity: 'positive',
      owner: 'shared',
      actor: 'general',
      spans: [allSpans[0]],
      candidateSpans: isAmbiguous ? allSpans : undefined,
      hasAmbiguousEvidence: isAmbiguous,
      evidenceStatus: isAmbiguous ? 'ambiguous_evidence' : 'verified_source',
      reason: vague.reason,
      reviewState: 'ai_candidate',
      mergeGroup: mergeGroupForVagueCategory(vague.category),
    });
  });

  for (const unmapped of candidate.unmappedCandidates ?? []) {
    const spans = findAllQuoteSpans(sourceText, unmapped.quote ?? '');
    unmappedCandidates.push({
      label: unmapped.label,
      quote: spans[0] ? spans[0].quote : unmapped.quote,
      proposedDecisions: [...(unmapped.proposedDecisions ?? [])],
      rationale: unmapped.rationale,
      spans: spans.length > 0 ? [spans[0]] : [],
      quoteVerified: spans.length > 0,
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

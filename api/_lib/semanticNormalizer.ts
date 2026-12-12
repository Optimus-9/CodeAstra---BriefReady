/**
 * Conservative deterministic semantic proposal guard for `/api/map-request`.
 *
 * Distinguishes independently supported broad facts from unsupported narrower
 * decision bindings without manufacturing replacement text, auto-approving
 * requirements, or reimplementing the deterministic reasoning engine.
 */

import type {
  CandidateCapability,
  ExplicitItemCandidate,
  SemanticMappingCandidate,
} from '../../src/types/brief.js';
import { getDecisionNode, REGISTRY } from '../../src/engine/registry.js';

interface TextSpan {
  start: number;
  end: number;
}

interface ClauseContext {
  clause: string;
  leadingConditional: boolean;
}

const NON_COLLIDING_FIELD_REMAP: Record<string, string> = {
  booking_workflow: 'booking_capability',
  payment_requirement: 'online_payment_capability',
  payment_methods: 'payment_methods_scope',
  payment_gateway: 'payment_gateway_scope',
  customer_authentication: 'customer_access_preference',
  staff_authentication: 'staff_access_preference',
  order_workflow: 'order_workflow_scope',
  order_fulfillment: 'order_fulfillment_scope',
  order_delivery_details: 'order_delivery_details_scope',
  order_pickup_details: 'order_pickup_details_scope',
  order_customization: 'order_customization_scope',
  order_customization_details: 'order_customization_details_scope',
};

const NEGATION_RE =
  /\b(?:no|not|without|never|avoid|except|instead\s+of|rather\s+than|excluding|don'?t|do\s+not|doesn'?t|does\s+not|won'?t|will\s+not|wouldn'?t|would\s+not|cannot|can'?t|couldn'?t|could\s+not|must\s+not|mustn'?t|should\s+not|shouldn'?t|isn'?t|aren'?t|unable\s+to|disable(?:s|d)?|disabling|forbid(?:s|den|ding)?|prohibit(?:s|ed|ing)?|ban(?:s|ned|ning)?|ruled\s+out)\b/i;

const POSITIVE_LIST_BREAK_RE =
  /\b(?:but|however|instead|rather|use|allow|allows|accept|accepts|enable|enables|support|supports|require|requires|offer|offers|provide|provides|add|adds|want|wants|need|needs|prefer|prefers)\b/i;

const PRE_COMMA_LIST_NEGATION_RE =
  /\b(?:(?:do\s+not|don'?t|doesn'?t|does\s+not|won'?t|cannot|can'?t|must\s+not|should\s+not|never|avoid|excluding)\s+(?:offer|support|use|allow|accept|enable|add|include|provide|want|need|ship)|no\s+(?:courier|shipping|delivery|pickup|digital|stripe|razorpay|paypal|cards?|wallets?|guest|customer))\b/i;

const SPECULATIVE_OR_FUTURE_RE =
  /\b(?:if|unless|assuming|suppose|depending\s+on|maybe|might|perhaps|possibly|later|next\s+phase|phase\s*(?:2|two)|v2|future|eventually|post[\s-]?launch|after\s+launch|down\s+the\s+road|on\s+the\s+roadmap|wishlist|nice\s+to\s+have|tbd|to\s+be\s+decided)\b/i;

const LEADING_CONDITIONAL_OR_DEFERRED_RE =
  /^\s*(?:if|unless|assuming|suppose|maybe|perhaps|possibly|later|in\s+(?:the\s+)?future|phase\s*(?:2|two)|v2|next\s+phase|post[\s-]?launch|after\s+launch|when\s+ready)\b/i;

const POST_PREDICATE_NEGATION_RE =
  /^(?:(?![,;.]|\b(?:and|without|instead\s+of|rather\s+than)\b)[\w\s/-]){0,24}?(?:(?:is|are|was|were|will\s+be|should\s+be|can\s+be|may\s+be|remains?)\s+)?(?:(?:not|never|no\s+longer)\s+(?:available|supported|allowed|permitted|enabled|offered|included|used|provided|possible|needed|required|active|an\s+option)|(?:unavailable|unsupported|disabled|disallowed|prohibited|forbidden|excluded)|(?:isn'?t|aren'?t|won'?t\s+be|can'?t\s+be|cannot\s+be)\s+(?:available|supported|allowed|permitted|enabled|offered|included|used|provided|possible|active))\b|^[\s:,-]*(?:not\s+(?:available|supported|allowed|permitted|enabled|offered|used|provided)|unavailable|disabled)\b/i;

const COMPOUND_COPULA_NEGATION_RE =
  /\b(?:(?:is|are|was|were|will\s+be|should\s+be|can\s+be|may\s+be|remains?)\s+(?:(?:not|never|no\s+longer)\s+(?:available|supported|allowed|permitted|enabled|offered|included|used|provided|possible|needed|required|active|an\s+option)|unavailable|unsupported|disabled|disallowed|prohibited|forbidden|excluded)|(?:isn'?t|aren'?t|won'?t\s+be|can'?t\s+be|cannot\s+be)\s+(?:available|supported|allowed|permitted|enabled|offered|included|used|provided|possible|active))\b/i;

const EXPLICIT_PROHIBITION_AUTH_RE =
  /\b(?:no\s+customer\s+accounts?(?!\s*(?:are|is|will\s+be)?\s*(?:ever\s+)?(?:required|needed|necessary|mandatory|expected)\b)|no\s+accounts?\s+(?:allowed|permitted|supported|created|enabled)|customer\s+accounts?\s+(?:are\s+|is\s+)?(?:prohibited|forbidden|not\s+allowed|not\s+permitted|not\s+supported|disabled|disallowed|banned)|prohibit(?:s|ed|ing)?\s+(?:customer\s+)?accounts?|forbid(?:s|den|ding)?\s+(?:customer\s+)?accounts?|ban(?:s|ned|ning)?\s+(?:customer\s+)?accounts?|(?:do\s+not|don'?t|cannot|can'?t|must\s+not|mustn'?t|never)\s+(?:allow|support|create|offer|enable|permit)\s+(?:customer\s+)?accounts?|without\s+any\s+customer\s+accounts?|guest[\s-]?only(?:\s+no\s+accounts?)?)\b/i;

const NON_REQUIREMENT_AUTH_RE =
  /\b(?:(?:do\s+not|don'?t|won'?t|need\s+not)\s+(?:need|have\s+to\s+(?:have|create)|force|require)\s+(?:customer\s+)?(?:an?\s+)?accounts?|(?:customer\s+)?accounts?\s+(?:are|is|aren'?t|isn'?t)\s+not\s+(?:required|needed|necessary|mandatory)|(?:customer\s+)?accounts?\s+(?:aren'?t|isn'?t)\s+(?:required|needed|necessary|mandatory)|no\s+(?:customer\s+)?accounts?\s+(?:are\s+|is\s+)?(?:needed|required|necessary|mandatory)|no\s+(?:login|sign[\s-]?in|sign[\s-]?up|registration)\s+(?:is\s+)?(?:needed|required|necessary|mandatory))\b/i;

const AFFIRMATIVE_GUEST_FLOW_RE =
  /\b(?:without\s+(?:an?\s+|creating\s+an?\s+|needing\s+an?\s+|making\s+an?\s+)?accounts?|without\s+(?:signing\s+in|logging\s+in|registering)|(?:allow|allows|allowed|enable|enables|enabled|support|supports|supported|offer|offers|offered|provide|provides|provided|include|includes)\s+guest\s+(?:checkout|orders?|ordering|bookings?|appointments?|access|flow)|guest\s+(?:checkout|orders?|ordering|bookings?|access|flow)\s+(?:is\s+|are\s+)?(?:allowed|supported|available|enabled|permitted)|checkout\s+as\s+(?:a\s+)?guest|order\s+as\s+(?:a\s+)?guest|book\s+as\s+(?:a\s+)?guest)\b/i;

const NEGATED_GUEST_ACCESS_RE =
  /\b(?:(?:do\s+not|don'?t|doesn'?t|does\s+not|cannot|can'?t|must\s+not|mustn'?t|never|won'?t|refuse(?:s|d)?)\s+(?:allow|offer|support|permit|enable|provide)\s+guest\s+(?:checkout|orders?|ordering|bookings?|appointments?|access|flow)|no\s+guest\s+(?:checkout|orders?|ordering|bookings?|access|flow)|guest\s+(?:checkout|orders?|ordering|bookings?|access|flow)\s+(?:is\s+|are\s+)?(?:not\s+(?:allowed|permitted|supported|available|enabled)|disabled|prohibited|forbidden|disallowed|unavailable)|(?:cannot|can'?t|must\s+not|unable\s+to)\s+(?:checkout|order|book|proceed)\s+(?:as\s+(?:a\s+)?guest|without\s+(?:an?\s+|creating\s+an?\s+|needing\s+an?\s+)?accounts?))\b/i;

const OPTIONAL_CUSTOMER_ACCOUNT_RE =
  /\b(?:optional\s+(?:customer\s+)?(?:accounts?|login)|(?:customer\s+)?(?:accounts?|login)\s+(?:are|is)\s+optional|optionally\s+(?:create(?:\s+an?\s+account)?|sign\s*in|register)|guest\s+or\s+(?:create\s+an?\s+)?account)\b/i;

const CUSTOMER_REQUIRED_ACCOUNT_RE =
  /\b(?:(?:customers?|users?|clients?|shoppers?|patients?|members?|buyers?|visitors?)(?:\s+and\s+\w+)?\s+(?:must|have\s+to|need\s+to|are\s+required\s+to)\s+(?:log\s*in|sign\s*in|sign\s*up|register|create\s+(?:an?\s+)?account)|(?:customer|user|shopper|member|buyer|patient)\s+(?:accounts?|logins?|sign[\s-]?ins?|registration)\s+(?:are|is)\s+(?:required|mandatory)|require(?:s|d)?\s+(?:a\s+)?(?:customer|user|shopper|member|buyer|patient)\s+(?:account|accounts|login|sign[\s-]?in|registration)|mandatory\s+(?:customer|user|shopper|member|buyer|patient)\s+(?:accounts?|login|sign[\s-]?in))\b/i;

const GENERIC_REQUIRED_ACCOUNT_RE =
  /\b(?:must\s+(?:log\s*in|sign\s*in|register|create\s+(?:an?\s+)?account)|accounts?\s+(?:are|is)\s+(?:required|mandatory)|login\s+(?:is\s+)?(?:required|mandatory)|require(?:s|d)?\s+(?:accounts?|login|sign[\s-]?in|registration)|mandatory\s+(?:accounts?|login))\b/i;

const HAS_STAFF_NOUN_RE =
  /\b(?:staff|admin|admins|administrator|administrators|employee|employees|manager|managers|team|stylist|stylists|barber|barbers|doctor|doctors|therapist|therapists|practitioner|practitioners|operator|operators|owner|owners|backoffice|internal)\b/i;

const HAS_CLAUSE_PREDICATE_RE =
  /\b(?:is|are|was|were|be|can|could|will|would|shall|should|may|might|must|do|does|did|don'?t|doesn'?t|didn'?t|won'?t|cannot|can'?t|need|needs|needed|have|has|had|want|wants|wanted|allow|allows|allowed|support|supports|supported|offer|offers|offered|accept|accepts|accepted|use|uses|used|book|books|booked|reserve|reserves|reserved|request|requests|requested|order|orders|ordered|pay|pays|paid|browse|browses|browsed|pick|picks|picked|collect|collects|collected|require|requires|required|approve|approves|approved|login|log\s*in|sign\s*in|register|create|include|includes|included|only)\b/i;

const COORDINATED_CLAUSE_SPLIT_RE =
  /,\s+(?:and|but|while|whereas|plus)\s+(?=[a-z])|\s+(?:and|but|while|whereas|plus)\s+(?=(?:customers?|users?|clients?|shoppers?|patients?|members?|buyers?|visitors?|guests?|staff|admins?|administrators?|employees?|managers?|owners?|stylists?|doctors?|therapists?|team|(?:home|local|express|courier|same[\s-]?day)\s+delivery|(?:in[\s-]?store|store|curbside|local)\s+pickup|delivery|shipping|courier|pickup|pickups?|digital\s+(?:delivery|fulfillment|downloads?)|guest\s+checkout|(?:customer|staff|admin|user)\s+(?:accounts?|logins?)|accounts?|logins?|mobile\s+apps?|no\s+|do\s+not|don'?t|maybe|later|possibly|in\s+phase|[a-z-]+(?:\s+[a-z-]+){0,2}\s+(?:is|are|was|were|must|should|will|can)\b)\b)/gi;

function findWhitespaceNormalizedSpans(
  sourceText: string,
  quote: string
): TextSpan[] {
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
  const matches: TextSpan[] = [];
  let from = 0;
  while (from <= normSource.length - normQuote.length) {
    const idx = normSource.indexOf(normQuote, from);
    if (idx === -1) break;
    matches.push({
      start: normChars[idx].origStart,
      end: normChars[idx + normQuote.length - 1].origEnd,
    });
    from = idx + 1;
  }
  return matches;
}

function findQuoteSpans(sourceText: string, quote: string): TextSpan[] {
  if (!quote || quote.trim().length === 0 || !sourceText) return [];
  const exact: TextSpan[] = [];
  let idx = sourceText.indexOf(quote);
  while (idx !== -1) {
    exact.push({ start: idx, end: idx + quote.length });
    idx = sourceText.indexOf(quote, idx + 1);
  }
  return exact.length > 0 ? exact : findWhitespaceNormalizedSpans(sourceText, quote);
}

function extractEnclosingClauses(
  sourceText: string,
  spans: TextSpan[]
): ClauseContext[] {
  const contexts: ClauseContext[] = [];
  for (const span of spans) {
    let sentStart = span.start;
    while (sentStart > 0 && !/[.!?\n;]/.test(sourceText[sentStart - 1])) {
      sentStart -= 1;
    }
    let sentEnd = span.end;
    while (sentEnd < sourceText.length && !/[.!?\n;]/.test(sourceText[sentEnd])) {
      sentEnd += 1;
    }

    const sentence = sourceText.slice(sentStart, sentEnd);
    const leadingConditional = LEADING_CONDITIONAL_OR_DEFERRED_RE.test(sentence);
    const relStart = span.start - sentStart;
    const relEnd = span.end - sentStart;

    let clauseLeft = 0;
    let clauseRight = sentence.length;

    const splitRe = new RegExp(
      COORDINATED_CLAUSE_SPLIT_RE.source,
      COORDINATED_CLAUSE_SPLIT_RE.flags
    );
    let m: RegExpExecArray | null;
    while ((m = splitRe.exec(sentence)) !== null) {
      const bStart = m.index;
      const bEnd = bStart + m[0].length;
      if (bEnd <= relStart) {
        if (HAS_CLAUSE_PREDICATE_RE.test(sentence.slice(clauseLeft, bStart))) {
          clauseLeft = Math.max(clauseLeft, bEnd);
        }
      } else if (bStart >= relEnd) {
        if (HAS_CLAUSE_PREDICATE_RE.test(sentence.slice(clauseLeft, bStart))) {
          clauseRight = Math.min(clauseRight, bStart);
          break;
        }
      }
    }

    contexts.push({
      clause: sentence.slice(clauseLeft, clauseRight),
      leadingConditional,
    });
  }
  return contexts;
}

/**
 * Checks whether `pattern` appears affirmatively inside any verified clause,
 * guarding pre-match, list-comma, post-match predicate negation, and conditional/deferred phrasing.
 */
function hasAffirmativePattern(
  contexts: ClauseContext[],
  pattern: RegExp
): boolean {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  for (const ctx of contexts) {
    if (ctx.leadingConditional) continue;
    const clause = ctx.clause;
    const re = new RegExp(pattern.source, flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(clause)) !== null) {
      const matchStart = m.index;
      const matchEnd = matchStart + m[0].length;
      const prefixUpToMatch = clause.slice(0, matchStart);
      if (LEADING_CONDITIONAL_OR_DEFERRED_RE.test(prefixUpToMatch)) {
        continue;
      }

      const prevSep = Math.max(
        clause.lastIndexOf(';', matchStart),
        clause.lastIndexOf(',', matchStart)
      );

      const localBefore = clause.slice(
        Math.max(prevSep + 1, matchStart - 60),
        matchStart
      );

      if (
        NEGATION_RE.test(localBefore) ||
        SPECULATIVE_OR_FUTURE_RE.test(localBefore)
      ) {
        continue;
      }

      // Propagate negated list heads across comma lists (e.g., "Do not offer A, B, or C")
      if (prevSep !== -1 && clause[prevSep] === ',') {
        const betweenCommaAndMatch = clause.slice(prevSep + 1, matchStart);
        const beforeComma = clause.slice(0, prevSep);
        const afterMatchClause = clause.slice(matchEnd, Math.min(clause.length, matchEnd + 28));
        if (
          /^\s*(?:or|nor)?\s*$/i.test(betweenCommaAndMatch) &&
          !POSITIVE_LIST_BREAK_RE.test(betweenCommaAndMatch) &&
          PRE_COMMA_LIST_NEGATION_RE.test(beforeComma) &&
          !/^\s+(?:is|are|available|allowed|supported|enabled|required|optional|only)\b/i.test(
            afterMatchClause
          )
        ) {
          continue;
        }
      }

      const postPredicateWindow = clause.slice(
        matchEnd,
        Math.min(clause.length, matchEnd + 55)
      );
      if (POST_PREDICATE_NEGATION_RE.test(postPredicateWindow)) {
        continue;
      }

      if (!HAS_CLAUSE_PREDICATE_RE.test(prefixUpToMatch)) {
        const compoundTail = clause.slice(
          matchEnd,
          Math.min(clause.length, matchEnd + 90)
        );
        const compoundNeg = COMPOUND_COPULA_NEGATION_RE.exec(compoundTail);
        if (compoundNeg) {
          const bridge = compoundTail.slice(0, compoundNeg.index);
          if (
            !/[;.?]/.test(bridge) &&
            !HAS_CLAUSE_PREDICATE_RE.test(bridge) &&
            !/\b(?:without|instead\s+of|rather\s+than)\b/i.test(bridge)
          ) {
            continue;
          }
        }
      }

      // Inspect trailing speculation/deferral up to semicolon or new coordinated clause
      const tailSlice = clause.slice(matchEnd);
      const coordIdx = tailSlice.search(/,?\s+(?:and|but|while|whereas)\s+/i);
      const semiIdx = tailSlice.indexOf(';');
      let tailBound = tailSlice.length;
      if (coordIdx !== -1) tailBound = Math.min(tailBound, coordIdx);
      if (semiIdx !== -1) tailBound = Math.min(tailBound, semiIdx);
      const localAfter = tailSlice.slice(0, Math.min(tailBound, 50));

      if (SPECULATIVE_OR_FUTURE_RE.test(localAfter)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function splitActorMicroClauses(contexts: ClauseContext[]): ClauseContext[] {
  const result: ClauseContext[] = [];
  for (const ctx of contexts) {
    if (ctx.leadingConditional) continue;
    const parts = ctx.clause.split(/\s*(?:;|,?\s+(?:and|but|while|whereas))\s+/i);
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        result.push({
          clause: trimmed,
          leadingConditional: LEADING_CONDITIONAL_OR_DEFERRED_RE.test(trimmed),
        });
      }
    }
  }
  return result;
}

function isStaffOnlyAuthClause(clause: string): boolean {
  return (
    HAS_STAFF_NOUN_RE.test(clause) &&
    !/\b(?:customers?|users?|clients?|shoppers?|patients?|members?|buyers?|visitors?)\b/i.test(
      clause
    )
  );
}

interface CustomerAuthSignals {
  hasBanWording: boolean;
  hasGuestAccessWording: boolean;
  hasNegatedGuestAccessWording: boolean;
  hasOptionalWording: boolean;
  hasRequiredWording: boolean;
  hasContradiction: boolean;
  hasStaffOnlyAuth: boolean;
}

function assessCustomerAuthSignals(contexts: ClauseContext[]): CustomerAuthSignals {
  const microClauses = splitActorMicroClauses(contexts);
  const customerMicroClauses = microClauses.filter(
    (mc) => !mc.leadingConditional && !isStaffOnlyAuthClause(mc.clause)
  );
  const hasStaffOnlyAuth = microClauses.some(
    (mc) => !mc.leadingConditional && isStaffOnlyAuthClause(mc.clause)
  );

  const hasBanWording = customerMicroClauses.some(
    (mc) =>
      !SPECULATIVE_OR_FUTURE_RE.test(mc.clause) &&
      EXPLICIT_PROHIBITION_AUTH_RE.test(mc.clause) &&
      !/\b(?:not\s+(?:prohibited|forbidden|banned|guest[\s-]?only)|never\s+(?:prohibit|ban))\b/i.test(
        mc.clause
      )
  );

  const hasNonRequirement = customerMicroClauses.some(
    (mc) =>
      !SPECULATIVE_OR_FUTURE_RE.test(mc.clause) &&
      NON_REQUIREMENT_AUTH_RE.test(mc.clause) &&
      !/\b(?:but\s+(?:login|accounts?)\s+(?:are|is)\s+required)\b/i.test(mc.clause)
  );

  const hasAffirmativeGuestFlow = hasAffirmativePattern(
    customerMicroClauses,
    AFFIRMATIVE_GUEST_FLOW_RE
  );

  const hasGuestAccessWording = hasNonRequirement || hasAffirmativeGuestFlow;

  const hasNegatedGuestAccessWording = customerMicroClauses.some(
    (mc) =>
      !SPECULATIVE_OR_FUTURE_RE.test(mc.clause) &&
      NEGATED_GUEST_ACCESS_RE.test(mc.clause)
  );

  const hasOptionalWording = hasAffirmativePattern(
    customerMicroClauses,
    OPTIONAL_CUSTOMER_ACCOUNT_RE
  );

  const hasRequiredWording =
    hasAffirmativePattern(customerMicroClauses, CUSTOMER_REQUIRED_ACCOUNT_RE) ||
    hasAffirmativePattern(
      customerMicroClauses.filter((mc) => !HAS_STAFF_NOUN_RE.test(mc.clause)),
      GENERIC_REQUIRED_ACCOUNT_RE
    );

  const hasContradiction =
    (hasBanWording && (hasOptionalWording || hasRequiredWording)) ||
    (hasGuestAccessWording && (hasRequiredWording || hasNegatedGuestAccessWording)) ||
    (hasOptionalWording && (hasRequiredWording || hasNegatedGuestAccessWording));

  return {
    hasBanWording,
    hasGuestAccessWording,
    hasNegatedGuestAccessWording,
    hasOptionalWording,
    hasRequiredWording,
    hasContradiction,
    hasStaffOnlyAuth,
  };
}

function isOnlineCheckoutNarrowInRegistry(): boolean {
  const dec = getDecisionNode('payment_requirement');
  const opt = dec?.options?.find((o) => o.id === 'online_checkout');
  if (!opt) return false;
  return /\b(card|wallet)\b/i.test(`${opt.label} ${opt.description}`);
}

function isOptionSupportedByEvidence(
  decisionId: string,
  optionId: string,
  contexts: ClauseContext[]
): boolean {
  const textPool = contexts;

  switch (decisionId) {
    case 'booking_workflow': {
      if (optionId === 'manual_approval') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:manual(?:ly)?\s+(?:staff\s+)?approv\w*|staff\s+(?:review\w*|approv\w*|confirm\w*)|approv\w*\s+by\s+staff|approval\s+(?:queue|workflow|step)|pending\s+approval|review\s+and\s+(?:approve|confirm))\b/i
        );
      }
      if (optionId === 'live_reservation') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:live\s+(?:slot|booking|calendar|reserv\w*|availab\w*)|real[\s-]?time\s+(?:slot|availab\w*|calendar|reserv\w*|booking\w*)|(?:in\s+)?real[\s-]?time|instant\s+(?:booking|reserv\w*|confirm\w*)|auto[\s-]?confirm\w*|(?:view|see|pick|choose|book|reserve)\s+(?:open|available)\s+(?:time\s+)?slots?)\b/i
        );
      }
      if (optionId === 'hybrid') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:hybrid|selective\s+approv\w*|auto[\s-]?confirm\w*.*\bapprov\w*|some\s+(?:services?|appointments?|bookings?)\s+require\s+(?:staff\s+|manual\s+)?approv\w*)\b/i
        );
      }
      return true;
    }

    case 'customer_authentication': {
      const auth = assessCustomerAuthSignals(textPool);
      if (auth.hasContradiction) {
        return false;
      }
      if (optionId === 'guest_only') {
        return auth.hasBanWording;
      }
      if (optionId === 'optional_account') {
        return auth.hasOptionalWording;
      }
      if (optionId === 'required_account') {
        return auth.hasRequiredWording;
      }
      return true;
    }

    case 'payment_requirement': {
      if (optionId === 'online_checkout') {
        if (isOnlineCheckoutNarrowInRegistry()) {
          return hasAffirmativePattern(
            textPool,
            /\b(?:card|cards|credit\s*card|debit\s*card|wallet|wallets|e[\s-]?wallet|digital\s+wallet|mobile\s+wallet|apple\s*pay|google\s*pay|card\s*\/\s*wallet)\b/i
          );
        }
        return hasAffirmativePattern(
          textPool,
          /\b(?:pay\s+(?:online|(?:via|with|by)\s+(?:card|cards|credit\s*card|debit\s*card|wallet|wallets|apple\s*pay|google\s*pay|upi|netbanking|bank\s+transfer|ach|sepa|stripe|razorpay|paypal))|online\s+(?:[\w/&-]+\s+){0,2}(?:payment|payments|checkout)|checkout\s+online|accept\s+(?:online\s+|digital\s+|electronic\s+)?payments?(?:\s+online)?)\b/i
        );
      }
      if (optionId === 'invoice_or_offline') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:invoice|in[\s-]?person|pay\s+at\s+(?:venue|counter|pickup|salon|store)|cash\s+(?:only|on\s+delivery)|offline\s+(?:or\s+invoice\s+)?payment)\b/i
        );
      }
      if (optionId === 'no_online_payment') {
        return textPool.some(
          (ctx) =>
            !ctx.leadingConditional &&
            !SPECULATIVE_OR_FUTURE_RE.test(ctx.clause) &&
            /\b(?:no\s+(?:online\s+)?payments?(?:\s+flow(?:\s+needed)?)?|no\s+money\s+changes\s+hands|don'?t\s+(?:accept|take|process)\s+(?:online\s+)?payments?|do\s+not\s+(?:accept|take|process)\s+(?:online\s+)?payments?|without\s+(?:online\s+)?payments?|free\s+of\s+charge|payments?\s+(?:disabled|not\s+needed))\b/i.test(
              ctx.clause
            )
        );
      }
      return true;
    }

    case 'payment_gateway': {
      if (optionId === 'stripe') {
        return hasAffirmativePattern(textPool, /\bstripe\b/i);
      }
      if (optionId === 'razorpay_or_local') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:razorpay|payu|cashfree|phonepe|local\s+(?:payment\s+)?gateway|regional\s+(?:payment\s+)?gateway)\b/i
        );
      }
      return true;
    }

    case 'payment_methods': {
      if (optionId === 'cards') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:card|cards|credit\s*card|debit\s*card|card\s*\/\s*wallet|visa|mastercard|amex)\b/i
        );
      }
      if (optionId === 'digital_wallets') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:digital\s+wallets?|mobile\s+wallets?|e[\s-]?wallets?|wallets?|apple\s*pay|google\s*pay|paypal|card\s*\/\s*wallet)\b/i
        );
      }
      if (optionId === 'bank_or_local_methods') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:bank\s+transfers?|netbanking|upi|ach|sepa|wire\s+transfers?|local\s+(?:payment\s+)?methods?|direct\s+debit)\b/i
        );
      }
      return hasAffirmativePattern(
        textPool,
        new RegExp(`\\b${optionId.replace(/_/g, '[\\s_/-]?')}\\b`, 'i')
      );
    }

    case 'order_workflow': {
      if (optionId === 'multi_item_cart') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:shopping\s+cart|multi[\s-]?item\s+cart|\bcart\b|\bbasket\b|add\s+multiple\s+items|shopping\s+bag)\b/i
        );
      }
      if (optionId === 'single_order_form') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:single[\s-]?item\s+(?:order|form)|direct\s+order\s+form|quote\s+request|single\s+order\s+form|without\s+(?:a\s+)?(?:shopping\s+)?cart)\b/i
        );
      }
      return true;
    }

    case 'order_fulfillment': {
      if (optionId === 'delivery') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:shipping|ship(?:ped|ping)?|local\s+delivery|home\s+delivery|courier(?:\s+shipping)?|deliver(?:y|ies|ed)?\s+address|deliver\s+to)\b/i
        );
      }
      if (optionId === 'pickup_collection') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:pick[\s-]?up|pickup|in[\s-]?store\s+collection|store\s+collection|curbside|collect\s+(?:in\s+store|at\s+store|from\s+store))\b/i
        );
      }
      if (optionId === 'digital') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:digital(?:ly)?(?:\s+fulfill\w*|\s+deliver\w*|\s+downloads?)?|electronic\s+delivery|instant\s+download|downloadable)\b/i
        );
      }
      return true;
    }

    case 'order_delivery_details': {
      if (optionId === 'flat_local_delivery') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:flat[\s-]?rate(?:\s+local)?\s+delivery|fixed\s+(?:local\s+)?delivery\s+fee)\b/i
        );
      }
      if (optionId === 'carrier_shipping_zones') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:carrier(?:\s*\/\s*zone[\s-]?based)?\s+shipping|shipping\s+zones?|zone[\s-]?based\s+shipping|rates?\s+by\s+(?:region|weight))\b/i
        );
      }
      return true;
    }

    case 'order_pickup_details': {
      if (optionId === 'single_store_hours') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:single\s+(?:pickup\s+)?location|one\s+location|store\s+hours)\b/i
        );
      }
      if (optionId === 'scheduled_pickup_slots') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:scheduled\s+pickup\s+(?:windows?|slots?)|pickup\s+(?:time\s+)?slots?|collection\s+(?:time\s+)?slots?|multi[\s-]?location|multiple\s+locations?)\b/i
        );
      }
      return true;
    }

    case 'order_customization': {
      if (optionId === 'customization_required') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:custom(?:iz(?:e|ed|ation|able))?|personaliz(?:e|ed|ation)|made[\s-]?to[\s-]?order|bespoke|engraving|inscription)\b/i
        );
      }
      if (optionId === 'standard_only') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:standard\s+(?:items?|products?|catalog\s+items?)\s+only|no\s+customization|off[\s-]?the[\s-]?shelf\s+only)\b/i
        );
      }
      return true;
    }

    case 'order_customization_details': {
      if (optionId === 'fixed_preset_options') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:fixed\s+(?:option|preset|variant|size|finish)\w*|preset\s+(?:options?|selectors?|variants?)|no\s+dynamic\s+pricing|fixed\s+pricing)\b/i
        );
      }
      if (optionId === 'pricing_lead_time_rules') {
        return hasAffirmativePattern(
          textPool,
          /\b(?:dynamic\s+pric(?:e|ing)|(?:adjust|affect|calculate)\w*\s+(?:item\s+)?pric(?:e|ing)|lead[\s-]?times?|turnaround\s+time)\b/i
        );
      }
      return true;
    }

    default:
      return true;
  }
}

function validateRegistrySyntaxStrict(
  decisionId: string,
  options: string[]
): string[] {
  const node = getDecisionNode(decisionId);
  if (!node) return [];
  const validOptIds = new Set((node.options ?? []).map((o) => o.id));
  const clean = Array.from(new Set(options)).filter(
    (opt) => opt !== 'other' && opt !== 'undecided' && validOptIds.has(opt)
  );
  if (clean.length === 0) return [];
  if (!node.allowMultiple && clean.length > 1) return [];
  for (const [a, b] of node.incompatiblePairs ?? []) {
    if (clean.includes(a) && clean.includes(b)) return [];
  }
  return clean;
}

interface NarrowValueRule {
  decisionIds: readonly string[];
  valuePattern: RegExp;
  positiveOnly?: boolean;
  optionDecisionId: string;
  optionId: string;
  customCheck?: (contexts: ClauseContext[]) => boolean;
}

const NARROW_VALUE_CLAIM_RULES: readonly NarrowValueRule[] = [
  {
    decisionIds: ['booking_workflow'],
    valuePattern:
      /\b(?:manual\s+(?:staff\s+)?approv\w*|staff\s+approv\w*|approval\s+(?:queue|workflow)|pending\s+approval|approv\w*\s+by\s+staff)\b/i,
    positiveOnly: true,
    optionDecisionId: 'booking_workflow',
    optionId: 'manual_approval',
  },
  {
    decisionIds: ['booking_workflow'],
    valuePattern:
      /\b(?:live\s+(?:slot|booking|reserv\w*|availab\w*)|real[\s-]?time\s+(?:slot|booking|reserv\w*|availab\w*)|instant\s+(?:booking|reserv\w*|confirm\w*)|auto[\s-]?confirm\w*)\b/i,
    positiveOnly: true,
    optionDecisionId: 'booking_workflow',
    optionId: 'live_reservation',
  },
  {
    decisionIds: ['booking_workflow'],
    valuePattern: /\b(?:hybrid|selective\s+(?:staff\s+)?approv\w*)\b/i,
    positiveOnly: true,
    optionDecisionId: 'booking_workflow',
    optionId: 'hybrid',
  },
  {
    decisionIds: ['customer_authentication'],
    valuePattern:
      /\b(?:mandatory|required)\s+(?:customer\s+)?(?:accounts?|login|sign[\s-]?in|registration)|(?:customer\s+)?(?:accounts?|login)\s+(?:are|is)\s+(?:required|mandatory)|must\s+(?:log\s*in|sign\s*in|register|create\s+(?:an?\s+)?account)\b/i,
    positiveOnly: true,
    optionDecisionId: 'customer_authentication',
    optionId: 'required_account',
  },
  {
    decisionIds: ['customer_authentication'],
    valuePattern:
      /\b(?:optional\s+(?:customer\s+)?(?:accounts?|login)|(?:customer\s+)?(?:accounts?|login)\s+(?:are|is)\s+optional|optionally\s+(?:create|sign\s+in|register)|guest\s+or\s+(?:create\s+an?\s+)?account)\b/i,
    positiveOnly: true,
    optionDecisionId: 'customer_authentication',
    optionId: 'optional_account',
  },
  {
    decisionIds: ['payment_requirement', 'payment_gateway'],
    valuePattern: /\bstripe\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_gateway',
    optionId: 'stripe',
  },
  {
    decisionIds: ['payment_requirement', 'payment_gateway'],
    valuePattern:
      /\b(?:razorpay|payu|cashfree|phonepe|local\s+(?:payment\s+)?gateway|regional\s+(?:payment\s+)?gateway)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_gateway',
    optionId: 'razorpay_or_local',
  },
  {
    decisionIds: ['payment_requirement', 'payment_methods', 'payment_gateway'],
    valuePattern:
      /\b(?:card\/wallet|credit\s*card|debit\s*card|cards?\s*(?:and|\/|or)\s*wallets?|wallets?|e[\s-]?wallet|digital\s+wallet|mobile\s+wallet|apple\s*pay|google\s*pay|paypal|credit\s*\/\s*debit\s*cards?)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_requirement',
    optionId: 'online_checkout',
    customCheck: (contexts) =>
      hasAffirmativePattern(
        contexts,
        /\b(?:card|cards|credit\s*card|debit\s*card|wallet|wallets|e[\s-]?wallet|digital\s+wallet|mobile\s+wallet|apple\s*pay|google\s*pay|card\s*\/\s*wallet)\b/i
      ),
  },
  {
    decisionIds: ['payment_methods'],
    valuePattern: /\b(?:credit\s*\/\s*debit\s*cards?|credit\s*cards?|debit\s*cards?|visa|mastercard)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_methods',
    optionId: 'cards',
  },
  {
    decisionIds: ['payment_methods'],
    valuePattern: /\b(?:digital\s+wallets?|mobile\s+wallets?|apple\s*pay|google\s*pay)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_methods',
    optionId: 'digital_wallets',
  },
  {
    decisionIds: ['payment_methods'],
    valuePattern: /\b(?:bank\s+transfers?|netbanking|upi|ach|sepa|local\s+(?:payment\s+)?methods?)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_methods',
    optionId: 'bank_or_local_methods',
  },
  {
    decisionIds: ['payment_requirement', 'payment_gateway'],
    valuePattern:
      /\b(?:invoice|in[\s-]?person(?:\s+payment)?|pay\s+(?:at|in)\s+(?:venue|counter|pickup|salon|store|person)|cash\s+(?:only|on\s+delivery)|offline\s+(?:or\s+invoice\s+)?payment)\b/i,
    positiveOnly: true,
    optionDecisionId: 'payment_requirement',
    optionId: 'invoice_or_offline',
  },
  {
    decisionIds: ['payment_requirement', 'payment_gateway'],
    valuePattern:
      /\b(?:no\s+(?:online\s+)?payment(?:s|\s+flow(?:\s+needed)?)?|no\s+money\s+changes\s+hands|free\s+of\s+charge|payments?\s+(?:disabled|not\s+needed))\b/i,
    optionDecisionId: 'payment_requirement',
    optionId: 'no_online_payment',
  },
  {
    decisionIds: ['order_workflow'],
    valuePattern:
      /\b(?:multi[\s-]?item\s+(?:shopping\s+)?cart|shopping\s+cart|shopping\s+bag|\bbasket\b|\bcart\b)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_workflow',
    optionId: 'multi_item_cart',
  },
  {
    decisionIds: ['order_workflow'],
    valuePattern:
      /\b(?:single[\s-]?(?:item\s+)?(?:\/?\s*custom\s+)?order\s*(?:form|request)|direct\s+order\s+form|quote\s+request(?:\s+form)?|without\s+(?:a\s+)?(?:shopping\s+)?cart)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_workflow',
    optionId: 'single_order_form',
  },
  {
    decisionIds: ['order_fulfillment'],
    valuePattern:
      /\b(?:home\s+delivery|local\s+delivery|courier(?:\s+shipping)?|shipping|ship(?:ped|ping)?|(?<!digital\s+)(?<!electronic\s+)deliver(?:y|ies|ed))\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_fulfillment',
    optionId: 'delivery',
  },
  {
    decisionIds: ['order_fulfillment'],
    valuePattern:
      /\b(?:pick[\s-]?up|pickup|in[\s-]?store\s+collection|store\s+collection|curbside)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_fulfillment',
    optionId: 'pickup_collection',
  },
  {
    decisionIds: ['order_fulfillment'],
    valuePattern:
      /\b(?:digital\s+fulfillment|digital\s+delivery|electronic\s+delivery|instant\s+download|downloadable)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_fulfillment',
    optionId: 'digital',
  },
  {
    decisionIds: ['order_customization'],
    valuePattern:
      /\b(?:customization\s+required|personalized\s+orders?|made[\s-]?to[\s-]?order|bespoke|engraving)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_customization',
    optionId: 'customization_required',
  },
  {
    decisionIds: ['order_customization'],
    valuePattern:
      /\b(?:standard\s+(?:items?|products?)\s+only|no\s+customization|off[\s-]?the[\s-]?shelf\s+only)\b/i,
    optionDecisionId: 'order_customization',
    optionId: 'standard_only',
  },
  {
    decisionIds: ['order_delivery_details'],
    valuePattern: /\b(?:flat[\s-]?rate(?:\s+local)?\s+delivery|fixed\s+(?:local\s+)?delivery\s+fee)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_delivery_details',
    optionId: 'flat_local_delivery',
  },
  {
    decisionIds: ['order_delivery_details'],
    valuePattern: /\b(?:carrier(?:\s*\/\s*zone[\s-]?based)?\s+shipping|shipping\s+zones?|zone[\s-]?based\s+shipping)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_delivery_details',
    optionId: 'carrier_shipping_zones',
  },
  {
    decisionIds: ['order_pickup_details'],
    valuePattern: /\b(?:single\s+(?:pickup\s+)?location|store\s+hours)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_pickup_details',
    optionId: 'single_store_hours',
  },
  {
    decisionIds: ['order_pickup_details'],
    valuePattern: /\b(?:scheduled\s+pickup|pickup\s+(?:time\s+)?slots?|multi[\s-]?location)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_pickup_details',
    optionId: 'scheduled_pickup_slots',
  },
  {
    decisionIds: ['order_customization_details'],
    valuePattern: /\b(?:fixed\s+(?:option|preset)\s+selectors?|no\s+dynamic\s+pricing)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_customization_details',
    optionId: 'fixed_preset_options',
  },
  {
    decisionIds: ['order_customization_details'],
    valuePattern: /\b(?:dynamic\s+pric(?:e|ing)|price\s*\/\s*lead[\s-]?time|lead[\s-]?time\s+rules?)\b/i,
    positiveOnly: true,
    optionDecisionId: 'order_customization_details',
    optionId: 'pricing_lead_time_rules',
  },
];

function valueAssertsUnsupportedNarrowClaim(
  decisionId: string | undefined,
  item: ExplicitItemCandidate,
  contexts: ClauseContext[],
  removedOptions: readonly string[] = []
): boolean {
  if (!decisionId) return false;
  const v = item.value;
  const isPositive = item.polarity === 'positive';

  if (decisionId === 'customer_authentication') {
    const auth = assessCustomerAuthSignals(contexts);
    if (auth.hasContradiction) {
      return true;
    }
    if (
      (EXPLICIT_PROHIBITION_AUTH_RE.test(v) || /\bguest[\s-]?only\b/i.test(v)) &&
      !isOptionSupportedByEvidence('customer_authentication', 'guest_only', contexts)
    ) {
      return true;
    }
  }

  for (const rule of NARROW_VALUE_CLAIM_RULES) {
    if (!rule.decisionIds.includes(decisionId)) continue;
    if (rule.positiveOnly && !isPositive) continue;
    if (!rule.valuePattern.test(v)) continue;
    const supported = rule.customCheck
      ? rule.customCheck(contexts)
      : isOptionSupportedByEvidence(rule.optionDecisionId, rule.optionId, contexts);
    if (!supported) {
      return true;
    }
  }

  if (isPositive && decisionId === 'payment_methods') {
    for (const opt of removedOptions) {
      if (new RegExp(`\\b${opt.replace(/_/g, '[\\s_/-]?')}\\b`, 'i').test(v)) {
        return true;
      }
    }
  }

  return false;
}

function getDecisionFieldSet(): Set<string> {
  return new Set(REGISTRY.decisions.map((d) => d.field));
}

function toNonCollidingField(field: string): string {
  return NON_COLLIDING_FIELD_REMAP[field] ?? `${field}_scope`;
}

function normalizeCapability(
  sourceText: string,
  cap: CandidateCapability
): { capability: CandidateCapability; convertedCustomerAccessToNonMandatory: boolean } {
  const next: CandidateCapability = { ...cap };
  if (next.id !== 'access' || next.actor !== 'customer') {
    return { capability: next, convertedCustomerAccessToNonMandatory: false };
  }

  const spans = findQuoteSpans(sourceText, next.quote);
  if (spans.length === 0) {
    return { capability: next, convertedCustomerAccessToNonMandatory: false };
  }

  const contexts = extractEnclosingClauses(sourceText, spans);
  const auth = assessCustomerAuthSignals(contexts);
  const hasSpeculativeOrConditional =
    contexts.length > 0 &&
    contexts.every((c) => c.leadingConditional || SPECULATIVE_OR_FUTURE_RE.test(c.clause));

  if (auth.hasContradiction || hasSpeculativeOrConditional) {
    next.applicability = 'candidate_active';
    delete next.accessPolicy;
    next.confidence = 'uncertain';
    return { capability: next, convertedCustomerAccessToNonMandatory: false };
  }

  if (next.applicability === 'excluded' || next.accessPolicy === 'prohibited') {
    if (auth.hasGuestAccessWording && !auth.hasBanWording) {
      next.applicability = 'candidate_active';
      next.accessPolicy = 'non_mandatory';
      return { capability: next, convertedCustomerAccessToNonMandatory: true };
    }
    if (
      !auth.hasBanWording &&
      (auth.hasNegatedGuestAccessWording ||
        auth.hasOptionalWording ||
        auth.hasRequiredWording ||
        auth.hasStaffOnlyAuth)
    ) {
      next.applicability = 'candidate_active';
      delete next.accessPolicy;
      next.confidence = 'uncertain';
      return { capability: next, convertedCustomerAccessToNonMandatory: false };
    }
  } else if (next.accessPolicy === 'non_mandatory') {
    if (
      (auth.hasNegatedGuestAccessWording || auth.hasRequiredWording || auth.hasStaffOnlyAuth) &&
      !auth.hasGuestAccessWording
    ) {
      next.applicability = 'candidate_active';
      delete next.accessPolicy;
      next.confidence = 'uncertain';
    }
  } else if (next.accessPolicy === 'optional') {
    if (
      (auth.hasNegatedGuestAccessWording || auth.hasBanWording || auth.hasStaffOnlyAuth) &&
      !auth.hasOptionalWording
    ) {
      delete next.accessPolicy;
      next.confidence = 'uncertain';
    }
  } else if (next.accessPolicy === 'required') {
    if (
      !auth.hasRequiredWording &&
      (auth.hasGuestAccessWording || auth.hasOptionalWording || auth.hasBanWording || auth.hasStaffOnlyAuth)
    ) {
      delete next.accessPolicy;
      next.confidence = 'uncertain';
    }
  }

  return { capability: next, convertedCustomerAccessToNonMandatory: false };
}

function normalizeExplicitItem(
  sourceText: string,
  rawItem: ExplicitItemCandidate,
  decisionFieldSet: Set<string>,
  convertedCustomerAccessToNonMandatory: boolean
): ExplicitItemCandidate {
  const item: ExplicitItemCandidate = {
    ...rawItem,
    ...(rawItem.selectedOptions ? { selectedOptions: [...rawItem.selectedOptions] } : {}),
  };

  const spans = findQuoteSpans(sourceText, item.quote);
  const contexts = extractEnclosingClauses(sourceText, spans);

  let strippedDecisionId: string | undefined;

  if (item.decisionId) {
    const syntaxValid = item.selectedOptions?.length
      ? validateRegistrySyntaxStrict(item.decisionId, item.selectedOptions)
      : [];

    if (syntaxValid.length === 0 || spans.length === 0) {
      strippedDecisionId = item.decisionId;
      delete item.decisionId;
      delete item.selectedOptions;
    } else {
      const supportedOptions = syntaxValid.filter((optId) =>
        isOptionSupportedByEvidence(item.decisionId!, optId, contexts)
      );
      const removedOptions = syntaxValid.filter(
        (optId) => !supportedOptions.includes(optId)
      );
      if (supportedOptions.length === 0) {
        strippedDecisionId = item.decisionId;
        delete item.decisionId;
        delete item.selectedOptions;
      } else if (
        valueAssertsUnsupportedNarrowClaim(
          item.decisionId,
          item,
          contexts,
          removedOptions
        )
      ) {
        strippedDecisionId = item.decisionId;
        delete item.decisionId;
        delete item.selectedOptions;
        item.status = 'Unclear';
      } else {
        item.selectedOptions = supportedOptions;
      }
    }
  } else if (item.selectedOptions !== undefined) {
    delete item.selectedOptions;
  }

  // If access/customer exclusion was normalized to non_mandatory, ensure unverified prohibition claim does not confirm
  if (
    convertedCustomerAccessToNonMandatory &&
    item.capabilityId === 'access' &&
    item.actor === 'customer' &&
    item.polarity === 'negative_constraint' &&
    EXPLICIT_PROHIBITION_AUTH_RE.test(item.value)
  ) {
    item.status = 'Unclear';
  }

  // Downgrade unsubstantiated narrow claims in item.value without fabricating replacement wording
  if (
    strippedDecisionId &&
    item.status === 'Confirmed' &&
    valueAssertsUnsupportedNarrowClaim(strippedDecisionId, item, contexts)
  ) {
    item.status = 'Unclear';
  }

  // Prevent critical field-name collision: unbound Confirmed items (or items with a stripped binding)
  // must never share a registry decision.field
  if (
    !item.decisionId &&
    (item.status === 'Confirmed' || Boolean(strippedDecisionId)) &&
    decisionFieldSet.has(item.field)
  ) {
    item.field = toNonCollidingField(item.field);
  }

  if (strippedDecisionId) {
    const suffix = `[Semantic guard: omitted unverified '${strippedDecisionId}' binding while retaining broad scope item.]`;
    if (!item.reason.includes(suffix)) {
      item.reason = item.reason.trim().length > 0 ? `${item.reason.trim()} ${suffix}` : suffix;
    }
  }

  return item;
}

/**
 * Normalizes a schema-valid `SemanticMappingCandidate` against `requestText`
 * and current `REGISTRY` semantics to prevent Round 2 overbinding defects.
 */
export function normalizeSemanticMappingProposal(
  requestText: string,
  candidate: SemanticMappingCandidate
): SemanticMappingCandidate {
  const decisionFieldSet = getDecisionFieldSet();
  let convertedCustomerAccessToNonMandatory = false;

  const capabilities = candidate.capabilities.map((cap) => {
    const res = normalizeCapability(requestText, cap);
    if (res.convertedCustomerAccessToNonMandatory) {
      convertedCustomerAccessToNonMandatory = true;
    }
    return res.capability;
  });

  const explicitItems = candidate.explicitItems.map((item) =>
    normalizeExplicitItem(
      requestText,
      item,
      decisionFieldSet,
      convertedCustomerAccessToNonMandatory
    )
  );

  return {
    goal: candidate.goal,
    capabilities,
    explicitItems,
    vagueTerms: candidate.vagueTerms.map((v) => ({ ...v })),
    unmappedCandidates: candidate.unmappedCandidates.map((u) => ({
      ...u,
      proposedDecisions: [...u.proposedDecisions],
    })),
  };
}

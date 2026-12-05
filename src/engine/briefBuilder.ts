import type {
  ChecklistItem,
  ClarificationQuestion,
  DraftBrief,
  EditableBriefField,
  ProjectState,
  RequirementItem,
} from '../types/brief';

/** Canonical placeholder for every unresolved field in a generated DraftBrief. */
export const TO_BE_CONFIRMED = 'To be confirmed';

const EDITABLE_BRIEF_FIELDS: readonly EditableBriefField[] = [
  'projectGoal',
  'deliverablesScope',
  'confirmedFeatures',
  'timelineAndDeadline',
  'contentAndAssets',
  'constraintsAndExclusions',
  'clientDependencies',
  'definitionOfDone',
];

function isVerifiedConfirmedItem(item: RequirementItem): boolean {
  if (item.status !== 'Confirmed') return false;
  if (item.applicability === 'inactive') return false;
  if (item.supersededBy) return false;
  if (
    item.reviewState === 'rejected' ||
    item.reviewState === 'unverified_quote' ||
    item.reviewState === 'user_edited_unverified'
  ) {
    return false;
  }
  if (item.reviewState === 'ai_candidate') {
    return item.spans.length > 0 && item.spans.every((span) => span.verified);
  }
  if (item.spans.length > 0) {
    return item.spans.every((span) => span.verified);
  }
  return item.reviewState === 'human_verified';
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const val of values) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function joinOrTbc(values: string[]): string {
  const unique = uniqueStrings(values);
  return unique.length > 0 ? unique.join('\n') : TO_BE_CONFIRMED;
}

function isTimelineField(field: string): boolean {
  return (
    field === 'target_deadline' ||
    field === 'timeline' ||
    field === 'deadline' ||
    field === 'launch_date'
  );
}

function isContentField(item: RequirementItem): boolean {
  return (
    item.capabilityId === 'content' ||
    item.field === 'content_ownership' ||
    item.field === 'content_copy_source' ||
    item.field === 'content_visual_assets' ||
    item.field === 'hosting_and_domain' ||
    item.field === 'ongoing_editing_ownership' ||
    item.field === 'client_logo_asset'
  );
}

function isDeliverableScopeField(field: string): boolean {
  return (
    field === 'deliverables_scope' ||
    field === 'catalog_scope' ||
    field === 'primary_scope_boundaries' ||
    field === 'page_count'
  );
}

/**
 * Separates verified confirmed requirements strictly into three distinct lists:
 * 1. Confirmed builder deliverables (`deliverablesChecklist`)
 * 2. Explicit constraints & exclusions (`constraintsAndExclusions`)
 * 3. Client dependencies (`clientDependencies`)
 */
export function getSeparatedBriefLists(requirements: RequirementItem[]): {
  deliverablesChecklist: ChecklistItem[];
  constraintsAndExclusions: string[];
  clientDependencies: string[];
} {
  const verified = requirements.filter(isVerifiedConfirmedItem);

  const checklistSeen = new Set<string>();
  const deliverablesChecklist: ChecklistItem[] = [];

  const constraintValues: string[] = [];
  const clientDependencyValues: string[] = [];

  for (const item of verified) {
    if (item.polarity === 'negative_constraint') {
      constraintValues.push(item.value);
      continue;
    }

    if (item.owner === 'client' && !isTimelineField(item.field)) {
      clientDependencyValues.push(item.value);
      continue;
    }

    if (
      item.owner === 'builder' &&
      item.polarity === 'positive' &&
      item.field !== 'project_goal' &&
      item.field !== 'definition_of_done' &&
      !isTimelineField(item.field)
    ) {
      const dedupeKey = `${item.capabilityId ?? 'none'}:${item.value.trim().toLowerCase()}`;
      if (!checklistSeen.has(dedupeKey)) {
        checklistSeen.add(dedupeKey);
        deliverablesChecklist.push({
          id: `chk_${item.id}`,
          label: item.value,
          capabilityId: item.capabilityId,
          actor: item.actor,
          sourceItemId: item.id,
          verified:
            item.spans.length > 0
              ? item.spans.every((s) => s.verified)
              : item.reviewState === 'human_verified',
        });
      }
    }
  }

  return {
    deliverablesChecklist,
    constraintsAndExclusions: uniqueStrings(constraintValues),
    clientDependencies: uniqueStrings(clientDependencyValues),
  };
}

/**
 * Generates an honest, structured `DraftBrief` from verified requirements.
 *
 * Guarantees:
 * - Only verified `Confirmed` items (`polarity: 'positive'`, `owner: 'builder'`) enter `deliverablesChecklist`.
 * - Negative constraints land strictly in `constraintsAndExclusions`.
 * - Client-owned items land strictly in `clientDependencies`.
 * - Any unresolved field literally renders `"To be confirmed"`.
 */
export function buildDraftBrief(
  requirements: RequirementItem[],
  manualEdits?: Partial<DraftBrief>
): DraftBrief {
  const verified = requirements.filter(isVerifiedConfirmedItem);
  const separated = getSeparatedBriefLists(verified);

  const goalValues = verified
    .filter((item) => item.field === 'project_goal' && item.polarity === 'positive')
    .map((item) => item.value);

  const scopeValues = verified
    .filter(
      (item) =>
        item.polarity === 'positive' &&
        item.owner !== 'client' &&
        isDeliverableScopeField(item.field)
    )
    .map((item) => item.value);

  const featureValues = separated.deliverablesChecklist.map((c) => c.label);

  const timelineValues = verified
    .filter((item) => item.polarity === 'positive' && isTimelineField(item.field))
    .map((item) => item.value);

  const contentValues = verified
    .filter((item) => item.polarity === 'positive' && isContentField(item))
    .map((item) => item.value);

  const dodValues = verified
    .filter(
      (item) => item.polarity === 'positive' && item.field === 'definition_of_done'
    )
    .map((item) => item.value);

  const brief: DraftBrief = {
    projectGoal: joinOrTbc(goalValues),
    deliverablesScope:
      scopeValues.length > 0
        ? joinOrTbc(scopeValues)
        : joinOrTbc(featureValues),
    confirmedFeatures: joinOrTbc(featureValues),
    timelineAndDeadline: joinOrTbc(timelineValues),
    contentAndAssets: joinOrTbc(contentValues),
    constraintsAndExclusions: joinOrTbc(separated.constraintsAndExclusions),
    clientDependencies: joinOrTbc(separated.clientDependencies),
    definitionOfDone: joinOrTbc(dodValues),
    deliverablesChecklist: separated.deliverablesChecklist,
  };

  if (manualEdits) {
    for (const field of EDITABLE_BRIEF_FIELDS) {
      const override = manualEdits[field];
      if (typeof override === 'string' && override.trim().length > 0) {
        brief[field] = override.trim();
      }
    }
  }

  return brief;
}

/**
 * Formats the current Draft Brief and Blocker Status for clipboard export
 * in either plain text or Markdown.
 */
export function formatBriefForCopy(
  state: ProjectState,
  format: 'plain' | 'markdown'
): string {
  const b = state.draftBrief;
  const unresolvedConflicts = state.conflicts.filter((c) => !c.resolved);

  const checklistLines =
    b.deliverablesChecklist.length > 0
      ? b.deliverablesChecklist.map((item) => `- [ ] ${item.label}`)
      : [`- ${TO_BE_CONFIRMED}`];

  const blockerLines =
    state.blockers.blockers.length > 0
      ? state.blockers.blockers.map((blocker) => `- ${blocker}`)
      : ['- None identified (human review still required)'];

  if (format === 'markdown') {
    const sections = [
      '# BriefReady Project Brief',
      '',
      `**Status:** ${state.blockers.statusLabel} (${state.blockers.blockerCount} blocker${state.blockers.blockerCount === 1 ? '' : 's'})`,
      '',
      '## Project Goal',
      b.projectGoal,
      '',
      '## Deliverables Scope',
      b.deliverablesScope,
      '',
      '## Confirmed Deliverables Checklist (Builder Tasks)',
      ...checklistLines,
      '',
      '## Confirmed Features',
      b.confirmedFeatures,
      '',
      '## Explicit Constraints & Exclusions',
      b.constraintsAndExclusions,
      '',
      '## Client Dependencies',
      b.clientDependencies,
      '',
      '## Timeline & Deadline',
      b.timelineAndDeadline,
      '',
      '## Content & Assets',
      b.contentAndAssets,
      '',
      '## Definition of Done',
      b.definitionOfDone,
      '',
      '## Known Blockers',
      ...blockerLines,
    ];

    if (unresolvedConflicts.length > 0) {
      sections.push(
        '',
        '## Unresolved Conflicts (Action Required)',
        ...unresolvedConflicts.map((c) => `- ${c.description}`)
      );
    }

    return sections.join('\n');
  }

  const lines = [
    'BRIEFREADY PROJECT BRIEF',
    `Status: ${state.blockers.statusLabel} (${state.blockers.blockerCount} blocker${state.blockers.blockerCount === 1 ? '' : 's'})`,
    '',
    'PROJECT GOAL:',
    b.projectGoal,
    '',
    'DELIVERABLES SCOPE:',
    b.deliverablesScope,
    '',
    'CONFIRMED DELIVERABLES CHECKLIST (BUILDER TASKS):',
    ...checklistLines,
    '',
    'CONFIRMED FEATURES:',
    b.confirmedFeatures,
    '',
    'EXPLICIT CONSTRAINTS & EXCLUSIONS:',
    b.constraintsAndExclusions,
    '',
    'CLIENT DEPENDENCIES:',
    b.clientDependencies,
    '',
    'TIMELINE & DEADLINE:',
    b.timelineAndDeadline,
    '',
    'CONTENT & ASSETS:',
    b.contentAndAssets,
    '',
    'DEFINITION OF DONE:',
    b.definitionOfDone,
    '',
    'KNOWN BLOCKERS:',
    ...blockerLines,
  ];

  if (unresolvedConflicts.length > 0) {
    lines.push(
      '',
      'UNRESOLVED CONFLICTS (ACTION REQUIRED):',
      ...unresolvedConflicts.map((c) => `- ${c.description}`)
    );
  }

  return lines.join('\n');
}

/**
 * Formats prioritized clarification questions for pasting directly into
 * a client chat message or email.
 */
export function formatQuestionsForCopy(
  questions: ClarificationQuestion[],
  tone: 'chat' | 'email'
): string {
  if (questions.length === 0) {
    return tone === 'email'
      ? [
          'Subject: Project Scope Confirmation',
          '',
          'Hi,',
          '',
          'No open clarification questions remain in the tracker, though please review the attached draft brief to confirm everything matches your expectations.',
          '',
          'Best,',
        ].join('\n')
      : 'No open clarification questions right now — please give the draft brief a quick review to confirm everything looks right.';
  }

  if (tone === 'chat') {
    const lines = [
      'Quick questions before we lock scope and start building:',
      '',
      ...questions.map(
        (q, idx) => `${idx + 1}. [${q.priority}] ${q.text}`
      ),
    ];
    return lines.join('\n');
  }

  const blockers = questions.filter((q) => q.priority === 'Blocker');
  const others = questions.filter((q) => q.priority !== 'Blocker');

  const lines = [
    'Subject: Quick Clarifications to Finalize Project Scope',
    '',
    'Hi,',
    '',
    'Thanks for sharing the project request. Before confirming deliverables and timeline, could you please clarify the items below?',
  ];

  if (blockers.length > 0) {
    lines.push('', 'Must-Confirm Before Starting (Blockers):');
    blockers.forEach((q, idx) => {
      lines.push(`${idx + 1}. ${q.text}`);
      lines.push(`   Why this matters: ${q.reason}`);
    });
  }

  if (others.length > 0) {
    lines.push('', 'Additional Details to Confirm:');
    others.forEach((q, idx) => {
      lines.push(`${blockers.length + idx + 1}. ${q.text}`);
    });
  }

  lines.push(
    '',
    'Once these are confirmed, we can lock the brief and share the build plan.',
    '',
    'Best,'
  );

  return lines.join('\n');
}

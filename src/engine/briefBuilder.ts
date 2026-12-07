import type {
  ChecklistItem,
  ClarificationQuestion,
  DraftBrief,
  EditableBriefField,
  ManualEditRecord,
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

const BRIEF_FIELD_LABELS: Record<EditableBriefField, string> = {
  projectGoal: 'Project Goal',
  deliverablesScope: 'Deliverables Scope',
  confirmedFeatures: 'Confirmed Features',
  timelineAndDeadline: 'Timeline & Deadline',
  contentAndAssets: 'Content & Assets',
  constraintsAndExclusions: 'Explicit Constraints & Exclusions',
  clientDependencies: 'Client Dependencies',
  definitionOfDone: 'Definition of Done',
};

/**
 * Only human-verified, unambiguous, source-backed items enter confirmed brief output.
 * AI candidates (`ai_candidate`), rejected items, unverified quotes, absent evidence,
 * ambiguous spans, and inline manual edits NEVER pass this guard.
 */
function isVerifiedConfirmedItem(item: RequirementItem): boolean {
  if (item.status !== 'Confirmed') return false;
  if (
    item.applicability !== 'applicable' &&
    !(item.polarity === 'negative_constraint' && item.applicability === 'excluded')
  ) {
    return false;
  }
  if (item.supersededBy) return false;
  if (item.reviewState !== 'human_verified') return false;
  if (item.hasAmbiguousEvidence) return false;
  if (
    item.evidenceStatus === 'invalid_evidence' ||
    item.evidenceStatus === 'absent_evidence' ||
    item.evidenceStatus === 'ambiguous_evidence'
  ) {
    return false;
  }
  if (item.spans.length > 0) {
    return item.spans.every((span) => span.verified);
  }
  return false;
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
          verified: item.spans.every((s) => s.verified),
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
 * Generates the verified baseline `DraftBrief` strictly from verified requirements
 * (prior to applying unverified inline manual edits).
 */
export function buildVerifiedBaseBrief(
  requirements: RequirementItem[]
): DraftBrief {
  const verified = requirements.filter(isVerifiedConfirmedItem);
  const separated = getSeparatedBriefLists(verified);

  const goalValues = verified
    .filter(
      (item) => item.field === 'project_goal' && item.polarity === 'positive'
    )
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
      (item) =>
        item.polarity === 'positive' && item.field === 'definition_of_done'
    )
    .map((item) => item.value);

  return {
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
}

/**
 * Generates an honest, structured `DraftBrief` from verified requirements.
 *
 * Guarantees:
 * - Only human-verified `Confirmed` items (`polarity: 'positive'`, `owner: 'builder'`) enter `deliverablesChecklist`.
 * - Negative constraints land strictly in `constraintsAndExclusions`.
 * - Client-owned items land strictly in `clientDependencies`.
 * - Any unresolved field literally renders `"To be confirmed"`.
 */
export function buildDraftBrief(
  requirements: RequirementItem[],
  manualEdits?: Partial<DraftBrief>
): DraftBrief {
  const brief = buildVerifiedBaseBrief(requirements);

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

function getManualEditRecordForField(
  state: ProjectState,
  field: EditableBriefField,
  verifiedBase: DraftBrief
): ManualEditRecord | undefined {
  if (state.manualEditRecords?.[field]) {
    return state.manualEditRecords[field];
  }
  const rawEdit = state.manualBriefEdits?.[field];
  if (typeof rawEdit === 'string' && rawEdit.trim().length > 0) {
    const baseVal = verifiedBase[field];
    const isWordingEdit = baseVal !== TO_BE_CONFIRMED;
    return {
      field,
      value: rawEdit.trim(),
      editKind: isWordingEdit ? 'wording_edit' : 'unverified_fact',
      baseVerifiedValue: isWordingEdit ? baseVal : undefined,
      reviewState: 'user_edited_unverified',
    };
  }
  const editReq = state.requirements.find(
    (r) =>
      r.reviewState === 'user_edited_unverified' &&
      r.field === `manual_edit_${field}`
  );
  if (editReq) {
    const baseVal = verifiedBase[field];
    const isWordingEdit = baseVal !== TO_BE_CONFIRMED;
    return {
      field,
      value: editReq.value,
      editKind: isWordingEdit ? 'wording_edit' : 'unverified_fact',
      baseVerifiedValue: isWordingEdit ? baseVal : undefined,
      reviewState: 'user_edited_unverified',
    };
  }
  return undefined;
}

function renderBriefFieldWithProvenance(
  state: ProjectState,
  field: EditableBriefField,
  verifiedBase: DraftBrief,
  format: 'plain' | 'markdown'
): string {
  const currentValue = state.draftBrief[field];
  const editRecord = getManualEditRecordForField(state, field, verifiedBase);
  if (!editRecord) {
    return currentValue;
  }

  const baselineLabel = editRecord.baseVerifiedValue ?? TO_BE_CONFIRMED;
  if (editRecord.editKind === 'wording_edit') {
    return format === 'markdown'
      ? `**[Unverified wording edit — ${editRecord.reviewState}]:** ${editRecord.value}\n\n_Verified baseline:_ ${baselineLabel}`
      : `[UNVERIFIED WORDING EDIT (${editRecord.reviewState})] ${editRecord.value}\nVerified baseline: ${baselineLabel}`;
  }

  return format === 'markdown'
    ? `**[Unverified manual edit — no client evidence (${editRecord.reviewState})]:** ${editRecord.value}\n\n_Verified baseline:_ ${baselineLabel}`
    : `[UNVERIFIED MANUAL EDIT — no client evidence (${editRecord.reviewState})] ${editRecord.value}\nVerified baseline: ${baselineLabel}`;
}

/**
 * Formats the current Draft Brief, provenance warnings for unverified manual edits,
 * and Blocker Status for clipboard export in either plain text or Markdown.
 */
export function formatBriefForCopy(
  state: ProjectState,
  format: 'plain' | 'markdown'
): string {
  const b = state.draftBrief;
  const verifiedBase = buildVerifiedBaseBrief(state.requirements);
  const unresolvedConflicts = state.conflicts.filter((c) => !c.resolved);

  const manualEditsList: ManualEditRecord[] = [];
  for (const field of EDITABLE_BRIEF_FIELDS) {
    const rec = getManualEditRecordForField(state, field, verifiedBase);
    if (rec) manualEditsList.push(rec);
  }

  const checklistLines =
    b.deliverablesChecklist.length > 0
      ? b.deliverablesChecklist.map((item) => `- [ ] ${item.label}`)
      : [`- ${TO_BE_CONFIRMED}`];

  const blockerLines =
    state.blockers.blockers.length > 0
      ? state.blockers.blockers.map((blocker) => `- ${blocker}`)
      : ['- None identified (human review still required)'];

  const renderField = (field: EditableBriefField) =>
    renderBriefFieldWithProvenance(state, field, verifiedBase, format);

  if (format === 'markdown') {
    const sections = [
      '# BriefReady Project Brief',
      '',
      `**Status:** ${state.blockers.statusLabel} (${state.blockers.blockerCount} blocker${state.blockers.blockerCount === 1 ? '' : 's'})`,
      '',
      '## Project Goal',
      renderField('projectGoal'),
      '',
      '## Deliverables Scope',
      renderField('deliverablesScope'),
      '',
      '## Confirmed Deliverables Checklist (Builder Tasks)',
      ...checklistLines,
      '',
      '## Confirmed Features',
      renderField('confirmedFeatures'),
      '',
      '## Explicit Constraints & Exclusions',
      renderField('constraintsAndExclusions'),
      '',
      '## Client Dependencies',
      renderField('clientDependencies'),
      '',
      '## Timeline & Deadline',
      renderField('timelineAndDeadline'),
      '',
      '## Content & Assets',
      renderField('contentAndAssets'),
      '',
      '## Definition of Done',
      renderField('definitionOfDone'),
      '',
      '## Known Blockers',
      ...blockerLines,
    ];

    if (manualEditsList.length > 0) {
      sections.push(
        '',
        '## Unverified Manual Edits (Not Client-Confirmed)',
        ...manualEditsList.map(
          (rec) =>
            `- **${BRIEF_FIELD_LABELS[rec.field]}** (${rec.editKind}, \`${rec.reviewState}\`): ${rec.value} — Verified baseline: ${rec.baseVerifiedValue ?? TO_BE_CONFIRMED}`
        )
      );
    }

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
    renderField('projectGoal'),
    '',
    'DELIVERABLES SCOPE:',
    renderField('deliverablesScope'),
    '',
    'CONFIRMED DELIVERABLES CHECKLIST (BUILDER TASKS):',
    ...checklistLines,
    '',
    'CONFIRMED FEATURES:',
    renderField('confirmedFeatures'),
    '',
    'EXPLICIT CONSTRAINTS & EXCLUSIONS:',
    renderField('constraintsAndExclusions'),
    '',
    'CLIENT DEPENDENCIES:',
    renderField('clientDependencies'),
    '',
    'TIMELINE & DEADLINE:',
    renderField('timelineAndDeadline'),
    '',
    'CONTENT & ASSETS:',
    renderField('contentAndAssets'),
    '',
    'DEFINITION OF DONE:',
    renderField('definitionOfDone'),
    '',
    'KNOWN BLOCKERS:',
    ...blockerLines,
  ];

  if (manualEditsList.length > 0) {
    lines.push(
      '',
      'UNVERIFIED MANUAL EDITS (NOT CLIENT-CONFIRMED):',
      ...manualEditsList.map(
        (rec) =>
          `- ${BRIEF_FIELD_LABELS[rec.field]} [${rec.editKind} | ${rec.reviewState}]: ${rec.value} (Verified baseline: ${rec.baseVerifiedValue ?? TO_BE_CONFIRMED})`
      )
    );
  }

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

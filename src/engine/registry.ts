import registryJson from './registry.json' with { type: 'json' };
import type {
  ActorType,
  CapabilityId,
  CapabilityModule,
  CapabilityRegistry,
  DecisionNode,
  OwnerRole,
  QuestionPriority,
} from '../types/brief.js';

const VALID_ACTORS = new Set<ActorType>([
  'customer',
  'staff',
  'admin',
  'client',
  'builder',
  'general',
]);
const VALID_OWNERS = new Set<OwnerRole>(['builder', 'client', 'shared']);
const VALID_PRIORITIES = new Set<QuestionPriority>([
  'Blocker',
  'Important',
  'Clarification',
]);

/** Typed reference to the curated 8-module capability and decision graph. */
export const REGISTRY: CapabilityRegistry = registryJson as CapabilityRegistry;

/** Canonical list of the exact 8 MVP capability IDs. */
export const CAPABILITY_IDS: readonly CapabilityId[] = [
  'display_catalog',
  'capture',
  'booking',
  'orders',
  'payments',
  'access',
  'admin',
  'content',
] as const;

const CAPABILITY_ID_SET = new Set<string>(CAPABILITY_IDS);
const CAPABILITY_MAP = new Map<CapabilityId, CapabilityModule>(
  REGISTRY.capabilities.map((cap) => [cap.id, cap])
);
const DECISION_MAP = new Map<string, DecisionNode>(
  REGISTRY.decisions.map((dec) => [dec.id, dec])
);

/** Type guard checking whether a runtime value is one of the 8 valid CapabilityIds. */
export function isValidCapabilityId(value: unknown): value is CapabilityId {
  return typeof value === 'string' && CAPABILITY_ID_SET.has(value);
}

/** Look up a capability module definition by ID. */
export function getCapabilityModule(id: CapabilityId): CapabilityModule | undefined {
  return CAPABILITY_MAP.get(id);
}

/** Look up a decision node definition by ID. */
export function getDecisionNode(id: string): DecisionNode | undefined {
  return DECISION_MAP.get(id);
}

/**
 * Compute transparent downstream dependency impact for a decision node.
 * Counts unique downstream decisions unlocked or suppressed by this node's options
 * or linked via `dependsOn`. Cycle-safe via visited set.
 */
export function getDecisionDependencyImpact(decisionId: string): number {
  const reverseDepends = new Map<string, string[]>();
  for (const dec of REGISTRY.decisions) {
    for (const dep of dec.dependsOn ?? []) {
      const existing = reverseDepends.get(dep.decisionId) ?? [];
      existing.push(dec.id);
      reverseDepends.set(dep.decisionId, existing);
    }
  }

  const visited = new Set<string>([decisionId]);
  const impacted = new Set<string>();
  const queue: string[] = [decisionId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const node = DECISION_MAP.get(currentId);
    if (!node) continue;

    const neighbors: string[] = [];
    for (const opt of node.options ?? []) {
      for (const act of opt.activatesDecisions ?? []) neighbors.push(act);
      for (const sup of opt.suppressesDecisions ?? []) {
        impacted.add(sup);
      }
    }
    for (const childId of reverseDepends.get(currentId) ?? []) {
      neighbors.push(childId);
    }

    for (const nextId of neighbors) {
      impacted.add(nextId);
      if (!visited.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
  }

  impacted.delete(decisionId);
  return impacted.size;
}

/**
 * Validate structural integrity and acyclicity of the capability and decision graph.
 * Useful in unit tests to guarantee no broken links or activation cycles exist.
 */
export function validateRegistryIntegrity(
  registry: CapabilityRegistry = REGISTRY
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const capIds = new Set(registry.capabilities.map((c) => c.id));
  const decMap = new Map(registry.decisions.map((d) => [d.id, d]));

  for (const requiredId of CAPABILITY_IDS) {
    if (!capIds.has(requiredId)) {
      errors.push(`Missing required capability module: ${requiredId}`);
    }
  }

  for (const cap of registry.capabilities) {
    if (!VALID_ACTORS.has(cap.defaultActor)) {
      errors.push(
        `Capability '${cap.id}' has invalid defaultActor '${String(cap.defaultActor)}'.`
      );
    }
    for (const decId of cap.entryDecisionIds) {
      if (!decMap.has(decId)) {
        errors.push(`Capability '${cap.id}' references unknown entry decision '${decId}'.`);
      }
    }
  }

  const edges = new Map<string, string[]>();
  for (const dec of registry.decisions) {
    const out: string[] = [];
    if (!VALID_ACTORS.has(dec.actor)) {
      errors.push(
        `Decision '${dec.id}' has invalid actor '${String(dec.actor)}'.`
      );
    }
    if (!VALID_OWNERS.has(dec.owner)) {
      errors.push(
        `Decision '${dec.id}' has invalid owner '${String(dec.owner)}'.`
      );
    }
    if (!VALID_PRIORITIES.has(dec.priority)) {
      errors.push(
        `Decision '${dec.id}' has invalid priority '${String(dec.priority)}'.`
      );
    }
    if (dec.capabilityId && !capIds.has(dec.capabilityId)) {
      errors.push(`Decision '${dec.id}' references unknown capability '${dec.capabilityId}'.`);
    }
    for (const dep of dec.dependsOn ?? []) {
      if (!decMap.has(dep.decisionId)) {
        errors.push(`Decision '${dec.id}' depends on unknown decision '${dep.decisionId}'.`);
      } else {
        const list = edges.get(dep.decisionId) ?? [];
        list.push(dec.id);
        edges.set(dep.decisionId, list);
      }
    }
    for (const opt of dec.options ?? []) {
      for (const target of opt.activatesDecisions ?? []) {
        if (!decMap.has(target)) {
          errors.push(
            `Option '${dec.id}.${opt.id}' activates unknown decision '${target}'.`
          );
        } else {
          out.push(target);
        }
      }
      for (const sup of opt.suppressesDecisions ?? []) {
        if (!decMap.has(sup)) {
          errors.push(
            `Option '${dec.id}.${opt.id}' suppresses unknown decision '${sup}'.`
          );
        }
      }
    }
    if (out.length > 0) {
      const existing = edges.get(dec.id) ?? [];
      edges.set(dec.id, [...existing, ...out]);
    }
  }

  // 3-color DFS cycle check on activation/dependency edges
  const color = new Map<string, 0 | 1 | 2>();
  const dfs = (nodeId: string, path: string[]): void => {
    color.set(nodeId, 1);
    for (const nextId of edges.get(nodeId) ?? []) {
      const state = color.get(nextId) ?? 0;
      if (state === 1) {
        errors.push(`Cycle detected in decision graph: ${[...path, nextId].join(' -> ')}`);
      } else if (state === 0) {
        dfs(nextId, [...path, nextId]);
      }
    }
    color.set(nodeId, 2);
  };

  for (const dec of registry.decisions) {
    if ((color.get(dec.id) ?? 0) === 0) {
      dfs(dec.id, [dec.id]);
    }
  }

  return { valid: errors.length === 0, errors };
}

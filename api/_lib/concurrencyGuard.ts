/**
 * Bounded per-instance in-flight concurrency admission guard (fail-fast, no queue).
 *
 * Limits simultaneous outbound LLM requests on a single running server instance;
 * NOT a distributed rate limiter or global provider quota guarantee.
 */

export const DEFAULT_MAX_CONCURRENT_GENERATIONS = 2;

export type ReleaseSlotFn = () => void;

export interface ConcurrencyGuard {
  readonly maxConcurrent: number;
  inFlightCount(): number;
  tryAcquire(): ReleaseSlotFn | null;
}

/**
 * Creates an in-memory per-instance admission guard allowing at most
 * `maxConcurrent` concurrent operations without queueing.
 */
export function createConcurrencyGuard(
  maxConcurrent: number = DEFAULT_MAX_CONCURRENT_GENERATIONS
): ConcurrencyGuard {
  const cap = Number.isInteger(maxConcurrent) && maxConcurrent > 0 ? maxConcurrent : 1;
  let active = 0;

  return {
    maxConcurrent: cap,
    inFlightCount(): number {
      return active;
    },
    tryAcquire(): ReleaseSlotFn | null {
      if (active >= cap) {
        return null;
      }
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active = Math.max(0, active - 1);
      };
    },
  };
}

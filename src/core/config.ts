/**
 * SprintLens rule thresholds.
 *
 * Every threshold that decides a health finding lives here, so the
 * behaviour is tunable in one place instead of being hard-coded
 * through the rule engine (Codegeist Stage One explicitly rejects
 * hard-coded demo paths). Same convention as ReleaseGate's config.
 */

export interface SprintLensConfig {
  /** Done-ratio may lag the elapsed-time ratio by this much before warning. */
  burndownLagWarning: number;
  /** Done-ratio lag beyond this is a blocker finding. */
  burndownLagBlocker: number;
  /** No completion for this many days (while the sprint is well under way) = stalled. */
  stallDays: number;
  /** Stall is only judged once at least this fraction of the sprint has elapsed. */
  stallMinElapsedRatio: number;
  /** Scope added after start, as a ratio of the original commitment: warning above this. */
  scopeCreepWarningRatio: number;
  /** Scope creep beyond this ratio is a blocker finding. */
  scopeCreepBlockerRatio: number;
  /**
   * A blocked issue that blocks at least this many other issues is a
   * bottleneck and escalates to a blocker finding.
   */
  blockedBottleneckMin: number;
  /** Open load / remaining capacity above this multiplier warns. */
  capacityWarningRatio: number;
  /** Open load / remaining capacity above this multiplier is a blocker finding. */
  capacityBlockerRatio: number;
  /** Unassigned open issues tolerated before warning. */
  maxUnassignedOpenIssues: number;
  /** Share of sprint issues without story-point estimates: warning above this. */
  unestimatedWarningRatio: number;
  /** The sprint's final N days are the "crunch window". */
  crunchWindowDays: number;
  /** Open-work ratio still above this inside the crunch window warns. */
  crunchOpenWarningRatio: number;
  /** Open-work ratio still above this inside the crunch window is a blocker finding. */
  crunchOpenBlockerRatio: number;
  /** An open issue not updated within this many days (active sprint) is stale. */
  staleDays: number;
}

export const DEFAULT_CONFIG: SprintLensConfig = {
  burndownLagWarning: 0.15,
  burndownLagBlocker: 0.35,
  stallDays: 2,
  stallMinElapsedRatio: 0.4,
  scopeCreepWarningRatio: 0.1,
  scopeCreepBlockerRatio: 0.25,
  blockedBottleneckMin: 2,
  capacityWarningRatio: 1,
  capacityBlockerRatio: 1.25,
  maxUnassignedOpenIssues: 0,
  unestimatedWarningRatio: 0.2,
  crunchWindowDays: 2,
  crunchOpenWarningRatio: 0.3,
  crunchOpenBlockerRatio: 0.5,
  staleDays: 3,
};

function assertRatio(name: string, value: number): void {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0 || value > 1) {
    throw new Error(`SprintLens config: ${name} must be a ratio between 0 and 1, got ${value}`);
  }
}

function assertMultiplier(name: string, value: number): void {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new Error(`SprintLens config: ${name} must be a non-negative number, got ${value}`);
  }
}

function assertCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`SprintLens config: ${name} must be a non-negative integer, got ${value}`);
  }
}

function assertDays(name: string, value: number): void {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new Error(`SprintLens config: ${name} must be a non-negative number of days, got ${value}`);
  }
}

function assertOrdered(nameA: string, a: number, nameB: string, b: number): void {
  if (a > b) {
    throw new Error(`SprintLens config: ${nameA} must be <= ${nameB} (got ${nameA}=${a}, ${nameB}=${b})`);
  }
}

/**
 * Merge a partial config over the defaults and validate the result.
 * Throws on invalid values so a bad config fails loudly instead of
 * silently changing health semantics.
 */
export function resolveConfig(partial?: Partial<SprintLensConfig>): SprintLensConfig {
  const cfg: SprintLensConfig = { ...DEFAULT_CONFIG, ...(partial ?? {}) };

  assertRatio('burndownLagWarning', cfg.burndownLagWarning);
  assertRatio('burndownLagBlocker', cfg.burndownLagBlocker);
  assertOrdered('burndownLagWarning', cfg.burndownLagWarning, 'burndownLagBlocker', cfg.burndownLagBlocker);
  assertDays('stallDays', cfg.stallDays);
  assertRatio('stallMinElapsedRatio', cfg.stallMinElapsedRatio);
  assertRatio('scopeCreepWarningRatio', cfg.scopeCreepWarningRatio);
  assertRatio('scopeCreepBlockerRatio', cfg.scopeCreepBlockerRatio);
  assertOrdered(
    'scopeCreepWarningRatio',
    cfg.scopeCreepWarningRatio,
    'scopeCreepBlockerRatio',
    cfg.scopeCreepBlockerRatio,
  );
  assertCount('blockedBottleneckMin', cfg.blockedBottleneckMin);
  assertMultiplier('capacityWarningRatio', cfg.capacityWarningRatio);
  assertMultiplier('capacityBlockerRatio', cfg.capacityBlockerRatio);
  assertOrdered('capacityWarningRatio', cfg.capacityWarningRatio, 'capacityBlockerRatio', cfg.capacityBlockerRatio);
  assertCount('maxUnassignedOpenIssues', cfg.maxUnassignedOpenIssues);
  assertRatio('unestimatedWarningRatio', cfg.unestimatedWarningRatio);
  assertDays('crunchWindowDays', cfg.crunchWindowDays);
  assertRatio('crunchOpenWarningRatio', cfg.crunchOpenWarningRatio);
  assertRatio('crunchOpenBlockerRatio', cfg.crunchOpenBlockerRatio);
  assertOrdered(
    'crunchOpenWarningRatio',
    cfg.crunchOpenWarningRatio,
    'crunchOpenBlockerRatio',
    cfg.crunchOpenBlockerRatio,
  );
  assertDays('staleDays', cfg.staleDays);
  return cfg;
}

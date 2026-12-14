/**
 * SprintLens core types.
 *
 * This layer is deliberately platform-agnostic: it knows nothing about
 * Jira REST payloads, Forge, or MCP wire format. The data layer
 * (src/data, src/forge) maps Jira data into these shapes, and
 * everything here is a pure function of its inputs so the health rules
 * can be unit-tested offline — the same layering as ReleaseGate.
 */

export type StatusCategory = 'done' | 'in-progress' | 'to-do';

export interface IssueRef {
  key: string;
  summary: string;
  /** Canonical browse URL, used as the citation link in findings. */
  url: string;
}

export interface SprintIssue extends IssueRef {
  statusCategory: StatusCategory;
  /** Story points; null means the issue carries no estimate. */
  storyPoints: number | null;
  /** Assignee display name; null means unassigned. */
  assignee: string | null;
  /** Issue carries a blocker-level priority (e.g. Jira priority "Blocker"). */
  isBlockerPriority: boolean;
  /**
   * The issue is impeded: flagged in Jira, or it has an unresolved
   * "is blocked by" link. Mapped by the data layer.
   */
  isBlocked: boolean;
  /** Keys of other issues (in this sprint) that this issue blocks. */
  blocksKeys: string[];
  /** True when the issue entered the sprint after the sprint started. */
  addedAfterStart: boolean;
  /**
   * ISO timestamp the issue reached a done status. Optional: the data
   * layer falls back to updatedAt when no transition history is read.
   */
  completedAt?: string;
  /** ISO timestamp of the last update. */
  updatedAt: string;
}

export interface MemberCapacity {
  /** Assignee display name, matching SprintIssue.assignee. */
  member: string;
  /** Story points this member can still deliver in the sprint. */
  capacityPoints: number;
}

export type SprintState = 'active' | 'future' | 'closed';

export interface SprintInfo {
  id: number;
  name: string;
  state: SprintState;
  goal?: string;
  /** ISO timestamp the sprint started (or is planned to start). */
  startDate: string;
  /** ISO timestamp the sprint ends (or is planned to end). */
  endDate: string;
  boardId?: number;
  projectKey?: string;
}

export interface SprintInput {
  sprint: SprintInfo;
  issues: SprintIssue[];
  /**
   * Remaining capacity per team member. Empty means "unknown" — Jira
   * has no native per-member sprint capacity, so the Forge data layer
   * passes [] and the engine reports capacity as unverified (an info
   * finding) instead of silently treating it as fine.
   */
  capacities: MemberCapacity[];
  /** False when sprint-membership history was unavailable: scope-creep
   *  is then reported unverified instead of as a definite ratio. */
  scopeHistoryKnown?: boolean;
  /** False when done issues lack status-transition timestamps. */
  completionHistoryKnown?: boolean;
  /** Human-readable data gaps (unresolved fields etc.), surfaced as
   *  info findings rather than silently treated as fine. */
  dataGaps?: string[];
  /** ISO timestamp the evaluation is performed "as of" (injected for determinism). */
  evaluatedAt: string;
}

export type HealthLevel = 'healthy' | 'at-risk' | 'critical';

export type Severity = 'blocker' | 'warning' | 'info';

export interface Finding {
  /** Stable rule identifier, e.g. "burndown-behind". */
  ruleId: string;
  severity: Severity;
  message: string;
  /** Citations backing this finding; rendered as links in reports. */
  refs: IssueRef[];
}

export interface SprintStats {
  totalIssues: number;
  doneIssues: number;
  openIssues: number;
  totalPoints: number;
  donePoints: number;
  openPoints: number;
  /**
   * Completion ratio in [0,1]. Measured in story points when the
   * sprint carries estimates, otherwise in issue counts.
   */
  doneRatio: number;
  /** Fraction of the sprint's calendar time elapsed at evaluatedAt, in [0,1]. */
  elapsedRatio: number;
  addedIssues: number;
  addedPoints: number;
  /** Points added after start, as a ratio of the original commitment. */
  scopeCreepRatio: number;
  blockedIssues: number;
  unestimatedIssues: number;
  unassignedOpenIssues: number;
}

export interface SprintHealthResult {
  level: HealthLevel;
  /** 0-100 health score. Informational; the level is severity-driven. */
  score: number;
  headline: string;
  stats: SprintStats;
  findings: Finding[];
}

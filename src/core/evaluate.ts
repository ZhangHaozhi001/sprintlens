/**
 * SprintLens sprint-health engine.
 *
 * Pure and deterministic: same input + same config => same result.
 * The health level is severity-driven:
 *   - any blocker-severity finding  => "critical"
 *   - else any warning finding      => "at-risk"
 *   - else                          => "healthy"
 * The 0-100 score is informational only (blocker -35, warning -10;
 * info findings never deduct) — the same convention as ReleaseGate.
 *
 * Every finding carries citations (issue refs) so an AI assistant
 * quoting SprintLens can always point at the work behind a claim.
 */

import { resolveConfig, type SprintLensConfig } from './config.ts';
import type {
  Finding,
  IssueRef,
  Severity,
  SprintHealthResult,
  SprintInput,
  SprintIssue,
  SprintStats,
} from './types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function isDone(issue: SprintIssue): boolean {
  return issue.statusCategory === 'done';
}

function refOf(issue: SprintIssue): IssueRef {
  return { key: issue.key, summary: issue.summary, url: issue.url };
}

function pct(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function ageInDays(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / DAY_MS;
}

function elapsedRatioOf(input: SprintInput): number {
  const start = Date.parse(input.sprint.startDate);
  const end = Date.parse(input.sprint.endDate);
  const now = Date.parse(input.evaluatedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(now)) return 0;
  if (end <= start) return now >= end ? 1 : 0;
  const ratio = (now - start) / (end - start);
  return Math.min(1, Math.max(0, ratio));
}

export function evaluateSprintHealth(
  input: SprintInput,
  partialConfig?: Partial<SprintLensConfig>,
): SprintHealthResult {
  const cfg = resolveConfig(partialConfig);
  const findings: Finding[] = [];
  const sprintRef: IssueRef = {
    key: input.sprint.name,
    summary: input.sprint.goal ?? input.sprint.name,
    url: '',
  };

  const issues = input.issues;
  const doneIssues = issues.filter(isDone);
  const openIssues = issues.filter((i) => !isDone(i));

  const totalPoints = issues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  const donePoints = doneIssues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  const openPoints = totalPoints - donePoints;
  // Completion is measured in points when the sprint is estimated at
  // all; a sprint with zero estimates is measured in issue counts so
  // the burndown rules still say something honest.
  const doneRatio =
    totalPoints > 0
      ? donePoints / totalPoints
      : issues.length === 0
        ? 0
        : doneIssues.length / issues.length;
  const openRatio = 1 - doneRatio;
  const elapsedRatio = elapsedRatioOf(input);

  const addedIssues = issues.filter((i) => i.addedAfterStart);
  const addedPoints = addedIssues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  const originalPoints = totalPoints - addedPoints;
  const scopeCreepRatio =
    totalPoints > 0
      ? originalPoints > 0
        ? addedPoints / originalPoints
        : addedPoints > 0
          ? 1
          : 0
      : issues.length - addedIssues.length > 0
        ? addedIssues.length / (issues.length - addedIssues.length)
        : addedIssues.length > 0
          ? 1
          : 0;

  const blockedOpen = openIssues.filter((i) => i.isBlocked);
  const unestimatedIssues = issues.filter((i) => i.storyPoints === null);
  const unassignedOpen = openIssues.filter((i) => i.assignee === null);

  const stats: SprintStats = {
    totalIssues: issues.length,
    doneIssues: doneIssues.length,
    openIssues: openIssues.length,
    totalPoints,
    donePoints,
    openPoints,
    doneRatio,
    elapsedRatio,
    addedIssues: addedIssues.length,
    addedPoints,
    scopeCreepRatio,
    blockedIssues: blockedOpen.length,
    unestimatedIssues: unestimatedIssues.length,
    unassignedOpenIssues: unassignedOpen.length,
  };

  if (issues.length === 0) {
    findings.push({
      ruleId: 'no-issues',
      severity: 'info',
      message: `Sprint "${input.sprint.name}" contains no issues, so there is nothing to assess.`,
      refs: [sprintRef],
    });
    return buildResult(input, stats, findings);
  }

  // --- Rule: burndown behind the calendar ----------------------------------
  const lag = elapsedRatio - doneRatio;
  if (lag > cfg.burndownLagWarning) {
    findings.push({
      ruleId: 'burndown-behind',
      severity: lag > cfg.burndownLagBlocker ? 'blocker' : 'warning',
      message:
        `Burndown is behind the calendar: ${pct(elapsedRatio)} of the sprint's time has elapsed ` +
        `but only ${pct(doneRatio)} of the work is done (lag ${pct(lag)}).`,
      refs: [sprintRef],
    });
  }

  // --- Rule: burndown stalled (active sprints only) --------------------------
  if (input.sprint.state === 'active' && elapsedRatio >= cfg.stallMinElapsedRatio) {
    // Only true status-transition times count; `updated` also moves
    // on non-completion edits and must not erase a stall (Codex P2).
    const completionTimes = doneIssues
      .map((i) => Date.parse(i.completedAt ?? ''))
      .filter((t) => !Number.isNaN(t));
    if (
      doneIssues.length > 0 &&
      (completionTimes.length < doneIssues.length || input.completionHistoryKnown === false)
    ) {
      findings.push({
        ruleId: 'burndown-stalled-unverified',
        severity: 'info',
        message:
          'Done issues carry no status-transition timestamps, so stall time cannot be verified ' +
          'from last-update times.',
        refs: [sprintRef],
      });
    } else {
    const daysSinceCompletion =
      completionTimes.length === 0
        ? ageInDays(input.sprint.startDate, input.evaluatedAt)
        : (Date.parse(input.evaluatedAt) - Math.max(...completionTimes)) / DAY_MS;
    if (daysSinceCompletion > cfg.stallDays) {
      findings.push({
        ruleId: 'burndown-stalled',
        severity: 'warning',
        message:
          completionTimes.length === 0
            ? `Nothing has been completed yet, ${Math.floor(daysSinceCompletion)} days into the sprint ` +
              `(stall threshold: ${cfg.stallDays} days without a completion).`
            : `No issue has been completed for ${Math.floor(daysSinceCompletion)} days ` +
              `(stall threshold: ${cfg.stallDays} days) while ${pct(elapsedRatio)} of the sprint has elapsed.`,
        refs: [sprintRef],
      });
    }
    }
  }

  // --- Rule: scope creep ------------------------------------------------------
  if (input.scopeHistoryKnown === false) {
    findings.push({
      ruleId: 'scope-creep-unverified',
      severity: 'info',
      message:
        'Sprint-membership change history was unavailable, so scope added after the start ' +
        'cannot be verified from issue creation times.',
      refs: [sprintRef],
    });
  } else if (scopeCreepRatio > cfg.scopeCreepWarningRatio) {
    findings.push({
      ruleId: 'scope-creep',
      severity: scopeCreepRatio > cfg.scopeCreepBlockerRatio ? 'blocker' : 'warning',
      message:
        `${addedIssues.length} issue(s) / ${addedPoints} points were added after the sprint started — ` +
        `${pct(scopeCreepRatio)} on top of the original commitment.`,
      refs: addedIssues.slice(0, 10).map(refOf),
    });
  }

  // --- Rule: blocked items ------------------------------------------------------
  for (const issue of blockedOpen) {
    const bottleneck = issue.blocksKeys.length >= cfg.blockedBottleneckMin;
    findings.push({
      ruleId: 'blocked-item',
      severity: issue.isBlockerPriority || bottleneck ? 'blocker' : 'warning',
      message:
        `${issue.key} is blocked and still open` +
        (bottleneck ? `; it also blocks ${issue.blocksKeys.length} other issue(s): ${issue.blocksKeys.join(', ')}` : '') +
        (issue.isBlockerPriority ? '; it carries blocker priority' : '') +
        '.',
      refs: [refOf(issue)],
    });
  }

  // --- Rule: capacity risk --------------------------------------------------------
  if (input.capacities.length === 0) {
    findings.push({
      ruleId: 'capacity-unverified',
      severity: 'info',
      message:
        'No per-member capacity data was supplied, so capacity risk cannot be assessed. ' +
        'Jira does not track remaining sprint capacity natively; SprintLens reports this gap instead of assuming the load is fine.',
      refs: [sprintRef],
    });
  } else {
    for (const cap of input.capacities) {
      const mine = openIssues.filter((i) => i.assignee === cap.member);
      const load = mine.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
      const ratio = cap.capacityPoints > 0 ? load / cap.capacityPoints : load > 0 ? Infinity : 0;
      if (ratio > cfg.capacityWarningRatio) {
        findings.push({
          ruleId: 'capacity-overload',
          severity: ratio > cfg.capacityBlockerRatio ? 'blocker' : 'warning',
          message:
            cap.capacityPoints > 0
              ? `${cap.member} has ${load} open points against a remaining capacity of ${cap.capacityPoints} ` +
                `(${pct(ratio)} loaded) with ${pct(elapsedRatio)} of the sprint elapsed.`
              : `${cap.member} has ${load} open points but no remaining capacity recorded for this sprint.`,
          refs: mine.slice(0, 10).map(refOf),
        });
      }
    }
  }

  // --- Rule: unassigned open work ---------------------------------------------------
  if (unassignedOpen.length > cfg.maxUnassignedOpenIssues) {
    findings.push({
      ruleId: 'unassigned-work',
      severity: 'warning',
      message:
        `${unassignedOpen.length} open issue(s) have no assignee` +
        ` (${unassignedOpen.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0)} points).`,
      refs: unassignedOpen.slice(0, 10).map(refOf),
    });
  }

  // --- Rule: unestimated work ----------------------------------------------------------
  if (unestimatedIssues.length / issues.length > cfg.unestimatedWarningRatio) {
    findings.push({
      ruleId: 'unestimated-work',
      severity: 'warning',
      message:
        `${unestimatedIssues.length}/${issues.length} issues (${pct(unestimatedIssues.length / issues.length)}) ` +
        'have no story-point estimate, so progress can only be measured in issue counts.',
      refs: unestimatedIssues.slice(0, 10).map(refOf),
    });
  }

  // --- Rule: endgame crunch ---------------------------------------------------------------
  const daysRemaining = ageInDays(input.evaluatedAt, input.sprint.endDate);
  if (
    input.sprint.state === 'active' &&
    daysRemaining <= cfg.crunchWindowDays &&
    openRatio > cfg.crunchOpenWarningRatio
  ) {
    findings.push({
      ruleId: 'endgame-crunch',
      severity: openRatio > cfg.crunchOpenBlockerRatio ? 'blocker' : 'warning',
      message:
        daysRemaining >= 0
          ? `Only ${Math.max(0, Math.floor(daysRemaining))} day(s) remain in the sprint and ${pct(openRatio)} of the work is still open.`
          : `The sprint ended ${Math.floor(-daysRemaining)} day(s) ago but is still active, with ${pct(openRatio)} of the work still open.`,
      refs: [sprintRef],
    });
  }

  // --- Rule: stale in-sprint work (active sprints only) ---------------------------------------
  if (input.sprint.state === 'active') {
    for (const issue of openIssues) {
      const idle = ageInDays(issue.updatedAt, input.evaluatedAt);
      if (idle > cfg.staleDays) {
        findings.push({
          ruleId: 'stale-in-sprint',
          severity: 'warning',
          message: `${issue.key} has not been updated for ${Math.floor(idle)} days during an active sprint (stale threshold: ${cfg.staleDays}).`,
          refs: [refOf(issue)],
        });
      }
    }
  }

  for (const gap of input.dataGaps ?? []) {
    findings.push({ ruleId: 'data-gap', severity: 'info', message: gap, refs: [sprintRef] });
  }

  return buildResult(input, stats, findings);
}

function buildResult(input: SprintInput, stats: SprintStats, findings: Finding[]): SprintHealthResult {
  const blockers = findings.filter((f) => f.severity === 'blocker');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const level = blockers.length > 0 ? 'critical' : warnings.length > 0 ? 'at-risk' : 'healthy';
  const score = Math.max(0, 100 - 35 * blockers.length - 10 * warnings.length);
  const headline =
    level === 'healthy'
      ? `HEALTHY — "${input.sprint.name}" is on track (score ${score}/100).`
      : level === 'at-risk'
        ? `AT RISK — "${input.sprint.name}" has ${warnings.length} warning(s) to watch (score ${score}/100).`
        : `CRITICAL — "${input.sprint.name}" has ${blockers.length} blocker finding(s) (score ${score}/100).`;
  return { level, score, headline, stats, findings };
}

const SEVERITY_RANK: Record<Severity, number> = { info: 1, warning: 2, blocker: 3 };

export interface RiskFilter {
  /** Minimum severity to include; defaults to "warning" (info findings are not risks). */
  minSeverity?: Severity;
  /** Restrict to a single rule id, e.g. "blocked-item". */
  ruleId?: string;
}

/** The risk view over a health result: findings at or above a severity, optionally per rule. */
export function extractRisks(result: SprintHealthResult, filter: RiskFilter = {}): Finding[] {
  const min = SEVERITY_RANK[filter.minSeverity ?? 'warning'];
  return result.findings.filter(
    (f) => SEVERITY_RANK[f.severity] >= min && (filter.ruleId === undefined || f.ruleId === filter.ruleId),
  );
}

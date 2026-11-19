/**
 * Rendering of SprintLens results into the plain-text form that MCP
 * tool responses carry alongside the structured payload (agent
 * replies, CLI demo, logs). Mirrors ReleaseGate's report module.
 */

import type { Finding, SprintHealthResult, SprintInput } from './types.ts';

const LEVEL_LABEL: Record<SprintHealthResult['level'], string> = {
  healthy: 'HEALTHY',
  'at-risk': 'AT RISK',
  critical: 'CRITICAL',
};

function statsLine(result: SprintHealthResult): string {
  const s = result.stats;
  return (
    `Progress: ${s.donePoints}/${s.totalPoints} points done (${s.doneIssues}/${s.totalIssues} issues)` +
    ` | elapsed: ${Math.round(s.elapsedRatio * 100)}%` +
    ` | open: ${s.openPoints} points` +
    ` | added after start: ${s.addedIssues} issue(s) / ${s.addedPoints} points` +
    ` | blocked: ${s.blockedIssues}` +
    ` | unestimated: ${s.unestimatedIssues}` +
    ` | unassigned open: ${s.unassignedOpenIssues}`
  );
}

function findingLine(item: Finding): string {
  const refs = item.refs
    .filter((r) => r.key)
    .map((r) => (r.url ? `${r.key} (${r.url})` : r.key))
    .join(', ');
  return `- [${item.severity.toUpperCase()}] (${item.ruleId}) ${item.message}${refs ? ` — refs: ${refs}` : ''}`;
}

export function renderHealthText(input: SprintInput, result: SprintHealthResult): string {
  const lines: string[] = [];
  lines.push(`SprintLens health for "${input.sprint.name}" (${input.sprint.state})`);
  lines.push(`Level: ${LEVEL_LABEL[result.level]} — score ${result.score}/100`);
  lines.push(statsLine(result));
  lines.push('');
  if (result.findings.length === 0) {
    lines.push('Findings: none. All sprint health checks passed.');
  } else {
    lines.push('Findings:');
    for (const item of result.findings) {
      lines.push(findingLine(item));
    }
  }
  return lines.join('\n');
}

export function renderRisksText(input: SprintInput, risks: Finding[]): string {
  const lines: string[] = [];
  lines.push(`SprintLens risks for "${input.sprint.name}": ${risks.length} risk(s)`);
  for (const item of risks) {
    lines.push(findingLine(item));
  }
  if (risks.length === 0) {
    lines.push('No risks at or above the requested severity.');
  }
  return lines.join('\n');
}

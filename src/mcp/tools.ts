/**
 * SprintLens MCP tool layer.
 *
 * The two tools SprintLens exposes through the Forge `rovo:mcp`
 * module (manifest.yml) to Rovo Studio agents and — once an admin
 * enables external exposure per installation — to third-party MCP
 * clients at https://mcp.atlassian.com/forge/<appId>:
 *
 *   get_sprint_health  full health snapshot: level, score, stats and
 *                      every finding with citations.
 *   list_risks         just the risk findings, filterable by minimum
 *                      severity and by rule.
 *
 * This module owns the tool contract: names, descriptions and JSON
 * Schemas (TOOL_DEFINITIONS), plus the handlers. Handlers depend only
 * on the SprintSource interface, so the identical code path serves
 * the demo/tests (MockSprintSource) and production (JiraSprintSource
 * via the Forge action handlers in src/forge/handlers.ts). Both tools
 * are read-only.
 */

import { resolveConfig, type SprintLensConfig } from '../core/config.ts';
import { evaluateSprintHealth, extractRisks } from '../core/evaluate.ts';
import { renderHealthText, renderRisksText } from '../core/report.ts';
import type { Finding, Severity, SprintHealthResult, SprintInfo, SprintStats } from '../core/types.ts';
import type { SprintQuery, SprintSource } from '../data/sprintSource.ts';

// ---------------------------------------------------------------------------
// Tool contract (what an MCP client sees)
// ---------------------------------------------------------------------------

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const SELECTOR_PROPERTIES: Record<string, unknown> = {
  boardId: {
    type: 'integer',
    minimum: 1,
    description: 'Jira Software board id. Selects the board\'s currently active sprint.',
  },
  sprintId: {
    type: 'integer',
    minimum: 1,
    description: 'Jira sprint id. Selects that exact sprint (active, future or closed).',
  },
  projectKey: {
    type: 'string',
    description: 'Jira project key, e.g. "PAY". Selects the active sprint on the project\'s first board.',
  },
};

const SELECTOR_REQUIRED: Record<string, unknown> = {
  anyOf: [{ required: ['sprintId'] }, { required: ['boardId'] }, { required: ['projectKey'] }],
};

export const GET_SPRINT_HEALTH_TOOL: ToolDefinition = {
  name: 'get_sprint_health',
  description:
    'Assess the health of a Jira sprint and return a structured snapshot: an overall level ' +
    '(healthy / at-risk / critical), a 0-100 score, progress and scope statistics, and every ' +
    'finding from the SprintLens rule engine (burndown vs calendar, stalled completions, scope ' +
    'creep, blocked items, capacity overload, unassigned and unestimated work, endgame crunch, ' +
    'stale work), each citing the issues behind it. Read-only. Identify the sprint by sprintId, ' +
    'or by boardId / projectKey for the board\'s active sprint.',
  inputSchema: {
    type: 'object',
    properties: { ...SELECTOR_PROPERTIES },
    ...SELECTOR_REQUIRED,
    additionalProperties: false,
  },
};

export const LIST_RISKS_TOOL: ToolDefinition = {
  name: 'list_risks',
  description:
    'List only the risk findings for a Jira sprint (the same rule engine as get_sprint_health, ' +
    'without the full snapshot). Filter by minSeverity ("blocker", "warning" or "info"; default ' +
    '"warning", so informational notes are excluded) and optionally by a single ruleId such as ' +
    '"blocked-item" or "scope-creep". Read-only. Identify the sprint by sprintId, or by boardId ' +
    '/ projectKey for the board\'s active sprint.',
  inputSchema: {
    type: 'object',
    properties: {
      ...SELECTOR_PROPERTIES,
      minSeverity: {
        type: 'string',
        enum: ['blocker', 'warning', 'info'],
        description: 'Minimum severity to include. Defaults to "warning".',
      },
      ruleId: {
        type: 'string',
        description: 'Optional: only return findings from this rule, e.g. "capacity-overload".',
      },
    },
    ...SELECTOR_REQUIRED,
    additionalProperties: false,
  },
};

export const TOOL_DEFINITIONS: ToolDefinition[] = [GET_SPRINT_HEALTH_TOOL, LIST_RISKS_TOOL];

// ---------------------------------------------------------------------------
// Arguments (shared by the MCP transport and the Forge action payloads,
// where ids may arrive as strings — normalisation happens here, once)
// ---------------------------------------------------------------------------

export interface GetSprintHealthArgs {
  boardId?: number | string;
  sprintId?: number | string;
  projectKey?: string;
}

export interface ListRisksArgs extends GetSprintHealthArgs {
  minSeverity?: Severity;
  ruleId?: string;
}

function coerceId(name: string, value: number | string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`SprintLens: "${name}" must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return n;
}

export function normalizeQuery(args: GetSprintHealthArgs): SprintQuery {
  const query: SprintQuery = {
    boardId: coerceId('boardId', args?.boardId),
    sprintId: coerceId('sprintId', args?.sprintId),
    projectKey: args?.projectKey?.trim() ? args.projectKey.trim() : undefined,
  };
  if (query.boardId === undefined && query.sprintId === undefined && query.projectKey === undefined) {
    throw new Error('SprintLens: provide one of "boardId", "sprintId" or "projectKey" to select a sprint.');
  }
  return query;
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export interface GetSprintHealthResult {
  sprint: SprintInfo;
  level: SprintHealthResult['level'];
  score: number;
  headline: string;
  stats: SprintStats;
  findings: Finding[];
  /** Plain-text rendering of the same snapshot, for agent replies and logs. */
  report: string;
}

export async function getSprintHealth(
  args: GetSprintHealthArgs,
  source: SprintSource,
  partialConfig?: Partial<SprintLensConfig>,
): Promise<GetSprintHealthResult> {
  const input = await source.fetchSprint(normalizeQuery(args));
  const result = evaluateSprintHealth(input, resolveConfig(partialConfig));
  return {
    sprint: input.sprint,
    level: result.level,
    score: result.score,
    headline: result.headline,
    stats: result.stats,
    findings: result.findings,
    report: renderHealthText(input, result),
  };
}

export interface ListRisksResult {
  sprint: SprintInfo;
  level: SprintHealthResult['level'];
  score: number;
  /** Findings across all severities, before filtering. */
  totalFindings: number;
  risks: Finding[];
  report: string;
}

export async function listRisks(
  args: ListRisksArgs,
  source: SprintSource,
  partialConfig?: Partial<SprintLensConfig>,
): Promise<ListRisksResult> {
  const input = await source.fetchSprint(normalizeQuery(args));
  const result = evaluateSprintHealth(input, resolveConfig(partialConfig));
  const risks = extractRisks(result, {
    minSeverity: args?.minSeverity ?? 'warning',
    ruleId: args?.ruleId,
  });
  return {
    sprint: input.sprint,
    level: result.level,
    score: result.score,
    totalFindings: result.findings.length,
    risks,
    report: renderRisksText(input, risks),
  };
}

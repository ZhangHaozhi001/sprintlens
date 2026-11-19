/**
 * Forge action handlers for SprintLens.
 *
 * The manifest's `rovo:mcp` module exposes these two actions as MCP
 * tools; the `action` entries point at the functions declared here:
 *   action `get-sprint-health` -> fn-get-sprint-health -> getSprintHealth
 *   action `list-risks`        -> fn-list-risks        -> listRisks
 *
 * Handlers are thin adapters: they take the action payload (declared
 * inputs at the top level; ids may arrive as strings) and delegate to
 * the transport-agnostic tool layer in src/mcp/tools.ts with the real
 * Jira-backed SprintSource.
 */

import { getSprintHealth as runGetSprintHealth, listRisks as runListRisks } from '../mcp/tools.ts';
import type { Severity } from '../core/types.ts';
import { JiraSprintSource } from './jiraSprintClient.ts';

interface ToolPayload {
  boardId?: number | string;
  sprintId?: number | string;
  projectKey?: string;
  minSeverity?: Severity;
  ruleId?: string;
  [key: string]: unknown;
}

const source = new JiraSprintSource();

export async function getSprintHealth(payload: ToolPayload) {
  return runGetSprintHealth(payload ?? {}, source);
}

export async function listRisks(payload: ToolPayload) {
  return runListRisks(payload ?? {}, source);
}

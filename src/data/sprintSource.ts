/**
 * Sprint data access — the seam between SprintLens and Jira.
 *
 * The core engine never fetches anything. Tool handlers depend only
 * on this interface; implementations:
 *  - MockSprintSource (src/data/mockSource.ts) — constructed data for
 *    the CLI demo and unit tests.
 *  - JiraSprintSource (src/forge/jiraSprintClient.ts) — the real
 *    implementation over the Jira Agile REST API via Forge.
 */

import type { SprintInput } from '../core/types.ts';

/**
 * How a caller selects the sprint to assess. At least one field is
 * required; sprintId wins over boardId, boardId over projectKey.
 * boardId / projectKey select the board's currently active sprint.
 */
export interface SprintQuery {
  boardId?: number;
  sprintId?: number;
  projectKey?: string;
}

export interface SprintSource {
  fetchSprint(query: SprintQuery): Promise<SprintInput>;
}

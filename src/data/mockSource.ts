/**
 * SprintSource over constructed data. Used by the CLI demo and the
 * unit tests so the whole tool layer can be exercised offline,
 * before any Atlassian site exists.
 */

import type { SprintInput } from '../core/types.ts';
import { healthySprint, troubledSprint } from '../demo/fixtures.ts';
import type { SprintQuery, SprintSource } from './sprintSource.ts';

export class MockSprintSource implements SprintSource {
  private readonly sprints: SprintInput[];

  constructor(sprints: SprintInput[]) {
    this.sprints = sprints;
  }

  async fetchSprint(query: SprintQuery): Promise<SprintInput> {
    const match =
      (query.sprintId !== undefined && this.sprints.find((s) => s.sprint.id === query.sprintId)) ||
      (query.boardId !== undefined &&
        this.sprints.find((s) => s.sprint.boardId === query.boardId && s.sprint.state === 'active')) ||
      (query.projectKey !== undefined &&
        this.sprints.find((s) => s.sprint.projectKey === query.projectKey && s.sprint.state === 'active')) ||
      undefined;
    if (!match) {
      throw new Error(`SprintLens mock source: no sprint matches query ${JSON.stringify(query)}`);
    }
    return match;
  }
}

/** The two constructed scenarios, ready to serve. */
export const mockSource = new MockSprintSource([healthySprint, troubledSprint]);

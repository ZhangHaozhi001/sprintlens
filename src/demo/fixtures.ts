/**
 * Constructed demo data (NOT real Jira data).
 *
 * Two scenarios used by the CLI demo, the mock data source and the
 * unit tests:
 *  - Sprint 24 "Payments platform": a healthy sprint, ~64% elapsed
 *    with ~71% of points done, no scope change, nobody overloaded —
 *    must come out HEALTHY with zero findings.
 *  - Sprint 25 "Checkout revamp": a sprint in trouble — burndown far
 *    behind the calendar, stalled completions, heavy scope creep, a
 *    blocked bottleneck, an overloaded developer, unassigned and
 *    unestimated work, one day left with most work open — must come
 *    out CRITICAL and exercise every rule in the engine.
 */

import type { SprintInput, SprintIssue } from '../core/types.ts';

const BASE = 'https://example.atlassian.net/browse/';
export const EVALUATED_AT = '2026-11-19T09:00:00.000Z';

function issue(partial: Partial<SprintIssue> & { key: string }): SprintIssue {
  return {
    summary: `Summary of ${partial.key}`,
    url: `${BASE}${partial.key}`,
    statusCategory: 'to-do',
    storyPoints: 3,
    assignee: 'Alice',
    isBlockerPriority: false,
    isBlocked: false,
    blocksKeys: [],
    addedAfterStart: false,
    updatedAt: '2026-11-18T09:00:00.000Z',
    ...partial,
  };
}

export const healthySprint: SprintInput = {
  sprint: {
    id: 101,
    name: 'Payments Sprint 24',
    state: 'active',
    goal: 'Ship tokenised checkout behind a flag',
    startDate: '2026-11-10T09:00:00.000Z',
    endDate: '2026-11-24T09:00:00.000Z',
    boardId: 7,
    projectKey: 'PAY',
  },
  evaluatedAt: EVALUATED_AT,
  capacities: [
    { member: 'Alice', capacityPoints: 8 },
    { member: 'Bob', capacityPoints: 6 },
    { member: 'Carol', capacityPoints: 5 },
  ],
  issues: [
    issue({ key: 'PAY-31', statusCategory: 'done', storyPoints: 5, assignee: 'Alice', completedAt: '2026-11-18T10:00:00.000Z', updatedAt: '2026-11-18T10:00:00.000Z' }),
    issue({ key: 'PAY-32', statusCategory: 'done', storyPoints: 3, assignee: 'Bob', completedAt: '2026-11-17T11:00:00.000Z', updatedAt: '2026-11-17T11:00:00.000Z' }),
    issue({ key: 'PAY-33', statusCategory: 'done', storyPoints: 8, assignee: 'Alice', completedAt: '2026-11-16T15:00:00.000Z', updatedAt: '2026-11-16T15:00:00.000Z' }),
    issue({ key: 'PAY-34', statusCategory: 'done', storyPoints: 5, assignee: 'Carol', completedAt: '2026-11-19T08:00:00.000Z', updatedAt: '2026-11-19T08:00:00.000Z' }),
    issue({ key: 'PAY-35', statusCategory: 'done', storyPoints: 3, assignee: 'Bob', completedAt: '2026-11-15T09:00:00.000Z', updatedAt: '2026-11-15T09:00:00.000Z' }),
    issue({ key: 'PAY-36', statusCategory: 'in-progress', storyPoints: 5, assignee: 'Alice', updatedAt: '2026-11-19T07:00:00.000Z' }),
    issue({ key: 'PAY-37', statusCategory: 'in-progress', storyPoints: 3, assignee: 'Bob', updatedAt: '2026-11-18T15:00:00.000Z' }),
    issue({ key: 'PAY-38', statusCategory: 'to-do', storyPoints: 2, assignee: 'Carol', updatedAt: '2026-11-18T10:00:00.000Z' }),
  ],
};

export const troubledSprint: SprintInput = {
  sprint: {
    id: 102,
    name: 'Checkout Sprint 25',
    state: 'active',
    goal: 'Revamp checkout end to end',
    startDate: '2026-11-05T09:00:00.000Z',
    endDate: '2026-11-20T09:00:00.000Z',
    boardId: 7,
    projectKey: 'PAY',
  },
  evaluatedAt: EVALUATED_AT,
  capacities: [
    { member: 'Alice', capacityPoints: 10 },
    { member: 'Bob', capacityPoints: 10 },
    { member: 'Carol', capacityPoints: 8 },
  ],
  issues: [
    // Done — but nothing has completed since 2026-11-14 (stall).
    issue({ key: 'PAY-41', statusCategory: 'done', storyPoints: 5, assignee: 'Alice', completedAt: '2026-11-08T10:00:00.000Z', updatedAt: '2026-11-08T10:00:00.000Z' }),
    issue({ key: 'PAY-42', statusCategory: 'done', storyPoints: 3, assignee: 'Bob', completedAt: '2026-11-09T10:00:00.000Z', updatedAt: '2026-11-09T10:00:00.000Z' }),
    issue({ key: 'PAY-43', statusCategory: 'done', storyPoints: 5, assignee: 'Carol', completedAt: '2026-11-14T10:00:00.000Z', updatedAt: '2026-11-14T10:00:00.000Z' }),
    // Blocked bottleneck with blocker priority, holding up three others.
    issue({ key: 'PAY-44', statusCategory: 'in-progress', storyPoints: 8, assignee: 'Alice', isBlocked: true, isBlockerPriority: true, blocksKeys: ['PAY-45', 'PAY-47', 'PAY-49'], updatedAt: '2026-11-18T09:00:00.000Z' }),
    // Blocked, ordinary priority.
    issue({ key: 'PAY-45', statusCategory: 'in-progress', storyPoints: 5, assignee: 'Bob', isBlocked: true, updatedAt: '2026-11-18T12:00:00.000Z' }),
    // Creep + stale.
    issue({ key: 'PAY-46', statusCategory: 'to-do', storyPoints: 5, assignee: 'Bob', addedAfterStart: true, updatedAt: '2026-11-12T09:00:00.000Z' }),
    // Creep.
    issue({ key: 'PAY-47', statusCategory: 'to-do', storyPoints: 3, assignee: 'Alice', addedAfterStart: true, updatedAt: '2026-11-18T09:00:00.000Z' }),
    // Unestimated.
    issue({ key: 'PAY-48', statusCategory: 'in-progress', storyPoints: null, assignee: 'Carol', updatedAt: '2026-11-18T09:00:00.000Z' }),
    // Unassigned.
    issue({ key: 'PAY-49', statusCategory: 'to-do', storyPoints: 5, assignee: null, updatedAt: '2026-11-17T09:00:00.000Z' }),
    // Unassigned + unestimated.
    issue({ key: 'PAY-50', statusCategory: 'to-do', storyPoints: null, assignee: null, updatedAt: '2026-11-18T09:00:00.000Z' }),
    // Creep; pushes Bob to 18 open points against a capacity of 10.
    issue({ key: 'PAY-51', statusCategory: 'in-progress', storyPoints: 8, assignee: 'Bob', addedAfterStart: true, updatedAt: '2026-11-19T06:00:00.000Z' }),
    // Unestimated + stale.
    issue({ key: 'PAY-52', statusCategory: 'to-do', storyPoints: null, assignee: 'Carol', updatedAt: '2026-11-15T09:00:00.000Z' }),
  ],
};

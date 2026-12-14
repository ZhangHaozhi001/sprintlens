import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { historyFacts } from '../src/forge/jiraSprintClient.ts';

const sprint = { id: 12, name: 'Sprint 12', state: 'active', startDate: '2026-12-01T00:00:00Z', endDate: '2026-12-14T00:00:00Z' } as never;
const done = (created: string) => ({ created, items: [{ field: 'status', toString: 'Done' }] });

describe('historyFacts completedAt', () => {
  it('keeps latest completion when reopened and re-completed, any order', () => {
    for (const histories of [
      [done('2026-12-13T08:00:00Z'), done('2026-12-01T08:00:00Z')],
      [done('2026-12-01T08:00:00Z'), done('2026-12-13T08:00:00Z')],
    ]) {
      const r = historyFacts(
        { fields: { status: { name: 'Done' } }, changelog: { total: histories.length, histories } },
        sprint,
        'done',
      );
      assert.equal(r.completedAt, '2026-12-13T08:00:00Z');
      assert.equal(r.completionKnown, true);
    }
  });
});

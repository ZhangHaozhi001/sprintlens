/**
 * Unit tests for the SprintLens health engine (pure core layer).
 * Run: npm test   (node --test, no third-party test framework)
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_CONFIG, resolveConfig } from '../src/core/config.ts';
import { evaluateSprintHealth, extractRisks } from '../src/core/evaluate.ts';
import { renderHealthText, renderRisksText } from '../src/core/report.ts';
import type { SprintInput, SprintIssue } from '../src/core/types.ts';
import { healthySprint, troubledSprint } from '../src/demo/fixtures.ts';

const NOW = '2026-11-15T09:00:00.000Z';
const BASE = 'https://example.atlassian.net/browse/';

function issue(partial: Partial<SprintIssue> & { key: string }): SprintIssue {
  return {
    summary: `Summary of ${partial.key}`,
    url: `${BASE}${partial.key}`,
    statusCategory: 'done',
    storyPoints: 5,
    assignee: 'Alice',
    isBlockerPriority: false,
    isBlocked: false,
    blocksKeys: [],
    addedAfterStart: false,
    completedAt: '2026-11-14T09:00:00.000Z',
    updatedAt: '2026-11-14T09:00:00.000Z',
    ...partial,
  };
}

/** Default stage: 10-day sprint, exactly half elapsed, 5 days left. */
function input(partial: Partial<SprintInput>): SprintInput {
  return {
    sprint: {
      id: 1,
      name: 'Test Sprint',
      state: 'active',
      startDate: '2026-11-10T09:00:00.000Z',
      endDate: '2026-11-20T09:00:00.000Z',
      boardId: 7,
      projectKey: 'PAY',
    },
    issues: [issue({ key: 'A-1' })],
    capacities: [{ member: 'Alice', capacityPoints: 10 }],
    evaluatedAt: NOW,
    ...partial,
  };
}

function openIssue(partial: Partial<SprintIssue> & { key: string }): SprintIssue {
  return issue({ statusCategory: 'in-progress', completedAt: undefined, updatedAt: '2026-11-15T08:00:00.000Z', ...partial });
}

describe('fixtures', () => {
  it('healthy fixture sprint is HEALTHY with score 100 and zero findings', () => {
    const r = evaluateSprintHealth(healthySprint);
    assert.equal(r.level, 'healthy');
    assert.equal(r.score, 100);
    assert.equal(r.findings.length, 0);
    assert.equal(r.stats.totalPoints, 34);
    assert.equal(r.stats.donePoints, 24);
  });

  it('troubled fixture sprint is CRITICAL and exercises every rule', () => {
    const r = evaluateSprintHealth(troubledSprint);
    assert.equal(r.level, 'critical');
    assert.equal(r.score, 0);
    const ruleIds = new Set(r.findings.map((f) => f.ruleId));
    for (const id of [
      'burndown-behind',
      'burndown-stalled',
      'scope-creep',
      'blocked-item',
      'capacity-overload',
      'unassigned-work',
      'unestimated-work',
      'endgame-crunch',
      'stale-in-sprint',
    ]) {
      assert.ok(ruleIds.has(id), `expected finding for rule ${id}`);
    }
    assert.equal(r.stats.addedPoints, 16);
    assert.ok(Math.abs(r.stats.scopeCreepRatio - 16 / 31) < 1e-9);
    assert.equal(r.stats.blockedIssues, 2);
    assert.equal(r.stats.unestimatedIssues, 3);
    assert.equal(r.stats.unassignedOpenIssues, 2);
  });

  it('troubled fixture: blocked bottleneck is a blocker, plain blocked is a warning', () => {
    const r = evaluateSprintHealth(troubledSprint);
    const blocked = r.findings.filter((f) => f.ruleId === 'blocked-item');
    assert.equal(blocked.length, 2);
    assert.equal(blocked.find((f) => f.refs[0]?.key === 'PAY-44')?.severity, 'blocker');
    assert.equal(blocked.find((f) => f.refs[0]?.key === 'PAY-45')?.severity, 'warning');
  });

  it('troubled fixture: Bob is blocker-overloaded, Alice only warned', () => {
    const r = evaluateSprintHealth(troubledSprint);
    const cap = r.findings.filter((f) => f.ruleId === 'capacity-overload');
    assert.equal(cap.length, 2);
    assert.ok(cap.some((f) => f.severity === 'blocker' && /Bob/.test(f.message)));
    assert.ok(cap.some((f) => f.severity === 'warning' && /Alice/.test(f.message)));
  });
});

describe('burndown rules', () => {
  it('lag in the warning band => at-risk', () => {
    const r = evaluateSprintHealth(
      input({
        issues: [issue({ key: 'A-1', storyPoints: 6 }), openIssue({ key: 'A-2', storyPoints: 14 })],
        capacities: [],
      }),
    );
    // elapsed 50%, done 6/20 = 30% => lag 20% (warning band 15-35%)
    const f = r.findings.find((x) => x.ruleId === 'burndown-behind');
    assert.equal(f?.severity, 'warning');
    assert.equal(r.level, 'at-risk');
  });

  it('lag beyond the blocker band => critical', () => {
    const r = evaluateSprintHealth(
      input({
        issues: [issue({ key: 'A-1', storyPoints: 2 }), openIssue({ key: 'A-2', storyPoints: 18 })],
        capacities: [],
      }),
    );
    assert.equal(r.findings.find((x) => x.ruleId === 'burndown-behind')?.severity, 'blocker');
    assert.equal(r.level, 'critical');
  });

  it('no completion for days while the sprint is well under way => stalled warning', () => {
    const r = evaluateSprintHealth(
      input({
        issues: [
          issue({ key: 'A-1', storyPoints: 10, completedAt: '2026-11-11T09:00:00.000Z' }),
          openIssue({ key: 'A-2', storyPoints: 10 }),
        ],
      }),
    );
    // done ratio 50% = elapsed 50% (no lag), but last completion was 4 days ago
    assert.ok(!r.findings.some((x) => x.ruleId === 'burndown-behind'));
    assert.equal(r.findings.find((x) => x.ruleId === 'burndown-stalled')?.severity, 'warning');
  });

  it('nothing completed at all => stalled message says so', () => {
    const r = evaluateSprintHealth(input({ issues: [openIssue({ key: 'A-1' }), openIssue({ key: 'A-2' })] }));
    const f = r.findings.find((x) => x.ruleId === 'burndown-stalled');
    assert.ok(f);
    assert.match(f.message, /Nothing has been completed yet/);
  });

  it('zero-estimate sprint falls back to issue counts for the burndown', () => {
    const r = evaluateSprintHealth(
      input({
        issues: [
          issue({ key: 'A-1', storyPoints: null }),
          issue({ key: 'A-2', storyPoints: null }),
          openIssue({ key: 'A-3', storyPoints: null }),
          openIssue({ key: 'A-4', storyPoints: null }),
        ],
      }),
    );
    assert.equal(r.stats.totalPoints, 0);
    assert.equal(r.stats.doneRatio, 0.5);
    assert.ok(!r.findings.some((x) => x.ruleId === 'burndown-behind'));
    assert.ok(r.findings.some((x) => x.ruleId === 'unestimated-work'));
  });
});

describe('scope, blockers, capacity', () => {
  it('scope creep: warning band and blocker band', () => {
    const warn = evaluateSprintHealth(
      input({
        issues: [issue({ key: 'A-1', storyPoints: 20 }), openIssue({ key: 'A-2', storyPoints: 3, addedAfterStart: true })],
      }),
    );
    assert.equal(warn.findings.find((x) => x.ruleId === 'scope-creep')?.severity, 'warning'); // 3/20 = 15%
    const block = evaluateSprintHealth(
      input({
        issues: [issue({ key: 'A-1', storyPoints: 20 }), openIssue({ key: 'A-2', storyPoints: 8, addedAfterStart: true })],
      }),
    );
    assert.equal(block.findings.find((x) => x.ruleId === 'scope-creep')?.severity, 'blocker'); // 8/20 = 40%
  });

  it('blocked issue blocking enough others escalates via blockedBottleneckMin', () => {
    const mk = () =>
      input({
        issues: [
          issue({ key: 'A-1', storyPoints: 10 }),
          openIssue({ key: 'A-2', storyPoints: 5, isBlocked: true, blocksKeys: ['A-3'] }),
          openIssue({ key: 'A-3', storyPoints: 5 }),
        ],
      });
    assert.equal(
      evaluateSprintHealth(mk()).findings.find((x) => x.ruleId === 'blocked-item')?.severity,
      'warning',
    );
    assert.equal(
      evaluateSprintHealth(mk(), { blockedBottleneckMin: 1 }).findings.find((x) => x.ruleId === 'blocked-item')
        ?.severity,
      'blocker',
    );
  });

  it('capacity: warning band, blocker band, and zero-capacity member', () => {
    const mk = (points: number, capacity: number) =>
      input({
        issues: [issue({ key: 'A-1', storyPoints: 20 }), openIssue({ key: 'A-2', storyPoints: points })],
        capacities: [{ member: 'Alice', capacityPoints: capacity }],
      });
    assert.equal(evaluateSprintHealth(mk(11, 10)).findings.find((x) => x.ruleId === 'capacity-overload')?.severity, 'warning');
    assert.equal(evaluateSprintHealth(mk(13, 10)).findings.find((x) => x.ruleId === 'capacity-overload')?.severity, 'blocker');
    const zero = evaluateSprintHealth(mk(5, 0));
    assert.equal(zero.findings.find((x) => x.ruleId === 'capacity-overload')?.severity, 'blocker');
    assert.match(zero.findings.find((x) => x.ruleId === 'capacity-overload')!.message, /no remaining capacity/);
  });

  it('no capacity data => info finding only, level unaffected', () => {
    const r = evaluateSprintHealth(
      input({ issues: [issue({ key: 'A-1', storyPoints: 10 })], capacities: [] }),
    );
    assert.equal(r.level, 'healthy');
    assert.equal(r.score, 100);
    assert.deepEqual(r.findings.map((f) => f.ruleId), ['capacity-unverified']);
    assert.equal(r.findings[0]?.severity, 'info');
  });

  it('unassigned open work warns; tolerance is configurable', () => {
    const mk = () =>
      input({
        issues: [issue({ key: 'A-1', storyPoints: 10 }), openIssue({ key: 'A-2', storyPoints: 5, assignee: null })],
      });
    assert.ok(evaluateSprintHealth(mk()).findings.some((x) => x.ruleId === 'unassigned-work'));
    assert.ok(!evaluateSprintHealth(mk(), { maxUnassignedOpenIssues: 1 }).findings.some((x) => x.ruleId === 'unassigned-work'));
  });
});

describe('endgame and staleness', () => {
  it('crunch window: open ratio in the warning band warns, beyond it blocks', () => {
    const stage = (done: number, open: number) =>
      input({
        sprint: {
          id: 2,
          name: 'Crunch Sprint',
          state: 'active',
          startDate: '2026-11-06T09:00:00.000Z',
          endDate: '2026-11-16T09:00:00.000Z', // 1 day left at NOW
          boardId: 7,
          projectKey: 'PAY',
        },
        issues: [issue({ key: 'A-1', storyPoints: done }), openIssue({ key: 'A-2', storyPoints: open })],
      });
    assert.equal(evaluateSprintHealth(stage(12, 8)).findings.find((x) => x.ruleId === 'endgame-crunch')?.severity, 'warning');
    assert.equal(evaluateSprintHealth(stage(8, 12)).findings.find((x) => x.ruleId === 'endgame-crunch')?.severity, 'blocker');
  });

  it('sprint past its end date but still active => crunch finding notes the overrun', () => {
    const r = evaluateSprintHealth(
      input({
        sprint: {
          id: 3,
          name: 'Overrun Sprint',
          state: 'active',
          startDate: '2026-11-04T09:00:00.000Z',
          endDate: '2026-11-14T09:00:00.000Z',
          boardId: 7,
          projectKey: 'PAY',
        },
        issues: [issue({ key: 'A-1', storyPoints: 10 }), openIssue({ key: 'A-2', storyPoints: 10 })],
      }),
    );
    const f = r.findings.find((x) => x.ruleId === 'endgame-crunch');
    assert.ok(f);
    assert.match(f.message, /still active/);
  });

  it('stale open issue warns in an active sprint but is not judged after close', () => {
    const stage = (state: 'active' | 'closed') =>
      input({
        sprint: {
          id: 4,
          name: 'Stale Sprint',
          state,
          startDate: '2026-11-01T09:00:00.000Z',
          endDate: '2026-11-11T09:00:00.000Z',
          boardId: 7,
          projectKey: 'PAY',
        },
        issues: [
          issue({ key: 'A-1', storyPoints: 17, completedAt: '2026-11-14T09:00:00.000Z', updatedAt: '2026-11-14T09:00:00.000Z' }),
          openIssue({ key: 'A-2', storyPoints: 3, updatedAt: '2026-11-10T09:00:00.000Z' }),
        ],
      });
    assert.ok(evaluateSprintHealth(stage('active')).findings.some((x) => x.ruleId === 'stale-in-sprint'));
    assert.ok(!evaluateSprintHealth(stage('closed')).findings.some((x) => x.ruleId === 'stale-in-sprint'));
  });

  it('empty sprint => single info finding, healthy', () => {
    const r = evaluateSprintHealth(input({ issues: [] }));
    assert.equal(r.level, 'healthy');
    assert.deepEqual(r.findings.map((f) => f.ruleId), ['no-issues']);
  });
});

describe('risks extraction', () => {
  it('default filter drops info findings; minSeverity and ruleId narrow further', () => {
    const r = evaluateSprintHealth(troubledSprint);
    const all = extractRisks(r, { minSeverity: 'info' });
    const warningsUp = extractRisks(r);
    const blockers = extractRisks(r, { minSeverity: 'blocker' });
    assert.ok(all.length >= warningsUp.length);
    assert.ok(warningsUp.length > blockers.length);
    assert.ok(blockers.every((f) => f.severity === 'blocker'));
    assert.equal(blockers.length, 5);
    const blockedOnly = extractRisks(r, { ruleId: 'blocked-item' });
    assert.equal(blockedOnly.length, 2);
    assert.ok(blockedOnly.every((f) => f.ruleId === 'blocked-item'));
  });
});

describe('config', () => {
  it('defaults match DEFAULT_CONFIG and partial overrides merge', () => {
    assert.deepEqual(resolveConfig(), DEFAULT_CONFIG);
    assert.equal(resolveConfig({ staleDays: 5 }).staleDays, 5);
    assert.equal(resolveConfig({ staleDays: 5 }).burndownLagWarning, DEFAULT_CONFIG.burndownLagWarning);
  });

  it('invalid configs throw', () => {
    assert.throws(() => resolveConfig({ burndownLagWarning: 1.5 }));
    assert.throws(() => resolveConfig({ burndownLagWarning: 0.4, burndownLagBlocker: 0.3 }));
    assert.throws(() => resolveConfig({ scopeCreepBlockerRatio: -0.1 }));
    assert.throws(() => resolveConfig({ maxUnassignedOpenIssues: -1 }));
    assert.throws(() => resolveConfig({ capacityWarningRatio: 1.5, capacityBlockerRatio: 1.2 }));
    assert.throws(() => evaluateSprintHealth(input({}), { crunchWindowDays: -1 }));
  });
});

describe('rendering', () => {
  it('health text contains level, sprint name and citations', () => {
    const text = renderHealthText(troubledSprint, evaluateSprintHealth(troubledSprint));
    assert.match(text, /CRITICAL/);
    assert.match(text, /Checkout Sprint 25/);
    assert.match(text, /PAY-44/);
    assert.match(text, /Findings:/);
  });

  it('risks text reports zero risks plainly', () => {
    const text = renderRisksText(healthySprint, []);
    assert.match(text, /0 risk\(s\)/);
    assert.match(text, /No risks at or above the requested severity\./);
  });
});

describe('Codex 2026-12-13 regressions', () => {
  it('closed sprint is not judged for endgame crunch', () => {
    const r = evaluateSprintHealth(
      input({
        sprint: {
          id: 9, name: 'Closed Sprint', state: 'closed',
          startDate: '2026-11-01T09:00:00.000Z', endDate: '2026-11-11T09:00:00.000Z',
          boardId: 7, projectKey: 'PAY',
        },
        issues: [issue({ key: 'A-1', storyPoints: 5 }), openIssue({ key: 'A-2', storyPoints: 15 })],
      }),
    );
    assert.ok(!r.findings.some((f) => f.ruleId === 'endgame-crunch'));
  });
  it('unknown scope history reports unverified instead of a definite ratio', () => {
    const r = evaluateSprintHealth(
      input({
        scopeHistoryKnown: false,
        issues: [issue({ key: 'A-1', storyPoints: 20 }), openIssue({ key: 'A-2', storyPoints: 8, addedAfterStart: true })],
      }),
    );
    assert.ok(r.findings.some((f) => f.ruleId === 'scope-creep-unverified'));
    assert.ok(!r.findings.some((f) => f.ruleId === 'scope-creep'));
  });
  it('done issue without transition time does not stall on updated time', () => {
    const r = evaluateSprintHealth(
      input({
        issues: [
          issue({ key: 'A-1', storyPoints: 10, completedAt: undefined, updatedAt: '2026-11-15T08:00:00.000Z' }),
          openIssue({ key: 'A-2', storyPoints: 10 }),
        ],
      }),
    );
    assert.ok(r.findings.some((f) => f.ruleId === 'burndown-stalled-unverified'));
    assert.ok(!r.findings.some((f) => f.ruleId === 'burndown-stalled'));
  });
});

describe('Codex round-2 regressions', () => {
  it('partial completion history also reports stall unverified', () => {
    const r = evaluateSprintHealth(
      input({
        completionHistoryKnown: false,
        issues: [
          issue({ key: 'A-1', storyPoints: 5, completedAt: '2026-11-02T09:00:00.000Z' }),
          issue({ key: 'A-2', storyPoints: 5, completedAt: undefined }),
          openIssue({ key: 'A-3', storyPoints: 10 }),
        ],
      }),
    );
    assert.ok(r.findings.some((f) => f.ruleId === 'burndown-stalled-unverified'));
    assert.ok(!r.findings.some((f) => f.ruleId === 'burndown-stalled'));
  });
});

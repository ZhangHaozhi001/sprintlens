/**
 * Unit tests for the SprintLens MCP tool layer: tool definitions,
 * argument normalisation, and handlers over the mock SprintSource.
 * Run: npm test   (node --test, no third-party test framework)
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MockSprintSource } from '../src/data/mockSource.ts';
import type { SprintInput } from '../src/core/types.ts';
import {
  GET_SPRINT_HEALTH_TOOL,
  LIST_RISKS_TOOL,
  TOOL_DEFINITIONS,
  getSprintHealth,
  listRisks,
  normalizeQuery,
} from '../src/mcp/tools.ts';
import { mockSource } from '../src/data/mockSource.ts';

describe('tool definitions', () => {
  it('exposes exactly the two SprintLens tools with object schemas', () => {
    assert.deepEqual(
      TOOL_DEFINITIONS.map((t) => t.name),
      ['get_sprint_health', 'list_risks'],
    );
    for (const tool of TOOL_DEFINITIONS) {
      assert.equal(tool.inputSchema.type, 'object');
      const props = tool.inputSchema.properties as Record<string, unknown>;
      assert.ok('sprintId' in props && 'boardId' in props && 'projectKey' in props);
      assert.ok(tool.description.length > 50);
    }
    assert.equal(GET_SPRINT_HEALTH_TOOL.name, 'get_sprint_health');
    assert.equal(LIST_RISKS_TOOL.name, 'list_risks');
    const riskProps = LIST_RISKS_TOOL.inputSchema.properties as Record<string, unknown>;
    assert.ok('minSeverity' in riskProps && 'ruleId' in riskProps);
  });
});

describe('argument normalisation', () => {
  it('requires at least one selector', () => {
    assert.throws(() => normalizeQuery({}), /provide one of/);
    assert.throws(() => normalizeQuery({ projectKey: '   ' }), /provide one of/);
  });

  it('coerces string ids and trims project keys', () => {
    assert.deepEqual(normalizeQuery({ sprintId: '102' }), {
      boardId: undefined,
      sprintId: 102,
      projectKey: undefined,
    });
    assert.equal(normalizeQuery({ projectKey: ' PAY ' }).projectKey, 'PAY');
  });

  it('rejects non-positive or non-integer ids', () => {
    assert.throws(() => normalizeQuery({ boardId: 0 }));
    assert.throws(() => normalizeQuery({ sprintId: 'abc' }));
    assert.throws(() => normalizeQuery({ sprintId: 1.5 }));
  });
});

describe('get_sprint_health handler (mock source)', () => {
  it('healthy sprint by id => healthy, no findings, text report included', async () => {
    const r = await getSprintHealth({ sprintId: 101 }, mockSource);
    assert.equal(r.level, 'healthy');
    assert.equal(r.score, 100);
    assert.equal(r.findings.length, 0);
    assert.match(r.report, /HEALTHY/);
  });

  it('troubled sprint by string id => critical with full stats', async () => {
    const r = await getSprintHealth({ sprintId: '102' }, mockSource);
    assert.equal(r.level, 'critical');
    assert.equal(r.sprint.name, 'Checkout Sprint 25');
    assert.equal(r.stats.addedPoints, 16);
    assert.equal(r.stats.blockedIssues, 2);
    assert.ok(r.findings.some((f) => f.ruleId === 'scope-creep' && f.severity === 'blocker'));
  });

  it('boardId selects the board\'s active sprint', async () => {
    const r = await getSprintHealth({ boardId: 7 }, mockSource);
    assert.equal(r.sprint.state, 'active');
    assert.equal(r.sprint.id, 101); // first active sprint on board 7 in the mock set
  });

  it('unknown sprint id rejects with the source error', async () => {
    await assert.rejects(() => getSprintHealth({ sprintId: 999 }, mockSource), /no sprint matches/);
  });
});

describe('list_risks handler (mock source)', () => {
  it('troubled sprint: 5 blocker risks at minSeverity=blocker', async () => {
    const r = await listRisks({ sprintId: 102, minSeverity: 'blocker' }, mockSource);
    assert.equal(r.risks.length, 5);
    assert.ok(r.risks.every((f) => f.severity === 'blocker'));
    assert.ok(r.totalFindings > r.risks.length);
  });

  it('ruleId filter narrows to one rule', async () => {
    const r = await listRisks({ sprintId: 102, ruleId: 'blocked-item' }, mockSource);
    assert.equal(r.risks.length, 2);
    assert.ok(r.risks.every((f) => f.ruleId === 'blocked-item'));
  });

  it('info findings are excluded by default and included on request', async () => {
    const noCapacity: SprintInput = {
      sprint: {
        id: 55,
        name: 'No Capacity Sprint',
        state: 'active',
        startDate: '2026-11-10T09:00:00.000Z',
        endDate: '2026-11-24T09:00:00.000Z',
        boardId: 9,
        projectKey: 'PAY',
      },
      evaluatedAt: '2026-11-19T09:00:00.000Z',
      capacities: [],
      issues: [
        {
          key: 'PAY-60',
          summary: 'Done work',
          url: 'https://example.atlassian.net/browse/PAY-60',
          statusCategory: 'done',
          storyPoints: 5,
          assignee: 'Alice',
          isBlockerPriority: false,
          isBlocked: false,
          blocksKeys: [],
          addedAfterStart: false,
          completedAt: '2026-11-18T09:00:00.000Z',
          updatedAt: '2026-11-18T09:00:00.000Z',
        },
      ],
    };
    const src = new MockSprintSource([noCapacity]);
    const def = await listRisks({ sprintId: 55 }, src);
    assert.equal(def.risks.length, 0);
    assert.equal(def.totalFindings, 1);
    const withInfo = await listRisks({ sprintId: 55, minSeverity: 'info' }, src);
    assert.equal(withInfo.risks.length, 1);
    assert.equal(withInfo.risks[0]?.ruleId, 'capacity-unverified');
  });
});

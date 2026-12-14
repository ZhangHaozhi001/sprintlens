import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveFields } from '../src/forge/jiraSprintClient.ts';

const site = (sp: string, fl: string) => async () => ({
  ok: true,
  json: async () => [
    { id: sp, name: 'Story Points' },
    { id: fl, name: 'Flagged' },
  ],
});

describe('resolveFields tenant isolation (Codex P2 2026-12-14)', () => {
  it('two sites with different field ids do not share a cache', async () => {
    const a = await resolveFields(site('customfield_10001', 'customfield_10002'));
    const b = await resolveFields(site('customfield_20001', 'customfield_20002'));
    assert.equal(a.storyPoints, 'customfield_10001');
    assert.equal(b.storyPoints, 'customfield_20001');
    assert.equal(b.flagged, 'customfield_20002');
    assert.deepEqual(b.gaps, []);
  });
  it('failed discovery is not cached; next call re-discovers', async () => {
    const fail = await resolveFields(async () => ({ ok: false, json: async () => [] }));
    assert.equal(fail.storyPoints, undefined);
    assert.equal(fail.gaps.length, 1);
    const ok = await resolveFields(site('customfield_30001', 'customfield_30002'));
    assert.equal(ok.storyPoints, 'customfield_30001');
  });
  it('missing fields report gaps, never guessed ids', async () => {
    const r = await resolveFields(async () => ({ ok: true, json: async () => [] }));
    assert.equal(r.storyPoints, undefined);
    assert.equal(r.gaps.length, 2);
  });
});

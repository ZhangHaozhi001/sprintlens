/**
 * SprintLens CLI demo — runs the MCP tool handlers over constructed
 * data through the mock SprintSource.
 *
 *   node src/demo/run-demo.ts            (Node >= 22.6 type stripping)
 *   npm run demo
 *
 * Proves the whole loop (tool args -> source -> rule engine ->
 * structured result + text report) without any Atlassian account.
 */

import { mockSource } from '../data/mockSource.ts';
import { getSprintHealth, listRisks } from '../mcp/tools.ts';

for (const sprintId of [101, 102]) {
  const health = await getSprintHealth({ sprintId }, mockSource);
  console.log('='.repeat(78));
  console.log(health.report);
  console.log('');
}

const risks = await listRisks({ sprintId: 102 }, mockSource);
console.log('='.repeat(78));
console.log(risks.report);
console.log('');
const blockersOnly = await listRisks({ sprintId: 102, minSeverity: 'blocker' }, mockSource);
console.log(`Blocker-severity risks in Sprint 25: ${blockersOnly.risks.length}`);
for (const risk of blockersOnly.risks) {
  console.log(`- (${risk.ruleId}) ${risk.message}`);
}

# SprintLens — agent skill guide

How an AI assistant should use the SprintLens MCP tools (`get_sprint_health`, `list_risks`) to answer questions about a Jira sprint. SprintLens is read-only: it never changes Jira data.

## When to use which tool

- **"How is the sprint going?" / "Give me a sprint health check"** → call `get_sprint_health` once and summarise its `headline`, `level`, `score` and `stats`, then walk the `findings` in severity order.
- **"What are the risks?" / "What's blocked?" / "Who is overloaded?"** → call `list_risks`. Narrow it when the user asks about one concern:
  - blocked work → `ruleId: "blocked-item"`
  - scope growth → `ruleId: "scope-creep"`
  - workload → `ruleId: "capacity-overload"`
  - only the worst problems → `minSeverity: "blocker"`

## Selecting the sprint

Provide exactly one selector (precedence: `sprintId` > `boardId` > `projectKey`):

- `sprintId` — a specific sprint (active, future or closed).
- `boardId` — the board's **currently active** sprint.
- `projectKey` — the active sprint on the project's first board.

If the user names a sprint by title and you don't know its id, ask for the board or project instead of guessing an id.

## Reading the result

- `level`: `healthy` (on track), `at-risk` (warnings to watch), `critical` (blocker findings — the sprint goal is in danger).
- `score`: 0–100, informational. Never present the score without the level and the findings behind it.
- `findings[]`: each has a `ruleId`, a `severity` (`blocker` / `warning` / `info`), a human-readable `message`, and `refs` — the issues behind the finding. **Cite the refs** (issue keys, with URLs when present) whenever you repeat a finding to the user; SprintLens findings are only trustworthy with their receipts.
- `info` findings are gaps in the data, not risks — e.g. `capacity-unverified` means Jira supplied no per-member capacity, so capacity risk is *unknown*, not zero. Say that plainly if the user asks about workload and the only capacity finding is the info one.

## Answer style

1. Lead with the headline: level + the single most severe finding.
2. Then the numbers: done vs elapsed percentages, points open, scope added after start.
3. Then risks in severity order, each with its issue citations.
4. Do not invent causes. If a finding says an issue is blocked, report that it is blocked and what it blocks — SprintLens does not know *why* it is blocked.
5. If both tools would help, call `get_sprint_health` first; `list_risks` with a filter is a follow-up, not a substitute for the snapshot.

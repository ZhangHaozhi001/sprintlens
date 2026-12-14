/**
 * Jira data access for SprintLens: implements SprintSource over the
 * Jira Software (Agile) REST API via Forge. This is the ONLY file
 * that knows Jira REST payload shapes; the tool layer and the core
 * engine work on the platform-agnostic types.
 *
 * All calls use asUser(): caller permissions govern reads, the app
 * identity must not widen access (Codex P1, 2026-12-13).
 *  - Sprint issues use GET /rest/software/1.0/sprint/{id}/issue with
 *    nextPageToken pagination; the legacy agile sprint-issue endpoint
 *    stops working 2027-01-30, inside the judging window (Codex P1).
 *    Board/sprint reads still use agile 1.0 { values: [...] } lists.
 *    TODO(verify-at-deploy): confirm software endpoint envelope on
 *    the developer site.
 *  - Story-points / Flagged field ids are resolved per site via
 *    GET /rest/api/3/field by name and cached; unresolved fields are
 *    reported as data gaps, never guessed (Codex P1). Blocked
 *    detection also uses unresolved "is blocked by" links.
 *  - addedAfterStart comes from Sprint-field changelog history;
 *    completedAt from status-transition history. When changelog is
 *    absent the input flags history as unknown and the engine reports
 *    the metric unverified instead of deriving it from created/updated
 *    (Codex P1/P2).
 *  - Capacities: Jira has no native per-member remaining capacity, so
 *    this source returns [] and the engine emits its honest
 *    "capacity-unverified" info finding. A config page for team
 *    capacities is the planned M2 addition.
 */

import api, { route } from '@forge/api';

import type { SprintInfo, SprintInput, SprintIssue, StatusCategory } from '../core/types.ts';
import type { SprintQuery, SprintSource } from '../data/sprintSource.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

const BLOCKER_PRIORITY_NAMES = new Set(['Blocker', 'Highest']);
const BASE_ISSUE_FIELDS = ['summary', 'status', 'priority', 'assignee', 'issuelinks', 'created', 'updated'];

interface ResolvedFields {
  storyPoints?: string;
  flagged?: string;
  gaps: string[];
}

// No module-level cache (Codex P2, 2026-12-14): Forge may reuse a warm
// process across tenants/installations, so cached field ids from site A
// would silently misread site B, and a failed discovery would never
// retry. Discovery runs per call (one extra GET /field per tool call);
// failure returns gaps for this call only and the next call re-discovers.
export async function resolveFields(
  fetchFields: () => Promise<{ ok: boolean; json: () => Promise<unknown> }> = () =>
    api.asUser().requestJira(route`/rest/api/3/field`),
): Promise<ResolvedFields> {
  const res = await fetchFields();
  if (!res.ok) {
    return { gaps: ['Custom-field discovery failed; story points and Flagged state are unverified.'] };
  }
  const fields = (await res.json()) as AnyRecord[];
  const byName = (names: string[]) =>
    fields.find((f) => names.includes(String(f.name ?? '').toLowerCase()))?.id as string | undefined;
  const storyPoints = byName(['story points', 'story point estimate']);
  const flagged = byName(['flagged']);
  const gaps: string[] = [];
  if (!storyPoints) gaps.push('Story-points field could not be resolved on this site; estimates are unverified.');
  if (!flagged) gaps.push('Flagged field could not be resolved on this site; impediment state relies on issue links only.');
  return { storyPoints, flagged, gaps };
}

function browseUrl(siteUrl: string, key: string): string {
  return siteUrl ? `${siteUrl.replace(/\/$/, '')}/browse/${key}` : `/browse/${key}`;
}

function mapStatusCategory(issue: AnyRecord): StatusCategory {
  const key = issue?.fields?.status?.statusCategory?.key as string | undefined;
  if (key === 'done') return 'done';
  if (key === 'indeterminate') return 'in-progress';
  return 'to-do';
}

async function getJson(path: string): Promise<AnyRecord> {
  // `route` requires a template literal; paths here are assembled from
  // validated numeric ids and encodeURIComponent'd keys only.
  const res = await api.asUser().requestJira(route`${path}`);
  if (!res.ok) {
    throw new Error(`SprintLens: Jira request failed (HTTP ${res.status}) for ${path}`);
  }
  return (await res.json()) as AnyRecord;
}

function mapSprint(raw: AnyRecord, boardId?: number, projectKey?: string): SprintInfo {
  const state = raw?.state as string | undefined;
  return {
    id: Number(raw.id),
    name: String(raw.name ?? `Sprint ${raw.id}`),
    state: state === 'active' ? 'active' : state === 'closed' ? 'closed' : 'future',
    goal: (raw?.goal as string) || undefined,
    startDate: String(raw?.startDate ?? raw?.activatedDate ?? new Date(0).toISOString()),
    endDate: String(raw?.endDate ?? raw?.completeDate ?? new Date(0).toISOString()),
    boardId: boardId ?? (raw?.originBoardId as number | undefined),
    projectKey,
  };
}

interface HistoryFacts {
  addedAfterStart: boolean;
  scopeKnown: boolean;
  completedAt?: string;
  completionKnown: boolean;
}

export function historyFacts(issue: AnyRecord, sprint: SprintInfo, statusCategory: StatusCategory): HistoryFacts {
  const histories = issue?.changelog?.histories as AnyRecord[] | undefined;
  if (!Array.isArray(histories)) {
    return { addedAfterStart: false, scopeKnown: false, completionKnown: statusCategory !== 'done' };
  }
  // expand=changelog may truncate: if total exceeds what was returned,
  // history is incomplete and metrics are unknown, not zero (P2).
  const changelogTotal = Number(issue?.changelog?.total ?? histories.length);
  const changelogComplete = changelogTotal <= histories.length;
  const startMs = Date.parse(sprint.startDate);
  let addedAfterStart = false;
  let completedAt: string | undefined;
  const currentStatus = String(issue?.fields?.status?.name ?? '');
  for (const h of histories) {
    const when = String(h.created ?? '');
    for (const item of (h.items as AnyRecord[]) ?? []) {
      if (item.field === 'Sprint') {
        // True join event = sprint id in the `to` ID set and absent
        // from the `from` set; substring matching misreads 112 as 12
        // and other-sprint changes as joins (Codex P2, 2026-12-13).
        const idSet = (v: unknown) =>
          new Set(String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean));
        const fromIds = idSet(item.from);
        const toIds = idSet(item.to);
        const joined =
          toIds.size > 0
            ? toIds.has(String(sprint.id)) && !fromIds.has(String(sprint.id))
            : idSet(item.toString).has(sprint.name) && !idSet(item.fromString).has(sprint.name);
        if (joined && Date.parse(when) > startMs) addedAfterStart = true;
      }
      if (item.field === 'status' && statusCategory === 'done' && String(item.toString ?? '') === currentStatus) {
        // Reopened then re-completed issues have multiple matches and
        // changelog order is not guaranteed; keep the latest (P2).
        if (!completedAt || Date.parse(when) > Date.parse(completedAt)) completedAt = when;
      }
    }
  }
  return {
    addedAfterStart,
    scopeKnown: changelogComplete,
    completedAt,
    completionKnown: changelogComplete && (statusCategory !== 'done' || completedAt !== undefined),
  };
}

function mapIssue(
  issue: AnyRecord,
  siteUrl: string,
  sprint: SprintInfo,
  resolved: ResolvedFields,
): { mapped: SprintIssue; history: HistoryFacts } {
  const key = issue.key as string;
  const fields = (issue?.fields ?? {}) as AnyRecord;

  let isBlocked =
    resolved.flagged !== undefined &&
    Array.isArray(fields[resolved.flagged]) &&
    (fields[resolved.flagged] as unknown[]).length > 0;
  const blocksKeys: string[] = [];
  for (const link of (fields.issuelinks as AnyRecord[]) ?? []) {
    const typeName = link?.type?.name as string | undefined;
    if (typeName !== 'Blocks') continue;
    // inwardIssue "is blocked by" this issue... on THIS issue an inward
    // Blocks link means the inward issue blocks this one.
    if (link.inwardIssue && mapStatusCategory(link.inwardIssue) !== 'done') {
      isBlocked = true;
    }
    if (link.outwardIssue) {
      blocksKeys.push(link.outwardIssue.key as string);
    }
  }

  const points = resolved.storyPoints ? fields[resolved.storyPoints] : undefined;
  const statusCategory = mapStatusCategory(issue);
  const history = historyFacts(issue, sprint, statusCategory);
  return {
    history,
    mapped: {
      key,
      summary: (fields.summary as string) ?? key,
      url: browseUrl(siteUrl, key),
      statusCategory,
      storyPoints: typeof points === 'number' ? points : null,
      assignee: (fields.assignee?.displayName as string) ?? null,
      isBlockerPriority: BLOCKER_PRIORITY_NAMES.has(fields.priority?.name as string),
      isBlocked,
      blocksKeys,
      addedAfterStart: history.addedAfterStart,
      completedAt: history.completedAt,
      updatedAt: (fields.updated as string) ?? new Date(0).toISOString(),
    },
  };
}

export class JiraSprintSource implements SprintSource {
  private readonly siteUrl: string;

  constructor(siteUrl = '') {
    this.siteUrl = siteUrl;
  }

  async fetchSprint(query: SprintQuery): Promise<SprintInput> {
    const sprintRaw = await this.resolveSprintRaw(query);
    const sprint = mapSprint(sprintRaw, query.boardId, query.projectKey);

    const resolved = await resolveFields();
    const issueFields = [
      ...BASE_ISSUE_FIELDS,
      ...(resolved.storyPoints ? [resolved.storyPoints] : []),
      ...(resolved.flagged ? [resolved.flagged] : []),
    ].join(',');
    // Replacement endpoint + nextPageToken pagination (Codex P1):
    // read every page, a blocker on page two must not be dropped.
    const rawIssues: AnyRecord[] = [];
    let nextPageToken: string | undefined;
    for (let page = 0; page < 50; page++) {
      const token = nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : '';
      const data = await getJson(
        `/rest/software/1.0/sprint/${sprint.id}/issue?fields=${issueFields}&expand=changelog&maxResults=200${token}`,
      );
      rawIssues.push(...(((data.issues as AnyRecord[]) ?? [])));
      nextPageToken = data.nextPageToken as string | undefined;
      if (data.isLast || !nextPageToken) break;
    }
    const mapped = rawIssues.map((raw) => mapIssue(raw, this.siteUrl, sprint, resolved));

    return {
      sprint,
      issues: mapped.map((m) => m.mapped),
      // Jira tracks no per-member remaining capacity (see header).
      capacities: [],
      scopeHistoryKnown: mapped.every((m) => m.history.scopeKnown),
      completionHistoryKnown: mapped.every((m) => m.history.completionKnown),
      dataGaps: resolved.gaps,
      evaluatedAt: new Date().toISOString(),
    };
  }

  private async resolveSprintRaw(query: SprintQuery): Promise<AnyRecord> {
    if (query.sprintId !== undefined) {
      return getJson(`/rest/agile/1.0/sprint/${query.sprintId}`);
    }
    let boardId = query.boardId;
    if (boardId === undefined && query.projectKey !== undefined) {
      const boards = await getJson(
        `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(query.projectKey)}`,
      );
      const first = ((boards.values as AnyRecord[]) ?? [])[0];
      if (!first) {
        throw new Error(`SprintLens: no board found for project ${query.projectKey}`);
      }
      boardId = Number(first.id);
    }
    if (boardId === undefined) {
      throw new Error('SprintLens: a sprint selector is required.');
    }
    const sprints = await getJson(`/rest/agile/1.0/board/${boardId}/sprint?state=active`);
    const active = ((sprints.values as AnyRecord[]) ?? [])[0];
    if (!active) {
      throw new Error(`SprintLens: board ${boardId} has no active sprint`);
    }
    return active;
  }
}

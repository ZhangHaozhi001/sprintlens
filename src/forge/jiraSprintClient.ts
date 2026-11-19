/**
 * Jira data access for SprintLens: implements SprintSource over the
 * Jira Software (Agile) REST API via Forge. This is the ONLY file
 * that knows Jira REST payload shapes; the tool layer and the core
 * engine work on the platform-agnostic types.
 *
 * Endpoint confidence notes (skeleton stage, no dev site yet):
 *  - Board / sprint / sprint-issues reads use the Jira Software REST
 *    API (agile 1.0): GET /rest/agile/1.0/board/{id}/sprint,
 *    GET /rest/agile/1.0/sprint/{id},
 *    GET /rest/agile/1.0/sprint/{id}/issue. These are long-stable
 *    paths; response envelopes use { values: [...] } for lists.
 *    TODO(verify-at-deploy): confirm pagination behaviour (startAt /
 *    maxResults / isLast) and total issue caps on the developer site.
 *  - TODO(verify-at-deploy): the story-points field id is
 *    site-specific. STORY_POINTS_FIELD below uses the near-universal
 *    default (customfield_10016); resolve it properly at deploy time
 *    via GET /rest/api/3/field and match name "Story Points".
 *  - TODO(verify-at-deploy): the impediment "Flagged" field id is
 *    also site-specific (customfield_10021 is common). Blocked
 *    detection therefore ALSO uses unresolved "is blocked by" issue
 *    links, which need no custom field.
 *  - addedAfterStart is approximated by issue created > sprint start.
 *    Precise scope-change history needs the issue changelog
 *    (expand=changelog, "Sprint" field history). TODO(M2).
 *  - completedAt is approximated by `updated` for done issues. The
 *    precise value is the status-transition timestamp in the
 *    changelog. TODO(M2).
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

const STORY_POINTS_FIELD = 'customfield_10016'; // TODO(verify-at-deploy): resolve per site
const FLAGGED_FIELD = 'customfield_10021'; // TODO(verify-at-deploy): resolve per site
const BLOCKER_PRIORITY_NAMES = new Set(['Blocker', 'Highest']);
const ISSUE_FIELDS = [
  'summary',
  'status',
  'priority',
  'assignee',
  'issuelinks',
  'created',
  'updated',
  STORY_POINTS_FIELD,
  FLAGGED_FIELD,
].join(',');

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
  const res = await api.asApp().requestJira(route`${path}`);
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

function mapIssue(issue: AnyRecord, siteUrl: string, sprintStartMs: number): SprintIssue {
  const key = issue.key as string;
  const fields = (issue?.fields ?? {}) as AnyRecord;

  let isBlocked = Array.isArray(fields[FLAGGED_FIELD]) && (fields[FLAGGED_FIELD] as unknown[]).length > 0;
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

  const points = fields[STORY_POINTS_FIELD];
  const statusCategory = mapStatusCategory(issue);
  const createdMs = fields.created ? Date.parse(fields.created as string) : NaN;
  return {
    key,
    summary: (fields.summary as string) ?? key,
    url: browseUrl(siteUrl, key),
    statusCategory,
    storyPoints: typeof points === 'number' ? points : null,
    assignee: (fields.assignee?.displayName as string) ?? null,
    isBlockerPriority: BLOCKER_PRIORITY_NAMES.has(fields.priority?.name as string),
    isBlocked,
    blocksKeys,
    // Approximation (see header): created after the sprint started.
    addedAfterStart: !Number.isNaN(createdMs) && !Number.isNaN(sprintStartMs) && createdMs > sprintStartMs,
    completedAt: statusCategory === 'done' ? ((fields.updated as string) ?? undefined) : undefined,
    updatedAt: (fields.updated as string) ?? new Date(0).toISOString(),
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

    const data = await getJson(`/rest/agile/1.0/sprint/${sprint.id}/issue?fields=${ISSUE_FIELDS}&maxResults=200`);
    const startMs = Date.parse(sprint.startDate);
    const issues = ((data.issues as AnyRecord[]) ?? []).map((raw) => mapIssue(raw, this.siteUrl, startMs));

    return {
      sprint,
      issues,
      // Jira tracks no per-member remaining capacity (see header).
      capacities: [],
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

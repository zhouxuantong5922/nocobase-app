import { randomUUID } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import { ApiError } from '@nocobase/app-server/router';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type RepositoryPolicy,
  type RepositoryRecord,
} from '@nocobase/db';

export interface FdeDevTaskRow extends RepositoryRecord {
  id: string;
  code: string;
  title: string;
  targetDomain: string;
  specSummary: string;
  repoUrl: string | null;
  baseBranch: string;
  branchName: string;
  status: string;
  latestRunId: string | null;
  assignedAgentId: string | null;
  reportSummary: string | null;
  ownerId: string | null;
  createdById: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function getDefaultDevRepoUrl(): string {
  return (
    process.env.DEV_TASK_REPO_URL?.trim() ||
    'https://github.com/zhouxuantong5922/nocobase-app.git'
  );
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function serializeDevTask(row: FdeDevTaskRow) {
  return {
    ...row,
    effectiveRepoUrl: row.repoUrl || getDefaultDevRepoUrl(),
    createdAt: toIso(row.createdAt) ?? '',
    updatedAt: toIso(row.updatedAt) ?? '',
  };
}

export async function listDevTasks(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly page: number;
    readonly pageSize: number;
    readonly q?: string;
  },
) {
  const repo = database
    .connection()
    .repository('fdeDevTasks')
    .withPolicy(policy);
  const keyword = query.q?.trim();

  const [rows, total] = await Promise.all([
    repo.findMany({
      ...(keyword
        ? {
            filter: (f) =>
              f.or([
                f.string('code').includes(keyword),
                f.string('title').includes(keyword),
                f.string('targetDomain').includes(keyword),
                f.string('branchName').includes(keyword),
              ]),
          }
        : {}),
      sort: (s) => s.field('updatedAt').desc(),
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    }),
    repo.count(
      keyword
        ? {
            filter: (f) =>
              f.or([
                f.string('code').includes(keyword),
                f.string('title').includes(keyword),
                f.string('targetDomain').includes(keyword),
                f.string('branchName').includes(keyword),
              ]),
          }
        : {},
    ),
  ]);

  return {
    rows: (rows as FdeDevTaskRow[]).map(serializeDevTask),
    total,
  };
}

export async function getDevTask(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  id: string,
) {
  const row = await database
    .connection()
    .repository('fdeDevTasks')
    .withPolicy(policy)
    .findOne({ filter: { id } });

  if (!row) {
    throw new ApiError({
      status: 'NOT_FOUND',
      reason: 'DEV_TASK_NOT_FOUND',
      domain: 'fde',
      message: `Dev task ${id} was not found.`,
    });
  }
  return serializeDevTask(row as FdeDevTaskRow);
}

export async function createDevTask(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  input: {
    readonly code: string;
    readonly title: string;
    readonly targetDomain: string;
    readonly specSummary: string;
    readonly repoUrl?: string | null;
    readonly baseBranch?: string;
    readonly branchName?: string;
    readonly userId: string;
  },
) {
  const now = new Date();
  const normalizedCode = input.code.trim().toUpperCase();
  const slug = normalizedCode.toLowerCase().replaceAll(/[^a-z0-9-]+/gu, '-');
  const branchName = input.branchName?.trim() || `feat/${slug}`;
  const row: FdeDevTaskRow = {
    id: `task-${randomUUID()}`,
    code: normalizedCode,
    title: input.title.trim(),
    targetDomain: input.targetDomain.trim(),
    specSummary: input.specSummary.trim(),
    repoUrl: input.repoUrl?.trim() || null,
    baseBranch: input.baseBranch?.trim() || 'main',
    branchName,
    status: 'draft',
    latestRunId: null,
    assignedAgentId: null,
    reportSummary: null,
    ownerId: input.userId,
    createdById: input.userId,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await database.transaction((conn) =>
      conn.repository('fdeDevTasks').withPolicy(policy).createOne({
        values: row,
      }),
    );
    return serializeDevTask(row);
  } catch (error) {
    if (isUniqueConstraintViolation(error)) {
      throw new ApiError({
        status: 'ALREADY_EXISTS',
        reason: 'DEV_TASK_DUPLICATE',
        domain: 'fde',
        message: `Task code "${normalizedCode}" or branch "${branchName}" already exists.`,
      });
    }
    throw error;
  }
}

export async function dispatchDevTask(
  database: DatabaseManager,
  agents: Agents,
  policy: RepositoryPolicy,
  input: {
    readonly id: string;
    readonly agentId: string;
    readonly prompt?: string;
    readonly actor: { readonly id: string; readonly name: string };
  },
) {
  const task = await getDevTask(database, policy, input.id);
  const instructionText =
    input.prompt?.trim() ||
    `请依据工单 ${task.code}（目标域 ${task.targetDomain}）的 Spec 在分支 ${task.branchName} 上完成开发、运行 pnpm typecheck 校验，并将改动提交推送到分支 ${task.branchName}，最后调用 CLI 上报研发结果。\n\nSpec 要求：\n${task.specSummary}`;

  const result = await agents.runs.enqueue({
    agentId: input.agentId,
    subject: { kind: 'devTask', id: task.id },
    actorUserId: input.actor.id,
    input: {
      type: 'comment',
      actor: { kind: 'user', id: input.actor.id, name: input.actor.name },
      text: instructionText,
      payload: { trigger: 'dispatch' },
    },
  });

  const now = new Date();
  await database.transaction((conn) =>
    conn
      .repository('fdeDevTasks')
      .withPolicy(policy)
      .updateOne({
        filter: { id: task.id },
        values: {
          status: result.outcome === 'pending' ? 'draft' : 'queued',
          latestRunId: result.runId,
          assignedAgentId: input.agentId,
          updatedAt: now,
        },
      }),
  );

  return {
    task: await getDevTask(database, policy, task.id),
    enqueue: result,
  };
}

export async function reportDevTask(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  input: {
    readonly id: string;
    readonly status: 'running' | 'review' | 'merged' | 'failed';
    readonly reportSummary: string;
  },
) {
  await getDevTask(database, policy, input.id);
  await database.transaction((conn) =>
    conn
      .repository('fdeDevTasks')
      .withPolicy(policy)
      .updateOne({
        filter: { id: input.id },
        values: {
          status: input.status,
          reportSummary: input.reportSummary.trim(),
          updatedAt: new Date(),
        },
      }),
  );
  return getDevTask(database, policy, input.id);
}

import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  apiErrorResponses,
  apiValidator,
  cliRoute,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  listResponse,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { Hono } from 'hono';
import { z } from 'zod';
import { listDevlogs } from '../services/devlogs.js';
import {
  createDevTask,
  dispatchDevTask,
  getDevTask,
  listDevTasks,
  reportDevTask,
} from '../services/fde-dev-tasks.js';
import {
  PagedSearchQuery,
  PERSON_OR_RUN_SECURITY,
  requireCollectionPolicy,
} from './helpers.js';

const DevTaskSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  targetDomain: z.string(),
  specSummary: z.string(),
  repoUrl: z.string().nullable(),
  effectiveRepoUrl: z.string(),
  baseBranch: z.string(),
  branchName: z.string(),
  status: z.string(),
  latestRunId: z.string().nullable(),
  assignedAgentId: z.string().nullable(),
  reportSummary: z.string().nullable(),
  ownerId: z.string().nullable(),
  createdById: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const CreateDevTaskBody = z.object({
  code: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/u),
  title: z.string().min(2).max(200),
  targetDomain: z.string().min(2).max(64),
  specSummary: z.string().min(5).max(8000),
  repoUrl: z.string().max(512).nullable().optional(),
  baseBranch: z.string().min(1).max(128).optional(),
  branchName: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[A-Za-z0-9._/-]+$/u)
    .optional(),
});

const DispatchBody = z.object({
  agentId: z.string().min(1).max(128),
  prompt: z.string().max(4000).optional(),
});

const ReportBody = z.object({
  status: z.enum(['running', 'review', 'merged', 'failed']),
  reportSummary: z.string().min(2).max(4000),
});

const TaskIdParams = z.object({
  id: z.string().min(1).max(64),
});

const DevlogQuery = z.object({
  q: z.string().optional(),
});

const DevlogItemSchema = z.object({
  date: z.string(),
  fileName: z.string(),
  relativePath: z.string(),
  title: z.string(),
  summary: z.string(),
  requirementCount: z.number(),
  updatedAt: z.string(),
  content: z.string(),
});

export const fdeApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const router = new Hono();
    const fdeRouter = new Hono<AuthEnv & AuthorizationEnv>();
    const auth = app.container.resolve(authenticationToken);
    const authorization = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);

    fdeRouter.use(
      '*',
      auth.required({ scopedKeys: true }),
      authorization.middleware(),
    );

    fdeRouter.get(
      '/devTasks',
      describeRoute({
        tags: ['FDE'],
        summary: 'List FDE runner dev tasks',
        operationId: 'fdeListDevTasks',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: { '200': listResponse(DevTaskSchema), ...apiErrorResponses },
        ...cliRoute({
          command: 'fde dev-task list',
          action: 'fde/devTaskRead',
        }),
      }),
      apiValidator('query', PagedSearchQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'read',
          'fde',
        );
        const q = context.req.valid('query');
        const result = await listDevTasks(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    fdeRouter.post(
      '/devTasks',
      describeRoute({
        tags: ['FDE'],
        summary: 'Create an FDE runner dev task bound to a Git branch',
        operationId: 'fdeCreateDevTask',
        responses: { '201': dataResponse(DevTaskSchema), ...apiErrorResponses },
      }),
      apiValidator('json', CreateDevTaskBody),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'create',
          'fde',
        );
        const body = context.req.valid('json');
        const user = context.get('auth')?.user;
        if (!user) {
          throw new ApiError({
            status: 'UNAUTHENTICATED',
            reason: 'AUTHENTICATION_REQUIRED',
            domain: 'fde',
            message: 'Sign in required.',
          });
        }
        const created = await createDevTask(database, policy, {
          ...body,
          userId: user.id,
        });
        return context.json({ data: created }, 201);
      },
    );

    fdeRouter.get(
      '/devTasks/:id',
      describeRoute({
        tags: ['FDE'],
        summary: 'Get one FDE dev task detail',
        operationId: 'fdeGetDevTask',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: { '200': dataResponse(DevTaskSchema), ...apiErrorResponses },
        ...cliRoute({ command: 'fde dev-task get', action: 'fde/devTaskRead' }),
      }),
      apiValidator('param', TaskIdParams),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'read',
          'fde',
        );
        const { id } = context.req.valid('param');
        return context.json({ data: await getDevTask(database, policy, id) });
      },
    );

    fdeRouter.post(
      '/devTasks/:id/dispatch',
      describeRoute({
        tags: ['FDE'],
        summary:
          'Dispatch a dev task to an enabled Runner agent on a Git branch',
        operationId: 'fdeDispatchDevTask',
        responses: {
          '200': dataResponse(
            z.object({ task: DevTaskSchema, enqueue: z.unknown() }),
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', TaskIdParams),
      apiValidator('json', DispatchBody),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'update',
          'fde',
        );
        if (!app.container.has(agentsToken)) {
          throw new ApiError({
            status: 'UNAVAILABLE',
            reason: 'AGENTS_PLUGIN_UNAVAILABLE',
            domain: 'fde',
            message: 'Agents plugin is not registered.',
          });
        }
        const { id } = context.req.valid('param');
        const body = context.req.valid('json');
        const user = context.get('auth')?.user;
        if (!user) {
          throw new ApiError({
            status: 'UNAUTHENTICATED',
            reason: 'AUTHENTICATION_REQUIRED',
            domain: 'fde',
            message: 'Sign in required.',
          });
        }
        const result = await dispatchDevTask(
          database,
          app.container.resolve(agentsToken),
          policy,
          {
            id,
            agentId: body.agentId,
            prompt: body.prompt,
            actor: { id: user.id, name: user.name ?? user.email ?? 'Admin' },
          },
        );
        return context.json({ data: result });
      },
    );

    fdeRouter.post(
      '/devTasks/:id/report',
      describeRoute({
        tags: ['FDE'],
        summary: 'Report progress or branch summary for a dev task',
        operationId: 'fdeReportDevTask',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: { '200': dataResponse(DevTaskSchema), ...apiErrorResponses },
        ...cliRoute({
          command: 'fde dev-task report',
          action: 'fde/devTaskReport',
        }),
      }),
      apiValidator('param', TaskIdParams),
      apiValidator('json', ReportBody),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'update',
          'fde',
        );
        const { id } = context.req.valid('param');
        const body = context.req.valid('json');
        const updated = await reportDevTask(database, policy, {
          id,
          status: body.status,
          reportSummary: body.reportSummary,
        });
        return context.json({ data: updated });
      },
    );

    fdeRouter.get(
      '/devlogs',
      describeRoute({
        tags: ['FDE'],
        summary:
          'List daily Markdown development logs (docs/devlogs/YYYY-MM-DD.md) mapping requirements to implementations',
        operationId: 'fdeListDevlogs',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(DevlogItemSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({
          command: 'fde devlog list',
          action: 'fde/devTaskRead',
        }),
      }),
      apiValidator('query', DevlogQuery),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'fdeDevTasks',
          'read',
          'fde',
        );
        const q = context.req.valid('query');
        const rows = await listDevlogs({ q: q.q });
        return context.json({
          data: rows,
          meta: { page: 1, pageSize: rows.length || 20, total: rows.length },
        });
      },
    );

    router.route('/fde', fdeRouter);
    return router;
  });

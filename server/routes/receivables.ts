import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization';
import { notificationServiceToken } from '@nocobase/app-plugin-notification/server';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  dispatchReceivableReminders,
  exportReceivablesCsv,
  getReceivablesOverview,
  recordReceivableAction,
  refreshReceivablesLedger,
} from '../services/cockpit-receivables.js';
import { requireCollectionPolicy } from './helpers.js';

export const receivablesApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);
    const getNotifier = () =>
      app.container.has(notificationServiceToken)
        ? app.container.resolve(notificationServiceToken)
        : null;

    const root = new Hono();
    const router = new Hono<AuthEnv & AuthorizationEnv>();
    router.use('/receivables/*', auth.required());
    router.use('/receivables/*', authz.middleware());

    router.get(
      '/receivables/overview',
      describeRoute({
        summary: '获取智能催收推手台账、四池KPI及预生成话术',
        tags: ['Receivables'],
        responses: {
          '200': dataResponse(z.unknown(), '应收催收总览'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'cockpitArLedgers',
          'read',
          'receivables',
        );
        const data = await getReceivablesOverview(database, {
          riskPool: c.req.query('riskPool') || 'all',
          search: c.req.query('search') || undefined,
          salesDept: c.req.query('salesDept') || undefined,
          salesPerson: c.req.query('salesPerson') || undefined,
          includeWarranty: c.req.query('includeWarranty') === 'true',
          page: Number(c.req.query('page')) || 1,
          pageSize: Number(c.req.query('pageSize')) || 50,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/receivables/export',
      describeRoute({
        summary: '导出当前筛选口径下的全量应收催收台账 CSV',
        tags: ['Receivables'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件' },
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'cockpitArLedgers',
          'read',
          'receivables',
        );
        const exported = await exportReceivablesCsv(database, {
          riskPool: c.req.query('riskPool') || 'all',
          search: c.req.query('search') || undefined,
          salesDept: c.req.query('salesDept') || undefined,
          salesPerson: c.req.query('salesPerson') || undefined,
          includeWarranty: c.req.query('includeWarranty') === 'true',
        });
        return new Response(exported.content, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${exported.filename}"`,
          },
        });
      },
    );

    router.post(
      '/receivables/refresh',
      describeRoute({
        summary: '从 YS 只读镜像刷新应收台账（无真实数据时加载演示实例）',
        tags: ['Receivables'],
        responses: {
          '200': dataResponse(z.unknown(), '刷新结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'cockpitArLedgers',
          'update',
          'receivables',
        );
        const data = await refreshReceivablesLedger(database);
        return c.json({ data });
      },
    );

    router.post(
      '/receivables/action',
      describeRoute({
        summary: '记录销售催收互动（复制话术/发邮件/填报预计回款日/争议挂账）',
        tags: ['Receivables'],
        responses: {
          '200': dataResponse(z.unknown(), '操作结果'),
          ...apiErrorResponses,
        },
      }),
      apiValidator(
        'json',
        z.object({
          ledgerId: z.string().min(1),
          actionType: z.enum([
            'copy_wechat',
            'send_email',
            'promise_date',
            'dispute_hold',
            'dispute_release',
          ]),
          promisedDate: z.string().max(16).optional(),
          note: z.string().max(500).optional(),
        }),
      ),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'cockpitArActions',
          'create',
          'receivables',
        );
        const body = c.req.valid('json');
        const session = c.get('auth');
        const user = session?.user;
        const data = await recordReceivableAction(database, {
          ...body,
          operatorId: user?.id ?? null,
          operatorName: user?.name || user?.email || null,
        });
        return c.json({ data });
      },
    );

    router.post(
      '/receivables/dispatch-reminders',
      describeRoute({
        summary: '立即执行一轮自动催收推手（向销售责任人投递站内督办卡片）',
        tags: ['Receivables'],
        responses: {
          '200': dataResponse(z.unknown(), '推送统计'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'cockpitArActions',
          'create',
          'receivables',
        );
        const session = c.get('auth');
        const data = await dispatchReceivableReminders(
          database,
          getNotifier(),
          session?.user?.id ?? null,
        );
        return c.json({ data });
      },
    );

    root.route('/', router);
    return root;
  });

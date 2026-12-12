import {
  authenticationToken,
  type AuthEnv,
} from '@nocobase/app-plugin-authentication';
import {
  authorizationToken,
  type AuthorizationEnv,
} from '@nocobase/app-plugin-authorization';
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
  exportGrossMarginCsv,
  getGrossMarginOverview,
  getGrossMarginRefreshStatus,
  getOrderGrossMarginDrilldown,
  refreshGrossMarginWideTable,
  summarizeSelectedGrossMarginOrders,
} from '../services/gross-margin-analytics.js';
import { requireCollectionPolicy } from './helpers.js';

export const grossMarginApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);

    const root = new Hono();
    const router = new Hono<AuthEnv & AuthorizationEnv>();
    router.use('/gross-margin/*', auth.required());
    router.use('/gross-margin/*', authz.middleware());

    router.get(
      '/gross-margin/status',
      describeRoute({
        summary: '查询毛利分析宽表后台汇聚实时进度与上次刷新时间',
        tags: ['Gross Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '宽表刷新进度'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        return c.json({ data: getGrossMarginRefreshStatus() });
      },
    );

    router.get(
      '/gross-margin/overview',
      describeRoute({
        summary:
          '全链路毛利率分析总览（四步质量红绿灯 + 4大维度聚合 + 明细分页）',
        tags: ['Gross Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '毛利率分析总览'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        const granRaw = c.req.query('timeGranularity');
        const timeGranularity =
          granRaw === 'year' || granRaw === 'quarter' ? granRaw : 'month';
        const data = await getGrossMarginOverview(database, {
          basis: c.req.query('basis') === 'realized' ? 'realized' : 'order',
          dateFrom: c.req.query('dateFrom') || undefined,
          dateTo: c.req.query('dateTo') || undefined,
          salesType: c.req.query('salesType') || undefined,
          salesDept: c.req.query('salesDept') || undefined,
          orderStatus: c.req.query('orderStatus') || undefined,
          qualityFilter: (() => {
            const qf = c.req.query('qualityFilter');
            return qf === 'rev_zero_cost' ||
              qf === 'cost_zero_rev' ||
              qf === 'missing_cost'
              ? qf
              : 'all';
          })(),
          costBasis: c.req.query('costBasis') || undefined,
          search: c.req.query('search') || undefined,
          timeGranularity,
          laborOverheadPct: Number(c.req.query('laborOverheadPct')) || 8,
          page: Number(c.req.query('page')) || 1,
          pageSize: Number(c.req.query('pageSize')) || 50,
        });
        return c.json({ data });
      },
    );

    router.post(
      '/gross-margin/refresh',
      describeRoute({
        summary: '重新汇聚订单行级毛利分析宽表',
        tags: ['Gross Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '宽表汇聚结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        const data = await refreshGrossMarginWideTable(database);
        return c.json({ data });
      },
    );

    router.post(
      '/gross-margin/selection-summary',
      describeRoute({
        summary: '自由勾选多张订单实时计算加权毛利率',
        tags: ['Gross Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '勾选订单加权毛利汇总'),
          ...apiErrorResponses,
        },
      }),
      apiValidator(
        'json',
        z.object({
          orderNos: z.array(z.string()).min(1).max(500),
          laborOverheadPct: z.number().min(0).max(100).optional(),
        }),
      ),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        const body = c.req.valid('json');
        const data = await summarizeSelectedGrossMarginOrders(database, body);
        return c.json({ data });
      },
    );

    router.get(
      '/gross-margin/drilldown',
      describeRoute({
        summary: '订单级四层下钻（采购价差 vs 材料量差归因 + 原始单据穿透）',
        tags: ['Gross Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '订单毛利归因钻取'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        const orderNo = c.req.query('orderNo') || '';
        const laborOverheadPct = Number(c.req.query('laborOverheadPct')) || 8;
        const data = await getOrderGrossMarginDrilldown(
          database,
          orderNo,
          laborOverheadPct,
        );
        return c.json({ data });
      },
    );

    router.get(
      '/gross-margin/export',
      describeRoute({
        summary: '按当前筛选导出全链路毛利率分析 UTF-8 BOM CSV',
        tags: ['Gross Margin'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'grossMargin',
        );
        const result = await exportGrossMarginCsv(database, {
          basis: c.req.query('basis') === 'realized' ? 'realized' : 'order',
          dateFrom: c.req.query('dateFrom') || undefined,
          dateTo: c.req.query('dateTo') || undefined,
          salesType: c.req.query('salesType') || undefined,
          salesDept: c.req.query('salesDept') || undefined,
          orderStatus: c.req.query('orderStatus') || undefined,
          qualityFilter: (() => {
            const qf = c.req.query('qualityFilter');
            return qf === 'rev_zero_cost' ||
              qf === 'cost_zero_rev' ||
              qf === 'missing_cost'
              ? qf
              : 'all';
          })(),
          costBasis: c.req.query('costBasis') || undefined,
          search: c.req.query('search') || undefined,
          laborOverheadPct: Number(c.req.query('laborOverheadPct')) || 8,
        });
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.count),
          },
        });
      },
    );

    root.route('/', router);
    return root;
  });

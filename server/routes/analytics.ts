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
  dataResponse,
  defineApiRoutes,
  describeRoute,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  exportSupplierPriceAnalysisCsv,
  getSupplierPriceDrilldown,
  getSupplierPurchasePriceAnalysis,
  type PriceSourceUnit,
  type PriceValueMode,
} from '../services/analytics-procurement.js';
import { requireCollectionPolicy } from './helpers.js';

function parseSourceUnit(raw: string | undefined): PriceSourceUnit {
  if (
    raw === 'scm_purchase_order' ||
    raw === 'scm_purchase_in' ||
    raw === 'mfg_subcontract_order'
  ) {
    return raw;
  }
  return 'scm_purchase_order';
}

function parsePriceMode(raw: string | undefined): PriceValueMode {
  return raw === 'tax_excluded' ? 'tax_excluded' : 'tax_included';
}

export const analyticsApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);

    const root = new Hono();
    const router = new Hono<AuthEnv & AuthorizationEnv>();
    router.use('/analytics/*', auth.required());
    router.use('/analytics/*', authz.middleware());

    router.get(
      '/analytics/supplier-prices',
      describeRoute({
        summary: '供应商采购价格分析（按供应商×物料×币种聚合）',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '供应商采购价格分析结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const sortByRaw = c.req.query('sortBy');
        const validSorts = [
          'taxIncludedAmount',
          'taxExcludedAmount',
          'qty',
          'latestPrice',
          'avgPrice',
          'variancePct',
          'vendorCode',
          'materialCode',
        ] as const;
        const sortBy = validSorts.includes(
          sortByRaw as (typeof validSorts)[number],
        )
          ? (sortByRaw as (typeof validSorts)[number])
          : 'taxIncludedAmount';
        const data = await getSupplierPurchasePriceAnalysis(database, {
          sourceUnit: parseSourceUnit(c.req.query('sourceUnit')),
          priceMode: parsePriceMode(c.req.query('priceMode')),
          dateFrom: c.req.query('dateFrom') || undefined,
          dateTo: c.req.query('dateTo') || undefined,
          search: c.req.query('search') || undefined,
          currency: c.req.query('currency') || undefined,
          onlyHighVariance: c.req.query('onlyHighVariance') === 'true',
          sortBy,
          sortDir: c.req.query('sortDir') === 'asc' ? 'asc' : 'desc',
          page: Number(c.req.query('page')) || 1,
          pageSize: Number(c.req.query('pageSize')) || 50,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/analytics/supplier-prices/drilldown',
      describeRoute({
        summary: '钻取供应商采购历史明细与同物料多供应商比价',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '历史订单明细与同料比价'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const data = await getSupplierPriceDrilldown(database, {
          sourceUnit: parseSourceUnit(c.req.query('sourceUnit')),
          priceMode: parsePriceMode(c.req.query('priceMode')),
          vendorCode: c.req.query('vendorCode') || '',
          materialCode: c.req.query('materialCode') || '',
          currency: c.req.query('currency') || undefined,
          dateFrom: c.req.query('dateFrom') || undefined,
          dateTo: c.req.query('dateTo') || undefined,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/analytics/supplier-prices/export',
      describeRoute({
        summary: '按当前筛选导出供应商采购价格分析全量 UTF-8 BOM CSV',
        tags: ['Analytics'],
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
          'analytics',
        );
        const result = await exportSupplierPriceAnalysisCsv(database, {
          sourceUnit: parseSourceUnit(c.req.query('sourceUnit')),
          priceMode: parsePriceMode(c.req.query('priceMode')),
          dateFrom: c.req.query('dateFrom') || undefined,
          dateTo: c.req.query('dateTo') || undefined,
          search: c.req.query('search') || undefined,
          currency: c.req.query('currency') || undefined,
          onlyHighVariance: c.req.query('onlyHighVariance') === 'true',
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

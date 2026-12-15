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
  ApiError,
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
  exportSupplierPriceAnalysisCsv,
  exportSupplierPriceDrilldownCsv,
  getPriceLineTrace,
  getSupplierPriceDrilldown,
  getSupplierPurchasePriceAnalysis,
  type PriceSourceUnit,
  type PriceValueMode,
} from '../services/analytics-procurement.js';
import {
  getAnalyticsFieldCatalog,
  resolveDataSourceUnit,
  resolvePriceSourceUnit,
} from '../services/analytics-procurement-fields.js';
import { requireCollectionPolicy } from './helpers.js';

const SourceUnitQuery = z
  .enum([
    'scm_purchase_order',
    'scm_purchase_in',
    'scm_pur_in',
    'mfg_subcontract_order',
  ])
  .optional();

const FiltersQuery = z.object({
  sourceUnit: SourceUnitQuery,
  priceMode: z.enum(['tax_included', 'tax_excluded']).optional(),
  dateFrom: z.string().max(32).optional(),
  dateTo: z.string().max(32).optional(),
  search: z.string().max(200).optional(),
  currency: z.string().max(32).optional(),
  onlyHighVariance: z.string().max(8).optional(),
});

const ListQuery = FiltersQuery.extend({
  sortBy: z.string().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

const ExportQuery = FiltersQuery.extend({
  fields: z.string().max(4000).optional(),
});

const DrilldownQuery = FiltersQuery.extend({
  vendorCode: z.string().max(128).optional(),
  materialCode: z.string().max(128).optional(),
});

const DrilldownExportQuery = DrilldownQuery.extend({
  fields: z.string().max(4000).optional(),
});

const FieldsQuery = z.object({
  sourceUnit: SourceUnitQuery,
  scope: z.enum(['summary', 'drilldown']).optional(),
});

const TraceQuery = z.object({
  recordId: z.string().min(1).max(160),
});

function parseSourceUnit(raw: string | undefined): PriceSourceUnit {
  return resolvePriceSourceUnit(raw);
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
        summary: '供应商采购价格分析（按供应商×物料×原始币种聚合）',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '供应商采购价格分析结果'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', ListQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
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
          q.sortBy as (typeof validSorts)[number],
        )
          ? (q.sortBy as (typeof validSorts)[number])
          : 'taxIncludedAmount';
        const data = await getSupplierPurchasePriceAnalysis(database, {
          sourceUnit: parseSourceUnit(q.sourceUnit),
          priceMode: parsePriceMode(q.priceMode),
          dateFrom: q.dateFrom || undefined,
          dateTo: q.dateTo || undefined,
          search: q.search || undefined,
          currency: q.currency || undefined,
          onlyHighVariance: q.onlyHighVariance === 'true',
          sortBy,
          sortDir: q.sortDir === 'asc' ? 'asc' : 'desc',
          page: q.page ?? 1,
          pageSize: q.pageSize ?? 50,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/analytics/supplier-prices/drilldown',
      describeRoute({
        summary:
          '钻取供应商采购历史明细与同物料多供应商比价（含原币/汇率溯源）',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '历史订单明细与同料比价'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', DrilldownQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
        const data = await getSupplierPriceDrilldown(database, {
          sourceUnit: parseSourceUnit(q.sourceUnit),
          priceMode: parsePriceMode(q.priceMode),
          vendorCode: q.vendorCode || '',
          materialCode: q.materialCode || '',
          currency: q.currency || undefined,
          dateFrom: q.dateFrom || undefined,
          dateTo: q.dateTo || undefined,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/analytics/supplier-prices/fields',
      describeRoute({
        summary: '供应商采购价格分析可选字段目录与完整原始字段映射',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '字段目录与完整映射'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', FieldsQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
        const scope = q.scope ?? 'summary';
        const unit = resolveDataSourceUnit(parseSourceUnit(q.sourceUnit));
        return c.json({
          data: getAnalyticsFieldCatalog(scope, unit),
        });
      },
    );

    router.get(
      '/analytics/supplier-prices/trace',
      describeRoute({
        summary: '按镜像记录主键溯源单行原始字段与折算字段对应关系',
        tags: ['Analytics'],
        responses: {
          '200': dataResponse(z.unknown(), '单行字段级溯源映射'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', TraceQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
        const data = await getPriceLineTrace(database, q.recordId);
        if (!data) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'ANALYTICS_RECORD_NOT_FOUND',
            domain: 'analytics',
            message: `Source record "${q.recordId}" was not found or is not a supported purchase source unit.`,
          });
        }
        return c.json({ data });
      },
    );

    router.get(
      '/analytics/supplier-prices/export',
      describeRoute({
        summary: '按当前筛选与所选字段导出供应商采购价格分析 UTF-8 BOM CSV',
        tags: ['Analytics'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', ExportQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
        const result = await exportSupplierPriceAnalysisCsv(database, {
          sourceUnit: parseSourceUnit(q.sourceUnit),
          priceMode: parsePriceMode(q.priceMode),
          dateFrom: q.dateFrom || undefined,
          dateTo: q.dateTo || undefined,
          search: q.search || undefined,
          currency: q.currency || undefined,
          onlyHighVariance: q.onlyHighVariance === 'true',
          fields: q.fields,
        });
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.count),
            'X-Export-Fields': result.fields.join(','),
          },
        });
      },
    );

    router.get(
      '/analytics/supplier-prices/drilldown/export',
      describeRoute({
        summary: '按所选字段导出钻取明细（原币/汇率/折算/溯源）UTF-8 BOM CSV',
        tags: ['Analytics'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', DrilldownExportQuery),
      async (c) => {
        await requireCollectionPolicy(
          c,
          authz,
          'syncYsRecords',
          'read',
          'analytics',
        );
        const q = c.req.valid('query');
        const result = await exportSupplierPriceDrilldownCsv(database, {
          sourceUnit: parseSourceUnit(q.sourceUnit),
          priceMode: parsePriceMode(q.priceMode),
          vendorCode: q.vendorCode || '',
          materialCode: q.materialCode || '',
          currency: q.currency || undefined,
          dateFrom: q.dateFrom || undefined,
          dateTo: q.dateTo || undefined,
          fields: q.fields,
        });
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.count),
            'X-Export-Fields': result.fields.join(','),
          },
        });
      },
    );

    root.route('/', router);
    return root;
  });

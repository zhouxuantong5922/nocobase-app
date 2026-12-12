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
  batchArchiveProjects,
  refreshMrpProjectMarginsCache,
  setProjectArchiveState,
} from '../services/mrp-cache.js';
import {
  compareBomSnapshots,
  createBomSnapshot,
  createSoftReservation,
  deleteMrpPolicy,
  exportMarginOverviewCsv,
  exportMrpMaterialSourcesCsv,
  exportMrpRunSuggestionsCsv,
  getMrpMarginOverview,
  getMrpSimulationRunById,
  getProjectMarginDrilldown,
  inferMaterialPoliciesFromPo,
  listBomRelations,
  listBomSnapshots,
  listMrpPolicies,
  listSoftReservations,
  runMrpSimulation,
  updateSoftReservationStatus,
  upsertMrpPolicy,
} from '../services/mrp-margin.js';
import { requireCollectionPolicy } from './helpers.js';

type RouteEnv = AuthEnv & AuthorizationEnv;

const overviewQuerySchema = z.object({
  marginRedlinePct: z.coerce.number().min(0).max(100).optional(),
  laborOverheadPct: z.coerce.number().min(0).max(100).optional(),
  search: z.string().max(120).optional(),
  onlyBelowRedline: z.enum(['true', 'false']).optional(),
  dateFrom: z.string().max(20).optional(),
  dateTo: z.string().max(20).optional(),
  projectStatus: z
    .enum([
      'all',
      'quoting',
      'in_progress',
      'delivered',
      'obsolete',
      'unassigned',
    ])
    .optional(),
  bomFilter: z.enum(['all', 'with_bom', 'without_bom']).optional(),
  archiveFilter: z.enum(['active', 'all', 'archived']).optional(),
  includeObsolete: z.enum(['true', 'false']).optional(),
  timeBucket: z.enum(['month', 'quarter', 'year']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(10).max(500).optional(),
});

const archiveProjectBodySchema = z.object({
  isArchived: z.boolean(),
  archiveNote: z.string().max(240).optional(),
});

const batchArchiveBodySchema = z.object({
  beforeDate: z.string().max(20).optional(),
  statuses: z.array(z.string().max(32)).optional(),
  archiveNote: z.string().max(240).optional(),
});

const simulateBodySchema = z.object({
  title: z.string().max(200).optional(),
  demandScope: z.enum(['sales_order', 'project', 'forecast', 'all_open']),
  targetCode: z.string().max(120).optional(),
  bomSnapshotId: z.string().max(64).optional(),
  marginRedlinePct: z.coerce.number().min(0).max(100).optional(),
  laborOverheadPct: z.coerce.number().min(0).max(100).optional(),
  freightAmount: z.coerce.number().min(0).optional(),
});

const upsertPolicyBodySchema = z.object({
  materialCode: z.string().min(1).max(120),
  materialName: z.string().max(240).optional(),
  isDedicated: z.boolean().optional(),
  moq: z.coerce.number().min(1).optional(),
  mpq: z.coerce.number().min(1).optional(),
  safetyStock: z.coerce.number().min(0).optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional(),
  defaultUnitPrice: z.coerce.number().min(0).optional(),
  obsolescenceRate: z.coerce.number().min(0).max(1).optional(),
  notes: z.string().max(500).optional(),
});

const createReservationBodySchema = z.object({
  projectCode: z.string().max(120).optional(),
  salesOrderCode: z.string().max(120).optional(),
  materialCode: z.string().min(1).max(120),
  materialName: z.string().max(240).optional(),
  reservedQty: z.coerce.number().positive(),
  priority: z.coerce.number().int().min(1).max(999).optional(),
  notes: z.string().max(500).optional(),
});

const updateReservationBodySchema = z.object({
  status: z.enum(['active', 'released']),
});

const bomLineSchema = z.object({
  componentCode: z.string().min(1).max(120),
  componentName: z.string().max(240).default(''),
  unitQty: z.coerce.number().positive(),
  scrapRate: z.coerce.number().min(0).max(100).default(0),
  fixedLoss: z.coerce.number().min(0).optional(),
  isVirtual: z.boolean().optional(),
  advanceDays: z.coerce.number().int().min(0).max(365).optional(),
  unitPrice: z.coerce.number().min(0).optional(),
});

const createBomSnapshotBodySchema = z.object({
  projectCode: z.string().max(120).optional(),
  salesOrderCode: z.string().max(120).optional(),
  parentMaterialCode: z.string().min(1).max(120),
  parentMaterialName: z.string().max(240).optional(),
  versionLabel: z.string().min(1).max(60),
  sourceType: z.enum(['ys_bom', 'engineering_import']).optional(),
  lines: z.array(bomLineSchema).min(1).max(500),
  notes: z.string().max(500).optional(),
});

const drilldownQuerySchema = z.object({
  targetKey: z.string().min(1).max(160),
  marginRedlinePct: z.coerce.number().min(0).max(100).optional(),
  laborOverheadPct: z.coerce.number().min(0).max(100).optional(),
});

const diffQuerySchema = z.object({
  fromId: z.string().min(1),
  toId: z.string().min(1),
  referenceRevenueExTax: z.coerce.number().min(0).optional(),
});

export const mrpApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const root = new Hono();
    const router = new Hono<RouteEnv>();
    const auth = app.container.resolve(authenticationToken);
    const authz = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);

    router.use('/mrp/*', auth.required());
    router.use('/mrp/*', authz.middleware());

    router.get(
      '/mrp/overview',
      describeRoute({
        summary: '三阶段毛利率穿透总览与 MRP 指标看板',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), 'MRP 与三阶段毛利总览'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', overviewQuerySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const q = c.req.valid('query');
        const data = await getMrpMarginOverview(database, {
          marginRedlinePct: q.marginRedlinePct,
          laborOverheadPct: q.laborOverheadPct,
          search: q.search,
          onlyBelowRedline: q.onlyBelowRedline === 'true',
          dateFrom: q.dateFrom,
          dateTo: q.dateTo,
          projectStatus: q.projectStatus,
          includeObsolete: q.includeObsolete === 'true',
          bomFilter: q.bomFilter,
          archiveFilter: q.archiveFilter,
          timeBucket: q.timeBucket,
          page: q.page,
          pageSize: q.pageSize,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/mrp/drilldown',
      describeRoute({
        summary: '钻取单个项目或销售订单的原始业财明细并核验界面汇总算式',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '项目原始明细与算式核验'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', drilldownQuerySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const q = c.req.valid('query');
        const data = await getProjectMarginDrilldown(database, {
          targetKey: q.targetKey,
          marginRedlinePct: q.marginRedlinePct,
          laborOverheadPct: q.laborOverheadPct,
        });
        return c.json({ data });
      },
    );

    router.get(
      '/mrp/margins/export',
      describeRoute({
        summary: '导出三阶段毛利率穿透表 CSV (UTF-8 BOM)',
        tags: ['MRP & Margin'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', overviewQuerySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const q = c.req.valid('query');
        const result = await exportMarginOverviewCsv(database, {
          marginRedlinePct: q.marginRedlinePct,
          laborOverheadPct: q.laborOverheadPct,
          search: q.search,
          onlyBelowRedline: q.onlyBelowRedline === 'true',
          dateFrom: q.dateFrom,
          dateTo: q.dateTo,
          projectStatus: q.projectStatus,
          includeObsolete: q.includeObsolete === 'true',
          bomFilter: q.bomFilter,
          archiveFilter: q.archiveFilter,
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

    router.post(
      '/mrp/simulate',
      describeRoute({
        summary: '执行多级 MRP 净需求模拟与三阶段毛利率测算',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '模拟批次结果'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', simulateBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const session = c.get('auth');
        const data = await runMrpSimulation(database, {
          ...body,
          operatorId: session?.user.email ?? session?.user.id ?? 'system',
        });
        return c.json({ data });
      },
    );

    router.get(
      '/mrp/runs/:id',
      describeRoute({
        summary: '查询指定 MRP 模拟批次详情',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '模拟批次详情'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const detail = await getMrpSimulationRunById(
          database,
          c.req.param('id'),
        );
        if (!detail) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到指定的 MRP 模拟批次。',
          });
        }
        return c.json({ data: detail });
      },
    );

    router.get(
      '/mrp/runs/:id/export',
      describeRoute({
        summary: '导出指定 MRP 模拟批次采购建议 CSV (UTF-8 BOM)',
        tags: ['MRP & Margin'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const result = await exportMrpRunSuggestionsCsv(
          database,
          c.req.param('id'),
        );
        if (!result) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到指定的 MRP 模拟批次。',
          });
        }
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

    router.get(
      '/mrp/runs/:id/materials/:materialCode/sources/export',
      describeRoute({
        summary: '导出指定模拟批次中某物料 100% 全部毛需求源单 CSV (UTF-8 BOM)',
        tags: ['MRP & Margin'],
        responses: {
          '200': { description: 'UTF-8 BOM CSV 文件流' },
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const result = await exportMrpMaterialSourcesCsv(
          database,
          c.req.param('id'),
          c.req.param('materialCode'),
        );
        if (!result) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到指定的 MRP 模拟批次。',
          });
        }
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

    // ---- Material MRP Policies ----
    router.get(
      '/mrp/policies',
      describeRoute({
        summary: '查询物料 MRP 策略与专用件配置列表',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '物料策略列表'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const search = c.req.query('search');
        const data = await listMrpPolicies(database, search);
        return c.json({ data });
      },
    );

    router.post(
      '/mrp/policies',
      describeRoute({
        summary: '新增或更新物料 MRP 策略（MOQ/MPQ/安全库存/专用件）',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '已保存物料策略'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', upsertPolicyBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const session = c.get('auth');
        const data = await upsertMrpPolicy(database, {
          ...body,
          operatorId: session?.user.email ?? session?.user.id ?? 'system',
        });
        return c.json({ data });
      },
    );

    router.delete(
      '/mrp/policies/:id',
      describeRoute({
        summary: '删除物料 MRP 策略',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.object({ deleted: z.boolean() }), '删除结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const deleted = await deleteMrpPolicy(database, c.req.param('id'));
        if (!deleted) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到要删除的物料策略。',
          });
        }
        return c.json({ data: { deleted: true } });
      },
    );

    router.post(
      '/mrp/policies/infer',
      describeRoute({
        summary: '从历史采购订单自动推断物料基准不含税单价',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '推断结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const session = c.get('auth');
        const data = await inferMaterialPoliciesFromPo(
          database,
          session?.user.email ?? session?.user.id ?? 'system',
        );
        return c.json({ data });
      },
    );

    // ---- Soft Reservations ----
    router.get(
      '/mrp/reservations',
      describeRoute({
        summary: '查询平台软预留锁库池列表',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '软预留列表'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const status = c.req.query('status');
        const data = await listSoftReservations(database, status);
        return c.json({ data });
      },
    );

    router.post(
      '/mrp/reservations',
      describeRoute({
        summary: '新增项目/订单软预留锁库记录（防一料多占）',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '已创建软预留'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', createReservationBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const session = c.get('auth');
        const data = await createSoftReservation(database, {
          ...body,
          operatorId: session?.user.email ?? session?.user.id ?? 'system',
        });
        return c.json({ data });
      },
    );

    router.patch(
      '/mrp/reservations/:id',
      describeRoute({
        summary: '激活或释放软预留锁库记录',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '已更新软预留'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', updateReservationBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const updated = await updateSoftReservationStatus(
          database,
          c.req.param('id'),
          body.status,
        );
        if (!updated) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到指定的软预留记录。',
          });
        }
        return c.json({ data: updated });
      },
    );

    // ---- BOM Snapshots & Diff ----
    router.get(
      '/mrp/bom-snapshots',
      describeRoute({
        summary: '查询本地工程/订单 BOM 版本快照列表',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), 'BOM 快照列表'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const parent = c.req.query('parentMaterialCode');
        const data = await listBomSnapshots(database, parent);
        return c.json({ data });
      },
    );

    router.post(
      '/mrp/bom-snapshots',
      describeRoute({
        summary: '导入工程 BOM 草稿或冻结 BOM 版本快照',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '已创建 BOM 快照'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', createBomSnapshotBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const session = c.get('auth');
        const data = await createBomSnapshot(database, {
          ...body,
          operatorId: session?.user.email ?? session?.user.id ?? 'system',
        });
        return c.json({ data });
      },
    );

    router.get(
      '/mrp/bom-snapshots/diff',
      describeRoute({
        summary: '对比两个 BOM 版本快照的物料增减与毛利波动',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), 'BOM 版本差异结果'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', diffQuerySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const q = c.req.valid('query');
        const diff = await compareBomSnapshots(
          database,
          q.fromId,
          q.toId,
          q.referenceRevenueExTax,
        );
        if (!diff) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到用于对比的 BOM 快照。',
          });
        }
        return c.json({ data: diff });
      },
    );

    // ---- 母子件关联检索与管理 ----
    router.get(
      '/mrp/bom-relations',
      describeRoute({
        summary:
          '检索与浏览全量母子件关联关系（YS 标准/项目 BOM + 本地工程快照）',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '母子件关联分页列表'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const data = await listBomRelations(database, {
          search: c.req.query('search'),
          parentCode: c.req.query('parentCode'),
          componentCode: c.req.query('componentCode'),
          projectCode: c.req.query('projectCode'),
          page: Number(c.req.query('page')) || 1,
          pageSize: Number(c.req.query('pageSize')) || 50,
        });
        return c.json({ data });
      },
    );

    // ---- Cache Refresh & Project Archiving ----
    router.post(
      '/mrp/cache/refresh',
      describeRoute({
        summary: '立即重新汇聚项目主档案与三阶段毛利预计算缓存',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '汇聚结果'),
          ...apiErrorResponses,
        },
      }),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const data = await refreshMrpProjectMarginsCache(database);
        return c.json({ data });
      },
    );

    router.patch(
      '/mrp/projects/:targetKey/archive',
      describeRoute({
        summary: '归档或取消归档单个项目/订单',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '已更新归档状态'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', archiveProjectBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const targetKey = decodeURIComponent(c.req.param('targetKey'));
        const updated = await setProjectArchiveState(
          database,
          targetKey,
          body.isArchived,
          body.archiveNote,
        );
        if (!updated) {
          throw new ApiError({
            status: 'NOT_FOUND',
            reason: 'MRP_RESOURCE_NOT_FOUND',
            domain: 'mrp',
            message: '未找到对应的项目缓存记录。',
          });
        }
        return c.json({ data: updated });
      },
    );

    router.post(
      '/mrp/projects/archive-batch',
      describeRoute({
        summary: '按截止日期或状态批量归档历史/废弃项目',
        tags: ['MRP & Margin'],
        responses: {
          '200': dataResponse(z.unknown(), '批量归档结果'),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', batchArchiveBodySchema),
      async (c) => {
        await requireCollectionPolicy(c, authz, 'syncYsRecords', 'read', 'mrp');
        const body = c.req.valid('json');
        const data = await batchArchiveProjects(database, body);
        return c.json({ data });
      },
    );

    root.route('/', router);
    return root;
  });

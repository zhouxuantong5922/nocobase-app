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
import {
  getSyncEnvStatus,
  listCostLedgers,
  listPurchaseOrders,
  listSalesContracts,
  listSyncLogs,
  listWatermarks,
  triggerYsSync,
} from '../services/sync-ys.js';
import {
  downloadYsJoinExportPartCsv,
  listYsJoinExportPresets,
  previewYsJoinExport,
  type JoinExportPresetKey,
} from '../services/ys-join-export.js';
import {
  batchUpdateYsUnitsAutoSync,
  cancelYsBackgroundSyncJob,
  exportYsAnomaliesCsv,
  exportYsLogsCsv,
  exportYsSyncedRecordsCsv,
  getYsBackgroundSyncJobPersisted,
  getYsCatalogOverview,
  getYsSyncSettings,
  getYsUnitFieldCatalog,
  listYsAnomalies,
  listYsOrgMembers,
  listYsSyncedRecords,
  notifyAnomalyAssignee,
  resolveYsAnomaly,
  runDueYsAutoSyncUnits,
  runYsDataValidation,
  startYsBackgroundSyncJob,
  syncYsCapabilityUnit,
  syncYsOrgAndRoles,
  triggerYsBatchSync,
  updateYsOrgMemberBinding,
  updateYsSyncSettings,
  updateYsUnitConfig,
} from '../services/ys-governance.js';
import {
  PagedSearchQuery,
  PERSON_OR_RUN_SECURITY,
  requireCollectionPolicy,
} from './helpers.js';

const SyncWatermarkSchema = z.object({
  id: z.string(),
  domain: z.string(),
  domainTitle: z.string(),
  syncMode: z.string(),
  cursor: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
  status: z.string(),
  recordCount: z.number(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const SyncLogsQuery = PagedSearchQuery.extend({
  status: z.string().optional(),
  domain: z.string().optional(),
  mode: z.string().optional(),
});

const SyncLogSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  domain: z.string(),
  mode: z.string(),
  idempotencyKey: z.string(),
  recordCount: z.number(),
  durationMs: z.number(),
  status: z.string(),
  message: z.string().nullable(),
  operatorId: z.string().nullable(),
  createdAt: z.string(),
});

const SalesContractSchema = z.object({
  id: z.string(),
  contractNo: z.string(),
  projectCode: z.string(),
  customerName: z.string(),
  title: z.string(),
  totalAmount: z.number(),
  invoicedAmount: z.number(),
  receivedAmount: z.number(),
  nextReceivableDate: z.string().nullable(),
  ownerName: z.string().nullable(),
  riskLevel: z.string(),
  syncedAt: z.string(),
});

const PurchaseOrderSchema = z.object({
  id: z.string(),
  orderNo: z.string(),
  projectCode: z.string(),
  supplierName: z.string(),
  materialSummary: z.string(),
  orderAmount: z.number(),
  historicalAvgAmount: z.number().nullable(),
  budgetLimit: z.number().nullable(),
  paidAmount: z.number(),
  expectedDeliveryDate: z.string().nullable(),
  overBudgetFlag: z.boolean(),
  syncedAt: z.string(),
});

const CostLedgerSchema = z.object({
  id: z.string(),
  ledgerNo: z.string(),
  projectCode: z.string(),
  contractNo: z.string().nullable(),
  costType: z.string(),
  period: z.string(),
  amount: z.number(),
  hours: z.number().nullable(),
  description: z.string().nullable(),
  syncedAt: z.string(),
});

const SyncEnvSchema = z.object({
  nodeEnv: z.string(),
  ysSyncEnabled: z.boolean(),
  configuredMode: z.enum(['mock', 'manual', 'live']),
  effectiveMode: z.enum(['mock', 'manual', 'live']),
  maxPages: z.number(),
  guardMessage: z.string(),
});

const SyncStatusSchema = z.object({
  env: SyncEnvSchema,
  summary: z.object({
    contracts: z.number(),
    purchaseOrders: z.number(),
    costLedgers: z.number(),
  }),
});

const TriggerBody = z.object({
  domain: z
    .enum(['all', 'sales_contracts', 'purchase_orders', 'cost_ledgers'])
    .optional(),
});

const TriggerResultSchema = z.object({
  replayed: z.boolean(),
  log: SyncLogSchema,
  env: SyncEnvSchema,
});

// ==================== 新增：60条API目录、开发真同步开关与上下游治理 Schema ====================

const EffectiveSettingsSchema = z.object({
  devOpenApiEnabled: z.boolean(),
  syncSource: z.enum(['mock', 'openapi']),
  effectiveSource: z.enum(['mock', 'openapi']),
  qpsLimit: z.number(),
  maxPagesPerRun: z.number(),
  pageSize: z.number(),
  autoNotifyOnAnomaly: z.boolean(),
  autoSyncEnabled: z.boolean(),
  defaultIntervalMinutes: z.number(),
  nodeEnv: z.string(),
  credentialsConfigured: z.boolean(),
  baseUrl: z.string(),
  tenantId: z.string(),
  guardReason: z.string(),
  updatedAt: z.string(),
});

const UpdateSettingsBody = z.object({
  devOpenApiEnabled: z.boolean().optional(),
  syncSource: z.enum(['mock', 'openapi']).optional(),
  qpsLimit: z.number().int().min(1).max(5).optional(),
  maxPagesPerRun: z.number().int().min(1).max(50).optional(),
  pageSize: z.number().int().min(10).max(200).optional(),
  autoNotifyOnAnomaly: z.boolean().optional(),
  autoSyncEnabled: z.boolean().optional(),
  defaultIntervalMinutes: z.number().int().min(5).max(10_080).optional(),
});

const AuthorizedApiItemSchema = z.object({
  seq: z.number(),
  name: z.string(),
  method: z.enum(['GET', 'POST']),
  proxyPath: z.string(),
  gatewayPath: z.string(),
  categoryPath: z.string(),
  role: z.enum(['list', 'detail', 'tree', 'query']),
  newlyAdded: z.boolean(),
});

const CatalogOverviewSchema = z.object({
  settings: EffectiveSettingsSchema,
  totals: z.object({
    totalAuthorizedApis: z.number(),
    totalUnits: z.number(),
    syncedUnits: z.number(),
    totalLocalRows: z.number(),
    openAnomalies: z.number(),
    openSyncErrors: z.number(),
    openDataHealthIssues: z.number(),
    orgMembersCount: z.number(),
    autoSyncEnabledUnits: z.number(),
  }),
  domainGroups: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      subtitle: z.string(),
      defaultRole: z.string(),
      defaultRoleTitle: z.string(),
      unitCount: z.number(),
      apiCount: z.number(),
      localRows: z.number(),
      openAnomalies: z.number(),
      openSyncErrors: z.number(),
      openDataHealthIssues: z.number(),
    }),
  ),
  units: z.array(
    z.object({
      unitKey: z.string(),
      title: z.string(),
      domainGroup: z.string(),
      erpModule: z.string(),
      businessPurpose: z.string(),
      ownerRole: z.string(),
      ownerRoleTitle: z.string(),
      requireProjectCode: z.boolean(),
      extraParamsHint: z.string().nullable(),
      apiCount: z.number(),
      apis: z.array(AuthorizedApiItemSchema),
      upstreamUnits: z.array(
        z.object({ unitKey: z.string(), title: z.string() }),
      ),
      downstreamUnits: z.array(
        z.object({ unitKey: z.string(), title: z.string() }),
      ),
      localRows: z.number(),
      remoteTotal: z.number().nullable(),
      syncMode: z.string(),
      syncPhase: z.enum(['idle', 'backfilling', 'incremental']),
      cursor: z.string().nullable(),
      lastSyncedAt: z.string().nullable(),
      status: z.string(),
      lastError: z.string().nullable(),
      openAnomalies: z.number(),
      openSyncErrors: z.number(),
      openDataHealthIssues: z.number(),
      autoSyncEnabled: z.boolean(),
      intervalMinutes: z.number(),
      backfillNextPage: z.number(),
      backfillDone: z.boolean(),
      visibleColumns: z.array(z.string()).nullable(),
      extraParams: z.record(z.string(), z.unknown()).nullable(),
      lastRunMessage: z.string().nullable(),
      lastRunAt: z.string().nullable(),
      nextRunAt: z.string().nullable(),
    }),
  ),
  apis: z.array(
    AuthorizedApiItemSchema.extend({
      unitKey: z.string(),
      unitTitle: z.string(),
      domainGroup: z.string(),
      erpModule: z.string(),
      businessPurpose: z.string(),
      ownerRole: z.string(),
      ownerRoleTitle: z.string(),
    }),
  ),
});

const CatalogQuery = z.object({
  domainGroup: z.string().optional(),
  q: z.string().optional(),
});

const UnitTriggerParams = z.object({
  unitKey: z.string().min(1),
});

const UnitTriggerBody = z.object({
  mode: z.enum(['incremental', 'full', 'range']).optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
});

const UnitTriggerResultSchema = z.object({
  unitKey: z.string(),
  unitTitle: z.string(),
  effectiveSource: z.enum(['mock', 'openapi']),
  status: z.enum(['succeeded', 'failed']),
  fetched: z.number(),
  inserted: z.number(),
  updated: z.number(),
  skippedRows: z.number(),
  localRows: z.number(),
  remoteTotal: z.number().nullable(),
  backfillDone: z.boolean(),
  backfillNextPage: z.number(),
  syncPhase: z.enum(['idle', 'backfilling', 'incremental']),
  message: z.string(),
  logId: z.string(),
});

const UpdateUnitConfigBody = z.object({
  autoSyncEnabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(10_080).optional(),
  visibleColumns: z.array(z.string().min(1)).nullable().optional(),
  extraParams: z.record(z.string(), z.unknown()).nullable().optional(),
  resetBackfill: z.boolean().optional(),
  purgeLocalRows: z.boolean().optional(),
});

const BatchAutoSyncBody = z.object({
  enabled: z.boolean(),
  intervalMinutes: z.number().int().min(5).max(10_080).optional(),
  scope: z.enum(['all', 'unfinished', 'domainGroup']).optional(),
  domainGroup: z.string().optional(),
});

const BatchAutoSyncResultSchema = z.object({
  scope: z.string(),
  enabled: z.boolean(),
  updatedCount: z.number(),
  intervalMinutes: z.number(),
});

const StartBackgroundJobBody = z.object({
  mode: z.enum(['until_all_done', 'single_pass']).optional(),
  scope: z.enum(['all', 'unfinished', 'domainGroup', 'units']).optional(),
  domainGroup: z.string().optional(),
  unitKeys: z.array(z.string().min(1)).optional(),
  pagesPerCycle: z.number().int().min(1).max(20).optional(),
  resetBackfill: z.boolean().optional(),
});

const BackgroundJobSnapshotSchema = z.object({
  jobId: z.string().nullable(),
  status: z.enum(['idle', 'running', 'completed', 'cancelled']),
  mode: z.enum(['until_all_done', 'single_pass']),
  scope: z.enum(['all', 'unfinished', 'domainGroup', 'units']),
  round: z.number(),
  pagesPerCycle: z.number(),
  totalUnits: z.number(),
  completedUnits: z.number(),
  failedUnits: z.number(),
  remainingUnits: z.number(),
  currentUnitKey: z.string().nullable(),
  currentUnitTitle: z.string().nullable(),
  totalFetched: z.number(),
  totalInserted: z.number(),
  totalUpdated: z.number(),
  totalSkippedRows: z.number(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  updatedAt: z.string(),
  message: z.string(),
  unitProgress: z.array(
    z.object({
      unitKey: z.string(),
      unitTitle: z.string(),
      status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped']),
      backfillDone: z.boolean(),
      backfillNextPage: z.number(),
      localRows: z.number(),
      remoteTotal: z.number().nullable(),
      fetched: z.number(),
      message: z.string(),
    }),
  ),
});

const UnitConfigResultSchema = z.object({
  unitKey: z.string(),
  autoSyncEnabled: z.boolean(),
  intervalMinutes: z.number(),
  backfillNextPage: z.number(),
  backfillDone: z.boolean(),
  remoteTotal: z.number().nullable(),
  visibleColumns: z.array(z.string()).nullable(),
  extraParams: z.record(z.string(), z.unknown()).nullable(),
  lastRunMessage: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  updatedAt: z.string(),
});

const UnitFieldCatalogSchema = z.object({
  unitKey: z.string(),
  unitTitle: z.string(),
  sampleCount: z.number(),
  visibleColumns: z.array(z.string()),
  fields: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      source: z.enum(['standard', 'raw']),
      defaultVisible: z.boolean(),
      sample: z.string(),
    }),
  ),
});

const AutoRunDueBody = z.object({
  maxUnitsPerTick: z.number().int().min(1).max(10).optional(),
});

const AutoRunDueResultSchema = z.object({
  skipped: z.boolean(),
  reason: z.string().nullable(),
  syncedUnits: z.array(z.string()),
  fetched: z.number(),
  inserted: z.number(),
  updated: z.number(),
  failedCount: z.number(),
});

const RecordsQuery = PagedSearchQuery.extend({
  domainGroup: z.string().optional(),
  unitKey: z.string().optional(),
  projectCode: z.string().optional(),
  missingProjectCode: z.coerce.boolean().optional(),
  source: z.enum(['all', 'real', 'mock']).optional(),
  filterField: z.string().optional(),
  filterValue: z.string().optional(),
});

const RecordsExportQuery = z.object({
  domainGroup: z.string().optional(),
  unitKey: z.string().optional(),
  projectCode: z.string().optional(),
  missingProjectCode: z.coerce.boolean().optional(),
  source: z.enum(['all', 'real', 'mock']).optional(),
  filterField: z.string().optional(),
  filterValue: z.string().optional(),
  q: z.string().optional(),
  columns: z.string().optional(),
  maxRows: z.coerce.number().int().min(1).max(10_000).optional(),
});

const AnomaliesExportQuery = z.object({
  status: z.string().optional(),
  category: z.enum(['all', 'sync_error', 'data_health']).optional(),
  domainGroup: z.string().optional(),
  unitKey: z.string().optional(),
  q: z.string().optional(),
});

const LogsExportQuery = z.object({
  status: z.string().optional(),
  domain: z.string().optional(),
  mode: z.string().optional(),
  q: z.string().optional(),
});

const SyncedRecordSchema = z.object({
  id: z.string(),
  domainGroup: z.string(),
  unitKey: z.string(),
  unitTitle: z.string(),
  rowUid: z.string(),
  docId: z.string().nullable(),
  lineId: z.string().nullable(),
  docCode: z.string(),
  docDate: z.string().nullable(),
  pubts: z.string().nullable(),
  status: z.string().nullable(),
  orgName: z.string().nullable(),
  partnerName: z.string().nullable(),
  projectCode: z.string().nullable(),
  ownerName: z.string().nullable(),
  materialCode: z.string().nullable(),
  materialName: z.string().nullable(),
  qty: z.number(),
  amount: z.number(),
  isMock: z.boolean(),
  rawPayload: z.string().nullable(),
  syncedAt: z.string(),
});

const OrgMemberSchema = z.object({
  id: z.string(),
  ysMemberKey: z.string(),
  staffCode: z.string().nullable(),
  name: z.string(),
  deptName: z.string().nullable(),
  orgName: z.string().nullable(),
  email: z.string().nullable(),
  mobile: z.string().nullable(),
  ysRoleNames: z.string().nullable(),
  businessRole: z.string(),
  businessRoleTitle: z.string(),
  nocobaseUserId: z.string().nullable(),
  nocobaseUserName: z.string().nullable(),
  notifyEnabled: z.boolean(),
  isMock: z.boolean(),
  syncedAt: z.string(),
});

const OrgMembersEnvelopeSchema = z.object({
  rows: z.array(OrgMemberSchema),
  total: z.number(),
  localUsers: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      username: z.string(),
      email: z.string(),
    }),
  ),
});

const OrgSyncResultSchema = z.object({
  source: z.enum(['mock', 'openapi']),
  syncedMembers: z.number(),
  detectedRoles: z.array(z.string()),
  message: z.string(),
});

const UpdateOrgBindingBody = z.object({
  businessRole: z
    .enum(['admin', 'pm', 'sales', 'buyer', 'warehouse', 'mfg', 'finance'])
    .optional(),
  nocobaseUserId: z.string().nullable().optional(),
  notifyEnabled: z.boolean().optional(),
});

const IdParam = z.object({
  id: z.string().min(1),
});

const AnomalyQuery = PagedSearchQuery.extend({
  status: z.string().optional(),
  category: z.enum(['all', 'sync_error', 'data_health']).optional(),
  domainGroup: z.string().optional(),
  unitKey: z.string().optional(),
});

const BatchTriggerBody = z.object({
  scope: z.enum(['all', 'domainGroup', 'autoEnabled', 'units']).default('all'),
  domainGroup: z.string().optional(),
  unitKeys: z.array(z.string().min(1)).optional(),
  mode: z.enum(['incremental', 'full']).optional(),
});

const BatchTriggerResultSchema = z.object({
  scope: z.string(),
  totalRequested: z.number(),
  succeededCount: z.number(),
  failedCount: z.number(),
  skippedCount: z.number(),
  totalFetched: z.number(),
  totalInserted: z.number(),
  totalUpdated: z.number(),
  results: z.array(
    z.object({
      unitKey: z.string(),
      unitTitle: z.string(),
      status: z.enum(['succeeded', 'failed', 'skipped']),
      fetched: z.number(),
      localRows: z.number(),
      message: z.string(),
    }),
  ),
});

const AnomalySchema = z.object({
  id: z.string(),
  fingerprint: z.string(),
  ruleCode: z.string(),
  category: z.enum(['sync_error', 'data_health']),
  severity: z.enum(['high', 'medium', 'low']),
  domainGroup: z.string(),
  unitKey: z.string(),
  unitTitle: z.string(),
  docCode: z.string().nullable(),
  projectCode: z.string().nullable(),
  title: z.string(),
  detail: z.string(),
  upstreamImpact: z.string(),
  downstreamImpact: z.string(),
  ownerRole: z.string(),
  ownerRoleTitle: z.string(),
  ownerName: z.string().nullable(),
  assigneeUserId: z.string().nullable(),
  assigneeUserName: z.string().nullable(),
  notificationStatus: z.enum(['pending', 'sent', 'skipped']),
  notifiedAt: z.string().nullable(),
  status: z.enum(['open', 'resolved']),
  detectedAt: z.string(),
  updatedAt: z.string(),
});

const ValidateBody = z.object({
  unitKey: z.string().optional(),
  autoNotify: z.boolean().optional(),
});

const ValidateResultSchema = z.object({
  checkedUnits: z.number(),
  upsertedAnomalies: z.number(),
  newlyNotified: z.number(),
  totalOpen: z.number(),
});

const NotifyResultSchema = z.object({
  sent: z.boolean(),
  message: z.string(),
});

export const syncApiRoutes: AppApiRouteContribution<Application> =
  defineApiRoutes((app) => {
    const router = new Hono();
    const syncRouter = new Hono<AuthEnv & AuthorizationEnv>();
    const auth = app.container.resolve(authenticationToken);
    const authorization = app.container.resolve(authorizationToken);
    const database = app.container.resolve(databaseManagerToken);
    const notificationService = app.container.has(notificationServiceToken)
      ? app.container.resolve(notificationServiceToken)
      : null;

    syncRouter.use(
      '*',
      auth.required({ scopedKeys: true }),
      authorization.middleware(),
    );

    // ==================== 原有一期端点（保持 100% 向下兼容） ====================

    syncRouter.get(
      '/status',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Get YS sync environment status and mirror counts',
        operationId: 'syncYsGetStatus',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(SyncStatusSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync status', action: 'sync/read' }),
      }),
      async (context) => {
        const contractPolicy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsSalesContracts',
          'read',
          'sync',
        );
        const poPolicy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsPurchaseOrders',
          'read',
          'sync',
        );
        const costPolicy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsCostLedgers',
          'read',
          'sync',
        );
        const conn = database.connection();
        const [contracts, purchaseOrders, costLedgers] = await Promise.all([
          conn
            .repository('syncYsSalesContracts')
            .withPolicy(contractPolicy)
            .count(),
          conn.repository('syncYsPurchaseOrders').withPolicy(poPolicy).count(),
          conn.repository('syncYsCostLedgers').withPolicy(costPolicy).count(),
        ]);
        return context.json({
          data: {
            env: getSyncEnvStatus(),
            summary: { contracts, purchaseOrders, costLedgers },
          },
        });
      },
    );

    syncRouter.get(
      '/watermarks',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List YS sync domain watermarks',
        operationId: 'syncYsListWatermarks',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(SyncWatermarkSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync watermark list', action: 'sync/read' }),
      }),
      apiValidator('query', PagedSearchQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listWatermarks(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.get(
      '/logs',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List YS sync execution logs',
        operationId: 'syncYsListLogs',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: { '200': listResponse(SyncLogSchema), ...apiErrorResponses },
        ...cliRoute({ command: 'sync log list', action: 'sync/read' }),
      }),
      apiValidator('query', SyncLogsQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsLogs',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listSyncLogs(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.get(
      '/contracts',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List mirrored YS sales contracts',
        operationId: 'syncYsListContracts',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(SalesContractSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync contract list', action: 'sync/read' }),
      }),
      apiValidator('query', PagedSearchQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsSalesContracts',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listSalesContracts(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.get(
      '/purchaseOrders',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List mirrored YS purchase orders',
        operationId: 'syncYsListPurchaseOrders',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(PurchaseOrderSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync purchase list', action: 'sync/read' }),
      }),
      apiValidator('query', PagedSearchQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsPurchaseOrders',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listPurchaseOrders(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.get(
      '/costLedgers',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List mirrored YS expense and workhour cost ledgers',
        operationId: 'syncYsListCostLedgers',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(CostLedgerSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync cost list', action: 'sync/read' }),
      }),
      apiValidator('query', PagedSearchQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsCostLedgers',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listCostLedgers(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.post(
      '/trigger',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Trigger YS mirror sync under environment guardrails',
        operationId: 'syncYsTrigger',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(TriggerResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync trigger', action: 'sync/run' }),
      }),
      apiValidator('json', TriggerBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const result = await triggerYsSync(database, {
          domain: body.domain,
          operatorId: session?.user.id ?? 'system',
          idempotencyKey: context.req.header('Idempotency-Key'),
        });
        return context.json({ data: result });
      },
    );

    // ==================== 新增：60条API目录、限速真同步开关与上下游治理 ====================

    syncRouter.get(
      '/catalog',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Get all 60 authorized YonSuite readonly APIs, 6 domain groups, and 28 capability units',
        operationId: 'syncYsGetCatalog',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(CatalogOverviewSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync catalog', action: 'sync/read' }),
      }),
      apiValidator('query', CatalogQuery),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const data = await getYsCatalogOverview(database, q);
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/settings',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Get runtime dev-sync switch and rate-limit settings',
        operationId: 'syncYsGetSettings',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(EffectiveSettingsSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync settings get', action: 'sync/read' }),
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsSettings',
          'read',
          'sync',
        );
        const data = await getYsSyncSettings(database);
        return context.json({ data });
      },
    );

    syncRouter.put(
      '/settings',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Update runtime dev-sync switch and QPS rate-limit settings',
        operationId: 'syncYsUpdateSettings',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(EffectiveSettingsSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync settings update', action: 'sync/run' }),
      }),
      apiValidator('json', UpdateSettingsBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsSettings',
          'update',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await updateYsSyncSettings(database, {
          ...body,
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/units/:unitKey/trigger',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Trigger rate-limited readonly sync for a specific YonSuite capability unit',
        operationId: 'syncYsTriggerUnit',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(UnitTriggerResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync unit-trigger', action: 'sync/run' }),
      }),
      apiValidator('param', UnitTriggerParams),
      apiValidator('json', UnitTriggerBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const { unitKey } = context.req.valid('param');
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await syncYsCapabilityUnit(database, notificationService, {
          unitKey,
          mode: body.mode,
          startTime: body.startTime,
          endTime: body.endTime,
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.patch(
      '/units/:unitKey/config',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Update per-unit auto-sync toggle, interval, visible columns, extra query params, or reset backfill cursor',
        operationId: 'syncYsUpdateUnitConfig',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(UnitConfigResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync unit-config update', action: 'sync/run' }),
      }),
      apiValidator('param', UnitTriggerParams),
      apiValidator('json', UpdateUnitConfigBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsUnitConfigs',
          'update',
          'sync',
        );
        const { unitKey } = context.req.valid('param');
        const body = context.req.valid('json');
        const data = await updateYsUnitConfig(database, unitKey, body);
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/units/:unitKey/fields',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Discover standard and rawPayload fields available for column configuration on a YS unit',
        operationId: 'syncYsGetUnitFields',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(UnitFieldCatalogSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync unit-fields', action: 'sync/read' }),
      }),
      apiValidator('param', UnitTriggerParams),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        const { unitKey } = context.req.valid('param');
        const data = await getYsUnitFieldCatalog(database, unitKey);
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/autoRunDue',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Run one controlled pass over due auto-sync YS capability units immediately',
        operationId: 'syncYsAutoRunDue',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(AutoRunDueResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync auto-run', action: 'sync/run' }),
      }),
      apiValidator('json', AutoRunDueBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await runDueYsAutoSyncUnits(
          database,
          notificationService,
          {
            maxUnitsPerTick: body.maxUnitsPerTick,
            operatorId: session?.user.id ?? 'system',
          },
        );
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/triggerBatch',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Manually trigger rate-limited sequential sync across all units, a domain group, or auto-enabled units',
        operationId: 'syncYsTriggerBatch',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(BatchTriggerResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync batch-trigger', action: 'sync/run' }),
      }),
      apiValidator('json', BatchTriggerBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await triggerYsBatchSync(database, notificationService, {
          scope: body.scope,
          domainGroup: body.domainGroup,
          unitKeys: body.unitKeys,
          mode: body.mode,
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/records',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Query normalized YonSuite readonly synced records across units',
        operationId: 'syncYsListRecords',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(SyncedRecordSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync record list', action: 'sync/read' }),
      }),
      apiValidator('query', RecordsQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listYsSyncedRecords(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.get(
      '/records/export',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Export filtered YonSuite synced records as UTF-8 BOM CSV',
        operationId: 'syncYsExportRecordsCsv',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': {
            description: 'UTF-8 BOM CSV download',
            content: {
              'text/csv': {
                schema: { type: 'string' },
              },
            },
          },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', RecordsExportQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const cols = q.columns
          ? q.columns
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        const result = await exportYsSyncedRecordsCsv(database, policy, {
          domainGroup: q.domainGroup,
          unitKey: q.unitKey,
          projectCode: q.projectCode,
          missingProjectCode: q.missingProjectCode,
          source: q.source,
          filterField: q.filterField,
          filterValue: q.filterValue,
          q: q.q,
          columns: cols,
          maxRows: q.maxRows,
        });
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.exportedCount),
            'X-Total-Matched': String(result.totalMatched),
            'X-Export-Truncated': result.truncated ? '1' : '0',
          },
        });
      },
    );

    syncRouter.get(
      '/anomalies/export',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Export filtered YonSuite anomalies as UTF-8 BOM CSV',
        operationId: 'syncYsExportAnomaliesCsv',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': {
            description: 'UTF-8 BOM CSV download',
            content: { 'text/csv': { schema: { type: 'string' } } },
          },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', AnomaliesExportQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsAnomalies',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await exportYsAnomaliesCsv(database, policy, q);
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.exportedCount),
            'X-Total-Matched': String(result.totalMatched),
            'X-Export-Truncated':
              result.totalMatched > result.exportedCount ? '1' : '0',
          },
        });
      },
    );

    syncRouter.get(
      '/logs/export',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Export filtered YonSuite sync batch logs as UTF-8 BOM CSV',
        operationId: 'syncYsExportLogsCsv',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': {
            description: 'UTF-8 BOM CSV download',
            content: { 'text/csv': { schema: { type: 'string' } } },
          },
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', LogsExportQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsLogs',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await exportYsLogsCsv(database, policy, q);
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.exportedCount),
            'X-Total-Matched': String(result.totalMatched),
            'X-Export-Truncated':
              result.totalMatched > result.exportedCount ? '1' : '0',
          },
        });
      },
    );

    syncRouter.get(
      '/orgMembers',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'List YonSuite synced organization staff, BIP roles, and bound local NocoBase recipients',
        operationId: 'syncYsListOrgMembers',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(OrgMembersEnvelopeSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync org list', action: 'sync/read' }),
      }),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsOrgMembers',
          'read',
          'sync',
        );
        const data = await listYsOrgMembers(database, policy);
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/orgMembers/sync',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Sync YonSuite staff and BIP roles and bind them to local NocoBase users',
        operationId: 'syncYsSyncOrgMembers',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(OrgSyncResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync org sync', action: 'sync/run' }),
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsOrgMembers',
          'create',
          'sync',
        );
        const session = context.get('auth');
        const data = await syncYsOrgAndRoles(database, {
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.patch(
      '/orgMembers/:id',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Update business role responsibility or bound local user for an org member',
        operationId: 'syncYsUpdateOrgMember',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(OrgMemberSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', IdParam),
      apiValidator('json', UpdateOrgBindingBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsOrgMembers',
          'update',
          'sync',
        );
        const { id } = context.req.valid('param');
        const body = context.req.valid('json');
        const data = await updateYsOrgMemberBinding(database, id, body);
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/anomalies',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'List detected YS data anomalies with upstream/downstream impact analysis',
        operationId: 'syncYsListAnomalies',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': listResponse(AnomalySchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync anomaly list', action: 'sync/read' }),
      }),
      apiValidator('query', AnomalyQuery),
      async (context) => {
        const policy = await requireCollectionPolicy(
          context,
          authorization,
          'syncYsAnomalies',
          'read',
          'sync',
        );
        const q = context.req.valid('query');
        const result = await listYsAnomalies(database, policy, q);
        return context.json({
          data: result.rows,
          meta: { page: q.page, pageSize: q.pageSize, total: result.total },
        });
      },
    );

    syncRouter.post(
      '/validate',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Run cross-unit data validation, upstream/downstream analysis, and notify responsible users',
        operationId: 'syncYsValidate',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(ValidateResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync validate', action: 'sync/run' }),
      }),
      apiValidator('json', ValidateBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsAnomalies',
          'create',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await runYsDataValidation(database, notificationService, {
          unitKey: body.unitKey,
          autoNotify: body.autoNotify,
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/anomalies/:id/notify',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Send or resend in-app notification for an anomaly to its responsible person',
        operationId: 'syncYsNotifyAnomaly',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(NotifyResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync anomaly notify', action: 'sync/run' }),
      }),
      apiValidator('param', IdParam),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsAnomalies',
          'update',
          'sync',
        );
        const { id } = context.req.valid('param');
        const data = await notifyAnomalyAssignee(
          database,
          notificationService,
          id,
        );
        return context.json({ data });
      },
    );

    syncRouter.patch(
      '/anomalies/:id/resolve',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Toggle resolved/open status of an anomaly',
        operationId: 'syncYsResolveAnomaly',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(AnomalySchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', IdParam),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsAnomalies',
          'update',
          'sync',
        );
        const { id } = context.req.valid('param');
        const data = await resolveYsAnomaly(database, id);
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/units/batchAutoSync',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Batch enable or disable scheduled auto-sync across all or unfinished units',
        operationId: 'syncYsBatchAutoSync',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(BatchAutoSyncResultSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync units batch-auto', action: 'sync/run' }),
      }),
      apiValidator('json', BatchAutoSyncBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsUnitConfigs',
          'update',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await batchUpdateYsUnitsAutoSync(database, {
          ...body,
          operatorId: session?.user.id ?? 'system',
        });
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/jobs/current',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Get live status of background continuous YS sync job',
        operationId: 'syncYsGetBackgroundJob',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(BackgroundJobSnapshotSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync job status', action: 'sync/read' }),
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'read',
          'sync',
        );
        const data = await getYsBackgroundSyncJobPersisted(database);
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/jobs/start',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Start asynchronous background continuous backfill job that advances until all selected units finish',
        operationId: 'syncYsStartBackgroundJob',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(BackgroundJobSnapshotSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync job start', action: 'sync/run' }),
      }),
      apiValidator('json', StartBackgroundJobBody),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const body = context.req.valid('json');
        const session = context.get('auth');
        const data = await startYsBackgroundSyncJob(
          database,
          notificationService,
          {
            ...body,
            operatorId: session?.user.id ?? 'system',
          },
        );
        return context.json({ data });
      },
    );

    syncRouter.post(
      '/jobs/cancel',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'Gracefully cancel running background continuous YS sync job',
        operationId: 'syncYsCancelBackgroundJob',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(BackgroundJobSnapshotSchema),
          ...apiErrorResponses,
        },
        ...cliRoute({ command: 'sync job cancel', action: 'sync/run' }),
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsWatermarks',
          'create',
          'sync',
        );
        const data = cancelYsBackgroundSyncJob();
        return context.json({ data });
      },
    );

    // ==================== 组合关联分卷导出（销售订单×BOM 等多表联查） ====================
    const parsePresetKey = (raw: string | undefined): JoinExportPresetKey => {
      if (
        raw === 'sales_order_bom' ||
        raw === 'sales_order_project_cost' ||
        raw === 'purchase_order_vendor_cost' ||
        raw === 'production_order_bom'
      ) {
        return raw;
      }
      return 'sales_order_bom';
    };

    syncRouter.get(
      '/join-export/presets',
      describeRoute({
        tags: ['SyncYS'],
        summary: 'List supported multi-table join export presets',
        operationId: 'syncYsJoinExportPresets',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(z.unknown()),
          ...apiErrorResponses,
        },
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        return context.json({ data: listYsJoinExportPresets() });
      },
    );

    syncRouter.post(
      '/join-export/preview',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Estimate matched rows and <50k-row split parts for a multi-table join export',
        operationId: 'syncYsJoinExportPreview',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': dataResponse(z.unknown()),
          ...apiErrorResponses,
        },
      }),
      apiValidator(
        'json',
        z.object({
          preset: z.string(),
          dateFrom: z.string().optional(),
          dateTo: z.string().optional(),
          projectCode: z.string().optional(),
          search: z.string().optional(),
          joinMode: z.enum(['left', 'inner']).optional(),
          partSize: z.number().int().min(1000).max(49000).optional(),
        }),
      ),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        const body = context.req.valid('json');
        const data = await previewYsJoinExport(database, {
          preset: parsePresetKey(body.preset),
          dateFrom: body.dateFrom,
          dateTo: body.dateTo,
          projectCode: body.projectCode,
          search: body.search,
          joinMode: body.joinMode,
          partSize: body.partSize,
        });
        return context.json({ data });
      },
    );

    syncRouter.get(
      '/join-export/download',
      describeRoute({
        tags: ['SyncYS'],
        summary:
          'Download one <50k-row UTF-8 BOM CSV part of a multi-table join export',
        operationId: 'syncYsJoinExportDownload',
        security: [...PERSON_OR_RUN_SECURITY],
        responses: {
          '200': { description: 'UTF-8 BOM CSV file stream' },
          ...apiErrorResponses,
        },
      }),
      async (context) => {
        await requireCollectionPolicy(
          context,
          authorization,
          'syncYsRecords',
          'read',
          'sync',
        );
        const result = await downloadYsJoinExportPartCsv(database, {
          preset: parsePresetKey(context.req.query('preset')),
          dateFrom: context.req.query('dateFrom') || undefined,
          dateTo: context.req.query('dateTo') || undefined,
          projectCode: context.req.query('projectCode') || undefined,
          search: context.req.query('search') || undefined,
          joinMode:
            context.req.query('joinMode') === 'inner' ? 'inner' : 'left',
          partSize: Number(context.req.query('partSize')) || 45_000,
          part: Number(context.req.query('part')) || 1,
        });
        return new Response(result.csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${result.filename}"`,
            'X-Export-Count': String(result.count),
            'X-Total-Rows': String(result.totalRows),
          },
        });
      },
    );

    router.route('/sync', syncRouter);
    return router;
  });

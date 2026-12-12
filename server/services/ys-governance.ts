import { randomUUID } from 'node:crypto';
import type { NotificationService } from '@nocobase/app-plugin-notification/server';
import type {
  DatabaseConnection,
  DatabaseManager,
  RepositoryPolicy,
  RepositoryRecord,
} from '@nocobase/db';
import { scheduleReceivablesRefresh } from './cockpit-receivables.js';
import { scheduleGrossMarginRefresh } from './gross-margin-analytics.js';
import { scheduleMrpCacheRefresh } from './mrp-cache.js';
import {
  getCapabilityUnit,
  getUnitTitleMap,
  listAllAuthorizedApis,
  YS_BUSINESS_ROLE_LABELS,
  YS_CAPABILITY_UNITS,
  YS_DOMAIN_GROUPS,
  type YsAuthorizedApi,
  type YsBusinessRole,
  type YsCapabilityUnit,
} from './ys-catalog.js';
import {
  getYonYouCredentials,
  queryYonYouReadonly,
} from './ys-openapi-client.js';

export const YS_ANOMALY_NOTIFICATION_KIND = 'sync.ys.anomaly';

export type YsAnomalyCategory = 'sync_error' | 'data_health';

const SYNC_ERROR_RULE_CODES = new Set([
  'auth_or_api_error',
  'row_sync_skipped',
  'page_sync_skipped',
]);

export function classifyAnomalyCategory(ruleCode: string): YsAnomalyCategory {
  return SYNC_ERROR_RULE_CODES.has(ruleCode) ? 'sync_error' : 'data_health';
}

export interface YsSyncSettingsRow extends RepositoryRecord {
  id: string;
  devOpenApiEnabled: boolean | number;
  syncSource: 'mock' | 'openapi';
  qpsLimit: number;
  maxPagesPerRun: number;
  pageSize: number;
  autoNotifyOnAnomaly: boolean | number;
  autoSyncEnabled: boolean | number;
  defaultIntervalMinutes: number;
  updatedBy: string | null;
  updatedAt: Date | string;
}

export interface YsUnitConfigRow extends RepositoryRecord {
  id: string;
  autoSyncEnabled: boolean | number;
  intervalMinutes: number;
  backfillNextPage: number;
  backfillDone: boolean | number;
  backfillStartedAt: string | null;
  remoteTotal: number | null;
  visibleColumns: string | null;
  extraParams: string | null;
  lastRunMessage: string | null;
  lastRunAt: Date | string | null;
  nextRunAt: Date | string | null;
  updatedAt: Date | string;
}

export interface YsRecordRow extends RepositoryRecord {
  id: string;
  domainGroup: string;
  unitKey: string;
  rowUid: string;
  docId: string | null;
  lineId: string | null;
  docCode: string;
  docDate: string | null;
  pubts: string | null;
  status: string | null;
  orgName: string | null;
  partnerName: string | null;
  projectCode: string | null;
  ownerName: string | null;
  materialCode: string | null;
  materialName: string | null;
  qty: number | string;
  amount: number | string;
  isMock: boolean | number;
  rawPayload: string | null;
  syncedAt: Date | string;
}

export interface YsOrgMemberRow extends RepositoryRecord {
  id: string;
  ysMemberKey: string;
  staffCode: string | null;
  name: string;
  deptName: string | null;
  orgName: string | null;
  email: string | null;
  mobile: string | null;
  ysRoleNames: string | null;
  businessRole: YsBusinessRole;
  nocobaseUserId: string | null;
  nocobaseUserName: string | null;
  notifyEnabled: boolean | number;
  isMock: boolean | number;
  syncedAt: Date | string;
}

export interface YsAnomalyRow extends RepositoryRecord {
  id: string;
  fingerprint: string;
  ruleCode: string;
  severity: 'high' | 'medium' | 'low';
  domainGroup: string;
  unitKey: string;
  unitTitle: string;
  docCode: string | null;
  projectCode: string | null;
  title: string;
  detail: string;
  upstreamImpact: string;
  downstreamImpact: string;
  ownerRole: YsBusinessRole;
  ownerName: string | null;
  assigneeUserId: string | null;
  assigneeUserName: string | null;
  notificationStatus: 'pending' | 'sent' | 'skipped';
  notifiedAt: Date | string | null;
  status: 'open' | 'resolved';
  detectedAt: Date | string;
  updatedAt: Date | string;
}

interface WatermarkRecord extends RepositoryRecord {
  id: string;
  domain: string;
  domainTitle: string;
  syncMode: string;
  cursor: string | null;
  lastSyncedAt: Date | string | null;
  status: string;
  recordCount: number;
  lastError: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface SyncLogRecord extends RepositoryRecord {
  id: string;
  batchNo: string;
  domain: string;
  mode: string;
  idempotencyKey: string;
  recordCount: number;
  durationMs: number;
  status: string;
  message: string | null;
  operatorId: string | null;
  createdAt: Date | string;
}

interface LocalUserRecord extends RepositoryRecord {
  id: string;
  name?: string | null;
  username?: string | null;
  email?: string | null;
  kind?: string;
  disabledAt?: Date | string | null;
  deletedAt?: Date | string | null;
}

const runningUnits = new Set<string>();

function toIso(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? String(val) : d.toISOString();
}

function toBool(val: boolean | number | null | undefined): boolean {
  return val === true || val === 1;
}

function toNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function unwrapYsText(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const langKey of [
      'zh_CN',
      'zh_TW',
      'en_US',
      'name',
      'title',
      'code',
    ]) {
      const lv = o[langKey];
      if (typeof lv === 'string' && lv.trim() !== '') return lv.trim();
    }
  }
  return '';
}

function pickFirstString(
  obj: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const k of keys) {
    const text = unwrapYsText(obj[k]);
    if (text !== '') return text;
  }
  return '';
}

function pickFirstNumber(
  obj: Record<string, unknown>,
  keys: readonly string[],
): number {
  for (const k of keys) {
    const v = obj[k];
    if (v !== null && v !== undefined && v !== '') {
      const n = toNum(v);
      if (n !== 0) return n;
    }
  }
  return 0;
}

function formatNowYmdHms(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function shiftMinutes(ymdHms: string, deltaMinutes: number): string {
  const normalized = ymdHms.trim().replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return ymdHms;
  return formatNowYmdHms(new Date(d.getTime() + deltaMinutes * 60_000));
}

export interface EffectiveYsSettings {
  readonly devOpenApiEnabled: boolean;
  readonly syncSource: 'mock' | 'openapi';
  readonly effectiveSource: 'mock' | 'openapi';
  readonly qpsLimit: number;
  readonly maxPagesPerRun: number;
  readonly pageSize: number;
  readonly autoNotifyOnAnomaly: boolean;
  readonly autoSyncEnabled: boolean;
  readonly defaultIntervalMinutes: number;
  readonly nodeEnv: string;
  readonly credentialsConfigured: boolean;
  readonly baseUrl: string;
  readonly tenantId: string;
  readonly guardReason: string;
  readonly updatedAt: string;
}

function clampIntervalMinutes(val: number | undefined, fallback = 60): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(10_080, Math.max(5, Math.floor(n)));
}

function parseVisibleColumns(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const cleaned = parsed.filter(
        (x): x is string => typeof x === 'string' && x.trim().length > 0,
      );
      return cleaned.length > 0 ? cleaned : null;
    }
  } catch {
    // ignore invalid json
  }
  return null;
}

function parseExtraParams(
  raw: string | null | undefined,
): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore invalid json
  }
  return null;
}

export async function getYsSyncSettings(
  database: DatabaseManager,
): Promise<EffectiveYsSettings> {
  const conn = database.connection();
  const repo = conn.repository<YsSyncSettingsRow>('syncYsSettings');
  const creds = getYonYouCredentials();
  const nodeEnv = process.env.NODE_ENV || 'development';

  let row = await repo.findOne({ filter: { id: 'default' } });
  if (!row) {
    const defaultDevAllow = process.env.YS_DEV_ALLOW_OPENAPI === 'true';
    const defaultQps = Math.min(
      5,
      Math.max(1, Number(process.env.YS_SYNC_QPS_LIMIT ?? '2') || 2),
    );
    const defaultMaxPages = Math.min(
      50,
      Math.max(1, Number(process.env.YS_SYNC_MAX_PAGES ?? '3') || 3),
    );
    const initialSource: 'mock' | 'openapi' =
      defaultDevAllow && creds.configured ? 'openapi' : 'mock';
    const now = new Date();
    const initial: YsSyncSettingsRow = {
      id: 'default',
      devOpenApiEnabled: defaultDevAllow,
      syncSource: initialSource,
      qpsLimit: defaultQps,
      maxPagesPerRun: defaultMaxPages,
      pageSize: 50,
      autoNotifyOnAnomaly: true,
      autoSyncEnabled: false,
      defaultIntervalMinutes: 60,
      updatedBy: null,
      updatedAt: now,
    };
    await repo.createOne({ values: initial });
    row = initial;
  }

  const devOpenApiEnabled = toBool(row.devOpenApiEnabled);
  const autoNotifyOnAnomaly = toBool(row.autoNotifyOnAnomaly);
  const autoSyncEnabled = toBool(row.autoSyncEnabled);
  const defaultIntervalMinutes = clampIntervalMinutes(
    row.defaultIntervalMinutes,
    60,
  );
  const syncSource: 'mock' | 'openapi' =
    row.syncSource === 'openapi' ? 'openapi' : 'mock';

  const canUseOpenApi =
    syncSource === 'openapi' &&
    creds.configured &&
    (nodeEnv === 'production' || devOpenApiEnabled);

  const effectiveSource: 'mock' | 'openapi' = canUseOpenApi
    ? 'openapi'
    : 'mock';

  let guardReason: string;
  if (effectiveSource === 'openapi') {
    guardReason = `已启用受控只读真同步（限流 ${row.qpsLimit} req/s，单次最多 ${row.maxPagesPerRun} 页 × ${row.pageSize} 条，写操作路径硬阻断生效中）。`;
  } else if (syncSource === 'mock') {
    guardReason =
      '当前数据源设为本地 Mock 样本模式；如需拉取用友真实数据，请将数据源切为 YonSuite OpenAPI 并开启开发期真同步开关。';
  } else if (!creds.configured) {
    guardReason =
      '服务端 .env 尚未检测到 YONYOU_APP_KEY / YONYOU_APP_SECRET，已自动回退至安全 Mock 模式。';
  } else {
    guardReason =
      '开发期真同步开关（devOpenApiEnabled）处于关闭保护状态，已自动回退至本地 Mock 模式。';
  }

  return {
    devOpenApiEnabled,
    syncSource,
    effectiveSource,
    qpsLimit: row.qpsLimit,
    maxPagesPerRun: row.maxPagesPerRun,
    pageSize: row.pageSize,
    autoNotifyOnAnomaly,
    autoSyncEnabled,
    defaultIntervalMinutes,
    nodeEnv,
    credentialsConfigured: creds.configured,
    baseUrl: creds.baseUrl,
    tenantId: creds.tenantId,
    guardReason,
    updatedAt: toIso(row.updatedAt) ?? new Date().toISOString(),
  };
}

export async function updateYsSyncSettings(
  database: DatabaseManager,
  input: {
    readonly devOpenApiEnabled?: boolean;
    readonly syncSource?: 'mock' | 'openapi';
    readonly qpsLimit?: number;
    readonly maxPagesPerRun?: number;
    readonly pageSize?: number;
    readonly autoNotifyOnAnomaly?: boolean;
    readonly autoSyncEnabled?: boolean;
    readonly defaultIntervalMinutes?: number;
    readonly operatorId: string;
  },
): Promise<EffectiveYsSettings> {
  const current = await getYsSyncSettings(database);
  const conn = database.connection();
  const repo = conn.repository<YsSyncSettingsRow>('syncYsSettings');

  await repo.updateOne({
    filter: { id: 'default' },
    values: {
      devOpenApiEnabled: input.devOpenApiEnabled ?? current.devOpenApiEnabled,
      syncSource: input.syncSource ?? current.syncSource,
      qpsLimit: Math.min(5, Math.max(1, input.qpsLimit ?? current.qpsLimit)),
      maxPagesPerRun: Math.min(
        50,
        Math.max(1, input.maxPagesPerRun ?? current.maxPagesPerRun),
      ),
      pageSize: Math.min(200, Math.max(10, input.pageSize ?? current.pageSize)),
      autoNotifyOnAnomaly:
        input.autoNotifyOnAnomaly ?? current.autoNotifyOnAnomaly,
      autoSyncEnabled: input.autoSyncEnabled ?? current.autoSyncEnabled,
      defaultIntervalMinutes: clampIntervalMinutes(
        input.defaultIntervalMinutes ?? current.defaultIntervalMinutes,
        60,
      ),
      updatedBy: input.operatorId,
      updatedAt: new Date(),
    },
  });

  return getYsSyncSettings(database);
}

async function ensureUnitConfig(
  conn: DatabaseConnection,
  unitKey: string,
  defaultIntervalMinutes = 60,
): Promise<YsUnitConfigRow> {
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const existing = await cfgRepo.findOne({ filter: { id: unitKey } });
  if (existing) return existing;
  const now = new Date();
  const created: YsUnitConfigRow = {
    id: unitKey,
    autoSyncEnabled: false,
    intervalMinutes: clampIntervalMinutes(defaultIntervalMinutes, 60),
    backfillNextPage: 1,
    backfillDone: false,
    backfillStartedAt: null,
    remoteTotal: null,
    visibleColumns: null,
    extraParams: null,
    lastRunMessage: null,
    lastRunAt: null,
    nextRunAt: null,
    updatedAt: now,
  };
  await cfgRepo.createOne({ values: created });
  return created;
}

export async function updateYsUnitConfig(
  database: DatabaseManager,
  unitKey: string,
  input: {
    readonly autoSyncEnabled?: boolean;
    readonly intervalMinutes?: number;
    readonly visibleColumns?: readonly string[] | null;
    readonly extraParams?: Record<string, unknown> | null;
    readonly resetBackfill?: boolean;
    readonly purgeLocalRows?: boolean;
  },
) {
  const unit = getCapabilityUnit(unitKey);
  if (!unit) {
    throw new Error(`未注册的 YonSuite 业务能力单元: ${unitKey}`);
  }
  const settings = await getYsSyncSettings(database);
  const conn = database.connection();
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const wmRepo = conn.repository<WatermarkRecord>('syncYsWatermarks');
  const current = await ensureUnitConfig(
    conn,
    unitKey,
    settings.defaultIntervalMinutes,
  );

  const now = new Date();
  const nextAuto =
    input.autoSyncEnabled === undefined
      ? toBool(current.autoSyncEnabled)
      : input.autoSyncEnabled;
  const nextInterval = clampIntervalMinutes(
    input.intervalMinutes ?? current.intervalMinutes,
    settings.defaultIntervalMinutes,
  );

  const shouldReset = Boolean(input.resetBackfill || input.purgeLocalRows);
  const nextBackfillPage = shouldReset
    ? 1
    : Math.max(1, current.backfillNextPage || 1);
  const nextBackfillDone = shouldReset ? false : toBool(current.backfillDone);
  const nextBackfillStartedAt = shouldReset ? null : current.backfillStartedAt;

  let nextRunAt: Date | null = current.nextRunAt
    ? new Date(current.nextRunAt)
    : null;
  if (!nextAuto) {
    nextRunAt = null;
  } else if (input.resetBackfill || !nextBackfillDone || !current.lastRunAt) {
    nextRunAt = now;
  } else if (
    !toBool(current.autoSyncEnabled) ||
    input.intervalMinutes !== undefined ||
    !nextRunAt ||
    Number.isNaN(nextRunAt.getTime())
  ) {
    const baseMs = new Date(current.lastRunAt).getTime();
    nextRunAt = Number.isNaN(baseMs)
      ? now
      : new Date(baseMs + nextInterval * 60_000);
  }

  let visibleColumnsText = current.visibleColumns;
  if (input.visibleColumns !== undefined) {
    visibleColumnsText =
      input.visibleColumns && input.visibleColumns.length > 0
        ? JSON.stringify(Array.from(new Set(input.visibleColumns)))
        : null;
  }

  let extraParamsText = current.extraParams;
  if (input.extraParams !== undefined) {
    extraParamsText =
      input.extraParams && Object.keys(input.extraParams).length > 0
        ? JSON.stringify(input.extraParams)
        : null;
  }

  await cfgRepo.updateOne({
    filter: { id: unitKey },
    values: {
      autoSyncEnabled: nextAuto,
      intervalMinutes: nextInterval,
      backfillNextPage: nextBackfillPage,
      backfillDone: nextBackfillDone,
      backfillStartedAt: nextBackfillStartedAt,
      remoteTotal: input.purgeLocalRows ? null : current.remoteTotal,
      visibleColumns: visibleColumnsText,
      extraParams: extraParamsText,
      lastRunMessage: input.purgeLocalRows
        ? '已清理旧快照并重置回填断点，下次同步将从第 1 页完整重拉'
        : input.resetBackfill
          ? '已重置回填断点，下次同步将从第 1 页重新拉取'
          : current.lastRunMessage,
      nextRunAt,
      updatedAt: now,
    },
  });

  if (input.purgeLocalRows) {
    const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
    await recRepo.deleteMany({ filter: { unitKey } });
  }

  if (shouldReset) {
    const existingWm = await wmRepo.findOne({ filter: { domain: unitKey } });
    if (existingWm) {
      await wmRepo.updateOne({
        filter: { id: existingWm.id },
        values: {
          cursor: null,
          ...(input.purgeLocalRows ? { recordCount: 0 } : {}),
          updatedAt: now,
        },
      });
    }
  }

  const updated = (await cfgRepo.findOne({ filter: { id: unitKey } }))!;
  return {
    unitKey: updated.id,
    autoSyncEnabled: toBool(updated.autoSyncEnabled),
    intervalMinutes: updated.intervalMinutes,
    backfillNextPage: updated.backfillNextPage,
    backfillDone: toBool(updated.backfillDone),
    remoteTotal: updated.remoteTotal ?? null,
    visibleColumns: parseVisibleColumns(updated.visibleColumns),
    extraParams: parseExtraParams(updated.extraParams),
    lastRunMessage: updated.lastRunMessage ?? null,
    lastRunAt: toIso(updated.lastRunAt),
    nextRunAt: toIso(updated.nextRunAt),
    updatedAt: toIso(updated.updatedAt) ?? now.toISOString(),
  };
}

export async function getActiveLocalUsers(conn: DatabaseConnection): Promise<
  readonly {
    id: string;
    displayName: string;
    username: string;
    email: string;
  }[]
> {
  const usersRepo = conn.repository<LocalUserRecord>('user');
  const all = await usersRepo.findMany({ limit: 200 });
  return all
    .filter(
      (u) => !u.deletedAt && !u.disabledAt && (u.kind ?? 'person') === 'person',
    )
    .map((u) => ({
      id: u.id,
      displayName: (u.name || u.username || u.email || u.id).trim(),
      username: (u.username || '').trim(),
      email: (u.email || '').trim(),
    }));
}

export async function getYsCatalogOverview(
  database: DatabaseManager,
  query?: { readonly domainGroup?: string; readonly q?: string },
) {
  const settings = await getYsSyncSettings(database);
  const conn = database.connection();
  const wmRepo = conn.repository<WatermarkRecord>('syncYsWatermarks');
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const anomalyRepo = conn.repository<YsAnomalyRow>('syncYsAnomalies');
  const orgRepo = conn.repository<YsOrgMemberRow>('syncYsOrgMembers');

  const [watermarks, unitConfigs, openAnomaliesList, orgMembersCount] =
    await Promise.all([
      wmRepo.findMany({ limit: 200 }),
      cfgRepo.findMany({ limit: 200 }),
      anomalyRepo.findMany({ filter: { status: 'open' }, limit: 500 }),
      orgRepo.count(),
    ]);

  const wmMap = new Map(watermarks.map((w) => [w.domain, w]));
  const cfgMap = new Map(unitConfigs.map((c) => [c.id, c]));
  const anomalyCountByUnit = new Map<string, number>();
  const syncErrorCountByUnit = new Map<string, number>();
  const healthIssueCountByUnit = new Map<string, number>();
  let totalOpenSyncErrors = 0;
  let totalOpenDataHealthIssues = 0;

  for (const a of openAnomaliesList) {
    anomalyCountByUnit.set(
      a.unitKey,
      (anomalyCountByUnit.get(a.unitKey) ?? 0) + 1,
    );
    if (classifyAnomalyCategory(a.ruleCode) === 'sync_error') {
      totalOpenSyncErrors += 1;
      syncErrorCountByUnit.set(
        a.unitKey,
        (syncErrorCountByUnit.get(a.unitKey) ?? 0) + 1,
      );
    } else {
      totalOpenDataHealthIssues += 1;
      healthIssueCountByUnit.set(
        a.unitKey,
        (healthIssueCountByUnit.get(a.unitKey) ?? 0) + 1,
      );
    }
  }

  const unitCounts = await Promise.all(
    YS_CAPABILITY_UNITS.map(async (u) => ({
      unitKey: u.unitKey,
      count: await recRepo.count({ filter: { unitKey: u.unitKey } }),
    })),
  );
  const countMap = new Map(unitCounts.map((c) => [c.unitKey, c.count]));
  const titleMap = getUnitTitleMap();

  const keyword = query?.q?.trim().toLowerCase() ?? '';
  const groupFilter = query?.domainGroup?.trim() || '';

  const allEnrichedUnits = YS_CAPABILITY_UNITS.map((u) => {
    const wm = wmMap.get(u.unitKey);
    const cfg = cfgMap.get(u.unitKey);
    const localRows = countMap.get(u.unitKey) ?? 0;
    const backfillDone = cfg ? toBool(cfg.backfillDone) : false;
    const backfillNextPage = cfg ? Math.max(1, cfg.backfillNextPage || 1) : 1;
    const syncPhase: 'idle' | 'backfilling' | 'incremental' = backfillDone
      ? 'incremental'
      : backfillNextPage > 1 || localRows > 0
        ? 'backfilling'
        : 'idle';
    return {
      unitKey: u.unitKey,
      title: u.title,
      domainGroup: u.domainGroup,
      erpModule: u.erpModule,
      businessPurpose: u.businessPurpose,
      ownerRole: u.ownerRole,
      ownerRoleTitle: u.ownerRoleTitle,
      requireProjectCode: u.requireProjectCode,
      extraParamsHint: u.extraParamsHint ?? null,
      apiCount: u.apis.length,
      apis: u.apis,
      upstreamUnits: u.upstreamUnits.map((k) => ({
        unitKey: k,
        title: titleMap.get(k) ?? k,
      })),
      downstreamUnits: u.downstreamUnits.map((k) => ({
        unitKey: k,
        title: titleMap.get(k) ?? k,
      })),
      localRows,
      remoteTotal: cfg?.remoteTotal ?? null,
      syncMode: wm?.syncMode ?? 'idle',
      syncPhase,
      cursor: wm?.cursor ?? null,
      lastSyncedAt: toIso(wm?.lastSyncedAt),
      status: runningUnits.has(u.unitKey) ? 'running' : (wm?.status ?? 'idle'),
      lastError: wm?.lastError ?? null,
      openAnomalies: anomalyCountByUnit.get(u.unitKey) ?? 0,
      openSyncErrors: syncErrorCountByUnit.get(u.unitKey) ?? 0,
      openDataHealthIssues: healthIssueCountByUnit.get(u.unitKey) ?? 0,
      autoSyncEnabled: cfg ? toBool(cfg.autoSyncEnabled) : false,
      intervalMinutes: cfg
        ? clampIntervalMinutes(
            cfg.intervalMinutes,
            settings.defaultIntervalMinutes,
          )
        : settings.defaultIntervalMinutes,
      backfillNextPage,
      backfillDone,
      visibleColumns: parseVisibleColumns(cfg?.visibleColumns),
      extraParams: parseExtraParams(cfg?.extraParams),
      lastRunMessage: cfg?.lastRunMessage ?? null,
      lastRunAt: toIso(cfg?.lastRunAt),
      nextRunAt: toIso(cfg?.nextRunAt),
    };
  });

  const units = allEnrichedUnits.filter((u) => {
    if (groupFilter && groupFilter !== 'all' && u.domainGroup !== groupFilter) {
      return false;
    }
    if (!keyword) return true;
    return (
      u.title.toLowerCase().includes(keyword) ||
      u.unitKey.toLowerCase().includes(keyword) ||
      u.erpModule.toLowerCase().includes(keyword) ||
      u.businessPurpose.toLowerCase().includes(keyword) ||
      u.apis.some(
        (a) =>
          a.name.toLowerCase().includes(keyword) ||
          a.gatewayPath.toLowerCase().includes(keyword),
      )
    );
  });

  const allApis = listAllAuthorizedApis().filter((a) => {
    if (groupFilter && groupFilter !== 'all' && a.domainGroup !== groupFilter) {
      return false;
    }
    if (!keyword) return true;
    return (
      a.name.toLowerCase().includes(keyword) ||
      a.gatewayPath.toLowerCase().includes(keyword) ||
      a.categoryPath.toLowerCase().includes(keyword) ||
      a.unitTitle.toLowerCase().includes(keyword) ||
      a.businessPurpose.toLowerCase().includes(keyword)
    );
  });

  const domainGroups = YS_DOMAIN_GROUPS.map((g) => {
    const groupUnits = YS_CAPABILITY_UNITS.filter(
      (u) => u.domainGroup === g.key,
    );
    const apiCount = groupUnits.reduce((sum, u) => sum + u.apis.length, 0);
    const localRows = groupUnits.reduce(
      (sum, u) => sum + (countMap.get(u.unitKey) ?? 0),
      0,
    );
    const openAnomalies = groupUnits.reduce(
      (sum, u) => sum + (anomalyCountByUnit.get(u.unitKey) ?? 0),
      0,
    );
    const openSyncErrors = groupUnits.reduce(
      (sum, u) => sum + (syncErrorCountByUnit.get(u.unitKey) ?? 0),
      0,
    );
    const openDataHealthIssues = groupUnits.reduce(
      (sum, u) => sum + (healthIssueCountByUnit.get(u.unitKey) ?? 0),
      0,
    );
    return {
      key: g.key,
      title: g.title,
      subtitle: g.subtitle,
      defaultRole: g.defaultRole,
      defaultRoleTitle: YS_BUSINESS_ROLE_LABELS[g.defaultRole],
      unitCount: groupUnits.length,
      apiCount,
      localRows,
      openAnomalies,
      openSyncErrors,
      openDataHealthIssues,
    };
  });

  const totalLocalRows = Array.from(countMap.values()).reduce(
    (a, b) => a + b,
    0,
  );
  const syncedUnits = Array.from(countMap.values()).filter((c) => c > 0).length;
  const autoSyncEnabledUnits = allEnrichedUnits.filter(
    (u) => u.autoSyncEnabled,
  ).length;

  return {
    settings,
    totals: {
      totalAuthorizedApis: listAllAuthorizedApis().length,
      totalUnits: YS_CAPABILITY_UNITS.length,
      syncedUnits,
      totalLocalRows,
      openAnomalies: openAnomaliesList.length,
      openSyncErrors: totalOpenSyncErrors,
      openDataHealthIssues: totalOpenDataHealthIssues,
      orgMembersCount,
      autoSyncEnabledUnits,
    },
    domainGroups,
    units,
    apis: allApis,
  };
}

function flattenResponseRecords(data: unknown): {
  records: Record<string, unknown>[];
  remoteTotal: number;
  remotePageSize: number;
} {
  if (!data) return { records: [], remoteTotal: 0, remotePageSize: 0 };

  const collectTree = (items: unknown[]): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    const walk = (arr: unknown[]) => {
      for (const item of arr) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          const { children, ...rest } = rec;
          out.push(rest);
          if (Array.isArray(children) && children.length > 0) {
            walk(children);
          }
        }
      }
    };
    walk(items);
    return out;
  };

  if (Array.isArray(data)) {
    const flat = collectTree(data);
    // 裸数组返回（如客户档案、现存量、科目列表）不含远端总量，remoteTotal 留 0 避免第 1 页误判完结
    return { records: flat, remoteTotal: 0, remotePageSize: 0 };
  }

  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const candidate =
      obj.recordList ?? obj.list ?? obj.data ?? obj.rows ?? obj.content;
    if (Array.isArray(candidate)) {
      const flat = collectTree(candidate);
      const total = toNum(obj.recordCount) || toNum(obj.total) || flat.length;
      const remotePageSize = toNum(obj.pageSize) || 0;
      return { records: flat, remoteTotal: total, remotePageSize };
    }
  }

  return { records: [], remoteTotal: 0, remotePageSize: 0 };
}

interface NormalizedYsRowInput {
  domainGroup: string;
  unitKey: string;
  rowUid: string;
  docId: string | null;
  lineId: string | null;
  docCode: string;
  docDate: string | null;
  pubts: string | null;
  status: string | null;
  orgName: string | null;
  partnerName: string | null;
  projectCode: string | null;
  ownerName: string | null;
  materialCode: string | null;
  materialName: string | null;
  qty: number;
  amount: number;
  isMock: boolean;
  rawPayload: string | null;
  syncedAt: Date;
}

function normalizeUnitDocuments(
  unit: YsCapabilityUnit,
  docs: readonly Record<string, unknown>[],
  isMock: boolean,
  syncedAt: Date,
): { rows: NormalizedYsRowInput[]; maxPubts: string } {
  const out: NormalizedYsRowInput[] = [];
  let maxPubts = '';
  const m = unit.mapping;

  for (let dIdx = 0; dIdx < docs.length; dIdx += 1) {
    const rawDoc = docs[dIdx];
    if (!rawDoc) continue;
    // 兼容用友总账凭证等 { header: {...}, body: [...] } 嵌套结构
    const doc: Record<string, unknown> =
      rawDoc.header &&
      typeof rawDoc.header === 'object' &&
      !Array.isArray(rawDoc.header)
        ? {
            ...(rawDoc.header as Record<string, unknown>),
            ...('body' in rawDoc ? { body: rawDoc.body } : {}),
          }
        : rawDoc;
    const docId =
      pickFirstString(doc, m.docIdKeys) ||
      pickFirstString(doc, m.docCodeKeys) ||
      `${unit.unitKey}-${dIdx + 1}`;
    const docCode = pickFirstString(doc, m.docCodeKeys) || docId;
    const docDate = pickFirstString(doc, m.docDateKeys).slice(0, 19) || null;
    const pubts = pickFirstString(doc, m.pubtsKeys).slice(0, 19) || docDate;
    if (pubts && pubts > maxPubts) maxPubts = pubts;

    const headStatus = pickFirstString(doc, m.statusKeys) || null;
    const headOrg = pickFirstString(doc, m.orgKeys) || null;
    const headPartner = pickFirstString(doc, m.partnerKeys) || null;
    const headProject = pickFirstString(doc, m.projectKeys) || null;
    const headOwner = pickFirstString(doc, m.ownerKeys) || null;

    let lines: Record<string, unknown>[] = [];
    for (const k of m.detailListKeys) {
      const candidate = doc[k];
      if (Array.isArray(candidate) && candidate.length > 0) {
        lines = candidate.filter(
          (x): x is Record<string, unknown> =>
            Boolean(x) && typeof x === 'object',
        );
        break;
      }
    }

    const isNested = lines.length > 0;
    if (!isNested) {
      lines = [doc];
    }

    for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
      const line = lines[lIdx];
      if (!line) continue;
      const lineId =
        pickFirstString(line, m.lineIdKeys) || `${docId}-L${lIdx + 1}`;
      const rowUid =
        lineId === docId ? `${docId}::L${lIdx + 1}` : `${docId}::${lineId}`;
      const projectCode =
        pickFirstString(line, m.projectKeys) || headProject || null;
      const ownerName = pickFirstString(line, m.ownerKeys) || headOwner || null;
      const materialCode =
        pickFirstString(line, m.materialCodeKeys) ||
        pickFirstString(doc, m.materialCodeKeys) ||
        null;
      const materialName =
        pickFirstString(line, m.materialNameKeys) ||
        pickFirstString(doc, m.materialNameKeys) ||
        null;
      const qty =
        pickFirstNumber(line, m.qtyKeys) || pickFirstNumber(doc, m.qtyKeys);
      const amount =
        pickFirstNumber(line, m.amountKeys) ||
        pickFirstNumber(doc, m.amountKeys);

      out.push({
        domainGroup: unit.domainGroup,
        unitKey: unit.unitKey,
        rowUid: rowUid.slice(0, 155),
        docId: docId.slice(0, 120),
        lineId: lineId.slice(0, 120),
        docCode: docCode.slice(0, 120),
        docDate,
        pubts,
        status: headStatus ? headStatus.slice(0, 60) : null,
        orgName: headOrg ? headOrg.slice(0, 190) : null,
        partnerName: headPartner ? headPartner.slice(0, 190) : null,
        projectCode: projectCode ? projectCode.slice(0, 120) : null,
        ownerName: ownerName ? ownerName.slice(0, 95) : null,
        materialCode: materialCode ? materialCode.slice(0, 120) : null,
        materialName: materialName ? materialName.slice(0, 245) : null,
        qty,
        amount,
        isMock,
        rawPayload: JSON.stringify(isNested ? { head: doc, line } : doc).slice(
          0,
          12_000,
        ),
        syncedAt,
      });
    }
  }

  return { rows: out, maxPubts };
}

function buildMockDocsForUnit(
  unit: YsCapabilityUnit,
): Record<string, unknown>[] {
  const nowStr = formatNowYmdHms();
  const today = nowStr.slice(0, 10);

  if (unit.unitKey === 'master_project') {
    return [
      {
        id: 'MOCK-PRJ-01',
        code: 'IMX2610ZJTW-418Kwh',
        name: '天能418Kwh工商储能消防项目 [Mock]',
        pubts: nowStr,
        statusName: '进行中',
        org_name: '上海铁人消防成套设备有限公司',
        principal_name: '张卫超',
        amount: 1250000,
      },
      {
        id: 'MOCK-PRJ-02',
        code: 'IMX2610CHS-MLN2',
        name: '马来西亚N2总包消防二期 [Mock]',
        pubts: nowStr,
        statusName: '立项',
        org_name: '上海铁人消防成套设备有限公司',
        principal_name: '刘先龙',
        amount: 3800000,
      },
    ];
  }

  if (unit.unitKey === 'scm_purchase_order') {
    return [
      {
        id: 'MOCK-PO-01',
        code: 'PO-MOCK-202612-001',
        vouchdate: today,
        pubts: nowStr,
        statusName: '已审核',
        org_name: '上海铁人采购中心',
        vendor_name: '浙江高压阀门制造厂(样本)',
        purchaseOrders_project_code: 'IMX2610ZJTW-418Kwh',
        creatorName: '李采购',
        product_cCode: 'WL-FM-160',
        product_cName: '高压不锈钢信号蝶阀 DN150',
        qty: 24,
        listOriSum: 44400,
      },
      {
        // 故意留空项目编码用于验证上下游校验与通知
        id: 'MOCK-PO-02',
        code: 'PO-MOCK-202612-NOPRJ',
        vouchdate: today,
        pubts: nowStr,
        statusName: '已审核',
        org_name: '上海铁人采购中心',
        vendor_name: '江苏PLC电气集成商(样本)',
        purchaseOrders_project_code: '',
        creatorName: '李采购',
        product_cCode: 'WL-PLC-09',
        product_cName: '冗余PLC主控模块',
        qty: 4,
        listOriSum: 112000,
      },
    ];
  }

  if (unit.unitKey === 'scm_material_out') {
    return [
      {
        id: 'MOCK-MO-01',
        code: 'CK-MOCK-202612-001',
        vouchdate: today,
        pubts: nowStr,
        status: '已出库',
        org_name: '上海铁人总仓',
        department_name: '电气装配一车间',
        project_code: 'IMX2610ZJTW-418Kwh',
        operatorName: '王仓管',
        product_cCode: 'WL-FM-160',
        product_cName: '高压不锈钢信号蝶阀 DN150',
        qty: 16,
        natMoney: 29600,
      },
    ];
  }

  return [
    {
      id: `MOCK-${unit.unitKey}-01`,
      code: `${unit.unitKey.toUpperCase().slice(0, 10)}-202612-01`,
      vouchdate: today,
      pubts: nowStr,
      statusName: '正常 [Mock]',
      org_name: '上海铁人消防成套设备有限公司',
      customerName: '示范关联单位(样本)',
      project_code: unit.requireProjectCode ? 'IMX2610ZJTW-418Kwh' : '',
      creatorName: '张卫超',
      productCode: `MAT-${unit.unitKey.slice(0, 4).toUpperCase()}`,
      productName: `${unit.title}示范明细项`,
      qty: 2,
      amount: 68000,
    },
  ];
}

interface SkippedSyncRow {
  readonly rowUid: string;
  readonly docId: string | null;
  readonly docCode: string;
  readonly lineId: string | null;
  readonly error: string;
  readonly rawSnippet: string;
}

async function upsertNormalizedRows(
  conn: DatabaseConnection,
  unitKey: string,
  rows: readonly NormalizedYsRowInput[],
): Promise<{
  inserted: number;
  updated: number;
  skippedRows: SkippedSyncRow[];
}> {
  if (rows.length === 0) return { inserted: 0, updated: 0, skippedRows: [] };
  const repo = conn.repository<YsRecordRow>('syncYsRecords');
  const deduped = new Map<string, NormalizedYsRowInput>();
  for (const r of rows) {
    deduped.set(r.rowUid, r);
  }

  let inserted = 0;
  let updated = 0;
  const skippedRows: SkippedSyncRow[] = [];

  // 逐行容错写入：单条异常记录单独略过并收集 YS 源信息，绝不阻断其余正常记录落库
  for (const r of deduped.values()) {
    try {
      const existing = await repo.findOne({
        filter: { unitKey, rowUid: r.rowUid },
      });
      if (existing && typeof existing.id === 'string') {
        await repo.updateOne({
          filter: { id: existing.id },
          values: { ...r },
        });
        updated += 1;
      } else {
        await repo.createOne({
          values: { id: `ysr-${randomUUID()}`, ...r },
        });
        inserted += 1;
      }
    } catch (error) {
      skippedRows.push({
        rowUid: r.rowUid,
        docId: r.docId,
        docCode: r.docCode,
        lineId: r.lineId,
        error: error instanceof Error ? error.message : String(error),
        rawSnippet: (r.rawPayload ?? '').slice(0, 600),
      });
    }
  }
  return { inserted, updated, skippedRows };
}

async function recordSyncErrorAnomaly(
  conn: DatabaseConnection,
  input: {
    readonly unit: YsCapabilityUnit;
    readonly ruleCode:
      'row_sync_skipped' | 'page_sync_skipped' | 'auth_or_api_error';
    readonly fingerprint: string;
    readonly docCode: string | null;
    readonly title: string;
    readonly detail: string;
    readonly operatorId: string;
  },
): Promise<void> {
  const anomalyRepo = conn.repository<YsAnomalyRow>('syncYsAnomalies');
  const assignee = await resolveAssigneeForUnit(
    conn,
    null,
    'admin',
    input.operatorId,
  );
  const impact = buildUpstreamDownstreamImpact(input.unit, {
    upstreamNote:
      '属同步拉取链路异常（非业务数据健康度问题），请依据下方 YS 源信息核对接口参数或原单字段后重拉。',
    downstreamNote:
      '系统已自动略过本条/本页错误并继续同步其他正常数据；解决后可重新触发该表补采。',
  });
  const now = new Date();
  const existing = await anomalyRepo.findOne({
    filter: { fingerprint: input.fingerprint },
  });
  if (existing) {
    await anomalyRepo.updateOne({
      filter: { id: existing.id },
      values: {
        title: input.title.slice(0, 250),
        detail: input.detail,
        docCode: input.docCode ? input.docCode.slice(0, 120) : null,
        upstreamImpact: impact.upstreamImpact,
        downstreamImpact: impact.downstreamImpact,
        status: 'open',
        updatedAt: now,
      },
    });
  } else {
    await anomalyRepo.createOne({
      values: {
        id: `ysa-${randomUUID()}`,
        fingerprint: input.fingerprint.slice(0, 185),
        ruleCode: input.ruleCode,
        severity: 'high',
        domainGroup: input.unit.domainGroup,
        unitKey: input.unit.unitKey,
        unitTitle: input.unit.title,
        docCode: input.docCode ? input.docCode.slice(0, 120) : null,
        projectCode: null,
        title: input.title.slice(0, 250),
        detail: input.detail,
        upstreamImpact: impact.upstreamImpact,
        downstreamImpact: impact.downstreamImpact,
        ownerRole: 'admin',
        ownerName: assignee.resolvedOwnerName,
        assigneeUserId: assignee.userId,
        assigneeUserName: assignee.userName,
        notificationStatus: 'pending',
        notifiedAt: null,
        status: 'open',
        detectedAt: now,
        updatedAt: now,
      },
    });
  }
}

async function upsertUnitWatermarkAndLog(
  conn: DatabaseConnection,
  input: {
    readonly unit: YsCapabilityUnit;
    readonly mode: string;
    readonly cursor: string | null;
    readonly status: 'succeeded' | 'failed';
    readonly localCount: number;
    readonly writtenCount: number;
    readonly durationMs: number;
    readonly message: string;
    readonly errorText: string | null;
    readonly operatorId: string;
  },
) {
  const now = new Date();
  const wmRepo = conn.repository<WatermarkRecord>('syncYsWatermarks');
  const logsRepo = conn.repository<SyncLogRecord>('syncYsLogs');

  const existingWm = await wmRepo.findOne({
    filter: { domain: input.unit.unitKey },
  });
  if (existingWm) {
    await wmRepo.updateOne({
      filter: { id: existingWm.id },
      values: {
        domainTitle: input.unit.title,
        syncMode: input.mode,
        cursor: input.cursor ?? existingWm.cursor,
        lastSyncedAt: now,
        status: input.status,
        recordCount: input.localCount,
        lastError: input.errorText,
        updatedAt: now,
      },
    });
  } else {
    await wmRepo.createOne({
      values: {
        id: `wm-${input.unit.unitKey}`.slice(0, 62),
        domain: input.unit.unitKey,
        domainTitle: input.unit.title,
        syncMode: input.mode,
        cursor: input.cursor,
        lastSyncedAt: now,
        status: input.status,
        recordCount: input.localCount,
        lastError: input.errorText,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  const batchNo = `YS-${input.unit.unitKey.toUpperCase().slice(0, 14)}-${now
    .toISOString()
    .replaceAll(/[-:T.Z]/gu, '')
    .slice(4, 14)}-${randomUUID().slice(0, 4)}`;
  const logEntry: SyncLogRecord = {
    id: `log-${randomUUID()}`,
    batchNo,
    domain: input.unit.unitKey,
    mode: input.mode,
    idempotencyKey: `unit-${input.unit.unitKey}-${randomUUID()}`,
    recordCount: input.writtenCount,
    durationMs: Math.max(1, input.durationMs),
    status: input.status,
    message: input.message,
    operatorId: input.operatorId,
    createdAt: now,
  };
  await logsRepo.createOne({ values: logEntry });
  return logEntry;
}

function parseSliceState(
  raw: string | null | undefined,
  fallbackNow: Date,
): { startedAt: string; monthYm: string; emptyStreak: number } {
  const defaultTs = formatNowYmdHms(fallbackNow);
  const defaultYm = defaultTs.slice(0, 7);
  if (!raw) return { startedAt: defaultTs, monthYm: defaultYm, emptyStreak: 0 };
  const parts = raw.split('|');
  const startedAt =
    parts[0] && /^\d{4}-\d{2}-\d{2}/u.test(parts[0]) ? parts[0] : defaultTs;
  const monthYm =
    parts[1] && /^\d{4}-\d{2}$/u.test(parts[1]) ? parts[1] : defaultYm;
  const emptyStreak = Number(parts[2] ?? '0') || 0;
  return { startedAt, monthYm, emptyStreak };
}

function encodeSliceState(
  startedAt: string,
  monthYm: string,
  emptyStreak: number,
): string {
  // 固定 29 字符（<= varchar(32)）：YYYY-MM-DD HH:mm:ss|YYYY-MM|N
  return `${startedAt.slice(0, 19)}|${monthYm}|${Math.min(9, Math.max(0, emptyStreak))}`;
}

function prevMonthYm(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  let y = Number(yStr) || 2026;
  let m = Number(mStr) || 12;
  m -= 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function nextMonthStart(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  let y = Number(yStr) || 2026;
  let m = Number(mStr) || 12;
  m += 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}-01 00:00:00`;
}

function asScalarString(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

function toYmdDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  return m?.[1] ?? null;
}

async function resolveInventoryCostUpstreamContext(
  conn: DatabaseConnection,
  customExtraParams: Readonly<Record<string, unknown>>,
  now: Date,
  explicitEndDate?: string,
): Promise<{
  accentity: string | null;
  orgName: string | null;
  accBook: string | null;
  accpurpose: string | null;
  initialRecordDate: string;
  targetDate: string;
  dataType: string;
}> {
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const todayYmd = formatNowYmdHms(now).slice(0, 10);

  let accentity =
    typeof customExtraParams.accentity === 'string' &&
    customExtraParams.accentity.trim()
      ? customExtraParams.accentity.trim()
      : null;
  let orgName: string | null = null;

  const firstOrg = await recRepo.findOne({ filter: { unitKey: 'org_unit' } });
  if (firstOrg) {
    if (!accentity && firstOrg.docId) accentity = firstOrg.docId;
    orgName = firstOrg.orgName || firstOrg.materialName || null;
  }

  let accBook =
    typeof customExtraParams.accBook === 'string' &&
    customExtraParams.accBook.trim()
      ? customExtraParams.accBook.trim()
      : typeof customExtraParams.accbook === 'string' &&
          customExtraParams.accbook.trim()
        ? customExtraParams.accbook.trim()
        : null;
  let accpurpose =
    typeof customExtraParams.accpurpose === 'string' &&
    customExtraParams.accpurpose.trim()
      ? customExtraParams.accpurpose.trim()
      : typeof customExtraParams.accPurpose === 'string' &&
          customExtraParams.accPurpose.trim()
        ? customExtraParams.accPurpose.trim()
        : null;

  if (!accBook || !accpurpose) {
    for (const srcUnit of ['fin_ar_event', 'fin_ap_event', 'fin_gl_voucher']) {
      const sample = await recRepo.findOne({ filter: { unitKey: srcUnit } });
      if (!sample?.rawPayload) continue;
      try {
        const parsed = JSON.parse(sample.rawPayload) as Record<string, unknown>;
        const head =
          parsed.head && typeof parsed.head === 'object'
            ? (parsed.head as Record<string, unknown>)
            : parsed;
        if (!accBook) {
          const directBook = head.accBook ?? head.accbook;
          if (typeof directBook === 'string' && directBook.trim()) {
            accBook = directBook.trim();
          } else if (
            directBook &&
            typeof directBook === 'object' &&
            'id' in directBook
          ) {
            const bid = (directBook as Record<string, unknown>).id;
            if (typeof bid === 'string' && bid.trim()) accBook = bid.trim();
          }
        }
        if (!accpurpose) {
          const directPurpose = head.accPurpose ?? head.accpurpose;
          if (typeof directPurpose === 'string' && directPurpose.trim()) {
            accpurpose = directPurpose.trim();
          }
        }
        if (accBook && accpurpose) break;
      } catch {
        // ignore malformed sample
      }
    }
  }

  // 从上游财务与出入库表自动探测租户初始业务日期
  let earliestDate: string | null = null;
  for (const srcUnit of ['fin_ar_event', 'scm_pur_in', 'scm_material_out']) {
    const earliestRows = await recRepo.findMany({
      filter: (f) =>
        f.and([
          f.string('unitKey').eq(srcUnit),
          f.string('docDate').notEmpty(),
        ]),
      sort: (s) => s.field('docDate').asc(),
      limit: 1,
    });
    const ymd = toYmdDate(earliestRows[0]?.docDate);
    if (ymd && (!earliestDate || ymd < earliestDate)) {
      earliestDate = ymd;
    }
  }

  const rawCustomDate =
    typeof customExtraParams.date === 'string'
      ? customExtraParams.date.trim()
      : '';
  const normalizedCustomDate = /^\d{4}-\d{2}$/u.test(rawCustomDate)
    ? (() => {
        const [yStr, mStr] = rawCustomDate.split('-');
        const y = Number(yStr) || 2026;
        const m = Number(mStr) || 12;
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return `${rawCustomDate}-${String(lastDay).padStart(2, '0')}`;
      })()
    : toYmdDate(rawCustomDate);

  const targetDate =
    toYmdDate(explicitEndDate) ?? normalizedCustomDate ?? todayYmd;
  const dataType = asScalarString(customExtraParams.dataType) || '0';

  return {
    accentity,
    orgName,
    accBook,
    accpurpose,
    initialRecordDate: earliestDate ?? targetDate,
    targetDate,
    dataType,
  };
}

async function syncInventoryCostFromUpstream(params: {
  readonly database: DatabaseManager;
  readonly notificationService: NotificationService | null;
  readonly conn: DatabaseConnection;
  readonly unit: YsCapabilityUnit;
  readonly primaryApi: YsAuthorizedApi;
  readonly settings: Awaited<ReturnType<typeof getYsSyncSettings>>;
  readonly unitCfg: YsUnitConfigRow;
  readonly prevWm: WatermarkRecord | null;
  readonly customExtraParams: Readonly<Record<string, unknown>>;
  readonly reqMode: 'incremental' | 'full' | 'range';
  readonly startTime?: string;
  readonly endTime?: string;
  readonly maxPages: number;
  readonly now: Date;
  readonly nextRunAt: Date | null;
  readonly startedAt: number;
  readonly operatorId: string;
  readonly skipAutoValidate?: boolean;
}) {
  const {
    database,
    notificationService,
    conn,
    unit,
    primaryApi,
    settings,
    unitCfg,
    prevWm,
    customExtraParams,
    reqMode,
    endTime,
    maxPages,
    now,
    nextRunAt,
    startedAt,
    operatorId,
    skipAutoValidate,
  } = params;
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const anomalyRepo = conn.repository<YsAnomalyRow>('syncYsAnomalies');

  const ctx = await resolveInventoryCostUpstreamContext(
    conn,
    customExtraParams,
    now,
    reqMode === 'range' ? endTime : undefined,
  );

  const totalStockRows = await recRepo.count({
    filter: { unitKey: 'scm_current_stock' },
  });

  if (!ctx.accentity || !ctx.accBook || totalStockRows === 0) {
    const missingParts: string[] = [];
    if (!ctx.accentity) missingParts.push('会计主体（请先同步【业务单元】）');
    if (!ctx.accBook)
      missingParts.push('账簿 ID（请先同步【应收事务单】或【总账会计凭证】）');
    if (totalStockRows === 0)
      missingParts.push('现存量物料批次（请先同步【现存量查询】）');
    const errMsg = `存货核算期间结存缺少上游关联数据：${missingParts.join('、')}`;
    await recordSyncErrorAnomaly(conn, {
      unit,
      ruleCode: 'auth_or_api_error',
      fingerprint: `sync_error::${unit.unitKey}`,
      docCode: null,
      title: `【${unit.title}】缺少上游主体/账簿或现存量数据`,
      detail: errMsg,
      operatorId,
    });
    const localCount = await recRepo.count({
      filter: { unitKey: unit.unitKey },
    });
    const log = await upsertUnitWatermarkAndLog(conn, {
      unit,
      mode: 'openapi',
      cursor: prevWm?.cursor ?? null,
      status: 'failed',
      localCount,
      writtenCount: 0,
      durationMs: Date.now() - startedAt,
      message: errMsg,
      errorText: errMsg,
      operatorId,
    });
    await cfgRepo.updateOne({
      filter: { id: unit.unitKey },
      values: {
        lastRunMessage: errMsg.slice(0, 500),
        lastRunAt: now,
        nextRunAt,
        updatedAt: now,
      },
    });
    return {
      unitKey: unit.unitKey,
      unitTitle: unit.title,
      effectiveSource: settings.effectiveSource,
      status: 'failed' as const,
      fetched: 0,
      inserted: 0,
      updated: 0,
      skippedRows: 0,
      localRows: localCount,
      remoteTotal: totalStockRows || null,
      backfillDone: toBool(unitCfg.backfillDone),
      backfillNextPage: Math.max(1, unitCfg.backfillNextPage || 1),
      syncPhase: toBool(unitCfg.backfillDone)
        ? ('incremental' as const)
        : ('backfilling' as const),
      message: errMsg,
      logId: log.id,
    };
  }

  const batchSize = Math.min(50, settings.pageSize);
  const currentBackfillDone = toBool(unitCfg.backfillDone);
  const savedBackfillPage = Math.max(1, unitCfg.backfillNextPage || 1);
  const forceFullReconcile =
    reqMode === 'full' ||
    customExtraParams.fullReconcile === true ||
    customExtraParams.fullReconcile === 'true';
  const isBackfillPhase = forceFullReconcile || !currentBackfillDone;
  const startPage =
    forceFullReconcile || reqMode === 'range'
      ? 1
      : isBackfillPhase
        ? savedBackfillPage
        : 1;
  const endPage = startPage + maxPages - 1;

  // OPT-05：日常增量模式仅针对「水位线之后有变动」或「当月有出入库流水」的物料批次拉取存货成本；
  // 首次回填或月末结账全量对账 (reqMode='full' / fullReconcile=true) 才遍历全部 9,969 批现存量。
  let incrementalStockCandidates: YsRecordRow[] | null = null;
  if (!isBackfillPhase && reqMode === 'incremental') {
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const toDateMs = (v: unknown): number | null => {
      if (v instanceof Date) return v.getTime();
      if (typeof v === 'string' || typeof v === 'number') {
        const ms = new Date(v).getTime();
        return Number.isFinite(ms) ? ms : null;
      }
      return null;
    };
    const sinceMs = toDateMs(prevWm?.syncedAt);
    const [allStocks, matOuts, purIns, saleOuts] = await Promise.all([
      recRepo.findMany({
        filter: { unitKey: 'scm_current_stock' },
        sort: (s) => s.field('id').asc(),
        limit: 20_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 30_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_purchase_in' },
        limit: 30_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_sales_out' },
        limit: 30_000,
      }),
    ]);
    const activeMats = new Set<string>();
    for (const r of [...matOuts, ...purIns, ...saleOuts]) {
      const mat = (r.materialCode || '').trim();
      if (!mat) continue;
      const d = (r.docDate || '').slice(0, 7);
      if (d === currentYm) {
        activeMats.add(mat);
      }
    }
    incrementalStockCandidates = allStocks.filter((s) => {
      const mat = (s.materialCode || '').trim();
      if (mat && activeMats.has(mat)) return true;
      const syncedMs = toDateMs(s.syncedAt);
      if (sinceMs !== null && syncedMs !== null && syncedMs >= sinceMs) {
        return true;
      }
      return false;
    });
  }

  let page = startPage;
  let lastCompletedPage = startPage - 1;
  let reachedEnd = false;
  let totalFetched = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalSkippedRows = 0;
  let skippedPagesCount = 0;

  while (page <= endPage) {
    const stockSlice =
      incrementalStockCandidates !== null
        ? incrementalStockCandidates.slice(
            (page - 1) * batchSize,
            page * batchSize,
          )
        : await recRepo.findMany({
            filter: { unitKey: 'scm_current_stock' },
            sort: (s) => s.field('id').asc(),
            offset: (page - 1) * batchSize,
            limit: batchSize,
          });

    if (stockSlice.length === 0) {
      reachedEnd = true;
      break;
    }

    const queryItems: Array<Record<string, string>> = [];
    const seenKeys = new Set<string>();
    const metaByKey = new Map<
      string,
      {
        productCode: string;
        productName: string;
        warehouseCode: string;
        warehouseName: string;
        orgName: string;
      }
    >();

    for (const s of stockSlice) {
      if (!s.rawPayload) continue;
      try {
        const raw = JSON.parse(s.rawPayload) as Record<string, unknown>;
        const materialId = asScalarString(raw.product);
        const warehouse = asScalarString(raw.warehouse);
        if (!materialId || !warehouse) continue;
        const stockOrg = asScalarString(raw.org) || ctx.accentity;
        const batchNo =
          typeof raw.batchno === 'string' && raw.batchno.trim()
            ? raw.batchno.trim()
            : '';
        const dedupeKey = `${materialId}::${warehouse}::${batchNo}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        metaByKey.set(dedupeKey, {
          productCode:
            (typeof raw.product_code === 'string' && raw.product_code) ||
            s.materialCode ||
            materialId,
          productName:
            (typeof raw.product_name === 'string' && raw.product_name) ||
            s.materialName ||
            '',
          warehouseCode:
            typeof raw.warehouse_code === 'string' ? raw.warehouse_code : '',
          warehouseName:
            (typeof raw.warehouse_name === 'string' && raw.warehouse_name) ||
            s.partnerName ||
            '',
          orgName:
            (typeof raw.org_name === 'string' && raw.org_name) ||
            s.orgName ||
            ctx.orgName ||
            '',
        });

        const item: Record<string, string> = {
          accBook: ctx.accBook,
          stockOrg,
          materialId,
          warehouse,
        };
        if (ctx.accpurpose) item.accpurpose = ctx.accpurpose;
        if (batchNo) item.batchNo = batchNo;
        queryItems.push(item);
      } catch {
        // skip unparseable stock row
      }
    }

    if (queryItems.length > 0) {
      const body: Record<string, unknown> = {
        dataType: ctx.dataType,
        accentity: ctx.accentity,
        date: ctx.targetDate,
        params: queryItems,
      };
      let resp: Awaited<ReturnType<typeof queryYonYouReadonly>>;
      try {
        resp = await queryYonYouReadonly({
          gatewayPath: primaryApi.gatewayPath,
          method: primaryApi.method,
          body,
          qpsLimit: settings.qpsLimit,
        });
      } catch (err) {
        resp = {
          httpStatus: 0,
          code: 'CLIENT_ERROR',
          message: err instanceof Error ? err.message : String(err),
          data: null,
          raw: {},
        };
      }

      const okCodes = new Set(['200', '00000', '0']);
      if (!okCodes.has(resp.code) && !resp.data) {
        const errMsg = `用友网关返回 [${resp.code}]: ${resp.message || '存货成本查询失败'} (${primaryApi.gatewayPath})`;
        const ysSourceInfo = `YS源接口：${primaryApi.method} ${primaryApi.gatewayPath} ｜ 第 ${page} 批（${queryItems.length} 项） ｜ 主体=${ctx.accentity} ｜ 账簿=${ctx.accBook} ｜ 取数日期=${ctx.targetDate} ｜ dataType=${ctx.dataType}`;
        if (lastCompletedPage >= startPage && page < endPage) {
          skippedPagesCount += 1;
          await recordSyncErrorAnomaly(conn, {
            unit,
            ruleCode: 'page_sync_skipped',
            fingerprint: `page_skip:${unit.unitKey}:p${page}`,
            docCode: `PAGE-${page}`,
            title: `【${unit.title}】第 ${page} 批拉取异常已略过（已继续后续批）`,
            detail: `${errMsg}\n${ysSourceInfo}`,
            operatorId,
          });
          page += 1;
          continue;
        }
        await recordSyncErrorAnomaly(conn, {
          unit,
          ruleCode: 'auth_or_api_error',
          fingerprint: `sync_error::${unit.unitKey}`,
          docCode: null,
          title: `【${unit.title}】接口拉取失败（配置/参数或远端异常）`,
          detail: `${errMsg}\n${ysSourceInfo}`,
          operatorId,
        });
        const localCount = await recRepo.count({
          filter: { unitKey: unit.unitKey },
        });
        const log = await upsertUnitWatermarkAndLog(conn, {
          unit,
          mode: 'openapi',
          cursor: prevWm?.cursor ?? null,
          status: 'failed',
          localCount,
          writtenCount: totalFetched,
          durationMs: Date.now() - startedAt,
          message: errMsg,
          errorText: errMsg,
          operatorId,
        });
        await cfgRepo.updateOne({
          filter: { id: unit.unitKey },
          values: {
            lastRunMessage: errMsg.slice(0, 500),
            lastRunAt: now,
            nextRunAt,
            updatedAt: now,
          },
        });
        return {
          unitKey: unit.unitKey,
          unitTitle: unit.title,
          effectiveSource: settings.effectiveSource,
          status: 'failed' as const,
          fetched: totalFetched,
          inserted: totalInserted,
          updated: totalUpdated,
          skippedRows: totalSkippedRows,
          localRows: localCount,
          remoteTotal: totalStockRows,
          backfillDone: currentBackfillDone,
          backfillNextPage:
            lastCompletedPage >= startPage
              ? lastCompletedPage + 1
              : savedBackfillPage,
          syncPhase: currentBackfillDone
            ? ('incremental' as const)
            : ('backfilling' as const),
          message: errMsg,
          logId: log.id,
        };
      }

      // 展开 resp.data.dataList[i].dataList[j]（含成本域、存货对象、数量 num、单价 price、实际成本 money）
      const dataObj =
        resp.data && typeof resp.data === 'object'
          ? (resp.data as Record<string, unknown>)
          : {};
      const groups = Array.isArray(dataObj.dataList)
        ? (dataObj.dataList as Array<Record<string, unknown>>)
        : [];
      const rowsToUpsert: NormalizedYsRowInput[] = [];
      const nowYmdHms = formatNowYmdHms(now);

      for (const grp of groups) {
        const gMat = asScalarString(grp.materialId);
        const gWh = asScalarString(grp.warehouse);
        const gBatch =
          typeof grp.batchCode === 'string' ? grp.batchCode.trim() : '';
        const innerList = Array.isArray(grp.dataList)
          ? (grp.dataList as Array<Record<string, unknown>>)
          : [];
        const meta = metaByKey.get(`${gMat}::${gWh}::${gBatch}`);

        for (let idx = 0; idx < innerList.length; idx += 1) {
          const entry = innerList[idx];
          if (!entry) continue;
          const costDomain =
            entry.costDomainVO && typeof entry.costDomainVO === 'object'
              ? (entry.costDomainVO as Record<string, unknown>)
              : {};
          const invObj =
            entry.inventoryObjectVO &&
            typeof entry.inventoryObjectVO === 'object'
              ? (entry.inventoryObjectVO as Record<string, unknown>)
              : {};
          const domainName = unwrapYsText(costDomain.name) || '存货成本域';
          const invObjId =
            typeof invObj.id === 'string' && invObj.id
              ? invObj.id
              : `${gMat}-${idx + 1}`;
          const batchCode =
            (typeof invObj.batchCode === 'string' && invObj.batchCode.trim()) ||
            gBatch;
          const qty = toNum(entry.num);
          const price = toNum(entry.price);
          const amount = toNum(entry.money);
          const productCode = meta?.productCode || gMat;
          const productName = meta?.productName || productCode;
          const rowUid =
            `${ctx.targetDate}::${gMat}::${gWh}::${batchCode || invObjId}`.slice(
              0,
              155,
            );

          rowsToUpsert.push({
            domainGroup: unit.domainGroup,
            unitKey: unit.unitKey,
            rowUid,
            docId: invObjId.slice(0, 120),
            lineId: `${gWh}::${batchCode || idx + 1}`.slice(0, 120),
            docCode: (batchCode || `${ctx.targetDate}-${productCode}`).slice(
              0,
              120,
            ),
            docDate: ctx.targetDate,
            pubts: nowYmdHms,
            status: domainName.slice(0, 60),
            orgName: (meta?.orgName || ctx.orgName || '').slice(0, 190) || null,
            partnerName: (meta?.warehouseName || gWh).slice(0, 190) || null,
            projectCode: null,
            ownerName: null,
            materialCode: productCode.slice(0, 120),
            materialName:
              `${productName}${price > 0 ? `（单价 ¥${price}）` : ''}`.slice(
                0,
                245,
              ),
            qty,
            amount,
            isMock: false,
            rawPayload: JSON.stringify({
              queryDate: ctx.targetDate,
              initialRecordDate: ctx.initialRecordDate,
              dataType: ctx.dataType,
              accentity: ctx.accentity,
              accBook: ctx.accBook,
              accpurpose: ctx.accpurpose,
              warehouse: gWh,
              warehouseCode: meta?.warehouseCode ?? null,
              warehouseName: meta?.warehouseName ?? null,
              materialId: gMat,
              productCode,
              productName,
              batchCode,
              num: qty,
              price,
              money: amount,
              costDomainName: domainName,
              costDomainCode: costDomain.code ?? null,
              inventoryObjectId: invObjId,
            }).slice(0, 12_000),
            syncedAt: now,
          });
        }
      }

      const { inserted, updated, skippedRows } = await upsertNormalizedRows(
        conn,
        unit.unitKey,
        rowsToUpsert,
      );
      totalFetched += rowsToUpsert.length;
      totalInserted += inserted;
      totalUpdated += updated;
      totalSkippedRows += skippedRows.length;

      for (const skipped of skippedRows.slice(0, 10)) {
        await recordSyncErrorAnomaly(conn, {
          unit,
          ruleCode: 'row_sync_skipped',
          fingerprint: `row_skip:${unit.unitKey}:${skipped.rowUid}`,
          docCode: skipped.docCode,
          title: `【${unit.title}】单条数据落库异常已略过（${skipped.docCode}）`,
          detail: `报错原因：${skipped.error}\nYS原始片段：${skipped.rawSnippet}`,
          operatorId,
        });
      }
    }

    lastCompletedPage = page;
    if (stockSlice.length < batchSize || page * batchSize >= totalStockRows) {
      reachedEnd = true;
      break;
    }
    page += 1;
  }

  const localCount = await recRepo.count({ filter: { unitKey: unit.unitKey } });
  const nextBackfillDone =
    reqMode === 'range' ? currentBackfillDone : reachedEnd;
  const nextBackfillPage = reachedEnd
    ? 1
    : Math.max(startPage, lastCompletedPage) + 1;
  const phaseSummary = reachedEnd
    ? `上游现存量联动全量结存同步完成（覆盖 ${ctx.initialRecordDate} ~ ${ctx.targetDate}，共 ${lastCompletedPage} 批）`
    : `上游现存量联动结存断点：已完成第 ${startPage}~${Math.max(startPage, lastCompletedPage)} 批（取数日 ${ctx.targetDate}），下次从第 ${nextBackfillPage} 批续拉`;
  const skipPart =
    totalSkippedRows > 0 || skippedPagesCount > 0
      ? `，已略过 ${totalSkippedRows} 行 / ${skippedPagesCount} 批`
      : '';
  const msg = `[OpenAPI ${settings.qpsLimit} req/s] ${phaseSummary}（主体=${ctx.accentity}，账簿=${ctx.accBook}，dataType=${ctx.dataType}）；本次落库 ${totalFetched} 条成本记录（新增 ${totalInserted} / 更新 ${totalUpdated}${skipPart}，本地累计 ${localCount}，上游现存量批次 ${totalStockRows.toLocaleString('zh-CN')}）。`;

  const log = await upsertUnitWatermarkAndLog(conn, {
    unit,
    mode: 'openapi',
    cursor: ctx.targetDate,
    status: 'succeeded',
    localCount,
    writtenCount: totalFetched,
    durationMs: Date.now() - startedAt,
    message: msg,
    errorText: null,
    operatorId,
  });

  await cfgRepo.updateOne({
    filter: { id: unit.unitKey },
    values: {
      backfillDone: nextBackfillDone,
      backfillNextPage: nextBackfillPage,
      backfillStartedAt: nextBackfillDone ? null : formatNowYmdHms(now),
      remoteTotal: totalStockRows,
      lastRunMessage: msg.slice(0, 500),
      lastRunAt: now,
      nextRunAt,
      updatedAt: now,
    },
  });

  for (const fp of [
    `sync_error::${unit.unitKey}`,
    `api_error:${unit.unitKey}`,
  ]) {
    const prevErr = await anomalyRepo.findOne({
      filter: { fingerprint: fp, status: 'open' },
    });
    if (prevErr) {
      await anomalyRepo.updateOne({
        filter: { id: prevErr.id },
        values: { status: 'resolved', updatedAt: now },
      });
    }
  }

  if (!skipAutoValidate) {
    await runYsDataValidation(database, notificationService, {
      unitKey: unit.unitKey,
      operatorId,
      autoNotify: settings.autoNotifyOnAnomaly,
    });
  }

  return {
    unitKey: unit.unitKey,
    unitTitle: unit.title,
    effectiveSource: settings.effectiveSource,
    status: 'succeeded' as const,
    fetched: totalFetched,
    inserted: totalInserted,
    updated: totalUpdated,
    skippedRows: totalSkippedRows,
    localRows: localCount,
    remoteTotal: totalStockRows,
    backfillDone: nextBackfillDone,
    backfillNextPage: nextBackfillPage,
    syncPhase: nextBackfillDone
      ? ('incremental' as const)
      : ('backfilling' as const),
    message: msg,
    logId: log.id,
  };
}

export async function syncYsCapabilityUnit(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  input: {
    readonly unitKey: string;
    readonly mode?: 'incremental' | 'full' | 'range';
    readonly startTime?: string;
    readonly endTime?: string;
    readonly operatorId: string;
    readonly skipAutoValidate?: boolean;
    readonly maxPagesOverride?: number;
  },
) {
  const unit = getCapabilityUnit(input.unitKey);
  if (!unit) {
    throw new Error(`未注册的 YonSuite 业务能力单元: ${input.unitKey}`);
  }
  if (runningUnits.has(unit.unitKey)) {
    throw new Error(`单元【${unit.title}】正在同步中，请勿重复并发触发。`);
  }

  runningUnits.add(unit.unitKey);
  const startedAt = Date.now();

  try {
    const settings = await getYsSyncSettings(database);
    const conn = database.connection();
    const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
    const wmRepo = conn.repository<WatermarkRecord>('syncYsWatermarks');
    const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
    const unitCfg = await ensureUnitConfig(
      conn,
      unit.unitKey,
      settings.defaultIntervalMinutes,
    );
    const now = new Date();
    const nextRunAt = toBool(unitCfg.autoSyncEnabled)
      ? new Date(
          now.getTime() +
            clampIntervalMinutes(
              unitCfg.intervalMinutes,
              settings.defaultIntervalMinutes,
            ) *
              60_000,
        )
      : null;

    if (settings.effectiveSource === 'mock') {
      const mockDocs = buildMockDocsForUnit(unit);
      const { rows, maxPubts } = normalizeUnitDocuments(
        unit,
        mockDocs,
        true,
        now,
      );
      const { inserted, updated } = await upsertNormalizedRows(
        conn,
        unit.unitKey,
        rows,
      );
      const localCount = await recRepo.count({
        filter: { unitKey: unit.unitKey },
      });
      const msg = `[Mock 样本] 单元【${unit.title}】已写入 ${rows.length} 条（新增 ${inserted} / 更新 ${updated}）。`;
      const log = await upsertUnitWatermarkAndLog(conn, {
        unit,
        mode: 'mock',
        cursor: maxPubts || formatNowYmdHms(now),
        status: 'succeeded',
        localCount,
        writtenCount: rows.length,
        durationMs: Date.now() - startedAt,
        message: msg,
        errorText: null,
        operatorId: input.operatorId,
      });

      await cfgRepo.updateOne({
        filter: { id: unit.unitKey },
        values: {
          backfillDone: true,
          backfillNextPage: 1,
          remoteTotal: Math.max(unitCfg.remoteTotal ?? 0, localCount),
          lastRunMessage: msg,
          lastRunAt: now,
          nextRunAt,
          updatedAt: now,
        },
      });

      if (unit.unitKey === 'org_staff' || unit.unitKey === 'org_role') {
        await syncYsOrgAndRoles(database, { operatorId: input.operatorId });
      }
      if (!input.skipAutoValidate) {
        await runYsDataValidation(database, notificationService, {
          unitKey: unit.unitKey,
          operatorId: input.operatorId,
          autoNotify: settings.autoNotifyOnAnomaly,
        });
      }

      return {
        unitKey: unit.unitKey,
        unitTitle: unit.title,
        effectiveSource: settings.effectiveSource,
        status: 'succeeded' as const,
        fetched: rows.length,
        inserted,
        updated,
        skippedRows: 0,
        localRows: localCount,
        remoteTotal: Math.max(unitCfg.remoteTotal ?? 0, localCount),
        backfillDone: true,
        backfillNextPage: 1,
        syncPhase: 'incremental' as const,
        message: msg,
        logId: log.id,
      };
    }

    // ==================== 真实受控限速只读 OpenAPI 同步（断点续拉 + 增量水位线） ====================
    const primaryApi =
      unit.apis.find((a) => a.method === 'POST') ?? unit.apis[0];
    if (!primaryApi) {
      throw new Error(`单元【${unit.title}】未配置可用只读 API`);
    }

    const prevWm = await wmRepo.findOne({ filter: { domain: unit.unitKey } });
    const reqMode = input.mode ?? 'incremental';
    const isTreeUnit = unit.syncModeHint === 'tree_post';
    const currentBackfillDone = toBool(unitCfg.backfillDone);
    const savedBackfillPage = Math.max(1, unitCfg.backfillNextPage || 1);

    let winStart: string | undefined;
    let winEnd: string | undefined;
    let startPage = 1;
    let isBackfillPhase = false;
    let backfillStartedAt = unitCfg.backfillStartedAt;

    if (reqMode === 'range') {
      winStart = input.startTime?.trim() || undefined;
      winEnd = input.endTime?.trim() || undefined;
      startPage = 1;
      isBackfillPhase = false;
    } else if (reqMode === 'full') {
      startPage = 1;
      isBackfillPhase = !isTreeUnit;
      backfillStartedAt = formatNowYmdHms(now);
    } else if (isTreeUnit) {
      startPage = 1;
      isBackfillPhase = false;
    } else if (!currentBackfillDone) {
      // 尚未完成历史全量回填：从上次记录的断点页码续拉，避免漏掉中间历史记录
      startPage = savedBackfillPage;
      isBackfillPhase = true;
      backfillStartedAt = backfillStartedAt || formatNowYmdHms(now);
    } else if (
      unit.timeField &&
      prevWm?.cursor &&
      /^\d{4}-\d{2}-\d{2}/u.test(prevWm.cursor)
    ) {
      // 已完成历史回填：使用水位线回溯 5 分钟增量拉取
      winStart = shiftMinutes(prevWm.cursor, -5);
      startPage = 1;
      isBackfillPhase = false;
    }

    const customExtraParams = parseExtraParams(unitCfg.extraParams) ?? {};
    const effectiveMaxPages = input.maxPagesOverride
      ? Math.min(25, Math.max(1, Math.floor(input.maxPagesOverride)))
      : settings.maxPagesPerRun;
    const maxPages = isTreeUnit ? 1 : effectiveMaxPages;

    if (unit.unitKey === 'fin_inventory_cost') {
      return syncInventoryCostFromUpstream({
        database,
        notificationService,
        conn,
        unit,
        primaryApi,
        settings,
        unitCfg,
        prevWm: prevWm ?? null,
        customExtraParams,
        reqMode,
        startTime: input.startTime,
        endTime: input.endTime,
        maxPages,
        now,
        nextRunAt,
        startedAt,
        operatorId: input.operatorId,
        skipAutoValidate: input.skipAutoValidate,
      });
    }

    const autoExtraParams: Record<string, unknown> = {};
    if (unit.unitKey === 'mfg_plan_order') {
      const ymdNow = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      let orgId = asScalarString(customExtraParams.orgId);
      if (!orgId) {
        const orgRow = await recRepo.findOne({
          filter: { unitKey: 'org_unit' },
        });
        orgId = orgRow?.docId || '';
        if (!orgId && orgRow?.rawPayload) {
          try {
            const parsed = JSON.parse(orgRow.rawPayload) as Record<
              string,
              unknown
            >;
            orgId = asScalarString(parsed.id);
          } catch {
            // ignore
          }
        }
      }
      if (orgId) autoExtraParams.orgId = orgId;
      autoExtraParams.startDate =
        input.startTime?.slice(0, 10) ||
        asScalarString(customExtraParams.startDate) ||
        '2020-01-01';
      autoExtraParams.endDate =
        input.endTime?.slice(0, 10) ||
        asScalarString(customExtraParams.endDate) ||
        ymdNow;
    }
    const isMonthlySliceBackfill = Boolean(
      isBackfillPhase && unit.sliceBackfillByMonth && unit.timeField,
    );
    const sliceState = isMonthlySliceBackfill
      ? parseSliceState(reqMode === 'full' ? null : backfillStartedAt, now)
      : null;
    const endPage = startPage + maxPages - 1;
    let page = startPage;
    let pagesUsed = 0;
    let lastCompletedPage = startPage - 1;
    let reachedEnd = false;
    let totalFetched = 0;
    let totalInserted = 0;
    let totalUpdated = 0;
    let totalSkippedRows = 0;
    let skippedPagesCount = 0;
    let latestPubts = '';
    let remoteTotal = unitCfg.remoteTotal ?? 0;
    const touchedProjectCodes = new Set<string>();

    while (isMonthlySliceBackfill ? pagesUsed < maxPages : page <= endPage) {
      pagesUsed += 1;
      let body: Record<string, unknown> = {
        ...(unit.requestBody ?? {}),
        ...(unit.usesTenantId && settings.tenantId
          ? { tenantId: settings.tenantId }
          : {}),
        ...autoExtraParams,
        ...customExtraParams,
      };
      if (!isTreeUnit) {
        if (unit.pagerStyle === 'pager') {
          body.pager = { pageIndex: page, pageSize: settings.pageSize };
        } else if (unit.pagerStyle === 'page') {
          body.page = { pageIndex: page, pageSize: settings.pageSize };
        } else if (unit.pagerStyle === 'data') {
          body = {
            data: {
              ...body,
              pageIndex: page,
              pageSize: settings.pageSize,
            },
          };
        } else {
          body.pageIndex = page;
          body.pageSize = settings.pageSize;
        }
      }
      if (isMonthlySliceBackfill && sliceState && unit.timeField) {
        body.simpleVOs = [
          {
            field: unit.timeField,
            op: 'egt',
            value1: `${sliceState.monthYm}-01 00:00:00`,
          },
          {
            field: unit.timeField,
            op: 'lt',
            value1: nextMonthStart(sliceState.monthYm),
          },
        ];
      } else if (unit.timeField && (winStart || winEnd)) {
        const simpleVOs: Array<Record<string, string>> = [];
        if (winStart) {
          simpleVOs.push({
            field: unit.timeField,
            op: 'egt',
            value1: winStart,
          });
        }
        if (winEnd) {
          simpleVOs.push({
            field: unit.timeField,
            op: 'elt',
            value1: winEnd,
          });
        }
        if (simpleVOs.length > 0) {
          body.simpleVOs = simpleVOs;
        }
      }

      let resp: Awaited<ReturnType<typeof queryYonYouReadonly>>;
      try {
        resp = await queryYonYouReadonly({
          gatewayPath: primaryApi.gatewayPath,
          method: primaryApi.method,
          body,
          qpsLimit: settings.qpsLimit,
        });
      } catch (err) {
        resp = {
          httpStatus: 0,
          code: 'CLIENT_ERROR',
          message: err instanceof Error ? err.message : String(err),
          data: null,
          raw: {},
        };
      }

      const okCodes = new Set(['200', '00000', '0']);
      if (!okCodes.has(resp.code) && !resp.data) {
        const hintSuffix = unit.extraParamsHint
          ? `；提示：${unit.extraParamsHint}`
          : '';
        const errMsg = `用友网关返回 [${resp.code}]: ${resp.message || '接口需要特定查询条件或尚未授权'} (${primaryApi.gatewayPath})${hintSuffix}`;
        const ysSourceInfo = `YS源接口：${primaryApi.method} ${primaryApi.gatewayPath} ｜ 页码：第 ${page} 页 ｜ 请求参数：${JSON.stringify(body)} ｜ 返回码：${resp.code} (${resp.message || '无详情'})`;

        // 若前面页已拉取成功，仅记录本页拉取异常并略过本页，继续后续页，绝不丢弃进度
        if (pagesUsed > 1 && !isTreeUnit && pagesUsed < maxPages) {
          skippedPagesCount += 1;
          const pageLabel = sliceState
            ? `${sliceState.monthYm}-P${page}`
            : `PAGE-${page}`;
          await recordSyncErrorAnomaly(conn, {
            unit,
            ruleCode: 'page_sync_skipped',
            fingerprint: `page_skip:${unit.unitKey}:${pageLabel}`,
            docCode: pageLabel,
            title: `【${unit.title}】${sliceState ? `${sliceState.monthYm} ` : ''}第 ${page} 页拉取异常已略过（已继续后续页）`,
            detail: `${errMsg}\n${ysSourceInfo}`,
            operatorId: input.operatorId,
          });
          page += 1;
          continue;
        }

        await recordSyncErrorAnomaly(conn, {
          unit,
          ruleCode: 'auth_or_api_error',
          fingerprint: `sync_error::${unit.unitKey}`,
          docCode: null,
          title: `【${unit.title}】接口拉取失败（配置/参数或远端异常）`,
          detail: `${errMsg}\n${ysSourceInfo}`,
          operatorId: input.operatorId,
        });

        const localCount = await recRepo.count({
          filter: { unitKey: unit.unitKey },
        });
        const log = await upsertUnitWatermarkAndLog(conn, {
          unit,
          mode: 'openapi',
          cursor: prevWm?.cursor ?? null,
          status: 'failed',
          localCount,
          writtenCount: totalFetched,
          durationMs: Date.now() - startedAt,
          message: errMsg,
          errorText: errMsg,
          operatorId: input.operatorId,
        });
        await cfgRepo.updateOne({
          filter: { id: unit.unitKey },
          values: {
            lastRunMessage: errMsg.slice(0, 500),
            lastRunAt: now,
            nextRunAt,
            updatedAt: now,
          },
        });
        return {
          unitKey: unit.unitKey,
          unitTitle: unit.title,
          effectiveSource: settings.effectiveSource,
          status: 'failed' as const,
          fetched: totalFetched,
          inserted: totalInserted,
          updated: totalUpdated,
          skippedRows: totalSkippedRows,
          localRows: localCount,
          remoteTotal: remoteTotal || null,
          backfillDone: currentBackfillDone,
          backfillNextPage:
            lastCompletedPage >= startPage
              ? lastCompletedPage + 1
              : savedBackfillPage,
          syncPhase: currentBackfillDone
            ? ('incremental' as const)
            : ('backfilling' as const),
          message: errMsg,
          logId: log.id,
        };
      }

      const extracted = flattenResponseRecords(resp.data);
      if (isTreeUnit && extracted.records.length > 0) {
        remoteTotal = extracted.records.length;
      } else if (!isMonthlySliceBackfill && extracted.remoteTotal > 0) {
        remoteTotal =
          isBackfillPhase || !winStart
            ? extracted.remoteTotal
            : Math.max(remoteTotal, extracted.remoteTotal);
      }

      if (extracted.records.length === 0) {
        if (isMonthlySliceBackfill && sliceState) {
          if (page === 1) {
            sliceState.emptyStreak += 1;
          } else {
            sliceState.emptyStreak = 0;
          }
          sliceState.monthYm = prevMonthYm(sliceState.monthYm);
          page = 1;
          if (sliceState.emptyStreak >= 4 || sliceState.monthYm < '2024-01') {
            reachedEnd = true;
            break;
          }
          continue;
        }
        reachedEnd = true;
        break;
      }
      if (sliceState) {
        sliceState.emptyStreak = 0;
      }

      const normalized = normalizeUnitDocuments(
        unit,
        extracted.records,
        false,
        now,
      );
      if (normalized.maxPubts > latestPubts) {
        latestPubts = normalized.maxPubts;
      }
      for (const nr of normalized.rows) {
        const pCode = (
          nr.projectCode ||
          (unit.unitKey === 'master_project' ? nr.docCode : '')
        ).trim();
        if (pCode) touchedProjectCodes.add(pCode);
      }

      const { inserted, updated, skippedRows } = await upsertNormalizedRows(
        conn,
        unit.unitKey,
        normalized.rows,
      );
      totalFetched += normalized.rows.length;
      totalInserted += inserted;
      totalUpdated += updated;
      totalSkippedRows += skippedRows.length;

      // 单条写入异常记录：保留 YS 源单号/ID/原始片段到拉取异常台账，已略过并继续同步剩余数据
      for (const skipped of skippedRows.slice(0, 10)) {
        await recordSyncErrorAnomaly(conn, {
          unit,
          ruleCode: 'row_sync_skipped',
          fingerprint: `row_skip:${unit.unitKey}:${skipped.rowUid}`,
          docCode: skipped.docCode,
          title: `【${unit.title}】单条数据落库异常已略过（单号 ${skipped.docCode}）`,
          detail: [
            `报错原因：${skipped.error}`,
            `YS源信息：接口 ${primaryApi.gatewayPath} ｜ 第 ${page} 页 ｜ 单据号 ${skipped.docCode} ｜ docId=${skipped.docId ?? '无'} ｜ lineId=${skipped.lineId ?? '无'}`,
            `YS原始片段：${skipped.rawSnippet}`,
          ].join('\n'),
          operatorId: input.operatorId,
        });
      }

      lastCompletedPage = page;

      const effectivePageSize =
        extracted.remotePageSize > 0
          ? Math.min(settings.pageSize, extracted.remotePageSize)
          : settings.pageSize;
      const sliceFinished =
        isTreeUnit ||
        extracted.records.length < effectivePageSize ||
        (extracted.remoteTotal > 0 &&
          page * effectivePageSize >= extracted.remoteTotal);
      if (sliceFinished) {
        if (isMonthlySliceBackfill && sliceState) {
          sliceState.monthYm = prevMonthYm(sliceState.monthYm);
          page = 1;
          if (sliceState.monthYm < '2024-01') {
            reachedEnd = true;
            break;
          }
          continue;
        }
        reachedEnd = true;
        break;
      }
      page += 1;
    }

    const localCount = await recRepo.count({
      filter: { unitKey: unit.unitKey },
    });
    if (isMonthlySliceBackfill) {
      remoteTotal = Math.max(remoteTotal, localCount);
    }

    let nextBackfillDone = currentBackfillDone;
    let nextBackfillPage = savedBackfillPage;
    let nextBackfillStartedAt = backfillStartedAt;
    let cursorVal: string | null = prevWm?.cursor ?? null;
    let phaseSummary: string;

    if (reqMode === 'range') {
      phaseSummary = `时间窗补采 (${winStart ?? '不限'} ~ ${winEnd ?? '至今'})`;
    } else if (isTreeUnit) {
      nextBackfillDone = true;
      nextBackfillPage = 1;
      cursorVal = latestPubts || formatNowYmdHms(now);
      phaseSummary = '全量快照已刷新';
    } else if (isMonthlySliceBackfill && sliceState) {
      if (reachedEnd) {
        nextBackfillDone = true;
        nextBackfillPage = 1;
        cursorVal = sliceState.startedAt || latestPubts || formatNowYmdHms(now);
        nextBackfillStartedAt = null;
        phaseSummary = '按月切片全量回填完成，已转入增量同步';
      } else {
        nextBackfillDone = false;
        nextBackfillPage = page;
        nextBackfillStartedAt = encodeSliceState(
          sliceState.startedAt,
          sliceState.monthYm,
          sliceState.emptyStreak,
        );
        phaseSummary = `按月切片回填中：下次从 ${sliceState.monthYm} 第 ${page} 页续拉`;
      }
    } else if (isBackfillPhase) {
      if (reachedEnd) {
        nextBackfillDone = true;
        nextBackfillPage = 1;
        // 回填完毕后将增量水位线锚定到回填开始时刻（或最大 pubts），保证过渡期间不漏数据
        cursorVal = backfillStartedAt || latestPubts || formatNowYmdHms(now);
        nextBackfillStartedAt = null;
        phaseSummary = `历史回填完成（第 ${startPage}~${Math.max(startPage, lastCompletedPage)} 页），已转入增量同步`;
      } else {
        nextBackfillDone = false;
        nextBackfillPage = Math.max(startPage, lastCompletedPage) + 1;
        // 未完成回填时不冒进推进增量水位线，下次从 nextBackfillPage 续拉
        phaseSummary = `历史回填断点：已完成第 ${startPage}~${Math.max(startPage, lastCompletedPage)} 页，下次从第 ${nextBackfillPage} 页续拉`;
      }
    } else {
      nextBackfillDone = true;
      nextBackfillPage = 1;
      cursorVal = latestPubts || formatNowYmdHms(now);
      phaseSummary = winStart
        ? `增量同步（水位 ${winStart} 起）`
        : '快照同步已更新';
    }

    const skipPart =
      totalSkippedRows > 0 || skippedPagesCount > 0
        ? `，已容错略过 ${totalSkippedRows} 行 / ${skippedPagesCount} 页（详见拉取异常台账）`
        : '';
    const remotePart =
      remoteTotal > 0
        ? `，远端总量 ${remoteTotal.toLocaleString('zh-CN')}`
        : '';
    const msg = `[OpenAPI ${settings.qpsLimit} req/s] ${phaseSummary}；本次拉取 ${totalFetched} 条（新增 ${totalInserted} / 更新 ${totalUpdated}${skipPart}，本地累计 ${localCount}${remotePart}）。`;

    const log = await upsertUnitWatermarkAndLog(conn, {
      unit,
      mode: 'openapi',
      cursor: cursorVal,
      status: 'succeeded',
      localCount,
      writtenCount: totalFetched,
      durationMs: Date.now() - startedAt,
      message: msg,
      errorText: null,
      operatorId: input.operatorId,
    });

    await cfgRepo.updateOne({
      filter: { id: unit.unitKey },
      values: {
        backfillDone: nextBackfillDone,
        backfillNextPage: nextBackfillPage,
        backfillStartedAt: nextBackfillStartedAt,
        remoteTotal: remoteTotal > 0 ? remoteTotal : unitCfg.remoteTotal,
        lastRunMessage: msg.slice(0, 500),
        lastRunAt: now,
        nextRunAt,
        updatedAt: now,
      },
    });

    // 若该单元本次拉取成功，自动核销历史遗留的接口拉取失败异常（全量回填完成后一并核销历史超时跳页异常）
    const anomalyRepo = conn.repository<YsAnomalyRow>('syncYsAnomalies');
    for (const fp of [
      `sync_error::${unit.unitKey}`,
      `api_error:${unit.unitKey}`,
    ]) {
      const prevApiErr = await anomalyRepo.findOne({
        filter: { fingerprint: fp, status: 'open' },
      });
      if (prevApiErr) {
        await anomalyRepo.updateOne({
          filter: { id: prevApiErr.id },
          values: { status: 'resolved', updatedAt: now },
        });
      }
    }
    if (nextBackfillDone) {
      const stalePageSkips = await anomalyRepo.findMany({
        filter: {
          unitKey: unit.unitKey,
          ruleCode: 'page_sync_skipped',
          status: 'open',
        },
        limit: 50,
      });
      for (const sk of stalePageSkips) {
        await anomalyRepo.updateOne({
          filter: { id: sk.id },
          values: { status: 'resolved', updatedAt: now },
        });
      }
    }

    if (unit.unitKey === 'org_staff' || unit.unitKey === 'org_role') {
      await hydrateOrgMembersFromSyncedRecords(conn);
    }

    if (!input.skipAutoValidate) {
      await runYsDataValidation(database, notificationService, {
        unitKey: unit.unitKey,
        operatorId: input.operatorId,
        autoNotify: settings.autoNotifyOnAnomaly,
      });
    }

    const projectScopedUnits = new Set([
      'master_project',
      'sales_order',
      'scm_material_out',
      'mfg_subcontract_order',
    ]);
    if (
      [
        'master_project',
        'sales_order',
        'mfg_bom',
        'mfg_sales_forecast',
        'mfg_plan_order',
        'scm_current_stock',
        'scm_purchase_order',
        'scm_material_out',
        'mfg_subcontract_order',
        'fin_inventory_cost',
      ].includes(unit.unitKey)
    ) {
      if (
        projectScopedUnits.has(unit.unitKey) &&
        touchedProjectCodes.size > 0 &&
        touchedProjectCodes.size <= 500
      ) {
        scheduleMrpCacheRefresh(database, unit.unitKey, [
          ...touchedProjectCodes,
        ]);
      } else {
        scheduleMrpCacheRefresh(database, unit.unitKey);
      }
      scheduleGrossMarginRefresh(database);
      scheduleReceivablesRefresh(database);
    }

    return {
      unitKey: unit.unitKey,
      unitTitle: unit.title,
      effectiveSource: settings.effectiveSource,
      status: 'succeeded' as const,
      fetched: totalFetched,
      inserted: totalInserted,
      updated: totalUpdated,
      skippedRows: totalSkippedRows,
      localRows: localCount,
      remoteTotal: remoteTotal > 0 ? remoteTotal : unitCfg.remoteTotal,
      backfillDone: nextBackfillDone,
      backfillNextPage: nextBackfillPage,
      syncPhase: nextBackfillDone
        ? ('incremental' as const)
        : ('backfilling' as const),
      message: msg,
      logId: log.id,
    };
  } finally {
    runningUnits.delete(unit.unitKey);
  }
}

function inferBusinessRole(deptOrRoleText: string): YsBusinessRole {
  const s = deptOrRoleText.toLowerCase();
  if (/采购|供应|外协|物控/u.test(s)) return 'buyer';
  if (/仓库|仓储|库管|物流|发料/u.test(s)) return 'warehouse';
  if (/财务|会计|出纳|核算|审计/u.test(s)) return 'finance';
  if (/销售|营销|商务|市场|国际业务/u.test(s)) return 'sales';
  if (/生产|制造|车间|质检|质量|装配|焊接/u.test(s)) return 'mfg';
  if (/项目|工程|客服|研发|设计|技术|pm/u.test(s)) return 'pm';
  return 'admin';
}

async function hydrateOrgMembersFromSyncedRecords(
  conn: DatabaseConnection,
): Promise<number> {
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const orgRepo = conn.repository<YsOrgMemberRow>('syncYsOrgMembers');
  const localUsers = await getActiveLocalUsers(conn);
  const fallbackAdmin = localUsers[0] ?? null;

  const staffRows = await recRepo.findMany({
    filter: { unitKey: 'org_staff' },
    limit: 500,
  });

  let count = 0;
  const now = new Date();
  for (const r of staffRows) {
    let raw: Record<string, unknown> = {};
    if (r.rawPayload) {
      try {
        raw = JSON.parse(r.rawPayload) as Record<string, unknown>;
      } catch {
        raw = {};
      }
    }
    const asText = (val: unknown): string =>
      typeof val === 'string'
        ? val
        : typeof val === 'number'
          ? String(val)
          : '';
    const name = (
      asText(raw.name) ||
      r.materialName ||
      r.ownerName ||
      r.docCode
    ).trim();
    if (!name) continue;

    const ysMemberKey = (asText(raw.id) || r.docId || r.rowUid).slice(0, 120);
    const staffCode =
      (asText(raw.code) || r.docCode || '').slice(0, 60) || null;
    const email = asText(raw.email).trim() || null;
    const mobile = asText(raw.mobile).trim() || null;
    const deptName =
      (
        asText(raw.dept_name) ||
        asText(raw.mainJobList_dept_id_name) ||
        r.partnerName ||
        ''
      ).trim() || null;
    const orgName =
      (
        asText(raw.org_name) ||
        asText(raw.mainJobList_org_id_name) ||
        r.orgName ||
        ''
      ).trim() || null;
    const roleHint = `${deptName ?? ''} ${asText(raw.roleName)}`;
    const businessRole = inferBusinessRole(roleHint);

    const matchedLocal =
      localUsers.find(
        (u) =>
          (email && u.email.toLowerCase() === email.toLowerCase()) ||
          u.displayName === name ||
          u.username === name,
      ) ?? fallbackAdmin;

    const existing = await orgRepo.findOne({ filter: { ysMemberKey } });
    if (existing) {
      await orgRepo.updateOne({
        filter: { id: existing.id },
        values: {
          staffCode,
          name,
          deptName,
          orgName,
          email,
          mobile,
          // 保留管理员手工调整过的角色和本地绑定用户
          businessRole: existing.businessRole || businessRole,
          nocobaseUserId: existing.nocobaseUserId ?? matchedLocal?.id ?? null,
          nocobaseUserName:
            existing.nocobaseUserName ?? matchedLocal?.displayName ?? null,
          isMock: toBool(r.isMock),
          syncedAt: now,
        },
      });
    } else {
      await orgRepo.createOne({
        values: {
          id: `orgm-${randomUUID()}`,
          ysMemberKey,
          staffCode,
          name,
          deptName,
          orgName,
          email,
          mobile,
          ysRoleNames: deptName ? `${deptName}骨干` : 'YonSuite业务成员',
          businessRole,
          nocobaseUserId: matchedLocal?.id ?? null,
          nocobaseUserName: matchedLocal?.displayName ?? null,
          notifyEnabled: true,
          isMock: toBool(r.isMock),
          syncedAt: now,
        },
      });
    }
    count += 1;
  }
  return count;
}

export async function syncYsOrgAndRoles(
  database: DatabaseManager,
  input: { readonly operatorId: string },
) {
  const settings = await getYsSyncSettings(database);
  const conn = database.connection();
  const orgRepo = conn.repository<YsOrgMemberRow>('syncYsOrgMembers');
  const localUsers = await getActiveLocalUsers(conn);
  const defaultLocal =
    localUsers.find((u) => u.id === input.operatorId) ?? localUsers[0] ?? null;

  if (settings.effectiveSource === 'openapi') {
    const staffUnit = getCapabilityUnit('org_staff')!;
    const roleUnit = getCapabilityUnit('org_role')!;
    const staffApi = staffUnit.apis[0];
    const roleApi = roleUnit.apis[0];
    if (!staffApi || !roleApi) {
      throw new Error('员工或角色接口定义缺失');
    }

    const [staffResp, roleResp] = await Promise.all([
      queryYonYouReadonly({
        gatewayPath: staffApi.gatewayPath,
        method: 'POST',
        body: { pageIndex: 1, pageSize: settings.pageSize },
        qpsLimit: settings.qpsLimit,
      }),
      queryYonYouReadonly({
        gatewayPath: roleApi.gatewayPath,
        method: 'POST',
        body: {
          systemCode: 'diwork',
          ...(settings.tenantId ? { tenantId: settings.tenantId } : {}),
        },
        qpsLimit: settings.qpsLimit,
      }),
    ]);

    const now = new Date();
    const staffExtracted = flattenResponseRecords(staffResp.data);
    const roleExtracted = flattenResponseRecords(roleResp.data);

    const roleNamesSample = roleExtracted.records
      .map((r) => pickFirstString(r, ['roleName', 'name', 'code']))
      .filter(Boolean)
      .slice(0, 6);

    if (staffExtracted.records.length > 0) {
      const normalized = normalizeUnitDocuments(
        staffUnit,
        staffExtracted.records,
        false,
        now,
      );
      await upsertNormalizedRows(conn, 'org_staff', normalized.rows);
    }
    if (roleExtracted.records.length > 0) {
      const normalizedRoles = normalizeUnitDocuments(
        roleUnit,
        roleExtracted.records,
        false,
        now,
      );
      await upsertNormalizedRows(conn, 'org_role', normalizedRoles.rows);
    }

    const hydrated = await hydrateOrgMembersFromSyncedRecords(conn);
    if (hydrated > 0) {
      return {
        source: 'openapi' as const,
        syncedMembers: hydrated,
        detectedRoles: roleNamesSample,
        message: `已从 YonSuite 同步 ${hydrated} 名员工与 ${roleExtracted.records.length} 个 BIP 角色，并自动关联本地通知接收账号。`,
      };
    }
  }

  // Mock 样本或远端返回为空时，写入覆盖 6 大业务角色的铁人消防标准责任人目录
  const mockMembers: Array<{
    key: string;
    code: string;
    name: string;
    dept: string;
    roles: string;
    role: YsBusinessRole;
  }> = [
    {
      key: 'ys-staff-pm-01',
      code: 'ST-001',
      name: '张卫超',
      dept: '客服与项目管理部',
      roles: '项目经理,PMO审核人',
      role: 'pm',
    },
    {
      key: 'ys-staff-sales-01',
      code: 'ST-002',
      name: '陈商务',
      dept: '营销与商务部',
      roles: '销售订单专员,回款清收员',
      role: 'sales',
    },
    {
      key: 'ys-staff-buyer-01',
      code: 'ST-003',
      name: '李采购',
      dept: '供应链采购中心',
      roles: '专料采购专员,外协管理员',
      role: 'buyer',
    },
    {
      key: 'ys-staff-wh-01',
      code: 'ST-004',
      name: '王仓管',
      dept: '仓储物流部',
      roles: '总仓管理员,发料稽核员',
      role: 'warehouse',
    },
    {
      key: 'ys-staff-mfg-01',
      code: 'ST-005',
      name: '赵车间',
      dept: '成套制造与质检部',
      roles: '生产调度主管,质量检验员',
      role: 'mfg',
    },
    {
      key: 'ys-staff-fin-01',
      code: 'ST-006',
      name: '林会计',
      dept: '财务管理部',
      roles: '往来核算会计,项目成本会计',
      role: 'finance',
    },
  ];

  const now = new Date();
  for (const m of mockMembers) {
    const existing = await orgRepo.findOne({
      filter: { ysMemberKey: m.key },
    });
    if (existing) {
      await orgRepo.updateOne({
        filter: { id: existing.id },
        values: {
          deptName: m.dept,
          ysRoleNames: m.roles,
          nocobaseUserId: existing.nocobaseUserId ?? defaultLocal?.id ?? null,
          nocobaseUserName:
            existing.nocobaseUserName ?? defaultLocal?.displayName ?? null,
          syncedAt: now,
        },
      });
    } else {
      await orgRepo.createOne({
        values: {
          id: `orgm-${randomUUID()}`,
          ysMemberKey: m.key,
          staffCode: m.code,
          name: m.name,
          deptName: m.dept,
          orgName: '上海铁人消防成套设备有限公司',
          email: null,
          mobile: null,
          ysRoleNames: m.roles,
          businessRole: m.role,
          nocobaseUserId: defaultLocal?.id ?? null,
          nocobaseUserName: defaultLocal?.displayName ?? null,
          notifyEnabled: true,
          isMock: true,
          syncedAt: now,
        },
      });
    }
  }

  return {
    source: 'mock' as const,
    syncedMembers: mockMembers.length,
    detectedRoles: mockMembers.map((m) => m.roles),
    message: `已初始化 ${mockMembers.length} 个核心岗位责任人角色映射，并默认关联至本地账号（${defaultLocal?.displayName ?? '未找到活跃用户'}），可在列表调整。`,
  };
}

export async function listYsOrgMembers(
  database: DatabaseManager,
  policy: RepositoryPolicy,
) {
  const conn = database.connection();
  const repo = conn
    .repository<YsOrgMemberRow>('syncYsOrgMembers')
    .withPolicy(policy);
  const [rows, total, localUsers] = await Promise.all([
    repo.findMany({
      sort: (s) => s.field('name').asc(),
      limit: 200,
    }),
    repo.count(),
    getActiveLocalUsers(conn),
  ]);

  return {
    rows: rows.map((r) => {
      const role: YsBusinessRole = r.businessRole ?? 'admin';
      return {
        ...(r as YsOrgMemberRow),
        businessRole: role,
        businessRoleTitle: YS_BUSINESS_ROLE_LABELS[role] ?? role,
        notifyEnabled: toBool(r.notifyEnabled),
        isMock: toBool(r.isMock),
        syncedAt: toIso(r.syncedAt) ?? '',
      };
    }),
    total,
    localUsers,
  };
}

export async function updateYsOrgMemberBinding(
  database: DatabaseManager,
  id: string,
  input: {
    readonly businessRole?: YsBusinessRole;
    readonly nocobaseUserId?: string | null;
    readonly notifyEnabled?: boolean;
  },
) {
  const conn = database.connection();
  const repo = conn.repository<YsOrgMemberRow>('syncYsOrgMembers');
  const existing = await repo.findOne({ filter: { id } });
  if (!existing) {
    throw new Error('未找到对应的组织角色成员记录');
  }

  let resolvedUserName = existing.nocobaseUserName;
  if (input.nocobaseUserId !== undefined) {
    if (!input.nocobaseUserId) {
      resolvedUserName = null;
    } else {
      const users = await getActiveLocalUsers(conn);
      const found = users.find((u) => u.id === input.nocobaseUserId);
      resolvedUserName = found?.displayName ?? input.nocobaseUserId;
    }
  }

  await repo.updateOne({
    filter: { id },
    values: {
      businessRole: input.businessRole ?? existing.businessRole,
      nocobaseUserId:
        input.nocobaseUserId === undefined
          ? existing.nocobaseUserId
          : input.nocobaseUserId,
      nocobaseUserName: resolvedUserName,
      notifyEnabled:
        input.notifyEnabled === undefined
          ? toBool(existing.notifyEnabled)
          : input.notifyEnabled,
    },
  });

  const updated = await repo.findOne({ filter: { id } });
  return {
    ...updated!,
    businessRoleTitle:
      YS_BUSINESS_ROLE_LABELS[updated!.businessRole] ?? updated!.businessRole,
    notifyEnabled: toBool(updated!.notifyEnabled),
    isMock: toBool(updated!.isMock),
    syncedAt: toIso(updated!.syncedAt) ?? '',
  };
}

const FILTERABLE_RECORD_FIELDS = new Set([
  'docCode',
  'projectCode',
  'partnerName',
  'materialName',
  'materialCode',
  'status',
  'orgName',
  'ownerName',
  'docDate',
  'pubts',
]);

export async function listYsSyncedRecords(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly page: number;
    readonly pageSize: number;
    readonly domainGroup?: string;
    readonly unitKey?: string;
    readonly projectCode?: string;
    readonly missingProjectCode?: boolean;
    readonly source?: 'all' | 'real' | 'mock';
    readonly filterField?: string;
    readonly filterValue?: string;
    readonly q?: string;
  },
) {
  const conn = database.connection();
  const repo = conn.repository<YsRecordRow>('syncYsRecords').withPolicy(policy);
  const offset = (query.page - 1) * query.pageSize;

  const hasGroup = Boolean(query.domainGroup && query.domainGroup !== 'all');
  const hasUnit = Boolean(query.unitKey && query.unitKey !== 'all');
  const hasProject = Boolean(query.projectCode?.trim());
  const onlyMissingProject = query.missingProjectCode === true;
  const hasSource = query.source === 'real' || query.source === 'mock';
  const validFilterField =
    query.filterField && FILTERABLE_RECORD_FIELDS.has(query.filterField)
      ? query.filterField
      : null;
  const filterVal = query.filterValue?.trim() ?? '';
  const hasFieldFilter = Boolean(validFilterField && filterVal);
  const kw = query.q?.trim() ?? '';
  const hasAnyFilter =
    hasGroup ||
    hasUnit ||
    hasProject ||
    onlyMissingProject ||
    hasSource ||
    hasFieldFilter ||
    Boolean(kw);

  const [rows, total] = await Promise.all([
    repo.findMany({
      ...(hasAnyFilter
        ? {
            filter: (f) => {
              const clauses = [];
              if (hasGroup)
                clauses.push(f.string('domainGroup').eq(query.domainGroup!));
              if (hasUnit) clauses.push(f.string('unitKey').eq(query.unitKey!));
              if (hasSource) {
                clauses.push(
                  query.source === 'mock'
                    ? f.boolean('isMock').isTrue()
                    : f.boolean('isMock').isFalse(),
                );
              }
              if (onlyMissingProject) {
                clauses.push(f.string('projectCode').empty());
              } else if (hasProject) {
                clauses.push(
                  f.string('projectCode').includes(query.projectCode!.trim()),
                );
              }
              if (hasFieldFilter && validFilterField) {
                clauses.push(f.string(validFilterField).includes(filterVal));
              }
              if (kw) {
                clauses.push(
                  f.or([
                    f.string('docCode').includes(kw),
                    f.string('partnerName').includes(kw),
                    f.string('projectCode').includes(kw),
                    f.string('materialName').includes(kw),
                    f.string('ownerName').includes(kw),
                  ]),
                );
              }
              return f.and(clauses);
            },
          }
        : {}),
      sort: (s) => s.field('syncedAt').desc(),
      limit: query.pageSize,
      offset,
    }),
    repo.count(
      hasAnyFilter
        ? {
            filter: (f) => {
              const clauses = [];
              if (hasGroup)
                clauses.push(f.string('domainGroup').eq(query.domainGroup!));
              if (hasUnit) clauses.push(f.string('unitKey').eq(query.unitKey!));
              if (hasSource) {
                clauses.push(
                  query.source === 'mock'
                    ? f.boolean('isMock').isTrue()
                    : f.boolean('isMock').isFalse(),
                );
              }
              if (onlyMissingProject) {
                clauses.push(f.string('projectCode').empty());
              } else if (hasProject) {
                clauses.push(
                  f.string('projectCode').includes(query.projectCode!.trim()),
                );
              }
              if (hasFieldFilter && validFilterField) {
                clauses.push(f.string(validFilterField).includes(filterVal));
              }
              if (kw) {
                clauses.push(
                  f.or([
                    f.string('docCode').includes(kw),
                    f.string('partnerName').includes(kw),
                    f.string('projectCode').includes(kw),
                    f.string('materialName').includes(kw),
                    f.string('ownerName').includes(kw),
                  ]),
                );
              }
              return f.and(clauses);
            },
          }
        : {},
    ),
  ]);

  const titleMap = getUnitTitleMap();
  return {
    rows: rows.map((r) => {
      const uk = String(r.unitKey ?? '');
      return {
        ...(r as YsRecordRow),
        unitKey: uk,
        unitTitle: titleMap.get(uk) ?? uk,
        qty: toNum(r.qty),
        amount: toNum(r.amount),
        isMock: toBool(r.isMock),
        syncedAt: toIso(r.syncedAt) ?? '',
      };
    }),
    total,
  };
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : '';
  // 防 Excel 公式注入（保留负数如 -123.45 原样）
  if (/^[=@\t\r]/u.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/u.test(str)) {
    return `"${str.replace(/"/gu, '""')}"`;
  }
  return str;
}

const DEFAULT_EXPORT_COLUMNS = [
  'unitTitle',
  'docCode',
  'projectCode',
  'partnerName',
  'materialCode',
  'materialName',
  'qty',
  'amount',
  'status',
  'orgName',
  'ownerName',
  'docDate',
  'pubts',
] as const;

export async function exportYsSyncedRecordsCsv(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly domainGroup?: string;
    readonly unitKey?: string;
    readonly projectCode?: string;
    readonly missingProjectCode?: boolean;
    readonly source?: 'all' | 'real' | 'mock';
    readonly filterField?: string;
    readonly filterValue?: string;
    readonly q?: string;
    readonly columns?: readonly string[];
    readonly maxRows?: number;
  },
): Promise<{
  readonly csv: string;
  readonly exportedCount: number;
  readonly totalMatched: number;
  readonly truncated: boolean;
  readonly filename: string;
}> {
  const maxRows = Math.min(10_000, Math.max(1, query.maxRows ?? 5_000));
  const batchSize = 500;
  const collected: Array<
    Awaited<ReturnType<typeof listYsSyncedRecords>>['rows'][number]
  > = [];
  let totalMatched = 0;
  let page = 1;

  while (collected.length < maxRows) {
    const res = await listYsSyncedRecords(database, policy, {
      page,
      pageSize: Math.min(batchSize, maxRows - collected.length),
      domainGroup: query.domainGroup,
      unitKey: query.unitKey,
      projectCode: query.projectCode,
      missingProjectCode: query.missingProjectCode,
      source: query.source,
      filterField: query.filterField,
      filterValue: query.filterValue,
      q: query.q,
    });
    if (page === 1) totalMatched = res.total;
    if (res.rows.length === 0) break;
    collected.push(...res.rows);
    if (res.rows.length < batchSize || collected.length >= res.total) break;
    page += 1;
  }

  const columns =
    query.columns && query.columns.length > 0
      ? query.columns
      : [...DEFAULT_EXPORT_COLUMNS];

  const stdLabelMap = new Map(
    STANDARD_RECORD_FIELDS.map((f) => [f.key, f.label]),
  );
  const headerLabels = columns.map((col) => {
    if (col.startsWith('raw.')) {
      const rawKey = col.slice(4);
      return RAW_FIELD_LABELS[rawKey] ?? rawKey;
    }
    return stdLabelMap.get(col) ?? col;
  });

  const lines: string[] = [headerLabels.map(escapeCsvCell).join(',')];

  for (const row of collected) {
    let parsedRaw: Record<string, unknown> | null = null;
    const getRawVal = (rawKey: string): string => {
      if (!parsedRaw && row.rawPayload) {
        try {
          const parsed = JSON.parse(row.rawPayload) as Record<string, unknown>;
          parsedRaw =
            parsed &&
            typeof parsed === 'object' &&
            'line' in parsed &&
            parsed.line &&
            typeof parsed.line === 'object'
              ? {
                  ...(parsed.head && typeof parsed.head === 'object'
                    ? (parsed.head as Record<string, unknown>)
                    : {}),
                  ...(parsed.line as Record<string, unknown>),
                }
              : parsed;
        } catch {
          parsedRaw = {};
        }
      }
      if (!parsedRaw) return '';
      return formatRawSample(parsedRaw[rawKey]);
    };

    const rowMap: Readonly<Record<string, unknown>> = {
      unitTitle: row.unitTitle,
      docCode: row.docCode,
      projectCode: row.projectCode ?? '',
      partnerName: row.partnerName ?? '',
      materialCode: row.materialCode ?? '',
      materialName: row.materialName ?? '',
      qty: row.qty,
      amount: row.amount,
      status: row.status ?? '',
      orgName: row.orgName ?? '',
      ownerName: row.ownerName ?? '',
      docDate: row.docDate ?? '',
      pubts: row.pubts ?? '',
    };

    const cells = columns.map((col) => {
      if (col.startsWith('raw.')) {
        return escapeCsvCell(getRawVal(col.slice(4)));
      }
      return escapeCsvCell(rowMap[col] ?? '');
    });
    lines.push(cells.join(','));
  }

  const scopeTag =
    query.unitKey && query.unitKey !== 'all'
      ? query.unitKey
      : query.domainGroup && query.domainGroup !== 'all'
        ? `domain-${query.domainGroup}`
        : 'all';
  const stamp = formatNowYmdHms(new Date()).replace(/[-: ]/gu, '').slice(0, 12);

  return {
    csv: `\uFEFF${lines.join('\r\n')}`,
    exportedCount: collected.length,
    totalMatched,
    truncated: totalMatched > collected.length,
    filename: `ys-${scopeTag}-${stamp}.csv`,
  };
}

export async function exportYsAnomaliesCsv(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly status?: string;
    readonly category?: 'all' | 'sync_error' | 'data_health';
    readonly domainGroup?: string;
    readonly unitKey?: string;
    readonly q?: string;
  },
): Promise<{
  readonly csv: string;
  readonly exportedCount: number;
  readonly totalMatched: number;
  readonly filename: string;
}> {
  const res = await listYsAnomalies(database, policy, {
    page: 1,
    pageSize: 500,
    status: query.status,
    category: query.category,
    domainGroup: query.domainGroup,
    unitKey: query.unitKey,
    q: query.q,
  });

  const headers = [
    '异常分类',
    '严重级别',
    '业务表',
    '单据号',
    '项目编码',
    '检出问题标题',
    '详情与YS源信息',
    '上游溯源',
    '下游影响',
    '责任岗位',
    '经办人',
    '通知接收人',
    '通知状态',
    '处理状态',
    '检出时间',
  ];
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const r of res.rows) {
    lines.push(
      [
        r.category === 'sync_error' ? '拉取/同步异常' : '数据健康度',
        r.severity.toUpperCase(),
        r.unitTitle,
        r.docCode ?? '',
        r.projectCode ?? '',
        r.title,
        r.detail,
        r.upstreamImpact,
        r.downstreamImpact,
        r.ownerRoleTitle,
        r.ownerName ?? '',
        r.assigneeUserName ?? '',
        r.notificationStatus,
        r.status,
        r.detectedAt,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  const stamp = formatNowYmdHms(new Date()).replace(/[-: ]/gu, '').slice(0, 12);
  const tag =
    query.category && query.category !== 'all' ? query.category : 'all';
  return {
    csv: `\uFEFF${lines.join('\r\n')}`,
    exportedCount: res.rows.length,
    totalMatched: res.total,
    filename: `ys-anomalies-${tag}-${stamp}.csv`,
  };
}

export async function exportYsLogsCsv(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly status?: string;
    readonly domain?: string;
    readonly mode?: string;
    readonly q?: string;
  },
): Promise<{
  readonly csv: string;
  readonly exportedCount: number;
  readonly totalMatched: number;
  readonly filename: string;
}> {
  const conn = database.connection();
  const repo = conn.repository<SyncLogRecord>('syncYsLogs').withPolicy(policy);
  const hasStatus = Boolean(query.status && query.status !== 'all');
  const hasDomain = Boolean(query.domain && query.domain !== 'all');
  const hasMode = Boolean(query.mode && query.mode !== 'all');
  const kw = query.q?.trim() ?? '';
  const hasFilter = hasStatus || hasDomain || hasMode || Boolean(kw);

  const filterFn = (
    f: Parameters<
      Extract<
        NonNullable<Parameters<typeof repo.findMany>[0]>['filter'],
        (...args: never[]) => unknown
      >
    >[0],
  ) => {
    const clauses = [];
    if (hasStatus) clauses.push(f.string('status').eq(query.status!));
    if (hasDomain) clauses.push(f.string('domain').eq(query.domain!));
    if (hasMode) clauses.push(f.string('mode').eq(query.mode!));
    if (kw) {
      clauses.push(
        f.or([
          f.string('batchNo').includes(kw),
          f.string('domain').includes(kw),
          f.string('message').includes(kw),
        ]),
      );
    }
    return f.and(clauses);
  };

  const [rows, total] = await Promise.all([
    repo.findMany({
      ...(hasFilter ? { filter: filterFn } : {}),
      sort: (s) => s.field('createdAt').desc(),
      limit: 2000,
    }),
    repo.count(hasFilter ? { filter: filterFn } : {}),
  ]);

  const headers = [
    '批次号',
    '同步单元',
    '数据源',
    '结果',
    '处理条数',
    '耗时(ms)',
    '详情说明',
    '执行时间',
  ];
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const r of rows) {
    lines.push(
      [
        r.batchNo,
        r.domain,
        r.mode,
        r.status,
        r.recordCount,
        r.durationMs,
        r.message ?? '',
        toIso(r.createdAt) ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  const stamp = formatNowYmdHms(new Date()).replace(/[-: ]/gu, '').slice(0, 12);
  return {
    csv: `\uFEFF${lines.join('\r\n')}`,
    exportedCount: rows.length,
    totalMatched: total,
    filename: `ys-logs-${stamp}.csv`,
  };
}

function buildUpstreamDownstreamImpact(
  unit: YsCapabilityUnit,
  ruleSummary: { upstreamNote: string; downstreamNote: string },
): { upstreamImpact: string; downstreamImpact: string } {
  const titleMap = getUnitTitleMap();
  const upNames = unit.upstreamUnits.map((k) => titleMap.get(k) ?? k);
  const downNames = unit.downstreamUnits.map((k) => titleMap.get(k) ?? k);

  const upChain =
    upNames.length > 0 ? `【${upNames.join(' → ')}】` : '【源头录入节点】';
  const downChain =
    downNames.length > 0
      ? `【${downNames.join(' → ')}】`
      : '【经营驾驶舱与财务期末总账】';

  return {
    upstreamImpact: `上游溯源 ${upChain}：${ruleSummary.upstreamNote}`,
    downstreamImpact: `下游影响 ${downChain}：${ruleSummary.downstreamNote}`,
  };
}

async function resolveAssigneeForUnit(
  conn: DatabaseConnection,
  ownerName: string | null,
  ownerRole: YsBusinessRole,
  fallbackUserId: string,
): Promise<{
  userId: string | null;
  userName: string | null;
  resolvedOwnerName: string | null;
}> {
  const orgRepo = conn.repository<YsOrgMemberRow>('syncYsOrgMembers');
  const members = await orgRepo.findMany({ limit: 300 });
  const localUsers = await getActiveLocalUsers(conn);

  if (ownerName) {
    const exact = members.find(
      (m) =>
        m.name === ownerName &&
        toBool(m.notifyEnabled) &&
        Boolean(m.nocobaseUserId),
    );
    if (exact) {
      return {
        userId: exact.nocobaseUserId,
        userName: exact.nocobaseUserName ?? exact.name,
        resolvedOwnerName: exact.name,
      };
    }
  }

  const byRole = members.find(
    (m) =>
      m.businessRole === ownerRole &&
      toBool(m.notifyEnabled) &&
      Boolean(m.nocobaseUserId),
  );
  if (byRole) {
    return {
      userId: byRole.nocobaseUserId,
      userName: byRole.nocobaseUserName ?? byRole.name,
      resolvedOwnerName: ownerName || byRole.name,
    };
  }

  const fallback =
    localUsers.find((u) => u.id === fallbackUserId) ?? localUsers[0] ?? null;
  return {
    userId: fallback?.id ?? null,
    userName: fallback?.displayName ?? null,
    resolvedOwnerName: ownerName || fallback?.displayName || null,
  };
}

export async function notifyAnomalyAssignee(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  anomalyId: string,
): Promise<{ sent: boolean; message: string }> {
  const conn = database.connection();
  const repo = conn.repository<YsAnomalyRow>('syncYsAnomalies');
  const anomaly = await repo.findOne({ filter: { id: anomalyId } });
  if (!anomaly) {
    throw new Error('未找到对应的异常记录');
  }

  if (!notificationService || !anomaly.assigneeUserId) {
    await repo.updateOne({
      filter: { id: anomaly.id },
      values: {
        notificationStatus: 'skipped',
        updatedAt: new Date(),
      },
    });
    return {
      sent: false,
      message: '未配置通知服务或该异常尚未绑定本地接收用户，已跳过发送。',
    };
  }

  const stamp = Date.now();
  const res = await notificationService.notify(YS_ANOMALY_NOTIFICATION_KIND, {
    to: [anomaly.assigneeUserId],
    data: {
      severity: anomaly.severity.toUpperCase(),
      unitTitle: anomaly.unitTitle,
      title: anomaly.title,
      detail: anomaly.detail,
      upstreamImpact: anomaly.upstreamImpact,
      downstreamImpact: anomaly.downstreamImpact,
      ownerRoleTitle:
        YS_BUSINESS_ROLE_LABELS[anomaly.ownerRole] ?? anomaly.ownerRole,
      ownerName: anomaly.ownerName ?? anomaly.assigneeUserName ?? '负责人',
    },
    target: { type: 'route', path: '/sync' },
    source: { type: 'syncYsAnomaly', referenceId: anomaly.id },
    idempotencyKey: `ys-anomaly-${anomaly.id}-${stamp}`,
  });

  const delivered = Boolean(res.send);
  await repo.updateOne({
    filter: { id: anomaly.id },
    values: {
      notificationStatus: delivered ? 'sent' : 'skipped',
      notifiedAt: delivered ? new Date() : anomaly.notifiedAt,
      updatedAt: new Date(),
    },
  });

  return {
    sent: delivered,
    message: delivered
      ? `已通过站内收件箱通知责任人【${anomaly.assigneeUserName ?? anomaly.assigneeUserId}】`
      : '目标用户无可用接收通道，已记录跳过状态',
  };
}

export async function runYsDataValidation(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  options: {
    readonly unitKey?: string;
    readonly operatorId: string;
    readonly autoNotify?: boolean;
  },
) {
  const conn = database.connection();
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const wmRepo = conn.repository<WatermarkRecord>('syncYsWatermarks');
  const anomalyRepo = conn.repository<YsAnomalyRow>('syncYsAnomalies');

  const orgCount = await conn.repository('syncYsOrgMembers').count();
  if (orgCount === 0) {
    await syncYsOrgAndRoles(database, { operatorId: options.operatorId });
  }

  const targetUnits = options.unitKey
    ? YS_CAPABILITY_UNITS.filter((u) => u.unitKey === options.unitKey)
    : [...YS_CAPABILITY_UNITS];

  const createdOrUpdatedIds: string[] = [];
  const newlyCreatedIds: string[] = [];
  const now = new Date();

  const upsertAnomaly = async (candidate: {
    fingerprint: string;
    ruleCode: string;
    severity: 'high' | 'medium' | 'low';
    unit: YsCapabilityUnit;
    docCode: string | null;
    projectCode: string | null;
    ownerName: string | null;
    title: string;
    detail: string;
    upstreamNote: string;
    downstreamNote: string;
  }) => {
    const impact = buildUpstreamDownstreamImpact(candidate.unit, {
      upstreamNote: candidate.upstreamNote,
      downstreamNote: candidate.downstreamNote,
    });
    const assignee = await resolveAssigneeForUnit(
      conn,
      candidate.ownerName,
      candidate.unit.ownerRole,
      options.operatorId,
    );

    const existing = await anomalyRepo.findOne({
      filter: { fingerprint: candidate.fingerprint },
    });

    if (existing) {
      await anomalyRepo.updateOne({
        filter: { id: existing.id },
        values: {
          severity: candidate.severity,
          title: candidate.title,
          detail: candidate.detail,
          upstreamImpact: impact.upstreamImpact,
          downstreamImpact: impact.downstreamImpact,
          ownerName: assignee.resolvedOwnerName,
          assigneeUserId: assignee.userId,
          assigneeUserName: assignee.userName,
          status: 'open',
          updatedAt: now,
        },
      });
      createdOrUpdatedIds.push(existing.id);
    } else {
      const id = `ysa-${randomUUID()}`;
      await anomalyRepo.createOne({
        values: {
          id,
          fingerprint: candidate.fingerprint,
          ruleCode: candidate.ruleCode,
          severity: candidate.severity,
          domainGroup: candidate.unit.domainGroup,
          unitKey: candidate.unit.unitKey,
          unitTitle: candidate.unit.title,
          docCode: candidate.docCode,
          projectCode: candidate.projectCode,
          title: candidate.title,
          detail: candidate.detail,
          upstreamImpact: impact.upstreamImpact,
          downstreamImpact: impact.downstreamImpact,
          ownerRole: candidate.unit.ownerRole,
          ownerName: assignee.resolvedOwnerName,
          assigneeUserId: assignee.userId,
          assigneeUserName: assignee.userName,
          notificationStatus: 'pending',
          notifiedAt: null,
          status: 'open',
          detectedAt: now,
          updatedAt: now,
        },
      });
      createdOrUpdatedIds.push(id);
      newlyCreatedIds.push(id);
    }
  };

  // 预取已同步项目编码集合（用于跨表主档存在性校验）
  const projectRows = await recRepo.findMany({
    filter: { unitKey: 'master_project' },
    limit: 2000,
  });
  const knownProjectCodes = new Set(
    projectRows
      .map((p) => (p.projectCode || p.docCode || '').trim())
      .filter(Boolean),
  );

  for (const unit of targetUnits) {
    // 规则 1：同步状态失败或鉴权参数阻断（拉取异常类）
    const wm = await wmRepo.findOne({ filter: { domain: unit.unitKey } });
    if (wm && wm.status === 'failed' && wm.lastError) {
      const existingSyncErr = await anomalyRepo.findOne({
        filter: { fingerprint: `sync_error::${unit.unitKey}`, status: 'open' },
      });
      // 若同步过程已记录含 YS 源接口/请求参数的详细拉取异常，不以简短报错覆盖
      if (!existingSyncErr || !existingSyncErr.detail.includes('YS源接口：')) {
        await upsertAnomaly({
          fingerprint: `sync_error::${unit.unitKey}`,
          ruleCode: 'auth_or_api_error',
          severity: 'high',
          unit,
          docCode: null,
          projectCode: null,
          ownerName: null,
          title: `【${unit.title}】接口拉取失败（配置/参数或远端异常）`,
          detail: wm.lastError,
          upstreamNote:
            '属同步拉取链路异常（非业务数据健康度问题），请核对 YonSuite 接口参数或服务状态后重试。',
          downstreamNote: `该表未能刷新最新水位线，但不影响其余业务表继续同步；下游依赖【${unit.title}】的报表暂按历史快照展示。`,
        });
      }
    } else if (wm && wm.status === 'succeeded') {
      const staleSyncErr = await anomalyRepo.findOne({
        filter: { fingerprint: `sync_error::${unit.unitKey}`, status: 'open' },
      });
      if (staleSyncErr) {
        await anomalyRepo.updateOne({
          filter: { id: staleSyncErr.id },
          values: { status: 'resolved', updatedAt: now },
        });
      }
    }

    const rows = await recRepo.findMany({
      filter: { unitKey: unit.unitKey },
      limit: 1000,
    });
    if (rows.length === 0) continue;

    // 规则 2：必挂项目编码的工程业务单据缺失 projectCode
    if (unit.requireProjectCode) {
      const missingPrj = rows.filter(
        (r) => !r.projectCode || r.projectCode.trim() === '',
      );
      if (missingPrj.length > 0) {
        const sample = missingPrj[0];
        if (!sample) continue;
        const sampleCodes = Array.from(
          new Set(missingPrj.slice(0, 4).map((r) => r.docCode)),
        ).join('、');
        await upsertAnomaly({
          fingerprint: `missing_prj::${unit.unitKey}`,
          ruleCode: 'missing_project_code',
          severity: 'high',
          unit,
          docCode: sample.docCode,
          projectCode: null,
          ownerName: sample.ownerName,
          title: `【${unit.title}】检出 ${missingPrj.length} 条明细缺失项目编码`,
          detail: `抽样单据号：${sampleCodes}。工程成套业务要求核心单据 100% 绑定项目编码以核算单项目毛利与防挪料。`,
          upstreamNote:
            '源头立项或上游推单时未带入项目档案编码（project_code），需经办人在 YonSuite 补齐项目辅助项。',
          downstreamNote:
            '将直接导致下游单项目动态成本穿透漏计、专料防跨项目挪用台账失灵及财务期末按项目归集损益断链。',
        });
      }
    }

    // 规则 3：单据挂接的项目编码在项目主档中未注册（当项目主档已有同步数据时生效）
    if (unit.requireProjectCode && knownProjectCodes.size > 0) {
      const orphanPrj = rows.filter(
        (r) =>
          r.projectCode &&
          r.projectCode.trim() !== '' &&
          !knownProjectCodes.has(r.projectCode.trim()),
      );
      if (orphanPrj.length > 0) {
        const first = orphanPrj[0];
        if (!first) continue;
        await upsertAnomaly({
          fingerprint: `orphan_prj::${unit.unitKey}::${first.projectCode}`,
          ruleCode: 'upstream_project_unregistered',
          severity: 'medium',
          unit,
          docCode: first.docCode,
          projectCode: first.projectCode,
          ownerName: first.ownerName,
          title: `【${unit.title}】关联的项目编码 ${first.projectCode} 未在本地项目主档命中`,
          detail: `共 ${orphanPrj.length} 条记录指向 ${first.projectCode}（例：${first.docCode}），请先增量同步【项目主档案】或核查编码拼写不一致。`,
          upstreamNote:
            '需核查【项目主档案】是否新建未同步，或业务单据手工录入了非标准项目号。',
          downstreamNote:
            '驾驶舱按项目主档汇总收入、采购与领料成本时，该批单据将沦为无主游离成本。',
        });
      }
    }
  }

  // 规则 4：跨阶段销售收入 vs (采购 + 出库) 成本超支预警
  const salesRows = await recRepo.findMany({
    filter: { unitKey: 'sales_order' },
    limit: 1000,
  });
  const poRows = await recRepo.findMany({
    filter: { unitKey: 'scm_purchase_order' },
    limit: 1000,
  });
  if (salesRows.length > 0 && poRows.length > 0) {
    const salesByPrj = new Map<string, number>();
    for (const s of salesRows) {
      if (!s.projectCode) continue;
      salesByPrj.set(
        s.projectCode,
        (salesByPrj.get(s.projectCode) ?? 0) + toNum(s.amount),
      );
    }
    const poByPrj = new Map<
      string,
      { sum: number; owner: string | null; doc: string }
    >();
    for (const p of poRows) {
      if (!p.projectCode) continue;
      const cur = poByPrj.get(p.projectCode) ?? {
        sum: 0,
        owner: p.ownerName,
        doc: p.docCode,
      };
      cur.sum += toNum(p.amount);
      poByPrj.set(p.projectCode, cur);
    }

    const poUnit = getCapabilityUnit('scm_purchase_order')!;
    for (const [prj, poStat] of poByPrj.entries()) {
      const salesSum = salesByPrj.get(prj);
      if (salesSum && salesSum > 0 && poStat.sum > salesSum * 0.9) {
        await upsertAnomaly({
          fingerprint: `budget_overrun::${prj}`,
          ruleCode: 'budget_overrun',
          severity: 'high',
          unit: poUnit,
          docCode: poStat.doc,
          projectCode: prj,
          ownerName: poStat.owner,
          title: `项目 ${prj} 累计采购额已达销售订单总额 ${Math.round((poStat.sum / salesSum) * 100)}%（超支预警）`,
          detail: `销售订单总额 ¥${salesSum.toLocaleString('zh-CN')}，当前采购订单累计 ¥${poStat.sum.toLocaleString('zh-CN')}，已突破 90% 安全毛利红线。`,
          upstreamNote:
            '需核查上游是否存在现场变更增补（VO）尚未补录销售订单，或工程 BOM 定额超标。',
          downstreamNote:
            '下游【应付事务 → 付款单】面临资金垫资倒挂与项目毛利亏损风险，建议财务与 PMO 介入复核。',
        });
      }
    }
  }

  let notifiedCount = 0;
  if (options.autoNotify !== false) {
    for (const id of newlyCreatedIds) {
      const res = await notifyAnomalyAssignee(
        database,
        notificationService,
        id,
      );
      if (res.sent) notifiedCount += 1;
    }
  }

  const totalOpen = await anomalyRepo.count({ filter: { status: 'open' } });
  return {
    checkedUnits: targetUnits.length,
    upsertedAnomalies: createdOrUpdatedIds.length,
    newlyNotified: notifiedCount,
    totalOpen,
  };
}

export async function listYsAnomalies(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: {
    readonly page: number;
    readonly pageSize: number;
    readonly status?: string;
    readonly category?: 'all' | 'sync_error' | 'data_health';
    readonly domainGroup?: string;
    readonly unitKey?: string;
    readonly q?: string;
  },
) {
  const conn = database.connection();
  const repo = conn
    .repository<YsAnomalyRow>('syncYsAnomalies')
    .withPolicy(policy);
  const offset = (query.page - 1) * query.pageSize;

  const hasStatus = Boolean(query.status && query.status !== 'all');
  const hasGroup = Boolean(query.domainGroup && query.domainGroup !== 'all');
  const hasUnit = Boolean(query.unitKey && query.unitKey !== 'all');
  const hasCategory =
    query.category === 'sync_error' || query.category === 'data_health';
  const kw = query.q?.trim() ?? '';
  const hasAnyFilter = hasStatus || hasGroup || hasUnit || Boolean(kw);

  const allMatched = await repo.findMany({
    ...(hasAnyFilter
      ? {
          filter: (f) => {
            const clauses = [];
            if (hasStatus) clauses.push(f.string('status').eq(query.status!));
            if (hasGroup)
              clauses.push(f.string('domainGroup').eq(query.domainGroup!));
            if (hasUnit) clauses.push(f.string('unitKey').eq(query.unitKey!));
            if (kw) {
              clauses.push(
                f.or([
                  f.string('title').includes(kw),
                  f.string('unitTitle').includes(kw),
                  f.string('projectCode').includes(kw),
                  f.string('docCode').includes(kw),
                ]),
              );
            }
            return f.and(clauses);
          },
        }
      : {}),
    sort: (s) => s.field('updatedAt').desc(),
    limit: 500,
  });

  const filtered = hasCategory
    ? allMatched.filter(
        (r) => classifyAnomalyCategory(r.ruleCode ?? '') === query.category,
      )
    : allMatched;

  const total = filtered.length;
  const pageRows = filtered.slice(offset, offset + query.pageSize);

  return {
    rows: pageRows.map((r) => {
      const role: YsBusinessRole = r.ownerRole ?? 'admin';
      return {
        ...(r as YsAnomalyRow),
        category: classifyAnomalyCategory(r.ruleCode ?? ''),
        ownerRole: role,
        ownerRoleTitle: YS_BUSINESS_ROLE_LABELS[role] ?? role,
        notifiedAt: toIso(r.notifiedAt),
        detectedAt: toIso(r.detectedAt) ?? '',
        updatedAt: toIso(r.updatedAt) ?? '',
      };
    }),
    total,
  };
}

export async function resolveYsAnomaly(database: DatabaseManager, id: string) {
  const conn = database.connection();
  const repo = conn.repository<YsAnomalyRow>('syncYsAnomalies');
  const existing = await repo.findOne({ filter: { id } });
  if (!existing) {
    throw new Error('未找到对应的异常记录');
  }
  await repo.updateOne({
    filter: { id },
    values: {
      status: existing.status === 'resolved' ? 'open' : 'resolved',
      updatedAt: new Date(),
    },
  });
  const updated = await repo.findOne({ filter: { id } });
  return {
    ...updated!,
    category: classifyAnomalyCategory(updated!.ruleCode),
    ownerRoleTitle:
      YS_BUSINESS_ROLE_LABELS[updated!.ownerRole] ?? updated!.ownerRole,
    notifiedAt: toIso(updated!.notifiedAt),
    detectedAt: toIso(updated!.detectedAt) ?? '',
    updatedAt: toIso(updated!.updatedAt) ?? '',
  };
}

export interface YsUnitFieldOption {
  readonly key: string;
  readonly label: string;
  readonly source: 'standard' | 'raw';
  readonly defaultVisible: boolean;
  readonly sample: string;
}

export const STANDARD_RECORD_FIELDS: readonly YsUnitFieldOption[] = [
  {
    key: 'unitTitle',
    label: '业务表',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'docCode',
    label: '单据 / 档案编码',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'projectCode',
    label: '项目编码',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'partnerName',
    label: '往来单位 / 部门',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'materialName',
    label: '物料 / 名称摘要',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'materialCode',
    label: '物料编码',
    source: 'standard',
    defaultVisible: false,
    sample: '',
  },
  {
    key: 'qty',
    label: '数量',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'amount',
    label: '金额',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
  {
    key: 'status',
    label: '单据状态',
    source: 'standard',
    defaultVisible: false,
    sample: '',
  },
  {
    key: 'orgName',
    label: '组织名称',
    source: 'standard',
    defaultVisible: false,
    sample: '',
  },
  {
    key: 'ownerName',
    label: '经办人 / 制单人',
    source: 'standard',
    defaultVisible: false,
    sample: '',
  },
  {
    key: 'docDate',
    label: '单据日期',
    source: 'standard',
    defaultVisible: false,
    sample: '',
  },
  {
    key: 'pubts',
    label: 'YS 更新时间',
    source: 'standard',
    defaultVisible: true,
    sample: '',
  },
] as const;

const RAW_FIELD_LABELS: Readonly<Record<string, string>> = {
  code: '编码 (code)',
  name: '名称 (name)',
  vouchdate: '单据日期 (vouchdate)',
  billDate: '单据日期 (billDate)',
  pubts: '时间戳 (pubts)',
  statusName: '状态名称',
  verifystate: '审批状态',
  org_name: '组织名称',
  org_id_name: '所属组织',
  dept_id_name: '所属部门',
  vendor_name: '供应商名称',
  vendor_code: '供应商编码',
  agentId_name: '客户名称',
  customer_name: '客户名称',
  product_cCode: '物料编码',
  product_cName: '物料名称',
  qtyName: '主计量单位',
  oriTax: '原币税额',
  oriSum: '原币含税金额',
  natMoney: '本币无税金额',
  listOriSum: '含税金额',
  memo: '备注',
  mobile: '手机号',
  email: '邮箱',
  pocode: '采购订单号',
  wbsName: 'WBS / 项目名称',
  bustype_name: '业务类型',
  trantype_name: '交易类型',
  stockStatusDoc_name: '库存状态',
  currentqty: '现存量',
};

function formatRawSample(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.slice(0, 60);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object' && !Array.isArray(v)) {
    const unwrapped = unwrapYsText(v);
    if (unwrapped) return unwrapped.slice(0, 60);
  }
  return '';
}

export async function getYsUnitFieldCatalog(
  database: DatabaseManager,
  unitKey: string,
) {
  const unit = getCapabilityUnit(unitKey);
  if (!unit) {
    throw new Error(`未注册的 YonSuite 业务能力单元: ${unitKey}`);
  }
  const conn = database.connection();
  const recRepo = conn.repository<YsRecordRow>('syncYsRecords');
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');

  const [samples, cfg] = await Promise.all([
    recRepo.findMany({
      filter: { unitKey },
      sort: (s) => s.field('syncedAt').desc(),
      limit: 20,
    }),
    cfgRepo.findOne({ filter: { id: unitKey } }),
  ]);

  const rawFieldSamples = new Map<string, string>();
  for (const row of samples) {
    if (!row.rawPayload) continue;
    try {
      const parsed = JSON.parse(row.rawPayload) as Record<string, unknown>;
      const targetObj =
        parsed &&
        typeof parsed === 'object' &&
        'line' in parsed &&
        parsed.line &&
        typeof parsed.line === 'object'
          ? {
              ...(parsed.head && typeof parsed.head === 'object'
                ? (parsed.head as Record<string, unknown>)
                : {}),
              ...(parsed.line as Record<string, unknown>),
            }
          : parsed;
      for (const [k, v] of Object.entries(targetObj)) {
        if (!k || k === 'children' || k.length > 64) continue;
        if (Array.isArray(v)) continue;
        const sample = formatRawSample(v);
        if (!sample && rawFieldSamples.has(k)) continue;
        if (typeof v === 'object' && v !== null && sample === '') {
          continue;
        }
        if (!rawFieldSamples.has(k) || (!rawFieldSamples.get(k) && sample)) {
          rawFieldSamples.set(k, sample);
        }
      }
    } catch {
      // ignore invalid payload
    }
  }

  const rawFields: YsUnitFieldOption[] = Array.from(rawFieldSamples.entries())
    .sort(([a], [b]) => {
      const aKnown = a in RAW_FIELD_LABELS ? 0 : 1;
      const bKnown = b in RAW_FIELD_LABELS ? 0 : 1;
      if (aKnown !== bKnown) return aKnown - bKnown;
      return a.localeCompare(b);
    })
    .slice(0, 80)
    .map(([k, sample]) => ({
      key: `raw.${k}`,
      label: RAW_FIELD_LABELS[k] ?? k,
      source: 'raw' as const,
      defaultVisible: false,
      sample,
    }));

  const savedColumns = parseVisibleColumns(cfg?.visibleColumns);
  const defaultVisibleColumns = STANDARD_RECORD_FIELDS.filter(
    (f) => f.defaultVisible,
  ).map((f) => f.key);

  return {
    unitKey: unit.unitKey,
    unitTitle: unit.title,
    sampleCount: samples.length,
    visibleColumns: savedColumns ?? defaultVisibleColumns,
    fields: [...STANDARD_RECORD_FIELDS, ...rawFields],
  };
}

export async function runDueYsAutoSyncUnits(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  options?: { readonly maxUnitsPerTick?: number; readonly operatorId?: string },
) {
  const settings = await getYsSyncSettings(database);
  if (!settings.autoSyncEnabled) {
    return {
      skipped: true as const,
      reason: 'global-auto-sync-disabled',
      syncedUnits: [] as string[],
      fetched: 0,
      inserted: 0,
      updated: 0,
      failedCount: 0,
    };
  }

  const conn = database.connection();
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const allConfigs = await cfgRepo.findMany({ limit: 200 });
  const nowMs = Date.now();

  const dueConfigs = allConfigs
    .filter((c) => {
      if (!toBool(c.autoSyncEnabled)) return false;
      if (!getCapabilityUnit(c.id)) return false;
      if (runningUnits.has(c.id)) return false;
      if (!c.nextRunAt) return true;
      const t = new Date(c.nextRunAt).getTime();
      return Number.isNaN(t) || t <= nowMs;
    })
    .sort((a, b) => {
      const ta = a.nextRunAt ? new Date(a.nextRunAt).getTime() : 0;
      const tb = b.nextRunAt ? new Date(b.nextRunAt).getTime() : 0;
      return ta - tb;
    });

  if (dueConfigs.length === 0) {
    return {
      skipped: true as const,
      reason: 'no-units-due',
      syncedUnits: [] as string[],
      fetched: 0,
      inserted: 0,
      updated: 0,
      failedCount: 0,
    };
  }

  const maxUnits = Math.min(
    15,
    Math.max(1, Math.floor(options?.maxUnitsPerTick ?? 5) || 5),
  );
  const selected = dueConfigs.slice(0, maxUnits);
  const syncedUnits: string[] = [];
  let fetched = 0;
  let inserted = 0;
  let updated = 0;
  let failedCount = 0;

  for (const cfg of selected) {
    try {
      const res = await syncYsCapabilityUnit(database, notificationService, {
        unitKey: cfg.id,
        mode: 'incremental',
        operatorId: options?.operatorId ?? 'scheduler:ys-auto-sync',
      });
      syncedUnits.push(res.unitKey);
      fetched += res.fetched;
      inserted += res.inserted;
      updated += res.updated;
      if (res.status === 'failed') failedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  return {
    skipped: false as const,
    reason: null,
    syncedUnits,
    fetched,
    inserted,
    updated,
    failedCount,
  };
}

export async function triggerYsBatchSync(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  input: {
    readonly scope: 'all' | 'domainGroup' | 'autoEnabled' | 'units';
    readonly domainGroup?: string;
    readonly unitKeys?: readonly string[];
    readonly mode?: 'incremental' | 'full';
    readonly operatorId: string;
  },
) {
  const conn = database.connection();
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  let targetUnitKeys: string[];

  if (input.scope === 'units' && input.unitKeys && input.unitKeys.length > 0) {
    targetUnitKeys = input.unitKeys.filter((k) =>
      Boolean(getCapabilityUnit(k)),
    );
  } else if (
    input.scope === 'domainGroup' &&
    input.domainGroup &&
    input.domainGroup !== 'all'
  ) {
    targetUnitKeys = YS_CAPABILITY_UNITS.filter(
      (u) => u.domainGroup === input.domainGroup,
    ).map((u) => u.unitKey);
  } else if (input.scope === 'autoEnabled') {
    const cfgs = await cfgRepo.findMany({ limit: 200 });
    targetUnitKeys = cfgs
      .filter(
        (c) => toBool(c.autoSyncEnabled) && Boolean(getCapabilityUnit(c.id)),
      )
      .map((c) => c.id);
  } else {
    targetUnitKeys = YS_CAPABILITY_UNITS.map((u) => u.unitKey);
  }

  const results: Array<{
    readonly unitKey: string;
    readonly unitTitle: string;
    readonly status: 'succeeded' | 'failed' | 'skipped';
    readonly fetched: number;
    readonly localRows: number;
    readonly message: string;
  }> = [];

  let succeededCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let totalFetched = 0;
  let totalInserted = 0;
  let totalUpdated = 0;

  for (const unitKey of targetUnitKeys) {
    const unit = getCapabilityUnit(unitKey);
    if (!unit) continue;
    if (runningUnits.has(unitKey)) {
      skippedCount += 1;
      results.push({
        unitKey,
        unitTitle: unit.title,
        status: 'skipped',
        fetched: 0,
        localRows: 0,
        message: '正在同步中，已跳过并发重复执行',
      });
      continue;
    }

    try {
      const res = await syncYsCapabilityUnit(database, notificationService, {
        unitKey,
        mode: input.mode ?? 'incremental',
        operatorId: input.operatorId,
        skipAutoValidate: true,
      });
      totalFetched += res.fetched;
      totalInserted += res.inserted;
      totalUpdated += res.updated;
      if (res.status === 'succeeded') {
        succeededCount += 1;
      } else {
        failedCount += 1;
      }
      results.push({
        unitKey: res.unitKey,
        unitTitle: res.unitTitle,
        status: res.status,
        fetched: res.fetched,
        localRows: res.localRows,
        message: res.message,
      });
    } catch (error) {
      failedCount += 1;
      results.push({
        unitKey,
        unitTitle: unit.title,
        status: 'failed',
        fetched: 0,
        localRows: 0,
        message: error instanceof Error ? error.message : '同步失败',
      });
    }
  }

  // 批量同步完成后统一执行一次跨表校验与异常通知
  const settings = await getYsSyncSettings(database);
  if (succeededCount > 0) {
    await runYsDataValidation(database, notificationService, {
      operatorId: input.operatorId,
      autoNotify: settings.autoNotifyOnAnomaly,
    });
  }

  return {
    scope: input.scope,
    totalRequested: targetUnitKeys.length,
    succeededCount,
    failedCount,
    skippedCount,
    totalFetched,
    totalInserted,
    totalUpdated,
    results,
  };
}

export async function batchUpdateYsUnitsAutoSync(
  database: DatabaseManager,
  input: {
    readonly enabled: boolean;
    readonly intervalMinutes?: number;
    readonly scope?: 'all' | 'unfinished' | 'domainGroup';
    readonly domainGroup?: string;
    readonly operatorId?: string;
  },
) {
  const settings = await getYsSyncSettings(database);
  const conn = database.connection();
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const existingCfgs = await cfgRepo.findMany({ limit: 200 });
  const cfgMap = new Map(existingCfgs.map((c) => [c.id, c]));

  const scope = input.scope ?? 'all';
  const targetUnits = YS_CAPABILITY_UNITS.filter((u) => {
    if (
      scope === 'domainGroup' &&
      input.domainGroup &&
      input.domainGroup !== 'all'
    ) {
      return u.domainGroup === input.domainGroup;
    }
    if (scope === 'unfinished') {
      const cfg = cfgMap.get(u.unitKey);
      return !cfg || !toBool(cfg.backfillDone);
    }
    return true;
  });

  const interval = clampIntervalMinutes(
    input.intervalMinutes ?? settings.defaultIntervalMinutes,
    settings.defaultIntervalMinutes,
  );
  const now = new Date();
  let updatedCount = 0;

  for (const unit of targetUnits) {
    const cfg = await ensureUnitConfig(conn, unit.unitKey, interval);
    await cfgRepo.updateOne({
      filter: { id: cfg.id },
      values: {
        autoSyncEnabled: input.enabled,
        intervalMinutes:
          input.intervalMinutes !== undefined ? interval : cfg.intervalMinutes,
        nextRunAt: input.enabled ? now : null,
        updatedAt: now,
      },
    });
    updatedCount += 1;
  }

  // 一键开启批量自动续拉时，确保全局定时自动同步总开关同步打开
  if (input.enabled && !settings.autoSyncEnabled) {
    await updateYsSyncSettings(database, {
      autoSyncEnabled: true,
      operatorId: input.operatorId ?? 'system',
    });
  }

  return {
    scope,
    enabled: input.enabled,
    updatedCount,
    intervalMinutes: interval,
  };
}

export interface YsBackgroundJobUnitProgress {
  readonly unitKey: string;
  readonly unitTitle: string;
  readonly status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  readonly backfillDone: boolean;
  readonly backfillNextPage: number;
  readonly localRows: number;
  readonly remoteTotal: number | null;
  readonly fetched: number;
  readonly message: string;
}

export interface YsBackgroundSyncJobSnapshot {
  readonly jobId: string | null;
  readonly status: 'idle' | 'running' | 'completed' | 'cancelled';
  readonly mode: 'until_all_done' | 'single_pass';
  readonly scope: 'all' | 'unfinished' | 'domainGroup' | 'units';
  readonly round: number;
  readonly pagesPerCycle: number;
  readonly totalUnits: number;
  readonly completedUnits: number;
  readonly failedUnits: number;
  readonly remainingUnits: number;
  readonly currentUnitKey: string | null;
  readonly currentUnitTitle: string | null;
  readonly totalFetched: number;
  readonly totalInserted: number;
  readonly totalUpdated: number;
  readonly totalSkippedRows: number;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly updatedAt: string;
  readonly message: string;
  readonly unitProgress: readonly YsBackgroundJobUnitProgress[];
}

interface InternalBgJob {
  jobId: string;
  status: 'running' | 'completed' | 'cancelled';
  cancelRequested: boolean;
  mode: 'until_all_done' | 'single_pass';
  scope: 'all' | 'unfinished' | 'domainGroup' | 'units';
  round: number;
  pagesPerCycle: number;
  targetUnitKeys: string[];
  completedKeys: Set<string>;
  failedKeys: Set<string>;
  currentUnitKey: string | null;
  currentUnitTitle: string | null;
  totalFetched: number;
  totalInserted: number;
  totalUpdated: number;
  totalSkippedRows: number;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
  message: string;
  unitProgressMap: Map<string, YsBackgroundJobUnitProgress>;
}

let activeBgJob: InternalBgJob | null = null;

function serializeBgJob(
  job: InternalBgJob | null,
): YsBackgroundSyncJobSnapshot {
  if (!job) {
    return {
      jobId: null,
      status: 'idle',
      mode: 'until_all_done',
      scope: 'unfinished',
      round: 0,
      pagesPerCycle: 5,
      totalUnits: 0,
      completedUnits: 0,
      failedUnits: 0,
      remainingUnits: 0,
      currentUnitKey: null,
      currentUnitTitle: null,
      totalFetched: 0,
      totalInserted: 0,
      totalUpdated: 0,
      totalSkippedRows: 0,
      startedAt: null,
      finishedAt: null,
      updatedAt: new Date().toISOString(),
      message: '当前无运行中的后台持续拉取任务',
      unitProgress: [],
    };
  }
  const totalUnits = job.targetUnitKeys.length;
  const completedUnits = job.completedKeys.size;
  const failedUnits = job.failedKeys.size;
  const remainingUnits = Math.max(0, totalUnits - completedUnits - failedUnits);
  return {
    jobId: job.jobId,
    status: job.status,
    mode: job.mode,
    scope: job.scope,
    round: job.round,
    pagesPerCycle: job.pagesPerCycle,
    totalUnits,
    completedUnits,
    failedUnits,
    remainingUnits,
    currentUnitKey: job.currentUnitKey,
    currentUnitTitle: job.currentUnitTitle,
    totalFetched: job.totalFetched,
    totalInserted: job.totalInserted,
    totalUpdated: job.totalUpdated,
    totalSkippedRows: job.totalSkippedRows,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    updatedAt: job.updatedAt,
    message: job.message,
    unitProgress: job.targetUnitKeys
      .map((k) => job.unitProgressMap.get(k))
      .filter((x): x is YsBackgroundJobUnitProgress => Boolean(x)),
  };
}

interface SyncYsBackfillJobRow {
  readonly id: string;
  readonly status: string;
  readonly mode: string;
  readonly scope: string;
  readonly round: number;
  readonly pagesPerCycle: number;
  readonly currentUnitKey: string | null;
  readonly currentUnitTitle: string | null;
  readonly totalFetched: number;
  readonly totalInserted: number;
  readonly totalUpdated: number;
  readonly totalSkippedRows: number;
  readonly message: string;
  readonly snapshotJson: string;
  readonly heartbeatAt: Date;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly updatedAt: Date;
}

async function persistBgJobToDb(
  database: DatabaseManager,
  job: InternalBgJob,
): Promise<void> {
  try {
    const repo = database
      .connection()
      .repository<SyncYsBackfillJobRow>('syncYsBackfillJobs');
    const snap = serializeBgJob(job);
    const now = new Date();
    const values: SyncYsBackfillJobRow = {
      id: job.jobId,
      status: job.status,
      mode: job.mode,
      scope: job.scope,
      round: job.round,
      pagesPerCycle: job.pagesPerCycle,
      currentUnitKey: job.currentUnitKey,
      currentUnitTitle: job.currentUnitTitle,
      totalFetched: job.totalFetched,
      totalInserted: job.totalInserted,
      totalUpdated: job.totalUpdated,
      totalSkippedRows: job.totalSkippedRows,
      message: job.message,
      snapshotJson: JSON.stringify(snap),
      heartbeatAt: now,
      startedAt: new Date(job.startedAt),
      finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
      updatedAt: now,
    };
    const existing = await repo.findOne({ filter: { id: job.jobId } });
    if (existing) {
      const { id: _id, ...updateValues } = values;
      await repo.updateOne({
        filter: { id: job.jobId },
        values: updateValues,
      });
    } else {
      await repo.createOne({ values });
    }
  } catch {
    // non-fatal if table not yet migrated in isolated unit test
  }
}

export function getYsBackgroundSyncJob(): YsBackgroundSyncJobSnapshot {
  return serializeBgJob(activeBgJob);
}

/**
 * 优先返回内存运行态；若服务重启导致内存态丢失，则从 PostgreSQL `syncYsBackfillJobs` 恢复最新任务快照，
 * 并将重启前遗留的 `running` 孤儿任务标记为 `cancelled`（所有单表页码断点均已落库，可一键续跑）。
 */
export async function getYsBackgroundSyncJobPersisted(
  database: DatabaseManager,
): Promise<YsBackgroundSyncJobSnapshot> {
  if (activeBgJob) {
    return serializeBgJob(activeBgJob);
  }
  try {
    const repo = database
      .connection()
      .repository<SyncYsBackfillJobRow>('syncYsBackfillJobs');
    const rows = await repo.findMany({
      sort: (s) => s.field('updatedAt').desc(),
      limit: 1,
    });
    const latest = rows[0];
    if (!latest) return serializeBgJob(null);
    const parsed = JSON.parse(
      latest.snapshotJson,
    ) as YsBackgroundSyncJobSnapshot;
    if (latest.status === 'running') {
      const nowIso = new Date().toISOString();
      const recoveredMsg = `上次后台任务在服务重启前中断（停在【${latest.currentUnitTitle ?? '队列中'}】，第 ${latest.round} 轮）；所有单表页码断点已保存在数据库，点击「后台持续回填」即可无损续跑。`;
      const recovered: YsBackgroundSyncJobSnapshot = {
        ...parsed,
        status: 'cancelled',
        currentUnitKey: null,
        currentUnitTitle: null,
        finishedAt: nowIso,
        updatedAt: nowIso,
        message: recoveredMsg,
      };
      await repo.updateOne({
        filter: { id: latest.id },
        values: {
          status: 'cancelled',
          currentUnitKey: null,
          currentUnitTitle: null,
          finishedAt: new Date(nowIso),
          updatedAt: new Date(nowIso),
          message: recoveredMsg,
          snapshotJson: JSON.stringify(recovered),
        },
      });
      return recovered;
    }
    return parsed;
  } catch {
    return serializeBgJob(null);
  }
}

export function cancelYsBackgroundSyncJob(): YsBackgroundSyncJobSnapshot {
  if (activeBgJob && activeBgJob.status === 'running') {
    activeBgJob.cancelRequested = true;
    activeBgJob.updatedAt = new Date().toISOString();
    activeBgJob.message = `正在安全停止（等待当前单元【${activeBgJob.currentUnitTitle ?? ''}】完成本页落库并保留断点）...`;
  }
  return serializeBgJob(activeBgJob);
}

export async function startYsBackgroundSyncJob(
  database: DatabaseManager,
  notificationService: NotificationService | null,
  input: {
    readonly mode?: 'until_all_done' | 'single_pass';
    readonly scope?: 'all' | 'unfinished' | 'domainGroup' | 'units';
    readonly domainGroup?: string;
    readonly unitKeys?: readonly string[];
    readonly pagesPerCycle?: number;
    readonly resetBackfill?: boolean;
    readonly operatorId: string;
  },
): Promise<YsBackgroundSyncJobSnapshot> {
  if (activeBgJob && activeBgJob.status === 'running') {
    return serializeBgJob(activeBgJob);
  }

  const conn = database.connection();
  const cfgRepo = conn.repository<YsUnitConfigRow>('syncYsUnitConfigs');
  const existingCfgs = await cfgRepo.findMany({ limit: 200 });
  const cfgMap = new Map(existingCfgs.map((c) => [c.id, c]));

  const mode = input.mode ?? 'until_all_done';
  const scope =
    input.scope ?? (mode === 'until_all_done' ? 'unfinished' : 'all');
  const pagesPerCycle = Math.min(
    20,
    Math.max(1, Math.floor(input.pagesPerCycle ?? 5) || 5),
  );

  let targetUnits: YsCapabilityUnit[];
  if (scope === 'units' && input.unitKeys && input.unitKeys.length > 0) {
    targetUnits = input.unitKeys
      .map((k) => getCapabilityUnit(k))
      .filter((u): u is YsCapabilityUnit => Boolean(u));
  } else if (
    scope === 'domainGroup' &&
    input.domainGroup &&
    input.domainGroup !== 'all'
  ) {
    targetUnits = YS_CAPABILITY_UNITS.filter(
      (u) => u.domainGroup === input.domainGroup,
    );
  } else if (scope === 'unfinished') {
    targetUnits = YS_CAPABILITY_UNITS.filter((u) => {
      const cfg = cfgMap.get(u.unitKey);
      return input.resetBackfill || !cfg || !toBool(cfg.backfillDone);
    });
  } else {
    targetUnits = [...YS_CAPABILITY_UNITS];
  }

  if (input.resetBackfill) {
    for (const u of targetUnits) {
      await updateYsUnitConfig(database, u.unitKey, { resetBackfill: true });
    }
  }

  // 按远端已知量级从小到大排序：中小表优先在第一轮全部拉完，大表在后续轮次稳步续拉
  const sortedUnits = [...targetUnits].sort((a, b) => {
    const ca = cfgMap.get(a.unitKey);
    const cb = cfgMap.get(b.unitKey);
    const ra = ca?.remoteTotal ?? 500;
    const rb = cb?.remoteTotal ?? 500;
    return ra - rb;
  });

  const nowIso = new Date().toISOString();
  const unitProgressMap = new Map<string, YsBackgroundJobUnitProgress>();
  for (const u of sortedUnits) {
    const cfg = cfgMap.get(u.unitKey);
    unitProgressMap.set(u.unitKey, {
      unitKey: u.unitKey,
      unitTitle: u.title,
      status: 'pending',
      backfillDone: !input.resetBackfill && toBool(cfg?.backfillDone),
      backfillNextPage: input.resetBackfill
        ? 1
        : Math.max(1, cfg?.backfillNextPage || 1),
      localRows: 0,
      remoteTotal: cfg?.remoteTotal ?? null,
      fetched: 0,
      message: '等待排队执行',
    });
  }

  const job: InternalBgJob = {
    jobId: `ysjob-${randomUUID().slice(0, 8)}`,
    status: sortedUnits.length === 0 ? 'completed' : 'running',
    cancelRequested: false,
    mode,
    scope,
    round: 0,
    pagesPerCycle,
    targetUnitKeys: sortedUnits.map((u) => u.unitKey),
    completedKeys: new Set(),
    failedKeys: new Set(),
    currentUnitKey: null,
    currentUnitTitle: null,
    totalFetched: 0,
    totalInserted: 0,
    totalUpdated: 0,
    totalSkippedRows: 0,
    startedAt: nowIso,
    finishedAt: sortedUnits.length === 0 ? nowIso : null,
    updatedAt: nowIso,
    message:
      sortedUnits.length === 0
        ? '所选范围内所有业务表均已完成历史回填，无需继续补采。'
        : `后台任务已启动：共 ${sortedUnits.length} 张表，每轮每表推进 ${pagesPerCycle} 页，自动跳过异常表不阻断。`,
    unitProgressMap,
  };
  activeBgJob = job;
  await persistBgJobToDb(database, job);

  if (sortedUnits.length === 0) {
    return serializeBgJob(job);
  }

  const runLoop = async () => {
    const maxRounds = mode === 'single_pass' ? 1 : 500;
    const transientFailures = new Map<string, number>();
    try {
      while (job.round < maxRounds && !job.cancelRequested) {
        const pendingKeys = job.targetUnitKeys.filter(
          (k) => !job.completedKeys.has(k) && !job.failedKeys.has(k),
        );
        if (pendingKeys.length === 0) break;

        job.round += 1;
        job.updatedAt = new Date().toISOString();

        for (const unitKey of pendingKeys) {
          if (job.cancelRequested) break;
          const unit = getCapabilityUnit(unitKey);
          if (!unit) {
            job.completedKeys.add(unitKey);
            continue;
          }

          if (runningUnits.has(unitKey)) {
            continue;
          }

          const prevProg = job.unitProgressMap.get(unitKey);
          job.currentUnitKey = unitKey;
          job.currentUnitTitle = unit.title;
          job.updatedAt = new Date().toISOString();
          job.message = `第 ${job.round} 轮 · 正在拉取【${unit.title}】（已完成 ${job.completedKeys.size}/${job.targetUnitKeys.length} 表，跳过异常 ${job.failedKeys.size} 表）`;
          job.unitProgressMap.set(unitKey, {
            unitKey,
            unitTitle: unit.title,
            status: 'running',
            backfillDone: prevProg?.backfillDone ?? false,
            backfillNextPage: prevProg?.backfillNextPage ?? 1,
            localRows: prevProg?.localRows ?? 0,
            remoteTotal: prevProg?.remoteTotal ?? null,
            fetched: prevProg?.fetched ?? 0,
            message: `第 ${job.round} 轮拉取中（自第 ${prevProg?.backfillNextPage ?? 1} 页起）...`,
          });

          try {
            const res = await syncYsCapabilityUnit(
              database,
              notificationService,
              {
                unitKey,
                mode: 'incremental',
                operatorId: input.operatorId,
                skipAutoValidate: true,
                maxPagesOverride: pagesPerCycle,
              },
            );
            job.totalFetched += res.fetched;
            job.totalInserted += res.inserted;
            job.totalUpdated += res.updated;
            job.totalSkippedRows += res.skippedRows;

            const isDone =
              res.status === 'succeeded' &&
              (mode === 'single_pass' || res.backfillDone);
            let markedFailed = false;
            if (res.status === 'failed') {
              const isTransient = /310504|NETWORK_ERROR|超时|503|429/u.test(
                res.message,
              );
              const fails = (transientFailures.get(unitKey) ?? 0) + 1;
              transientFailures.set(unitKey, fails);
              if (!isTransient || fails >= 3 || mode === 'single_pass') {
                job.failedKeys.add(unitKey);
                markedFailed = true;
              }
            } else {
              transientFailures.delete(unitKey);
              if (isDone) {
                job.completedKeys.add(unitKey);
              }
            }

            job.unitProgressMap.set(unitKey, {
              unitKey,
              unitTitle: unit.title,
              status: markedFailed
                ? 'failed'
                : isDone
                  ? 'completed'
                  : 'pending',
              backfillDone: res.backfillDone,
              backfillNextPage: res.backfillNextPage,
              localRows: res.localRows,
              remoteTotal: res.remoteTotal,
              fetched: (prevProg?.fetched ?? 0) + res.fetched,
              message: res.message,
            });
          } catch (error) {
            job.failedKeys.add(unitKey);
            job.unitProgressMap.set(unitKey, {
              unitKey,
              unitTitle: unit.title,
              status: 'failed',
              backfillDone: false,
              backfillNextPage: prevProg?.backfillNextPage ?? 1,
              localRows: prevProg?.localRows ?? 0,
              remoteTotal: prevProg?.remoteTotal ?? null,
              fetched: prevProg?.fetched ?? 0,
              message:
                error instanceof Error ? error.message : '拉取异常，已自动略过',
            });
          }
          job.updatedAt = new Date().toISOString();
          await persistBgJobToDb(database, job);
        }

        // 每轮结束后执行一次跨表数据健康度校验
        if (job.totalFetched > 0) {
          try {
            const settings = await getYsSyncSettings(database);
            await runYsDataValidation(database, notificationService, {
              operatorId: input.operatorId,
              autoNotify: settings.autoNotifyOnAnomaly,
            });
          } catch {
            // 校验失败不阻断下一轮续拉
          }
        }
      }
    } finally {
      const doneIso = new Date().toISOString();
      job.currentUnitKey = null;
      job.currentUnitTitle = null;
      job.finishedAt = doneIso;
      job.updatedAt = doneIso;
      job.status = job.cancelRequested ? 'cancelled' : 'completed';
      job.message = job.cancelRequested
        ? `任务已手动停止（共执行 ${job.round} 轮，已完成 ${job.completedKeys.size}/${job.targetUnitKeys.length} 表，累计拉取 ${job.totalFetched} 条，所有断点已保存可随时续拉）。`
        : `后台任务已结束（共执行 ${job.round} 轮，已完成 ${job.completedKeys.size}/${job.targetUnitKeys.length} 表，自动跳过异常 ${job.failedKeys.size} 表，累计拉取 ${job.totalFetched} 条 / 新增 ${job.totalInserted} / 更新 ${job.totalUpdated}）。`;
      await persistBgJobToDb(database, job);
    }
  };

  void runLoop();
  return serializeBgJob(job);
}

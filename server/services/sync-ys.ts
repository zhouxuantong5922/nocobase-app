import { randomUUID } from 'node:crypto';
import type {
  DatabaseConnection,
  DatabaseManager,
  RepositoryPolicy,
  RepositoryRecord,
} from '@nocobase/db';

export type SyncDomain = 'sales_contracts' | 'purchase_orders' | 'cost_ledgers';

export interface SyncEnvStatus {
  readonly nodeEnv: string;
  readonly ysSyncEnabled: boolean;
  readonly configuredMode: 'mock' | 'manual' | 'live';
  readonly effectiveMode: 'mock' | 'manual' | 'live';
  readonly maxPages: number;
  readonly guardMessage: string;
}

export function getSyncEnvStatus(): SyncEnvStatus {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const rawMode = (process.env.YS_SYNC_MODE || 'mock').trim().toLowerCase();
  const configuredMode: 'mock' | 'manual' | 'live' =
    rawMode === 'live' || rawMode === 'manual' ? rawMode : 'mock';
  const ysSyncEnabled = process.env.YS_SYNC_ENABLED === 'true';
  const maxPages = Math.max(
    0,
    Number(process.env.YS_SYNC_MAX_PAGES ?? '1') || 0,
  );

  // 非生产环境强限制禁止无人值守 live 轮询，防止开发环境刷爆 YS OpenAPI
  const effectiveMode =
    nodeEnv !== 'production' && configuredMode === 'live'
      ? 'manual'
      : configuredMode;

  const guardMessage =
    nodeEnv !== 'production'
      ? '开发环境已启用护栏：默认走本地 Mock 脱敏镜像，禁止自动定时直连 YS OpenAPI。'
      : ysSyncEnabled
        ? '生产环境同步已启用，按配置周期执行增量拉取。'
        : '生产环境当前处于只读暂停状态（YS_SYNC_ENABLED=false）。';

  return {
    nodeEnv,
    ysSyncEnabled,
    configuredMode,
    effectiveMode,
    maxPages,
    guardMessage,
  };
}

export interface PagedQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly q?: string;
}

interface WatermarkRow extends RepositoryRecord {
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

interface LogRow extends RepositoryRecord {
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

interface SalesContractRow extends RepositoryRecord {
  id: string;
  contractNo: string;
  projectCode: string;
  customerName: string;
  title: string;
  totalAmount: number | string;
  invoicedAmount: number | string;
  receivedAmount: number | string;
  nextReceivableDate: Date | string | null;
  ownerName: string | null;
  riskLevel: string;
  syncedAt: Date | string;
}

interface PurchaseOrderRow extends RepositoryRecord {
  id: string;
  orderNo: string;
  projectCode: string;
  supplierName: string;
  materialSummary: string;
  orderAmount: number | string;
  historicalAvgAmount: number | string | null;
  budgetLimit: number | string | null;
  paidAmount: number | string;
  expectedDeliveryDate: Date | string | null;
  overBudgetFlag: boolean | number;
  syncedAt: Date | string;
}

interface CostLedgerRow extends RepositoryRecord {
  id: string;
  ledgerNo: string;
  projectCode: string;
  contractNo: string | null;
  costType: string;
  period: string;
  amount: number | string;
  hours: number | string | null;
  description: string | null;
  syncedAt: Date | string;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function normalizeContract(row: SalesContractRow) {
  return {
    ...row,
    totalAmount: Number(row.totalAmount),
    invoicedAmount: Number(row.invoicedAmount),
    receivedAmount: Number(row.receivedAmount),
    nextReceivableDate: toIso(row.nextReceivableDate),
    syncedAt: toIso(row.syncedAt) ?? '',
  };
}

function normalizePurchaseOrder(row: PurchaseOrderRow) {
  return {
    ...row,
    orderAmount: Number(row.orderAmount),
    historicalAvgAmount:
      row.historicalAvgAmount === null ? null : Number(row.historicalAvgAmount),
    budgetLimit: row.budgetLimit === null ? null : Number(row.budgetLimit),
    paidAmount: Number(row.paidAmount),
    overBudgetFlag: Boolean(row.overBudgetFlag),
    expectedDeliveryDate: toIso(row.expectedDeliveryDate),
    syncedAt: toIso(row.syncedAt) ?? '',
  };
}

function normalizeCostLedger(row: CostLedgerRow) {
  return {
    ...row,
    amount: Number(row.amount),
    hours: row.hours === null ? null : Number(row.hours),
    syncedAt: toIso(row.syncedAt) ?? '',
  };
}

async function listWithSearch<T extends RepositoryRecord>(
  conn: DatabaseConnection,
  collectionName: string,
  policy: RepositoryPolicy,
  query: PagedQuery,
  searchFields: readonly string[],
  sortField: string,
): Promise<{ rows: T[]; total: number }> {
  const repo = conn.repository(collectionName).withPolicy(policy);
  const offset = (query.page - 1) * query.pageSize;
  const keyword = query.q?.trim();

  const [rows, total] = await Promise.all([
    repo.findMany({
      ...(keyword
        ? {
            filter: (f) =>
              f.or(
                searchFields.map((field) => f.string(field).includes(keyword)),
              ),
          }
        : {}),
      sort: (s) => s.field(sortField).desc(),
      limit: query.pageSize,
      offset,
    }),
    repo.count(
      keyword
        ? {
            filter: (f) =>
              f.or(
                searchFields.map((field) => f.string(field).includes(keyword)),
              ),
          }
        : {},
    ),
  ]);

  return { rows: rows as T[], total };
}

export async function listWatermarks(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: PagedQuery,
) {
  const { rows, total } = await listWithSearch<WatermarkRow>(
    database.connection(),
    'syncYsWatermarks',
    policy,
    query,
    ['domain', 'domainTitle', 'status'],
    'updatedAt',
  );
  return {
    rows: rows.map((row) => ({
      ...row,
      lastSyncedAt: toIso(row.lastSyncedAt),
      createdAt: toIso(row.createdAt) ?? '',
      updatedAt: toIso(row.updatedAt) ?? '',
    })),
    total,
  };
}

export async function listSyncLogs(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: PagedQuery & {
    readonly status?: string;
    readonly domain?: string;
    readonly mode?: string;
  },
) {
  const conn = database.connection();
  const repo = conn.repository('syncYsLogs').withPolicy(policy);
  const offset = (query.page - 1) * query.pageSize;
  const kw = query.q?.trim() ?? '';
  const hasStatus = Boolean(query.status && query.status !== 'all');
  const hasDomain = Boolean(query.domain && query.domain !== 'all');
  const hasMode = Boolean(query.mode && query.mode !== 'all');
  const hasAny = Boolean(kw) || hasStatus || hasDomain || hasMode;

  const [rows, total] = await Promise.all([
    repo.findMany({
      ...(hasAny
        ? {
            filter: (f) => {
              const clauses = [];
              if (hasStatus) clauses.push(f.string('status').eq(query.status!));
              if (hasDomain) clauses.push(f.string('domain').eq(query.domain!));
              if (hasMode) clauses.push(f.string('mode').eq(query.mode!));
              if (kw) {
                clauses.push(
                  f.or([
                    f.string('batchNo').includes(kw),
                    f.string('domain').includes(kw),
                    f.string('status').includes(kw),
                    f.string('message').includes(kw),
                  ]),
                );
              }
              return f.and(clauses);
            },
          }
        : {}),
      sort: (s) => s.field('createdAt').desc(),
      limit: query.pageSize,
      offset,
    }),
    repo.count(
      hasAny
        ? {
            filter: (f) => {
              const clauses = [];
              if (hasStatus) clauses.push(f.string('status').eq(query.status!));
              if (hasDomain) clauses.push(f.string('domain').eq(query.domain!));
              if (hasMode) clauses.push(f.string('mode').eq(query.mode!));
              if (kw) {
                clauses.push(
                  f.or([
                    f.string('batchNo').includes(kw),
                    f.string('domain').includes(kw),
                    f.string('status').includes(kw),
                    f.string('message').includes(kw),
                  ]),
                );
              }
              return f.and(clauses);
            },
          }
        : {},
    ),
  ]);

  return {
    rows: (rows as LogRow[]).map((row) => ({
      ...row,
      createdAt: toIso(row.createdAt) ?? '',
    })),
    total,
  };
}

export async function listSalesContracts(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: PagedQuery,
) {
  const { rows, total } = await listWithSearch<SalesContractRow>(
    database.connection(),
    'syncYsSalesContracts',
    policy,
    query,
    ['contractNo', 'projectCode', 'customerName', 'title'],
    'syncedAt',
  );
  return { rows: rows.map(normalizeContract), total };
}

export async function listPurchaseOrders(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: PagedQuery,
) {
  const { rows, total } = await listWithSearch<PurchaseOrderRow>(
    database.connection(),
    'syncYsPurchaseOrders',
    policy,
    query,
    ['orderNo', 'projectCode', 'supplierName', 'materialSummary'],
    'syncedAt',
  );
  return { rows: rows.map(normalizePurchaseOrder), total };
}

export async function listCostLedgers(
  database: DatabaseManager,
  policy: RepositoryPolicy,
  query: PagedQuery,
) {
  const { rows, total } = await listWithSearch<CostLedgerRow>(
    database.connection(),
    'syncYsCostLedgers',
    policy,
    query,
    ['ledgerNo', 'projectCode', 'contractNo', 'description'],
    'syncedAt',
  );
  return { rows: rows.map(normalizeCostLedger), total };
}

const MOCK_CONTRACTS = [
  {
    id: 'sc-mock-001',
    contractNo: 'HT-ES-2026-001',
    projectCode: 'PRJ-2026-ES01',
    customerName: '华东新能源储能有限公司（脱敏示例）',
    title: '100MWh 集装箱储能系统总包项目',
    totalAmount: 18500000,
    invoicedAmount: 12000000,
    receivedAmount: 9800000,
    nextReceivableDate: new Date('2026-12-15T00:00:00.000Z'),
    ownerName: '陈志强',
    riskLevel: 'yellow',
  },
  {
    id: 'sc-mock-002',
    contractNo: 'HT-ES-2026-002',
    projectCode: 'PRJ-2026-ES02',
    customerName: '江南工业园区微电网示范工程（脱敏示例）',
    title: '20MW/40MWh 工商业储能站交付合同',
    totalAmount: 11200000,
    invoicedAmount: 8400000,
    receivedAmount: 8400000,
    nextReceivableDate: new Date('2027-01-10T00:00:00.000Z'),
    ownerName: '林敏',
    riskLevel: 'green',
  },
  {
    id: 'sc-mock-003',
    contractNo: 'HT-ES-2026-003',
    projectCode: 'PRJ-2026-ES03',
    customerName: '北方风储一体化基地（脱敏示例）',
    title: '高压液冷储能仓集成及调试合同',
    totalAmount: 24600000,
    invoicedAmount: 15000000,
    receivedAmount: 7500000,
    nextReceivableDate: new Date('2026-12-10T00:00:00.000Z'),
    ownerName: '陈志强',
    riskLevel: 'red',
  },
  {
    id: 'sc-mock-004',
    contractNo: 'HT-ES-2026-004',
    projectCode: 'PRJ-2026-ES04',
    customerName: '粤港澳冷链数据中心备电项目（脱敏示例）',
    title: '智能消防与能量管理系统配套协议',
    totalAmount: 5400000,
    invoicedAmount: 5400000,
    receivedAmount: 4860000,
    nextReceivableDate: new Date('2026-12-28T00:00:00.000Z'),
    ownerName: '赵敏',
    riskLevel: 'green',
  },
] as const;

const MOCK_PURCHASE_ORDERS = [
  {
    id: 'po-mock-001',
    orderNo: 'PO-YS-2026-101',
    projectCode: 'PRJ-2026-ES01',
    supplierName: '宁德电芯供应链伙伴（脱敏示例）',
    materialSummary: '280Ah 磷酸铁锂电芯 × 16,000 支',
    orderAmount: 6820000,
    historicalAvgAmount: 6350000,
    budgetLimit: 6500000,
    paidAmount: 4000000,
    expectedDeliveryDate: new Date('2026-12-14T00:00:00.000Z'),
    overBudgetFlag: true,
  },
  {
    id: 'po-mock-002',
    orderNo: 'PO-YS-2026-102',
    projectCode: 'PRJ-2026-ES01',
    supplierName: '华南液冷温控设备厂（脱敏示例）',
    materialSummary: '40kW 储能液冷机组 × 24 套',
    orderAmount: 960000,
    historicalAvgAmount: 980000,
    budgetLimit: 1020000,
    paidAmount: 480000,
    expectedDeliveryDate: new Date('2026-12-18T00:00:00.000Z'),
    overBudgetFlag: false,
  },
  {
    id: 'po-mock-003',
    orderNo: 'PO-YS-2026-103',
    projectCode: 'PRJ-2026-ES03',
    supplierName: '中压开关与变流器厂商（脱敏示例）',
    materialSummary: '3.45MW 集中式 PCS 变流升压一体舱',
    orderAmount: 3180000,
    historicalAvgAmount: 2950000,
    budgetLimit: 3000000,
    paidAmount: 1590000,
    expectedDeliveryDate: new Date('2026-12-12T00:00:00.000Z'),
    overBudgetFlag: true,
  },
  {
    id: 'po-mock-004',
    orderNo: 'PO-YS-2026-104',
    projectCode: 'PRJ-2026-ES02',
    supplierName: '智慧消防气体灭火集成商（脱敏示例）',
    materialSummary: 'PACK 级全氟己酮消防报警模组',
    orderAmount: 540000,
    historicalAvgAmount: 560000,
    budgetLimit: 600000,
    paidAmount: 540000,
    expectedDeliveryDate: new Date('2026-12-20T00:00:00.000Z'),
    overBudgetFlag: false,
  },
] as const;

const MOCK_COST_LEDGERS = [
  {
    id: 'cost-mock-001',
    ledgerNo: 'CL-YS-2026-01',
    projectCode: 'PRJ-2026-ES01',
    contractNo: 'HT-ES-2026-001',
    costType: 'expense',
    period: '2026-11',
    amount: 128400,
    hours: null,
    description: '现场吊装与特种运输专项报销（YS 费用单合并）',
  },
  {
    id: 'cost-mock-002',
    ledgerNo: 'CL-YS-2026-02',
    projectCode: 'PRJ-2026-ES01',
    contractNo: 'HT-ES-2026-001',
    costType: 'workhour',
    period: '2026-11',
    amount: 186000,
    hours: 620,
    description: '电气仿真、BMS 联调及现场交付工时核算',
  },
  {
    id: 'cost-mock-003',
    ledgerNo: 'CL-YS-2026-03',
    projectCode: 'PRJ-2026-ES02',
    contractNo: 'HT-ES-2026-002',
    costType: 'expense',
    period: '2026-11',
    amount: 64200,
    hours: null,
    description: '并网验收检测与差旅成本',
  },
  {
    id: 'cost-mock-004',
    ledgerNo: 'CL-YS-2026-04',
    projectCode: 'PRJ-2026-ES03',
    contractNo: 'HT-ES-2026-003',
    costType: 'workhour',
    period: '2026-12',
    amount: 245000,
    hours: 790,
    description: '高寒液冷结构设计与测试台架工时',
  },
] as const;

async function upsertById(
  conn: DatabaseConnection,
  collectionName: string,
  values: RepositoryRecord & { id: string },
): Promise<void> {
  const repo = conn.repository(collectionName);
  const exists = await repo.exists({ filter: { id: values.id } });
  if (exists) {
    await repo.updateOne({ filter: { id: values.id }, values });
  } else {
    await repo.createOne({ values });
  }
}

export async function triggerYsSync(
  database: DatabaseManager,
  options: {
    readonly domain?: SyncDomain | 'all';
    readonly operatorId: string;
    readonly idempotencyKey?: string;
  },
) {
  const env = getSyncEnvStatus();
  const domainTarget = options.domain ?? 'all';
  const idempotencyKey =
    options.idempotencyKey?.trim() || `sync-${domainTarget}-${randomUUID()}`;
  const startedAt = Date.now();

  return database.transaction(async (conn) => {
    const logsRepo = conn.repository<LogRow>('syncYsLogs');
    const existing = await logsRepo.findOne({
      filter: { idempotencyKey },
    });
    if (existing) {
      return {
        replayed: true,
        log: { ...existing, createdAt: toIso(existing.createdAt) ?? '' },
        env,
      };
    }

    const now = new Date();
    const targetDomains: readonly SyncDomain[] =
      domainTarget === 'all'
        ? ['sales_contracts', 'purchase_orders', 'cost_ledgers']
        : [domainTarget];

    if (env.effectiveMode !== 'mock') {
      const batchNo = `YS-SYNC-${now
        .toISOString()
        .replaceAll(/[-:T.Z]/gu, '')
        .slice(0, 14)}`;
      const logEntry: LogRow = {
        id: `log-${randomUUID()}`,
        batchNo,
        domain: domainTarget,
        mode: env.effectiveMode,
        idempotencyKey,
        recordCount: 0,
        durationMs: Date.now() - startedAt,
        status: 'skipped',
        message:
          '当前 DB_YS_MIRROR 外部 PG16 镜像视图尚未挂载或未连通；已安全跳过外部拉取。开发测试请保持 YS_SYNC_MODE=mock。',
        operatorId: options.operatorId,
        createdAt: now,
      };
      await logsRepo.createOne({ values: logEntry });
      return {
        replayed: false,
        log: { ...logEntry, createdAt: now.toISOString() },
        env,
      };
    }

    let totalWritten = 0;
    const watermarkRepo = conn.repository<WatermarkRow>('syncYsWatermarks');

    for (const d of targetDomains) {
      let countForDomain = 0;
      if (d === 'sales_contracts') {
        for (const item of MOCK_CONTRACTS) {
          await upsertById(conn, 'syncYsSalesContracts', {
            ...item,
            syncedAt: now,
          });
          countForDomain += 1;
        }
      } else if (d === 'purchase_orders') {
        for (const item of MOCK_PURCHASE_ORDERS) {
          await upsertById(conn, 'syncYsPurchaseOrders', {
            ...item,
            syncedAt: now,
          });
          countForDomain += 1;
        }
      } else {
        for (const item of MOCK_COST_LEDGERS) {
          await upsertById(conn, 'syncYsCostLedgers', {
            ...item,
            syncedAt: now,
          });
          countForDomain += 1;
        }
      }
      totalWritten += countForDomain;

      const wmExists = await watermarkRepo.exists({ filter: { domain: d } });
      if (wmExists) {
        await watermarkRepo.updateOne({
          filter: { domain: d },
          values: {
            syncMode: 'mock',
            cursor: `mock-cursor-${now.toISOString()}`,
            lastSyncedAt: now,
            status: 'succeeded',
            recordCount: countForDomain,
            lastError: null,
            updatedAt: now,
          },
        });
      }
    }

    const batchNo = `YS-MOCK-${now
      .toISOString()
      .replaceAll(/[-:T.Z]/gu, '')
      .slice(0, 14)}-${randomUUID().slice(0, 4)}`;
    const logEntry: LogRow = {
      id: `log-${randomUUID()}`,
      batchNo,
      domain: domainTarget,
      mode: 'mock',
      idempotencyKey,
      recordCount: totalWritten,
      durationMs: Math.max(1, Date.now() - startedAt),
      status: 'succeeded',
      message: `已完成 Mock 脱敏镜像同步（域: ${targetDomains.join(', ')}，共写入/更新 ${totalWritten} 条只读镜像）。`,
      operatorId: options.operatorId,
      createdAt: now,
    };
    await logsRepo.createOne({ values: logEntry });

    return {
      replayed: false,
      log: { ...logEntry, createdAt: now.toISOString() },
      env,
    };
  });
}

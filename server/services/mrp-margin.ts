import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import {
  getMrpCacheRuntimeState,
  type MrpProjectMarginCacheRow,
  refreshMrpProjectMarginsCache,
  scheduleMrpCacheRefresh,
} from './mrp-cache.js';

// ==================== DB Row Interfaces ====================

interface SyncYsRecordRow {
  readonly id: string;
  readonly unitKey: string;
  readonly docCode: string;
  readonly docDate: string | null;
  readonly status: string | null;
  readonly partnerName: string | null;
  readonly projectCode: string | null;
  readonly materialCode: string | null;
  readonly materialName: string | null;
  readonly qty: number;
  readonly amount: number;
  readonly rawPayload: string | null;
}

export interface MrpMaterialPolicyRow {
  readonly id: string;
  readonly materialCode: string;
  readonly materialName: string | null;
  readonly isDedicated: boolean | number;
  readonly moq: number;
  readonly mpq: number;
  readonly safetyStock: number;
  readonly leadTimeDays: number;
  readonly defaultUnitPrice: number;
  readonly obsolescenceRate: number;
  readonly notes: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: Date | string;
  readonly updatedAt: Date | string;
}

export interface MrpBomLineInput {
  readonly componentCode: string;
  readonly componentName: string;
  readonly unitQty: number;
  readonly scrapRate: number;
  readonly fixedLoss?: number;
  readonly isVirtual?: boolean;
  readonly advanceDays?: number;
  readonly unitPrice?: number;
}

export interface MrpBomSnapshotRow {
  readonly id: string;
  readonly snapshotCode: string;
  readonly projectCode: string | null;
  readonly salesOrderCode: string | null;
  readonly parentMaterialCode: string;
  readonly parentMaterialName: string | null;
  readonly versionLabel: string;
  readonly sourceType: string;
  readonly linesJson: string;
  readonly lineCount: number;
  readonly totalEstimatedCost: number;
  readonly notes: string | null;
  readonly createdBy: string | null;
  readonly createdAt: Date | string;
}

export interface MrpSoftReservationRow {
  readonly id: string;
  readonly reservationCode: string;
  readonly projectCode: string | null;
  readonly salesOrderCode: string | null;
  readonly materialCode: string;
  readonly materialName: string | null;
  readonly reservedQty: number;
  readonly priority: number;
  readonly status: string;
  readonly notes: string | null;
  readonly createdBy: string | null;
  readonly createdAt: Date | string;
  readonly updatedAt: Date | string;
}

export interface MrpSimulationRunRow {
  readonly id: string;
  readonly runCode: string;
  readonly title: string;
  readonly demandScope: string;
  readonly targetCode: string | null;
  readonly marginRedlinePct: number;
  readonly laborOverheadPct: number;
  readonly freightAmount: number;
  readonly totalDemandLines: number;
  readonly shortageItemsCount: number;
  readonly totalPurchaseAmount: number;
  readonly totalObsolescenceCost: number;
  readonly stage1MarginPct: number | null;
  readonly stage2BookMarginPct: number | null;
  readonly stage2RiskMarginPct: number | null;
  readonly stage3ActualMarginPct: number | null;
  readonly summaryJson: string;
  readonly purchaseSuggestionsJson: string;
  readonly marginBreakdownJson: string;
  readonly createdBy: string | null;
  readonly createdAt: Date | string;
}

// ==================== Output DTOs ====================

export interface MrpDemandSource {
  /** sales_order = 销售订单；forecast = 备货独立需求(MTS)；snapshot = 工程 BOM 快照模拟 */
  readonly sourceType: 'sales_order' | 'forecast' | 'snapshot';
  readonly sourceUnit: string;
  readonly demandCode: string;
  readonly projectCode: string | null;
  readonly customerName: string;
  readonly rootMaterialCode: string;
  readonly rootMaterialName: string;
  readonly rootQty: number;
  readonly parentMaterialCode: string;
  readonly qty: number;
}

export interface MrpPurchaseSuggestionItem {
  readonly materialCode: string;
  readonly materialName: string;
  readonly level: number;
  readonly sourceParents: readonly string[];
  /** 毛需求数据源：来自哪张销售订单 / 备货需求、经哪个母件、贡献多少 */
  readonly demandSources?: readonly MrpDemandSource[];
  /** 未截断前的真实源单总数（前端展示「已展示前 40 笔，其余 N 笔已折叠」） */
  readonly totalDemandSourceCount?: number;
  readonly grossRequirement: number;
  readonly currentStock: number;
  readonly availableStock: number;
  readonly otherReservedQty: number;
  readonly effectiveAvailable: number;
  readonly scheduledPoQty: number;
  readonly scheduledMoQty: number;
  readonly safetyStock: number;
  readonly netRequirement: number;
  readonly moq: number;
  readonly mpq: number;
  readonly suggestedPurchaseQty: number;
  readonly excessQty: number;
  readonly isDedicated: boolean;
  readonly stockUnitPrice: number;
  readonly purchaseUnitPrice: number;
  readonly lockedStockQty: number;
  readonly lockedStockCost: number;
  readonly purchaseCost: number;
  readonly obsolescenceRiskCost: number;
  readonly leadTimeDays: number;
  readonly ysPlanOrderQty: number;
  readonly duplicateOrderRisk: boolean;
}

export type ProjectLifecycleStatus =
  'quoting' | 'in_progress' | 'delivered' | 'obsolete' | 'unassigned';

export interface ProjectMarginFormulaTrace {
  readonly revenueWithTax: number;
  readonly revenueExTax: number;
  readonly stage1MaterialCost: number;
  readonly overheadCost: number;
  readonly stage2MaterialCost: number;
  readonly stage2ObsolescenceCost: number;
  readonly stage3ActualMaterialCost: number;
  readonly stage3SubcontractCost: number;
  readonly stage1Equation: string;
  readonly stage2BookEquation: string;
  readonly stage2RiskEquation: string;
  readonly stage3Equation: string;
}

export interface ProjectMarginRow {
  readonly targetKey: string;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly inMasterProject: boolean;
  readonly hasSalesOrder: boolean;
  readonly hasBom: boolean;
  readonly isObsolete: boolean;
  readonly isArchived: boolean;
  readonly archiveNote: string | null;
  readonly bomLineCount: number;
  readonly salesOrderCodes: readonly string[];
  readonly customerName: string;
  readonly projectStatus: ProjectLifecycleStatus;
  readonly projectStatusLabel: string;
  readonly earliestOrderDate: string | null;
  readonly latestOrderDate: string | null;
  readonly deliveryProgressPct: number;
  readonly orderLineCount: number;
  readonly revenueExTax: number;
  readonly stage1EstCost: number;
  readonly stage1MarginPct: number | null;
  readonly stage1Source: 'bom' | 'order_cost' | 'po_fallback';
  readonly stage2BookCost: number;
  readonly stage2BookMarginPct: number | null;
  readonly stage2ObsolescenceCost: number;
  readonly stage2RiskCost: number;
  readonly stage2RiskMarginPct: number | null;
  readonly stage3ActualMaterialCost: number;
  readonly stage3SubcontractCost: number;
  readonly stage3TotalCost: number;
  readonly stage3ActualMarginPct: number | null;
  readonly varianceVsStage1Pct: number | null;
  readonly belowRedline: boolean;
  readonly warningTags: readonly string[];
  readonly formulaTrace: ProjectMarginFormulaTrace;
}

// ==================== Helpers ====================

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function safeJsonParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function csvEscape(v: string | number | boolean | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function calcMarginPct(revenueExTax: number, totalCost: number): number | null {
  if (revenueExTax <= 0) return null;
  return round2(((revenueExTax - totalCost) / revenueExTax) * 100);
}

// ==================== Real Data Context Loader ====================

interface BomEdge {
  readonly parentCode: string;
  readonly componentCode: string;
  readonly componentName: string;
  readonly unitQty: number;
  readonly scrapRate: number;
  readonly fixedLoss: number;
  readonly isVirtual: boolean;
  readonly advanceDays: number;
}

interface StockInfo {
  readonly currentQty: number;
  readonly availableQty: number;
  readonly materialName: string;
}

interface LoadedMrpContext {
  readonly bomByParent: Map<string, BomEdge[]>;
  readonly stockByMat: Map<string, StockInfo>;
  readonly weightedPriceByMat: Map<string, number>;
  readonly latestPoPriceByMat: Map<string, number>;
  readonly openPoQtyByMat: Map<string, number>;
  readonly openMoQtyByMat: Map<string, number>;
  readonly openYsPlanQtyByMat: Map<string, number>;
  readonly policyByMat: Map<string, MrpMaterialPolicyRow>;
  readonly activeReservations: readonly MrpSoftReservationRow[];
  readonly materialNameByCode: Map<string, string>;
}

async function loadMrpContext(
  database: DatabaseManager,
  options?: { readonly bomSnapshotId?: string },
): Promise<LoadedMrpContext> {
  const conn = database.connection();
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
  const policyRepo = conn.repository<MrpMaterialPolicyRow>(
    'mrpMaterialPolicies',
  );
  const resRepo = conn.repository<MrpSoftReservationRow>('mrpSoftReservations');
  const snapRepo = conn.repository<MrpBomSnapshotRow>('mrpBomSnapshots');

  const [
    policies,
    reservations,
    snapshots,
    stockRows,
    invCostRows,
    poRows,
    moRows,
    planRows,
    bomRows,
  ] = await Promise.all([
    policyRepo.findMany({ limit: 5000 }),
    resRepo.findMany({ filter: { status: 'active' }, limit: 5000 }),
    snapRepo.findMany({
      sort: (s) => s.field('createdAt').desc(),
      limit: 500,
    }),
    recRepo.findMany({
      filter: { unitKey: 'scm_current_stock' },
      limit: 15000,
    }),
    recRepo.findMany({
      filter: { unitKey: 'fin_inventory_cost' },
      limit: 10000,
    }),
    recRepo.findMany({
      filter: { unitKey: 'scm_purchase_order' },
      limit: 25000,
    }),
    recRepo.findMany({
      filter: { unitKey: 'mfg_production_order' },
      limit: 5000,
    }),
    recRepo.findMany({ filter: { unitKey: 'mfg_plan_order' }, limit: 10000 }),
    recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 25000 }),
  ]);

  const policyByMat = new Map<string, MrpMaterialPolicyRow>();
  const materialNameByCode = new Map<string, string>();
  for (const p of policies) {
    policyByMat.set(p.materialCode, p);
    if (p.materialName) materialNameByCode.set(p.materialCode, p.materialName);
  }

  // Stock map
  const stockByMat = new Map<string, StockInfo>();
  for (const row of stockRows) {
    const raw = safeJsonParse(row.rawPayload);
    const code = (
      row.materialCode ||
      (typeof raw.product_code === 'string' ? raw.product_code : '')
    ).trim();
    if (!code) continue;
    const name =
      row.materialName ||
      (typeof raw.product_name === 'string' ? raw.product_name : '') ||
      code;
    materialNameByCode.set(code, name);
    const cur = toNum(raw.currentqty ?? row.qty, 0);
    const avail = toNum(raw.availableqty ?? raw.currentqty ?? row.qty, 0);
    const prev = stockByMat.get(code);
    stockByMat.set(code, {
      currentQty: (prev?.currentQty ?? 0) + Math.max(0, cur),
      availableQty: (prev?.availableQty ?? 0) + Math.max(0, avail),
      materialName: name,
    });
  }

  // Moving weighted average unit price from fin_inventory_cost
  const weightedPriceSum = new Map<
    string,
    { money: number; num: number; price: number }
  >();
  for (const row of invCostRows) {
    const raw = safeJsonParse(row.rawPayload);
    const code = (
      row.materialCode ||
      (typeof raw.productCode === 'string' ? raw.productCode : '')
    ).trim();
    if (!code) continue;
    const num = toNum(raw.num ?? row.qty, 0);
    const money = toNum(raw.money ?? row.amount, 0);
    const price = toNum(raw.price, num > 0 ? money / num : 0);
    if (price <= 0 && money <= 0) continue;
    const prev = weightedPriceSum.get(code) ?? { money: 0, num: 0, price: 0 };
    weightedPriceSum.set(code, {
      money: prev.money + Math.max(0, money),
      num: prev.num + Math.max(0, num),
      price: price > 0 ? price : prev.price,
    });
  }
  const weightedPriceByMat = new Map<string, number>();
  for (const [code, agg] of weightedPriceSum.entries()) {
    const avg = agg.num > 0 && agg.money > 0 ? agg.money / agg.num : agg.price;
    if (avg > 0) weightedPriceByMat.set(code, round4(avg));
  }

  // Open PO scheduled receipts + latest ex-tax purchase price
  const latestPoPriceByMat = new Map<string, number>();
  const latestPoDateByMat = new Map<string, string>();
  const openPoQtyByMat = new Map<string, number>();
  for (const row of poRows) {
    const raw = safeJsonParse(row.rawPayload);
    const code = (row.materialCode || '').trim();
    if (!code) continue;
    if (row.materialName && !materialNameByCode.has(code)) {
      materialNameByCode.set(code, row.materialName);
    }
    const qty = toNum(raw.qty ?? row.qty, 0);
    const totalInQty = toNum(raw.totalInQty, 0);
    const rowClose = toBool(raw.rowClose);
    const remaining = !rowClose && qty > totalInQty ? qty - totalInQty : 0;
    if (remaining > 0) {
      openPoQtyByMat.set(code, (openPoQtyByMat.get(code) ?? 0) + remaining);
    }

    // 注意：YonSuite 采购订单中 raw.oriSum / raw.moneysum 是整单表头含税总额，绝不能直接除以单行 qty！
    // 正确口径：优先取单行不含税单价 oriUnitPrice / natUnitPrice，其次 oriTaxUnitPrice ÷ (1+税率)，
    // 最后才用已归集的单行金额 row.amount ÷ (1+税率) ÷ qty。
    const taxRate = toNum(raw.taxRate ?? raw.listTaxRate, 13);
    const directExTaxPrice = toNum(raw.oriUnitPrice ?? raw.natUnitPrice, 0);
    const directTaxPrice = toNum(raw.oriTaxUnitPrice, 0);
    let unitPrice = 0;
    if (directExTaxPrice > 0) {
      unitPrice = directExTaxPrice;
    } else if (directTaxPrice > 0) {
      unitPrice = directTaxPrice / (1 + taxRate / 100);
    } else if (qty > 0 && row.amount > 0) {
      unitPrice = row.amount / (1 + taxRate / 100) / qty;
    }
    if (unitPrice > 0) {
      const dateKey = row.docDate || '1970-01-01';
      const prevDate = latestPoDateByMat.get(code) ?? '';
      if (dateKey >= prevDate) {
        latestPoDateByMat.set(code, dateKey);
        latestPoPriceByMat.set(code, round4(unitPrice));
      }
    }
  }

  // Open MO scheduled receipts
  const openMoQtyByMat = new Map<string, number>();
  for (const row of moRows) {
    const raw = safeJsonParse(row.rawPayload);
    const code = (row.materialCode || '').trim();
    if (!code) continue;
    const qty = toNum(row.qty, 0);
    const incoming = toNum(raw.cfmIncomingQty, 0);
    const rawStatus = raw.status;
    const status =
      typeof rawStatus === 'string' || typeof rawStatus === 'number'
        ? String(rawStatus)
        : (row.status ?? '');
    const isClosed =
      status === '2' || status.includes('关闭') || status.includes('完工');
    if (!isClosed && qty > incoming) {
      openMoQtyByMat.set(
        code,
        (openMoQtyByMat.get(code) ?? 0) + (qty - incoming),
      );
    }
  }

  // YonSuite native planned orders (cross-check)
  const openYsPlanQtyByMat = new Map<string, number>();
  for (const row of planRows) {
    const raw = safeJsonParse(row.rawPayload);
    if (toBool(raw.isClosed)) continue;
    const code = (
      row.materialCode ||
      (typeof raw.productCode === 'string' ? raw.productCode : '')
    ).trim();
    if (!code) continue;
    const suggestQty = toNum(
      raw.suggestPlanQuantity ?? raw.originQuantity ?? row.qty,
      0,
    );
    if (suggestQty > 0) {
      openYsPlanQtyByMat.set(
        code,
        (openYsPlanQtyByMat.get(code) ?? 0) + suggestQty,
      );
    }
  }

  // BOM graph: first load synced YS BOM rows, then overlay local engineering snapshots
  const bomByParent = new Map<string, BomEdge[]>();
  const seenEdge = new Set<string>();
  for (const row of bomRows) {
    const raw = safeJsonParse(row.rawPayload);
    const parentCode = (
      row.docCode ||
      (typeof raw.productCode === 'string' ? raw.productCode : '')
    ).trim();
    const compCode = (
      row.materialCode ||
      (typeof raw.bomComponent_productCode === 'string'
        ? raw.bomComponent_productCode
        : '')
    ).trim();
    if (!parentCode || !compCode || parentCode === compCode) continue;
    const compName =
      row.materialName ||
      (typeof raw.bomComponent_productName === 'string'
        ? raw.bomComponent_productName
        : compCode);
    materialNameByCode.set(compCode, compName);
    const numQty = toNum(
      raw.BomComponent_numeratorQuantity ??
        raw.numeratorQuantity ??
        raw.BomComponent_quantity ??
        row.qty,
      1,
    );
    const denQty = Math.max(
      0.0001,
      toNum(raw.BomComponent_denominatorQuantity ?? raw.denominatorQuantity, 1),
    );
    const unitQty = numQty / denQty;
    const rawScrap = toNum(raw.BomComponent_scrap ?? raw.scrap, 0);
    const scrapRate = rawScrap > 1 ? rawScrap / 100 : rawScrap;
    const fixedLoss = toNum(
      raw.bomComponent_mustLossQuantity ?? raw.mustLossQuantity,
      0,
    );
    const isVirtual = toBool(raw.bomComponent_isVirtual ?? raw.isVirtual);
    const advanceDays = Math.max(
      0,
      Math.round(toNum(raw.bomComponent_advanceDays ?? raw.advanceDays, 0)),
    );
    const dedupeKey = `${parentCode}::${compCode}`;
    if (seenEdge.has(dedupeKey)) continue;
    seenEdge.add(dedupeKey);
    const list = bomByParent.get(parentCode) ?? [];
    list.push({
      parentCode,
      componentCode: compCode,
      componentName: compName,
      unitQty: unitQty > 0 ? unitQty : 1,
      scrapRate: Math.max(0, scrapRate),
      fixedLoss: Math.max(0, fixedLoss),
      isVirtual,
      advanceDays,
    });
    bomByParent.set(parentCode, list);
  }

  // Overlay local engineering BOM snapshots (explicit snapshot first, else latest per parent)
  const orderedSnapshots = options?.bomSnapshotId
    ? [
        ...snapshots.filter((s) => s.id === options.bomSnapshotId),
        ...snapshots.filter((s) => s.id !== options.bomSnapshotId),
      ]
    : snapshots;
  const overlaidParents = new Set<string>();
  for (const snap of orderedSnapshots) {
    if (overlaidParents.has(snap.parentMaterialCode)) continue;
    if (
      options?.bomSnapshotId &&
      snap.id !== options.bomSnapshotId &&
      bomByParent.has(snap.parentMaterialCode)
    ) {
      continue;
    }
    try {
      const lines = JSON.parse(snap.linesJson) as MrpBomLineInput[];
      if (Array.isArray(lines) && lines.length > 0) {
        overlaidParents.add(snap.parentMaterialCode);
        const edges: BomEdge[] = [];
        for (const line of lines) {
          const compCode = (line.componentCode || '').trim();
          if (!compCode || compCode === snap.parentMaterialCode) continue;
          const compName = (line.componentName || compCode).trim();
          materialNameByCode.set(compCode, compName);
          const rawScrap = toNum(line.scrapRate, 0);
          edges.push({
            parentCode: snap.parentMaterialCode,
            componentCode: compCode,
            componentName: compName,
            unitQty: Math.max(0.0001, toNum(line.unitQty, 1)),
            scrapRate: rawScrap > 1 ? rawScrap / 100 : Math.max(0, rawScrap),
            fixedLoss: Math.max(0, toNum(line.fixedLoss, 0)),
            isVirtual: Boolean(line.isVirtual),
            advanceDays: Math.max(0, Math.round(toNum(line.advanceDays, 0))),
          });
          if (
            typeof line.unitPrice === 'number' &&
            line.unitPrice > 0 &&
            !latestPoPriceByMat.has(compCode)
          ) {
            latestPoPriceByMat.set(compCode, line.unitPrice);
          }
        }
        if (edges.length > 0) {
          bomByParent.set(snap.parentMaterialCode, edges);
        }
      }
    } catch {
      // ignore malformed snapshot
    }
  }

  return {
    bomByParent,
    stockByMat,
    weightedPriceByMat,
    latestPoPriceByMat,
    openPoQtyByMat,
    openMoQtyByMat,
    openYsPlanQtyByMat,
    policyByMat,
    activeReservations: reservations,
    materialNameByCode,
  };
}

function resolveUnitPrices(
  ctx: LoadedMrpContext,
  materialCode: string,
): { readonly stockPrice: number; readonly purchasePrice: number } {
  const policy = ctx.policyByMat.get(materialCode);
  const policyPrice =
    policy && policy.defaultUnitPrice > 0 ? policy.defaultUnitPrice : 0;
  const poPrice = ctx.latestPoPriceByMat.get(materialCode) ?? 0;
  const weightedPrice = ctx.weightedPriceByMat.get(materialCode) ?? 0;
  const purchasePrice =
    poPrice > 0 ? poPrice : policyPrice > 0 ? policyPrice : weightedPrice;
  const stockPrice = weightedPrice > 0 ? weightedPrice : purchasePrice;
  return {
    stockPrice: round4(stockPrice),
    purchasePrice: round4(purchasePrice),
  };
}

// ==================== Multi-Level BOM Explosion + MRP Engine ====================

interface DemandEntry {
  readonly demandCode: string;
  readonly projectCode: string | null;
  readonly materialCode: string;
  readonly materialName: string;
  readonly qty: number;
  readonly revenueExTax: number;
  readonly orderEstCost: number;
  readonly customerName: string;
  readonly sourceType?: 'sales_order' | 'forecast' | 'snapshot';
}

export async function runMrpSimulation(
  database: DatabaseManager,
  input: {
    readonly title?: string;
    readonly demandScope: 'sales_order' | 'project' | 'forecast' | 'all_open';
    readonly targetCode?: string;
    readonly bomSnapshotId?: string;
    readonly marginRedlinePct?: number;
    readonly laborOverheadPct?: number;
    readonly freightAmount?: number;
    readonly operatorId: string;
  },
) {
  const conn = database.connection();
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
  const runRepo = conn.repository<MrpSimulationRunRow>('mrpSimulationRuns');

  const marginRedlinePct = toNum(input.marginRedlinePct, 18);
  const laborOverheadPct = toNum(input.laborOverheadPct, 8);
  const freightAmount = Math.max(0, toNum(input.freightAmount, 0));
  const targetCode = (input.targetCode || '').trim();

  const ctx = await loadMrpContext(database, {
    bomSnapshotId: input.bomSnapshotId,
  });

  // 1. Collect demand entries according to demandScope
  const demands: DemandEntry[] = [];
  if (input.demandScope === 'forecast' || input.demandScope === 'all_open') {
    const forecastRows = await recRepo.findMany({
      filter: { unitKey: 'mfg_sales_forecast' },
      limit: 5000,
    });
    for (const r of forecastRows) {
      if (
        input.demandScope === 'forecast' &&
        targetCode &&
        r.docCode !== targetCode &&
        r.materialCode !== targetCode
      ) {
        continue;
      }
      const qty = Math.max(0, toNum(r.qty, 0));
      const mat = (r.materialCode || '').trim();
      if (!mat || qty <= 0) continue;
      demands.push({
        demandCode: r.docCode,
        projectCode: r.projectCode,
        materialCode: mat,
        materialName: r.materialName || ctx.materialNameByCode.get(mat) || mat,
        qty,
        revenueExTax: 0,
        orderEstCost: 0,
        customerName: r.partnerName || '备货独立需求',
        sourceType: 'forecast',
      });
    }
  }

  // 全局 MRP（all_open）只针对「有效项目」：排除已废弃 / 已完工交付项目，避免历史单据污染净需求。
  const inactiveProjectCodes = new Set<string>();
  if (input.demandScope === 'all_open') {
    const marginRows = await conn
      .repository<{ projectCode: string | null; projectStatus: string }>(
        'mrpProjectMargins',
      )
      .findMany({ limit: 50000 });
    for (const m of marginRows) {
      if (
        m.projectCode &&
        (m.projectStatus === 'obsolete' || m.projectStatus === 'delivered')
      ) {
        inactiveProjectCodes.add(m.projectCode.trim());
      }
    }
  }

  if (input.demandScope !== 'forecast') {
    const salesRows = await recRepo.findMany({
      filter: { unitKey: 'sales_order' },
      limit: 10000,
    });
    for (const r of salesRows) {
      const raw = safeJsonParse(r.rawPayload);
      if (
        input.demandScope === 'all_open' &&
        r.projectCode &&
        inactiveProjectCodes.has(r.projectCode.trim())
      ) {
        continue;
      }
      if (input.demandScope === 'project' && targetCode) {
        if ((r.projectCode || '').trim() !== targetCode) continue;
      } else if (input.demandScope === 'sales_order' && targetCode) {
        if (r.docCode.trim() !== targetCode) continue;
      }
      const qty = toNum(raw.qty ?? r.qty, 0);
      const sendQty = toNum(raw.sendQty, 0);
      const openQty =
        input.demandScope === 'all_open'
          ? Math.max(0, qty - sendQty)
          : Math.max(0, qty);
      if (openQty <= 0) continue;
      const mat = (
        r.materialCode ||
        (typeof raw.skuCode === 'string' ? raw.skuCode : '') ||
        (typeof raw.productId === 'string' ? raw.productId : '')
      ).trim();
      if (!mat) continue;
      const oriSum = toNum(raw.oriSum ?? r.amount, 0);
      const taxRate = toNum(raw.taxRate, 13);
      const revExTax = oriSum > 0 ? oriSum / (1 + taxRate / 100) : 0;
      const ratio = qty > 0 ? openQty / qty : 1;
      const costAmt = toNum(raw.costAmt, 0) * ratio;
      demands.push({
        demandCode: r.docCode,
        projectCode: r.projectCode,
        materialCode: mat,
        materialName: r.materialName || ctx.materialNameByCode.get(mat) || mat,
        qty: openQty,
        revenueExTax: revExTax * ratio,
        orderEstCost: costAmt,
        customerName: r.partnerName || '客户',
        sourceType: 'sales_order',
      });
    }
  }

  // If user selected a specific BOM snapshot with no matching SO, simulate 1 unit of its parent material!
  if (demands.length === 0 && input.bomSnapshotId) {
    const snap = await conn
      .repository<MrpBomSnapshotRow>('mrpBomSnapshots')
      .findOne({ filter: { id: input.bomSnapshotId } });
    if (snap) {
      demands.push({
        demandCode: snap.salesOrderCode || snap.snapshotCode,
        projectCode: snap.projectCode,
        materialCode: snap.parentMaterialCode,
        materialName: snap.parentMaterialName || snap.parentMaterialCode,
        qty: 1,
        revenueExTax:
          snap.totalEstimatedCost > 0 ? snap.totalEstimatedCost * 1.25 : 0,
        orderEstCost: snap.totalEstimatedCost,
        customerName: '工程 BOM 模拟',
        sourceType: 'snapshot',
      });
    }
  }

  // 2. Compute soft reservations held by OTHER orders/projects
  const targetProjects = new Set(
    demands.map((d) => d.projectCode).filter((x): x is string => Boolean(x)),
  );
  const targetOrders = new Set(demands.map((d) => d.demandCode));
  const otherReservedByMat = new Map<string, number>();
  for (const res of ctx.activeReservations) {
    const belongsToThisRun =
      (res.projectCode && targetProjects.has(res.projectCode)) ||
      (res.salesOrderCode && targetOrders.has(res.salesOrderCode));
    if (belongsToThisRun) continue;
    otherReservedByMat.set(
      res.materialCode,
      (otherReservedByMat.get(res.materialCode) ?? 0) +
        Math.max(0, res.reservedQty),
    );
  }

  // 3. Multi-level recursive BOM explosion (semi-finished goods offset stock before exploding!)
  const remainingAvailByMat = new Map<string, number>();
  for (const [code, st] of ctx.stockByMat.entries()) {
    const otherRes = otherReservedByMat.get(code) ?? 0;
    remainingAvailByMat.set(code, Math.max(0, st.availableQty - otherRes));
  }

  interface AggDemand {
    materialCode: string;
    materialName: string;
    minLevel: number;
    parents: Set<string>;
    grossQty: number;
    sources: Map<string, MrpDemandSource>;
  }
  const aggByMat = new Map<string, AggDemand>();
  let currentRoot: DemandEntry | null = null;
  const addSource = (agg: AggDemand, parentCode: string, qty: number) => {
    const root = currentRoot;
    if (!root || qty <= 0) return;
    const key = `${root.demandCode}|${parentCode}`;
    const ex = agg.sources.get(key);
    if (ex) {
      agg.sources.set(key, { ...ex, qty: ex.qty + qty });
      return;
    }
    agg.sources.set(key, {
      sourceType: root.sourceType ?? 'sales_order',
      sourceUnit:
        root.sourceType === 'forecast'
          ? 'mfg_sales_forecast'
          : root.sourceType === 'snapshot'
            ? 'mrp_bom_snapshot'
            : 'sales_order',
      demandCode: root.demandCode,
      projectCode: root.projectCode,
      customerName: root.customerName,
      rootMaterialCode: root.materialCode,
      rootMaterialName: root.materialName,
      rootQty: root.qty,
      parentMaterialCode: parentCode,
      qty,
    });
  };
  // 生产工单建议：有 BOM 的自制 / 半成品 / 成品，在冲减库存后仍需生产的数量。
  const makeByMat = new Map<
    string,
    {
      materialCode: string;
      materialName: string;
      level: number;
      makeQty: number;
      stockUsedQty: number;
      parents: Set<string>;
    }
  >();

  const explode = (
    materialCode: string,
    materialName: string,
    qtyNeeded: number,
    level: number,
    parentLabel: string,
    visited: Set<string>,
  ) => {
    if (qtyNeeded <= 0) return;
    const children = ctx.bomByParent.get(materialCode);
    const hasBom = Boolean(
      children && children.length > 0 && !visited.has(materialCode),
    );

    if (!hasBom) {
      const existing = aggByMat.get(materialCode);
      if (existing) {
        existing.grossQty += qtyNeeded;
        existing.minLevel = Math.min(existing.minLevel, level);
        existing.parents.add(parentLabel);
        addSource(existing, parentLabel, qtyNeeded);
      } else {
        const fresh: AggDemand = {
          materialCode,
          materialName:
            materialName ||
            ctx.materialNameByCode.get(materialCode) ||
            materialCode,
          minLevel: level,
          parents: new Set([parentLabel]),
          grossQty: qtyNeeded,
          sources: new Map(),
        };
        addSource(fresh, parentLabel, qtyNeeded);
        aggByMat.set(materialCode, fresh);
      }
      return;
    }

    // Semi-finished assembly: offset semi-finished available stock FIRST, explode only shortage!
    const semiAvail = remainingAvailByMat.get(materialCode) ?? 0;
    const usedSemi = level > 0 ? Math.min(semiAvail, qtyNeeded) : 0;
    if (usedSemi > 0) {
      remainingAvailByMat.set(materialCode, semiAvail - usedSemi);
    }
    const shortageToExplode = qtyNeeded - usedSemi;
    {
      const mk = makeByMat.get(materialCode);
      if (mk) {
        mk.makeQty += Math.max(0, shortageToExplode);
        mk.stockUsedQty += usedSemi;
        mk.level = Math.min(mk.level, level);
        mk.parents.add(parentLabel);
      } else {
        makeByMat.set(materialCode, {
          materialCode,
          materialName:
            materialName ||
            ctx.materialNameByCode.get(materialCode) ||
            materialCode,
          level,
          makeQty: Math.max(0, shortageToExplode),
          stockUsedQty: usedSemi,
          parents: new Set([parentLabel]),
        });
      }
    }
    if (shortageToExplode <= 0) return;

    const nextVisited = new Set(visited);
    nextVisited.add(materialCode);
    for (const edge of children!) {
      const childGross =
        shortageToExplode * edge.unitQty * (1 + edge.scrapRate) +
        edge.fixedLoss;
      explode(
        edge.componentCode,
        edge.componentName,
        childGross,
        level + 1,
        materialCode,
        nextVisited,
      );
    }
  };

  let totalRevenueExTax = 0;
  let totalStage1OrderCost = 0;
  for (const d of demands) {
    currentRoot = d;
    totalRevenueExTax += d.revenueExTax;
    totalStage1OrderCost += d.orderEstCost;
    explode(
      d.materialCode,
      d.materialName,
      d.qty,
      0,
      d.demandCode,
      new Set<string>(),
    );
  }

  // 4. Calculate Net Requirement, MOQ/MPQ rounding, Dedicated Obsolescence Cost & Stage 2 Dynamic Cost
  const suggestions: MrpPurchaseSuggestionItem[] = [];
  let totalBomEstMaterialCost = 0;
  let totalLockedStockCost = 0;
  let totalPurchaseCost = 0;
  let totalObsolescenceCost = 0;
  let shortageItemsCount = 0;

  for (const agg of aggByMat.values()) {
    const stock = ctx.stockByMat.get(agg.materialCode);
    const currentStock = round4(stock?.currentQty ?? 0);
    const availableStock = round4(stock?.availableQty ?? 0);
    const otherReservedQty = round4(
      otherReservedByMat.get(agg.materialCode) ?? 0,
    );
    const effectiveAvailable = round4(
      Math.max(0, availableStock - otherReservedQty),
    );
    const scheduledPoQty = round4(
      ctx.openPoQtyByMat.get(agg.materialCode) ?? 0,
    );
    const scheduledMoQty = round4(
      ctx.openMoQtyByMat.get(agg.materialCode) ?? 0,
    );
    const policy = ctx.policyByMat.get(agg.materialCode);
    const safetyStock = round4(policy?.safetyStock ?? 0);
    const moq = Math.max(1, toNum(policy?.moq, 1));
    const mpq = Math.max(1, toNum(policy?.mpq, 1));
    const isDedicated = toBool(policy?.isDedicated);
    const obsolescenceRate = Math.max(
      0,
      Math.min(1, toNum(policy?.obsolescenceRate, 1)),
    );
    const leadTimeDays = Math.max(
      0,
      Math.round(toNum(policy?.leadTimeDays, 7)),
    );

    const grossRequirement = round4(agg.grossQty);
    const netRequirement = round4(
      Math.max(
        0,
        grossRequirement -
          effectiveAvailable -
          scheduledPoQty -
          scheduledMoQty +
          safetyStock,
      ),
    );
    const suggestedPurchaseQty =
      netRequirement > 0
        ? round4(Math.max(moq, Math.ceil(netRequirement / mpq) * mpq))
        : 0;
    const excessQty = round4(
      Math.max(0, suggestedPurchaseQty - netRequirement),
    );

    const { stockPrice, purchasePrice } = resolveUnitPrices(
      ctx,
      agg.materialCode,
    );
    const lockedStockQty = round4(
      Math.min(grossRequirement, effectiveAvailable),
    );
    const lockedStockCost = round2(lockedStockQty * stockPrice);
    const purchaseQtyForDemand = Math.max(0, grossRequirement - lockedStockQty);
    const purchaseCost = round2(
      (suggestedPurchaseQty > 0 ? netRequirement : purchaseQtyForDemand) *
        purchasePrice,
    );
    const obsolescenceRiskCost = isDedicated
      ? round2(excessQty * purchasePrice * obsolescenceRate)
      : 0;

    totalBomEstMaterialCost += grossRequirement * purchasePrice;
    totalLockedStockCost += lockedStockCost;
    totalPurchaseCost += round2(suggestedPurchaseQty * purchasePrice);
    totalObsolescenceCost += obsolescenceRiskCost;
    if (suggestedPurchaseQty > 0) shortageItemsCount += 1;

    const ysPlanOrderQty = round4(
      ctx.openYsPlanQtyByMat.get(agg.materialCode) ?? 0,
    );
    suggestions.push({
      materialCode: agg.materialCode,
      materialName: agg.materialName,
      level: agg.minLevel,
      sourceParents: [...agg.parents].slice(0, 6),
      demandSources: [...agg.sources.values()]
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 40)
        .map((x) => ({ ...x, qty: round4(x.qty) })),
      totalDemandSourceCount: agg.sources.size,
      grossRequirement,
      currentStock,
      availableStock,
      otherReservedQty,
      effectiveAvailable,
      scheduledPoQty,
      scheduledMoQty,
      safetyStock,
      netRequirement,
      moq,
      mpq,
      suggestedPurchaseQty,
      excessQty,
      isDedicated,
      stockUnitPrice: stockPrice,
      purchaseUnitPrice: purchasePrice,
      lockedStockQty,
      lockedStockCost,
      purchaseCost,
      obsolescenceRiskCost,
      leadTimeDays,
      ysPlanOrderQty,
      duplicateOrderRisk: suggestedPurchaseQty > 0 && ysPlanOrderQty > 0,
    });
  }

  suggestions.sort(
    (a, b) =>
      b.suggestedPurchaseQty * b.purchaseUnitPrice -
        a.suggestedPurchaseQty * a.purchaseUnitPrice ||
      b.netRequirement - a.netRequirement,
  );

  // 5. Three-Stage Margin Calculation for this run
  const overheadAmount = round2(totalRevenueExTax * (laborOverheadPct / 100));
  const stage1BaseMaterial =
    totalBomEstMaterialCost > 0
      ? totalBomEstMaterialCost
      : totalStage1OrderCost;
  const stage1TotalCost = round2(
    stage1BaseMaterial + overheadAmount + freightAmount,
  );
  const stage2BookMaterial = round2(
    suggestions.reduce((acc, s) => acc + s.lockedStockCost + s.purchaseCost, 0),
  );
  const stage2BookTotalCost = round2(
    stage2BookMaterial + overheadAmount + freightAmount,
  );
  const stage2RiskTotalCost = round2(
    stage2BookTotalCost + totalObsolescenceCost,
  );

  // Stage 3 actual cost from scm_material_out & mfg_subcontract_order for target projects
  let stage3ActualMaterial = 0;
  let stage3Subcontract = 0;
  if (targetProjects.size > 0) {
    const [matOutRows, subRows] = await Promise.all([
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 30000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'mfg_subcontract_order' },
        limit: 5000,
      }),
    ]);
    for (const m of matOutRows) {
      if (m.projectCode && targetProjects.has(m.projectCode)) {
        const raw = safeJsonParse(m.rawPayload);
        stage3ActualMaterial += toNum(raw.natMoney ?? m.amount, 0);
      }
    }
    for (const s of subRows) {
      if (s.projectCode && targetProjects.has(s.projectCode)) {
        const raw = safeJsonParse(s.rawPayload);
        stage3Subcontract += toNum(raw.netMoneyFC ?? s.amount, 0);
      }
    }
  }
  const hasActualCost = stage3ActualMaterial > 0 || stage3Subcontract > 0;
  const stage3TotalCost = hasActualCost
    ? round2(
        stage3ActualMaterial +
          stage3Subcontract +
          overheadAmount +
          freightAmount,
      )
    : 0;

  const stage1MarginPct = calcMarginPct(totalRevenueExTax, stage1TotalCost);
  const stage2BookMarginPct = calcMarginPct(
    totalRevenueExTax,
    stage2BookTotalCost,
  );
  const stage2RiskMarginPct = calcMarginPct(
    totalRevenueExTax,
    stage2RiskTotalCost,
  );
  const stage3ActualMarginPct = hasActualCost
    ? calcMarginPct(totalRevenueExTax, stage3TotalCost)
    : null;

  const now = new Date();
  const runId = randomUUID();
  const runCode = `MRP-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${runId.slice(0, 6).toUpperCase()}`;
  const defaultTitle =
    input.title?.trim() ||
    (input.demandScope === 'project'
      ? `项目 ${targetCode} MRP 与三阶段毛利模拟`
      : input.demandScope === 'sales_order'
        ? `销售订单 ${targetCode} MRP 与毛利模拟`
        : input.demandScope === 'forecast'
          ? `备货独立需求 MRP 模拟${targetCode ? ` (${targetCode})` : ''}`
          : '全量在手订单 + 备货需求 MRP 模拟');

  const summary = {
    totalRevenueExTax: round2(totalRevenueExTax),
    overheadAmount,
    freightAmount,
    stage1TotalCost,
    stage2BookTotalCost,
    stage2RiskTotalCost,
    stage3TotalCost,
    totalLockedStockCost: round2(totalLockedStockCost),
    totalPurchaseCost: round2(totalPurchaseCost),
    totalObsolescenceCost: round2(totalObsolescenceCost),
    belowRedline:
      (stage2RiskMarginPct !== null &&
        stage2RiskMarginPct < marginRedlinePct) ||
      (stage1MarginPct !== null && stage1MarginPct < marginRedlinePct),
    scope: input.demandScope,
    excludedInactiveProjects: inactiveProjectCodes.size,
    productionOrders: [...makeByMat.values()]
      .filter((m) => m.makeQty > 0)
      .map((m) => ({
        materialCode: m.materialCode,
        materialName: m.materialName,
        level: m.level,
        makeQty: round4(m.makeQty),
        stockUsedQty: round4(m.stockUsedQty),
        leadTimeDays: Math.max(
          0,
          Math.round(
            toNum(ctx.policyByMat.get(m.materialCode)?.leadTimeDays, 7),
          ),
        ),
        sourceParents: [...m.parents].slice(0, 6),
      }))
      .sort((a, b) => a.level - b.level || b.makeQty - a.makeQty)
      .slice(0, 300),
    duplicateOrderRiskCount: suggestions.filter((s) => s.duplicateOrderRisk)
      .length,
    demandCount: demands.length,
    uniqueMaterialCount: suggestions.length,
  };

  const marginBreakdown = {
    stage1: {
      label: '报价/接单预估毛利',
      revenueExTax: round2(totalRevenueExTax),
      materialCost: round2(stage1BaseMaterial),
      overheadAndFreight: round2(overheadAmount + freightAmount),
      totalCost: stage1TotalCost,
      marginPct: stage1MarginPct,
    },
    stage2: {
      label: 'MRP 锁库后动态毛利',
      revenueExTax: round2(totalRevenueExTax),
      lockedStockCost: round2(totalLockedStockCost),
      netPurchaseCost: round2(stage2BookMaterial - totalLockedStockCost),
      obsolescenceRiskCost: round2(totalObsolescenceCost),
      overheadAndFreight: round2(overheadAmount + freightAmount),
      bookTotalCost: stage2BookTotalCost,
      bookMarginPct: stage2BookMarginPct,
      riskTotalCost: stage2RiskTotalCost,
      riskMarginPct: stage2RiskMarginPct,
    },
    stage3: {
      label: '完工/交付实际毛利',
      revenueExTax: round2(totalRevenueExTax),
      actualMaterialCost: round2(stage3ActualMaterial),
      actualSubcontractCost: round2(stage3Subcontract),
      overheadAndFreight: round2(overheadAmount + freightAmount),
      totalCost: stage3TotalCost,
      marginPct: stage3ActualMarginPct,
    },
  };

  const record: MrpSimulationRunRow = {
    id: runId,
    runCode,
    title: defaultTitle,
    demandScope: input.demandScope,
    targetCode: targetCode || null,
    marginRedlinePct,
    laborOverheadPct,
    freightAmount,
    totalDemandLines: demands.length,
    shortageItemsCount,
    totalPurchaseAmount: round2(totalPurchaseCost),
    totalObsolescenceCost: round2(totalObsolescenceCost),
    stage1MarginPct,
    stage2BookMarginPct,
    stage2RiskMarginPct,
    stage3ActualMarginPct,
    summaryJson: JSON.stringify(summary),
    purchaseSuggestionsJson: JSON.stringify(suggestions.slice(0, 500)),
    marginBreakdownJson: JSON.stringify(marginBreakdown),
    createdBy: input.operatorId,
    createdAt: now,
  };

  await runRepo.createOne({ values: record });

  return {
    run: record,
    summary,
    marginBreakdown,
    purchaseSuggestions: suggestions,
  };
}

// ==================== Three-Stage Gross Margin Overview ====================

const PROJECT_STATUS_LABELS: Readonly<Record<ProjectLifecycleStatus, string>> =
  {
    quoting: '报价/待排产',
    in_progress: '在制/履约中',
    delivered: '已完工/已交付',
    obsolete: '废弃/无单项目',
    unassigned: '未挂项目号',
  };

function toTimeBucketKey(
  dateStr: string | null,
  bucket: 'month' | 'quarter' | 'year',
): string {
  if (!dateStr || dateStr.length < 7) return '未标注日期';
  const y = dateStr.slice(0, 4);
  const m = Number(dateStr.slice(5, 7));
  if (bucket === 'year') return `${y}年`;
  if (bucket === 'quarter') {
    const q = m >= 1 && m <= 12 ? Math.ceil(m / 3) : 1;
    return `${y}-Q${q}`;
  }
  return dateStr.slice(0, 7);
}

export async function getMrpMarginOverview(
  database: DatabaseManager,
  options?: {
    readonly marginRedlinePct?: number;
    readonly laborOverheadPct?: number;
    readonly search?: string;
    readonly onlyBelowRedline?: boolean;
    readonly dateFrom?: string;
    readonly dateTo?: string;
    readonly projectStatus?: 'all' | ProjectLifecycleStatus;
    readonly includeObsolete?: boolean;
    readonly bomFilter?: 'all' | 'with_bom' | 'without_bom';
    readonly archiveFilter?: 'active' | 'all' | 'archived';
    readonly timeBucket?: 'month' | 'quarter' | 'year';
    readonly page?: number;
    readonly pageSize?: number;
    readonly exportAll?: boolean;
  },
) {
  const marginRedlinePct = toNum(options?.marginRedlinePct, 18);
  const laborOverheadPct = toNum(options?.laborOverheadPct, 8);
  const search = (options?.search || '').trim().toLowerCase();
  const dateFrom = (options?.dateFrom || '').trim().slice(0, 10);
  const dateTo = (options?.dateTo || '').trim().slice(0, 10);
  const projectStatusFilter = options?.projectStatus ?? 'all';
  const includeObsolete = options?.includeObsolete ?? false;
  const bomFilter = options?.bomFilter ?? 'all';
  const archiveFilter = options?.archiveFilter ?? 'active';
  const timeBucket = options?.timeBucket ?? 'month';
  const pageSize = Math.min(500, Math.max(10, options?.pageSize ?? 50));
  const requestedPage = Math.max(1, Math.floor(options?.page ?? 1));

  const conn = database.connection();
  const cacheRepo =
    conn.repository<MrpProjectMarginCacheRow>('mrpProjectMargins');

  let cachedRows = await cacheRepo.findMany({ limit: 20_000 });
  if (cachedRows.length === 0) {
    await refreshMrpProjectMarginsCache(database);
    cachedRows = await cacheRepo.findMany({ limit: 20_000 });
  }

  const [recentRuns, policyCount, activeReservationCount] = await Promise.all([
    conn.repository<MrpSimulationRunRow>('mrpSimulationRuns').findMany({
      sort: (s) => s.field('createdAt').desc(),
      limit: 10,
    }),
    conn.repository<MrpMaterialPolicyRow>('mrpMaterialPolicies').count({}),
    conn
      .repository<MrpSoftReservationRow>('mrpSoftReservations')
      .count({ filter: { status: 'active' } }),
  ]);

  let lastComputedAt: string | null = null;
  let totalMasterProjects = 0;
  let masterProjectsWithoutBom = 0;
  let obsoleteProjectsCount = 0;
  let archivedCount = 0;
  let bomCoverageParents = 0;
  const yearSet = new Set<string>();

  const baseRows: ProjectMarginRow[] = [];
  for (const c of cachedRows) {
    const compIso =
      c.computedAt instanceof Date
        ? c.computedAt.toISOString()
        : String(c.computedAt ?? '');
    if (compIso && (!lastComputedAt || compIso > lastComputedAt)) {
      lastComputedAt = compIso;
    }
    const inMaster = toBool(c.inMasterProject);
    const hasBom = toBool(c.hasBom);
    const hasSalesOrder = toBool(c.hasSalesOrder);
    const isObsolete = toBool(c.isObsolete);
    const isArchived = toBool(c.isArchived);
    if (inMaster) {
      totalMasterProjects += 1;
      if (!hasBom) masterProjectsWithoutBom += 1;
    }
    if (isObsolete) obsoleteProjectsCount += 1;
    if (isArchived) archivedCount += 1;
    if (hasBom) bomCoverageParents += 1;
    if (c.latestOrderDate && /^\d{4}/.test(c.latestOrderDate)) {
      yearSet.add(c.latestOrderDate.slice(0, 4));
    }

    if (archiveFilter === 'active' && isArchived) continue;
    if (archiveFilter === 'archived' && !isArchived) continue;

    const latestDate = c.latestOrderDate
      ? c.latestOrderDate.slice(0, 10)
      : null;
    if (dateFrom && latestDate && latestDate < dateFrom) continue;
    if (dateTo && latestDate && latestDate > dateTo) continue;
    if ((dateFrom || dateTo) && !latestDate) continue;

    const revExTax = round2(toNum(c.revenueExTax, 0));
    const overhead = round2(revExTax * (laborOverheadPct / 100));
    const stage1Mat = round2(toNum(c.stage1MatCost, 0));
    const stage1EstCost = revExTax > 0 ? round2(stage1Mat + overhead) : 0;
    const stage2Mat = round2(toNum(c.stage2BookMatCost, 0));
    const stage2BookCost = revExTax > 0 ? round2(stage2Mat + overhead) : 0;
    const stage2Obs = round2(toNum(c.stage2ObsCost, 0));
    const stage2RiskCost =
      revExTax > 0 ? round2(stage2BookCost + stage2Obs) : 0;
    const actualMat = round2(toNum(c.stage3ActualMatCost, 0));
    const actualSub = round2(toNum(c.stage3SubcontractCost, 0));
    const hasActual = actualMat > 0 || actualSub > 0;
    const stage3TotalCost = hasActual
      ? round2(actualMat + actualSub + overhead)
      : 0;

    // OPT-01 方案 A：无 BOM 项目不强行用 8% 工费算出虚高 92% 毛利，阶段 1/2 置空待补 BOM
    const stage1MarginPct = hasBom
      ? calcMarginPct(revExTax, stage1EstCost)
      : null;
    const stage2BookMarginPct = hasBom
      ? calcMarginPct(revExTax, stage2BookCost)
      : null;
    const stage2RiskMarginPct = hasBom
      ? calcMarginPct(revExTax, stage2RiskCost)
      : null;
    const stage3ActualMarginPct = hasActual
      ? calcMarginPct(revExTax, stage3TotalCost)
      : null;

    const varianceVsStage1Pct =
      stage3ActualMarginPct !== null && stage1MarginPct !== null
        ? round2(stage3ActualMarginPct - stage1MarginPct)
        : null;

    const warningTags: string[] = [];
    const belowRedline =
      (stage1MarginPct !== null && stage1MarginPct < marginRedlinePct) ||
      (stage2RiskMarginPct !== null &&
        stage2RiskMarginPct < marginRedlinePct) ||
      (stage3ActualMarginPct !== null &&
        stage3ActualMarginPct < marginRedlinePct);
    if (belowRedline) warningTags.push(`低于 ${marginRedlinePct}% 红线`);
    if (stage2Obs > 0)
      warningTags.push(`MOQ 呆滞侵蚀 ¥${stage2Obs.toLocaleString('zh-CN')}`);
    if (!hasBom && !isObsolete) warningTags.push('无 BOM');
    if (isObsolete) warningTags.push('无单/废弃项目');
    if (!c.projectCode) warningTags.push('未挂项目号');
    if (varianceVsStage1Pct !== null && varianceVsStage1Pct <= -5) {
      warningTags.push(`实际毛利较预估下滑 ${Math.abs(varianceVsStage1Pct)}%`);
    }

    const orderCodes = (() => {
      try {
        const arr = JSON.parse(c.salesOrderCodesJson) as string[];
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    })();

    const status = (
      [
        'quoting',
        'in_progress',
        'delivered',
        'obsolete',
        'unassigned',
      ].includes(c.projectStatus)
        ? c.projectStatus
        : 'quoting'
    ) as ProjectLifecycleStatus;

    const stage1Source: 'bom' | 'order_cost' | 'po_fallback' =
      c.stage1Source === 'bom' ||
      c.stage1Source === 'order_cost' ||
      c.stage1Source === 'po_fallback'
        ? c.stage1Source
        : 'po_fallback';

    const formulaTrace: ProjectMarginFormulaTrace = {
      revenueWithTax: round2(toNum(c.revenueWithTax, 0)),
      revenueExTax: revExTax,
      stage1MaterialCost: stage1Mat,
      overheadCost: overhead,
      stage2MaterialCost: stage2Mat,
      stage2ObsolescenceCost: stage2Obs,
      stage3ActualMaterialCost: actualMat,
      stage3SubcontractCost: actualSub,
      stage1Equation:
        revExTax > 0
          ? `(${revExTax} - (${stage1Mat} + ${overhead})) ÷ ${revExTax} = ${stage1MarginPct ?? '—'}%`
          : '无销售订单收入',
      stage2BookEquation:
        revExTax > 0
          ? `(${revExTax} - (${stage2Mat} + ${overhead})) ÷ ${revExTax} = ${stage2BookMarginPct ?? '—'}%`
          : '无销售订单收入',
      stage2RiskEquation:
        revExTax > 0
          ? `(${revExTax} - (${stage2Mat} + ${overhead} + 呆滞 ${stage2Obs})) ÷ ${revExTax} = ${stage2RiskMarginPct ?? '—'}%`
          : '无销售订单收入',
      stage3Equation: hasActual
        ? revExTax > 0
          ? `(${revExTax} - (领料 ${actualMat} + 委外 ${actualSub} + 工费 ${overhead})) ÷ ${revExTax} = ${stage3ActualMarginPct ?? '—'}%`
          : `已发生实际成本 ¥${round2(actualMat + actualSub)}（无对应销售订单收入）`
        : '尚无实际领料或委外结算数据',
    };

    baseRows.push({
      targetKey: c.targetKey,
      projectCode: c.projectCode,
      projectName: c.projectName,
      inMasterProject: inMaster,
      hasSalesOrder,
      hasBom,
      isObsolete,
      isArchived,
      archiveNote: c.archiveNote,
      bomLineCount: c.bomLineCount,
      salesOrderCodes: orderCodes.slice(0, 6),
      customerName: c.customerName || '—',
      projectStatus: status,
      projectStatusLabel: PROJECT_STATUS_LABELS[status],
      earliestOrderDate: c.earliestOrderDate,
      latestOrderDate: latestDate,
      deliveryProgressPct: c.deliveryProgressPct,
      orderLineCount: c.orderLineCount,
      revenueExTax: revExTax,
      stage1EstCost,
      stage1MarginPct,
      stage1Source,
      stage2BookCost,
      stage2BookMarginPct,
      stage2ObsolescenceCost: stage2Obs,
      stage2RiskCost,
      stage2RiskMarginPct,
      stage3ActualMaterialCost: actualMat,
      stage3SubcontractCost: actualSub,
      stage3TotalCost,
      stage3ActualMarginPct,
      varianceVsStage1Pct,
      belowRedline,
      warningTags,
      formulaTrace,
    });
  }

  baseRows.sort(
    (a, b) =>
      b.revenueExTax - a.revenueExTax ||
      (b.latestOrderDate || '').localeCompare(a.latestOrderDate || ''),
  );

  // 财务权威口径：收入加权综合毛利率 = (Σ收入 - Σ成本) ÷ Σ收入 × 100%，避免小额维保/零元样机拉崩简单算术均值
  const weightedMargin = (
    list: readonly ProjectMarginRow[],
    stage: 'stage1' | 'stage2Risk' | 'stage3',
  ): number | null => {
    let sumRev = 0;
    let sumCost = 0;
    for (const r of list) {
      if (r.revenueExTax <= 0) continue;
      if (stage === 'stage3') {
        if (r.stage3TotalCost <= 0) continue;
        sumRev += r.revenueExTax;
        sumCost += r.stage3TotalCost;
      } else if (stage === 'stage2Risk') {
        if (!r.hasBom) continue;
        sumRev += r.revenueExTax;
        sumCost += r.stage2RiskCost;
      } else {
        if (!r.hasBom) continue;
        sumRev += r.revenueExTax;
        sumCost += r.stage1EstCost;
      }
    }
    return calcMarginPct(sumRev, sumCost);
  };

  const statusKeys: ProjectLifecycleStatus[] = [
    'quoting',
    'in_progress',
    'delivered',
    'obsolete',
    'unassigned',
  ];
  const statusSummary = statusKeys.map((st) => {
    const sub = baseRows.filter((r) => r.projectStatus === st);
    return {
      status: st,
      label: PROJECT_STATUS_LABELS[st],
      count: sub.length,
      withoutBomCount: sub.filter((r) => !r.hasBom).length,
      revenueExTax: round2(sub.reduce((s, r) => s + r.revenueExTax, 0)),
      avgStage1MarginPct: weightedMargin(sub, 'stage1'),
      avgStage2RiskMarginPct: weightedMargin(sub, 'stage2Risk'),
      avgStage3ActualMarginPct: weightedMargin(sub, 'stage3'),
      belowRedlineCount: sub.filter((r) => r.belowRedline).length,
    };
  });

  const filtered = baseRows.filter((r) => {
    if (projectStatusFilter !== 'all') {
      if (r.projectStatus !== projectStatusFilter) return false;
    } else if (!includeObsolete && r.projectStatus === 'obsolete') {
      return false;
    }
    if (bomFilter === 'with_bom' && !r.hasBom) return false;
    if (bomFilter === 'without_bom' && r.hasBom) return false;
    if (options?.onlyBelowRedline && !r.belowRedline) return false;
    if (search) {
      const hay =
        `${r.projectCode ?? ''} ${r.projectName ?? ''} ${r.salesOrderCodes.join(' ')} ${r.customerName}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  interface TimeBucketAcc {
    period: string;
    count: number;
    revenueExTax: number;
    bomRevenueExTax: number;
    stage1Cost: number;
    stage2RiskCost: number;
    stage3RevWithActual: number;
    stage3Cost: number;
    obsolescenceRisk: number;
    belowRedlineCount: number;
  }
  const bucketMap = new Map<string, TimeBucketAcc>();
  for (const r of filtered) {
    const period = toTimeBucketKey(r.latestOrderDate, timeBucket);
    let b = bucketMap.get(period);
    if (!b) {
      b = {
        period,
        count: 0,
        revenueExTax: 0,
        bomRevenueExTax: 0,
        stage1Cost: 0,
        stage2RiskCost: 0,
        stage3RevWithActual: 0,
        stage3Cost: 0,
        obsolescenceRisk: 0,
        belowRedlineCount: 0,
      };
      bucketMap.set(period, b);
    }
    b.count += 1;
    b.revenueExTax += r.revenueExTax;
    if (r.hasBom) {
      b.bomRevenueExTax += r.revenueExTax;
      b.stage1Cost += r.stage1EstCost;
      b.stage2RiskCost += r.stage2RiskCost;
    }
    if (r.stage3TotalCost > 0) {
      b.stage3RevWithActual += r.revenueExTax;
      b.stage3Cost += r.stage3TotalCost;
    }
    b.obsolescenceRisk += r.stage2ObsolescenceCost;
    if (r.belowRedline) b.belowRedlineCount += 1;
  }
  const timeSeries = [...bucketMap.values()]
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((b) => ({
      period: b.period,
      count: b.count,
      revenueExTax: round2(b.revenueExTax),
      stage1Cost: round2(b.stage1Cost),
      stage1MarginPct:
        b.bomRevenueExTax > 0
          ? calcMarginPct(b.bomRevenueExTax, b.stage1Cost)
          : null,
      stage2RiskCost: round2(b.stage2RiskCost),
      stage2RiskMarginPct:
        b.bomRevenueExTax > 0
          ? calcMarginPct(b.bomRevenueExTax, b.stage2RiskCost)
          : null,
      stage3Cost: round2(b.stage3Cost),
      stage3MarginPct:
        b.stage3RevWithActual > 0
          ? calcMarginPct(b.stage3RevWithActual, b.stage3Cost)
          : null,
      obsolescenceRisk: round2(b.obsolescenceRisk),
      belowRedlineCount: b.belowRedlineCount,
    }));

  const totalMatched = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalMatched / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const pagedRows = options?.exportAll
    ? filtered
    : filtered.slice((page - 1) * pageSize, page * pageSize);

  const runtime = getMrpCacheRuntimeState();
  const availableYears = [...yearSet].sort((a, b) => b.localeCompare(a));

  return {
    cacheMeta: {
      lastComputedAt,
      refreshing: runtime.refreshing,
      lastRefreshDurationMs: runtime.lastRefreshDurationMs,
      totalMasterProjects,
      masterProjectsWithoutBom,
      obsoleteProjectsCount,
      archivedCount,
    },
    availableYears,
    kpis: {
      totalProjectsAndOrders: filtered.length,
      belowRedlineCount: filtered.filter((r) => r.belowRedline).length,
      totalRevenueExTax: round2(
        filtered.reduce((s, r) => s + r.revenueExTax, 0),
      ),
      avgStage1MarginPct: weightedMargin(filtered, 'stage1'),
      avgStage2RiskMarginPct: weightedMargin(filtered, 'stage2Risk'),
      avgStage3ActualMarginPct: weightedMargin(filtered, 'stage3'),
      totalObsolescenceRisk: round2(
        filtered.reduce((s, r) => s + r.stage2ObsolescenceCost, 0),
      ),
      bomCoverageParents,
      activeReservationCount,
      policyCount,
    },
    marginRedlinePct,
    laborOverheadPct,
    timeBucket,
    statusSummary,
    timeSeries,
    page,
    pageSize,
    totalPages,
    rows: pagedRows,
    totalMatched,
    recentRuns: recentRuns.map((r) => ({
      id: r.id,
      runCode: r.runCode,
      title: r.title,
      demandScope: r.demandScope,
      targetCode: r.targetCode,
      shortageItemsCount: r.shortageItemsCount,
      totalPurchaseAmount: r.totalPurchaseAmount,
      totalObsolescenceCost: r.totalObsolescenceCost,
      stage1MarginPct: r.stage1MarginPct,
      stage2BookMarginPct: r.stage2BookMarginPct,
      stage2RiskMarginPct: r.stage2RiskMarginPct,
      stage3ActualMarginPct: r.stage3ActualMarginPct,
      createdAt: r.createdAt,
    })),
  };
}

// ==================== Material Policy CRUD + Auto-Inference ====================

export async function listMrpPolicies(
  database: DatabaseManager,
  search?: string,
) {
  const repo = database
    .connection()
    .repository<MrpMaterialPolicyRow>('mrpMaterialPolicies');
  const rows = await repo.findMany({
    sort: (s) => s.field('updatedAt').desc(),
    limit: 500,
  });
  const q = (search || '').trim().toLowerCase();
  const filtered = q
    ? rows.filter(
        (r) =>
          r.materialCode.toLowerCase().includes(q) ||
          (r.materialName || '').toLowerCase().includes(q),
      )
    : rows;
  return filtered.map((r) => ({
    ...r,
    isDedicated: toBool(r.isDedicated),
  }));
}

export async function upsertMrpPolicy(
  database: DatabaseManager,
  input: {
    readonly materialCode: string;
    readonly materialName?: string;
    readonly isDedicated?: boolean;
    readonly moq?: number;
    readonly mpq?: number;
    readonly safetyStock?: number;
    readonly leadTimeDays?: number;
    readonly defaultUnitPrice?: number;
    readonly obsolescenceRate?: number;
    readonly notes?: string;
    readonly operatorId: string;
  },
) {
  const repo = database
    .connection()
    .repository<MrpMaterialPolicyRow>('mrpMaterialPolicies');
  const code = input.materialCode.trim();
  const now = new Date();
  const existing = await repo.findOne({ filter: { materialCode: code } });
  const values = {
    materialCode: code,
    materialName: input.materialName?.trim() || existing?.materialName || null,
    isDedicated: input.isDedicated ?? toBool(existing?.isDedicated),
    moq: Math.max(1, toNum(input.moq, existing?.moq ?? 1)),
    mpq: Math.max(1, toNum(input.mpq, existing?.mpq ?? 1)),
    safetyStock: Math.max(
      0,
      toNum(input.safetyStock, existing?.safetyStock ?? 0),
    ),
    leadTimeDays: Math.max(
      0,
      Math.round(toNum(input.leadTimeDays, existing?.leadTimeDays ?? 7)),
    ),
    defaultUnitPrice: Math.max(
      0,
      toNum(input.defaultUnitPrice, existing?.defaultUnitPrice ?? 0),
    ),
    obsolescenceRate: Math.max(
      0,
      Math.min(
        1,
        toNum(input.obsolescenceRate, existing?.obsolescenceRate ?? 1),
      ),
    ),
    notes: input.notes?.trim() ?? existing?.notes ?? null,
    updatedBy: input.operatorId,
    updatedAt: now,
  };

  if (existing) {
    await repo.updateOne({ filter: { id: existing.id }, values });
    scheduleMrpCacheRefresh(database, 'policy_updated');
    return { ...existing, ...values };
  }

  const created: MrpMaterialPolicyRow = {
    id: randomUUID(),
    ...values,
    createdAt: now,
  };
  await repo.createOne({ values: created });
  scheduleMrpCacheRefresh(database, 'policy_created');
  return created;
}

export async function deleteMrpPolicy(
  database: DatabaseManager,
  id: string,
): Promise<boolean> {
  const repo = database
    .connection()
    .repository<MrpMaterialPolicyRow>('mrpMaterialPolicies');
  const existing = await repo.findOne({ filter: { id } });
  if (!existing) return false;
  await repo.deleteMany({ filter: { id } });
  return true;
}

export async function inferMaterialPoliciesFromPo(
  database: DatabaseManager,
  operatorId: string,
  limit = 100,
) {
  const ctx = await loadMrpContext(database);
  const repo = database
    .connection()
    .repository<MrpMaterialPolicyRow>('mrpMaterialPolicies');
  const now = new Date();
  let createdCount = 0;
  let updatedCount = 0;

  const entries = [...ctx.latestPoPriceByMat.entries()].slice(0, limit);
  for (const [code, price] of entries) {
    if (price <= 0) continue;
    const existing = ctx.policyByMat.get(code);
    if (existing) {
      if (existing.defaultUnitPrice <= 0) {
        await repo.updateOne({
          filter: { id: existing.id },
          values: {
            defaultUnitPrice: price,
            updatedBy: operatorId,
            updatedAt: now,
          },
        });
        updatedCount += 1;
      }
      continue;
    }
    await repo.createOne({
      values: {
        id: randomUUID(),
        materialCode: code,
        materialName: ctx.materialNameByCode.get(code) ?? code,
        isDedicated: false,
        moq: 1,
        mpq: 1,
        safetyStock: 0,
        leadTimeDays: 7,
        defaultUnitPrice: price,
        obsolescenceRate: 1,
        notes: '从历史采购订单自动推断最近不含税单价',
        updatedBy: operatorId,
        createdAt: now,
        updatedAt: now,
      },
    });
    createdCount += 1;
  }
  return {
    scanned: entries.length,
    createdCount,
    updatedCount,
  };
}

// ==================== Soft Reservation Pool ====================

export async function listSoftReservations(
  database: DatabaseManager,
  status?: string,
) {
  const repo = database
    .connection()
    .repository<MrpSoftReservationRow>('mrpSoftReservations');
  return repo.findMany({
    ...(status && status !== 'all' ? { filter: { status } } : {}),
    sort: (s) => [s.field('priority').asc(), s.field('createdAt').desc()],
    limit: 500,
  });
}

export async function createSoftReservation(
  database: DatabaseManager,
  input: {
    readonly projectCode?: string;
    readonly salesOrderCode?: string;
    readonly materialCode: string;
    readonly materialName?: string;
    readonly reservedQty: number;
    readonly priority?: number;
    readonly notes?: string;
    readonly operatorId: string;
  },
) {
  const repo = database
    .connection()
    .repository<MrpSoftReservationRow>('mrpSoftReservations');
  const now = new Date();
  const id = randomUUID();
  const code = `RES-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${id.slice(0, 6).toUpperCase()}`;
  const created: MrpSoftReservationRow = {
    id,
    reservationCode: code,
    projectCode: input.projectCode?.trim() || null,
    salesOrderCode: input.salesOrderCode?.trim() || null,
    materialCode: input.materialCode.trim(),
    materialName: input.materialName?.trim() || null,
    reservedQty: Math.max(0.0001, toNum(input.reservedQty, 0)),
    priority: Math.max(1, Math.round(toNum(input.priority, 100))),
    status: 'active',
    notes: input.notes?.trim() || null,
    createdBy: input.operatorId,
    createdAt: now,
    updatedAt: now,
  };
  await repo.createOne({ values: created });
  return created;
}

export async function updateSoftReservationStatus(
  database: DatabaseManager,
  id: string,
  status: 'active' | 'released',
) {
  const repo = database
    .connection()
    .repository<MrpSoftReservationRow>('mrpSoftReservations');
  const existing = await repo.findOne({ filter: { id } });
  if (!existing) return null;
  const now = new Date();
  await repo.updateOne({
    filter: { id },
    values: { status, updatedAt: now },
  });
  return { ...existing, status, updatedAt: now };
}

// ==================== BOM Snapshot & Version Diff ====================

export async function listBomSnapshots(
  database: DatabaseManager,
  parentMaterialCode?: string,
) {
  const repo = database
    .connection()
    .repository<MrpBomSnapshotRow>('mrpBomSnapshots');
  const rows = await repo.findMany({
    ...(parentMaterialCode?.trim()
      ? { filter: { parentMaterialCode: parentMaterialCode.trim() } }
      : {}),
    sort: (s) => s.field('createdAt').desc(),
    limit: 200,
  });
  return rows.map((r) => ({
    ...r,
    lines: (() => {
      try {
        return JSON.parse(r.linesJson) as MrpBomLineInput[];
      } catch {
        return [];
      }
    })(),
  }));
}

export async function createBomSnapshot(
  database: DatabaseManager,
  input: {
    readonly projectCode?: string;
    readonly salesOrderCode?: string;
    readonly parentMaterialCode: string;
    readonly parentMaterialName?: string;
    readonly versionLabel: string;
    readonly sourceType?: 'ys_bom' | 'engineering_import';
    readonly lines: readonly MrpBomLineInput[];
    readonly notes?: string;
    readonly operatorId: string;
  },
) {
  const ctx = await loadMrpContext(database);
  const repo = database
    .connection()
    .repository<MrpBomSnapshotRow>('mrpBomSnapshots');
  const now = new Date();
  const id = randomUUID();
  const snapshotCode = `BOM-${input.parentMaterialCode.trim().slice(0, 24)}-${input.versionLabel.trim().slice(0, 16)}-${id.slice(0, 5).toUpperCase()}`;

  let totalEstimatedCost = 0;
  const normalizedLines: MrpBomLineInput[] = input.lines.map((l) => {
    const code = l.componentCode.trim();
    const { purchasePrice } = resolveUnitPrices(ctx, code);
    const unitPrice =
      typeof l.unitPrice === 'number' && l.unitPrice > 0
        ? l.unitPrice
        : purchasePrice;
    const unitQty = Math.max(0.0001, toNum(l.unitQty, 1));
    const rawScrap = toNum(l.scrapRate, 0);
    const scrapRate = rawScrap > 1 ? rawScrap / 100 : Math.max(0, rawScrap);
    const fixedLoss = Math.max(0, toNum(l.fixedLoss, 0));
    totalEstimatedCost += (unitQty * (1 + scrapRate) + fixedLoss) * unitPrice;
    return {
      componentCode: code,
      componentName: l.componentName.trim() || code,
      unitQty,
      scrapRate,
      fixedLoss,
      isVirtual: Boolean(l.isVirtual),
      advanceDays: Math.max(0, Math.round(toNum(l.advanceDays, 0))),
      unitPrice: round4(unitPrice),
    };
  });

  const created: MrpBomSnapshotRow = {
    id,
    snapshotCode,
    projectCode: input.projectCode?.trim() || null,
    salesOrderCode: input.salesOrderCode?.trim() || null,
    parentMaterialCode: input.parentMaterialCode.trim(),
    parentMaterialName: input.parentMaterialName?.trim() || null,
    versionLabel: input.versionLabel.trim(),
    sourceType: input.sourceType || 'engineering_import',
    linesJson: JSON.stringify(normalizedLines),
    lineCount: normalizedLines.length,
    totalEstimatedCost: round2(totalEstimatedCost),
    notes: input.notes?.trim() || null,
    createdBy: input.operatorId,
    createdAt: now,
  };
  await repo.createOne({ values: created });
  scheduleMrpCacheRefresh(database, 'bom_snapshot_created');
  return { ...created, lines: normalizedLines };
}

export async function compareBomSnapshots(
  database: DatabaseManager,
  fromId: string,
  toId: string,
  referenceRevenueExTax?: number,
) {
  const repo = database
    .connection()
    .repository<MrpBomSnapshotRow>('mrpBomSnapshots');
  const [fromSnap, toSnap] = await Promise.all([
    repo.findOne({ filter: { id: fromId } }),
    repo.findOne({ filter: { id: toId } }),
  ]);
  if (!fromSnap || !toSnap) return null;

  const parseLines = (raw: string): Map<string, MrpBomLineInput> => {
    const map = new Map<string, MrpBomLineInput>();
    try {
      const arr = JSON.parse(raw) as MrpBomLineInput[];
      for (const item of arr) {
        map.set(item.componentCode, item);
      }
    } catch {
      // ignore
    }
    return map;
  };

  const fromMap = parseLines(fromSnap.linesJson);
  const toMap = parseLines(toSnap.linesJson);
  const allCodes = new Set([...fromMap.keys(), ...toMap.keys()]);

  const diffs: Array<{
    readonly componentCode: string;
    readonly componentName: string;
    readonly changeType: 'added' | 'removed' | 'changed' | 'unchanged';
    readonly fromQty: number;
    readonly toQty: number;
    readonly qtyDelta: number;
    readonly unitPrice: number;
    readonly costDelta: number;
  }> = [];

  let totalCostDelta = 0;
  for (const code of allCodes) {
    const a = fromMap.get(code);
    const b = toMap.get(code);
    const fromQty = a
      ? a.unitQty * (1 + (a.scrapRate || 0)) + (a.fixedLoss || 0)
      : 0;
    const toQty = b
      ? b.unitQty * (1 + (b.scrapRate || 0)) + (b.fixedLoss || 0)
      : 0;
    const priceA = a?.unitPrice ?? b?.unitPrice ?? 0;
    const priceB = b?.unitPrice ?? a?.unitPrice ?? 0;
    const costA = fromQty * priceA;
    const costB = toQty * priceB;
    const costDelta = round2(costB - costA);
    totalCostDelta += costDelta;

    const changeType = !a
      ? 'added'
      : !b
        ? 'removed'
        : Math.abs(toQty - fromQty) > 0.0001 || Math.abs(costDelta) > 0.01
          ? 'changed'
          : 'unchanged';

    diffs.push({
      componentCode: code,
      componentName: b?.componentName || a?.componentName || code,
      changeType,
      fromQty: round4(fromQty),
      toQty: round4(toQty),
      qtyDelta: round4(toQty - fromQty),
      unitPrice: round4(priceB),
      costDelta,
    });
  }

  diffs.sort((x, y) => Math.abs(y.costDelta) - Math.abs(x.costDelta));
  const rev = toNum(referenceRevenueExTax, 0);
  const marginImpactPct =
    rev > 0 ? round2((-totalCostDelta / rev) * 100) : null;

  return {
    fromSnapshot: {
      id: fromSnap.id,
      snapshotCode: fromSnap.snapshotCode,
      versionLabel: fromSnap.versionLabel,
      totalEstimatedCost: fromSnap.totalEstimatedCost,
    },
    toSnapshot: {
      id: toSnap.id,
      snapshotCode: toSnap.snapshotCode,
      versionLabel: toSnap.versionLabel,
      totalEstimatedCost: toSnap.totalEstimatedCost,
    },
    totalCostDelta: round2(totalCostDelta),
    marginImpactPct,
    addedCount: diffs.filter((d) => d.changeType === 'added').length,
    removedCount: diffs.filter((d) => d.changeType === 'removed').length,
    changedCount: diffs.filter((d) => d.changeType === 'changed').length,
    items: diffs,
  };
}

// ==================== Simulation Runs Query & CSV Exports ====================

export async function getMrpSimulationRunById(
  database: DatabaseManager,
  id: string,
) {
  const row = await database
    .connection()
    .repository<MrpSimulationRunRow>('mrpSimulationRuns')
    .findOne({ filter: { id } });
  if (!row) return null;
  return {
    run: row,
    summary: safeJsonParse(row.summaryJson),
    marginBreakdown: safeJsonParse(row.marginBreakdownJson),
    purchaseSuggestions: (() => {
      try {
        return JSON.parse(
          row.purchaseSuggestionsJson,
        ) as MrpPurchaseSuggestionItem[];
      } catch {
        return [];
      }
    })(),
  };
}

export async function exportMrpMaterialSourcesCsv(
  database: DatabaseManager,
  runId: string,
  materialCode: string,
) {
  const detail = await getMrpSimulationRunById(database, runId);
  if (!detail) return null;
  const targetMat = materialCode.trim();
  const conn = database.connection();
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
  const scope = detail.run.demandScope as
    'sales_order' | 'project' | 'forecast' | 'all_open';
  const targetCode = (detail.run.targetCode || '').trim();
  const ctx = await loadMrpContext(database);

  const inactiveProjectCodes = new Set<string>();
  if (scope === 'all_open') {
    const marginRows = await conn
      .repository<{ projectCode: string | null; projectStatus: string }>(
        'mrpProjectMargins',
      )
      .findMany({ limit: 50000 });
    for (const m of marginRows) {
      if (
        m.projectCode &&
        (m.projectStatus === 'obsolete' || m.projectStatus === 'delivered')
      ) {
        inactiveProjectCodes.add(m.projectCode.trim());
      }
    }
  }

  const demands: DemandEntry[] = [];
  if (scope === 'forecast' || scope === 'all_open') {
    const forecastRows = await recRepo.findMany({
      filter: { unitKey: 'mfg_sales_forecast' },
      limit: 5000,
    });
    for (const r of forecastRows) {
      if (
        scope === 'forecast' &&
        targetCode &&
        r.docCode !== targetCode &&
        r.materialCode !== targetCode
      ) {
        continue;
      }
      const qty = Math.max(0, toNum(r.qty, 0));
      const mat = (r.materialCode || '').trim();
      if (!mat || qty <= 0) continue;
      demands.push({
        demandCode: r.docCode,
        projectCode: r.projectCode,
        materialCode: mat,
        materialName: r.materialName || ctx.materialNameByCode.get(mat) || mat,
        qty,
        revenueExTax: 0,
        orderEstCost: 0,
        customerName: r.partnerName || '备货独立需求',
        sourceType: 'forecast',
      });
    }
  }
  if (scope !== 'forecast') {
    const salesRows = await recRepo.findMany({
      filter: { unitKey: 'sales_order' },
      limit: 10000,
    });
    for (const r of salesRows) {
      const raw = safeJsonParse(r.rawPayload);
      if (
        scope === 'all_open' &&
        r.projectCode &&
        inactiveProjectCodes.has(r.projectCode.trim())
      ) {
        continue;
      }
      if (scope === 'project' && targetCode) {
        if ((r.projectCode || '').trim() !== targetCode) continue;
      } else if (scope === 'sales_order' && targetCode) {
        if (r.docCode.trim() !== targetCode) continue;
      }
      const qty = toNum(raw.qty ?? r.qty, 0);
      const sendQty = toNum(raw.sendQty, 0);
      const openQty =
        scope === 'all_open' ? Math.max(0, qty - sendQty) : Math.max(0, qty);
      if (openQty <= 0) continue;
      const mat = (
        r.materialCode ||
        (typeof raw.skuCode === 'string' ? raw.skuCode : '') ||
        (typeof raw.productId === 'string' ? raw.productId : '')
      ).trim();
      if (!mat) continue;
      demands.push({
        demandCode: r.docCode,
        projectCode: r.projectCode,
        materialCode: mat,
        materialName: r.materialName || ctx.materialNameByCode.get(mat) || mat,
        qty: openQty,
        revenueExTax: 0,
        orderEstCost: 0,
        customerName: r.partnerName || '客户',
        sourceType: 'sales_order',
      });
    }
  }

  const remainingAvailByMat = new Map<string, number>();
  for (const [code, st] of ctx.stockByMat.entries()) {
    remainingAvailByMat.set(code, Math.max(0, st.availableQty));
  }
  const sourceMap = new Map<string, MrpDemandSource>();
  let currentRoot: DemandEntry | null = null;

  const explode = (
    matCode: string,
    qtyNeeded: number,
    level: number,
    parentLabel: string,
    visited: Set<string>,
  ) => {
    if (qtyNeeded <= 0) return;
    const children = ctx.bomByParent.get(matCode);
    const hasBom = Boolean(
      children && children.length > 0 && !visited.has(matCode),
    );
    if (!hasBom) {
      if (matCode === targetMat && currentRoot) {
        const key = `${currentRoot.demandCode}|${parentLabel}`;
        const ex = sourceMap.get(key);
        if (ex) {
          sourceMap.set(key, { ...ex, qty: ex.qty + qtyNeeded });
        } else {
          sourceMap.set(key, {
            sourceType: currentRoot.sourceType ?? 'sales_order',
            sourceUnit:
              currentRoot.sourceType === 'forecast'
                ? 'mfg_sales_forecast'
                : 'sales_order',
            demandCode: currentRoot.demandCode,
            projectCode: currentRoot.projectCode,
            customerName: currentRoot.customerName,
            rootMaterialCode: currentRoot.materialCode,
            rootMaterialName: currentRoot.materialName,
            rootQty: currentRoot.qty,
            parentMaterialCode: parentLabel,
            qty: qtyNeeded,
          });
        }
      }
      return;
    }
    const semiAvail = remainingAvailByMat.get(matCode) ?? 0;
    const usedSemi = level > 0 ? Math.min(semiAvail, qtyNeeded) : 0;
    if (usedSemi > 0) remainingAvailByMat.set(matCode, semiAvail - usedSemi);
    const shortage = qtyNeeded - usedSemi;
    if (shortage <= 0) return;
    const nextVisited = new Set(visited);
    nextVisited.add(matCode);
    for (const edge of children!) {
      explode(
        edge.componentCode,
        shortage * edge.unitQty * (1 + edge.scrapRate) + edge.fixedLoss,
        level + 1,
        matCode,
        nextVisited,
      );
    }
  };

  for (const d of demands) {
    currentRoot = d;
    explode(d.materialCode, d.qty, 0, d.demandCode, new Set<string>());
  }

  let allSources = [...sourceMap.values()]
    .sort((a, b) => b.qty - a.qty)
    .map((x) => ({ ...x, qty: round4(x.qty) }));
  if (allSources.length === 0) {
    const saved = detail.purchaseSuggestions.find(
      (s) => s.materialCode === targetMat,
    );
    if (saved?.demandSources?.length) {
      allSources = [...saved.demandSources];
    }
  }
  const totalQty = allSources.reduce((acc, s) => acc + s.qty, 0);
  const headers = [
    '模拟批次',
    '物料编码',
    '数据来源',
    'YS同步单元',
    '源单号',
    '项目编码',
    '客户/需求方',
    '顶层成品编码',
    '顶层成品名称',
    '订单未发/需求量',
    '直接母件',
    '贡献毛需求',
    '占总毛需求(%)',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const s of allSources) {
    const share = totalQty > 0 ? round2((s.qty / totalQty) * 100) : 0;
    lines.push(
      [
        detail.run.runCode,
        targetMat,
        s.sourceType === 'forecast'
          ? '备货独立需求'
          : s.sourceType === 'snapshot'
            ? '工程BOM快照'
            : '销售订单',
        s.sourceUnit,
        s.demandCode,
        s.projectCode ?? '未挂项目号',
        s.customerName,
        s.rootMaterialCode,
        s.rootMaterialName,
        s.rootQty,
        s.parentMaterialCode,
        s.qty,
        share,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  const safeMat = targetMat.replaceAll(/[^a-zA-Z0-9_-]/g, '_');
  return {
    filename: `${detail.run.runCode}-${safeMat}-sources.csv`,
    csv: `\uFEFF${lines.join('\r\n')}`,
    count: allSources.length,
  };
}

export async function exportMrpRunSuggestionsCsv(
  database: DatabaseManager,
  runId: string,
) {
  const detail = await getMrpSimulationRunById(database, runId);
  if (!detail) return null;
  const headers = [
    '物料编码',
    '物料名称',
    '展开层级',
    '来源母件/订单',
    '毛需求',
    '账面现存量',
    '可用库存',
    '他单软预留占用',
    '净可用库存',
    '在途采购',
    '在制生产',
    '安全库存',
    '净需求',
    'MOQ',
    'MPQ',
    '建议采购量',
    'MOQ超采余量',
    '物料属性',
    '存货加权单价',
    '最新采购单价',
    '锁定库存成本',
    '建议采购金额',
    '专用件呆滞风险成本',
    '采购提前期(天)',
    'YS已有计划单量',
    '防重下单提示',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const s of detail.purchaseSuggestions) {
    lines.push(
      [
        s.materialCode,
        s.materialName,
        s.level,
        s.sourceParents.join(' / '),
        s.grossRequirement,
        s.currentStock,
        s.availableStock,
        s.otherReservedQty,
        s.effectiveAvailable,
        s.scheduledPoQty,
        s.scheduledMoQty,
        s.safetyStock,
        s.netRequirement,
        s.moq,
        s.mpq,
        s.suggestedPurchaseQty,
        s.excessQty,
        s.isDedicated ? '专用件' : '通用件',
        s.stockUnitPrice,
        s.purchaseUnitPrice,
        s.lockedStockCost,
        round2(s.suggestedPurchaseQty * s.purchaseUnitPrice),
        s.obsolescenceRiskCost,
        s.leadTimeDays,
        s.ysPlanOrderQty,
        s.duplicateOrderRisk ? 'YS已有计划单，请核对防重下单' : '正常',
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return {
    filename: `${detail.run.runCode}-purchase-suggestions.csv`,
    count: detail.purchaseSuggestions.length,
    csv: `\uFEFF${lines.join('\r\n')}`,
  };
}

export async function exportMarginOverviewCsv(
  database: DatabaseManager,
  options?: {
    readonly marginRedlinePct?: number;
    readonly laborOverheadPct?: number;
    readonly search?: string;
    readonly onlyBelowRedline?: boolean;
    readonly dateFrom?: string;
    readonly dateTo?: string;
    readonly projectStatus?: 'all' | ProjectLifecycleStatus;
    readonly includeObsolete?: boolean;
    readonly bomFilter?: 'all' | 'with_bom' | 'without_bom';
    readonly archiveFilter?: 'active' | 'all' | 'archived';
  },
) {
  const overview = await getMrpMarginOverview(database, {
    ...options,
    exportAll: true,
  });
  const headers = [
    '项目编码',
    '项目名称',
    '在项目主档中',
    '是否有BOM',
    '是否已归档',
    '项目状态',
    '最新单据日期',
    '发货进度(%)',
    '关联销售订单',
    '客户名称',
    '订单行数',
    '不含税收入',
    '阶段1-预估成本',
    '阶段1-预估毛利率(%)',
    '阶段2-账面动态成本',
    '阶段2-账面动态毛利率(%)',
    'MOQ专用件呆滞成本',
    '阶段2-风险调整毛利率(%)',
    '阶段3-实际领料成本',
    '阶段3-委外加工成本',
    '阶段3-实际毛利率(%)',
    '实际较预估偏差(pct)',
    '红线预警',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of overview.rows) {
    lines.push(
      [
        r.projectCode ?? '未挂项目号',
        r.projectName ?? '',
        r.inMasterProject ? '是' : '否',
        r.hasBom ? '有BOM' : '无BOM',
        r.isArchived ? '已归档' : '活跃',
        r.projectStatusLabel,
        r.latestOrderDate ?? '',
        r.deliveryProgressPct,
        r.salesOrderCodes.join(' / '),
        r.customerName,
        r.orderLineCount,
        r.revenueExTax,
        r.stage1EstCost,
        r.stage1MarginPct ?? '',
        r.stage2BookCost,
        r.stage2BookMarginPct ?? '',
        r.stage2ObsolescenceCost,
        r.stage2RiskMarginPct ?? '',
        r.stage3ActualMaterialCost,
        r.stage3SubcontractCost,
        r.stage3ActualMarginPct ?? '',
        r.varianceVsStage1Pct ?? '',
        r.warningTags.join('；'),
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return {
    filename: `three-stage-margin-overview.csv`,
    count: overview.rows.length,
    csv: `\uFEFF${lines.join('\r\n')}`,
  };
}

// ==================== 母子件关联关系查询（YS BOM + 本地工程快照统一视图） ====================

export interface BomRelationItem {
  readonly id: string;
  readonly source: 'ys_bom' | 'engineering_snapshot';
  readonly projectCode: string | null;
  readonly parentCode: string;
  readonly parentName: string;
  readonly componentCode: string;
  readonly componentName: string;
  readonly unitQty: number;
  readonly scrapRate: number;
  readonly isVirtual: boolean;
  readonly versionOrStatus: string;
}

export async function listBomRelations(
  database: DatabaseManager,
  options?: {
    readonly search?: string;
    readonly parentCode?: string;
    readonly componentCode?: string;
    readonly projectCode?: string;
    readonly page?: number;
    readonly pageSize?: number;
  },
) {
  const conn = database.connection();
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
  const snapRepo = conn.repository<MrpBomSnapshotRow>('mrpBomSnapshots');
  const search = (options?.search || '').trim().toLowerCase();
  const parentFilter = (options?.parentCode || '').trim().toLowerCase();
  const compFilter = (options?.componentCode || '').trim().toLowerCase();
  const prjFilter = (options?.projectCode || '').trim().toLowerCase();
  const pageSize = Math.min(200, Math.max(10, options?.pageSize ?? 50));
  const page = Math.max(1, Math.floor(options?.page ?? 1));

  const [bomRows, snapshots] = await Promise.all([
    recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 20_000 }),
    snapRepo.findMany({
      sort: (s) => s.field('createdAt').desc(),
      limit: 300,
    }),
  ]);

  const all: BomRelationItem[] = [];

  for (const snap of snapshots) {
    try {
      const lines = JSON.parse(snap.linesJson) as MrpBomLineInput[];
      for (const l of lines) {
        all.push({
          id: `snap:${snap.id}:${l.componentCode}`,
          source: 'engineering_snapshot',
          projectCode: snap.projectCode,
          parentCode: snap.parentMaterialCode,
          parentName: snap.parentMaterialName || snap.parentMaterialCode,
          componentCode: l.componentCode,
          componentName: l.componentName || l.componentCode,
          unitQty: round4(toNum(l.unitQty, 1)),
          scrapRate: round4(toNum(l.scrapRate, 0)),
          isVirtual: Boolean(l.isVirtual),
          versionOrStatus: `本地快照 ${snap.versionLabel}`,
        });
      }
    } catch {
      // ignore
    }
  }

  for (const row of bomRows) {
    const raw = safeJsonParse(row.rawPayload);
    const parentCode = (
      row.docCode ||
      (typeof raw.productCode === 'string' ? raw.productCode : '')
    ).trim();
    const compCode = (
      row.materialCode ||
      (typeof raw.bomComponent_productCode === 'string'
        ? raw.bomComponent_productCode
        : '')
    ).trim();
    if (!parentCode || !compCode) continue;
    const wbs = (
      row.projectCode || (typeof raw.wbsCode === 'string' ? raw.wbsCode : '')
    ).trim();
    const numQty = toNum(
      raw.BomComponent_numeratorQuantity ??
        raw.numeratorQuantity ??
        raw.BomComponent_quantity ??
        row.qty,
      1,
    );
    const denQty = Math.max(
      0.0001,
      toNum(raw.BomComponent_denominatorQuantity ?? raw.denominatorQuantity, 1),
    );
    const rawScrap = toNum(raw.BomComponent_scrap ?? raw.scrap, 0);
    all.push({
      id: row.id,
      source: 'ys_bom',
      projectCode: wbs || null,
      parentCode,
      parentName:
        row.partnerName ||
        (typeof raw.productName === 'string' ? raw.productName : parentCode),
      componentCode: compCode,
      componentName:
        row.materialName ||
        (typeof raw.bomComponent_productName === 'string'
          ? raw.bomComponent_productName
          : compCode),
      unitQty: round4(numQty / denQty),
      scrapRate: round4(rawScrap > 1 ? rawScrap / 100 : rawScrap),
      isVirtual: toBool(raw.bomComponent_isVirtual ?? raw.isVirtual),
      versionOrStatus:
        (typeof raw.versionCode === 'string' && raw.versionCode) ||
        row.status ||
        'YS标准BOM',
    });
  }

  const filtered = all.filter((r) => {
    if (parentFilter && !r.parentCode.toLowerCase().includes(parentFilter))
      return false;
    if (compFilter && !r.componentCode.toLowerCase().includes(compFilter))
      return false;
    if (prjFilter && !(r.projectCode || '').toLowerCase().includes(prjFilter))
      return false;
    if (search) {
      const hay =
        `${r.projectCode ?? ''} ${r.parentCode} ${r.parentName} ${r.componentCode} ${r.componentName}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  return {
    page: safePage,
    pageSize,
    totalPages,
    total,
    rows: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
  };
}

// ==================== Project / Sales Order Raw Data Drilldown ====================

export async function getProjectMarginDrilldown(
  database: DatabaseManager,
  options: {
    readonly targetKey: string;
    readonly marginRedlinePct?: number;
    readonly laborOverheadPct?: number;
  },
) {
  const targetKey = options.targetKey.trim();
  const marginRedlinePct = toNum(options.marginRedlinePct, 18);
  const laborOverheadPct = toNum(options.laborOverheadPct, 8);
  const isSoKey = targetKey.startsWith('SO:');
  const targetOrderCode = isSoKey ? targetKey.slice(3) : null;
  const targetProjectCode = isSoKey ? null : targetKey;

  const conn = database.connection();
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
  const [ctx, salesRows, matOutRows, subRows] = await Promise.all([
    loadMrpContext(database),
    recRepo.findMany({ filter: { unitKey: 'sales_order' }, limit: 10000 }),
    targetProjectCode
      ? recRepo.findMany({
          filter: {
            unitKey: 'scm_material_out',
            projectCode: targetProjectCode,
          },
          limit: 5000,
        })
      : Promise.resolve([] as SyncYsRecordRow[]),
    targetProjectCode
      ? recRepo.findMany({
          filter: {
            unitKey: 'mfg_subcontract_order',
            projectCode: targetProjectCode,
          },
          limit: 2000,
        })
      : Promise.resolve([] as SyncYsRecordRow[]),
  ]);

  const matchedSales = salesRows.filter((r) => {
    if (targetProjectCode) {
      return (r.projectCode || '').trim() === targetProjectCode;
    }
    return (
      !(r.projectCode || '').trim() && r.docCode.trim() === targetOrderCode
    );
  });

  const salesOrders: Array<{
    readonly docCode: string;
    readonly docDate: string | null;
    readonly customerName: string;
    readonly materialCode: string;
    readonly materialName: string;
    readonly qty: number;
    readonly sendQty: number;
    readonly oriSum: number;
    readonly taxRate: number;
    readonly revenueExTax: number;
    readonly costAmt: number;
  }> = [];

  const bomDetails: Array<{
    readonly salesOrderCode: string;
    readonly parentCode: string;
    readonly componentCode: string;
    readonly componentName: string;
    readonly grossQty: number;
    readonly availableQty: number;
    readonly lockedQty: number;
    readonly buyQty: number;
    readonly stockUnitPrice: number;
    readonly purchaseUnitPrice: number;
    readonly stage1LineCost: number;
    readonly stage2BookLineCost: number;
    readonly moqExcessQty: number;
    readonly obsolescenceRiskCost: number;
    readonly isDedicated: boolean;
  }> = [];

  let totalOriSum = 0;
  let totalRevenueExTax = 0;
  let totalOrderCostAmt = 0;
  let totalBomEstCost = 0;
  let totalStage2BookMat = 0;
  let totalStage2ObsCost = 0;
  let hasBomMatch = false;
  let customerName = '未知客户';

  for (const row of matchedSales) {
    const raw = safeJsonParse(row.rawPayload);
    if (row.partnerName) customerName = row.partnerName;
    const qty = Math.max(0, toNum(raw.qty ?? row.qty, 0));
    const sendQty = Math.max(0, toNum(raw.sendQty, 0));
    const oriSum = toNum(raw.oriSum ?? row.amount, 0);
    const taxRate = toNum(raw.taxRate, 13);
    const revExTax = oriSum > 0 ? round2(oriSum / (1 + taxRate / 100)) : 0;
    const costAmt = round2(toNum(raw.costAmt, 0));
    const matCode = (
      row.materialCode || (typeof raw.skuCode === 'string' ? raw.skuCode : '')
    ).trim();

    totalOriSum += oriSum;
    totalRevenueExTax += revExTax;
    totalOrderCostAmt += costAmt;

    salesOrders.push({
      docCode: row.docCode,
      docDate: row.docDate,
      customerName: row.partnerName || customerName,
      materialCode: matCode || '—',
      materialName: row.materialName || matCode || '—',
      qty: round4(qty),
      sendQty: round4(sendQty),
      oriSum: round2(oriSum),
      taxRate,
      revenueExTax: revExTax,
      costAmt,
    });

    const bomChildren = matCode ? ctx.bomByParent.get(matCode) : undefined;
    if (bomChildren && bomChildren.length > 0 && qty > 0) {
      hasBomMatch = true;
      for (const edge of bomChildren) {
        const compGross = round4(
          qty * edge.unitQty * (1 + edge.scrapRate) + edge.fixedLoss,
        );
        const { stockPrice, purchasePrice } = resolveUnitPrices(
          ctx,
          edge.componentCode,
        );
        const stage1Line = round2(compGross * purchasePrice);
        const avail = round4(
          ctx.stockByMat.get(edge.componentCode)?.availableQty ?? 0,
        );
        const lockQty = round4(Math.min(compGross, avail));
        const buyQty = round4(Math.max(0, compGross - lockQty));
        const stage2Line = round2(
          lockQty * stockPrice + buyQty * purchasePrice,
        );
        const policy = ctx.policyByMat.get(edge.componentCode);
        const isDedicated = Boolean(policy && toBool(policy.isDedicated));
        let excess = 0;
        let obsCost = 0;
        if (buyQty > 0 && policy && isDedicated) {
          const moq = Math.max(1, policy.moq);
          const mpq = Math.max(1, policy.mpq);
          const rounded = Math.max(moq, Math.ceil(buyQty / mpq) * mpq);
          excess = round4(Math.max(0, rounded - buyQty));
          obsCost = round2(excess * purchasePrice * policy.obsolescenceRate);
        }
        totalBomEstCost += stage1Line;
        totalStage2BookMat += stage2Line;
        totalStage2ObsCost += obsCost;
        bomDetails.push({
          salesOrderCode: row.docCode,
          parentCode: matCode,
          componentCode: edge.componentCode,
          componentName: edge.componentName,
          grossQty: compGross,
          availableQty: avail,
          lockedQty: lockQty,
          buyQty,
          stockUnitPrice: stockPrice,
          purchaseUnitPrice: purchasePrice,
          stage1LineCost: stage1Line,
          stage2BookLineCost: stage2Line,
          moqExcessQty: excess,
          obsolescenceRiskCost: obsCost,
          isDedicated,
        });
      }
    } else if (matCode && qty > 0) {
      const { stockPrice, purchasePrice } = resolveUnitPrices(ctx, matCode);
      if (purchasePrice > 0) {
        totalStage2BookMat += round2(qty * stockPrice);
      }
    }
  }

  const materialOuts = matOutRows.map((m) => {
    const raw = safeJsonParse(m.rawPayload);
    const qty = round4(toNum(raw.qty ?? m.qty, 0));
    const unitPrice = round4(toNum(raw.natUnitPrice, 0));
    const natMoney = round2(toNum(raw.natMoney ?? m.amount, 0));
    return {
      docCode: m.docCode,
      docDate: m.docDate,
      materialCode: m.materialCode || '—',
      materialName: m.materialName || '—',
      qty,
      unitPrice,
      natMoney,
      warehouseName: m.partnerName || '—',
    };
  });

  const subcontracts = subRows.map((s) => {
    const raw = safeJsonParse(s.rawPayload);
    const netMoneyFC = round2(toNum(raw.netMoneyFC ?? s.amount, 0));
    return {
      docCode: s.docCode,
      docDate: s.docDate,
      vendorName: s.partnerName || '—',
      materialCode: s.materialCode || '—',
      materialName: s.materialName || '—',
      qty: round4(toNum(s.qty, 0)),
      netMoneyFC,
    };
  });

  const revExTax = round2(totalRevenueExTax);
  const overhead = round2(revExTax * (laborOverheadPct / 100));
  const stage1Mat = round2(
    hasBomMatch && totalBomEstCost > 0
      ? totalBomEstCost
      : totalOrderCostAmt > 0
        ? totalOrderCostAmt
        : totalStage2BookMat,
  );
  const stage1EstCost = round2(stage1Mat + overhead);
  const stage2Mat = round2(
    totalStage2BookMat > 0 ? totalStage2BookMat : stage1Mat,
  );
  const stage2BookCost = round2(stage2Mat + overhead);
  const stage2Obs = round2(totalStage2ObsCost);
  const stage2RiskCost = round2(stage2BookCost + stage2Obs);
  const actualMat = round2(
    materialOuts.reduce((acc, m) => acc + m.natMoney, 0),
  );
  const actualSub = round2(
    subcontracts.reduce((acc, s) => acc + s.netMoneyFC, 0),
  );
  const hasActual = actualMat > 0 || actualSub > 0;
  const stage3TotalCost = hasActual
    ? round2(actualMat + actualSub + overhead)
    : 0;

  const stage1MarginPct = calcMarginPct(revExTax, stage1EstCost);
  const stage2BookMarginPct = calcMarginPct(revExTax, stage2BookCost);
  const stage2RiskMarginPct = calcMarginPct(revExTax, stage2RiskCost);
  const stage3ActualMarginPct = hasActual
    ? calcMarginPct(revExTax, stage3TotalCost)
    : null;

  return {
    targetKey,
    projectCode: targetProjectCode,
    salesOrderCode: targetOrderCode,
    customerName,
    marginRedlinePct,
    laborOverheadPct,
    reconciliation: {
      salesOrderCount: salesOrders.length,
      materialOutCount: materialOuts.length,
      subcontractCount: subcontracts.length,
      bomLineCount: bomDetails.length,
      totalOriSum: round2(totalOriSum),
      revenueExTax: revExTax,
      overheadCost: overhead,
      stage1MaterialCost: stage1Mat,
      stage1EstCost,
      stage1MarginPct,
      stage1Source: hasBomMatch
        ? 'bom'
        : totalOrderCostAmt > 0
          ? 'order_cost'
          : 'po_fallback',
      stage2MaterialCost: stage2Mat,
      stage2BookCost,
      stage2BookMarginPct,
      stage2ObsolescenceCost: stage2Obs,
      stage2RiskCost,
      stage2RiskMarginPct,
      stage3ActualMaterialCost: actualMat,
      stage3SubcontractCost: actualSub,
      stage3TotalCost,
      stage3ActualMarginPct,
    },
    salesOrders,
    materialOuts,
    subcontracts,
    bomDetails,
  };
}

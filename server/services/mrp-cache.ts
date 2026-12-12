import type { DatabaseManager } from '@nocobase/db';

interface SyncYsRecordLite {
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

export interface MrpProjectMarginCacheRow {
  readonly id: string;
  readonly targetKey: string;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly inMasterProject: boolean | number;
  readonly hasSalesOrder: boolean | number;
  readonly hasBom: boolean | number;
  readonly hasMaterialOut: boolean | number;
  readonly isObsolete: boolean | number;
  readonly isArchived: boolean | number;
  readonly archivedAt: Date | string | null;
  readonly archiveNote: string | null;
  readonly projectStatus: string;
  readonly customerName: string | null;
  readonly salesOrderCodesJson: string;
  readonly earliestOrderDate: string | null;
  readonly latestOrderDate: string | null;
  readonly deliveryProgressPct: number;
  readonly orderLineCount: number;
  readonly bomLineCount: number;
  readonly revenueWithTax: number;
  readonly revenueExTax: number;
  readonly stage1MatCost: number;
  readonly stage1Source: string;
  readonly stage2BookMatCost: number;
  readonly stage2ObsCost: number;
  readonly stage3ActualMatCost: number;
  readonly stage3SubcontractCost: number;
  readonly computedAt: Date | string;
}

interface PolicyLite {
  readonly materialCode: string;
  readonly isDedicated: boolean | number;
  readonly moq: number;
  readonly mpq: number;
  readonly defaultUnitPrice: number;
  readonly obsolescenceRate: number;
}

interface SnapshotLite {
  readonly projectCode: string | null;
  readonly parentMaterialCode: string;
  readonly linesJson: string;
}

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

function safeJson(raw: string | null): Record<string, unknown> {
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

function unwrapZhName(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const zh = obj.zh_CN ?? obj.zh ?? obj.name;
    if (typeof zh === 'string') return zh.trim();
  }
  return '';
}

let isRefreshing = false;
let pendingDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastRefreshDurationMs = 0;
let pendingFullRefresh = false;
const pendingProjectCodes = new Set<string>();

export function getMrpCacheRuntimeState() {
  return {
    refreshing: isRefreshing,
    lastRefreshDurationMs,
  };
}

/**
 * 后台异步防抖触发 MRP 预汇聚缓存刷新（YS 数据同步完成后自动调用，不阻塞导入请求）。
 * 传入 projectCodes 时执行局部增量重算，未传时执行全量重算。
 */
export function scheduleMrpCacheRefresh(
  database: DatabaseManager,
  _reason?: string,
  projectCodes?: readonly string[],
): void {
  if (projectCodes && projectCodes.length > 0) {
    for (const code of projectCodes) {
      const trimmed = code.trim();
      if (trimmed) pendingProjectCodes.add(trimmed);
    }
  } else {
    pendingFullRefresh = true;
  }
  if (pendingDebounceTimer) {
    clearTimeout(pendingDebounceTimer);
  }
  pendingDebounceTimer = setTimeout(() => {
    pendingDebounceTimer = null;
    const isFull = pendingFullRefresh || pendingProjectCodes.size === 0;
    const codes = isFull ? undefined : [...pendingProjectCodes];
    pendingFullRefresh = false;
    pendingProjectCodes.clear();
    void refreshMrpProjectMarginsCache(database, {
      projectCodes: codes,
    }).catch(() => {
      // background refresh errors are non-fatal
    });
  }, 1500);
}

/**
 * 以项目主档案 (master_project) 为锚点 + 未挂项目号销售订单，预汇聚每个项目的：
 * - BOM 覆盖状态（WBS 项目 BOM + 成品 BOM + 本地工程快照）
 * - 废弃/无单识别（建档但无销售单且无领料/委外，或已停用）
 * - 三阶段毛利基础材料成本与实际领料/委外成本
 * 支持传入 options.projectCodes 进行局部增量刷新（避免全量重算 2,065 个项目），
 * 同时完整保留用户已设置的「归档标记」(isArchived / archivedAt / archiveNote)。
 */
export async function refreshMrpProjectMarginsCache(
  database: DatabaseManager,
  options?: {
    readonly projectCodes?: readonly string[];
  },
) {
  if (isRefreshing) {
    return {
      skipped: true,
      rowCount: 0,
      durationMs: 0,
      incremental: false,
    };
  }
  isRefreshing = true;
  const startedAt = Date.now();
  try {
    const conn = database.connection();
    const recRepo = conn.repository<SyncYsRecordLite>('syncYsRecords');
    const cacheRepo =
      conn.repository<MrpProjectMarginCacheRow>('mrpProjectMargins');
    const policyRepo = conn.repository<PolicyLite>('mrpMaterialPolicies');
    const snapRepo = conn.repository<SnapshotLite>('mrpBomSnapshots');

    const requestedCodes = new Set(
      (options?.projectCodes ?? []).map((c) => c.trim()).filter(Boolean),
    );
    const existingCache = await cacheRepo.findMany({ limit: 20_000 });
    const isIncremental = requestedCodes.size > 0 && existingCache.length > 0;

    const [
      rawMasterProjects,
      rawSalesRows,
      rawMatOutRows,
      rawSubRows,
      stockRows,
      invCostRows,
      poRows,
      bomRows,
      policies,
      snapshots,
    ] = await Promise.all([
      recRepo.findMany({
        filter: { unitKey: 'master_project' },
        limit: 10_000,
      }),
      recRepo.findMany({ filter: { unitKey: 'sales_order' }, limit: 15_000 }),
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 90_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'mfg_subcontract_order' },
        limit: 10_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_current_stock' },
        limit: 15_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'fin_inventory_cost' },
        limit: 10_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_purchase_order' },
        limit: 50_000,
      }),
      recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 180_000 }),
      policyRepo.findMany({ limit: 5000 }),
      snapRepo.findMany({ limit: 500 }),
    ]);

    const masterProjects = isIncremental
      ? rawMasterProjects.filter((mp) => {
          const code = (mp.projectCode || mp.docCode || '').trim();
          return Boolean(code && requestedCodes.has(code));
        })
      : rawMasterProjects;
    const salesRows = isIncremental
      ? rawSalesRows.filter((s) => {
          const code = (s.projectCode || '').trim();
          return Boolean(code && requestedCodes.has(code));
        })
      : rawSalesRows;
    const matOutRows = isIncremental
      ? rawMatOutRows.filter((m) => {
          const code = (m.projectCode || '').trim();
          return Boolean(code && requestedCodes.has(code));
        })
      : rawMatOutRows;
    const subRows = isIncremental
      ? rawSubRows.filter((s) => {
          const code = (s.projectCode || '').trim();
          return Boolean(code && requestedCodes.has(code));
        })
      : rawSubRows;

    // Preserve archive flags
    const archiveByKey = new Map<
      string,
      {
        isArchived: boolean;
        archivedAt: Date | string | null;
        archiveNote: string | null;
      }
    >();
    for (const c of existingCache) {
      if (toBool(c.isArchived)) {
        archiveByKey.set(c.targetKey, {
          isArchived: true,
          archivedAt: c.archivedAt,
          archiveNote: c.archiveNote,
        });
      }
    }

    // Build lookup maps
    const policyByMat = new Map<string, PolicyLite>();
    for (const p of policies) policyByMat.set(p.materialCode, p);

    const stockAvailByMat = new Map<string, number>();
    for (const row of stockRows) {
      const raw = safeJson(row.rawPayload);
      const code = (
        row.materialCode ||
        (typeof raw.product_code === 'string' ? raw.product_code : '')
      ).trim();
      if (!code) continue;
      const avail = toNum(raw.availableqty ?? raw.currentqty ?? row.qty, 0);
      stockAvailByMat.set(
        code,
        (stockAvailByMat.get(code) ?? 0) + Math.max(0, avail),
      );
    }

    const weightedPriceByMat = new Map<string, number>();
    const wAgg = new Map<
      string,
      { money: number; num: number; price: number }
    >();
    for (const row of invCostRows) {
      const raw = safeJson(row.rawPayload);
      const code = (
        row.materialCode ||
        (typeof raw.productCode === 'string' ? raw.productCode : '')
      ).trim();
      if (!code) continue;
      const num = toNum(raw.num ?? row.qty, 0);
      const money = toNum(raw.money ?? row.amount, 0);
      const price = toNum(raw.price, num > 0 ? money / num : 0);
      if (price <= 0 && money <= 0) continue;
      const prev = wAgg.get(code) ?? { money: 0, num: 0, price: 0 };
      wAgg.set(code, {
        money: prev.money + Math.max(0, money),
        num: prev.num + Math.max(0, num),
        price: price > 0 ? price : prev.price,
      });
    }
    for (const [code, agg] of wAgg.entries()) {
      const avg =
        agg.num > 0 && agg.money > 0 ? agg.money / agg.num : agg.price;
      if (avg > 0) weightedPriceByMat.set(code, round4(avg));
    }

    const latestPoPriceByMat = new Map<string, number>();
    const latestPoDateByMat = new Map<string, string>();
    for (const row of poRows) {
      const raw = safeJson(row.rawPayload);
      const code = (row.materialCode || '').trim();
      if (!code) continue;
      const qty = toNum(raw.qty ?? row.qty, 0);
      const taxRate = toNum(raw.taxRate ?? raw.listTaxRate, 13);
      const directExTaxPrice = toNum(raw.oriUnitPrice ?? raw.natUnitPrice, 0);
      const directTaxPrice = toNum(raw.oriTaxUnitPrice, 0);
      let unitPrice = 0;
      if (directExTaxPrice > 0) unitPrice = directExTaxPrice;
      else if (directTaxPrice > 0)
        unitPrice = directTaxPrice / (1 + taxRate / 100);
      else if (qty > 0 && row.amount > 0)
        unitPrice = row.amount / (1 + taxRate / 100) / qty;
      if (unitPrice > 0) {
        const dateKey = row.docDate || '1970-01-01';
        if (dateKey >= (latestPoDateByMat.get(code) ?? '')) {
          latestPoDateByMat.set(code, dateKey);
          latestPoPriceByMat.set(code, round4(unitPrice));
        }
      }
    }

    const getPrices = (code: string) => {
      const pol = policyByMat.get(code);
      const polPrice =
        pol && pol.defaultUnitPrice > 0 ? pol.defaultUnitPrice : 0;
      const poPrice = latestPoPriceByMat.get(code) ?? 0;
      const wPrice = weightedPriceByMat.get(code) ?? 0;
      const purchasePrice =
        poPrice > 0 ? poPrice : polPrice > 0 ? polPrice : wPrice;
      const stockPrice = wPrice > 0 ? wPrice : purchasePrice;
      return { stockPrice, purchasePrice };
    };

    // BOM lookup by parentCode AND by project wbsCode
    interface BomEdgeLite {
      componentCode: string;
      unitQty: number;
      scrapRate: number;
      fixedLoss: number;
    }
    const bomByParent = new Map<string, BomEdgeLite[]>();
    const bomCountByProject = new Map<string, number>();
    const seenEdge = new Set<string>();
    for (const row of bomRows) {
      const raw = safeJson(row.rawPayload);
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
      const wbs = (
        row.projectCode || (typeof raw.wbsCode === 'string' ? raw.wbsCode : '')
      ).trim();
      if (wbs) {
        bomCountByProject.set(wbs, (bomCountByProject.get(wbs) ?? 0) + 1);
      }
      if (!parentCode || !compCode || parentCode === compCode) continue;
      const key = `${parentCode}::${compCode}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      const numQty = toNum(
        raw.BomComponent_numeratorQuantity ??
          raw.numeratorQuantity ??
          raw.BomComponent_quantity ??
          row.qty,
        1,
      );
      const denQty = Math.max(
        0.0001,
        toNum(
          raw.BomComponent_denominatorQuantity ?? raw.denominatorQuantity,
          1,
        ),
      );
      const rawScrap = toNum(raw.BomComponent_scrap ?? raw.scrap, 0);
      const list = bomByParent.get(parentCode) ?? [];
      list.push({
        componentCode: compCode,
        unitQty: numQty / denQty > 0 ? numQty / denQty : 1,
        scrapRate: rawScrap > 1 ? rawScrap / 100 : Math.max(0, rawScrap),
        fixedLoss: Math.max(
          0,
          toNum(raw.bomComponent_mustLossQuantity ?? raw.mustLossQuantity, 0),
        ),
      });
      bomByParent.set(parentCode, list);
    }
    for (const snap of snapshots) {
      if (snap.projectCode) {
        bomCountByProject.set(
          snap.projectCode,
          (bomCountByProject.get(snap.projectCode) ?? 0) + 1,
        );
      }
      if (!bomByParent.has(snap.parentMaterialCode)) {
        try {
          const lines = JSON.parse(snap.linesJson) as Array<{
            componentCode: string;
            unitQty: number;
            scrapRate?: number;
            fixedLoss?: number;
            unitPrice?: number;
          }>;
          const edges: BomEdgeLite[] = [];
          for (const l of lines) {
            if (!l.componentCode) continue;
            edges.push({
              componentCode: l.componentCode,
              unitQty: Math.max(0.0001, toNum(l.unitQty, 1)),
              scrapRate:
                toNum(l.scrapRate, 0) > 1
                  ? toNum(l.scrapRate, 0) / 100
                  : Math.max(0, toNum(l.scrapRate, 0)),
              fixedLoss: Math.max(0, toNum(l.fixedLoss, 0)),
            });
            if (
              l.unitPrice &&
              l.unitPrice > 0 &&
              !latestPoPriceByMat.has(l.componentCode)
            ) {
              latestPoPriceByMat.set(l.componentCode, l.unitPrice);
            }
          }
          if (edges.length > 0) bomByParent.set(snap.parentMaterialCode, edges);
        } catch {
          // ignore
        }
      }
    }

    // Actual material out & subcontract by projectCode
    const actualMatByPrj = new Map<string, number>();
    const matOutDateByPrj = new Map<string, string>();
    for (const m of matOutRows) {
      const p = (m.projectCode || '').trim();
      if (!p) continue;
      const raw = safeJson(m.rawPayload);
      actualMatByPrj.set(
        p,
        (actualMatByPrj.get(p) ?? 0) + toNum(raw.natMoney ?? m.amount, 0),
      );
      const d = m.docDate ? m.docDate.slice(0, 10) : '';
      if (d && d > (matOutDateByPrj.get(p) ?? '')) matOutDateByPrj.set(p, d);
    }
    const actualSubByPrj = new Map<string, number>();
    for (const s of subRows) {
      const p = (s.projectCode || '').trim();
      if (!p) continue;
      const raw = safeJson(s.rawPayload);
      actualSubByPrj.set(
        p,
        (actualSubByPrj.get(p) ?? 0) + toNum(raw.netMoneyFC ?? s.amount, 0),
      );
    }

    // Anchor map on master_project first!
    interface Acc {
      targetKey: string;
      projectCode: string | null;
      projectName: string | null;
      inMasterProject: boolean;
      masterDisabled: boolean;
      orderCodes: Set<string>;
      customerName: string;
      earliestDate: string | null;
      latestDate: string | null;
      totalOrderedQty: number;
      totalSentQty: number;
      orderLineCount: number;
      bomLineCount: number;
      revenueWithTax: number;
      revenueExTax: number;
      bomEstCost: number;
      orderCostAmt: number;
      hasBomMatch: boolean;
      stage2BookMat: number;
      stage2ObsCost: number;
    }

    const groups = new Map<string, Acc>();
    for (const mp of masterProjects) {
      const code = (mp.projectCode || mp.docCode || '').trim();
      if (!code) continue;
      const raw = safeJson(mp.rawPayload);
      const name =
        unwrapZhName(raw.name) || mp.materialName || mp.partnerName || code;
      const enableVal = raw.enable;
      const masterDisabled =
        enableVal === 0 || enableVal === '0' || enableVal === false;
      const createdYmd = mp.docDate ? mp.docDate.slice(0, 10) : null;
      const wbsBomCnt = bomCountByProject.get(code) ?? 0;
      groups.set(code, {
        targetKey: code,
        projectCode: code,
        projectName: name,
        inMasterProject: true,
        masterDisabled,
        orderCodes: new Set(),
        customerName: '—',
        earliestDate: createdYmd,
        latestDate: createdYmd,
        totalOrderedQty: 0,
        totalSentQty: 0,
        orderLineCount: 0,
        bomLineCount: wbsBomCnt,
        revenueWithTax: 0,
        revenueExTax: 0,
        bomEstCost: 0,
        orderCostAmt: 0,
        hasBomMatch: wbsBomCnt > 0,
        stage2BookMat: 0,
        stage2ObsCost: 0,
      });
    }

    // Merge sales_order rows into master_project or SO:<docCode>
    for (const row of salesRows) {
      const raw = safeJson(row.rawPayload);
      const prj = (row.projectCode || '').trim() || null;
      const key = prj || `SO:${row.docCode}`;
      const orderDate = row.docDate ? row.docDate.slice(0, 10) : null;
      let acc = groups.get(key);
      if (!acc) {
        const wbsBomCnt = prj ? (bomCountByProject.get(prj) ?? 0) : 0;
        acc = {
          targetKey: key,
          projectCode: prj,
          projectName: prj,
          inMasterProject: false,
          masterDisabled: false,
          orderCodes: new Set(),
          customerName: row.partnerName || '未知客户',
          earliestDate: orderDate,
          latestDate: orderDate,
          totalOrderedQty: 0,
          totalSentQty: 0,
          orderLineCount: 0,
          bomLineCount: wbsBomCnt,
          revenueWithTax: 0,
          revenueExTax: 0,
          bomEstCost: 0,
          orderCostAmt: 0,
          hasBomMatch: wbsBomCnt > 0,
          stage2BookMat: 0,
          stage2ObsCost: 0,
        };
        groups.set(key, acc);
      }
      if (row.partnerName && acc.customerName === '—') {
        acc.customerName = row.partnerName;
      }
      if (orderDate) {
        if (!acc.earliestDate || orderDate < acc.earliestDate)
          acc.earliestDate = orderDate;
        if (!acc.latestDate || orderDate > acc.latestDate)
          acc.latestDate = orderDate;
      }
      acc.orderCodes.add(row.docCode);
      acc.orderLineCount += 1;

      const qty = Math.max(0, toNum(raw.qty ?? row.qty, 0));
      const sendQty = Math.max(0, toNum(raw.sendQty, 0));
      acc.totalOrderedQty += qty;
      acc.totalSentQty += Math.min(qty, sendQty);

      const oriSum = toNum(raw.oriSum ?? row.amount, 0);
      const taxRate = toNum(raw.taxRate, 13);
      const revExTax = oriSum > 0 ? oriSum / (1 + taxRate / 100) : 0;
      acc.revenueWithTax += oriSum;
      acc.revenueExTax += revExTax;
      acc.orderCostAmt += toNum(raw.costAmt, 0);

      const matCode = (
        row.materialCode || (typeof raw.skuCode === 'string' ? raw.skuCode : '')
      ).trim();
      const bomChildren = matCode ? bomByParent.get(matCode) : undefined;
      if (bomChildren && bomChildren.length > 0 && qty > 0) {
        acc.hasBomMatch = true;
        acc.bomLineCount += bomChildren.length;
        for (const edge of bomChildren) {
          const compGross =
            qty * edge.unitQty * (1 + edge.scrapRate) + edge.fixedLoss;
          const { stockPrice, purchasePrice } = getPrices(edge.componentCode);
          acc.bomEstCost += compGross * purchasePrice;
          const avail = stockAvailByMat.get(edge.componentCode) ?? 0;
          const lockQty = Math.min(compGross, avail);
          const buyQty = Math.max(0, compGross - lockQty);
          acc.stage2BookMat += lockQty * stockPrice + buyQty * purchasePrice;
          const pol = policyByMat.get(edge.componentCode);
          if (buyQty > 0 && pol && toBool(pol.isDedicated)) {
            const moq = Math.max(1, pol.moq);
            const mpq = Math.max(1, pol.mpq);
            const rounded = Math.max(moq, Math.ceil(buyQty / mpq) * mpq);
            const excess = Math.max(0, rounded - buyQty);
            acc.stage2ObsCost += excess * purchasePrice * pol.obsolescenceRate;
          }
        }
      } else if (matCode && qty > 0) {
        const { stockPrice, purchasePrice } = getPrices(matCode);
        if (purchasePrice > 0) acc.stage2BookMat += qty * stockPrice;
      }
    }

    const now = new Date();
    const cacheRows: MrpProjectMarginCacheRow[] = [];
    for (const acc of groups.values()) {
      const actualMat = round2(
        acc.projectCode ? (actualMatByPrj.get(acc.projectCode) ?? 0) : 0,
      );
      const actualSub = round2(
        acc.projectCode ? (actualSubByPrj.get(acc.projectCode) ?? 0) : 0,
      );
      const hasActual = actualMat > 0 || actualSub > 0;
      const hasSalesOrder = acc.orderLineCount > 0;
      const matDate = acc.projectCode
        ? (matOutDateByPrj.get(acc.projectCode) ?? null)
        : null;
      const latestDate =
        matDate && (!acc.latestDate || matDate > acc.latestDate)
          ? matDate
          : acc.latestDate;
      const deliveryProgressPct =
        acc.totalOrderedQty > 0
          ? round2(
              Math.min(100, (acc.totalSentQty / acc.totalOrderedQty) * 100),
            )
          : 0;
      const isObsolete =
        acc.masterDisabled ||
        (!hasSalesOrder && !hasActual && !acc.hasBomMatch);

      let projectStatus: string;
      if (!acc.projectCode) {
        projectStatus = 'unassigned';
      } else if (isObsolete) {
        projectStatus = 'obsolete';
      } else if (hasSalesOrder && deliveryProgressPct >= 95 && hasActual) {
        projectStatus = 'delivered';
      } else if (hasActual || deliveryProgressPct > 0) {
        projectStatus = 'in_progress';
      } else {
        projectStatus = 'quoting';
      }

      const stage1Source = acc.hasBomMatch
        ? 'bom'
        : acc.orderCostAmt > 0
          ? 'order_cost'
          : 'po_fallback';
      const stage1MatCost = round2(
        acc.hasBomMatch && acc.bomEstCost > 0
          ? acc.bomEstCost
          : acc.orderCostAmt > 0
            ? acc.orderCostAmt
            : acc.stage2BookMat,
      );
      const stage2BookMatCost = round2(
        acc.stage2BookMat > 0 ? acc.stage2BookMat : stage1MatCost,
      );

      const arch = archiveByKey.get(acc.targetKey);
      cacheRows.push({
        id: acc.targetKey.slice(0, 155),
        targetKey: acc.targetKey.slice(0, 155),
        projectCode: acc.projectCode ? acc.projectCode.slice(0, 125) : null,
        projectName: acc.projectName ? acc.projectName.slice(0, 250) : null,
        inMasterProject: acc.inMasterProject,
        hasSalesOrder,
        hasBom: acc.hasBomMatch,
        hasMaterialOut: hasActual,
        isObsolete,
        isArchived: arch?.isArchived ?? false,
        archivedAt: arch?.archivedAt ?? null,
        archiveNote: arch?.archiveNote ?? null,
        projectStatus,
        customerName: (acc.customerName || '—').slice(0, 250),
        salesOrderCodesJson: JSON.stringify([...acc.orderCodes].slice(0, 20)),
        earliestOrderDate: acc.earliestDate,
        latestOrderDate: latestDate,
        deliveryProgressPct,
        orderLineCount: acc.orderLineCount,
        bomLineCount: acc.bomLineCount,
        revenueWithTax: round2(acc.revenueWithTax),
        revenueExTax: round2(acc.revenueExTax),
        stage1MatCost,
        stage1Source,
        stage2BookMatCost,
        stage2ObsCost: round2(acc.stage2ObsCost),
        stage3ActualMatCost: actualMat,
        stage3SubcontractCost: actualSub,
        computedAt: now,
      });
    }

    // Upsert cache cleanly (zero empty-table window during refresh, and avoids empty deleteMany filter)
    const existingIds = new Set(existingCache.map((c) => c.id));
    const nextIds = new Set<string>();
    for (const row of cacheRows) {
      nextIds.add(row.id);
      if (existingIds.has(row.id)) {
        const { id: _id, ...updateValues } = row;
        await cacheRepo.updateOne({
          filter: { id: row.id },
          values: updateValues,
        });
      } else {
        await cacheRepo.createOne({ values: row });
      }
    }
    // 仅全量刷新时清理已不存在的旧项目缓存行；局部增量刷新不删除未涉及项目
    if (!isIncremental) {
      const staleIds = [...existingIds].filter((id) => !nextIds.has(id));
      for (const staleId of staleIds) {
        await cacheRepo.deleteMany({ filter: { id: staleId } });
      }
    }

    lastRefreshDurationMs = Date.now() - startedAt;
    return {
      skipped: false,
      rowCount: cacheRows.length,
      durationMs: lastRefreshDurationMs,
      incremental: isIncremental,
    };
  } finally {
    isRefreshing = false;
  }
}

export async function setProjectArchiveState(
  database: DatabaseManager,
  targetKey: string,
  isArchived: boolean,
  archiveNote?: string,
) {
  const repo = database
    .connection()
    .repository<MrpProjectMarginCacheRow>('mrpProjectMargins');
  const existing = await repo.findOne({ filter: { targetKey } });
  if (!existing) return null;
  const now = new Date();
  await repo.updateOne({
    filter: { id: existing.id },
    values: {
      isArchived,
      archivedAt: isArchived ? now : null,
      archiveNote: isArchived ? archiveNote?.trim() || '手动归档' : null,
    },
  });
  return {
    ...existing,
    isArchived,
    archivedAt: isArchived ? now : null,
    archiveNote: isArchived ? archiveNote?.trim() || '手动归档' : null,
  };
}

export async function batchArchiveProjects(
  database: DatabaseManager,
  options: {
    readonly beforeDate?: string;
    readonly statuses?: readonly string[];
    readonly archiveNote?: string;
  },
) {
  const repo = database
    .connection()
    .repository<MrpProjectMarginCacheRow>('mrpProjectMargins');
  const rows = await repo.findMany({
    filter: { isArchived: false },
    limit: 20_000,
  });
  const beforeDate = (options.beforeDate || '').trim().slice(0, 10);
  const statusSet =
    options.statuses && options.statuses.length > 0
      ? new Set(options.statuses)
      : null;
  const now = new Date();
  const note =
    options.archiveNote?.trim() ||
    (beforeDate ? `批量归档（${beforeDate} 以前）` : '批量归档');
  let archivedCount = 0;

  for (const row of rows) {
    if (statusSet && !statusSet.has(row.projectStatus)) continue;
    if (
      beforeDate &&
      (!row.latestOrderDate || row.latestOrderDate >= beforeDate)
    )
      continue;
    await repo.updateOne({
      filter: { id: row.id },
      values: {
        isArchived: true,
        archivedAt: now,
        archiveNote: note,
      },
    });
    archivedCount += 1;
  }
  return { archivedCount };
}

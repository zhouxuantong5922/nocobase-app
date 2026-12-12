import type { DatabaseManager } from '@nocobase/db';

interface SyncYsRecordRow {
  readonly id: string;
  readonly unitKey: string;
  readonly docCode: string;
  readonly docDate: string | null;
  readonly orgName: string | null;
  readonly partnerName: string | null;
  readonly projectCode: string | null;
  readonly ownerName: string | null;
  readonly materialCode: string | null;
  readonly materialName: string | null;
  readonly qty: number | null;
  readonly amount: number | null;
  readonly status: string | null;
  readonly rawPayload: string | null;
}

interface PolicyLite {
  readonly materialCode: string;
  readonly isDedicated: boolean | number;
  readonly moq: number;
  readonly mpq: number;
  readonly obsolescenceRate: number;
  readonly defaultUnitPrice: number;
}

export interface CockpitOrderGrossMarginRow {
  readonly id: string;
  readonly orderNo: string;
  readonly orderLineId: string;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly salesType: string;
  readonly salesDept: string | null;
  readonly salesPerson: string | null;
  readonly customerCode: string | null;
  readonly customerName: string | null;
  readonly materialCode: string;
  readonly materialName: string | null;
  readonly orderDate: string;
  readonly acctPeriod: string | null;
  readonly orderStatus: string;
  readonly isClosedPeriod: boolean | number;
  readonly hasBom: boolean | number;
  readonly costBasis: string;
  readonly orderQty: number;
  readonly deliveredQty: number;
  readonly origCurrency: string;
  readonly exchangeRate: number;
  readonly orderExclTaxAmt: number;
  readonly realizedExclTaxAmt: number;
  readonly estBomMatCost: number;
  readonly dynMrpMatCost: number;
  readonly moqIdleRiskCost: number;
  readonly actMatCost: number;
  readonly actLaborMfgCost: number;
  readonly actOutsourceFee: number;
  readonly actProjectDirectFee: number;
  readonly updatedAt: Date;
}

function toNum(v: unknown, fb = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fb;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

function sVal(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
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
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function calcGmPct(rev: number, cost: number): number | null {
  if (rev <= 0) return null;
  return round2(((rev - cost) / rev) * 100);
}

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const STATUS_LABEL: Readonly<Record<string, string>> = {
  ENDORDER: '已完成',
  DELIVERGOODS: '待发货',
  CONFIRMORDER: '已审核',
  TAKEDELIVERY: '待收货',
  PAYMONEY: '待付款',
  CLOSE: '已关闭',
};

let gmRefreshing = false;
let gmLastRefreshMs = 0;
let gmLastRefreshedAt: string | null = null;
let gmPhase = '空闲';
let gmProcessed = 0;
let gmTotal = 0;
let gmDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function getGrossMarginRefreshStatus() {
  return {
    running: gmRefreshing,
    phase: gmPhase,
    processed: gmProcessed,
    total: gmTotal,
    percent:
      gmTotal > 0
        ? Math.min(100, Math.round((gmProcessed / gmTotal) * 100))
        : 0,
    lastRefreshedAt: gmLastRefreshedAt,
    durationMs: gmLastRefreshMs,
  };
}

export function scheduleGrossMarginRefresh(database: DatabaseManager): void {
  if (gmDebounceTimer) clearTimeout(gmDebounceTimer);
  gmDebounceTimer = setTimeout(() => {
    gmDebounceTimer = null;
    void refreshGrossMarginWideTable(database).catch(() => {
      // background refresh errors are non-fatal
    });
  }, 2000);
}

export async function refreshGrossMarginWideTable(
  database: DatabaseManager,
  options?: { readonly laborOverheadPct?: number },
) {
  if (gmRefreshing) {
    return { skipped: true, rowCount: 0, durationMs: 0 };
  }
  gmRefreshing = true;
  gmPhase = '正在读取销售订单、BOM、存货成本与领料单…';
  gmProcessed = 0;
  gmTotal = 0;
  const startedAt = Date.now();
  const laborRate = toNum(options?.laborOverheadPct, 8) / 100;
  try {
    const conn = database.connection();
    const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');
    const gmRepo = conn.repository<CockpitOrderGrossMarginRow>(
      'cockpitOrderGrossMargins',
    );
    const policyRepo = conn.repository<PolicyLite>('mrpMaterialPolicies');

    const [
      existingGm,
      salesRows,
      bomRows,
      stockRows,
      invCostRows,
      poRows,
      matOutRows,
      subRows,
      policies,
    ] = await Promise.all([
      gmRepo.findMany({ limit: 30_000 }),
      recRepo.findMany({ filter: { unitKey: 'sales_order' }, limit: 20_000 }),
      recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 180_000 }),
      recRepo.findMany({
        filter: { unitKey: 'scm_current_stock' },
        limit: 20_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'fin_inventory_cost' },
        limit: 15_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_purchase_order' },
        limit: 50_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 90_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'mfg_subcontract_order' },
        limit: 10_000,
      }),
      policyRepo.findMany({ limit: 5_000 }),
    ]);

    // 1. Price & stock maps
    const policyByMat = new Map<string, PolicyLite>();
    for (const p of policies) policyByMat.set(p.materialCode, p);

    const availByMat = new Map<string, number>();
    for (const st of stockRows) {
      const mc = sVal(st.materialCode);
      if (!mc) continue;
      const r = safeJsonParse(st.rawPayload);
      const aq = toNum(r.availableqty ?? r.currentqty, 0);
      availByMat.set(mc, (availByMat.get(mc) ?? 0) + Math.max(0, aq));
    }

    const stockPriceByMat = new Map<string, { price: number; date: string }>();
    for (const ic of invCostRows) {
      const mc = sVal(ic.materialCode);
      if (!mc) continue;
      const r = safeJsonParse(ic.rawPayload);
      const p = toNum(r.price, 0);
      if (p <= 0) continue;
      const d = sVal(ic.docDate).slice(0, 10);
      const prev = stockPriceByMat.get(mc);
      if (!prev || d >= prev.date) {
        stockPriceByMat.set(mc, { price: p, date: d });
      }
    }

    // 外币采购单价统一折算人民币 CNY（优先本币单价，否则原币 × 汇率，避免 58 USD 被当成 ¥58 CNY）
    const FX_FALLBACK: Readonly<Record<string, number>> = {
      CNY: 1,
      RMB: 1,
      USD: 7.2,
      EUR: 7.8,
      GBP: 9.1,
      AUD: 4.7,
      HKD: 0.92,
      JPY: 0.048,
      SGD: 5.4,
    };
    const poPriceByMat = new Map<string, { price: number; date: string }>();
    for (const po of poRows) {
      const mc = sVal(po.materialCode);
      if (!mc) continue;
      const r = safeJsonParse(po.rawPayload);
      const taxRate = toNum(r.taxRate, 13);
      const curr = sVal(
        r.currency_code || r.natCurrency_code || 'CNY',
      ).toUpperCase();
      let p = toNum(r.natUnitPrice, 0);
      if (p <= 0) {
        const natTp = toNum(r.natTaxUnitPrice, 0);
        if (natTp > 0) p = natTp / (1 + taxRate / 100);
      }
      if (p <= 0) {
        let oriP = toNum(r.oriUnitPrice, 0);
        if (oriP <= 0) {
          const oriTp = toNum(r.oriTaxUnitPrice, 0);
          if (oriTp > 0) oriP = oriTp / (1 + taxRate / 100);
        }
        if (oriP > 0) {
          const rate =
            curr === 'CNY' || curr === 'RMB'
              ? 1
              : toNum(r.exchRate, 0) > 1.05
                ? toNum(r.exchRate, 1)
                : (FX_FALLBACK[curr] ?? 1);
          p = oriP * rate;
        }
      }
      if (p <= 0) continue;
      const d = sVal(po.docDate).slice(0, 10);
      const prev = poPriceByMat.get(mc);
      if (!prev || d >= prev.date) {
        poPriceByMat.set(mc, { price: p, date: d });
      }
    }

    const getUnitPrice = (mat: string) => {
      const sp = stockPriceByMat.get(mat)?.price ?? 0;
      const pp = poPriceByMat.get(mat)?.price ?? 0;
      const def = policyByMat.get(mat)?.defaultUnitPrice ?? 0;
      const stdPrice = sp > 0 ? sp : pp > 0 ? pp : def;
      const buyPrice = pp > 0 ? pp : sp > 0 ? sp : def;
      return { stdPrice, buyPrice };
    };

    // 2. BOM index：按母件 / WBS 仅保留「最新单一版本 (bomId + pubts/versionCode)」，彻底消除多版本重复叠加导致成本翻倍
    interface BomEdge {
      readonly compCode: string;
      readonly unitQty: number;
      readonly scrapRate: number;
      readonly fixedLoss: number;
    }
    interface BomVersionBucket {
      readonly bomId: string;
      readonly sortKey: string;
      readonly edges: BomEdge[];
    }
    const parentVersions = new Map<string, Map<string, BomVersionBucket>>();
    const wbsVersions = new Map<string, Map<string, BomVersionBucket>>();

    const addVersionEdge = (
      outer: Map<string, Map<string, BomVersionBucket>>,
      key: string,
      bomId: string,
      sortKey: string,
      edge: BomEdge,
    ) => {
      let byVer = outer.get(key);
      if (!byVer) {
        byVer = new Map();
        outer.set(key, byVer);
      }
      let bucket = byVer.get(bomId);
      if (!bucket) {
        bucket = { bomId, sortKey, edges: [] };
        byVer.set(bomId, bucket);
      }
      bucket.edges.push(edge);
    };

    for (const b of bomRows) {
      const r = safeJsonParse(b.rawPayload);
      const parentCode = sVal(r.productCode || b.docCode);
      const wbsCode = sVal(r.wbsCode || b.projectCode);
      const compCode = sVal(r.bomComponent_productCode || b.materialCode);
      if (!compCode) continue;
      const bomId = sVal(
        r.bomId || r.BomComponent_bomId || r.versionCode || 'default',
      );
      const sortKey = `${sVal(r.pubts || r.modifyTime || r.effectiveDate)}|${sVal(r.versionCode)}|${bomId}`;
      const num = toNum(
        r.BomComponent_numeratorQuantity ??
          r.numeratorQuantity ??
          r.BomComponent_quantity ??
          b.qty,
        0,
      );
      const den =
        toNum(r.BomComponent_denominatorQuantity ?? r.denominatorQuantity, 1) ||
        1;
      const edge: BomEdge = {
        compCode,
        unitQty: den > 0 ? num / den : num,
        scrapRate: toNum(r.BomComponent_scrap ?? r.scrap, 0) / 100,
        fixedLoss: toNum(r.bomComponent_mustLossQuantity, 0),
      };
      if (parentCode) {
        addVersionEdge(parentVersions, parentCode, bomId, sortKey, edge);
      }
      if (wbsCode) {
        addVersionEdge(wbsVersions, wbsCode, bomId, sortKey, edge);
      }
    }

    const pickLatestEdges = (
      outer: Map<string, Map<string, BomVersionBucket>>,
    ) => {
      const out = new Map<string, BomEdge[]>();
      for (const [k, byVer] of outer.entries()) {
        let best: BomVersionBucket | null = null;
        for (const bucket of byVer.values()) {
          if (!best || bucket.sortKey > best.sortKey) {
            best = bucket;
          }
        }
        if (best) out.set(k, best.edges);
      }
      return out;
    };
    const bomByParent = pickLatestEdges(parentVersions);
    const bomByWbs = pickLatestEdges(wbsVersions);

    // 3. Project-level actual material out & subcontract totals + revenue sum for proportional allocation
    const actMatByPrj = new Map<string, number>();
    const actSubByPrj = new Map<string, number>();
    const latestMatDateByPrj = new Map<string, string>();
    for (const m of matOutRows) {
      const pc = sVal(m.projectCode);
      if (!pc) continue;
      const r = safeJsonParse(m.rawPayload);
      const amt = toNum(r.natMoney ?? m.amount, 0);
      actMatByPrj.set(pc, (actMatByPrj.get(pc) ?? 0) + amt);
      const d = sVal(m.docDate).slice(0, 7);
      if (d && d > (latestMatDateByPrj.get(pc) ?? '')) {
        latestMatDateByPrj.set(pc, d);
      }
    }
    for (const s of subRows) {
      const pc = sVal(s.projectCode);
      if (!pc) continue;
      const r = safeJsonParse(s.rawPayload);
      const amt = toNum(r.netMoneyFC ?? s.amount, 0);
      actSubByPrj.set(pc, (actSubByPrj.get(pc) ?? 0) + amt);
    }

    // Pre-pass: valid sales orders (filter out 开立/DRAFT) and sum revenue per project
    interface ParsedOrder {
      readonly row: SyncYsRecordRow;
      readonly raw: Record<string, unknown>;
      readonly orderNo: string;
      readonly orderLineId: string;
      readonly projectCode: string | null;
      readonly orderExclTaxAmt: number;
    }
    const validOrders: ParsedOrder[] = [];
    const revSumByPrj = new Map<string, number>();

    for (const so of salesRows) {
      const raw = safeJsonParse(so.rawPayload);
      const stRaw = sVal(
        raw.nextStatusName || raw.nextStatus || raw.statusCode || so.status,
      );
      if (
        stRaw === '开立' ||
        stRaw === 'DRAFT' ||
        stRaw === 'OPPOSE' ||
        stRaw === 'SUBMIT'
      ) {
        continue;
      }
      const orderNo = sVal(raw.code || so.docCode);
      if (!orderNo) continue;
      // 使用 syncYsRecords.id 作为全局唯一行号，避免 19 位雪花 ID 在 JS 中精度截断导致唯一键冲突
      const orderLineId = so.id;
      const odp = asObj(raw.orderDetailPrices);
      const op = asObj(raw.orderPrices);
      const taxRate = toNum(raw.taxRate, 13);
      const exchRate = toNum(
        raw.orderDefineCharacter__TR65 ??
          asObj(raw.orderDefineCharacter).TR65 ??
          op.exchRate,
        1,
      );
      let exTaxCny = toNum(odp.natMoney, 0);
      if (exTaxCny <= 0) {
        const natSum = toNum(odp.natSum ?? op.payMoneyDomestic, 0);
        if (natSum > 0) {
          exTaxCny = natSum / (1 + taxRate / 100);
        } else {
          const oriSum = toNum(raw.oriSum ?? so.amount, 0);
          exTaxCny = oriSum > 0 ? (oriSum * exchRate) / (1 + taxRate / 100) : 0;
        }
      }
      const prjCode =
        sVal(raw.projectId_code || raw.wbsCode || so.projectCode) || null;
      if (prjCode && prjCode !== 'FXM') {
        revSumByPrj.set(prjCode, (revSumByPrj.get(prjCode) ?? 0) + exTaxCny);
      }
      validOrders.push({
        row: so,
        raw,
        orderNo,
        orderLineId,
        projectCode: prjCode,
        orderExclTaxAmt: round2(exTaxCny),
      });
    }

    const now = new Date();
    const gmRows: CockpitOrderGrossMarginRow[] = [];
    for (const item of validOrders) {
      const { row: so, raw, orderNo, orderLineId, projectCode } = item;
      const odc = asObj(raw.orderDefineCharacter);
      const op = asObj(raw.orderPrices);
      const salesType =
        sVal(
          raw.orderDefineCharacter__TR05_name ||
            odc.TR05_name ||
            raw.bizFlow_name,
        ) || (projectCode === 'FXM' ? '非项目销售' : '项目类销售');
      const salesDept = sVal(raw.saleDepartmentId_name) || null;
      const salesPerson = sVal(raw.corpContactUserName || so.ownerName) || null;
      const customerCode =
        sVal(raw.receiverCustId_code || raw.agentId_code) || null;
      const customerName = sVal(raw.agentId_name || so.partnerName) || null;
      const projectName = sVal(raw.projectId_name || raw.wbsName) || null;
      const materialCode =
        sVal(raw.productCode || raw.skuCode || so.materialCode) || 'UNKNOWN';
      const materialName =
        sVal(raw.productName || raw.skuName || so.materialName) || null;
      const orderDate =
        sVal(raw.vouchdate || so.docDate).slice(0, 10) || '2026-01-01';
      const rawStatus = sVal(
        raw.nextStatusName || raw.nextStatus || raw.statusCode || so.status,
      );
      const orderStatus = STATUS_LABEL[rawStatus] ?? (rawStatus || '已审核');
      const orderQty = round4(toNum(raw.qty ?? so.qty, 0));
      const deliveredQty = round4(
        toNum(raw.totalOutStockQuantity ?? raw.sendQty, 0),
      );
      const deliveryRatio =
        orderQty > 0 ? Math.min(1, Math.max(0, deliveredQty / orderQty)) : 0;
      const realizedExclTaxAmt = round2(item.orderExclTaxAmt * deliveryRatio);
      const origCurrency = sVal(op.originalCode || raw.currency_code) || 'CNY';
      const exchangeRate = round4(
        toNum(raw.orderDefineCharacter__TR65 ?? odc.TR65 ?? op.exchRate, 1),
      );

      // T0 / T1 cost calculation
      let edges = bomByParent.get(materialCode);
      if (!edges && projectCode && projectCode !== 'FXM') {
        edges = bomByWbs.get(projectCode);
      }
      const hasBom = Boolean(edges && edges.length > 0);
      let estBomMatCost = 0;
      let dynMrpMatCost = 0;
      let moqIdleRiskCost = 0;
      let costBasis = 'missing';

      if (hasBom && edges) {
        costBasis = 'bom';
        for (const e of edges) {
          const gross = orderQty * e.unitQty * (1 + e.scrapRate) + e.fixedLoss;
          const { stdPrice, buyPrice } = getUnitPrice(e.compCode);
          estBomMatCost += gross * stdPrice;
          const avail = availByMat.get(e.compCode) ?? 0;
          const lockQty = Math.min(gross, avail);
          const buyQty = Math.max(0, gross - lockQty);
          dynMrpMatCost += lockQty * stdPrice + buyQty * buyPrice;
          const pol = policyByMat.get(e.compCode);
          if (pol && toBool(pol.isDedicated) && buyQty > 0) {
            const moq = Math.max(1, toNum(pol.moq, 1));
            const mpq = Math.max(1, toNum(pol.mpq, 1));
            const sug = Math.max(moq, Math.ceil(buyQty / mpq) * mpq);
            const excess = Math.max(0, sug - buyQty);
            moqIdleRiskCost +=
              excess * buyPrice * toNum(pol.obsolescenceRate, 1);
          }
        }
      } else {
        // 校验四：FXM / 无 BOM 备件自动降级抓库存加权均价 / 最新采购价，防漏算成本
        const { stdPrice, buyPrice } = getUnitPrice(materialCode);
        if (stdPrice > 0 || buyPrice > 0) {
          costBasis = 'fxm_stock_fallback';
          estBomMatCost = orderQty * stdPrice;
          dynMrpMatCost = orderQty * buyPrice;
        } else {
          const ordCost = toNum(raw.costAmt, 0);
          if (ordCost > 0) {
            costBasis = 'order_cost_fallback';
            estBomMatCost = ordCost;
            dynMrpMatCost = ordCost;
          }
        }
      }

      // T2 actual cost allocation
      let actMatCost = 0;
      let actOutsourceFee = 0;
      if (projectCode && projectCode !== 'FXM') {
        const prjRev = revSumByPrj.get(projectCode) ?? 0;
        const share = prjRev > 0 ? item.orderExclTaxAmt / prjRev : 0;
        actMatCost = round2((actMatByPrj.get(projectCode) ?? 0) * share);
        actOutsourceFee = round2((actSubByPrj.get(projectCode) ?? 0) * share);
      } else if (costBasis === 'fxm_stock_fallback' && deliveryRatio > 0) {
        actMatCost = round2(estBomMatCost * deliveryRatio);
      }
      const hasActual = actMatCost > 0 || actOutsourceFee > 0;
      const actLaborMfgCost = hasActual
        ? round2(realizedExclTaxAmt * laborRate)
        : 0;
      const acctPeriod =
        (projectCode && latestMatDateByPrj.get(projectCode)) ||
        orderDate.slice(0, 7);
      const isClosedPeriod = deliveryRatio >= 0.95 && hasActual;

      gmRows.push({
        id: `${orderNo}::${orderLineId}`,
        orderNo,
        orderLineId,
        projectCode,
        projectName,
        salesType,
        salesDept,
        salesPerson,
        customerCode,
        customerName,
        materialCode,
        materialName,
        orderDate,
        acctPeriod,
        orderStatus,
        isClosedPeriod,
        hasBom,
        costBasis,
        orderQty,
        deliveredQty,
        origCurrency,
        exchangeRate,
        orderExclTaxAmt: item.orderExclTaxAmt,
        realizedExclTaxAmt,
        estBomMatCost: round2(estBomMatCost),
        dynMrpMatCost: round2(dynMrpMatCost),
        moqIdleRiskCost: round2(moqIdleRiskCost),
        actMatCost,
        actLaborMfgCost,
        actOutsourceFee,
        actProjectDirectFee: 0,
        updatedAt: now,
      });
    }

    const existingIds = new Set(existingGm.map((g) => g.id));
    const nextIds = new Set<string>();
    gmPhase = `正在写入订单行级毛利宽表（共 ${gmRows.length} 行）…`;
    gmTotal = gmRows.length;
    gmProcessed = 0;
    for (const r of gmRows) {
      nextIds.add(r.id);
      if (existingIds.has(r.id)) {
        const { id: _id, ...updateValues } = r;
        await gmRepo.updateOne({
          filter: { id: r.id },
          values: updateValues,
        });
      } else {
        await gmRepo.createOne({ values: r });
      }
      gmProcessed += 1;
    }
    for (const oldId of existingIds) {
      if (!nextIds.has(oldId)) {
        await gmRepo.deleteMany({ filter: { id: oldId } });
      }
    }

    gmLastRefreshMs = Date.now() - startedAt;
    gmLastRefreshedAt = new Date().toISOString();
    gmPhase = '已完成';
    return {
      skipped: false,
      rowCount: gmRows.length,
      durationMs: gmLastRefreshMs,
    };
  } finally {
    gmRefreshing = false;
  }
}

function summarizeRows(
  rows: readonly CockpitOrderGrossMarginRow[],
  laborPct: number,
) {
  let orderRev = 0;
  let realizedRev = 0;
  let t0Rev = 0;
  let t0Cost = 0;
  let t1Rev = 0;
  let t1BookCost = 0;
  let t1RiskCost = 0;
  let t2Rev = 0;
  let t2Cost = 0;
  let moqRisk = 0;
  const orderSet = new Set<string>();

  for (const r of rows) {
    orderSet.add(r.orderNo);
    orderRev += r.orderExclTaxAmt;
    realizedRev += r.realizedExclTaxAmt;
    const overhead = r.orderExclTaxAmt * (laborPct / 100);
    if (r.costBasis !== 'missing' && r.orderExclTaxAmt > 0) {
      t0Rev += r.orderExclTaxAmt;
      t0Cost += r.estBomMatCost + overhead;
      t1Rev += r.orderExclTaxAmt;
      t1BookCost += r.dynMrpMatCost + overhead;
      t1RiskCost += r.dynMrpMatCost + r.moqIdleRiskCost + overhead;
    }
    moqRisk += r.moqIdleRiskCost;
    const actTotal =
      r.actMatCost +
      r.actLaborMfgCost +
      r.actOutsourceFee +
      r.actProjectDirectFee;
    if (actTotal > 0 && r.realizedExclTaxAmt > 0) {
      t2Rev += r.realizedExclTaxAmt;
      t2Cost += actTotal;
    }
  }

  return {
    orderCount: orderSet.size,
    lineCount: rows.length,
    orderExclTaxAmt: round2(orderRev),
    realizedExclTaxAmt: round2(realizedRev),
    t0GmPct: calcGmPct(t0Rev, t0Cost),
    t1BookGmPct: calcGmPct(t1Rev, t1BookCost),
    t1RiskGmPct: calcGmPct(t1Rev, t1RiskCost),
    t2ActualGmPct: calcGmPct(t2Rev, t2Cost),
    t0ProfitAmt: round2(t0Rev - t0Cost),
    t2ProfitAmt: round2(t2Rev - t2Cost),
    moqIdleRiskCost: round2(moqRisk),
  };
}

export async function getGrossMarginOverview(
  database: DatabaseManager,
  options?: {
    readonly basis?: 'order' | 'realized';
    readonly dateFrom?: string;
    readonly dateTo?: string;
    readonly salesType?: string;
    readonly salesDept?: string;
    readonly orderStatus?: string;
    readonly qualityFilter?:
      'all' | 'rev_zero_cost' | 'cost_zero_rev' | 'missing_cost';
    readonly search?: string;
    readonly costBasis?: string;
    readonly timeGranularity?: 'month' | 'quarter' | 'year';
    readonly laborOverheadPct?: number;
    readonly page?: number;
    readonly pageSize?: number;
    readonly exportAll?: boolean;
  },
) {
  const conn = database.connection();
  const gmRepo = conn.repository<CockpitOrderGrossMarginRow>(
    'cockpitOrderGrossMargins',
  );
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');

  let allRows = await gmRepo.findMany({ limit: 30_000 });
  if (allRows.length === 0) {
    await refreshGrossMarginWideTable(database, {
      laborOverheadPct: options?.laborOverheadPct,
    });
    allRows = await gmRepo.findMany({ limit: 30_000 });
  }

  const basis = options?.basis === 'realized' ? 'realized' : 'order';
  const laborPct = toNum(options?.laborOverheadPct, 8);
  const dateFrom = (options?.dateFrom || '').trim().slice(0, 10);
  const dateTo = (options?.dateTo || '').trim().slice(0, 10);
  const salesTypeFilter = (options?.salesType || '').trim();
  const salesDeptFilter = (options?.salesDept || '').trim();
  const orderStatusFilter = (options?.orderStatus || '').trim();
  const qualityFilter = options?.qualityFilter ?? 'all';
  const costBasisFilter = (options?.costBasis || '').trim();
  const kw = (options?.search || '').trim().toLowerCase();
  const timeGranularity = options?.timeGranularity ?? 'month';
  const pageSize = Math.min(200, Math.max(10, options?.pageSize ?? 50));
  const requestedPage = Math.max(1, options?.page ?? 1);

  const salesTypeSet = new Set<string>();
  const salesDeptSet = new Set<string>();
  const orderStatusSet = new Set<string>();
  const yearSet = new Set<string>();
  for (const r of allRows) {
    if (r.salesType) salesTypeSet.add(r.salesType);
    if (r.salesDept) salesDeptSet.add(r.salesDept);
    if (r.orderStatus) orderStatusSet.add(r.orderStatus);
    if (r.orderDate.length >= 4) yearSet.add(r.orderDate.slice(0, 4));
  }

  const filtered = allRows.filter((r) => {
    const dt =
      basis === 'realized' && r.acctPeriod ? `${r.acctPeriod}-01` : r.orderDate;
    if (dateFrom && dt < dateFrom) return false;
    if (dateTo && dt > dateTo) return false;
    if (salesTypeFilter && salesTypeFilter !== 'all') {
      if (r.salesType !== salesTypeFilter) return false;
    }
    if (salesDeptFilter && salesDeptFilter !== 'all') {
      if ((r.salesDept || '') !== salesDeptFilter) return false;
    }
    if (orderStatusFilter && orderStatusFilter !== 'all') {
      if (r.orderStatus !== orderStatusFilter) return false;
    }
    if (costBasisFilter && costBasisFilter !== 'all') {
      if (r.costBasis !== costBasisFilter) return false;
    }
    if (kw) {
      const hay =
        `${r.orderNo} ${r.projectCode ?? ''} ${r.projectName ?? ''} ${r.customerName ?? ''} ${r.materialCode} ${r.materialName ?? ''} ${r.salesPerson ?? ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  // ---- 四步交叉验证质量红绿灯（基于当前时间与业务筛选全量计算，供点击下钻） ----
  let revZeroCostCount = 0;
  let costZeroRevCount = 0;
  let fxmTotal = 0;
  let fxmCovered = 0;
  let missingCostCount = 0;
  for (const r of filtered) {
    const actCost = r.actMatCost + r.actOutsourceFee;
    if (r.realizedExclTaxAmt > 0 && actCost <= 0) revZeroCostCount += 1;
    if (actCost > 0 && r.realizedExclTaxAmt <= 0) costZeroRevCount += 1;
    if (r.costBasis === 'missing') missingCostCount += 1;
    if (!toBool(r.hasBom)) {
      fxmTotal += 1;
      if (r.costBasis !== 'missing') fxmCovered += 1;
    }
  }
  const [matOutSample, subjectRows] = await Promise.all([
    recRepo.findMany({
      filter: { unitKey: 'scm_material_out' },
      limit: 5_000,
    }),
    recRepo.findMany({
      filter: { unitKey: 'fin_subject_balance' },
      limit: 2_000,
    }),
  ]);
  let unpostedMatOutCount = 0;
  const unpostedSampleDocs: string[] = [];
  for (const m of matOutSample) {
    if (toNum(m.amount, 0) <= 0) {
      unpostedMatOutCount += 1;
      if (m.docCode && unpostedSampleDocs.length < 10) {
        unpostedSampleDocs.push(m.docCode);
      }
    }
  }

  // 校验三：自动比对本地科目余额表 (fin_subject_balance) 中 6001 主营业务收入 / 6401 主营业务成本
  let glMainRev = 0;
  let glMainCost = 0;
  for (const s of subjectRows) {
    const raw = safeJsonParse(s.rawPayload);
    const code = sVal(raw.accsubject_code || raw.subjectCode || s.docCode);
    const amt = Math.abs(
      toNum(raw.localcrebit ?? raw.localdebit ?? raw.endbal ?? s.amount, 0),
    );
    if (code.startsWith('6001')) glMainRev += amt;
    if (code.startsWith('6401')) glMainCost += amt;
  }
  const baseKpisForGl = summarizeRows(filtered, laborPct);
  const glRevDiffPct =
    glMainRev > 0
      ? round2(
          ((baseKpisForGl.realizedExclTaxAmt - glMainRev) / glMainRev) * 100,
        )
      : null;

  const fxmCoveragePct =
    fxmTotal > 0 ? round2((fxmCovered / fxmTotal) * 100) : 100;

  const qualityChecks = {
    timeMatching: {
      status:
        revZeroCostCount === 0 && costZeroRevCount === 0
          ? ('ok' as const)
          : ('warning' as const),
      revZeroCostCount,
      costZeroRevCount,
      summary:
        revZeroCostCount > 0 || costZeroRevCount > 0
          ? `检出 ${revZeroCostCount} 行「已确认收入但成本为 0」、${costZeroRevCount} 行「已领料但收入为 0（在建履约）」`
          : '当期收入与成本时间配比正常',
    },
    inventoryPosting: {
      status:
        unpostedMatOutCount === 0 ? ('ok' as const) : ('warning' as const),
      unpostedMatOutCount,
      sampleDocCodes: unpostedSampleDocs,
      summary:
        unpostedMatOutCount > 0
          ? `抽检发现 ${unpostedMatOutCount} 条材料出库单金额为 0（YonSuite 财务云未完成存货核算稽核），当前为预估参考口径`
          : '存货核算记账完整，无零单价污染',
    },
    glReconciliation: {
      status:
        glRevDiffPct === null
          ? ('info' as const)
          : Math.abs(glRevDiffPct) <= 0.5
            ? ('ok' as const)
            : ('warning' as const),
      glMainRev: round2(glMainRev),
      glMainCost: round2(glMainCost),
      glRevDiffPct,
      summary:
        glRevDiffPct === null
          ? '尚未同步到 6001/6401 科目余额；请在财务月末完成四步关账并同步【科目余额表】后自动核对（目标误差 ≤ ±0.5%）'
          : `已关联科目余额 6001 收入 ¥${round2(glMainRev).toLocaleString('zh-CN')}（差异 ${glRevDiffPct > 0 ? '+' : ''}${glRevDiffPct}%）、6401 成本 ¥${round2(glMainCost).toLocaleString('zh-CN')}`,
    },
    fxmCoverage: {
      status: fxmCoveragePct >= 80 ? ('ok' as const) : ('warning' as const),
      fxmTotal,
      fxmCovered,
      missingCostCount,
      fxmCoveragePct,
      summary: `无 BOM / FXM 备件共 ${fxmTotal} 行，已自动降级匹配存货/采购价 ${fxmCovered} 行（覆盖率 ${fxmCoveragePct}%），缺成本待补 ${missingCostCount} 行`,
    },
  };

  // 若用户点击了质量校验卡钻取，再对明细及统计切面做精准过滤
  const activeRows =
    qualityFilter === 'rev_zero_cost'
      ? filtered.filter(
          (r) =>
            r.realizedExclTaxAmt > 0 && r.actMatCost + r.actOutsourceFee <= 0,
        )
      : qualityFilter === 'cost_zero_rev'
        ? filtered.filter(
            (r) =>
              r.actMatCost + r.actOutsourceFee > 0 && r.realizedExclTaxAmt <= 0,
          )
        : qualityFilter === 'missing_cost'
          ? filtered.filter((r) => r.costBasis === 'missing')
          : filtered;

  // 多币种与汇率透明化统计（明确每类原币当时的折算汇率）
  const currMap = new Map<
    string,
    {
      orders: Set<string>;
      lines: number;
      cnyAmt: number;
      minRate: number;
      maxRate: number;
      rateSum: number;
    }
  >();
  for (const r of activeRows) {
    const c = (r.origCurrency || 'CNY').toUpperCase();
    const rate = r.exchangeRate > 0 ? r.exchangeRate : 1;
    let b = currMap.get(c);
    if (!b) {
      b = {
        orders: new Set(),
        lines: 0,
        cnyAmt: 0,
        minRate: rate,
        maxRate: rate,
        rateSum: 0,
      };
      currMap.set(c, b);
    }
    b.orders.add(r.orderNo);
    b.lines += 1;
    b.cnyAmt += r.orderExclTaxAmt;
    if (rate < b.minRate) b.minRate = rate;
    if (rate > b.maxRate) b.maxRate = rate;
    b.rateSum += rate;
  }
  const currencyBreakdown = [...currMap.entries()]
    .map(([currency, b]) => ({
      currency,
      orderCount: b.orders.size,
      lineCount: b.lines,
      cnyExclTaxAmt: round2(b.cnyAmt),
      minRate: round4(b.minRate),
      maxRate: round4(b.maxRate),
      avgRate: b.lines > 0 ? round4(b.rateSum / b.lines) : 1,
    }))
    .sort((a, b) => b.cnyExclTaxAmt - a.cnyExclTaxAmt);

  // ---- 多维度聚合 ----
  const groupBy = (keyFn: (r: CockpitOrderGrossMarginRow) => string) => {
    const map = new Map<string, CockpitOrderGrossMarginRow[]>();
    for (const r of activeRows) {
      const k = keyFn(r) || '未分类';
      let arr = map.get(k);
      if (!arr) {
        arr = [];
        map.set(k, arr);
      }
      arr.push(r);
    }
    return [...map.entries()].map(([key, list]) => ({
      key,
      ...summarizeRows(list, laborPct),
    }));
  };

  const toPeriod = (r: CockpitOrderGrossMarginRow) => {
    const d = basis === 'realized' && r.acctPeriod ? r.acctPeriod : r.orderDate;
    const y = d.slice(0, 4);
    const m = Number.parseInt(d.slice(5, 7), 10) || 1;
    if (timeGranularity === 'year') return y;
    if (timeGranularity === 'quarter') {
      return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    }
    return d.slice(0, 7);
  };

  const rawSeries = groupBy(toPeriod).sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const timeSeries = rawSeries
    .map((cur, idx) => {
      const prev = idx > 0 ? rawSeries[idx - 1] : null;
      const curGm = cur.t2ActualGmPct ?? cur.t1RiskGmPct ?? cur.t0GmPct;
      const prevGm = prev
        ? (prev.t2ActualGmPct ?? prev.t1RiskGmPct ?? prev.t0GmPct)
        : null;
      return {
        ...cur,
        qoqDeltaPct:
          curGm !== null && prevGm !== null ? round2(curGm - prevGm) : null,
      };
    })
    .reverse();

  const bySalesType = groupBy((r) => r.salesType).sort(
    (a, b) => b.orderExclTaxAmt - a.orderExclTaxAmt,
  );
  const byDepartment = groupBy((r) => r.salesDept || '未分配部门').sort(
    (a, b) => b.orderExclTaxAmt - a.orderExclTaxAmt,
  );
  const bySalesPerson = groupBy((r) => r.salesPerson || '未指定业务员')
    .sort((a, b) => b.orderExclTaxAmt - a.orderExclTaxAmt)
    .slice(0, 40);
  const byCustomer = groupBy((r) => r.customerName || '未命名客户')
    .sort((a, b) => b.orderExclTaxAmt - a.orderExclTaxAmt)
    .slice(0, 50);

  // Order-level rows sorted by deviation or revenue
  const sortedRows = [...activeRows].sort(
    (a, b) => b.orderExclTaxAmt - a.orderExclTaxAmt,
  );
  const total = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const paged = options?.exportAll
    ? sortedRows
    : sortedRows.slice((page - 1) * pageSize, page * pageSize);

  const enrichedRows = paged.map((r) => {
    const overhead = round2(r.orderExclTaxAmt * (laborPct / 100));
    const hasCost = r.costBasis !== 'missing';
    const t0GmPct = hasCost
      ? calcGmPct(r.orderExclTaxAmt, r.estBomMatCost + overhead)
      : null;
    const t1RiskGmPct = hasCost
      ? calcGmPct(
          r.orderExclTaxAmt,
          r.dynMrpMatCost + r.moqIdleRiskCost + overhead,
        )
      : null;
    const t2TotalCost =
      r.actMatCost +
      r.actLaborMfgCost +
      r.actOutsourceFee +
      r.actProjectDirectFee;
    const t2ActualGmPct =
      t2TotalCost > 0 && r.realizedExclTaxAmt > 0
        ? calcGmPct(r.realizedExclTaxAmt, t2TotalCost)
        : null;
    const deviationPct =
      t2ActualGmPct !== null && t0GmPct !== null
        ? round2(t2ActualGmPct - t0GmPct)
        : t1RiskGmPct !== null && t0GmPct !== null
          ? round2(t1RiskGmPct - t0GmPct)
          : null;
    return {
      ...r,
      hasBom: toBool(r.hasBom),
      isClosedPeriod: toBool(r.isClosedPeriod),
      t0GmPct,
      t1RiskGmPct,
      t2ActualGmPct,
      deviationPct,
    };
  });

  return {
    basis,
    kpis: summarizeRows(activeRows, laborPct),
    qualityChecks,
    refreshStatus: getGrossMarginRefreshStatus(),
    scopeMetadata: {
      totalWideRowCount: allRows.length,
      matchedRowCount: activeRows.length,
      costedRowCount: activeRows.filter((r) => r.costBasis !== 'missing')
        .length,
      missingCostRowCount: activeRows.filter((r) => r.costBasis === 'missing')
        .length,
      excludedStatuses: ['开立', 'DRAFT', 'OPPOSE', 'SUBMIT'],
      currencyBreakdown,
    },
    filterOptions: {
      salesTypes: [...salesTypeSet].sort(),
      salesDepts: [...salesDeptSet].sort(),
      orderStatuses: [...orderStatusSet].sort(),
      availableYears: [...yearSet].sort((a, b) => b.localeCompare(a)),
    },
    timeSeries,
    bySalesType,
    byDepartment,
    bySalesPerson,
    byCustomer,
    page,
    pageSize,
    total,
    totalPages,
    rows: enrichedRows,
    lastRefreshDurationMs: gmLastRefreshMs,
  };
}

export async function summarizeSelectedGrossMarginOrders(
  database: DatabaseManager,
  input: {
    readonly orderNos: readonly string[];
    readonly laborOverheadPct?: number;
  },
) {
  const set = new Set(input.orderNos.map((o) => o.trim()).filter(Boolean));
  const all = await database
    .connection()
    .repository<CockpitOrderGrossMarginRow>('cockpitOrderGrossMargins')
    .findMany({ limit: 30_000 });
  const matched = all.filter((r) => set.has(r.orderNo));
  return {
    selectedOrderCount: set.size,
    ...summarizeRows(matched, toNum(input.laborOverheadPct, 8)),
  };
}

/**
 * 四层下钻：订单级「采购价差（采购部）vs 材料量差（工程/生产/仓库）」归因拆解 + 原始单据穿透
 */
export async function getOrderGrossMarginDrilldown(
  database: DatabaseManager,
  orderNo: string,
  laborOverheadPct = 8,
) {
  const conn = database.connection();
  const gmRepo = conn.repository<CockpitOrderGrossMarginRow>(
    'cockpitOrderGrossMargins',
  );
  const recRepo = conn.repository<SyncYsRecordRow>('syncYsRecords');

  const lines = await gmRepo.findMany({
    filter: { orderNo: orderNo.trim() },
    limit: 500,
  });
  const projectCodes = new Set(
    lines
      .map((l) => l.projectCode)
      .filter((x): x is string => Boolean(x && x !== 'FXM')),
  );

  const [bomRows, poRows, invCostRows, matOutRows, subRows] = await Promise.all(
    [
      recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 180_000 }),
      recRepo.findMany({
        filter: { unitKey: 'scm_purchase_order' },
        limit: 50_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'fin_inventory_cost' },
        limit: 15_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 90_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'mfg_subcontract_order' },
        limit: 10_000,
      }),
    ],
  );

  const stdPriceByMat = new Map<string, number>();
  for (const ic of invCostRows) {
    const mc = sVal(ic.materialCode);
    const p = toNum(safeJsonParse(ic.rawPayload).price, 0);
    if (mc && p > 0) stdPriceByMat.set(mc, p);
  }
  const actualPoByMat = new Map<string, { price: number; docCode: string }>();
  const relatedPos: Array<{
    docCode: string;
    docDate: string;
    vendorName: string;
    materialCode: string;
    qty: number;
    unitPriceExTax: number;
  }> = [];
  for (const po of poRows) {
    const mc = sVal(po.materialCode);
    const r = safeJsonParse(po.rawPayload);
    const taxRate = toNum(r.taxRate, 13);
    let up = toNum(r.natUnitPrice ?? r.oriUnitPrice, 0);
    if (up <= 0) {
      const tp = toNum(r.natTaxUnitPrice ?? r.oriTaxUnitPrice, 0);
      if (tp > 0) up = tp / (1 + taxRate / 100);
    }
    if (mc && up > 0) {
      actualPoByMat.set(mc, { price: up, docCode: po.docCode });
    }
    if (po.projectCode && projectCodes.has(po.projectCode)) {
      relatedPos.push({
        docCode: po.docCode,
        docDate: sVal(po.docDate).slice(0, 10),
        vendorName: sVal(po.partnerName),
        materialCode: mc,
        qty: round4(toNum(po.qty, 0)),
        unitPriceExTax: round4(up),
      });
    }
  }

  // Standard BOM demand per component
  const stdDemandByMat = new Map<string, { name: string; qty: number }>();
  const bomByParent = new Map<string, SyncYsRecordRow[]>();
  for (const b of bomRows) {
    const p = sVal(safeJsonParse(b.rawPayload).productCode || b.docCode);
    if (!p) continue;
    let arr = bomByParent.get(p);
    if (!arr) {
      arr = [];
      bomByParent.set(p, arr);
    }
    arr.push(b);
  }
  for (const l of lines) {
    const edges = bomByParent.get(l.materialCode) ?? [];
    for (const b of edges) {
      const r = safeJsonParse(b.rawPayload);
      const cc = sVal(r.bomComponent_productCode || b.materialCode);
      if (!cc) continue;
      const num = toNum(
        r.BomComponent_numeratorQuantity ?? r.BomComponent_quantity ?? b.qty,
        0,
      );
      const den = toNum(r.BomComponent_denominatorQuantity, 1) || 1;
      const scrap = toNum(r.BomComponent_scrap ?? r.scrap, 0) / 100;
      const qty = l.orderQty * (num / den) * (1 + scrap);
      const prev = stdDemandByMat.get(cc) ?? {
        name: sVal(r.bomComponent_productName || b.materialName) || cc,
        qty: 0,
      };
      stdDemandByMat.set(cc, { name: prev.name, qty: prev.qty + qty });
    }
  }

  // Actual material out for the project(s)
  const actQtyByMat = new Map<
    string,
    { name: string; qty: number; amt: number }
  >();
  const relatedMatOuts: Array<{
    docCode: string;
    docDate: string;
    materialCode: string;
    materialName: string;
    qty: number;
    amount: number;
  }> = [];
  for (const m of matOutRows) {
    if (!m.projectCode || !projectCodes.has(m.projectCode)) continue;
    const mc = sVal(m.materialCode);
    const qty = toNum(m.qty, 0);
    const amt = toNum(safeJsonParse(m.rawPayload).natMoney ?? m.amount, 0);
    relatedMatOuts.push({
      docCode: m.docCode,
      docDate: sVal(m.docDate).slice(0, 10),
      materialCode: mc,
      materialName: sVal(m.materialName),
      qty: round4(qty),
      amount: round2(amt),
    });
    if (mc) {
      const prev = actQtyByMat.get(mc) ?? {
        name: sVal(m.materialName) || mc,
        qty: 0,
        amt: 0,
      };
      actQtyByMat.set(mc, {
        name: prev.name,
        qty: prev.qty + qty,
        amt: prev.amt + amt,
      });
    }
  }

  const relatedSubs = subRows
    .filter((s) => s.projectCode && projectCodes.has(s.projectCode))
    .slice(0, 50)
    .map((s) => ({
      docCode: s.docCode,
      docDate: sVal(s.docDate).slice(0, 10),
      vendorName: sVal(s.partnerName),
      materialCode: sVal(s.materialCode),
      amount: round2(
        toNum(safeJsonParse(s.rawPayload).netMoneyFC ?? s.amount, 0),
      ),
    }));

  // 采购价差 vs 材料量差逐料归因
  const allMats = new Set([...stdDemandByMat.keys(), ...actQtyByMat.keys()]);
  let priceVarianceTotal = 0;
  let qtyVarianceTotal = 0;
  const materialVariances: Array<{
    materialCode: string;
    materialName: string;
    stdQty: number;
    actualQty: number;
    stdUnitPrice: number;
    actualUnitPrice: number;
    priceVariance: number;
    qtyVariance: number;
    ownerDept: string;
    poDocCode: string | null;
  }> = [];

  for (const mc of allMats) {
    const stdItem = stdDemandByMat.get(mc);
    const actItem = actQtyByMat.get(mc);
    const stdQty = round4(stdItem?.qty ?? 0);
    const actualQty = round4(actItem?.qty ?? 0);
    const poInfo = actualPoByMat.get(mc);
    const stdPrice = round4(stdPriceByMat.get(mc) ?? poInfo?.price ?? 0);
    const actualPrice = round4(
      actItem && actualQty > 0
        ? actItem.amt / actualQty
        : (poInfo?.price ?? stdPrice),
    );
    // 采购价差 = (实际采购单价 - 标准单价) × 标准用量
    const priceVariance = round2((actualPrice - stdPrice) * stdQty);
    // 材料量差 = (实际出库数量 - BOM标准需求) × 标准单价
    const qtyVariance = round2((actualQty - stdQty) * stdPrice);
    priceVarianceTotal += priceVariance;
    qtyVarianceTotal += qtyVariance;

    const ownerDept =
      Math.abs(priceVariance) >= Math.abs(qtyVariance)
        ? priceVariance > 0
          ? '采购部（买贵/急单）'
          : '采购部（降本节约）'
        : qtyVariance > 0
          ? '工程/生产/仓库（超领或改BOM）'
          : '生产/仓库（节料）';

    materialVariances.push({
      materialCode: mc,
      materialName: stdItem?.name || actItem?.name || mc,
      stdQty,
      actualQty,
      stdUnitPrice: stdPrice,
      actualUnitPrice: actualPrice,
      priceVariance,
      qtyVariance,
      ownerDept,
      poDocCode: poInfo?.docCode ?? null,
    });
  }

  materialVariances.sort(
    (a, b) =>
      Math.abs(b.priceVariance) +
      Math.abs(b.qtyVariance) -
      (Math.abs(a.priceVariance) + Math.abs(a.qtyVariance)),
  );

  return {
    orderNo: orderNo.trim(),
    summary: summarizeRows(lines, laborOverheadPct),
    lines,
    attribution: {
      priceVarianceTotal: round2(priceVarianceTotal),
      qtyVarianceTotal: round2(qtyVarianceTotal),
      materialVariances: materialVariances.slice(0, 120),
    },
    documents: {
      purchaseOrders: relatedPos.slice(0, 80),
      materialOuts: relatedMatOuts.slice(0, 120),
      subcontracts: relatedSubs,
    },
  };
}

export async function exportGrossMarginCsv(
  database: DatabaseManager,
  options?: Parameters<typeof getGrossMarginOverview>[1],
) {
  const res = await getGrossMarginOverview(database, {
    ...options,
    exportAll: true,
  });
  const headers = [
    '销售订单号',
    '订单日期',
    '会计期间',
    '项目编码',
    '项目名称',
    '销售类型',
    '销售部门',
    '业务员',
    '客户名称',
    '成品/商品编码',
    '成品/商品名称',
    '订单状态',
    '成本口径',
    '订单数量',
    '已交付数量',
    '合同不含税收入(CNY)',
    '已确认不含税收入(CNY)',
    'T0预估材料成本',
    'T0预估毛利率(%)',
    'T1动态材料成本',
    'T1专用件MOQ呆滞风险',
    'T1风险调整毛利率(%)',
    'T2实际材料成本',
    'T2委外加工费',
    'T2工费分摊',
    'T2实际毛利率(%)',
    '毛利偏差(%)',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of res.rows) {
    lines.push(
      [
        r.orderNo,
        r.orderDate,
        r.acctPeriod ?? '',
        r.projectCode ?? '',
        r.projectName ?? '',
        r.salesType,
        r.salesDept ?? '',
        r.salesPerson ?? '',
        r.customerName ?? '',
        r.materialCode,
        r.materialName ?? '',
        r.orderStatus,
        r.costBasis === 'bom'
          ? 'BOM展开'
          : r.costBasis === 'fxm_stock_fallback'
            ? 'FXM存货/采购价兜底'
            : r.costBasis === 'order_cost_fallback'
              ? '订单参考成本'
              : '缺BOM待补',
        r.orderQty,
        r.deliveredQty,
        r.orderExclTaxAmt,
        r.realizedExclTaxAmt,
        r.estBomMatCost,
        r.t0GmPct ?? '待补BOM',
        r.dynMrpMatCost,
        r.moqIdleRiskCost,
        r.t1RiskGmPct ?? '待补BOM',
        r.actMatCost,
        r.actOutsourceFee,
        r.actLaborMfgCost,
        r.t2ActualGmPct ?? '',
        r.deviationPct ?? '',
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return {
    filename: `gross-margin-analysis-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: `\uFEFF${lines.join('\r\n')}`,
    count: res.rows.length,
  };
}

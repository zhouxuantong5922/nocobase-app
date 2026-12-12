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

export type JoinExportPresetKey =
  | 'sales_order_bom'
  | 'sales_order_project_cost'
  | 'purchase_order_vendor_cost'
  | 'production_order_bom';

export interface JoinExportPresetMeta {
  readonly key: JoinExportPresetKey;
  readonly title: string;
  readonly leftUnit: string;
  readonly rightUnits: readonly string[];
  readonly joinRule: string;
  readonly description: string;
  readonly columnCount: number;
  readonly defaultPartSize: number;
}

export interface JoinExportQueryOptions {
  readonly preset: JoinExportPresetKey;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly projectCode?: string;
  readonly search?: string;
  readonly joinMode?: 'left' | 'inner';
  readonly partSize?: number;
  readonly part?: number;
}

export const YS_JOIN_EXPORT_PRESETS: readonly JoinExportPresetMeta[] = [
  {
    key: 'sales_order_bom',
    title: '销售订单 × BOM 物料清单（71列完整版）',
    leftUnit: 'sales_order',
    rightUnits: ['mfg_bom', 'scm_current_stock'],
    joinRule:
      '成品物料编码 = BOM母件编码（未命中时按 项目编码 = BOM.wbsCode 兜底）',
    description:
      '含 51 个 YonSuite 销售订单完整中文字段（含自定义项与现存量可用量）+ 20 个 BOM 母子件字段，自动按 <5 万行分卷。',
    columnCount: 71,
    defaultPartSize: 45_000,
  },
  {
    key: 'sales_order_project_cost',
    title: '销售订单 × 项目主档案 × 实际领料/委外汇总',
    leftUnit: 'sales_order',
    rightUnits: ['master_project', 'scm_material_out', 'mfg_subcontract_order'],
    joinRule: '项目编码 = 项目档案编码 = 领料单/委外单项目编码',
    description:
      '按销售订单明细串联项目立项档案、该项目累计实际领料成本与委外加工费，便于快速核对项目毛利底稿。',
    columnCount: 22,
    defaultPartSize: 45_000,
  },
  {
    key: 'purchase_order_vendor_cost',
    title: '采购订单 × 供应商主档案 × 存货加权成本',
    leftUnit: 'scm_purchase_order',
    rightUnits: ['master_vendor', 'fin_inventory_cost'],
    joinRule: '供应商编码 = 供应商档案编码；物料编码 = 存货核算物料编码',
    description:
      '串联采购订单明细、供应商主档信息与最新存货核算加权单价，便于核对采购价差与成本波动。',
    columnCount: 20,
    defaultPartSize: 45_000,
  },
  {
    key: 'production_order_bom',
    title: '生产订单 × BOM 物料清单',
    leftUnit: 'mfg_production_order',
    rightUnits: ['mfg_bom'],
    joinRule: '生产成品物料编码 = BOM母件编码（未命中时按项目 WBS-BOM 兜底）',
    description:
      '按生产工单展开标准 BOM 子件单耗、损耗率与工单应领总需求量，支持车间领料核对。',
    columnCount: 25,
    defaultPartSize: 45_000,
  },
];

const STATUS_MAP: Readonly<Record<string, string>> = {
  ENDORDER: '已完成',
  DELIVERGOODS: '待发货',
  CONFIRMORDER: '待确认',
  TAKEDELIVERY: '待收货',
  PAYMONEY: '待付款',
  OPPOSE: '已驳回',
  CLOSE: '已关闭',
};

const SO_HEADERS = [
  '累计预收款开票金额',
  '订单状态',
  '单据日期',
  '预开票',
  '销售类型',
  '累计收款金额',
  '累计发货金额',
  '累计出库金额',
  '项目编码',
  '项目名称',
  '创建人',
  '单据编号',
  '交易类型',
  '商品编码',
  '客户',
  '商品名称',
  '销售数量',
  '销售部门',
  '销售单位',
  '含税金额',
  '累计签收数量',
  '本币含税金额',
  '累计开票数量',
  '销售业务员',
  '累计已发货数量',
  '主计量',
  '数量',
  '含税成交价',
  '税率',
  '表体税额',
  '计划发货日期',
  '发货仓库',
  '已收款金额',
  '仓库需打印附件',
  '合同编号',
  '非项目项目名称',
  '是否特批',
  '是否安装',
  '目的地运输区域',
  '成本金额',
  '成本币种',
  '发运方式',
  '累计预收款开票税额',
  '发票类型',
  '始发地运输区域',
  '计划运输路线',
  '运输计划完成日期',
  '可用量',
  '即期外贸汇率',
  '客户物料编码',
  'MRP判断',
] as const;

const BOM_HEADERS = [
  'BOM匹配方式',
  'BOM版本号',
  'BOM母件编码',
  'BOM母件名称',
  '子件行号',
  '子件物料编码',
  '子件物料名称',
  '子件规格型号',
  '子件单位',
  '基本用量(分子)',
  '基础数量(分母)',
  '单位用量',
  '子件损耗率(%)',
  '固定损耗',
  '订单展开总需求量',
  '供应类型',
  '是否虚拟件',
  '提前期偏置(天)',
  '子件生效日期',
  '子件失效日期',
] as const;

function toNum(v: unknown, fb = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fb;
}

function sVal(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function bCn(v: unknown): string {
  if (v === true || v === 'true' || v === 'True' || v === 1 || v === '1') {
    return '是';
  }
  if (v === false || v === 'false' || v === 'False' || v === 0 || v === '0') {
    return '否';
  }
  return sVal(v);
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

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function clampPartSize(raw?: number): number {
  const n = Math.floor(toNum(raw, 45_000));
  return Math.min(49_000, Math.max(1_000, n));
}

function filterLeftRows(
  rows: readonly SyncYsRecordRow[],
  options: JoinExportQueryOptions,
): SyncYsRecordRow[] {
  const fromStr = (options.dateFrom || '').trim().slice(0, 10);
  const toStr = (options.dateTo || '').trim().slice(0, 10);
  const prjFilter = (options.projectCode || '').trim().toLowerCase();
  const kw = (options.search || '').trim().toLowerCase();

  return rows.filter((r) => {
    const d = (r.docDate || '').slice(0, 10);
    if (fromStr && (!d || d < fromStr)) return false;
    if (toStr && (!d || d > toStr)) return false;
    if (prjFilter) {
      const pc = (r.projectCode || '').toLowerCase();
      if (!pc.includes(prjFilter)) return false;
    }
    if (kw) {
      const hay =
        `${r.docCode} ${r.projectCode ?? ''} ${r.partnerName ?? ''} ${r.materialCode ?? ''} ${r.materialName ?? ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

interface ParsedBomEdge {
  readonly versionCode: string;
  readonly parentCode: string;
  readonly parentName: string;
  readonly lineNo: string;
  readonly compCode: string;
  readonly compName: string;
  readonly compModel: string;
  readonly compUnit: string;
  readonly numQty: number;
  readonly denQty: number;
  readonly unitQty: number;
  readonly scrapPct: number;
  readonly fixedLoss: number;
  readonly supplyType: string;
  readonly isVirtual: string;
  readonly advanceDays: string;
  readonly effDate: string;
  readonly expDate: string;
}

function buildBomIndex(bomRows: readonly SyncYsRecordRow[]) {
  const bomByParent = new Map<string, ParsedBomEdge[]>();
  const bomByWbs = new Map<string, ParsedBomEdge[]>();

  for (const b of bomRows) {
    const raw = safeJsonParse(b.rawPayload);
    const parentCode = sVal(raw.productCode || b.docCode);
    const wbsCode = sVal(raw.wbsCode || b.projectCode);
    const numQty = toNum(
      raw.BomComponent_numeratorQuantity ??
        raw.numeratorQuantity ??
        raw.BomComponent_quantity ??
        b.qty,
      0,
    );
    const denQty =
      toNum(
        raw.BomComponent_denominatorQuantity ?? raw.denominatorQuantity,
        1,
      ) || 1;
    const unitQty = denQty > 0 ? numQty / denQty : numQty;
    const scrapPct = toNum(
      raw.BomComponent_scrap ?? raw.bomComponent_costScrap ?? raw.scrap,
      0,
    );
    const fixedLoss = toNum(raw.bomComponent_mustLossQuantity, 0);
    const edge: ParsedBomEdge = {
      versionCode: sVal(raw.versionCode || raw.bomVersion),
      parentCode,
      parentName: sVal(raw.productName || raw.wbsName),
      lineNo: sVal(raw.bomComponent_lineNo ?? raw.rowno),
      compCode: sVal(raw.bomComponent_productCode || b.materialCode),
      compName: sVal(raw.bomComponent_productName || b.materialName),
      compModel: sVal(
        raw.BomComponent_model || raw.BomComponent_modelDescription,
      ),
      compUnit: sVal(
        raw.BomComponent_bomUnitName ||
          raw.bomComponent_stockUnitName ||
          raw.bomUnitName,
      ),
      numQty: round4(numQty),
      denQty: round4(denQty),
      unitQty: round4(unitQty),
      scrapPct: round4(scrapPct),
      fixedLoss: round4(fixedLoss),
      supplyType: sVal(raw.BomComponent_supplyType),
      isVirtual: bCn(raw.bomComponent_isVirtual),
      advanceDays: sVal(raw.BomComponent_advanceDays),
      effDate: sVal(raw.BomComponent_effectiveDate || raw.effectiveDate).slice(
        0,
        10,
      ),
      expDate: sVal(raw.BomComponent_expiryDate || raw.expiryDate).slice(0, 10),
    };
    if (parentCode) {
      let arr = bomByParent.get(parentCode);
      if (!arr) {
        arr = [];
        bomByParent.set(parentCode, arr);
      }
      arr.push(edge);
    }
    if (wbsCode) {
      let arr = bomByWbs.get(wbsCode);
      if (!arr) {
        arr = [];
        bomByWbs.set(wbsCode, arr);
      }
      arr.push(edge);
    }
  }
  return { bomByParent, bomByWbs };
}

async function buildJoinedDataset(
  database: DatabaseManager,
  options: JoinExportQueryOptions,
  sliceRange?: { readonly start: number; readonly end: number },
): Promise<{
  readonly headers: readonly string[];
  readonly leftCount: number;
  readonly matchedLeftCount: number;
  readonly unmatchedLeftCount: number;
  readonly totalRows: number;
  readonly rows: (string | number)[][];
}> {
  const recRepo = database
    .connection()
    .repository<SyncYsRecordRow>('syncYsRecords');
  const joinMode = options.joinMode === 'inner' ? 'inner' : 'left';
  const collected: (string | number)[][] = [];
  let totalRows = 0;
  let matchedLeftCount = 0;
  let unmatchedLeftCount = 0;

  const emitRow = (row: (string | number)[]) => {
    if (
      sliceRange &&
      totalRows >= sliceRange.start &&
      totalRows < sliceRange.end
    ) {
      collected.push(row);
    }
    totalRows += 1;
  };

  if (options.preset === 'sales_order_bom') {
    const [rawSo, rawBom, rawStock] = await Promise.all([
      recRepo.findMany({ filter: { unitKey: 'sales_order' }, limit: 20_000 }),
      recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 180_000 }),
      recRepo.findMany({
        filter: { unitKey: 'scm_current_stock' },
        limit: 20_000,
      }),
    ]);
    const leftRows = filterLeftRows(rawSo, options);
    const { bomByParent, bomByWbs } = buildBomIndex(rawBom);
    const availByMat = new Map<string, number>();
    for (const st of rawStock) {
      const mc = sVal(st.materialCode);
      if (!mc) continue;
      const r = safeJsonParse(st.rawPayload);
      const aq = toNum(r.availableqty ?? r.currentqty, 0);
      availByMat.set(mc, round4((availByMat.get(mc) ?? 0) + aq));
    }

    for (const so of leftRows) {
      const raw = safeJsonParse(so.rawPayload);
      const odc = asObj(raw.orderDefineCharacter);
      const oddc = asObj(raw.orderDetailDefineCharacter);
      const odp = asObj(raw.orderDetailPrices);
      const op = asObj(raw.orderPrices);
      const getOdc = (k: string) => raw[`orderDefineCharacter__${k}`] ?? odc[k];
      const getOddc = (k: string) =>
        raw[`orderDetailDefineCharacter__${k}`] ?? oddc[k];

      const qty = toNum(raw.qty ?? so.qty, 0);
      const subQty = toNum(raw.subQty, qty);
      const oriSum = toNum(raw.oriSum ?? so.amount, 0);
      const natSum = toNum(odp.natSum ?? op.payMoneyDomestic, oriSum);
      const oriTaxUp = toNum(
        raw.oriTaxUnitPrice,
        qty > 0 ? round4(oriSum / qty) : 0,
      );
      const oriTax = toNum(odp.oriTax ?? odp.natTax, 0);
      const rawStatus = sVal(
        raw.nextStatusName || raw.nextStatus || raw.statusCode || so.status,
      );
      const statusCn = STATUS_MAP[rawStatus] ?? rawStatus;
      const matCode = sVal(raw.productCode || raw.skuCode || so.materialCode);
      const prjCode = sVal(raw.projectId_code || raw.wbsCode || so.projectCode);
      const prjName = sVal(raw.projectId_name || raw.wbsName);

      let boms = matCode ? bomByParent.get(matCode) : undefined;
      let matchMode = '成品BOM匹配';
      if (!boms || boms.length === 0) {
        boms = prjCode ? bomByWbs.get(prjCode) : undefined;
        matchMode = '项目WBS-BOM匹配';
      }

      if (!boms || boms.length === 0) {
        unmatchedLeftCount += 1;
        if (joinMode === 'inner') continue;
      } else {
        matchedLeftCount += 1;
      }

      if (!sliceRange) {
        totalRows += boms && boms.length > 0 ? boms.length : 1;
        continue;
      }

      const soCols: (string | number)[] = [
        round2(toNum(raw.advRecInvMoney, 0)),
        statusCn,
        sVal(raw.vouchdate || so.docDate).slice(0, 10),
        bCn(raw.isAdvRecInv),
        sVal(getOdc('TR05_name') || raw.bizFlow_name),
        round2(toNum(raw.collectMoney, 0)),
        round2(toNum(op.sendSumMoney ?? raw.sendPayMoney, 0)),
        round2(toNum(op.outBoundSumMoney ?? raw.totalOutStockOriTaxMoney, 0)),
        prjCode,
        prjName,
        sVal(raw.creator),
        sVal(raw.code || so.docCode),
        sVal(raw.transactionTypeId_name),
        matCode,
        sVal(raw.agentId_name || so.partnerName),
        sVal(raw.productName || raw.skuName || so.materialName),
        round4(subQty),
        sVal(raw.saleDepartmentId_name),
        sVal(raw.productAuxUnitName || raw.qtyName),
        round2(oriSum),
        round4(toNum(raw.takeQuantity, 0)),
        round2(natSum),
        round4(toNum(raw.invoiceQty, 0)),
        sVal(raw.corpContactUserName || so.ownerName),
        round4(toNum(raw.sendQty, 0)),
        sVal(raw.productUnitName),
        round4(qty),
        round4(oriTaxUp),
        toNum(raw.taxRate, 13),
        round2(oriTax),
        sVal(raw.consignTime || raw.sendDate).slice(0, 10),
        sVal(raw.stockId_name || raw.warehouseName || raw.stockOrgId_name),
        round2(toNum(raw.collectMoney ?? raw.totalMoney, 0)),
        bCn(getOdc('TR48')),
        sVal(getOdc('TR20')),
        sVal(getOdc('TR21')),
        bCn(getOdc('TR22')),
        bCn(getOdc('TR32')),
        sVal(
          raw.destRegionName ||
            raw.destinationAreaName ||
            raw.receiveRegionName,
        ),
        round2(toNum(raw.costAmt ?? raw.saleCost, 0)),
        sVal(raw.costCurrencyName || op.domesticName || '人民币'),
        sVal(
          raw.shippingChoiceId_name ||
            raw.transportTypeName ||
            raw.deliveryModeName,
        ),
        round2(toNum(raw.advRecInvTaxMoney, 0)),
        sVal(raw.bdInvoiceTypeName),
        sVal(raw.origRegionName || raw.originAreaName || raw.startRegionName),
        sVal(raw.planTransRouteName || raw.transRouteName),
        sVal(raw.transPlanFinishDate || raw.planArrivalDate).slice(0, 10),
        availByMat.get(matCode) ?? 0,
        sVal(getOdc('TR65') ?? op.exchRate),
        sVal(getOddc('TR18')),
        sVal(getOddc('TR52')),
      ];

      if (!boms || boms.length === 0) {
        emitRow([
          ...soCols,
          '无BOM',
          ...Array.from({ length: BOM_HEADERS.length - 1 }, () => ''),
        ]);
      } else {
        for (const b of boms) {
          const totalReq = round4(
            qty * b.unitQty * (1 + b.scrapPct / 100) + b.fixedLoss,
          );
          emitRow([
            ...soCols,
            matchMode,
            b.versionCode,
            b.parentCode,
            b.parentName,
            b.lineNo,
            b.compCode,
            b.compName,
            b.compModel,
            b.compUnit,
            b.numQty,
            b.denQty,
            b.unitQty,
            b.scrapPct,
            b.fixedLoss,
            totalReq,
            b.supplyType,
            b.isVirtual,
            b.advanceDays,
            b.effDate,
            b.expDate,
          ]);
        }
      }
    }

    return {
      headers: [...SO_HEADERS, ...BOM_HEADERS],
      leftCount: leftRows.length,
      matchedLeftCount,
      unmatchedLeftCount,
      totalRows,
      rows: collected,
    };
  }

  if (options.preset === 'sales_order_project_cost') {
    const [rawSo, rawPrj, rawMatOut, rawSub] = await Promise.all([
      recRepo.findMany({ filter: { unitKey: 'sales_order' }, limit: 20_000 }),
      recRepo.findMany({
        filter: { unitKey: 'master_project' },
        limit: 10_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'scm_material_out' },
        limit: 90_000,
      }),
      recRepo.findMany({
        filter: { unitKey: 'mfg_subcontract_order' },
        limit: 10_000,
      }),
    ]);
    const leftRows = filterLeftRows(rawSo, options);
    const prjMap = new Map<
      string,
      { name: string; status: string; org: string }
    >();
    for (const p of rawPrj) {
      const code = sVal(p.projectCode || p.docCode);
      if (!code) continue;
      const r = safeJsonParse(p.rawPayload);
      prjMap.set(code, {
        name: sVal(r.name || p.materialName || p.partnerName || code),
        status: sVal(p.status || r.enable),
        org: sVal(p.orgName || r.orgName),
      });
    }
    const matCostByPrj = new Map<string, { cost: number; count: number }>();
    for (const m of rawMatOut) {
      const pc = sVal(m.projectCode);
      if (!pc) continue;
      const r = safeJsonParse(m.rawPayload);
      const amt = toNum(r.natMoney ?? m.amount, 0);
      const prev = matCostByPrj.get(pc) ?? { cost: 0, count: 0 };
      matCostByPrj.set(pc, { cost: prev.cost + amt, count: prev.count + 1 });
    }
    const subCostByPrj = new Map<string, number>();
    for (const s of rawSub) {
      const pc = sVal(s.projectCode);
      if (!pc) continue;
      const r = safeJsonParse(s.rawPayload);
      const amt = toNum(r.netMoneyFC ?? s.amount, 0);
      subCostByPrj.set(pc, (subCostByPrj.get(pc) ?? 0) + amt);
    }

    const headers = [
      '单据编号',
      '单据日期',
      '订单状态',
      '客户名称',
      '销售业务员',
      '项目编码',
      '项目档案名称',
      '项目档案命中',
      '项目所属组织',
      '商品编码',
      '商品名称',
      '订购数量',
      '已发数量',
      '含税金额',
      '无税金额',
      '税率(%)',
      '项目累计领料笔数',
      '项目累计实际领料成本',
      '项目累计委外加工费',
      '项目实际材料+委外合计',
      '订单参考成本',
      '销售组织',
    ];

    for (const so of leftRows) {
      const pc = sVal(so.projectCode);
      const prj = pc ? prjMap.get(pc) : undefined;
      const matStat = pc ? matCostByPrj.get(pc) : undefined;
      const subCost = pc ? (subCostByPrj.get(pc) ?? 0) : 0;
      const matched = Boolean(prj || matStat || subCost > 0);
      if (matched) {
        matchedLeftCount += 1;
      } else {
        unmatchedLeftCount += 1;
        if (joinMode === 'inner') continue;
      }
      if (!sliceRange) {
        totalRows += 1;
        continue;
      }
      const raw = safeJsonParse(so.rawPayload);
      const oriSum = toNum(raw.oriSum ?? so.amount, 0);
      const taxRate = toNum(raw.taxRate, 13);
      const exTax = oriSum > 0 ? round2(oriSum / (1 + taxRate / 100)) : 0;
      const matCost = round2(matStat?.cost ?? 0);
      emitRow([
        sVal(so.docCode),
        sVal(so.docDate).slice(0, 10),
        STATUS_MAP[sVal(so.status)] ?? sVal(so.status),
        sVal(so.partnerName),
        sVal(so.ownerName),
        pc,
        prj?.name ?? '',
        prj ? '已命中项目档案' : '未命中档案',
        prj?.org ?? '',
        sVal(so.materialCode),
        sVal(so.materialName),
        round4(toNum(raw.qty ?? so.qty, 0)),
        round4(toNum(raw.sendQty, 0)),
        round2(oriSum),
        exTax,
        taxRate,
        matStat?.count ?? 0,
        matCost,
        round2(subCost),
        round2(matCost + subCost),
        round2(toNum(raw.costAmt, 0)),
        sVal(so.orgName),
      ]);
    }
    return {
      headers,
      leftCount: leftRows.length,
      matchedLeftCount,
      unmatchedLeftCount,
      totalRows,
      rows: collected,
    };
  }

  if (options.preset === 'purchase_order_vendor_cost') {
    const [rawPo, rawVendors, rawInvCost] = await Promise.all([
      recRepo.findMany({
        filter: { unitKey: 'scm_purchase_order' },
        limit: 50_000,
      }),
      recRepo.findMany({ filter: { unitKey: 'master_vendor' }, limit: 5_000 }),
      recRepo.findMany({
        filter: { unitKey: 'fin_inventory_cost' },
        limit: 15_000,
      }),
    ]);
    const leftRows = filterLeftRows(rawPo, options);
    const vendorByCode = new Map<string, { name: string; status: string }>();
    for (const v of rawVendors) {
      const r = safeJsonParse(v.rawPayload);
      const code = sVal(r.code || v.docCode);
      if (code) {
        vendorByCode.set(code, {
          name: sVal(r.name || v.partnerName),
          status: sVal(v.status || r.stopstatus),
        });
      }
    }
    const invPriceByMat = new Map<string, { price: number; date: string }>();
    for (const ic of rawInvCost) {
      const mc = sVal(ic.materialCode);
      if (!mc) continue;
      const r = safeJsonParse(ic.rawPayload);
      const p = toNum(r.price, 0);
      if (p <= 0) continue;
      const d = sVal(ic.docDate).slice(0, 10);
      const prev = invPriceByMat.get(mc);
      if (!prev || d >= prev.date) {
        invPriceByMat.set(mc, { price: round4(p), date: d });
      }
    }

    const headers = [
      '采购订单号',
      '单据日期',
      '项目编码',
      '供应商编码',
      '供应商名称',
      '供应商档案命中',
      '物料编码',
      '物料名称',
      '币种',
      '计价数量',
      '税率(%)',
      '采购无税单价',
      '采购含税单价',
      '采购无税金额',
      '采购含税金额',
      '存货核算加权单价',
      '存货核算日期',
      '采购无税价-存货加权价差',
      '单据状态',
      '采购组织',
    ];

    for (const po of leftRows) {
      const raw = safeJsonParse(po.rawPayload);
      const vCode = sVal(raw.vendor_code || raw.vendorCode || raw.vendor);
      const matCode = sVal(po.materialCode);
      const vInfo = vCode ? vendorByCode.get(vCode) : undefined;
      const invInfo = matCode ? invPriceByMat.get(matCode) : undefined;
      const matched = Boolean(vInfo || invInfo);
      if (matched) {
        matchedLeftCount += 1;
      } else {
        unmatchedLeftCount += 1;
        if (joinMode === 'inner') continue;
      }
      if (!sliceRange) {
        totalRows += 1;
        continue;
      }
      const qty = toNum(raw.priceQty ?? raw.qty ?? po.qty, 0);
      const taxRate = toNum(raw.taxRate, 13);
      let upEx = toNum(raw.natUnitPrice ?? raw.oriUnitPrice, 0);
      let upInc = toNum(raw.natTaxUnitPrice ?? raw.oriTaxUnitPrice, 0);
      if (upEx <= 0 && upInc > 0) upEx = upInc / (1 + taxRate / 100);
      if (upInc <= 0 && upEx > 0) upInc = upEx * (1 + taxRate / 100);
      emitRow([
        sVal(po.docCode),
        sVal(po.docDate).slice(0, 10),
        sVal(po.projectCode),
        vCode,
        sVal(po.partnerName || vInfo?.name),
        vInfo ? '已命中' : '未命中',
        matCode,
        sVal(po.materialName),
        sVal(raw.natCurrency_code || raw.currency_code || 'CNY'),
        round4(qty),
        taxRate,
        round4(upEx),
        round4(upInc),
        round2(qty * upEx),
        round2(qty * upInc),
        invInfo?.price ?? '',
        invInfo?.date ?? '',
        invInfo ? round4(upEx - invInfo.price) : '',
        sVal(po.status),
        sVal(po.orgName),
      ]);
    }
    return {
      headers,
      leftCount: leftRows.length,
      matchedLeftCount,
      unmatchedLeftCount,
      totalRows,
      rows: collected,
    };
  }

  // production_order_bom
  const [rawMo, rawBom] = await Promise.all([
    recRepo.findMany({
      filter: { unitKey: 'mfg_production_order' },
      limit: 20_000,
    }),
    recRepo.findMany({ filter: { unitKey: 'mfg_bom' }, limit: 180_000 }),
  ]);
  const leftRows = filterLeftRows(rawMo, options);
  const { bomByParent, bomByWbs } = buildBomIndex(rawBom);
  const headers = [
    '生产订单号',
    '单据日期',
    '项目编码',
    '成品物料编码',
    '成品物料名称',
    '计划生产数量',
    '单据状态',
    '生产组织',
    ...BOM_HEADERS,
  ];
  for (const mo of leftRows) {
    const matCode = sVal(mo.materialCode);
    const prjCode = sVal(mo.projectCode);
    let boms = matCode ? bomByParent.get(matCode) : undefined;
    let matchMode = '成品BOM匹配';
    if (!boms || boms.length === 0) {
      boms = prjCode ? bomByWbs.get(prjCode) : undefined;
      matchMode = '项目WBS-BOM匹配';
    }
    if (!boms || boms.length === 0) {
      unmatchedLeftCount += 1;
      if (joinMode === 'inner') continue;
    } else {
      matchedLeftCount += 1;
    }
    if (!sliceRange) {
      totalRows += boms && boms.length > 0 ? boms.length : 1;
      continue;
    }
    const qty = toNum(mo.qty, 0);
    const moCols: (string | number)[] = [
      sVal(mo.docCode),
      sVal(mo.docDate).slice(0, 10),
      prjCode,
      matCode,
      sVal(mo.materialName),
      round4(qty),
      sVal(mo.status),
      sVal(mo.orgName),
    ];
    if (!boms || boms.length === 0) {
      emitRow([
        ...moCols,
        '无BOM',
        ...Array.from({ length: BOM_HEADERS.length - 1 }, () => ''),
      ]);
    } else {
      for (const b of boms) {
        const totalReq = round4(
          qty * b.unitQty * (1 + b.scrapPct / 100) + b.fixedLoss,
        );
        emitRow([
          ...moCols,
          matchMode,
          b.versionCode,
          b.parentCode,
          b.parentName,
          b.lineNo,
          b.compCode,
          b.compName,
          b.compModel,
          b.compUnit,
          b.numQty,
          b.denQty,
          b.unitQty,
          b.scrapPct,
          b.fixedLoss,
          totalReq,
          b.supplyType,
          b.isVirtual,
          b.advanceDays,
          b.effDate,
          b.expDate,
        ]);
      }
    }
  }
  return {
    headers,
    leftCount: leftRows.length,
    matchedLeftCount,
    unmatchedLeftCount,
    totalRows,
    rows: collected,
  };
}

export function listYsJoinExportPresets(): readonly JoinExportPresetMeta[] {
  return YS_JOIN_EXPORT_PRESETS;
}

export async function previewYsJoinExport(
  database: DatabaseManager,
  options: JoinExportQueryOptions,
) {
  const partSize = clampPartSize(options.partSize);
  const res = await buildJoinedDataset(database, options);
  const totalParts = Math.max(1, Math.ceil(res.totalRows / partSize));
  const parts = Array.from({ length: totalParts }, (_, i) => {
    const start = i * partSize;
    const end = Math.min(res.totalRows, start + partSize);
    return {
      part: i + 1,
      fromRow: res.totalRows > 0 ? start + 1 : 0,
      toRow: end,
      rowCount: Math.max(0, end - start),
    };
  });
  return {
    preset: options.preset,
    columnCount: res.headers.length,
    leftCount: res.leftCount,
    matchedLeftCount: res.matchedLeftCount,
    unmatchedLeftCount: res.unmatchedLeftCount,
    totalRows: res.totalRows,
    partSize,
    totalParts,
    parts,
  };
}

export async function downloadYsJoinExportPartCsv(
  database: DatabaseManager,
  options: JoinExportQueryOptions,
) {
  const partSize = clampPartSize(options.partSize);
  const part = Math.max(1, Math.floor(toNum(options.part, 1)));
  const start = (part - 1) * partSize;
  const end = start + partSize;
  const res = await buildJoinedDataset(database, options, { start, end });

  const lines = [res.headers.map(csvEscape).join(',')];
  for (const row of res.rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  const dateTag = new Date().toISOString().slice(0, 10);
  return {
    filename: `ys-join-${options.preset}-part${part}-${dateTag}.csv`,
    csv: `\uFEFF${lines.join('\r\n')}`,
    count: res.rows.length,
    totalRows: res.totalRows,
  };
}

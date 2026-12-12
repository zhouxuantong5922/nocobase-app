import type { DatabaseManager } from '@nocobase/db';

interface SyncYsRecordRow {
  readonly id: string;
  readonly unitKey: string;
  readonly docCode: string;
  readonly docDate: string | null;
  readonly partnerName: string | null;
  readonly projectCode: string | null;
  readonly materialCode: string | null;
  readonly materialName: string | null;
  readonly qty: number | null;
  readonly amount: number | null;
  readonly status: string | null;
  readonly rawPayload: string | null;
}

export type PriceSourceUnit =
  'scm_purchase_order' | 'scm_purchase_in' | 'mfg_subcontract_order';

export type PriceValueMode = 'tax_included' | 'tax_excluded';

export interface SupplierPriceRow {
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly materialCode: string;
  readonly materialName: string;
  readonly currency: string;
  readonly qty: number;
  readonly taxExcludedAmount: number;
  readonly taxIncludedAmount: number;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly latestPrice: number;
  readonly avgPrice: number;
  readonly variancePct: number;
  readonly orderCount: number;
  readonly latestDocDate: string;
}

export interface SupplierPriceOrderLine {
  readonly docCode: string;
  readonly docDate: string;
  readonly projectCode: string | null;
  readonly qty: number;
  readonly taxRate: number;
  readonly currency: string;
  readonly unitPriceExTax: number;
  readonly unitPriceIncTax: number;
  readonly amountExTax: number;
  readonly amountIncTax: number;
}

interface NormalizedPriceLine {
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly materialCode: string;
  readonly materialName: string;
  readonly currency: string;
  readonly docCode: string;
  readonly docDate: string;
  readonly sortDate: string;
  readonly projectCode: string | null;
  readonly qty: number;
  readonly taxRate: number;
  readonly unitPriceExTax: number;
  readonly unitPriceIncTax: number;
  readonly amountExTax: number;
  readonly amountIncTax: number;
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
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

function strVal(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

async function loadNormalizedPriceLines(
  database: DatabaseManager,
  sourceUnit: PriceSourceUnit,
  dateFrom?: string,
  dateTo?: string,
): Promise<NormalizedPriceLine[]> {
  const recRepo = database
    .connection()
    .repository<SyncYsRecordRow>('syncYsRecords');

  const [sourceRows, vendorRows] = await Promise.all([
    recRepo.findMany({
      filter: { unitKey: sourceUnit },
      limit: 60_000,
    }),
    recRepo.findMany({
      filter: { unitKey: 'master_vendor' },
      limit: 5_000,
    }),
  ]);

  const vendorCodeByName = new Map<string, string>();
  const vendorNameByCode = new Map<string, string>();
  for (const v of vendorRows) {
    const raw = safeJsonParse(v.rawPayload);
    const code = strVal(raw.code || v.docCode);
    const name = strVal(raw.name || v.partnerName);
    if (code && name) {
      vendorCodeByName.set(name, code);
      vendorNameByCode.set(code, name);
    }
  }

  const fromStr = (dateFrom || '').trim().slice(0, 10);
  const toStr = (dateTo || '').trim().slice(0, 10);
  const lines: NormalizedPriceLine[] = [];

  for (const r of sourceRows) {
    const raw = safeJsonParse(r.rawPayload);
    const docDateRaw = strVal(
      raw.auditTime || raw.auditDate || raw.vouchdate || r.docDate,
    );
    const docDate = docDateRaw.slice(0, 10);
    if (fromStr && (!docDate || docDate < fromStr)) continue;
    if (toStr && (!docDate || docDate > toStr)) continue;

    const matCode = strVal(
      r.materialCode ||
        raw.product_cCode ||
        raw.productCode ||
        raw.materialCode,
    );
    if (!matCode) continue;
    const matName =
      strVal(r.materialName || raw.product_cName || raw.productName) || matCode;

    const rawVendorName = strVal(
      r.partnerName || raw.vendor_name || raw.vendorName,
    );
    const vendorCode =
      strVal(raw.vendor_code || raw.vendorCode) ||
      vendorCodeByName.get(rawVendorName) ||
      strVal(raw.vendor) ||
      'UNKNOWN';
    const vendorName =
      rawVendorName || vendorNameByCode.get(vendorCode) || vendorCode;

    const qty = toNum(raw.priceQty ?? raw.qty ?? r.qty, 0);
    if (qty <= 0) continue;

    const taxRate = Math.max(0, toNum(raw.taxRate, 13));
    const taxFactor = 1 + taxRate / 100;

    // 采购订单行优先取单价字段（raw.oriSum 可能为表头汇总，不可直接用作行金额）
    let upEx = toNum(raw.natUnitPrice ?? raw.oriUnitPrice, 0);
    let upInc = toNum(raw.natTaxUnitPrice ?? raw.oriTaxUnitPrice, 0);
    if (upEx <= 0 && upInc > 0) {
      upEx = upInc / taxFactor;
    } else if (upInc <= 0 && upEx > 0) {
      upInc = upEx * taxFactor;
    } else if (upEx <= 0 && upInc <= 0) {
      const rowAmt = Math.max(
        0,
        toNum(r.amount ?? raw.natSum ?? raw.netMoneyFC, 0),
      );
      if (rowAmt <= 0) continue;
      upInc = rowAmt / qty;
      upEx = upInc / taxFactor;
    }

    const amtEx = round2(qty * upEx);
    const amtInc = round2(qty * upInc);
    const currency =
      strVal(raw.natCurrency_code || raw.currency_code || raw.currencyName) ||
      'CNY';

    lines.push({
      vendorCode,
      vendorName,
      materialCode: matCode,
      materialName: matName,
      currency,
      docCode: strVal(r.docCode || raw.code),
      docDate: docDate || '—',
      sortDate: docDateRaw || docDate || '',
      projectCode: r.projectCode ? r.projectCode.trim() : null,
      qty: round4(qty),
      taxRate,
      unitPriceExTax: round4(upEx),
      unitPriceIncTax: round4(upInc),
      amountExTax: amtEx,
      amountIncTax: amtInc,
    });
  }

  return lines;
}

export async function getSupplierPurchasePriceAnalysis(
  database: DatabaseManager,
  options?: {
    readonly sourceUnit?: PriceSourceUnit;
    readonly priceMode?: PriceValueMode;
    readonly dateFrom?: string;
    readonly dateTo?: string;
    readonly search?: string;
    readonly currency?: string;
    readonly onlyHighVariance?: boolean;
    readonly sortBy?:
      | 'taxIncludedAmount'
      | 'taxExcludedAmount'
      | 'qty'
      | 'latestPrice'
      | 'avgPrice'
      | 'variancePct'
      | 'vendorCode'
      | 'materialCode';
    readonly sortDir?: 'asc' | 'desc';
    readonly page?: number;
    readonly pageSize?: number;
    readonly exportAll?: boolean;
  },
) {
  const sourceUnit: PriceSourceUnit =
    options?.sourceUnit ?? 'scm_purchase_order';
  const priceMode: PriceValueMode = options?.priceMode ?? 'tax_included';
  const search = (options?.search || '').trim().toLowerCase();
  const currencyFilter = (options?.currency || '').trim().toUpperCase();
  const onlyHighVariance = Boolean(options?.onlyHighVariance);
  const sortBy = options?.sortBy ?? 'taxIncludedAmount';
  const sortDir = options?.sortDir ?? 'desc';
  const pageSize = Math.min(200, Math.max(10, options?.pageSize ?? 50));
  const requestedPage = Math.max(1, options?.page ?? 1);

  const lines = await loadNormalizedPriceLines(
    database,
    sourceUnit,
    options?.dateFrom,
    options?.dateTo,
  );

  interface GroupAcc {
    vendorCode: string;
    vendorName: string;
    materialCode: string;
    materialName: string;
    currency: string;
    qty: number;
    taxExcludedAmount: number;
    taxIncludedAmount: number;
    minPrice: number;
    maxPrice: number;
    latestPrice: number;
    latestSortDate: string;
    latestDocDate: string;
    orderCount: number;
  }

  const currencySet = new Set<string>();
  const groupMap = new Map<string, GroupAcc>();

  for (const line of lines) {
    currencySet.add(line.currency);
    if (currencyFilter && currencyFilter !== 'ALL') {
      if (line.currency.toUpperCase() !== currencyFilter) continue;
    }
    const price =
      priceMode === 'tax_excluded' ? line.unitPriceExTax : line.unitPriceIncTax;
    const key = `${line.vendorCode}||${line.materialCode}||${line.currency}`;
    let acc = groupMap.get(key);
    if (!acc) {
      acc = {
        vendorCode: line.vendorCode,
        vendorName: line.vendorName,
        materialCode: line.materialCode,
        materialName: line.materialName,
        currency: line.currency,
        qty: 0,
        taxExcludedAmount: 0,
        taxIncludedAmount: 0,
        minPrice: price,
        maxPrice: price,
        latestPrice: price,
        latestSortDate: line.sortDate,
        latestDocDate: line.docDate,
        orderCount: 0,
      };
      groupMap.set(key, acc);
    }
    acc.qty += line.qty;
    acc.taxExcludedAmount += line.amountExTax;
    acc.taxIncludedAmount += line.amountIncTax;
    if (price < acc.minPrice) acc.minPrice = price;
    if (price > acc.maxPrice) acc.maxPrice = price;
    if (line.sortDate >= acc.latestSortDate) {
      acc.latestSortDate = line.sortDate;
      acc.latestDocDate = line.docDate;
      acc.latestPrice = price;
    }
    acc.orderCount += 1;
  }

  let rows: SupplierPriceRow[] = [...groupMap.values()].map((g) => {
    const qty = round4(g.qty);
    const taxExcludedAmount = round2(g.taxExcludedAmount);
    const taxIncludedAmount = round2(g.taxIncludedAmount);
    const totalAmtForMode =
      priceMode === 'tax_excluded' ? taxExcludedAmount : taxIncludedAmount;
    const avgPrice = qty > 0 ? round4(totalAmtForMode / qty) : 0;
    const variancePct =
      g.minPrice > 0
        ? round2(((g.maxPrice - g.minPrice) / g.minPrice) * 100)
        : 0;
    return {
      vendorCode: g.vendorCode,
      vendorName: g.vendorName,
      materialCode: g.materialCode,
      materialName: g.materialName,
      currency: g.currency,
      qty,
      taxExcludedAmount,
      taxIncludedAmount,
      minPrice: round4(g.minPrice),
      maxPrice: round4(g.maxPrice),
      latestPrice: round4(g.latestPrice),
      avgPrice,
      variancePct,
      orderCount: g.orderCount,
      latestDocDate: g.latestDocDate,
    };
  });

  if (search) {
    rows = rows.filter((r) =>
      `${r.vendorCode} ${r.vendorName} ${r.materialCode} ${r.materialName}`
        .toLowerCase()
        .includes(search),
    );
  }
  if (onlyHighVariance) {
    rows = rows.filter((r) => r.variancePct >= 10);
  }

  const dir = sortDir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    if (sortBy === 'vendorCode') {
      return a.vendorCode.localeCompare(b.vendorCode) * dir;
    }
    if (sortBy === 'materialCode') {
      return a.materialCode.localeCompare(b.materialCode) * dir;
    }
    return (a[sortBy] - b[sortBy]) * dir;
  });

  const vendorSet = new Set<string>();
  const matSet = new Set<string>();
  let totalQty = 0;
  let totalTaxExcludedAmount = 0;
  let totalTaxIncludedAmount = 0;
  let highVarianceCount = 0;
  for (const r of rows) {
    vendorSet.add(r.vendorCode);
    matSet.add(r.materialCode);
    totalQty += r.qty;
    totalTaxExcludedAmount += r.taxExcludedAmount;
    totalTaxIncludedAmount += r.taxIncludedAmount;
    if (r.variancePct >= 10) highVarianceCount += 1;
  }

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const pagedRows = options?.exportAll
    ? rows
    : rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    sourceUnit,
    priceMode,
    currencies: [...currencySet].sort(),
    kpis: {
      totalGroups: total,
      uniqueVendors: vendorSet.size,
      uniqueMaterials: matSet.size,
      totalQty: round4(totalQty),
      totalTaxExcludedAmount: round2(totalTaxExcludedAmount),
      totalTaxIncludedAmount: round2(totalTaxIncludedAmount),
      highVarianceCount,
    },
    page,
    pageSize,
    total,
    totalPages,
    rows: pagedRows,
  };
}

export async function getSupplierPriceDrilldown(
  database: DatabaseManager,
  input: {
    readonly sourceUnit?: PriceSourceUnit;
    readonly priceMode?: PriceValueMode;
    readonly vendorCode: string;
    readonly materialCode: string;
    readonly currency?: string;
    readonly dateFrom?: string;
    readonly dateTo?: string;
  },
) {
  const sourceUnit: PriceSourceUnit = input.sourceUnit ?? 'scm_purchase_order';
  const priceMode: PriceValueMode = input.priceMode ?? 'tax_included';
  const targetVendor = input.vendorCode.trim();
  const targetMat = input.materialCode.trim();
  const targetCurr = (input.currency || '').trim().toUpperCase();

  const lines = await loadNormalizedPriceLines(
    database,
    sourceUnit,
    input.dateFrom,
    input.dateTo,
  );

  const sameMatLines = lines.filter((l) => l.materialCode === targetMat);
  const vendorOrders: SupplierPriceOrderLine[] = sameMatLines
    .filter(
      (l) =>
        l.vendorCode === targetVendor &&
        (!targetCurr || l.currency.toUpperCase() === targetCurr),
    )
    .sort((a, b) => b.sortDate.localeCompare(a.sortDate))
    .slice(0, 200)
    .map((l) => ({
      docCode: l.docCode,
      docDate: l.docDate,
      projectCode: l.projectCode,
      qty: l.qty,
      taxRate: l.taxRate,
      currency: l.currency,
      unitPriceExTax: l.unitPriceExTax,
      unitPriceIncTax: l.unitPriceIncTax,
      amountExTax: l.amountExTax,
      amountIncTax: l.amountIncTax,
    }));

  // 同物料多供应商比价汇总
  const peerMap = new Map<
    string,
    {
      vendorCode: string;
      vendorName: string;
      currency: string;
      qty: number;
      amount: number;
      minPrice: number;
      maxPrice: number;
      latestPrice: number;
      latestSortDate: string;
      latestDocDate: string;
      orderCount: number;
    }
  >();

  for (const l of sameMatLines) {
    const price =
      priceMode === 'tax_excluded' ? l.unitPriceExTax : l.unitPriceIncTax;
    const amt = priceMode === 'tax_excluded' ? l.amountExTax : l.amountIncTax;
    const key = `${l.vendorCode}||${l.currency}`;
    let p = peerMap.get(key);
    if (!p) {
      p = {
        vendorCode: l.vendorCode,
        vendorName: l.vendorName,
        currency: l.currency,
        qty: 0,
        amount: 0,
        minPrice: price,
        maxPrice: price,
        latestPrice: price,
        latestSortDate: l.sortDate,
        latestDocDate: l.docDate,
        orderCount: 0,
      };
      peerMap.set(key, p);
    }
    p.qty += l.qty;
    p.amount += amt;
    if (price < p.minPrice) p.minPrice = price;
    if (price > p.maxPrice) p.maxPrice = price;
    if (l.sortDate >= p.latestSortDate) {
      p.latestSortDate = l.sortDate;
      p.latestDocDate = l.docDate;
      p.latestPrice = price;
    }
    p.orderCount += 1;
  }

  const peerVendors = [...peerMap.values()]
    .map((p) => ({
      vendorCode: p.vendorCode,
      vendorName: p.vendorName,
      currency: p.currency,
      qty: round4(p.qty),
      minPrice: round4(p.minPrice),
      maxPrice: round4(p.maxPrice),
      latestPrice: round4(p.latestPrice),
      avgPrice: p.qty > 0 ? round4(p.amount / p.qty) : 0,
      latestDocDate: p.latestDocDate,
      orderCount: p.orderCount,
      isCurrentVendor: p.vendorCode === targetVendor,
    }))
    .sort((a, b) => a.avgPrice - b.avgPrice);

  return {
    sourceUnit,
    priceMode,
    vendorCode: targetVendor,
    materialCode: targetMat,
    materialName: sameMatLines[0]?.materialName || targetMat,
    orders: vendorOrders,
    peerVendors,
  };
}

export async function exportSupplierPriceAnalysisCsv(
  database: DatabaseManager,
  options?: Parameters<typeof getSupplierPurchasePriceAnalysis>[1],
) {
  const result = await getSupplierPurchasePriceAnalysis(database, {
    ...options,
    exportAll: true,
  });
  const modeLabel = result.priceMode === 'tax_excluded' ? '无税' : '含税';
  const headers = [
    '供应商编码',
    '供应商名称',
    '物料编码',
    '物料名称',
    '币种',
    '计价数量',
    '无税金额',
    '含税金额',
    `最低价(${modeLabel})`,
    `最高价(${modeLabel})`,
    `最新价(${modeLabel})`,
    `平均价(${modeLabel})`,
    '价差波动率(%)',
    '单据行数',
    '最新单据日期',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of result.rows) {
    lines.push(
      [
        r.vendorCode,
        r.vendorName,
        r.materialCode,
        r.materialName,
        r.currency,
        r.qty,
        r.taxExcludedAmount,
        r.taxIncludedAmount,
        r.minPrice,
        r.maxPrice,
        r.latestPrice,
        r.avgPrice,
        r.variancePct,
        r.orderCount,
        r.latestDocDate,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return {
    filename: `supplier-purchase-prices-${result.priceMode}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: `\uFEFF${lines.join('\r\n')}`,
    count: result.rows.length,
  };
}

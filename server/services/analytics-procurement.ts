import type { DatabaseManager } from '@nocobase/db';
import {
  EXCLUDED_RAW_FIELDS,
  getFieldDefinitions,
  getRawFieldAliases,
  resolveDataSourceUnit,
  resolveExportFields,
  type AnalyticsFieldDefinition,
  type PriceDataSourceUnit,
  type PriceSourceUnit as SourceUnit,
} from './analytics-procurement-fields.js';

export type PriceSourceUnit = SourceUnit;

export type PriceValueMode = 'tax_included' | 'tax_excluded';
export type FxRateSource = 'base' | 'raw' | 'derived' | 'missing';

interface SyncYsRecordRow {
  readonly id: string;
  readonly unitKey: string;
  readonly rowUid: string;
  readonly docId: string | null;
  readonly lineId: string | null;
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

export interface SupplierPriceRow {
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly materialCode: string;
  readonly materialName: string;
  readonly originalCurrency: string;
  readonly baseCurrency: string;
  readonly exchangeRateMin: number | null;
  readonly exchangeRateMax: number | null;
  readonly exchangeRateAvg: number | null;
  readonly latestExchangeRate: number | null;
  readonly latestExchangeRateDate: string | null;
  readonly latestExchangeRateType: string | null;
  readonly fxMissingCount: number;
  readonly qty: number;
  readonly originalTaxExcludedAmount: number;
  readonly originalTaxIncludedAmount: number;
  readonly originalMinPrice: number;
  readonly originalMaxPrice: number;
  readonly originalLatestPrice: number;
  readonly originalAvgPrice: number;
  readonly originalVariancePct: number;
  readonly convertedTaxExcludedAmount: number;
  readonly convertedTaxIncludedAmount: number;
  readonly convertedMinPrice: number | null;
  readonly convertedMaxPrice: number | null;
  readonly convertedLatestPrice: number | null;
  readonly convertedAvgPrice: number | null;
  readonly variancePct: number;
  readonly orderCount: number;
  readonly latestDocDate: string;
  // 兼容旧字段：currency=原始币种，金额/价格字段=折算本位币口径
  readonly currency: string;
  readonly taxExcludedAmount: number;
  readonly taxIncludedAmount: number;
  readonly minPrice: number | null;
  readonly maxPrice: number | null;
  readonly latestPrice: number | null;
  readonly avgPrice: number | null;
}

export interface SupplierPriceOrderLine {
  readonly recordId: string;
  readonly rowUid: string;
  readonly docId: string;
  readonly lineId: string;
  readonly docCode: string;
  readonly docDate: string;
  readonly projectCode: string | null;
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly materialCode: string;
  readonly materialName: string;
  readonly qty: number;
  readonly taxRate: number;
  readonly originalCurrency: string;
  readonly baseCurrency: string;
  readonly exchangeRate: number | null;
  readonly exchangeRateDate: string | null;
  readonly exchangeRateType: string | null;
  readonly fxRateSource: FxRateSource;
  readonly fxMissing: boolean;
  readonly originalUnitPriceExTax: number;
  readonly originalUnitPriceIncTax: number;
  readonly originalAmountExTax: number;
  readonly originalAmountIncTax: number;
  readonly convertedUnitPriceExTax: number | null;
  readonly convertedUnitPriceIncTax: number | null;
  readonly convertedAmountExTax: number | null;
  readonly convertedAmountIncTax: number | null;
  // 兼容旧字段：currency=原始币种，单价/金额字段=折算本位币口径
  readonly currency: string;
  readonly unitPriceExTax: number | null;
  readonly unitPriceIncTax: number | null;
  readonly amountExTax: number | null;
  readonly amountIncTax: number | null;
}

interface NormalizedPriceLine {
  readonly recordId: string;
  readonly rowUid: string;
  readonly docId: string;
  readonly lineId: string;
  readonly docCode: string;
  readonly docDate: string;
  readonly sortDate: string;
  readonly projectCode: string | null;
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly materialCode: string;
  readonly materialName: string;
  readonly qty: number;
  readonly taxRate: number;
  readonly originalCurrency: string;
  readonly baseCurrency: string;
  readonly exchangeRate: number | null;
  readonly exchangeRateDate: string | null;
  readonly exchangeRateType: string | null;
  readonly fxRateSource: FxRateSource;
  readonly fxMissing: boolean;
  readonly originalUnitPriceExTax: number;
  readonly originalUnitPriceIncTax: number;
  readonly originalAmountExTax: number;
  readonly originalAmountIncTax: number;
  readonly convertedUnitPriceExTax: number | null;
  readonly convertedUnitPriceIncTax: number | null;
  readonly convertedAmountExTax: number | null;
  readonly convertedAmountIncTax: number | null;
}

const CURRENCY_LABEL_TO_CODE: Readonly<Record<string, string>> = {
  人民币: 'CNY',
  美元: 'USD',
  欧元: 'EUR',
  英镑: 'GBP',
  澳元: 'AUD',
  加元: 'CAD',
  日元: 'JPY',
  港币: 'HKD',
  新加坡元: 'SGD',
  马来西亚林吉特: 'MYR',
  瑞士法郎: 'CHF',
  泰铢: 'THB',
};

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function positiveOrNull(v: number | null): number | null {
  return v !== null && v > 0 ? v : null;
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

function formatCsvValue(v: unknown): string | number | null | undefined {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

function normalizeCurrencyCode(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return CURRENCY_LABEL_TO_CODE[trimmed] ?? trimmed.toUpperCase();
}

function readRawRef(
  raw: Record<string, unknown>,
  row: SyncYsRecordRow,
  ref: string,
): unknown {
  if (ref.startsWith('raw.')) {
    return raw[ref.slice(4)];
  }
  if (ref.startsWith('sync.')) {
    return (row as unknown as Record<string, unknown>)[ref.slice(5)];
  }
  return undefined;
}

function firstString(
  unit: PriceDataSourceUnit,
  key: string,
  raw: Record<string, unknown>,
  row: SyncYsRecordRow,
): string {
  for (const ref of getRawFieldAliases(unit, key)) {
    const value = strVal(readRawRef(raw, row, ref));
    if (value) return value;
  }
  return '';
}

function firstNumber(
  unit: PriceDataSourceUnit,
  key: string,
  raw: Record<string, unknown>,
  row: SyncYsRecordRow,
): number | null {
  for (const ref of getRawFieldAliases(unit, key)) {
    const value = numOrNull(readRawRef(raw, row, ref));
    if (value !== null) return value;
  }
  return null;
}

interface VendorMaps {
  readonly vendorCodeByName: Map<string, string>;
  readonly vendorNameByCode: Map<string, string>;
}

async function loadVendorMaps(database: DatabaseManager): Promise<VendorMaps> {
  const recRepo = database
    .connection()
    .repository<SyncYsRecordRow>('syncYsRecords');
  const vendorRows = await recRepo.findMany({
    filter: { unitKey: 'master_vendor' },
    limit: 5_000,
  });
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
  return { vendorCodeByName, vendorNameByCode };
}

function normalizeRecordRow(
  unit: PriceDataSourceUnit,
  r: SyncYsRecordRow,
  vendors: VendorMaps,
): NormalizedPriceLine | null {
  const raw = safeJsonParse(r.rawPayload);
  const docDateRaw = firstString(unit, 'docDate', raw, r) || strVal(r.docDate);
  const docDate = docDateRaw.slice(0, 10);

  const matCode = firstString(unit, 'materialCode', raw, r);
  if (!matCode) return null;
  const matName = firstString(unit, 'materialName', raw, r) || matCode;

  const rawVendorName = firstString(unit, 'vendorName', raw, r);
  const vendorCode =
    firstString(unit, 'vendorCode', raw, r) ||
    vendors.vendorCodeByName.get(rawVendorName) ||
    'UNKNOWN';
  const vendorName =
    rawVendorName || vendors.vendorNameByCode.get(vendorCode) || vendorCode;

  const qty = toNum(firstNumber(unit, 'qty', raw, r), 0);
  if (qty <= 0) return null;

  const taxRate = Math.max(0, toNum(firstNumber(unit, 'taxRate', raw, r), 13));
  const taxFactor = 1 + taxRate / 100;

  const originalCurrency = normalizeCurrencyCode(
    firstString(unit, 'originalCurrency', raw, r),
    'CNY',
  );
  const baseCurrency = normalizeCurrencyCode(
    firstString(unit, 'baseCurrency', raw, r),
    'CNY',
  );

  const listOriSum = positiveOrNull(
    numOrNull(raw.listOriSum) ?? numOrNull(raw.orderSubcontractProduct_oriSum),
  );
  const listOriTax =
    numOrNull(raw.listOriTax) ?? numOrNull(raw.orderSubcontractProduct_oriTax);

  let origEx = firstNumber(unit, 'originalUnitPriceExTax', raw, r) ?? 0;
  let origInc = firstNumber(unit, 'originalUnitPriceIncTax', raw, r) ?? 0;
  if (origEx <= 0 && listOriSum !== null) {
    const exAmt = Math.max(0, listOriSum - (listOriTax ?? 0));
    origEx = (exAmt > 0 ? exAmt : listOriSum / taxFactor) / qty;
  }
  if (origInc <= 0 && listOriSum !== null) {
    origInc = listOriSum / qty;
  }
  if (origEx <= 0 && origInc > 0) {
    origEx = origInc / taxFactor;
  } else if (origInc <= 0 && origEx > 0) {
    origInc = origEx * taxFactor;
  }
  if (origEx <= 0 && origInc <= 0) {
    const rowAmt = Math.max(
      0,
      toNum(r.amount ?? raw.natSum ?? raw.netMoneyFC ?? raw.netMoneyTC, 0),
    );
    if (rowAmt <= 0) return null;
    origInc = rowAmt / qty;
    origEx = origInc / taxFactor;
  }

  const originalAmountIncTax =
    listOriSum !== null ? round2(listOriSum) : round2(qty * origInc);
  const originalAmountExTax =
    listOriSum !== null
      ? round2(Math.max(0, listOriSum - (listOriTax ?? 0)))
      : round2(qty * origEx);

  const convEx = firstNumber(unit, 'convertedUnitPriceExTax', raw, r) ?? 0;
  const convInc = firstNumber(unit, 'convertedUnitPriceIncTax', raw, r) ?? 0;
  const convAmtExRaw = positiveOrNull(
    firstNumber(unit, 'convertedAmountExTax', raw, r),
  );
  const convAmtIncRaw = positiveOrNull(
    firstNumber(unit, 'convertedAmountIncTax', raw, r),
  );

  let exchangeRate: number | null = null;
  let fxRateSource: FxRateSource = 'missing';
  if (originalCurrency === baseCurrency) {
    exchangeRate = 1;
    fxRateSource = 'base';
  } else {
    const rawRate = firstNumber(unit, 'exchangeRate', raw, r);
    if (rawRate !== null && rawRate > 0) {
      exchangeRate = round4(rawRate);
      fxRateSource = 'raw';
    } else if (origEx > 0 && convEx > 0) {
      exchangeRate = round4(convEx / origEx);
      fxRateSource = 'derived';
    } else if (origInc > 0 && convInc > 0) {
      exchangeRate = round4(convInc / origInc);
      fxRateSource = 'derived';
    } else if (originalAmountExTax > 0 && convAmtExRaw !== null) {
      exchangeRate = round4(convAmtExRaw / originalAmountExTax);
      fxRateSource = 'derived';
    } else if (originalAmountIncTax > 0 && convAmtIncRaw !== null) {
      exchangeRate = round4(convAmtIncRaw / originalAmountIncTax);
      fxRateSource = 'derived';
    }
  }
  const fxMissing =
    originalCurrency !== baseCurrency &&
    (exchangeRate === null || exchangeRate <= 0);

  let convertedUnitPriceExTax: number | null = null;
  if (convEx > 0) {
    convertedUnitPriceExTax = round4(convEx);
  } else if (exchangeRate !== null) {
    convertedUnitPriceExTax = round4(origEx * exchangeRate);
  }
  let convertedUnitPriceIncTax: number | null = null;
  if (convInc > 0) {
    convertedUnitPriceIncTax = round4(convInc);
  } else if (exchangeRate !== null) {
    convertedUnitPriceIncTax = round4(origInc * exchangeRate);
  }

  let convertedAmountExTax: number | null = null;
  if (convAmtExRaw !== null) {
    convertedAmountExTax = round2(convAmtExRaw);
  } else if (exchangeRate !== null) {
    convertedAmountExTax = round2(originalAmountExTax * exchangeRate);
  }
  let convertedAmountIncTax: number | null = null;
  if (convAmtIncRaw !== null) {
    convertedAmountIncTax = round2(convAmtIncRaw);
  } else if (exchangeRate !== null) {
    convertedAmountIncTax = round2(originalAmountIncTax * exchangeRate);
  }

  return {
    recordId: strVal(r.id),
    rowUid: strVal(r.rowUid),
    docId: firstString(unit, 'docId', raw, r) || strVal(r.id),
    lineId: firstString(unit, 'lineId', raw, r) || strVal(r.id),
    docCode: firstString(unit, 'docCode', raw, r) || strVal(r.docCode),
    docDate: docDate || '—',
    sortDate: docDateRaw || '',
    projectCode: firstString(unit, 'projectCode', raw, r) || null,
    vendorCode,
    vendorName,
    materialCode: matCode,
    materialName: matName,
    qty: round4(qty),
    taxRate,
    originalCurrency,
    baseCurrency,
    exchangeRate,
    exchangeRateDate:
      firstString(unit, 'exchangeRateDate', raw, r).slice(0, 10) || null,
    exchangeRateType: firstString(unit, 'exchangeRateType', raw, r) || null,
    fxRateSource,
    fxMissing,
    originalUnitPriceExTax: round4(origEx),
    originalUnitPriceIncTax: round4(origInc),
    originalAmountExTax,
    originalAmountIncTax,
    convertedUnitPriceExTax,
    convertedUnitPriceIncTax,
    convertedAmountExTax,
    convertedAmountIncTax,
  };
}

async function loadNormalizedPriceLines(
  database: DatabaseManager,
  sourceUnit: SourceUnit,
  dateFrom?: string,
  dateTo?: string,
): Promise<NormalizedPriceLine[]> {
  const unit = resolveDataSourceUnit(sourceUnit);
  const recRepo = database
    .connection()
    .repository<SyncYsRecordRow>('syncYsRecords');

  const [sourceRows, vendors] = await Promise.all([
    recRepo.findMany({
      filter: { unitKey: unit },
      limit: 60_000,
    }),
    loadVendorMaps(database),
  ]);

  const fromStr = (dateFrom || '').trim().slice(0, 10);
  const toStr = (dateTo || '').trim().slice(0, 10);
  const lines: NormalizedPriceLine[] = [];

  for (const r of sourceRows) {
    const line = normalizeRecordRow(unit, r, vendors);
    if (!line) continue;
    if (fromStr) {
      if (!line.docDate || line.docDate === '—' || line.docDate < fromStr) {
        continue;
      }
    }
    if (toStr) {
      if (!line.docDate || line.docDate === '—' || line.docDate > toStr) {
        continue;
      }
    }
    lines.push(line);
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
    readonly fields?: string;
  },
) {
  const sourceUnit: SourceUnit = options?.sourceUnit ?? 'scm_purchase_order';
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
    originalCurrency: string;
    baseCurrency: string;
    qty: number;
    originalTaxExcludedAmount: number;
    originalTaxIncludedAmount: number;
    convertedTaxExcludedAmount: number;
    convertedTaxIncludedAmount: number;
    originalAmountForMode: number;
    convertedAmountForMode: number;
    convertedQty: number;
    originalMinPrice: number | null;
    originalMaxPrice: number | null;
    originalLatestPrice: number;
    convertedMinPrice: number | null;
    convertedMaxPrice: number | null;
    convertedLatestPrice: number | null;
    latestSortDate: string;
    convertedLatestSortDate: string;
    latestDocDate: string;
    rateMin: number | null;
    rateMax: number | null;
    rateSum: number;
    rateCount: number;
    weightedRateSum: number;
    weightedRateWeight: number;
    latestExchangeRate: number | null;
    latestExchangeRateDate: string | null;
    latestExchangeRateType: string | null;
    fxMissingCount: number;
    orderCount: number;
  }

  const currencySet = new Set<string>();
  const groupMap = new Map<string, GroupAcc>();

  for (const line of lines) {
    currencySet.add(line.originalCurrency);
    if (currencyFilter && currencyFilter !== 'ALL') {
      if (line.originalCurrency.toUpperCase() !== currencyFilter) continue;
    }
    const key = `${line.vendorCode}||${line.materialCode}||${line.originalCurrency}`;
    let acc = groupMap.get(key);
    if (!acc) {
      acc = {
        vendorCode: line.vendorCode,
        vendorName: line.vendorName,
        materialCode: line.materialCode,
        materialName: line.materialName,
        originalCurrency: line.originalCurrency,
        baseCurrency: line.baseCurrency,
        qty: 0,
        originalTaxExcludedAmount: 0,
        originalTaxIncludedAmount: 0,
        convertedTaxExcludedAmount: 0,
        convertedTaxIncludedAmount: 0,
        originalAmountForMode: 0,
        convertedAmountForMode: 0,
        convertedQty: 0,
        originalMinPrice: null,
        originalMaxPrice: null,
        originalLatestPrice: 0,
        convertedMinPrice: null,
        convertedMaxPrice: null,
        convertedLatestPrice: null,
        latestSortDate: '',
        convertedLatestSortDate: '',
        latestDocDate: line.docDate,
        rateMin: null,
        rateMax: null,
        rateSum: 0,
        rateCount: 0,
        weightedRateSum: 0,
        weightedRateWeight: 0,
        latestExchangeRate: null,
        latestExchangeRateDate: null,
        latestExchangeRateType: null,
        fxMissingCount: 0,
        orderCount: 0,
      };
      groupMap.set(key, acc);
    }

    const originalPrice =
      priceMode === 'tax_excluded'
        ? line.originalUnitPriceExTax
        : line.originalUnitPriceIncTax;
    const convertedPrice =
      priceMode === 'tax_excluded'
        ? line.convertedUnitPriceExTax
        : line.convertedUnitPriceIncTax;
    const originalAmountForMode =
      priceMode === 'tax_excluded'
        ? line.originalAmountExTax
        : line.originalAmountIncTax;
    const convertedAmountForMode =
      priceMode === 'tax_excluded'
        ? line.convertedAmountExTax
        : line.convertedAmountIncTax;

    acc.qty += line.qty;
    acc.originalTaxExcludedAmount += line.originalAmountExTax;
    acc.originalTaxIncludedAmount += line.originalAmountIncTax;
    if (line.convertedAmountExTax !== null) {
      acc.convertedTaxExcludedAmount += line.convertedAmountExTax;
    }
    if (line.convertedAmountIncTax !== null) {
      acc.convertedTaxIncludedAmount += line.convertedAmountIncTax;
    }
    acc.originalAmountForMode += originalAmountForMode;

    if (acc.originalMinPrice === null || originalPrice < acc.originalMinPrice) {
      acc.originalMinPrice = originalPrice;
    }
    if (acc.originalMaxPrice === null || originalPrice > acc.originalMaxPrice) {
      acc.originalMaxPrice = originalPrice;
    }
    const isLatest = !acc.latestSortDate || line.sortDate >= acc.latestSortDate;
    if (isLatest) {
      acc.latestSortDate = line.sortDate;
      acc.latestDocDate = line.docDate;
      acc.originalLatestPrice = originalPrice;
      acc.latestExchangeRate = line.exchangeRate;
      acc.latestExchangeRateDate = line.exchangeRateDate;
      acc.latestExchangeRateType = line.exchangeRateType;
    }
    if (convertedPrice !== null) {
      if (
        acc.convertedMinPrice === null ||
        convertedPrice < acc.convertedMinPrice
      ) {
        acc.convertedMinPrice = convertedPrice;
      }
      if (
        acc.convertedMaxPrice === null ||
        convertedPrice > acc.convertedMaxPrice
      ) {
        acc.convertedMaxPrice = convertedPrice;
      }
      const isConvertedLatest =
        !acc.convertedLatestSortDate ||
        line.sortDate >= acc.convertedLatestSortDate;
      if (isConvertedLatest) {
        acc.convertedLatestSortDate = line.sortDate;
        acc.convertedLatestPrice = convertedPrice;
      }
      acc.convertedQty += line.qty;
    }
    if (convertedAmountForMode !== null) {
      acc.convertedAmountForMode += convertedAmountForMode;
    }

    if (line.exchangeRate !== null && line.exchangeRate > 0) {
      const rate = line.exchangeRate;
      if (acc.rateMin === null || rate < acc.rateMin) acc.rateMin = rate;
      if (acc.rateMax === null || rate > acc.rateMax) acc.rateMax = rate;
      acc.rateSum += rate;
      acc.rateCount += 1;
      const weight = Math.max(0, line.convertedAmountIncTax ?? 0);
      if (weight > 0) {
        acc.weightedRateSum += rate * weight;
        acc.weightedRateWeight += weight;
      }
    }
    if (line.fxMissing) acc.fxMissingCount += 1;
    acc.orderCount += 1;
  }

  let rows: SupplierPriceRow[] = [...groupMap.values()].map((g) => {
    const qty = round4(g.qty);
    const originalTaxExcludedAmount = round2(g.originalTaxExcludedAmount);
    const originalTaxIncludedAmount = round2(g.originalTaxIncludedAmount);
    const convertedTaxExcludedAmount = round2(g.convertedTaxExcludedAmount);
    const convertedTaxIncludedAmount = round2(g.convertedTaxIncludedAmount);
    const originalMinPrice = round4(g.originalMinPrice ?? 0);
    const originalMaxPrice = round4(g.originalMaxPrice ?? 0);
    const originalAvgPrice =
      qty > 0 ? round4(g.originalAmountForMode / qty) : 0;
    const originalVariancePct =
      originalMinPrice > 0
        ? round2(
            ((originalMaxPrice - originalMinPrice) / originalMinPrice) * 100,
          )
        : 0;
    const convertedMinPrice =
      g.convertedMinPrice === null ? null : round4(g.convertedMinPrice);
    const convertedMaxPrice =
      g.convertedMaxPrice === null ? null : round4(g.convertedMaxPrice);
    const convertedLatestPrice =
      g.convertedLatestPrice === null ? null : round4(g.convertedLatestPrice);
    const convertedAvgPrice =
      g.convertedQty > 0
        ? round4(g.convertedAmountForMode / g.convertedQty)
        : null;
    const variancePct =
      convertedMinPrice !== null &&
      convertedMaxPrice !== null &&
      convertedMinPrice > 0
        ? round2(
            ((convertedMaxPrice - convertedMinPrice) / convertedMinPrice) * 100,
          )
        : 0;
    const exchangeRateAvg =
      g.rateCount > 0
        ? round4(
            g.weightedRateWeight > 0
              ? g.weightedRateSum / g.weightedRateWeight
              : g.rateSum / g.rateCount,
          )
        : null;
    return {
      vendorCode: g.vendorCode,
      vendorName: g.vendorName,
      materialCode: g.materialCode,
      materialName: g.materialName,
      originalCurrency: g.originalCurrency,
      baseCurrency: g.baseCurrency,
      exchangeRateMin: g.rateMin === null ? null : round4(g.rateMin),
      exchangeRateMax: g.rateMax === null ? null : round4(g.rateMax),
      exchangeRateAvg,
      latestExchangeRate:
        g.latestExchangeRate === null ? null : round4(g.latestExchangeRate),
      latestExchangeRateDate: g.latestExchangeRateDate,
      latestExchangeRateType: g.latestExchangeRateType,
      fxMissingCount: g.fxMissingCount,
      qty,
      originalTaxExcludedAmount,
      originalTaxIncludedAmount,
      originalMinPrice,
      originalMaxPrice,
      originalLatestPrice: round4(g.originalLatestPrice),
      originalAvgPrice,
      originalVariancePct,
      convertedTaxExcludedAmount,
      convertedTaxIncludedAmount,
      convertedMinPrice,
      convertedMaxPrice,
      convertedLatestPrice,
      convertedAvgPrice,
      variancePct,
      orderCount: g.orderCount,
      latestDocDate: g.latestDocDate,
      currency: g.originalCurrency,
      taxExcludedAmount: convertedTaxExcludedAmount,
      taxIncludedAmount: convertedTaxIncludedAmount,
      minPrice: convertedMinPrice,
      maxPrice: convertedMaxPrice,
      latestPrice: convertedLatestPrice,
      avgPrice: convertedAvgPrice,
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
    const aValue = a[sortBy];
    const bValue = b[sortBy];
    return (
      ((typeof aValue === 'number' ? aValue : 0) -
        (typeof bValue === 'number' ? bValue : 0)) *
      dir
    );
  });

  const vendorSet = new Set<string>();
  const matSet = new Set<string>();
  let totalQty = 0;
  let totalTaxExcludedAmount = 0;
  let totalTaxIncludedAmount = 0;
  let highVarianceCount = 0;
  let fxMissingCount = 0;
  for (const r of rows) {
    vendorSet.add(r.vendorCode);
    matSet.add(r.materialCode);
    totalQty += r.qty;
    totalTaxExcludedAmount += r.convertedTaxExcludedAmount;
    totalTaxIncludedAmount += r.convertedTaxIncludedAmount;
    fxMissingCount += r.fxMissingCount;
    if (r.variancePct >= 10) highVarianceCount += 1;
  }

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const pagedRows = options?.exportAll
    ? rows
    : rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    sourceUnit: resolveDataSourceUnit(sourceUnit),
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
      fxMissingCount,
    },
    page,
    pageSize,
    total,
    totalPages,
    rows: pagedRows,
  };
}

function toOrderLine(line: NormalizedPriceLine): SupplierPriceOrderLine {
  return {
    recordId: line.recordId,
    rowUid: line.rowUid,
    docId: line.docId,
    lineId: line.lineId,
    docCode: line.docCode,
    docDate: line.docDate,
    projectCode: line.projectCode,
    vendorCode: line.vendorCode,
    vendorName: line.vendorName,
    materialCode: line.materialCode,
    materialName: line.materialName,
    qty: line.qty,
    taxRate: line.taxRate,
    originalCurrency: line.originalCurrency,
    baseCurrency: line.baseCurrency,
    exchangeRate: line.exchangeRate,
    exchangeRateDate: line.exchangeRateDate,
    exchangeRateType: line.exchangeRateType,
    fxRateSource: line.fxRateSource,
    fxMissing: line.fxMissing,
    originalUnitPriceExTax: line.originalUnitPriceExTax,
    originalUnitPriceIncTax: line.originalUnitPriceIncTax,
    originalAmountExTax: line.originalAmountExTax,
    originalAmountIncTax: line.originalAmountIncTax,
    convertedUnitPriceExTax: line.convertedUnitPriceExTax,
    convertedUnitPriceIncTax: line.convertedUnitPriceIncTax,
    convertedAmountExTax: line.convertedAmountExTax,
    convertedAmountIncTax: line.convertedAmountIncTax,
    currency: line.originalCurrency,
    unitPriceExTax: line.convertedUnitPriceExTax,
    unitPriceIncTax: line.convertedUnitPriceIncTax,
    amountExTax: line.convertedAmountExTax,
    amountIncTax: line.convertedAmountIncTax,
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
  const sourceUnit: SourceUnit = input.sourceUnit ?? 'scm_purchase_order';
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
        (!targetCurr || l.originalCurrency.toUpperCase() === targetCurr),
    )
    .sort((a, b) => b.sortDate.localeCompare(a.sortDate))
    .slice(0, 200)
    .map(toOrderLine);

  interface PeerAcc {
    vendorCode: string;
    vendorName: string;
    originalCurrency: string;
    baseCurrency: string;
    qty: number;
    convertedQty: number;
    originalAmountForMode: number;
    convertedAmountForMode: number;
    originalMinPrice: number | null;
    originalMaxPrice: number | null;
    originalLatestPrice: number;
    convertedMinPrice: number | null;
    convertedMaxPrice: number | null;
    convertedLatestPrice: number | null;
    latestSortDate: string;
    latestDocDate: string;
    rateMin: number | null;
    rateMax: number | null;
    rateSum: number;
    rateCount: number;
    weightedRateSum: number;
    weightedRateWeight: number;
    latestExchangeRate: number | null;
    orderCount: number;
  }

  const peerMap = new Map<string, PeerAcc>();
  for (const l of sameMatLines) {
    const key = `${l.vendorCode}||${l.originalCurrency}`;
    let p = peerMap.get(key);
    if (!p) {
      p = {
        vendorCode: l.vendorCode,
        vendorName: l.vendorName,
        originalCurrency: l.originalCurrency,
        baseCurrency: l.baseCurrency,
        qty: 0,
        convertedQty: 0,
        originalAmountForMode: 0,
        convertedAmountForMode: 0,
        originalMinPrice: null,
        originalMaxPrice: null,
        originalLatestPrice: 0,
        convertedMinPrice: null,
        convertedMaxPrice: null,
        convertedLatestPrice: null,
        latestSortDate: '',
        latestDocDate: l.docDate,
        rateMin: null,
        rateMax: null,
        rateSum: 0,
        rateCount: 0,
        weightedRateSum: 0,
        weightedRateWeight: 0,
        latestExchangeRate: null,
        orderCount: 0,
      };
      peerMap.set(key, p);
    }
    const originalPrice =
      priceMode === 'tax_excluded'
        ? l.originalUnitPriceExTax
        : l.originalUnitPriceIncTax;
    const convertedPrice =
      priceMode === 'tax_excluded'
        ? l.convertedUnitPriceExTax
        : l.convertedUnitPriceIncTax;
    const originalAmountForMode =
      priceMode === 'tax_excluded'
        ? l.originalAmountExTax
        : l.originalAmountIncTax;
    const convertedAmountForMode =
      priceMode === 'tax_excluded'
        ? l.convertedAmountExTax
        : l.convertedAmountIncTax;
    p.qty += l.qty;
    p.originalAmountForMode += originalAmountForMode;
    if (p.originalMinPrice === null || originalPrice < p.originalMinPrice) {
      p.originalMinPrice = originalPrice;
    }
    if (p.originalMaxPrice === null || originalPrice > p.originalMaxPrice) {
      p.originalMaxPrice = originalPrice;
    }
    const isLatest = !p.latestSortDate || l.sortDate >= p.latestSortDate;
    if (isLatest) {
      p.latestSortDate = l.sortDate;
      p.latestDocDate = l.docDate;
      p.originalLatestPrice = originalPrice;
      p.latestExchangeRate = l.exchangeRate;
    }
    if (convertedPrice !== null) {
      if (
        p.convertedMinPrice === null ||
        convertedPrice < p.convertedMinPrice
      ) {
        p.convertedMinPrice = convertedPrice;
      }
      if (
        p.convertedMaxPrice === null ||
        convertedPrice > p.convertedMaxPrice
      ) {
        p.convertedMaxPrice = convertedPrice;
      }
      if (p.convertedLatestPrice === null || isLatest) {
        p.convertedLatestPrice = convertedPrice;
      }
      p.convertedQty += l.qty;
    }
    if (convertedAmountForMode !== null) {
      p.convertedAmountForMode += convertedAmountForMode;
    }
    if (l.exchangeRate !== null && l.exchangeRate > 0) {
      const rate = l.exchangeRate;
      if (p.rateMin === null || rate < p.rateMin) p.rateMin = rate;
      if (p.rateMax === null || rate > p.rateMax) p.rateMax = rate;
      p.rateSum += rate;
      p.rateCount += 1;
      const weight = Math.max(0, l.convertedAmountIncTax ?? 0);
      if (weight > 0) {
        p.weightedRateSum += rate * weight;
        p.weightedRateWeight += weight;
      }
    }
    p.orderCount += 1;
  }

  const peerVendors = [...peerMap.values()]
    .map((p) => {
      const originalAvgPrice =
        p.qty > 0 ? round4(p.originalAmountForMode / p.qty) : 0;
      const convertedAvgPrice =
        p.convertedQty > 0
          ? round4(p.convertedAmountForMode / p.convertedQty)
          : null;
      const exchangeRateAvg =
        p.rateCount > 0
          ? round4(
              p.weightedRateWeight > 0
                ? p.weightedRateSum / p.weightedRateWeight
                : p.rateSum / p.rateCount,
            )
          : null;
      return {
        vendorCode: p.vendorCode,
        vendorName: p.vendorName,
        originalCurrency: p.originalCurrency,
        baseCurrency: p.baseCurrency,
        exchangeRateMin: p.rateMin === null ? null : round4(p.rateMin),
        exchangeRateMax: p.rateMax === null ? null : round4(p.rateMax),
        exchangeRateAvg,
        latestExchangeRate:
          p.latestExchangeRate === null ? null : round4(p.latestExchangeRate),
        qty: round4(p.qty),
        originalMinPrice: round4(p.originalMinPrice ?? 0),
        originalMaxPrice: round4(p.originalMaxPrice ?? 0),
        originalLatestPrice: round4(p.originalLatestPrice),
        originalAvgPrice,
        convertedMinPrice:
          p.convertedMinPrice === null ? null : round4(p.convertedMinPrice),
        convertedMaxPrice:
          p.convertedMaxPrice === null ? null : round4(p.convertedMaxPrice),
        convertedLatestPrice:
          p.convertedLatestPrice === null
            ? null
            : round4(p.convertedLatestPrice),
        convertedAvgPrice,
        latestDocDate: p.latestDocDate,
        orderCount: p.orderCount,
        isCurrentVendor:
          p.vendorCode === targetVendor &&
          (!targetCurr || p.originalCurrency.toUpperCase() === targetCurr),
        currency: p.originalCurrency,
        minPrice:
          p.convertedMinPrice === null ? null : round4(p.convertedMinPrice),
        maxPrice:
          p.convertedMaxPrice === null ? null : round4(p.convertedMaxPrice),
        latestPrice:
          p.convertedLatestPrice === null
            ? null
            : round4(p.convertedLatestPrice),
        avgPrice: convertedAvgPrice,
      };
    })
    .sort((a, b) => (a.convertedAvgPrice ?? 0) - (b.convertedAvgPrice ?? 0));

  return {
    sourceUnit: resolveDataSourceUnit(sourceUnit),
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
  const fields = resolveExportFields('summary', options?.fields);
  const result = await getSupplierPurchasePriceAnalysis(database, {
    ...options,
    exportAll: true,
  });
  const lines = [fields.map((f) => csvEscape(f.zhLabel)).join(',')];
  for (const row of result.rows) {
    const record = row as unknown as Record<string, unknown>;
    lines.push(
      fields.map((f) => csvEscape(formatCsvValue(record[f.key]))).join(','),
    );
  }
  return {
    filename: `supplier-purchase-prices-${result.priceMode}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: `﻿${lines.join('\r\n')}`,
    count: result.rows.length,
    fields: fields.map((f) => f.key),
  };
}

export async function exportSupplierPriceDrilldownCsv(
  database: DatabaseManager,
  input: Parameters<typeof getSupplierPriceDrilldown>[1] & {
    readonly fields?: string;
  },
) {
  const fields = resolveExportFields('drilldown', input.fields);
  const result = await getSupplierPriceDrilldown(database, input);
  const lines = [fields.map((f) => csvEscape(f.zhLabel)).join(',')];
  for (const order of result.orders) {
    const record = order as unknown as Record<string, unknown>;
    lines.push(
      fields.map((f) => csvEscape(formatCsvValue(record[f.key]))).join(','),
    );
  }
  return {
    filename: `supplier-purchase-prices-drilldown-${result.priceMode}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: `﻿${lines.join('\r\n')}`,
    count: result.orders.length,
    fields: fields.map((f) => f.key),
  };
}

function convertedTraceValue(key: string, line: NormalizedPriceLine): unknown {
  switch (key) {
    case 'originalCurrency':
      return line.baseCurrency;
    case 'originalUnitPriceExTax':
      return line.convertedUnitPriceExTax;
    case 'originalUnitPriceIncTax':
      return line.convertedUnitPriceIncTax;
    case 'originalAmountExTax':
      return line.convertedAmountExTax;
    case 'originalAmountIncTax':
      return line.convertedAmountIncTax;
    default:
      return null;
  }
}

function isSupportedDataSourceUnit(
  value: string,
): value is PriceDataSourceUnit {
  return (
    value === 'scm_purchase_order' ||
    value === 'scm_pur_in' ||
    value === 'mfg_subcontract_order'
  );
}

export interface PriceLineTraceItem {
  readonly outputField: string;
  readonly zhLabel: string;
  readonly rawField: string;
  readonly rawValue: unknown;
  readonly normalizedValue: unknown;
  readonly convertedValue: unknown;
  readonly formula: string;
}

export async function getPriceLineTrace(
  database: DatabaseManager,
  recordId: string,
) {
  const recRepo = database
    .connection()
    .repository<SyncYsRecordRow>('syncYsRecords');
  const rows = await recRepo.findMany({
    filter: { id: recordId },
    limit: 1,
  });
  const row = rows[0];
  if (!row || !isSupportedDataSourceUnit(row.unitKey)) return null;
  const unit = row.unitKey;
  const vendors = await loadVendorMaps(database);
  const line = normalizeRecordRow(unit, row, vendors);
  if (!line) return null;
  const raw = safeJsonParse(row.rawPayload);
  const definitions: readonly AnalyticsFieldDefinition[] = getFieldDefinitions(
    'drilldown',
  ).filter((field) => field.selectable);
  const lineRecord = line as unknown as Record<string, unknown>;

  const items: PriceLineTraceItem[] = definitions.map((definition) => {
    const mapping = definition.mapping[unit];
    let rawField = '';
    let rawValue: unknown = null;
    for (const ref of mapping.rawFields) {
      if (ref.startsWith('raw.')) {
        const field = ref.slice(4);
        const value = raw[field];
        if (
          Object.prototype.hasOwnProperty.call(raw, field) &&
          value !== null &&
          value !== undefined &&
          value !== ''
        ) {
          rawField = ref;
          rawValue = value;
          break;
        }
      } else if (ref.startsWith('sync.')) {
        const field = ref.slice(5);
        const value = (row as unknown as Record<string, unknown>)[field];
        if (value !== null && value !== undefined && value !== '') {
          rawField = ref;
          rawValue = value;
          break;
        }
      }
    }
    if (!rawField) {
      const firstConcrete = mapping.rawFields.find(
        (ref) => ref.startsWith('raw.') || ref.startsWith('sync.'),
      );
      rawField = mapping.deriveFrom
        ? `derived:${mapping.deriveFrom}`
        : (firstConcrete ?? '—');
    }
    return {
      outputField: definition.key,
      zhLabel: definition.zhLabel,
      rawField,
      rawValue,
      normalizedValue: lineRecord[definition.key] ?? null,
      convertedValue: convertedTraceValue(definition.key, line),
      formula: mapping.formula,
    };
  });

  return {
    record: {
      recordId: row.id,
      rowUid: row.rowUid,
      docId: line.docId,
      lineId: line.lineId,
      docCode: line.docCode,
      unitKey: row.unitKey,
      dataSourceUnit: unit,
      docDate: line.docDate,
    },
    items,
    excludedRawFields: EXCLUDED_RAW_FIELDS.map((field) => ({
      ...field,
      rawValue: raw[field.rawField] ?? null,
    })),
  };
}

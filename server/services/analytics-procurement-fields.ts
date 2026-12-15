import { ApiError } from '@nocobase/app-server/router';

export type PriceDataSourceUnit =
  'scm_purchase_order' | 'scm_pur_in' | 'mfg_subcontract_order';

export type PriceSourceUnit =
  | 'scm_purchase_order'
  | 'scm_purchase_in'
  | 'mfg_subcontract_order'
  | 'scm_pur_in';

export type AnalyticsFieldScope = 'summary' | 'drilldown';
export type AnalyticsFieldGroup =
  'dimension' | 'fx' | 'original' | 'converted' | 'stats' | 'trace';
export type AnalyticsFieldDataType = 'string' | 'number' | 'date' | 'boolean';

export interface AnalyticsFieldSourceMapping {
  readonly rawFields: readonly string[];
  readonly deriveFrom?: string;
  readonly formula: string;
}

export interface AnalyticsFieldDefinition {
  readonly key: string;
  readonly zhLabel: string;
  readonly enLabel: string;
  readonly group: AnalyticsFieldGroup;
  readonly dataType: AnalyticsFieldDataType;
  readonly selectable: boolean;
  readonly defaultSelected: boolean;
  readonly aliasOf?: string;
  readonly mapping: Readonly<
    Record<PriceDataSourceUnit, AnalyticsFieldSourceMapping>
  >;
}

export interface AnalyticsExcludedRawField {
  readonly rawField: string;
  readonly zhLabel: string;
  readonly reason: string;
}

export const PRICE_DATA_SOURCE_UNITS: readonly PriceDataSourceUnit[] = [
  'scm_purchase_order',
  'scm_pur_in',
  'mfg_subcontract_order',
];

export const EXCLUDED_RAW_FIELDS: readonly AnalyticsExcludedRawField[] = [
  {
    rawField: 'moneysum',
    zhLabel: '表头原币含税合计',
    reason: '单据表头级合计字段，不得作为行金额；行原币含税金额取 listOriSum',
  },
  {
    rawField: 'oriSum',
    zhLabel: '表头原币合计',
    reason: '单据表头级字段，不得作为行金额',
  },
  {
    rawField: 'oriTax',
    zhLabel: '表头原币税额',
    reason: '单据表头级税额；行税额取 listOriTax',
  },
  {
    rawField: 'natTax',
    zhLabel: '表头本位币税额',
    reason:
      '单据表头级税额；行折算金额取 purchaseOrders_natMoney / purchaseOrders_natSum',
  },
  {
    rawField: 'currency',
    zhLabel: '币种ID',
    reason: 'YS 内部币种 ID，不可读；原始币种取 currency_code',
  },
  {
    rawField: 'natCurrency',
    zhLabel: '本位币种ID',
    reason: 'YS 内部币种 ID；本位币取 natCurrency_code',
  },
  {
    rawField: 'exchRateType',
    zhLabel: '汇率类型ID',
    reason: 'YS 内部汇率类型 ID；汇率类型名称取 exchRateType_name',
  },
];

const PURCHASE_ORDER_ALIASES: Record<string, readonly string[]> = {
  recordId: ['sync.id'],
  rowUid: ['sync.rowUid'],
  docId: ['sync.docId', 'raw.id'],
  lineId: ['sync.lineId', 'raw.purchaseOrders_id', 'raw.detailId', 'raw.id'],
  docCode: ['sync.docCode', 'raw.code'],
  docDate: [
    'raw.auditTime',
    'raw.auditDate',
    'raw.vouchdate',
    'raw.createTime',
    'sync.docDate',
  ],
  projectCode: [
    'sync.projectCode',
    'raw.purchaseOrders_project_code',
    'raw.project_code',
    'raw.projectCode',
  ],
  vendorCode: [
    'raw.vendor_code',
    'raw.vendorCode',
    'master_vendor.code(by partnerName)',
  ],
  vendorName: ['raw.vendor_name', 'raw.vendorName', 'sync.partnerName'],
  materialCode: [
    'raw.product_cCode',
    'raw.productsku_cCode',
    'raw.productCode',
    'sync.materialCode',
  ],
  materialName: [
    'raw.product_cName',
    'raw.productsku_cName',
    'raw.productName',
    'sync.materialName',
  ],
  qty: ['raw.purchaseOrders_priceQty', 'raw.priceQty', 'raw.qty', 'sync.qty'],
  taxRate: ['raw.taxRate', 'raw.listTaxRate'],
  originalCurrency: ['raw.currency_code', 'raw.currency_name', 'raw.currency'],
  baseCurrency: ['raw.natCurrency_code', 'raw.natCurrency_name'],
  exchangeRate: ['raw.exchRate'],
  exchangeRateDate: ['raw.exchRateDate'],
  exchangeRateType: ['raw.exchRateType_name', 'raw.exchRateType'],
  originalUnitPriceExTax: ['raw.oriUnitPrice'],
  originalUnitPriceIncTax: ['raw.oriTaxUnitPrice'],
  originalAmountExTax: ['raw.listOriSum', 'raw.listOriTax'],
  originalAmountIncTax: ['raw.listOriSum'],
  convertedUnitPriceExTax: [
    'raw.purchaseOrders_natUnitPrice',
    'raw.natUnitPrice',
  ],
  convertedUnitPriceIncTax: [
    'raw.purchaseOrders_natTaxUnitPrice',
    'raw.natTaxUnitPrice',
  ],
  convertedAmountExTax: ['raw.purchaseOrders_natMoney', 'raw.natMoney'],
  convertedAmountIncTax: ['raw.purchaseOrders_natSum', 'raw.natSum'],
};

const PURCHASE_IN_ALIASES: Record<string, readonly string[]> = {
  ...PURCHASE_ORDER_ALIASES,
  lineId: ['sync.lineId', 'raw.purInRecord_id', 'raw.detailId', 'raw.id'],
  materialCode: [
    'raw.product_cCode',
    'raw.productsku_cCode',
    'raw.productCode',
    'raw.materialCode',
    'sync.materialCode',
  ],
  materialName: [
    'raw.product_cName',
    'raw.productsku_cName',
    'raw.productName',
    'raw.materialName',
    'sync.materialName',
  ],
  projectCode: [
    'sync.projectCode',
    'raw.purInRecord_project_code',
    'raw.purchaseOrders_project_code',
    'raw.project_code',
  ],
};

const SUBCONTRACT_ALIASES: Record<string, readonly string[]> = {
  recordId: ['sync.id'],
  rowUid: ['sync.rowUid'],
  docId: ['sync.docId', 'raw.id'],
  lineId: ['sync.lineId', 'raw.orderProduct_id', 'raw.id'],
  docCode: ['sync.docCode', 'raw.code'],
  docDate: [
    'raw.auditTime',
    'raw.auditDate',
    'raw.vouchdate',
    'raw.createTime',
    'sync.docDate',
  ],
  projectCode: [
    'sync.projectCode',
    'raw.OrderProduct_projectCode',
    'raw.project_code',
  ],
  vendorCode: [
    'raw.vendor_code',
    'raw.vendorCode',
    'master_vendor.code(by partnerName)',
  ],
  vendorName: ['raw.vendor_name', 'raw.vendorName', 'sync.partnerName'],
  materialCode: [
    'raw.product_cCode',
    'raw.productsku_cCode',
    'raw.productCode',
    'raw.OrderProduct_productCode',
    'sync.materialCode',
  ],
  materialName: [
    'raw.product_cName',
    'raw.productsku_cName',
    'raw.productName',
    'raw.OrderProduct_productName',
    'sync.materialName',
  ],
  qty: [
    'raw.orderSubcontractProduct_priceQty',
    'raw.priceQty',
    'raw.qty',
    'sync.qty',
  ],
  taxRate: [
    'raw.orderSubcontractProduct_taxRate',
    'raw.taxRate',
    'raw.listTaxRate',
  ],
  originalCurrency: ['raw.currency_code', 'raw.currency_name', 'raw.currency'],
  baseCurrency: [
    'raw.natCurrency_code',
    'raw.natCurrency_name',
    'raw.orderSubcontract_tcIdName',
  ],
  exchangeRate: ['raw.exchRate', 'raw.orderDefineCharacter__TR65'],
  exchangeRateDate: ['raw.exchRateDate'],
  exchangeRateType: ['raw.exchRateType_name', 'raw.exchRateType'],
  originalUnitPriceExTax: [
    'raw.orderSubcontractProduct_oriUnitPrice',
    'raw.oriUnitPrice',
  ],
  originalUnitPriceIncTax: [
    'raw.orderSubcontractProduct_oriTaxUnitPrice',
    'raw.oriTaxUnitPrice',
  ],
  originalAmountExTax: [
    'raw.orderSubcontractProduct_oriSum',
    'raw.orderSubcontractProduct_oriTax',
    'raw.orderSubcontractProduct_oriMoney',
    'raw.listOriSum',
  ],
  originalAmountIncTax: [
    'raw.orderSubcontractProduct_oriSum',
    'raw.listOriSum',
  ],
  convertedUnitPriceExTax: [
    'raw.orderSubcontractProduct_natUnitPrice',
    'raw.natUnitPrice',
  ],
  convertedUnitPriceIncTax: [
    'raw.orderSubcontractProduct_natTaxUnitPrice',
    'raw.natTaxUnitPrice',
  ],
  convertedAmountExTax: [
    'raw.orderSubcontractProduct_natMoney',
    'raw.purchaseOrders_natMoney',
    'raw.natMoney',
  ],
  convertedAmountIncTax: [
    'raw.orderSubcontractProduct_natSum',
    'raw.purchaseOrders_natSum',
    'raw.natSum',
  ],
};

export const RAW_FIELD_ALIASES: Readonly<
  Record<PriceDataSourceUnit, Record<string, readonly string[]>>
> = {
  scm_purchase_order: PURCHASE_ORDER_ALIASES,
  scm_pur_in: PURCHASE_IN_ALIASES,
  mfg_subcontract_order: SUBCONTRACT_ALIASES,
};

export function getRawFieldAliases(
  unit: PriceDataSourceUnit,
  key: string,
): readonly string[] {
  return RAW_FIELD_ALIASES[unit][key] ?? [];
}

export function resolvePriceSourceUnit(raw: unknown): PriceSourceUnit {
  if (
    raw === 'scm_purchase_order' ||
    raw === 'scm_purchase_in' ||
    raw === 'mfg_subcontract_order' ||
    raw === 'scm_pur_in'
  ) {
    return raw;
  }
  return 'scm_purchase_order';
}

export function resolveDataSourceUnit(
  unit: PriceSourceUnit,
): PriceDataSourceUnit {
  if (unit === 'scm_pur_in' || unit === 'scm_purchase_in') {
    return 'scm_pur_in';
  }
  if (unit === 'mfg_subcontract_order') {
    return 'mfg_subcontract_order';
  }
  return 'scm_purchase_order';
}

function buildLineMapping(
  key: string,
  formula: string,
  deriveFrom?: string,
): Record<PriceDataSourceUnit, AnalyticsFieldSourceMapping> {
  const result = {} as Record<PriceDataSourceUnit, AnalyticsFieldSourceMapping>;
  for (const unit of PRICE_DATA_SOURCE_UNITS) {
    result[unit] = {
      rawFields: RAW_FIELD_ALIASES[unit][key] ?? [],
      ...(deriveFrom ? { deriveFrom } : {}),
      formula,
    };
  }
  return result;
}

interface LineFieldSpec {
  readonly key: string;
  readonly zhLabel: string;
  readonly enLabel: string;
  readonly group: AnalyticsFieldGroup;
  readonly dataType: AnalyticsFieldDataType;
  readonly formula: string;
  readonly deriveFrom?: string;
}

const LINE_FIELD_SPECS: readonly LineFieldSpec[] = [
  {
    key: 'docCode',
    zhLabel: '单据编号',
    enLabel: 'Document No.',
    group: 'dimension',
    dataType: 'string',
    formula: 'syncYsRecords.docCode，缺失回退 raw.code',
  },
  {
    key: 'docDate',
    zhLabel: '单据日期',
    enLabel: 'Document Date',
    group: 'dimension',
    dataType: 'date',
    formula:
      'raw.auditTime / auditDate / vouchdate / createTime / sync.docDate 取前 10 位',
  },
  {
    key: 'docId',
    zhLabel: 'YS 单据 ID',
    enLabel: 'YS Document ID',
    group: 'trace',
    dataType: 'string',
    formula: 'sync.docId，缺失回退 raw 单据 ID',
  },
  {
    key: 'lineId',
    zhLabel: 'YS 行 ID',
    enLabel: 'YS Line ID',
    group: 'trace',
    dataType: 'string',
    formula: 'sync.lineId，缺失回退 raw 行 ID',
  },
  {
    key: 'recordId',
    zhLabel: '镜像记录主键',
    enLabel: 'Source Record ID',
    group: 'trace',
    dataType: 'string',
    formula: 'syncYsRecords.id 直取（溯源锚点）',
  },
  {
    key: 'rowUid',
    zhLabel: '镜像行唯一键',
    enLabel: 'Source Row UID',
    group: 'trace',
    dataType: 'string',
    formula: 'syncYsRecords.rowUid 直取',
  },
  {
    key: 'projectCode',
    zhLabel: '项目编码',
    enLabel: 'Project Code',
    group: 'dimension',
    dataType: 'string',
    formula: 'sync.projectCode，缺失回退 raw 项目编码',
  },
  {
    key: 'vendorCode',
    zhLabel: '供应商编码',
    enLabel: 'Vendor Code',
    group: 'dimension',
    dataType: 'string',
    formula:
      'raw.vendor_code，缺失按 partnerName 反查 master_vendor.code，仍缺失记 UNKNOWN',
  },
  {
    key: 'vendorName',
    zhLabel: '供应商名称',
    enLabel: 'Vendor Name',
    group: 'dimension',
    dataType: 'string',
    formula:
      'raw.vendor_name / sync.partnerName，缺失按 vendorCode 反查 master_vendor.name',
  },
  {
    key: 'materialCode',
    zhLabel: '物料编码',
    enLabel: 'Material Code',
    group: 'dimension',
    dataType: 'string',
    formula: 'raw.product_cCode 等物料编码字段，缺失回退 sync.materialCode',
  },
  {
    key: 'materialName',
    zhLabel: '物料名称',
    enLabel: 'Material Name',
    group: 'dimension',
    dataType: 'string',
    formula:
      'raw.product_cName 等物料名称字段，缺失回退 sync.materialName / materialCode',
  },
  {
    key: 'qty',
    zhLabel: '计价数量',
    enLabel: 'Pricing Qty',
    group: 'dimension',
    dataType: 'number',
    formula: 'raw 计价数量字段优先，缺失回退 sync.qty；保留 4 位',
  },
  {
    key: 'taxRate',
    zhLabel: '税率(%)',
    enLabel: 'Tax Rate (%)',
    group: 'dimension',
    dataType: 'number',
    formula: 'raw.taxRate / 行税率字段；缺失默认 13',
  },
  {
    key: 'originalCurrency',
    zhLabel: '原始币种',
    enLabel: 'Original Currency',
    group: 'fx',
    dataType: 'string',
    formula: 'raw.currency_code / currency_name / currency；缺失默认 CNY',
  },
  {
    key: 'baseCurrency',
    zhLabel: '本位币种',
    enLabel: 'Base Currency',
    group: 'fx',
    dataType: 'string',
    formula: 'raw.natCurrency_code / natCurrency_name；缺失默认 CNY',
  },
  {
    key: 'exchangeRate',
    zhLabel: '当时汇率',
    enLabel: 'Exchange Rate',
    group: 'fx',
    dataType: 'number',
    formula:
      '原始币种=本位币取 1；外币优先 raw.exchRate；缺失时由本币/原币单价或金额推导，仍缺失则 null 不伪造',
  },
  {
    key: 'exchangeRateDate',
    zhLabel: '汇率日期',
    enLabel: 'FX Rate Date',
    group: 'fx',
    dataType: 'date',
    formula: 'raw.exchRateDate 取前 10 位',
  },
  {
    key: 'exchangeRateType',
    zhLabel: '汇率类型',
    enLabel: 'FX Rate Type',
    group: 'fx',
    dataType: 'string',
    formula: 'raw.exchRateType_name，缺失回退 raw.exchRateType',
  },
  {
    key: 'fxRateSource',
    zhLabel: '汇率来源',
    enLabel: 'FX Rate Source',
    group: 'fx',
    dataType: 'string',
    formula:
      'base=同币种固定 1；raw=单据 exchRate；derived=由原币/本位币金额或单价推导；missing=汇率缺失',
    deriveFrom: 'exchangeRate',
  },
  {
    key: 'fxMissing',
    zhLabel: '汇率缺失标记',
    enLabel: 'FX Missing',
    group: 'fx',
    dataType: 'boolean',
    formula: '外币行 exchangeRate 为空时为 true（不伪造汇率）',
    deriveFrom: 'exchangeRate',
  },
  {
    key: 'originalUnitPriceExTax',
    zhLabel: '原币无税单价',
    enLabel: 'Original Unit Price (Excl. Tax)',
    group: 'original',
    dataType: 'number',
    formula:
      'raw.oriUnitPrice；缺失由原币含税单价/(1+税率) 或 原币含税行金额/数量 推导',
  },
  {
    key: 'originalUnitPriceIncTax',
    zhLabel: '原币含税单价',
    enLabel: 'Original Unit Price (Incl. Tax)',
    group: 'original',
    dataType: 'number',
    formula:
      'raw.oriTaxUnitPrice；缺失由原币无税单价×(1+税率) 或 原币含税行金额/数量 推导',
  },
  {
    key: 'originalAmountExTax',
    zhLabel: '原币无税金额',
    enLabel: 'Original Amount (Excl. Tax)',
    group: 'original',
    dataType: 'number',
    formula:
      'raw.listOriSum - raw.listOriTax（委外取 oriSum - oriTax）；缺失按 数量×原币无税单价',
  },
  {
    key: 'originalAmountIncTax',
    zhLabel: '原币含税金额',
    enLabel: 'Original Amount (Incl. Tax)',
    group: 'original',
    dataType: 'number',
    formula: 'raw.listOriSum（委外取 oriSum）；缺失按 数量×原币含税单价',
  },
  {
    key: 'convertedUnitPriceExTax',
    zhLabel: '折算本位币无税单价',
    enLabel: 'Converted Unit Price (Excl. Tax)',
    group: 'converted',
    dataType: 'number',
    formula:
      'raw.purchaseOrders_natUnitPrice / natUnitPrice（委外 natUnitPrice）；缺失按 原币无税单价×汇率',
  },
  {
    key: 'convertedUnitPriceIncTax',
    zhLabel: '折算本位币含税单价',
    enLabel: 'Converted Unit Price (Incl. Tax)',
    group: 'converted',
    dataType: 'number',
    formula:
      'raw.purchaseOrders_natTaxUnitPrice / natTaxUnitPrice（委外 natTaxUnitPrice）；缺失按 原币含税单价×汇率',
  },
  {
    key: 'convertedAmountExTax',
    zhLabel: '折算本位币无税金额',
    enLabel: 'Converted Amount (Excl. Tax)',
    group: 'converted',
    dataType: 'number',
    formula:
      'raw.purchaseOrders_natMoney / natMoney（委外 natMoney）；缺失按 原币无税金额×汇率；汇率缺失为 null',
  },
  {
    key: 'convertedAmountIncTax',
    zhLabel: '折算本位币含税金额',
    enLabel: 'Converted Amount (Incl. Tax)',
    group: 'converted',
    dataType: 'number',
    formula:
      'raw.purchaseOrders_natSum / natSum（委外 natSum）；缺失按 原币含税金额×汇率；汇率缺失为 null',
  },
];

const DRILLDOWN_FIELD_SPECS = LINE_FIELD_SPECS;

const LINE_FIELD_MAP = new Map<string, AnalyticsFieldDefinition>();
for (const spec of LINE_FIELD_SPECS) {
  LINE_FIELD_MAP.set(spec.key, {
    key: spec.key,
    zhLabel: spec.zhLabel,
    enLabel: spec.enLabel,
    group: spec.group,
    dataType: spec.dataType,
    selectable: true,
    defaultSelected: true,
    mapping: buildLineMapping(spec.key, spec.formula, spec.deriveFrom),
  });
}

const DRILLDOWN_FIELDS: readonly AnalyticsFieldDefinition[] = [
  ...DRILLDOWN_FIELD_SPECS.map((spec) => LINE_FIELD_MAP.get(spec.key)!),
  ...(
    [
      ['currency', 'originalCurrency', '币种（兼容字段）', 'Currency (legacy)'],
      [
        'unitPriceExTax',
        'convertedUnitPriceExTax',
        '无税单价（折算兼容字段）',
        'Unit Price Excl. Tax (converted legacy)',
      ],
      [
        'unitPriceIncTax',
        'convertedUnitPriceIncTax',
        '含税单价（折算兼容字段）',
        'Unit Price Incl. Tax (converted legacy)',
      ],
      [
        'amountExTax',
        'convertedAmountExTax',
        '无税金额（折算兼容字段）',
        'Amount Excl. Tax (converted legacy)',
      ],
      [
        'amountIncTax',
        'convertedAmountIncTax',
        '含税金额（折算兼容字段）',
        'Amount Incl. Tax (converted legacy)',
      ],
    ] as const
  ).map(([key, aliasOf, zhLabel, enLabel]) => {
    const source = LINE_FIELD_MAP.get(aliasOf)!;
    return {
      key,
      zhLabel,
      enLabel,
      group: 'converted' as const,
      dataType: 'number' as const,
      selectable: false,
      defaultSelected: false,
      aliasOf,
      mapping: source.mapping,
    };
  }),
];

interface SummaryFieldSpec {
  readonly key: string;
  readonly zhLabel: string;
  readonly enLabel: string;
  readonly group: AnalyticsFieldGroup;
  readonly dataType: AnalyticsFieldDataType;
  readonly sourceKeys: readonly string[];
  readonly formula: string;
  readonly deriveFrom?: string;
}

function unionAliases(
  unit: PriceDataSourceUnit,
  keys: readonly string[],
): readonly string[] {
  const seen = new Set<string>();
  for (const key of keys) {
    for (const alias of RAW_FIELD_ALIASES[unit][key] ?? []) {
      seen.add(alias);
    }
  }
  return [...seen];
}

function buildSummaryMapping(
  spec: Pick<SummaryFieldSpec, 'sourceKeys' | 'formula' | 'deriveFrom'>,
): Record<PriceDataSourceUnit, AnalyticsFieldSourceMapping> {
  const result = {} as Record<PriceDataSourceUnit, AnalyticsFieldSourceMapping>;
  for (const unit of PRICE_DATA_SOURCE_UNITS) {
    const rawFields = unionAliases(unit, spec.sourceKeys);
    result[unit] = {
      rawFields,
      ...(spec.deriveFrom ? { deriveFrom: spec.deriveFrom } : {}),
      formula: spec.formula,
    };
  }
  return result;
}

const SUMMARY_FIELD_SPECS: readonly SummaryFieldSpec[] = [
  {
    key: 'vendorCode',
    zhLabel: '供应商编码',
    enLabel: 'Vendor Code',
    group: 'dimension',
    dataType: 'string',
    sourceKeys: ['vendorCode'],
    formula:
      '分组维度：供应商编码（vendorCode × materialCode × originalCurrency）',
  },
  {
    key: 'vendorName',
    zhLabel: '供应商名称',
    enLabel: 'Vendor Name',
    group: 'dimension',
    dataType: 'string',
    sourceKeys: ['vendorName'],
    formula: '分组维度：供应商名称',
  },
  {
    key: 'materialCode',
    zhLabel: '物料编码',
    enLabel: 'Material Code',
    group: 'dimension',
    dataType: 'string',
    sourceKeys: ['materialCode'],
    formula: '分组维度：物料编码',
  },
  {
    key: 'materialName',
    zhLabel: '物料名称',
    enLabel: 'Material Name',
    group: 'dimension',
    dataType: 'string',
    sourceKeys: ['materialName'],
    formula: '分组维度：物料名称',
  },
  {
    key: 'originalCurrency',
    zhLabel: '原始币种',
    enLabel: 'Original Currency',
    group: 'fx',
    dataType: 'string',
    sourceKeys: ['originalCurrency'],
    formula: '分组维度：原始币种 raw.currency_code',
  },
  {
    key: 'baseCurrency',
    zhLabel: '本位币种',
    enLabel: 'Base Currency',
    group: 'fx',
    dataType: 'string',
    sourceKeys: ['baseCurrency'],
    formula: '组内本位币种（raw.natCurrency_code，默认 CNY）',
  },
  {
    key: 'exchangeRateMin',
    zhLabel: '最低汇率',
    enLabel: 'Min Exchange Rate',
    group: 'fx',
    dataType: 'number',
    sourceKeys: ['exchangeRate'],
    formula: '组内行级有效 exchangeRate 的最小值',
  },
  {
    key: 'exchangeRateMax',
    zhLabel: '最高汇率',
    enLabel: 'Max Exchange Rate',
    group: 'fx',
    dataType: 'number',
    sourceKeys: ['exchangeRate'],
    formula: '组内行级有效 exchangeRate 的最大值',
  },
  {
    key: 'exchangeRateAvg',
    zhLabel: '加权平均汇率',
    enLabel: 'Weighted Avg Exchange Rate',
    group: 'fx',
    dataType: 'number',
    sourceKeys: ['exchangeRate', 'convertedAmountIncTax'],
    formula:
      'Σ(exchangeRate×convertedAmountIncTax)/ΣconvertedAmountIncTax（折算金额为 0 时按行简单平均）',
  },
  {
    key: 'latestExchangeRate',
    zhLabel: '最新汇率',
    enLabel: 'Latest Exchange Rate',
    group: 'fx',
    dataType: 'number',
    sourceKeys: ['exchangeRate', 'docDate'],
    formula: '单据日期最新行的 exchangeRate',
  },
  {
    key: 'latestExchangeRateDate',
    zhLabel: '最新汇率日期',
    enLabel: 'Latest FX Rate Date',
    group: 'fx',
    dataType: 'date',
    sourceKeys: ['exchangeRateDate', 'docDate'],
    formula: '单据日期最新行的 exchangeRateDate',
  },
  {
    key: 'latestExchangeRateType',
    zhLabel: '最新汇率类型',
    enLabel: 'Latest FX Rate Type',
    group: 'fx',
    dataType: 'string',
    sourceKeys: ['exchangeRateType', 'docDate'],
    formula: '单据日期最新行的 exchangeRateType',
  },
  {
    key: 'fxMissingCount',
    zhLabel: '汇率缺失行数',
    enLabel: 'Missing FX Lines',
    group: 'stats',
    dataType: 'number',
    sourceKeys: ['exchangeRate'],
    formula: '组内 fxMissing=true 的行数（外币汇率缺失，不伪造折算）',
    deriveFrom: 'exchangeRate',
  },
  {
    key: 'qty',
    zhLabel: '计价数量',
    enLabel: 'Pricing Qty',
    group: 'dimension',
    dataType: 'number',
    sourceKeys: ['qty'],
    formula: 'SUM(行 qty)',
  },
  {
    key: 'originalTaxExcludedAmount',
    zhLabel: '原币无税金额',
    enLabel: 'Original Amount (Excl. Tax)',
    group: 'original',
    dataType: 'number',
    sourceKeys: ['originalAmountExTax'],
    formula: 'SUM(行 originalAmountExTax)',
  },
  {
    key: 'originalTaxIncludedAmount',
    zhLabel: '原币含税金额',
    enLabel: 'Original Amount (Incl. Tax)',
    group: 'original',
    dataType: 'number',
    sourceKeys: ['originalAmountIncTax'],
    formula: 'SUM(行 originalAmountIncTax)',
  },
  {
    key: 'originalMinPrice',
    zhLabel: '原币最低价(含税/无税随价格取值)',
    enLabel: 'Original Min Price',
    group: 'original',
    dataType: 'number',
    sourceKeys: ['originalUnitPriceExTax', 'originalUnitPriceIncTax'],
    formula: '按 priceMode 取行原币单价 MIN',
  },
  {
    key: 'originalMaxPrice',
    zhLabel: '原币最高价',
    enLabel: 'Original Max Price',
    group: 'original',
    dataType: 'number',
    sourceKeys: ['originalUnitPriceExTax', 'originalUnitPriceIncTax'],
    formula: '按 priceMode 取行原币单价 MAX',
  },
  {
    key: 'originalLatestPrice',
    zhLabel: '原币最新价',
    enLabel: 'Original Latest Price',
    group: 'original',
    dataType: 'number',
    sourceKeys: [
      'originalUnitPriceExTax',
      'originalUnitPriceIncTax',
      'docDate',
    ],
    formula: '按 priceMode 取单据日期最新行的原币单价',
  },
  {
    key: 'originalAvgPrice',
    zhLabel: '原币平均价',
    enLabel: 'Original Avg Price',
    group: 'original',
    dataType: 'number',
    sourceKeys: [
      'originalUnitPriceExTax',
      'originalUnitPriceIncTax',
      'originalAmountExTax',
    ],
    formula: 'Σ行原币金额(按 priceMode) / Σqty',
  },
  {
    key: 'originalVariancePct',
    zhLabel: '原币价差波动率(%)',
    enLabel: 'Original Variance (%)',
    group: 'original',
    dataType: 'number',
    sourceKeys: ['originalUnitPriceExTax', 'originalUnitPriceIncTax'],
    formula: '(原币最高价 - 原币最低价) / 原币最低价 × 100%',
  },
  {
    key: 'convertedTaxExcludedAmount',
    zhLabel: '折算无税金额',
    enLabel: 'Converted Amount (Excl. Tax)',
    group: 'converted',
    dataType: 'number',
    sourceKeys: ['convertedAmountExTax'],
    formula: 'SUM(行 convertedAmountExTax)（本位币 CNY；缺汇率行按 null 跳过）',
  },
  {
    key: 'convertedTaxIncludedAmount',
    zhLabel: '折算含税金额',
    enLabel: 'Converted Amount (Incl. Tax)',
    group: 'converted',
    dataType: 'number',
    sourceKeys: ['convertedAmountIncTax'],
    formula:
      'SUM(行 convertedAmountIncTax)（本位币 CNY；缺汇率行按 null 跳过）',
  },
  {
    key: 'convertedMinPrice',
    zhLabel: '折算最低价(含税/无税随价格取值)',
    enLabel: 'Converted Min Price',
    group: 'converted',
    dataType: 'number',
    sourceKeys: ['convertedUnitPriceExTax', 'convertedUnitPriceIncTax'],
    formula: '按 priceMode 取行折算单价 MIN（忽略缺失折算）',
  },
  {
    key: 'convertedMaxPrice',
    zhLabel: '折算最高价',
    enLabel: 'Converted Max Price',
    group: 'converted',
    dataType: 'number',
    sourceKeys: ['convertedUnitPriceExTax', 'convertedUnitPriceIncTax'],
    formula: '按 priceMode 取行折算单价 MAX（忽略缺失折算）',
  },
  {
    key: 'convertedLatestPrice',
    zhLabel: '折算最新价',
    enLabel: 'Converted Latest Price',
    group: 'converted',
    dataType: 'number',
    sourceKeys: [
      'convertedUnitPriceExTax',
      'convertedUnitPriceIncTax',
      'docDate',
    ],
    formula: '按 priceMode 取单据日期最新行的折算单价',
  },
  {
    key: 'convertedAvgPrice',
    zhLabel: '折算平均价',
    enLabel: 'Converted Avg Price',
    group: 'converted',
    dataType: 'number',
    sourceKeys: [
      'convertedUnitPriceExTax',
      'convertedUnitPriceIncTax',
      'convertedAmountExTax',
    ],
    formula: 'Σ行折算金额(按 priceMode) / Σ有折算值的行 qty',
  },
  {
    key: 'variancePct',
    zhLabel: '价差波动率(%)',
    enLabel: 'Variance (%)',
    group: 'stats',
    dataType: 'number',
    sourceKeys: ['convertedUnitPriceExTax', 'convertedUnitPriceIncTax'],
    formula: '(折算最高价 - 折算最低价) / 折算最低价 × 100%',
  },
  {
    key: 'orderCount',
    zhLabel: '单据行数',
    enLabel: 'Line Count',
    group: 'stats',
    dataType: 'number',
    sourceKeys: ['recordId'],
    formula: 'COUNT(组内原始记录行数)',
  },
  {
    key: 'latestDocDate',
    zhLabel: '最新单据日期',
    enLabel: 'Latest Document Date',
    group: 'stats',
    dataType: 'date',
    sourceKeys: ['docDate'],
    formula: 'MAX(行 docDate)',
  },
];

const SUMMARY_FIELD_MAP = new Map<string, AnalyticsFieldDefinition>();
for (const spec of SUMMARY_FIELD_SPECS) {
  SUMMARY_FIELD_MAP.set(spec.key, {
    key: spec.key,
    zhLabel: spec.zhLabel,
    enLabel: spec.enLabel,
    group: spec.group,
    dataType: spec.dataType,
    selectable: true,
    defaultSelected: true,
    mapping: buildSummaryMapping(spec),
  });
}

const SUMMARY_FIELDS: readonly AnalyticsFieldDefinition[] = [
  ...SUMMARY_FIELD_SPECS.map((spec) => SUMMARY_FIELD_MAP.get(spec.key)!),
  ...(
    [
      ['currency', 'originalCurrency', '币种（兼容字段）', 'Currency (legacy)'],
      [
        'taxExcludedAmount',
        'convertedTaxExcludedAmount',
        '无税金额（折算兼容字段）',
        'Tax Excluded Amount (converted legacy)',
      ],
      [
        'taxIncludedAmount',
        'convertedTaxIncludedAmount',
        '含税金额（折算兼容字段）',
        'Tax Included Amount (converted legacy)',
      ],
      [
        'minPrice',
        'convertedMinPrice',
        '最低价（折算兼容字段）',
        'Min Price (converted legacy)',
      ],
      [
        'maxPrice',
        'convertedMaxPrice',
        '最高价（折算兼容字段）',
        'Max Price (converted legacy)',
      ],
      [
        'latestPrice',
        'convertedLatestPrice',
        '最新价（折算兼容字段）',
        'Latest Price (converted legacy)',
      ],
      [
        'avgPrice',
        'convertedAvgPrice',
        '平均价（折算兼容字段）',
        'Avg Price (converted legacy)',
      ],
    ] as const
  ).map(([key, aliasOf, zhLabel, enLabel]) => {
    const source = SUMMARY_FIELD_MAP.get(aliasOf)!;
    return {
      key,
      zhLabel,
      enLabel,
      group: source.group,
      dataType: source.dataType,
      selectable: false,
      defaultSelected: false,
      aliasOf,
      mapping: source.mapping,
    };
  }),
];

export function getFieldDefinitions(
  scope: AnalyticsFieldScope,
): readonly AnalyticsFieldDefinition[] {
  return scope === 'drilldown' ? DRILLDOWN_FIELDS : SUMMARY_FIELDS;
}

export function getFieldDefinition(
  scope: AnalyticsFieldScope,
  key: string,
): AnalyticsFieldDefinition | undefined {
  const definitions = scope === 'drilldown' ? DRILLDOWN_FIELDS : SUMMARY_FIELDS;
  return definitions.find((field) => field.key === key);
}

export function getAnalyticsFieldCatalog(
  scope: AnalyticsFieldScope,
  sourceUnit: PriceDataSourceUnit,
): {
  sourceUnit: PriceDataSourceUnit;
  scope: AnalyticsFieldScope;
  fields: readonly AnalyticsFieldDefinition[];
  excludedRawFields: readonly AnalyticsExcludedRawField[];
} {
  const fields = getFieldDefinitions(scope).map((field) => ({
    ...field,
    scope,
  }));
  return {
    sourceUnit,
    scope,
    fields,
    excludedRawFields: EXCLUDED_RAW_FIELDS,
  };
}

export function resolveExportFields(
  scope: AnalyticsFieldScope,
  rawFields: string | undefined,
): readonly AnalyticsFieldDefinition[] {
  const definitions = getFieldDefinitions(scope);
  const selectable = definitions.filter((field) => field.selectable);
  const requested = (rawFields || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (requested.length === 0) {
    return selectable.filter((field) => field.defaultSelected);
  }
  const seen = new Set<string>();
  const resolved: AnalyticsFieldDefinition[] = [];
  for (const key of requested) {
    if (seen.has(key)) continue;
    const field = selectable.find((item) => item.key === key);
    if (!field) {
      throw new ApiError({
        status: 'INVALID_ARGUMENT',
        reason: 'ANALYTICS_UNKNOWN_EXPORT_FIELD',
        domain: 'analytics',
        message: `Unknown or non-selectable export field "${key}" for scope "${scope}".`,
      });
    }
    seen.add(key);
    resolved.push(field);
  }
  return resolved;
}

export function getLineFieldDefinitions(): readonly AnalyticsFieldDefinition[] {
  return LINE_FIELD_SPECS.map((spec) => LINE_FIELD_MAP.get(spec.key)!);
}

import {
  AlertTriangleIcon,
  ArrowUpDownIcon,
  BarChart3Icon,
  Building2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  FactoryIcon,
  LandmarkIcon,
  RefreshCwIcon,
  ScaleIcon,
  ShoppingCartIcon,
  TrendingUpIcon,
} from 'lucide-react';
import { useTranslation } from '@nocobase/i18n/client';
import { type ReactElement, useCallback, useMemo, useState } from 'react';
import { Outlet, useNavigate } from 'react-router';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { RouteChildPage } from '#components/route-child-page';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Checkbox } from '#components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { useListData } from '#hooks/use-list-data';

type AnalyticsDomainKey = 'procurement' | 'manufacturing' | 'sales' | 'finance';

interface SupplierPriceRow {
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

interface SupplierPriceResponse {
  readonly data: {
    readonly sourceUnit: string;
    readonly priceMode: 'tax_included' | 'tax_excluded';
    readonly currencies: readonly string[];
    readonly kpis: {
      readonly totalGroups: number;
      readonly uniqueVendors: number;
      readonly uniqueMaterials: number;
      readonly totalQty: number;
      readonly totalTaxExcludedAmount: number;
      readonly totalTaxIncludedAmount: number;
      readonly highVarianceCount: number;
      readonly fxMissingCount: number;
    };
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
    readonly rows: readonly SupplierPriceRow[];
  };
}

interface SupplierPriceOrderLine {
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
  readonly fxRateSource: 'base' | 'raw' | 'derived' | 'missing';
  readonly fxMissing: boolean;
  readonly originalUnitPriceExTax: number;
  readonly originalUnitPriceIncTax: number;
  readonly originalAmountExTax: number;
  readonly originalAmountIncTax: number;
  readonly convertedUnitPriceExTax: number | null;
  readonly convertedUnitPriceIncTax: number | null;
  readonly convertedAmountExTax: number | null;
  readonly convertedAmountIncTax: number | null;
  readonly currency: string;
  readonly unitPriceExTax: number | null;
  readonly unitPriceIncTax: number | null;
  readonly amountExTax: number | null;
  readonly amountIncTax: number | null;
}

interface SupplierPricePeerVendor {
  readonly vendorCode: string;
  readonly vendorName: string;
  readonly originalCurrency: string;
  readonly baseCurrency: string;
  readonly exchangeRateMin: number | null;
  readonly exchangeRateMax: number | null;
  readonly exchangeRateAvg: number | null;
  readonly latestExchangeRate: number | null;
  readonly qty: number;
  readonly originalMinPrice: number;
  readonly originalMaxPrice: number;
  readonly originalLatestPrice: number;
  readonly originalAvgPrice: number;
  readonly convertedMinPrice: number | null;
  readonly convertedMaxPrice: number | null;
  readonly convertedLatestPrice: number | null;
  readonly convertedAvgPrice: number | null;
  readonly latestDocDate: string;
  readonly orderCount: number;
  readonly isCurrentVendor: boolean;
  readonly currency: string;
  readonly minPrice: number | null;
  readonly maxPrice: number | null;
  readonly latestPrice: number | null;
  readonly avgPrice: number | null;
}

interface DrilldownResponse {
  readonly data: {
    readonly sourceUnit: string;
    readonly priceMode: 'tax_included' | 'tax_excluded';
    readonly vendorCode: string;
    readonly materialCode: string;
    readonly materialName: string;
    readonly orders: readonly SupplierPriceOrderLine[];
    readonly peerVendors: readonly SupplierPricePeerVendor[];
  };
}

interface AnalyticsFieldSourceMapping {
  readonly rawFields: readonly string[];
  readonly deriveFrom?: string;
  readonly formula: string;
}

interface AnalyticsFieldDefinition {
  readonly key: string;
  readonly zhLabel: string;
  readonly enLabel: string;
  readonly group:
    'dimension' | 'fx' | 'original' | 'converted' | 'stats' | 'trace';
  readonly dataType: 'string' | 'number' | 'date' | 'boolean';
  readonly selectable: boolean;
  readonly defaultSelected: boolean;
  readonly aliasOf?: string;
  readonly mapping: Readonly<Record<string, AnalyticsFieldSourceMapping>>;
}

interface AnalyticsFieldCatalogResponse {
  readonly data: {
    readonly sourceUnit: string;
    readonly scope: 'summary' | 'drilldown';
    readonly fields: readonly AnalyticsFieldDefinition[];
    readonly excludedRawFields: readonly {
      readonly rawField: string;
      readonly zhLabel: string;
      readonly reason: string;
    }[];
  };
}

interface PriceTraceResponse {
  readonly data: {
    readonly record: {
      readonly recordId: string;
      readonly rowUid: string;
      readonly docId: string;
      readonly lineId: string;
      readonly docCode: string;
      readonly unitKey: string;
      readonly dataSourceUnit: string;
      readonly docDate: string;
    };
    readonly items: readonly {
      readonly outputField: string;
      readonly zhLabel: string;
      readonly rawField: string;
      readonly rawValue: unknown;
      readonly normalizedValue: unknown;
      readonly convertedValue: unknown;
      readonly formula: string;
    }[];
    readonly excludedRawFields: readonly {
      readonly rawField: string;
      readonly zhLabel: string;
      readonly reason: string;
      readonly rawValue: unknown;
    }[];
  };
}

const ANALYTICS_DOMAINS: readonly {
  readonly key: AnalyticsDomainKey;
  readonly label: string;
  readonly icon: typeof ShoppingCartIcon;
  readonly readyCount: number;
  readonly plannedReports: readonly {
    readonly title: string;
    readonly ysSource: string;
    readonly desc: string;
  }[];
}[] = [
  {
    key: 'procurement',
    label: '采购与供应链分析',
    icon: ShoppingCartIcon,
    readyCount: 1,
    plannedReports: [
      {
        title: '采购执行与到货及时率',
        ysSource: '采购订单 + 采购入库单',
        desc: '按供应商追踪交期偏差、分批到货进度与逾期未到料清单。',
      },
      {
        title: '呆滞库存与库龄分析',
        ysSource: '现存量 + 存货核算期间结存',
        desc: '识别超 90/180 天静止库存及专用件呆滞金额占比。',
      },
    ],
  },
  {
    key: 'manufacturing',
    label: '生产与物料供需分析',
    icon: FactoryIcon,
    readyCount: 0,
    plannedReports: [
      {
        title: '供需追溯明细表',
        ysSource: '销售订单 + 计划订单 + 生产订单 + 采购订单',
        desc: '穿透每笔销售/备货需求对应的在库、在途采购与在制工单齐套情况。',
      },
      {
        title: '生产工单齐套与委外成本分析',
        ysSource: '生产订单 + 委外订单 + 材料出库单',
        desc: '对比工单标准 BOM 用量与实际领料偏差、委外加工费波动。',
      },
    ],
  },
  {
    key: 'sales',
    label: '销售与客户盈利分析',
    icon: TrendingUpIcon,
    readyCount: 0,
    plannedReports: [
      {
        title: '客户 / 区域营收排行与回款率',
        ysSource: '销售订单 + 销售出库单 + 应收事务单',
        desc: '按客户、行业与区域统计含税/无税营收贡献及回款周期。',
      },
      {
        title: '销售订单交付达成率',
        ysSource: '销售订单 + 销售发货单',
        desc: '对比计划发货日期与实际出库进度，预警临期交付风险。',
      },
    ],
  },
  {
    key: 'finance',
    label: '财务往来与资金分析',
    icon: LandmarkIcon,
    readyCount: 0,
    plannedReports: [
      {
        title: '应收 / 应付账龄分析',
        ysSource: '应收事务单 + 应付事务单 + 收付款单',
        desc: '按 30/60/90/180 天账龄区间识别超期应收与应付资金压力。',
      },
      {
        title: '存货收发存成本波动分析',
        ysSource: '存货核算期间结存 + 采购入库 + 材料出库',
        desc: '按月监控核心元器件加权结存单价变化对毛利的影响。',
      },
    ],
  },
];

function getDefault30DayRange(): {
  readonly from: string;
  readonly to: string;
} {
  const now = new Date();
  const prev = new Date(now.getTime() - 30 * 86_400_000);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: fmt(prev), to: fmt(now) };
}

function fmtMoney(n: number | null | undefined, currency = 'CNY'): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const symbols: Record<string, string> = {
    CNY: '¥',
    RMB: '¥',
    USD: '$',
    EUR: '€',
    GBP: '£',
    HKD: 'HK$',
    AUD: 'A$',
    SGD: 'S$',
    MYR: 'RM',
    JPY: '¥',
  };
  const symbol = symbols[currency] ?? `${currency} `;
  return `${symbol}${n.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function fmtRate(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function fmtQty(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
}

function fmtTraceValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  try {
    return JSON.stringify(v) ?? '—';
  } catch {
    return '—';
  }
}

function triggerDownload(href: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = '';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function fieldLabel(
  field: AnalyticsFieldDefinition,
  language: string | undefined,
): string {
  return (language || 'zh').toLowerCase().startsWith('zh')
    ? field.zhLabel
    : field.enLabel;
}

export default function AnalyticsHubPage(): ReactElement {
  const { t } = useTranslation();
  const [activeDomain, setActiveDomain] =
    useState<AnalyticsDomainKey>('procurement');
  const [sourceUnit, setSourceUnit] = useState<
    'scm_purchase_order' | 'mfg_subcontract_order' | 'scm_purchase_in'
  >('scm_purchase_order');
  const [priceMode, setPriceMode] = useState<'tax_included' | 'tax_excluded'>(
    'tax_included',
  );
  const [datePreset, setDatePreset] = useState<
    '30d' | 'quarter' | 'year' | 'all' | 'custom'
  >('30d');
  const [dateFrom, setDateFrom] = useState(() => getDefault30DayRange().from);
  const [dateTo, setDateTo] = useState(() => getDefault30DayRange().to);
  const [currency, setCurrency] = useState('ALL');
  const [search, setSearch] = useState('');
  const [onlyHighVariance, setOnlyHighVariance] = useState(false);
  const [sortBy, setSortBy] = useState<
    | 'taxIncludedAmount'
    | 'taxExcludedAmount'
    | 'qty'
    | 'latestPrice'
    | 'avgPrice'
    | 'variancePct'
    | 'vendorCode'
    | 'materialCode'
  >('taxIncludedAmount');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [drillTarget, setDrillTarget] = useState<SupplierPriceRow | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const applyDatePreset = useCallback(
    (preset: '30d' | 'quarter' | 'year' | 'all') => {
      setDatePreset(preset);
      setPage(1);
      if (preset === 'all') {
        setDateFrom('');
        setDateTo('');
        return;
      }
      const now = new Date();
      const fmt = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const today = fmt(now);
      if (preset === '30d') {
        setDateFrom(fmt(new Date(now.getTime() - 30 * 86_400_000)));
        setDateTo(today);
      } else if (preset === 'quarter') {
        const qm = Math.floor(now.getMonth() / 3) * 3 + 1;
        setDateFrom(`${now.getFullYear()}-${String(qm).padStart(2, '0')}-01`);
        setDateTo(today);
      } else {
        setDateFrom(`${now.getFullYear()}-01-01`);
        setDateTo(today);
      }
    },
    [],
  );

  const queryPath = useMemo(() => {
    const params = new URLSearchParams({
      sourceUnit,
      priceMode,
      sortBy,
      sortDir,
      page: String(page),
      pageSize: String(pageSize),
    });
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (currency !== 'ALL') params.set('currency', currency);
    if (search.trim()) params.set('search', search.trim());
    if (onlyHighVariance) params.set('onlyHighVariance', 'true');
    return `/analytics/supplier-prices?${params.toString()}`;
  }, [
    sourceUnit,
    priceMode,
    sortBy,
    sortDir,
    page,
    pageSize,
    dateFrom,
    dateTo,
    currency,
    search,
    onlyHighVariance,
  ]);

  const exportBaseParams = useMemo(() => {
    const params: Record<string, string> = { sourceUnit, priceMode };
    if (dateFrom) params.dateFrom = dateFrom;
    if (dateTo) params.dateTo = dateTo;
    if (currency !== 'ALL') params.currency = currency;
    if (search.trim()) params.search = search.trim();
    if (onlyHighVariance) params.onlyHighVariance = 'true';
    return params;
  }, [
    sourceUnit,
    priceMode,
    dateFrom,
    dateTo,
    currency,
    search,
    onlyHighVariance,
  ]);

  const priceQuery = useListData<SupplierPriceResponse>(queryPath, {
    keepPreviousData: true,
  });
  const payload = priceQuery.data?.data;
  const kpis = payload?.kpis;
  const rows = payload?.rows ?? [];
  const currencies = payload?.currencies ?? [];

  const toggleSort = useCallback(
    (col: typeof sortBy) => {
      setPage(1);
      if (sortBy === col) {
        setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
      } else {
        setSortBy(col);
        setSortDir('desc');
      }
    },
    [sortBy],
  );

  const activeDomainMeta =
    ANALYTICS_DOMAINS.find((d) => d.key === activeDomain) ??
    ANALYTICS_DOMAINS[0];

  return (
    <>
      <RouteChildPage>
        <PageContainer className='space-y-4'>
          <PageHeader
            eyebrow='经营可视化驾驶舱 › YonSuite 数据分析管理看板'
            title='数据分析中心'
            description='按「采购供应 / 生产供需 / 销售客户 / 业财往来」4 大领域归类管理 YonSuite 分析报表；本期已上线采购供应域第 1 张实盘报表「供应商采购价格分析」。'
            actions={
              <Button variant='outline' onClick={priceQuery.reload}>
                <RefreshCwIcon className='size-4' aria-hidden />
                刷新实时数据
              </Button>
            }
          />

          {/* YonSuite 4 大数据分析域归类导航 */}
          <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
            {ANALYTICS_DOMAINS.map((domain) => {
              const Icon = domain.icon;
              const isActive = activeDomain === domain.key;
              return (
                <button
                  key={domain.key}
                  type='button'
                  onClick={() => setActiveDomain(domain.key)}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    isActive
                      ? 'border-primary bg-primary/5'
                      : 'bg-card hover:bg-muted/30'
                  }`}
                >
                  <div className='flex items-center justify-between gap-2'>
                    <span className='flex items-center gap-1.5 text-sm font-semibold'>
                      <Icon className='size-4 text-primary' aria-hidden />
                      {domain.label}
                    </span>
                    <StatusBadge
                      tone={domain.readyCount > 0 ? 'success' : 'neutral'}
                    >
                      {domain.readyCount > 0
                        ? `已上线 ${domain.readyCount} 表`
                        : `规划 ${domain.plannedReports.length} 表`}
                    </StatusBadge>
                  </div>
                  <p className='mt-1 text-xs text-muted-foreground'>
                    {domain.key === 'procurement'
                      ? '① 供应商采购价格分析（实盘可用）'
                      : domain.plannedReports.map((r) => r.title).join(' · ')}
                  </p>
                </button>
              );
            })}
          </div>

          {activeDomain === 'procurement' ? (
            <div className='space-y-4'>
              <div className='rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground'>
                {t('analytics.traceabilityNote')}
              </div>
              {(kpis?.fxMissingCount ?? 0) > 0 && (
                <div className='flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400'>
                  <AlertTriangleIcon className='size-3.5' aria-hidden />
                  {t('analytics.warning.fxMissing', {
                    count: kpis?.fxMissingCount ?? 0,
                  })}
                </div>
              )}
              {/* 4 张 KPI 概览卡 */}
              <div className='grid gap-3 md:grid-cols-2 lg:grid-cols-4'>
                <Card>
                  <CardHeader className='pb-2'>
                    <CardTitle className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'>
                      <BarChart3Icon
                        className='size-3.5 text-primary'
                        aria-hidden
                      />
                      供应商 × 物料组合数
                    </CardTitle>
                  </CardHeader>
                  <CardContent className='space-y-1'>
                    <div className='text-2xl font-bold'>
                      {(kpis?.totalGroups ?? 0).toLocaleString('zh-CN')} 组
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      覆盖 {kpis?.uniqueVendors ?? 0} 家供应商 ·{' '}
                      {kpis?.uniqueMaterials ?? 0} 种物料
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className='pb-2'>
                    <CardTitle className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'>
                      <Building2Icon
                        className='size-3.5 text-primary'
                        aria-hidden
                      />
                      {t('analytics.kpi.convertedIncluded')}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className='space-y-1'>
                    <div className='text-2xl font-bold'>
                      {fmtMoney(kpis?.totalTaxIncludedAmount ?? 0, 'CNY')}
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      累计计价数量 {fmtQty(kpis?.totalQty)}
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className='pb-2'>
                    <CardTitle className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'>
                      <ScaleIcon
                        className='size-3.5 text-primary'
                        aria-hidden
                      />
                      {t('analytics.kpi.convertedExcluded')}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className='space-y-1'>
                    <div className='text-2xl font-bold'>
                      {fmtMoney(kpis?.totalTaxExcludedAmount ?? 0, 'CNY')}
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      当前单价取值：
                      {priceMode === 'tax_included' ? '含税' : '无税'}
                    </p>
                  </CardContent>
                </Card>

                <Card
                  className='cursor-pointer transition-colors hover:border-amber-500/60'
                  onClick={() => {
                    setOnlyHighVariance((v) => !v);
                    setPage(1);
                  }}
                >
                  <CardHeader className='pb-2'>
                    <CardTitle className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'>
                      <AlertTriangleIcon
                        className='size-3.5 text-amber-600'
                        aria-hidden
                      />
                      高价差波动项（≥10%）
                    </CardTitle>
                  </CardHeader>
                  <CardContent className='space-y-1'>
                    <div className='text-2xl font-bold text-amber-600'>
                      {kpis?.highVarianceCount ?? 0} 项
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      点击一键筛选 / 取消高价差波动物料
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* 供应商采购价格分析主卡片 */}
              <Card>
                <CardHeader className='space-y-3'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div>
                      <CardTitle className='text-base'>
                        供应商采购价格分析
                      </CardTitle>
                      <p className='text-xs text-muted-foreground'>
                        对齐 YonSuite「供应商采购价格分析」口径，按供应商 × 物料
                        ×
                        币种汇总计价数量、无税/含税金额及最低/最高/最新/平均价，点击任意行可钻取历史明细与同料多商比价。
                      </p>
                    </div>
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => setExportDialogOpen(true)}
                    >
                      <DownloadIcon className='size-3.5' aria-hidden />
                      {t('analytics.exportCount', {
                        count: payload?.total ?? 0,
                      })}
                    </Button>
                  </div>

                  {/* 筛选条件栏 */}
                  <div className='flex flex-wrap items-center gap-2 text-xs'>
                    <label className='flex items-center gap-1'>
                      <span className='text-muted-foreground'>采购价来源</span>
                      <select
                        className='h-8 rounded-md border bg-background px-2 text-xs'
                        value={sourceUnit}
                        onChange={(e) => {
                          setSourceUnit(
                            e.target.value as
                              | 'scm_purchase_order'
                              | 'mfg_subcontract_order'
                              | 'scm_purchase_in',
                          );
                          setPage(1);
                        }}
                      >
                        <option value='scm_purchase_order'>采购订单</option>
                        <option value='mfg_subcontract_order'>委外订单</option>
                        <option value='scm_purchase_in'>采购入库单</option>
                      </select>
                    </label>

                    <label className='flex items-center gap-1'>
                      <span className='text-muted-foreground'>价格取值</span>
                      <select
                        className='h-8 rounded-md border bg-background px-2 text-xs'
                        value={priceMode}
                        onChange={(e) => {
                          setPriceMode(
                            e.target.value as 'tax_included' | 'tax_excluded',
                          );
                          setPage(1);
                        }}
                      >
                        <option value='tax_included'>含税</option>
                        <option value='tax_excluded'>无税</option>
                      </select>
                    </label>

                    <div className='flex items-center gap-1'>
                      {(
                        [
                          { key: '30d', label: '近30天' },
                          { key: 'quarter', label: '本季度' },
                          { key: 'year', label: '本年度' },
                          { key: 'all', label: '历年全部' },
                        ] as const
                      ).map((p) => (
                        <Button
                          key={p.key}
                          size='sm'
                          variant={datePreset === p.key ? 'default' : 'outline'}
                          onClick={() => applyDatePreset(p.key)}
                        >
                          {p.label}
                        </Button>
                      ))}
                    </div>

                    <Input
                      type='date'
                      className='h-8 w-36 text-xs'
                      value={dateFrom}
                      onChange={(e) => {
                        setDatePreset('custom');
                        setDateFrom(e.target.value);
                        setPage(1);
                      }}
                    />
                    <span className='text-muted-foreground'>~</span>
                    <Input
                      type='date'
                      className='h-8 w-36 text-xs'
                      value={dateTo}
                      onChange={(e) => {
                        setDatePreset('custom');
                        setDateTo(e.target.value);
                        setPage(1);
                      }}
                    />

                    <label className='flex items-center gap-1'>
                      <span className='text-muted-foreground'>
                        {t('analytics.columns.originalCurrency')}
                      </span>
                      <select
                        className='h-8 rounded-md border bg-background px-2 text-xs'
                        value={currency}
                        onChange={(e) => {
                          setCurrency(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value='ALL'>全部币种</option>
                        {currencies.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>

                    <Input
                      className='h-8 w-56 text-xs'
                      placeholder='搜供应商编码/名称、物料编码/名称…'
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                    />

                    <label className='flex items-center gap-1.5'>
                      <Checkbox
                        checked={onlyHighVariance}
                        onCheckedChange={(v) => {
                          setOnlyHighVariance(Boolean(v));
                          setPage(1);
                        }}
                      />
                      仅看波动 ≥10%
                    </label>
                  </div>
                </CardHeader>

                <CardContent className='space-y-3'>
                  <div className='max-h-[65vh] overflow-auto rounded-md border'>
                    <table className='w-full min-w-[1680px] text-left text-xs'>
                      <thead className='sticky top-0 z-10 border-b bg-muted text-muted-foreground'>
                        <tr>
                          <th className='px-2.5 py-2'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('vendorCode')}
                            >
                              供应商编码
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2'>供应商名称</th>
                          <th className='px-2.5 py-2'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('materialCode')}
                            >
                              物料编码
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2'>物料名称</th>
                          <th className='px-2.5 py-2'>
                            {t('analytics.columns.originalCurrency')}
                          </th>
                          <th className='px-2.5 py-2'>
                            {t('analytics.columns.exchangeRate')}
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('qty')}
                            >
                              计价数量
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            {t('analytics.columns.originalExcludedAmount')}
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            {t('analytics.columns.originalIncludedAmount')}
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('taxExcludedAmount')}
                            >
                              {t('analytics.columns.convertedExcludedAmount')}
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('taxIncludedAmount')}
                            >
                              {t('analytics.columns.convertedIncludedAmount')}
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            {t('analytics.columns.convertedMinPrice')}(
                            {priceMode === 'tax_included' ? '含税' : '无税'})
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            {t('analytics.columns.convertedMaxPrice')}
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('latestPrice')}
                            >
                              {t('analytics.columns.convertedLatestPrice')}
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('avgPrice')}
                            >
                              {t('analytics.columns.convertedAvgPrice')}
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            <button
                              type='button'
                              className='inline-flex items-center gap-1 hover:text-foreground'
                              onClick={() => toggleSort('variancePct')}
                            >
                              价差波动
                              <ArrowUpDownIcon className='size-3' aria-hidden />
                            </button>
                          </th>
                          <th className='px-2.5 py-2 text-right'>
                            {t('analytics.columns.action')}
                          </th>
                        </tr>
                      </thead>
                      <tbody className='divide-y'>
                        {priceQuery.loading && rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={17}
                              className='px-3 py-8 text-center text-muted-foreground'
                            >
                              正在聚合供应商采购价格数据…
                            </td>
                          </tr>
                        ) : rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={17}
                              className='px-3 py-8 text-center text-muted-foreground'
                            >
                              当前筛选条件下暂无采购价格数据（可尝试切换「本年度」或「历年全部」）。
                            </td>
                          </tr>
                        ) : (
                          rows.map((row) => {
                            const rateRange =
                              row.exchangeRateMin !== null &&
                              row.exchangeRateMax !== null
                                ? row.exchangeRateMin === row.exchangeRateMax
                                  ? fmtRate(row.exchangeRateMin)
                                  : `${fmtRate(row.exchangeRateMin)}~${fmtRate(row.exchangeRateMax)}`
                                : '—';
                            const originalPriceTip = `原币：最低 ${fmtPrice(row.originalMinPrice)} / 最高 ${fmtPrice(row.originalMaxPrice)} / 最新 ${fmtPrice(row.originalLatestPrice)} / 平均 ${fmtPrice(row.originalAvgPrice)}`;
                            return (
                              <tr
                                key={`${row.vendorCode}-${row.materialCode}-${row.originalCurrency}`}
                                className='hover:bg-muted/30'
                              >
                                <td className='whitespace-nowrap px-2.5 py-2 font-mono font-medium'>
                                  {row.vendorCode}
                                </td>
                                <td
                                  className='max-w-48 truncate px-2.5 py-2'
                                  title={row.vendorName}
                                >
                                  {row.vendorName}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 font-mono font-medium'>
                                  {row.materialCode}
                                </td>
                                <td
                                  className='max-w-48 truncate px-2.5 py-2'
                                  title={row.materialName}
                                >
                                  {row.materialName}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2'>
                                  <div>{row.originalCurrency}</div>
                                  {row.fxMissingCount > 0 && (
                                    <StatusBadge tone='warning'>
                                      缺汇率 {row.fxMissingCount}
                                    </StatusBadge>
                                  )}
                                </td>
                                <td
                                  className='whitespace-nowrap px-2.5 py-2'
                                  title={`${row.latestExchangeRateDate ?? ''} ${row.latestExchangeRateType ?? ''}`}
                                >
                                  <div>{fmtRate(row.latestExchangeRate)}</div>
                                  <div className='text-[10px] text-muted-foreground'>
                                    均 {fmtRate(row.exchangeRateAvg)} · 区间{' '}
                                    {rateRange}
                                  </div>
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right'>
                                  {fmtQty(row.qty)}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right'>
                                  {fmtMoney(
                                    row.originalTaxExcludedAmount,
                                    row.originalCurrency,
                                  )}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right font-medium'>
                                  {fmtMoney(
                                    row.originalTaxIncludedAmount,
                                    row.originalCurrency,
                                  )}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right'>
                                  {fmtMoney(
                                    row.convertedTaxExcludedAmount,
                                    row.baseCurrency,
                                  )}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right font-medium'>
                                  {fmtMoney(
                                    row.convertedTaxIncludedAmount,
                                    row.baseCurrency,
                                  )}
                                </td>
                                <td
                                  className='whitespace-nowrap px-2.5 py-2 text-right'
                                  title={originalPriceTip}
                                >
                                  {fmtPrice(row.convertedMinPrice)}
                                </td>
                                <td
                                  className='whitespace-nowrap px-2.5 py-2 text-right'
                                  title={originalPriceTip}
                                >
                                  {fmtPrice(row.convertedMaxPrice)}
                                </td>
                                <td
                                  className='whitespace-nowrap px-2.5 py-2 text-right font-semibold text-primary'
                                  title={originalPriceTip}
                                >
                                  {fmtPrice(row.convertedLatestPrice)}
                                </td>
                                <td
                                  className='whitespace-nowrap px-2.5 py-2 text-right'
                                  title={originalPriceTip}
                                >
                                  {fmtPrice(row.convertedAvgPrice)}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right'>
                                  {row.variancePct >= 10 ? (
                                    <StatusBadge tone='warning'>
                                      +{row.variancePct}%
                                    </StatusBadge>
                                  ) : row.variancePct > 0 ? (
                                    <span className='text-muted-foreground'>
                                      +{row.variancePct}%
                                    </span>
                                  ) : (
                                    <span className='text-muted-foreground'>
                                      0%
                                    </span>
                                  )}
                                </td>
                                <td className='whitespace-nowrap px-2.5 py-2 text-right'>
                                  <Button
                                    size='sm'
                                    variant='ghost'
                                    onClick={() => setDrillTarget(row)}
                                  >
                                    比价 / 明细 ({row.orderCount})
                                  </Button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* 服务端分页 */}
                  <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground'>
                    <div>
                      共{' '}
                      <strong className='text-foreground'>
                        {payload?.total ?? 0}
                      </strong>{' '}
                      组，当前第{' '}
                      <strong className='text-foreground'>
                        {payload?.page ?? page} / {payload?.totalPages ?? 1}
                      </strong>{' '}
                      页
                    </div>
                    <div className='flex items-center gap-2'>
                      <select
                        className='h-8 rounded-md border bg-background px-2 text-xs'
                        value={pageSize}
                        onChange={(e) => {
                          setPageSize(Number(e.target.value) || 50);
                          setPage(1);
                        }}
                      >
                        <option value={20}>20 条/页</option>
                        <option value={50}>50 条/页</option>
                        <option value={100}>100 条/页</option>
                      </select>
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        上一页
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={page >= (payload?.totalPages ?? 1)}
                        onClick={() =>
                          setPage((p) =>
                            Math.min(payload?.totalPages ?? 1, p + 1),
                          )
                        }
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* 采购供应域后续规划报表卡片 */}
              <div className='grid gap-3 md:grid-cols-2'>
                {activeDomainMeta.plannedReports.map((rep) => (
                  <Card key={rep.title} className='border-dashed bg-muted/20'>
                    <CardHeader className='pb-2'>
                      <div className='flex items-center justify-between'>
                        <CardTitle className='text-sm'>{rep.title}</CardTitle>
                        <StatusBadge tone='neutral'>规划中</StatusBadge>
                      </div>
                    </CardHeader>
                    <CardContent className='space-y-1 text-xs text-muted-foreground'>
                      <div>数据源：{rep.ysSource}</div>
                      <div>{rep.desc}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          ) : (
            <div className='grid gap-3 md:grid-cols-2'>
              {activeDomainMeta.plannedReports.map((rep) => (
                <Card key={rep.title} className='border-dashed'>
                  <CardHeader className='pb-2'>
                    <div className='flex items-center justify-between'>
                      <CardTitle className='text-base'>{rep.title}</CardTitle>
                      <StatusBadge tone='neutral'>待排期开发</StatusBadge>
                    </div>
                  </CardHeader>
                  <CardContent className='space-y-1.5 text-xs text-muted-foreground'>
                    <div>
                      <strong className='text-foreground'>
                        YonSuite 数据源：
                      </strong>
                      {rep.ysSource}
                    </div>
                    <div>{rep.desc}</div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {/* 锁定宽幅钻取弹窗：历史采购订单明细 + 同物料多供应商比价 */}
          <SupplierPriceDrilldownDialog
            target={drillTarget}
            sourceUnit={sourceUnit}
            priceMode={priceMode}
            dateFrom={dateFrom}
            dateTo={dateTo}
            onClose={() => setDrillTarget(null)}
          />
          <CsvFieldPickerDialog
            open={exportDialogOpen}
            scope='summary'
            sourceUnit={sourceUnit}
            queryParams={exportBaseParams}
            exportPath='/api/analytics/supplier-prices/export'
            onClose={() => setExportDialogOpen(false)}
          />
        </PageContainer>
      </RouteChildPage>
      <Outlet />
    </>
  );
}

const FIELD_GROUP_ORDER = [
  'dimension',
  'fx',
  'original',
  'converted',
  'stats',
  'trace',
] as const;

function CsvFieldPickerDialog({
  open,
  scope,
  sourceUnit,
  queryParams,
  exportPath,
  onClose,
}: {
  readonly open: boolean;
  readonly scope: 'summary' | 'drilldown';
  readonly sourceUnit: string;
  readonly queryParams: Readonly<Record<string, string>>;
  readonly exportPath: string;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && details.reason === 'escape-key') return;
        if (!nextOpen) onClose();
      }}
    >
      {open && (
        <CsvFieldPickerBody
          scope={scope}
          sourceUnit={sourceUnit}
          queryParams={queryParams}
          exportPath={exportPath}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function CsvFieldPickerBody({
  scope,
  sourceUnit,
  queryParams,
  exportPath,
  onClose,
}: {
  readonly scope: 'summary' | 'drilldown';
  readonly sourceUnit: string;
  readonly queryParams: Readonly<Record<string, string>>;
  readonly exportPath: string;
  readonly onClose: () => void;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const fieldsPath = useMemo(() => {
    const params = new URLSearchParams({ sourceUnit, scope });
    return `/analytics/supplier-prices/fields?${params.toString()}`;
  }, [sourceUnit, scope]);
  const catalogQuery = useListData<AnalyticsFieldCatalogResponse>(fieldsPath, {
    keepPreviousData: false,
  });
  const catalog = catalogQuery.data?.data;
  const selectableFields = useMemo(
    () => (catalog?.fields ?? []).filter((field) => field.selectable),
    [catalog],
  );
  const [selectedOverride, setSelectedOverride] = useState<
    readonly string[] | null
  >(null);
  const defaultSelectedKeys = useMemo(
    () =>
      (catalog?.fields ?? [])
        .filter((field) => field.selectable && field.defaultSelected)
        .map((field) => field.key),
    [catalog],
  );
  const selectedKeys = selectedOverride ?? defaultSelectedKeys;

  const toggleField = (key: string, checked: boolean) => {
    setSelectedOverride(
      checked
        ? selectedKeys.includes(key)
          ? selectedKeys
          : [...selectedKeys, key]
        : selectedKeys.filter((item) => item !== key),
    );
  };

  const handleExport = () => {
    if (!catalog || selectedKeys.length === 0) return;
    const params = new URLSearchParams(queryParams);
    params.set('fields', selectedKeys.join(','));
    triggerDownload(`${exportPath}?${params.toString()}`);
    onClose();
  };

  return (
    <DialogContent className='flex max-h-[88vh] flex-col gap-3 p-5 sm:max-w-[min(94vw,1080px)]'>
      <DialogHeader>
        <DialogTitle>
          {scope === 'summary'
            ? t('analytics.fieldsDialog.titleSummary')
            : t('analytics.fieldsDialog.titleDrilldown')}
        </DialogTitle>
        <DialogDescription>
          {t('analytics.fieldsDialog.description')}
        </DialogDescription>
      </DialogHeader>

      {catalogQuery.loading && !catalog ? (
        <div className='py-8 text-center text-xs text-muted-foreground'>
          {t('analytics.fieldsDialog.loading')}
        </div>
      ) : !catalog ? (
        <div className='py-8 text-center text-xs text-muted-foreground'>
          {t('analytics.fieldsDialog.loadFailed')}
        </div>
      ) : (
        <>
          <div className='flex flex-wrap items-center gap-2 text-xs'>
            <Button
              size='sm'
              variant='outline'
              onClick={() =>
                setSelectedOverride(selectableFields.map((field) => field.key))
              }
            >
              {t('analytics.fieldsDialog.selectAll')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              onClick={() => setSelectedOverride(null)}
            >
              {t('analytics.fieldsDialog.resetDefault')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              onClick={() => setSelectedOverride([])}
            >
              {t('analytics.fieldsDialog.clear')}
            </Button>
            <span className='text-muted-foreground'>
              {t('analytics.fieldsDialog.selectedCount', {
                count: selectedKeys.length,
                total: selectableFields.length,
              })}
            </span>
          </div>

          <div className='min-h-0 flex-1 space-y-3 overflow-auto rounded-md border p-3 text-xs'>
            {FIELD_GROUP_ORDER.map((group) => {
              const groupFields = selectableFields.filter(
                (field) => field.group === group,
              );
              if (groupFields.length === 0) return null;
              return (
                <div key={group} className='space-y-1.5'>
                  <div className='font-semibold text-foreground'>
                    {t(`analytics.fieldsDialog.group.${group}`)}
                  </div>
                  <div className='grid gap-1.5 md:grid-cols-2'>
                    {groupFields.map((field) => {
                      const mapping =
                        field.mapping[catalog.sourceUnit] ??
                        Object.values(field.mapping)[0];
                      const rawText =
                        mapping?.rawFields?.join(' / ') ||
                        (mapping?.deriveFrom
                          ? t('analytics.fieldsDialog.derivedFrom', {
                              field: mapping.deriveFrom,
                            })
                          : '—');
                      return (
                        <label
                          key={field.key}
                          className='flex cursor-pointer items-start gap-2 rounded border px-2 py-1.5 hover:bg-muted/30'
                        >
                          <Checkbox
                            checked={selectedKeys.includes(field.key)}
                            onCheckedChange={(value) =>
                              toggleField(field.key, Boolean(value))
                            }
                          />
                          <span className='min-w-0 flex-1'>
                            <span className='block font-medium'>
                              {fieldLabel(field, i18n.language)}
                            </span>
                            <span className='block font-mono text-[10px] text-muted-foreground'>
                              {field.key}
                            </span>
                            <span
                              className='block truncate text-[10px] text-muted-foreground'
                              title={`${rawText}｜${mapping?.formula ?? ''}`}
                            >
                              {t('analytics.fieldsDialog.sourceFields')}:{' '}
                              {rawText}
                            </span>
                            <span
                              className='block truncate text-[10px] text-muted-foreground'
                              title={mapping?.formula ?? ''}
                            >
                              {mapping?.formula ?? ''}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <div className='space-y-1 border-t pt-2'>
              <div className='font-semibold text-foreground'>
                {t('analytics.fieldsDialog.excludedTitle')}
              </div>
              <div className='space-y-1 text-[10px] text-muted-foreground'>
                {catalog.excludedRawFields.map((item) => (
                  <div key={item.rawField}>
                    <span className='font-mono'>{item.rawField}</span>（
                    {item.zhLabel}）：{item.reason}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {selectedKeys.length === 0 && (
            <div className='text-xs text-amber-600'>
              {t('analytics.fieldsDialog.selectAtLeastOne')}
            </div>
          )}
        </>
      )}

      <DialogFooter className='shrink-0 border-t pt-3 sm:justify-end'>
        <Button variant='outline' onClick={onClose}>
          {t('analytics.fieldsDialog.cancel')}
        </Button>
        <Button
          disabled={
            !catalog || catalogQuery.loading || selectedKeys.length === 0
          }
          onClick={handleExport}
        >
          <DownloadIcon className='size-3.5' aria-hidden />
          {t('analytics.fieldsDialog.export', {
            count: selectedKeys.length,
          })}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function PriceTraceDialog({
  recordId,
  onClose,
}: {
  readonly recordId: string | null;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <Dialog
      open={Boolean(recordId)}
      disablePointerDismissal
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && details.reason === 'escape-key') return;
        if (!nextOpen) onClose();
      }}
    >
      {recordId && <PriceTraceBody recordId={recordId} onClose={onClose} />}
    </Dialog>
  );
}

function PriceTraceBody({
  recordId,
  onClose,
}: {
  readonly recordId: string;
  readonly onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const tracePath = useMemo(
    () =>
      `/analytics/supplier-prices/trace?recordId=${encodeURIComponent(recordId)}`,
    [recordId],
  );
  const query = useListData<PriceTraceResponse>(tracePath, {
    keepPreviousData: false,
  });
  const data = query.data?.data;

  return (
    <DialogContent
      showCloseButton={false}
      className='flex h-[86vh] w-[94vw] flex-col gap-3 overflow-hidden p-5 sm:max-w-[min(94vw,1280px)]'
    >
      <DialogHeader className='shrink-0'>
        <DialogTitle>{t('analytics.trace.title')}</DialogTitle>
        <DialogDescription>
          {t('analytics.trace.description')}
        </DialogDescription>
      </DialogHeader>

      {query.loading && !data ? (
        <div className='py-8 text-center text-xs text-muted-foreground'>
          {t('analytics.fieldsDialog.loading')}
        </div>
      ) : !data ? (
        <div className='py-8 text-center text-xs text-muted-foreground'>
          {t('analytics.trace.missingRecord')}
        </div>
      ) : (
        <div className='min-h-0 flex-1 space-y-3 overflow-auto text-xs'>
          <div className='grid gap-1 rounded-md border bg-muted/30 p-3 sm:grid-cols-2'>
            <div>
              {t('analytics.trace.sourceRecord')}：
              <span className='font-mono'>{data.record.recordId}</span>
            </div>
            <div>
              {t('analytics.trace.unitKey')}：
              <span className='font-mono'>{data.record.unitKey}</span>
            </div>
            <div>
              {t('analytics.trace.docCode')}：
              <span className='font-mono'>{data.record.docCode}</span>
            </div>
            <div>
              {t('analytics.trace.lineId')}：
              <span className='font-mono'>{data.record.lineId}</span>
            </div>
          </div>

          <table className='w-full min-w-[980px] text-left text-xs'>
            <thead className='sticky top-0 z-10 border-b bg-muted text-muted-foreground'>
              <tr>
                <th className='px-2.5 py-2'>
                  {t('analytics.trace.outputField')}
                </th>
                <th className='px-2.5 py-2'>{t('analytics.trace.rawField')}</th>
                <th className='px-2.5 py-2'>{t('analytics.trace.rawValue')}</th>
                <th className='px-2.5 py-2'>
                  {t('analytics.trace.normalizedValue')}
                </th>
                <th className='px-2.5 py-2'>
                  {t('analytics.trace.convertedValue')}
                </th>
                <th className='px-2.5 py-2'>{t('analytics.trace.formula')}</th>
              </tr>
            </thead>
            <tbody className='divide-y'>
              {data.items.map((item) => (
                <tr key={item.outputField}>
                  <td className='px-2.5 py-2'>
                    <div className='font-medium'>{item.zhLabel}</div>
                    <div className='font-mono text-[10px] text-muted-foreground'>
                      {item.outputField}
                    </div>
                  </td>
                  <td className='px-2.5 py-2 font-mono text-[10px]'>
                    {item.rawField}
                  </td>
                  <td className='max-w-48 break-all px-2.5 py-2'>
                    {fmtTraceValue(item.rawValue)}
                  </td>
                  <td className='max-w-48 break-all px-2.5 py-2'>
                    {fmtTraceValue(item.normalizedValue)}
                  </td>
                  <td className='max-w-48 break-all px-2.5 py-2'>
                    {fmtTraceValue(item.convertedValue)}
                  </td>
                  <td className='max-w-80 px-2.5 py-2 text-muted-foreground'>
                    {item.formula}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className='space-y-1 border-t pt-2'>
            <div className='font-semibold'>
              {t('analytics.trace.excludedTitle')}
            </div>
            {data.excludedRawFields.map((item) => (
              <div
                key={item.rawField}
                className='text-[10px] text-muted-foreground'
              >
                <span className='font-mono'>{item.rawField}</span> ={' '}
                {fmtTraceValue(item.rawValue)}；{item.zhLabel}：{item.reason}
              </div>
            ))}
          </div>
        </div>
      )}

      <DialogFooter className='shrink-0 border-t pt-3 sm:justify-end'>
        <Button onClick={onClose}>{t('analytics.fieldsDialog.cancel')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function SupplierPriceDrilldownDialog({
  target,
  sourceUnit,
  priceMode,
  dateFrom,
  dateTo,
  onClose,
}: {
  readonly target: SupplierPriceRow | null;
  readonly sourceUnit: string;
  readonly priceMode: 'tax_included' | 'tax_excluded';
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <Dialog
      open={Boolean(target)}
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key') return;
        if (!open) onClose();
      }}
    >
      {target && (
        <SupplierPriceDrilldownBody
          key={`${target.vendorCode}-${target.materialCode}-${target.currency}`}
          target={target}
          sourceUnit={sourceUnit}
          priceMode={priceMode}
          dateFrom={dateFrom}
          dateTo={dateTo}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function SupplierPriceDrilldownBody({
  target,
  sourceUnit,
  priceMode,
  dateFrom,
  dateTo,
  onClose,
}: {
  readonly target: SupplierPriceRow;
  readonly sourceUnit: string;
  readonly priceMode: 'tax_included' | 'tax_excluded';
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly onClose: () => void;
}): ReactElement {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [innerTab, setInnerTab] = useState<'orders' | 'peers'>('orders');
  const [fieldPickerOpen, setFieldPickerOpen] = useState(false);
  const [traceRecordId, setTraceRecordId] = useState<string | null>(null);

  const drilldownQueryParams = useMemo(() => {
    const params: Record<string, string> = {
      sourceUnit,
      priceMode,
      vendorCode: target.vendorCode,
      materialCode: target.materialCode,
      currency: target.originalCurrency,
    };
    if (dateFrom) params.dateFrom = dateFrom;
    if (dateTo) params.dateTo = dateTo;
    return params;
  }, [sourceUnit, priceMode, target, dateFrom, dateTo]);

  const path = useMemo(() => {
    const params = new URLSearchParams(drilldownQueryParams);
    return `/analytics/supplier-prices/drilldown?${params.toString()}`;
  }, [drilldownQueryParams]);

  const query = useListData<DrilldownResponse>(path, {
    keepPreviousData: false,
  });
  const detail = query.data?.data;

  return (
    <DialogContent
      showCloseButton={false}
      className='flex h-[88vh] w-[94vw] flex-col gap-3 overflow-hidden p-5 sm:max-w-[min(94vw,1360px)]'
    >
      <DialogHeader className='shrink-0'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div>
            <DialogTitle>
              采购价格钻取与比价：{target.vendorCode} {target.vendorName} ·{' '}
              {target.materialCode} {target.materialName}
            </DialogTitle>
            <DialogDescription>
              原始币种：{target.originalCurrency} ｜ 当时汇率：
              {fmtRate(target.latestExchangeRate)} ｜ 折算最低价{' '}
              {fmtPrice(target.convertedMinPrice)} ｜ 折算最高价{' '}
              {fmtPrice(target.convertedMaxPrice)} ｜ 折算最新价{' '}
              {fmtPrice(target.convertedLatestPrice)} ｜ 折算平均价{' '}
              {fmtPrice(target.convertedAvgPrice)}
            </DialogDescription>
          </div>
          <div className='flex flex-wrap items-center gap-1.5'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => setFieldPickerOpen(true)}
            >
              <DownloadIcon className='size-3.5' aria-hidden />
              {t('analytics.drilldown.exportButton')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              onClick={() => {
                onClose();
                void navigate(`/sync?tab=records&unit=${sourceUnit}`);
              }}
            >
              <ExternalLinkIcon className='size-3.5' aria-hidden />
              前往 YS 台账查原单
            </Button>
          </div>
        </div>
      </DialogHeader>

      <div className='flex gap-1.5 border-b pb-2'>
        <Button
          size='sm'
          variant={innerTab === 'orders' ? 'default' : 'ghost'}
          onClick={() => setInnerTab('orders')}
        >
          ① 历史采购订单明细 ({detail?.orders.length ?? target.orderCount})
        </Button>
        <Button
          size='sm'
          variant={innerTab === 'peers' ? 'default' : 'ghost'}
          onClick={() => setInnerTab('peers')}
        >
          ② 同物料多供应商比价 ({detail?.peerVendors.length ?? '…'})
        </Button>
      </div>

      <div className='min-h-0 flex-1 overflow-auto text-xs'>
        {query.loading ? (
          <div className='py-8 text-center text-muted-foreground'>
            正在加载历史单据与比价明细…
          </div>
        ) : innerTab === 'orders' ? (
          <table className='w-full min-w-[1720px] text-left text-xs'>
            <thead className='sticky top-0 z-10 border-b bg-muted text-muted-foreground'>
              <tr>
                <th className='px-2.5 py-2'>采购单号</th>
                <th className='px-2.5 py-2'>单据日期</th>
                <th className='px-2.5 py-2'>项目编码</th>
                <th className='px-2.5 py-2 text-right'>计价数量</th>
                <th className='px-2.5 py-2 text-right'>税率(%)</th>
                <th className='px-2.5 py-2'>
                  {t('analytics.columns.originalCurrency')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.exchangeRate')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.originalPriceExTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.originalPriceIncTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.originalAmountExTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.originalAmountIncTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.convertedPriceExTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.convertedPriceIncTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.convertedAmountExTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.convertedAmountIncTax')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.traceAction')}
                </th>
              </tr>
            </thead>
            <tbody className='divide-y'>
              {(detail?.orders ?? []).map((o) => (
                <tr
                  key={
                    o.recordId ||
                    `${o.docCode}-${o.docDate}-${o.qty}-${o.lineId}`
                  }
                >
                  <td className='px-2.5 py-2 font-mono font-medium'>
                    {o.docCode}
                  </td>
                  <td className='px-2.5 py-2'>{o.docDate}</td>
                  <td className='px-2.5 py-2'>{o.projectCode || '—'}</td>
                  <td className='px-2.5 py-2 text-right'>{fmtQty(o.qty)}</td>
                  <td className='px-2.5 py-2 text-right'>{o.taxRate}%</td>
                  <td className='px-2.5 py-2'>
                    <div>{o.originalCurrency}</div>
                    {o.fxMissing && (
                      <StatusBadge tone='warning'>缺汇率</StatusBadge>
                    )}
                  </td>
                  <td
                    className='px-2.5 py-2 text-right'
                    title={`${o.exchangeRateDate ?? ''} ${o.exchangeRateType ?? ''} (${o.fxRateSource})`}
                  >
                    {fmtRate(o.exchangeRate)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(o.originalUnitPriceExTax)}
                  </td>
                  <td className='px-2.5 py-2 text-right font-medium text-primary'>
                    {fmtPrice(o.originalUnitPriceIncTax)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtMoney(o.originalAmountExTax, o.originalCurrency)}
                  </td>
                  <td className='px-2.5 py-2 text-right font-medium'>
                    {fmtMoney(o.originalAmountIncTax, o.originalCurrency)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(o.convertedUnitPriceExTax)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(o.convertedUnitPriceIncTax)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtMoney(o.convertedAmountExTax, o.baseCurrency)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtMoney(o.convertedAmountIncTax, o.baseCurrency)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    <Button
                      size='sm'
                      variant='ghost'
                      onClick={() => setTraceRecordId(o.recordId)}
                    >
                      {t('analytics.columns.traceAction')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className='w-full min-w-[1240px] text-left text-xs'>
            <thead className='sticky top-0 z-10 border-b bg-muted text-muted-foreground'>
              <tr>
                <th className='px-2.5 py-2'>供应商编码</th>
                <th className='px-2.5 py-2'>供应商名称</th>
                <th className='px-2.5 py-2'>
                  {t('analytics.columns.originalCurrency')}
                </th>
                <th className='px-2.5 py-2 text-right'>
                  {t('analytics.columns.exchangeRate')}
                </th>
                <th className='px-2.5 py-2 text-right'>累计数量</th>
                <th className='px-2.5 py-2 text-right'>原币均价</th>
                <th className='px-2.5 py-2 text-right'>折算最低价</th>
                <th className='px-2.5 py-2 text-right'>折算最高价</th>
                <th className='px-2.5 py-2 text-right'>折算最新价</th>
                <th className='px-2.5 py-2 text-right'>折算加权平均价</th>
                <th className='px-2.5 py-2'>最新日期</th>
              </tr>
            </thead>
            <tbody className='divide-y'>
              {(detail?.peerVendors ?? []).map((p, idx) => (
                <tr
                  key={`${p.vendorCode}-${p.originalCurrency}`}
                  className={p.isCurrentVendor ? 'bg-primary/5' : ''}
                >
                  <td className='px-2.5 py-2 font-mono font-medium'>
                    {p.vendorCode}
                    {idx === 0 && (
                      <span className='ml-1.5'>
                        <StatusBadge tone='success'>最低均价</StatusBadge>
                      </span>
                    )}
                    {p.isCurrentVendor && (
                      <span className='ml-1.5'>
                        <StatusBadge tone='info'>当前</StatusBadge>
                      </span>
                    )}
                  </td>
                  <td className='px-2.5 py-2'>{p.vendorName}</td>
                  <td className='px-2.5 py-2'>{p.originalCurrency}</td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtRate(p.exchangeRateAvg)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>{fmtQty(p.qty)}</td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(p.originalAvgPrice)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(p.convertedMinPrice)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(p.convertedMaxPrice)}
                  </td>
                  <td className='px-2.5 py-2 text-right'>
                    {fmtPrice(p.convertedLatestPrice)}
                  </td>
                  <td className='px-2.5 py-2 text-right font-semibold text-primary'>
                    {fmtPrice(p.convertedAvgPrice)}
                  </td>
                  <td className='px-2.5 py-2'>{p.latestDocDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <DialogFooter className='shrink-0 items-center border-t pt-3 sm:justify-between'>
        <span className='text-xs text-muted-foreground'>
          提示：同物料多供应商比价按折算加权平均价升序排列；原币与折算口径并列展示，核对完毕请点击右侧按钮返回。
        </span>
        <Button onClick={onClose}>确认并返回</Button>
      </DialogFooter>

      <CsvFieldPickerDialog
        open={fieldPickerOpen}
        scope='drilldown'
        sourceUnit={sourceUnit}
        queryParams={drilldownQueryParams}
        exportPath='/api/analytics/supplier-prices/drilldown/export'
        onClose={() => setFieldPickerOpen(false)}
      />
      <PriceTraceDialog
        recordId={traceRecordId}
        onClose={() => setTraceRecordId(null)}
      />
    </DialogContent>
  );
}

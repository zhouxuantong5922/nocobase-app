import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import zhCN from '../../client/locales/zh-CN.js';
import AnalyticsHubPage from '../../client/pages/analytics/index.js';

const fieldsCatalog = {
  sourceUnit: 'scm_purchase_order',
  scope: 'summary',
  fields: [
    {
      key: 'originalCurrency',
      zhLabel: '原始币种',
      enLabel: 'Original Currency',
      group: 'fx',
      dataType: 'string',
      selectable: true,
      defaultSelected: true,
      mapping: {
        scm_purchase_order: {
          rawFields: ['raw.currency_code'],
          formula: 'raw.currency_code / currency_name / currency；缺失默认 CNY',
        },
      },
    },
    {
      key: 'convertedTaxIncludedAmount',
      zhLabel: '折算含税金额',
      enLabel: 'Converted Amount (Incl. Tax)',
      group: 'converted',
      dataType: 'number',
      selectable: true,
      defaultSelected: true,
      mapping: {
        scm_purchase_order: {
          rawFields: ['raw.purchaseOrders_natSum'],
          formula: 'SUM(行 convertedAmountIncTax)',
        },
      },
    },
  ],
  excludedRawFields: [
    {
      rawField: 'moneysum',
      zhLabel: '表头原币含税合计',
      reason: '单据表头级合计字段，不得作为行金额',
    },
  ],
};

const summaryRow = {
  vendorCode: 'S9001',
  vendorName: 'Honeywell Limited',
  materialCode: 'HNW-010',
  materialName: '压力传感器',
  originalCurrency: 'USD',
  baseCurrency: 'CNY',
  exchangeRateMin: 6.7069,
  exchangeRateMax: 6.7069,
  exchangeRateAvg: 6.7069,
  latestExchangeRate: 6.7069,
  latestExchangeRateDate: '2026-12-09',
  latestExchangeRateType: '基准汇率',
  fxMissingCount: 0,
  qty: 6,
  originalTaxExcludedAmount: 252.24,
  originalTaxIncludedAmount: 252.24,
  originalMinPrice: 42.04,
  originalMaxPrice: 42.04,
  originalLatestPrice: 42.04,
  originalAvgPrice: 42.04,
  originalVariancePct: 0,
  convertedTaxExcludedAmount: 1691.75,
  convertedTaxIncludedAmount: 1691.75,
  convertedMinPrice: 281.958,
  convertedMaxPrice: 281.958,
  convertedLatestPrice: 281.958,
  convertedAvgPrice: 281.9583,
  variancePct: 0,
  orderCount: 1,
  latestDocDate: '2026-12-09',
  currency: 'USD',
  taxExcludedAmount: 1691.75,
  taxIncludedAmount: 1691.75,
  minPrice: 281.958,
  maxPrice: 281.958,
  latestPrice: 281.958,
  avgPrice: 281.9583,
};

const orderLine = {
  recordId: 'po-usd-1',
  rowUid: 'scm_purchase_order::po-usd-1::1',
  docId: 'po-usd-doc',
  lineId: 'po-usd-line',
  docCode: 'PO-USD-001',
  docDate: '2026-12-09',
  projectCode: 'PRJ-USD',
  vendorCode: 'S9001',
  vendorName: 'Honeywell Limited',
  materialCode: 'HNW-010',
  materialName: '压力传感器',
  qty: 6,
  taxRate: 0,
  originalCurrency: 'USD',
  baseCurrency: 'CNY',
  exchangeRate: 6.7069,
  exchangeRateDate: '2026-12-09',
  exchangeRateType: '基准汇率',
  fxRateSource: 'raw',
  fxMissing: false,
  originalUnitPriceExTax: 42.04,
  originalUnitPriceIncTax: 42.04,
  originalAmountExTax: 252.24,
  originalAmountIncTax: 252.24,
  convertedUnitPriceExTax: 281.958,
  convertedUnitPriceIncTax: 281.958,
  convertedAmountExTax: 1691.75,
  convertedAmountIncTax: 1691.75,
  currency: 'USD',
  unitPriceExTax: 281.958,
  unitPriceIncTax: 281.958,
  amountExTax: 1691.75,
  amountIncTax: 1691.75,
};

function answer(call: ApiCall): unknown {
  const path = call.path;
  if (call.method !== 'GET') {
    return new Response(null, { status: 404 });
  }
  if (path.includes('supplier-prices/fields')) {
    return { data: fieldsCatalog };
  }
  if (path.includes('supplier-prices/trace')) {
    return {
      data: {
        record: {
          recordId: 'po-usd-1',
          rowUid: 'scm_purchase_order::po-usd-1::1',
          docId: 'po-usd-doc',
          lineId: 'po-usd-line',
          docCode: 'PO-USD-001',
          unitKey: 'scm_purchase_order',
          dataSourceUnit: 'scm_purchase_order',
          docDate: '2026-12-09',
        },
        items: [
          {
            outputField: 'exchangeRate',
            zhLabel: '当时汇率',
            rawField: 'raw.exchRate',
            rawValue: 6.7069,
            normalizedValue: 6.7069,
            convertedValue: null,
            formula:
              '原始币种=本位币取 1；外币优先 raw.exchRate；缺失则 null 不伪造',
          },
        ],
        excludedRawFields: [
          {
            rawField: 'moneysum',
            zhLabel: '表头原币含税合计',
            reason: '单据表头级合计字段，不得作为行金额',
            rawValue: 154912.9,
          },
        ],
      },
    };
  }
  if (path.includes('supplier-prices/drilldown')) {
    return {
      data: {
        sourceUnit: 'scm_purchase_order',
        priceMode: 'tax_included',
        vendorCode: 'S9001',
        materialCode: 'HNW-010',
        materialName: '压力传感器',
        orders: [orderLine],
        peerVendors: [
          {
            vendorCode: 'S9001',
            vendorName: 'Honeywell Limited',
            originalCurrency: 'USD',
            baseCurrency: 'CNY',
            exchangeRateMin: 6.7069,
            exchangeRateMax: 6.7069,
            exchangeRateAvg: 6.7069,
            latestExchangeRate: 6.7069,
            qty: 6,
            originalMinPrice: 42.04,
            originalMaxPrice: 42.04,
            originalLatestPrice: 42.04,
            originalAvgPrice: 42.04,
            convertedMinPrice: 281.958,
            convertedMaxPrice: 281.958,
            convertedLatestPrice: 281.958,
            convertedAvgPrice: 281.9583,
            latestDocDate: '2026-12-09',
            orderCount: 1,
            isCurrentVendor: true,
            currency: 'USD',
            minPrice: 281.958,
            maxPrice: 281.958,
            latestPrice: 281.958,
            avgPrice: 281.9583,
          },
        ],
      },
    };
  }
  if (path.includes('supplier-prices')) {
    return {
      data: {
        sourceUnit: 'scm_purchase_order',
        priceMode: 'tax_included',
        currencies: ['USD'],
        kpis: {
          totalGroups: 1,
          uniqueVendors: 1,
          uniqueMaterials: 1,
          totalQty: 6,
          totalTaxExcludedAmount: 1691.75,
          totalTaxIncludedAmount: 1691.75,
          highVarianceCount: 0,
          fxMissingCount: 0,
        },
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        rows: [summaryRow],
      },
    };
  }
  return new Response(null, { status: 404 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('shows original currency and FX traceability, selects export fields, and traces a purchase order line', async () => {
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.getAttribute('href') ?? '');
  });
  const user = userEvent.setup();

  await renderWithApp(<AnalyticsHubPage />, {
    route: '/cockpit/analytics',
    locale: 'zh-CN',
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: zhCN },
    fetch: answerApi(answer),
  });

  expect(await screen.findByText('Honeywell Limited')).toBeVisible();
  expect(screen.getAllByText('原始币种').length).toBeGreaterThan(0);
  expect(screen.getAllByText('当时汇率').length).toBeGreaterThan(0);
  expect(screen.getAllByText('$252.24').length).toBeGreaterThan(0);
  expect(screen.getAllByText('¥1,691.75').length).toBeGreaterThan(0);
  expect(screen.getAllByText('6.7069').length).toBeGreaterThan(0);
  expect(
    screen.getByText(
      '原始币种、当时汇率（日期/类型）、原币单价金额与折算人民币数据完整保留并可逐行溯源；外币行按原始单据 exchRate 折算，汇率缺失时不伪造折算并显式标记。',
    ),
  ).toBeVisible();

  await user.click(
    screen.getByRole('button', { name: /导出 CSV（可选字段，当前 1 条）/ }),
  );
  const pickerDialog = await screen.findByRole('dialog');
  expect(
    within(pickerDialog).getByText('CSV 导出字段选择 — 采购价格聚合表'),
  ).toBeVisible();
  expect(
    within(pickerDialog).getAllByText(/currency_code/).length,
  ).toBeGreaterThan(0);
  expect(
    within(pickerDialog).getAllByText(/purchaseOrders_natSum/).length,
  ).toBeGreaterThan(0);
  expect(within(pickerDialog).getByText(/已选 2 \/ 2 个字段/)).toBeVisible();

  const checkboxes = within(pickerDialog).getAllByRole('checkbox');
  expect(checkboxes).toHaveLength(2);
  await user.click(checkboxes[0]!);
  expect(within(pickerDialog).getByText(/已选 1 \/ 2 个字段/)).toBeVisible();

  await user.click(
    within(pickerDialog).getByRole('button', { name: /导出 CSV（1 列）/ }),
  );
  await waitFor(() => expect(downloads).toHaveLength(1));
  expect(downloads[0]).toContain('/api/analytics/supplier-prices/export?');
  expect(downloads[0]).toContain('fields=convertedTaxIncludedAmount');

  await user.click(screen.getByRole('button', { name: /比价 \/ 明细 \(1\)/ }));
  const drillDialog = await screen.findByRole('dialog');
  expect(await within(drillDialog).findByText('PO-USD-001')).toBeVisible();
  expect(within(drillDialog).getAllByText('$252.24').length).toBeGreaterThan(0);
  expect(within(drillDialog).getAllByText('6.7069').length).toBeGreaterThan(0);

  await user.click(within(drillDialog).getByRole('button', { name: '溯源' }));
  expect(await screen.findByText('原始数据溯源')).toBeVisible();
  expect(await screen.findByText('raw.exchRate')).toBeVisible();
  expect(screen.getAllByText(/154912\.9/).length).toBeGreaterThan(0);
});

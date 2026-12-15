// @vitest-environment node
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { databaseManagerToken } from '@nocobase/db';
import { createStandaloneServer } from '../../server/standalone.js';

process.env.APP_PUBLIC_ORIGIN = 'http://localhost';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

test('Supplier purchase price analysis: authz, tax modes, drilldown peer comparison, and CSV export', async ({
  testApp,
}) => {
  const unauthResp = await testApp.fetch(
    new Request('http://localhost/api/analytics/supplier-prices'),
  );
  expect(unauthResp.status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const db = testApp.application.container.resolve(databaseManagerToken);
  const recRepo = db.connection().repository('syncYsRecords');
  const now = new Date();

  await recRepo.createOne({
    values: {
      id: 'po-ana-1',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'scm_purchase_order::po-1::1',
      docId: 'po-1',
      docCode: 'PO-2026-001',
      docDate: '2026-11-15',
      partnerName: 'DEMCO IND',
      projectCode: 'PRJ-01',
      materialCode: '0105069',
      materialName: '声光报警器',
      qty: 200,
      amount: 5580,
      status: 'approved',
      isMock: true,
      rawPayload: JSON.stringify({
        vendor_code: 'S0005',
        currency_code: 'CNY',
        qty: 200,
        oriUnitPrice: 24.6903,
        oriTaxUnitPrice: 27.9,
        taxRate: 13,
      }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'po-ana-2',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'scm_purchase_order::po-2::1',
      docId: 'po-2',
      docCode: 'PO-2026-002',
      docDate: '2026-12-08',
      partnerName: 'DEMCO IND',
      projectCode: 'PRJ-02',
      materialCode: '0105069',
      materialName: '声光报警器',
      qty: 100,
      amount: 4300,
      status: 'approved',
      isMock: true,
      rawPayload: JSON.stringify({
        vendor_code: 'S0005',
        currency_code: 'CNY',
        qty: 100,
        oriUnitPrice: 38.0531,
        oriTaxUnitPrice: 43.0,
        taxRate: 13,
      }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'po-ana-3',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'scm_purchase_order::po-3::1',
      docId: 'po-3',
      docCode: 'PO-2026-003',
      docDate: '2026-12-01',
      partnerName: 'Ampac Pty Ltd',
      projectCode: 'PRJ-02',
      materialCode: '0105069',
      materialName: '声光报警器',
      qty: 50,
      amount: 2750,
      status: 'approved',
      isMock: true,
      rawPayload: JSON.stringify({
        vendor_code: 'S0002',
        currency_code: 'CNY',
        qty: 50,
        oriUnitPrice: 48.6726,
        oriTaxUnitPrice: 55.0,
        taxRate: 13,
      }),
      syncedAt: now,
    },
  });

  const listResp = await admin.fetch(
    '/analytics/supplier-prices?priceMode=tax_included&dateFrom=2026-11-01&dateTo=2026-12-31',
  );
  expect(listResp.status).toBe(200);
  const listJson = (await listResp.json()) as {
    data: {
      kpis: { totalGroups: number; highVarianceCount: number };
      rows: Array<{
        vendorCode: string;
        materialCode: string;
        qty: number;
        taxIncludedAmount: number;
        minPrice: number;
        maxPrice: number;
        latestPrice: number;
        avgPrice: number;
        variancePct: number;
      }>;
    };
  };
  expect(listJson.data.kpis.totalGroups).toBe(2);
  expect(listJson.data.kpis.highVarianceCount).toBe(1);

  const demco = listJson.data.rows.find((r) => r.vendorCode === 'S0005');
  expect(demco).toBeDefined();
  expect(demco?.qty).toBe(300);
  expect(demco?.taxIncludedAmount).toBe(9880);
  expect(demco?.minPrice).toBe(27.9);
  expect(demco?.maxPrice).toBe(43);
  expect(demco?.latestPrice).toBe(43);
  expect(demco?.avgPrice).toBeCloseTo(32.9333, 3);
  expect(demco?.variancePct).toBeCloseTo(54.12, 1);

  // Drilldown + peer vendor comparison
  const drillResp = await admin.fetch(
    '/analytics/supplier-prices/drilldown?vendorCode=S0005&materialCode=0105069&priceMode=tax_included',
  );
  expect(drillResp.status).toBe(200);
  const drillJson = (await drillResp.json()) as {
    data: {
      orders: Array<{ docCode: string }>;
      peerVendors: Array<{ vendorCode: string; avgPrice: number }>;
    };
  };
  expect(drillJson.data.orders).toHaveLength(2);
  expect(drillJson.data.orders[0]?.docCode).toBe('PO-2026-002');
  expect(drillJson.data.peerVendors).toHaveLength(2);
  expect(drillJson.data.peerVendors[0]?.vendorCode).toBe('S0005');

  // UTF-8 BOM CSV export
  const csvResp = await admin.fetch(
    '/analytics/supplier-prices/export?priceMode=tax_excluded',
  );
  expect(csvResp.status).toBe(200);
  const bytes = new Uint8Array(await csvResp.arrayBuffer());
  expect(bytes[0]).toBe(0xef);
  expect(bytes[1]).toBe(0xbb);
  expect(bytes[2]).toBe(0xbf);
  const text = new TextDecoder().decode(bytes);
  expect(text).toContain('供应商编码');
  expect(text).toContain('S0005');
});

test('Purchase order traceability: original currency, FX rate, dual amounts, complete mapping, trace and selectable CSV export', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const db = testApp.application.container.resolve(databaseManagerToken);
  const recRepo = db.connection().repository('syncYsRecords');
  const now = new Date();

  await recRepo.createOne({
    values: {
      id: 'po-usd-1',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'scm_purchase_order::po-usd-1::1',
      docId: 'po-usd-doc',
      lineId: 'po-usd-line',
      docCode: 'PO-USD-001',
      docDate: '2026-12-09',
      partnerName: 'Honeywell Limited',
      projectCode: 'PRJ-USD',
      materialCode: 'HNW-010',
      materialName: '压力传感器',
      qty: 6,
      amount: 1691.75,
      status: 'approved',
      isMock: true,
      rawPayload: JSON.stringify({
        code: 'PO-USD-001',
        vouchdate: '2026-12-09 00:00:00',
        vendor_code: 'S9001',
        vendor_name: 'Honeywell Limited',
        product_cCode: 'HNW-010',
        product_cName: '压力传感器',
        purchaseOrders_priceQty: 6,
        qty: 6,
        taxRate: 0,
        currency_code: 'USD',
        natCurrency_code: 'CNY',
        exchRate: 6.7069,
        exchRateDate: '2026-12-09 00:00:00',
        exchRateType_name: '基准汇率',
        oriUnitPrice: 42.04,
        oriTaxUnitPrice: 42.04,
        purchaseOrders_natUnitPrice: 281.958,
        purchaseOrders_natTaxUnitPrice: 281.958,
        listOriSum: 252.24,
        listOriTax: 0,
        purchaseOrders_natMoney: 1691.75,
        purchaseOrders_natSum: 1691.75,
        moneysum: 154912.9,
        oriSum: 154912.9,
        oriTax: 0,
        natTax: 0,
      }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'po-eur-1',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'scm_purchase_order::po-eur-1::1',
      docId: 'po-eur-doc',
      lineId: 'po-eur-line',
      docCode: 'PO-EUR-001',
      docDate: '2026-12-10',
      partnerName: 'Euro Vendor',
      projectCode: 'PRJ-EUR',
      materialCode: 'HNW-020',
      materialName: '温度变送器',
      qty: 2,
      amount: 20,
      status: 'approved',
      isMock: true,
      rawPayload: JSON.stringify({
        code: 'PO-EUR-001',
        vendor_code: 'S9002',
        vendor_name: 'Euro Vendor',
        product_cCode: 'HNW-020',
        product_cName: '温度变送器',
        qty: 2,
        taxRate: 0,
        currency_code: 'EUR',
        natCurrency_code: 'CNY',
        oriUnitPrice: 10,
        oriTaxUnitPrice: 10,
        listOriSum: 20,
        listOriTax: 0,
      }),
      syncedAt: now,
    },
  });

  const unauthFields = await testApp.fetch(
    new Request('http://localhost/api/analytics/supplier-prices/fields'),
  );
  expect(unauthFields.status).toBe(401);
  const unauthTrace = await testApp.fetch(
    new Request(
      'http://localhost/api/analytics/supplier-prices/trace?recordId=po-usd-1',
    ),
  );
  expect(unauthTrace.status).toBe(401);

  const listResp = await admin.fetch(
    '/analytics/supplier-prices?priceMode=tax_included&dateFrom=2026-12-09&dateTo=2026-12-31',
  );
  expect(listResp.status).toBe(200);
  const listJson = (await listResp.json()) as {
    data: {
      kpis: {
        totalGroups: number;
        totalTaxIncludedAmount: number;
        fxMissingCount: number;
      };
      rows: Array<{
        originalCurrency: string;
        baseCurrency: string;
        exchangeRateMin: number | null;
        exchangeRateMax: number | null;
        exchangeRateAvg: number | null;
        latestExchangeRate: number | null;
        latestExchangeRateDate: string | null;
        latestExchangeRateType: string | null;
        fxMissingCount: number;
        qty: number;
        originalTaxExcludedAmount: number;
        originalTaxIncludedAmount: number;
        originalMinPrice: number;
        convertedTaxExcludedAmount: number;
        convertedTaxIncludedAmount: number;
        convertedMinPrice: number | null;
        convertedAvgPrice: number | null;
        currency: string;
        taxIncludedAmount: number;
        minPrice: number | null;
        taxExcludedAmount: number;
      }>;
    };
  };
  expect(listJson.data.kpis.totalGroups).toBe(2);
  expect(listJson.data.kpis.totalTaxIncludedAmount).toBe(1691.75);
  expect(listJson.data.kpis.fxMissingCount).toBe(1);

  const usd = listJson.data.rows.find((r) => r.originalCurrency === 'USD');
  expect(usd).toBeDefined();
  expect(usd?.baseCurrency).toBe('CNY');
  expect(usd?.exchangeRateMin).toBe(6.7069);
  expect(usd?.exchangeRateMax).toBe(6.7069);
  expect(usd?.exchangeRateAvg).toBe(6.7069);
  expect(usd?.latestExchangeRate).toBe(6.7069);
  expect(usd?.latestExchangeRateDate).toBe('2026-12-09');
  expect(usd?.latestExchangeRateType).toBe('基准汇率');
  expect(usd?.fxMissingCount).toBe(0);
  expect(usd?.qty).toBe(6);
  expect(usd?.originalTaxExcludedAmount).toBe(252.24);
  expect(usd?.originalTaxIncludedAmount).toBe(252.24);
  expect(usd?.originalMinPrice).toBe(42.04);
  expect(usd?.convertedTaxExcludedAmount).toBe(1691.75);
  expect(usd?.convertedTaxIncludedAmount).toBe(1691.75);
  expect(usd?.convertedMinPrice).toBe(281.958);
  expect(usd?.convertedAvgPrice).toBeCloseTo(281.9583, 3);
  expect(usd?.currency).toBe('USD');
  expect(usd?.taxIncludedAmount).toBe(1691.75);
  expect(usd?.minPrice).toBe(281.958);
  expect(usd?.taxExcludedAmount).toBe(1691.75);

  const eur = listJson.data.rows.find((r) => r.originalCurrency === 'EUR');
  expect(eur).toBeDefined();
  expect(eur?.fxMissingCount).toBe(1);
  expect(eur?.exchangeRateAvg).toBeNull();
  expect(eur?.latestExchangeRate).toBeNull();
  expect(eur?.originalTaxIncludedAmount).toBe(20);
  expect(eur?.convertedTaxIncludedAmount).toBe(0);
  expect(eur?.convertedMinPrice).toBeNull();

  const usdOnly = await admin.fetch(
    '/analytics/supplier-prices?priceMode=tax_included&currency=USD',
  );
  const usdOnlyJson = (await usdOnly.json()) as {
    data: { rows: Array<{ originalCurrency: string }> };
  };
  expect(usdOnlyJson.data.rows).toHaveLength(1);
  expect(usdOnlyJson.data.rows[0]?.originalCurrency).toBe('USD');

  // Complete field catalog + mapping coverage for every source unit
  for (const scope of ['summary', 'drilldown'] as const) {
    const fieldsResp = await admin.fetch(
      `/analytics/supplier-prices/fields?sourceUnit=scm_purchase_order&scope=${scope}`,
    );
    expect(fieldsResp.status).toBe(200);
    const fieldsJson = (await fieldsResp.json()) as {
      data: {
        sourceUnit: string;
        fields: Array<{
          key: string;
          selectable: boolean;
          mapping: Record<
            string,
            { rawFields: string[]; deriveFrom?: string; formula: string }
          >;
        }>;
        excludedRawFields: Array<{ rawField: string; reason: string }>;
      };
    };
    expect(fieldsJson.data.sourceUnit).toBe('scm_purchase_order');
    expect(fieldsJson.data.fields.length).toBeGreaterThan(10);
    for (const field of fieldsJson.data.fields) {
      for (const unit of [
        'scm_purchase_order',
        'scm_pur_in',
        'mfg_subcontract_order',
      ]) {
        const mapping = field.mapping[unit];
        expect(mapping).toBeDefined();
        expect(Boolean(mapping?.rawFields.length || mapping?.deriveFrom)).toBe(
          true,
        );
        expect(mapping?.formula.length).toBeGreaterThan(0);
      }
    }
    expect(
      fieldsJson.data.excludedRawFields.some(
        (item) => item.rawField === 'moneysum',
      ),
    ).toBe(true);
  }

  const aliasFields = await admin.fetch(
    '/analytics/supplier-prices/fields?sourceUnit=scm_purchase_in&scope=summary',
  );
  const aliasFieldsJson = (await aliasFields.json()) as {
    data: { sourceUnit: string };
  };
  expect(aliasFieldsJson.data.sourceUnit).toBe('scm_pur_in');

  // Line-level traceability mapping
  const traceResp = await admin.fetch(
    '/analytics/supplier-prices/trace?recordId=po-usd-1',
  );
  expect(traceResp.status).toBe(200);
  const traceJson = (await traceResp.json()) as {
    data: {
      record: { recordId: string; unitKey: string; lineId: string };
      items: Array<{
        outputField: string;
        rawField: string;
        rawValue: unknown;
        normalizedValue: unknown;
        convertedValue: unknown;
      }>;
      excludedRawFields: Array<{ rawField: string; rawValue: unknown }>;
    };
  };
  expect(traceJson.data.record.recordId).toBe('po-usd-1');
  expect(traceJson.data.record.unitKey).toBe('scm_purchase_order');
  const traceItem = (key: string) =>
    traceJson.data.items.find((item) => item.outputField === key);
  expect(traceItem('exchangeRate')).toMatchObject({
    rawField: 'raw.exchRate',
    rawValue: 6.7069,
    normalizedValue: 6.7069,
  });
  expect(traceItem('originalCurrency')).toMatchObject({
    rawField: 'raw.currency_code',
    rawValue: 'USD',
    normalizedValue: 'USD',
    convertedValue: 'CNY',
  });
  expect(traceItem('originalUnitPriceIncTax')).toMatchObject({
    rawField: 'raw.oriTaxUnitPrice',
    rawValue: 42.04,
    normalizedValue: 42.04,
    convertedValue: 281.958,
  });
  expect(traceItem('convertedAmountIncTax')).toMatchObject({
    rawField: 'raw.purchaseOrders_natSum',
    rawValue: 1691.75,
    normalizedValue: 1691.75,
  });
  expect(
    traceJson.data.excludedRawFields.find(
      (item) => item.rawField === 'moneysum',
    )?.rawValue,
  ).toBe(154912.9);

  const missingTrace = await admin.fetch(
    '/analytics/supplier-prices/trace?recordId=does-not-exist',
  );
  expect(missingTrace.status).toBe(404);

  // Drilldown carries original, converted and traceability fields
  const drillResp = await admin.fetch(
    '/analytics/supplier-prices/drilldown?sourceUnit=scm_purchase_order&priceMode=tax_included&vendorCode=S9001&materialCode=HNW-010&currency=USD&dateFrom=2026-12-09&dateTo=2026-12-31',
  );
  expect(drillResp.status).toBe(200);
  const drillJson = (await drillResp.json()) as {
    data: {
      orders: Array<{
        recordId: string;
        lineId: string;
        docCode: string;
        originalCurrency: string;
        baseCurrency: string;
        exchangeRate: number | null;
        exchangeRateDate: string | null;
        exchangeRateType: string | null;
        fxRateSource: string;
        fxMissing: boolean;
        originalUnitPriceExTax: number;
        originalUnitPriceIncTax: number;
        originalAmountExTax: number;
        originalAmountIncTax: number;
        convertedUnitPriceExTax: number;
        convertedUnitPriceIncTax: number;
        convertedAmountExTax: number;
        convertedAmountIncTax: number;
        currency: string;
      }>;
      peerVendors: Array<{
        originalCurrency: string;
        originalAvgPrice: number;
        convertedAvgPrice: number;
        exchangeRateAvg: number | null;
        isCurrentVendor: boolean;
      }>;
    };
  };
  expect(drillJson.data.orders).toHaveLength(1);
  expect(drillJson.data.orders[0]).toMatchObject({
    recordId: 'po-usd-1',
    lineId: 'po-usd-line',
    docCode: 'PO-USD-001',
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
  });
  expect(drillJson.data.peerVendors).toHaveLength(1);
  expect(drillJson.data.peerVendors[0]).toMatchObject({
    originalCurrency: 'USD',
    originalAvgPrice: 42.04,
    convertedAvgPrice: 281.9583,
    exchangeRateAvg: 6.7069,
    isCurrentVendor: true,
  });

  // Selectable CSV export (summary + drilldown) and unknown field rejection
  const exportResp = await admin.fetch(
    '/analytics/supplier-prices/export?priceMode=tax_included&dateFrom=2026-12-09&dateTo=2026-12-31&fields=originalCurrency,exchangeRateAvg,originalTaxIncludedAmount,convertedTaxIncludedAmount',
  );
  expect(exportResp.status).toBe(200);
  const exportBytes = new Uint8Array(await exportResp.arrayBuffer());
  expect(exportBytes[0]).toBe(0xef);
  const exportText = new TextDecoder().decode(exportBytes);
  expect(exportText).toContain(
    '原始币种,加权平均汇率,原币含税金额,折算含税金额',
  );
  expect(exportText).toContain('USD,6.7069,252.24,1691.75');
  expect(exportText).not.toContain('供应商编码');

  const badFieldResp = await admin.fetch(
    '/analytics/supplier-prices/export?fields=notARealField',
  );
  expect(badFieldResp.status).toBe(400);

  const drillExportResp = await admin.fetch(
    '/analytics/supplier-prices/drilldown/export?sourceUnit=scm_purchase_order&priceMode=tax_included&vendorCode=S9001&materialCode=HNW-010&currency=USD&fields=recordId,docCode,originalCurrency,exchangeRate,originalAmountIncTax,convertedAmountIncTax',
  );
  expect(drillExportResp.status).toBe(200);
  const drillExportText = new TextDecoder().decode(
    new Uint8Array(await drillExportResp.arrayBuffer()),
  );
  expect(drillExportText).toContain(
    '镜像记录主键,单据编号,原始币种,当时汇率,原币含税金额,折算本位币含税金额',
  );
  expect(drillExportText).toContain(
    'po-usd-1,PO-USD-001,USD,6.7069,252.24,1691.75',
  );
});

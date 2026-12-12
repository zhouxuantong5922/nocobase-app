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

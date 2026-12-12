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

const JSON_HEADERS = {
  'content-type': 'application/json',
  origin: 'http://localhost',
};

test('Full-chain gross margin wide table, 4 quality checks, selection summary, price/qty variance attribution, and CSV export', async ({
  testApp,
}) => {
  const unauthResp = await testApp.fetch(
    new Request('http://localhost/api/gross-margin/overview'),
  );
  expect(unauthResp.status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const db = testApp.application.container.resolve(databaseManagerToken);
  const recRepo = db.connection().repository('syncYsRecords');
  const now = new Date();

  // 1. BOM-backed project order
  await recRepo.createOne({
    values: {
      id: 'gm-so-1',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'sales_order::gm-so-1::1',
      docId: 'gm-so-1',
      docCode: 'IMX2612TEST-001',
      docDate: '2026-12-01',
      partnerName: '测试储能客户A',
      projectCode: 'PRJ-GM-01',
      ownerName: '张三',
      materialCode: 'SET-CAB-01',
      materialName: '成套气体灭火柜',
      qty: 2,
      amount: 22600,
      status: 'ENDORDER',
      isMock: true,
      rawPayload: JSON.stringify({
        code: 'IMX2612TEST-001',
        orderDetailId: 'line-1',
        projectId_code: 'PRJ-GM-01',
        projectId_name: '测试储能项目A',
        orderDefineCharacter__TR05_name: '储能项目',
        saleDepartmentId_name: '储能1组',
        qty: 2,
        sendQty: 2,
        oriSum: 22600,
        taxRate: 13,
      }),
      syncedAt: now,
    },
  });

  // 2. FXM non-project spare order (no BOM -> stock price fallback)
  await recRepo.createOne({
    values: {
      id: 'gm-so-fxm',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'sales_order::gm-so-fxm::1',
      docId: 'gm-so-fxm',
      docCode: 'IMX2612FXM-002',
      docDate: '2026-12-05',
      partnerName: '备件客户B',
      projectCode: 'FXM',
      ownerName: '李四',
      materialCode: 'SPARE-VALVE-01',
      materialName: '通用电磁阀',
      qty: 10,
      amount: 11300,
      status: 'ENDORDER',
      isMock: true,
      rawPayload: JSON.stringify({
        code: 'IMX2612FXM-002',
        orderDetailId: 'line-fxm',
        projectId_code: 'FXM',
        orderDefineCharacter__TR05_name: '非项目销售',
        saleDepartmentId_name: '客服部',
        qty: 10,
        sendQty: 10,
        oriSum: 11300,
        taxRate: 13,
      }),
      syncedAt: now,
    },
  });

  // 3. Draft (开立) order should be excluded
  await recRepo.createOne({
    values: {
      id: 'gm-so-draft',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'sales_order::gm-so-draft::1',
      docId: 'gm-so-draft',
      docCode: 'IMX2612DRAFT-003',
      docDate: '2026-12-06',
      partnerName: '草稿客户',
      projectCode: 'PRJ-DRAFT',
      materialCode: 'SET-CAB-01',
      qty: 1,
      amount: 11300,
      status: '开立',
      isMock: true,
      rawPayload: JSON.stringify({
        code: 'IMX2612DRAFT-003',
        statusCode: '开立',
        qty: 1,
        oriSum: 11300,
      }),
      syncedAt: now,
    },
  });

  // BOM + inventory cost + PO + actual material out
  await recRepo.createOne({
    values: {
      id: 'gm-bom-1',
      domainGroup: 'mfg',
      unitKey: 'mfg_bom',
      rowUid: 'mfg_bom::gm-bom-1::1',
      docId: 'gm-bom-1',
      docCode: 'SET-CAB-01',
      docDate: '2026-01-01',
      projectCode: 'PRJ-GM-01',
      materialCode: 'COMP-SENSOR-01',
      materialName: '压力传感器',
      qty: 5,
      amount: 0,
      isMock: true,
      rawPayload: JSON.stringify({
        productCode: 'SET-CAB-01',
        bomComponent_productCode: 'COMP-SENSOR-01',
        bomComponent_productName: '压力传感器',
        BomComponent_numeratorQuantity: 5,
        BomComponent_denominatorQuantity: 1,
      }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'gm-ic-1',
      domainGroup: 'fin',
      unitKey: 'fin_inventory_cost',
      rowUid: 'fin_inventory_cost::ic-1',
      docId: 'ic-1',
      docCode: 'IC-1',
      docDate: '2026-12-01',
      materialCode: 'COMP-SENSOR-01',
      qty: 0,
      amount: 0,
      isMock: true,
      rawPayload: JSON.stringify({ price: 500 }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'gm-ic-2',
      domainGroup: 'fin',
      unitKey: 'fin_inventory_cost',
      rowUid: 'fin_inventory_cost::ic-2',
      docId: 'ic-2',
      docCode: 'IC-2',
      docDate: '2026-12-01',
      materialCode: 'SPARE-VALVE-01',
      qty: 0,
      amount: 0,
      isMock: true,
      rawPayload: JSON.stringify({ price: 600 }),
      syncedAt: now,
    },
  });

  // Actual material out: 12 pcs (2 pcs over BOM std 10) at 600/pc (100/pc price increase) = 7200
  await recRepo.createOne({
    values: {
      id: 'gm-mo-1',
      domainGroup: 'scm',
      unitKey: 'scm_material_out',
      rowUid: 'scm_material_out::mo-1',
      docId: 'mo-1',
      docCode: 'CLLK-GM-001',
      docDate: '2026-12-08',
      projectCode: 'PRJ-GM-01',
      materialCode: 'COMP-SENSOR-01',
      materialName: '压力传感器',
      qty: 12,
      amount: 7200,
      isMock: true,
      rawPayload: JSON.stringify({ natMoney: 7200 }),
      syncedAt: now,
    },
  });

  const refreshResp = await admin.fetch('/gross-margin/refresh', {
    method: 'POST',
    headers: JSON_HEADERS,
  });
  expect(refreshResp.status).toBe(200);

  const ovResp = await admin.fetch('/gross-margin/overview?basis=order');
  expect(ovResp.status).toBe(200);
  const ovJson = (await ovResp.json()) as {
    data: {
      kpis: { orderCount: number; orderExclTaxAmt: number };
      qualityChecks: { fxmCoverage: { fxmCoveragePct: number } };
      bySalesType: Array<{ key: string }>;
      rows: Array<{ orderNo: string; costBasis: string }>;
    };
  };
  // Draft excluded -> only 2 orders (20,000 + 10,000 = 30,000 ex-tax)
  expect(ovJson.data.kpis.orderCount).toBe(2);
  expect(ovJson.data.kpis.orderExclTaxAmt).toBe(30000);
  expect(ovJson.data.qualityChecks.fxmCoverage.fxmCoveragePct).toBe(100);
  expect(ovJson.data.bySalesType.map((s) => s.key)).toContain('储能项目');
  expect(ovJson.data.bySalesType.map((s) => s.key)).toContain('非项目销售');

  // Selection summary for free-checked orders
  const selResp = await admin.fetch('/gross-margin/selection-summary', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ orderNos: ['IMX2612TEST-001', 'IMX2612FXM-002'] }),
  });
  expect(selResp.status).toBe(200);
  const selJson = (await selResp.json()) as {
    data: { selectedOrderCount: number; orderExclTaxAmt: number };
  };
  expect(selJson.data.selectedOrderCount).toBe(2);
  expect(selJson.data.orderExclTaxAmt).toBe(30000);

  // 4-layer drilldown: price variance = (600-500)*10 = 1000, qty variance = (12-10)*500 = 1000
  const drillResp = await admin.fetch(
    '/gross-margin/drilldown?orderNo=IMX2612TEST-001',
  );
  expect(drillResp.status).toBe(200);
  const drillJson = (await drillResp.json()) as {
    data: {
      attribution: { priceVarianceTotal: number; qtyVarianceTotal: number };
    };
  };
  expect(drillJson.data.attribution.priceVarianceTotal).toBe(1000);
  expect(drillJson.data.attribution.qtyVarianceTotal).toBe(1000);

  // UTF-8 BOM CSV export
  const csvResp = await admin.fetch('/gross-margin/export');
  expect(csvResp.status).toBe(200);
  const bytes = new Uint8Array(await csvResp.arrayBuffer());
  expect(bytes[0]).toBe(0xef);
  expect(bytes[1]).toBe(0xbb);
  expect(bytes[2]).toBe(0xbf);
  const text = new TextDecoder().decode(bytes);
  expect(text).toContain('销售订单号');
  expect(text).toContain('IMX2612TEST-001');
});

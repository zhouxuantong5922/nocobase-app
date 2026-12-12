// @vitest-environment node
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { databaseManagerToken } from '@nocobase/db';
import { refreshMrpProjectMarginsCache } from '../../server/services/mrp-cache.js';
import { createStandaloneServer } from '../../server/standalone.js';

process.env.APP_PUBLIC_ORIGIN = 'http://localhost';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

const ORIGIN_HEADERS = {
  'content-type': 'application/json',
  origin: 'http://localhost',
};

test('MRP net requirement explosion, MOQ obsolescence risk, soft reservations, BOM diff, 3-stage margin, and CSV exports work end-to-end', async ({
  testApp,
}) => {
  // 0. Unauthenticated requests are rejected with 401
  const unauthResp = await testApp.fetch(
    new Request('http://localhost/api/mrp/overview'),
  );
  expect(unauthResp.status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);

  // Seed deterministic YS records for SO, stock, weighted cost, PO, and actual material out
  const db = testApp.application.container.resolve(databaseManagerToken);
  const recRepo = db.connection().repository('syncYsRecords');
  const now = new Date();
  await recRepo.createOne({
    values: {
      id: 'test-so-1',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'so-mrp-1',
      docId: 'so-1',
      lineId: '1',
      docCode: 'XSDD-MRP-001',
      docDate: '2026-12-01',
      pubts: '2026-12-01 10:00:00',
      status: 'APPROVED',
      orgName: '铁人成套',
      partnerName: '测试能源客户',
      projectCode: 'PRJ-MRP-001',
      ownerName: '张销售',
      materialCode: 'CABINET-01',
      materialName: '气体灭火控制柜',
      qty: 2,
      amount: 11300,
      isMock: true,
      rawPayload: JSON.stringify({
        qty: 2,
        sendQty: 0,
        oriSum: 11300,
        taxRate: 13,
        skuCode: 'CABINET-01',
      }),
      syncedAt: now,
    },
  });
  await recRepo.createOne({
    values: {
      id: 'test-stk-1',
      domainGroup: 'scm',
      unitKey: 'scm_current_stock',
      rowUid: 'stk-mrp-1',
      docId: 'stk-1',
      lineId: '1',
      docCode: 'STK-1',
      docDate: '2026-12-01',
      pubts: '2026-12-01 10:00:00',
      status: 'OK',
      orgName: '铁人成套',
      partnerName: '主仓',
      projectCode: null,
      ownerName: null,
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      qty: 3,
      amount: 0,
      isMock: true,
      rawPayload: JSON.stringify({
        product_code: 'SENSOR-DED',
        product_name: '专用压力传感器',
        currentqty: 3,
        availableqty: 3,
      }),
      syncedAt: now,
    },
  });
  await recRepo.createOne({
    values: {
      id: 'test-cost-1',
      domainGroup: 'fin',
      unitKey: 'fin_inventory_cost',
      rowUid: 'cost-mrp-1',
      docId: 'cost-1',
      lineId: '1',
      docCode: 'COST-1',
      docDate: '2026-12-01',
      pubts: '2026-12-01 10:00:00',
      status: 'OK',
      orgName: '铁人成套',
      partnerName: '主仓',
      projectCode: null,
      ownerName: null,
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      qty: 3,
      amount: 1500,
      isMock: true,
      rawPayload: JSON.stringify({
        productCode: 'SENSOR-DED',
        num: 3,
        price: 500,
        money: 1500,
      }),
      syncedAt: now,
    },
  });
  await recRepo.createOne({
    values: {
      id: 'test-matout-1',
      domainGroup: 'scm',
      unitKey: 'scm_material_out',
      rowUid: 'matout-mrp-1',
      docId: 'mo-1',
      lineId: '1',
      docCode: 'CLLK-001',
      docDate: '2026-12-05',
      pubts: '2026-12-05 10:00:00',
      status: 'OK',
      orgName: '铁人成套',
      partnerName: '车间',
      projectCode: 'PRJ-MRP-001',
      ownerName: '李工',
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      qty: 2,
      amount: 1200,
      isMock: true,
      rawPayload: JSON.stringify({ natMoney: 1200 }),
      syncedAt: now,
    },
  });

  await recRepo.createOne({
    values: {
      id: 'test-po-header-trap',
      domainGroup: 'scm',
      unitKey: 'scm_purchase_order',
      rowUid: 'po-mrp-header-trap',
      docId: 'po-1',
      lineId: '1',
      docCode: 'CGDD-001',
      docDate: '2026-12-02',
      pubts: '2026-12-02 10:00:00',
      status: 'APPROVED',
      orgName: '铁人成套',
      partnerName: '测试供应商',
      projectCode: 'PRJ-MRP-001',
      ownerName: '采购员',
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      qty: 10,
      amount: 6780,
      isMock: true,
      rawPayload: JSON.stringify({
        qty: 10,
        totalInQty: 10,
        rowClose: true,
        oriSum: 3899990.62,
        oriUnitPrice: 600,
        oriTaxUnitPrice: 678,
        taxRate: 13,
      }),
      isMock: true,
      syncedAt: now,
    },
  });

  // 1. Configure dedicated part policy: MOQ = 5, defaultUnitPrice = 600, obsolescenceRate = 1.0
  const polResp = await admin.fetch('/mrp/policies', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      isDedicated: true,
      moq: 5,
      mpq: 1,
      safetyStock: 0,
      leadTimeDays: 14,
      defaultUnitPrice: 600,
      obsolescenceRate: 1,
    }),
  });
  expect(polResp.status).toBe(200);

  // 2. Another project holds a soft reservation of 2 units on SENSOR-DED (leaving effectiveAvailable = 3 - 2 = 1)
  const resResp = await admin.fetch('/mrp/reservations', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      projectCode: 'PRJ-OTHER-999',
      materialCode: 'SENSOR-DED',
      materialName: '专用压力传感器',
      reservedQty: 2,
      priority: 1,
    }),
  });
  expect(resResp.status).toBe(200);

  // 3. Create two engineering BOM snapshots (V1.0 and V1.1) and diff them
  const snap1Resp = await admin.fetch('/mrp/bom-snapshots', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      projectCode: 'PRJ-MRP-001',
      parentMaterialCode: 'CABINET-01',
      parentMaterialName: '气体灭火控制柜',
      versionLabel: 'V1.0',
      lines: [
        {
          componentCode: 'SENSOR-DED',
          componentName: '专用压力传感器',
          unitQty: 1,
          scrapRate: 0,
          unitPrice: 600,
        },
      ],
    }),
  });
  expect(snap1Resp.status).toBe(200);
  const snap1 = (await snap1Resp.json()) as { data: { id: string } };

  const snap2Resp = await admin.fetch('/mrp/bom-snapshots', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      projectCode: 'PRJ-MRP-001',
      parentMaterialCode: 'CABINET-01',
      parentMaterialName: '气体灭火控制柜',
      versionLabel: 'V1.1',
      lines: [
        {
          componentCode: 'SENSOR-DED',
          componentName: '专用压力传感器',
          unitQty: 1.5,
          scrapRate: 0,
          unitPrice: 600,
        },
        {
          componentCode: 'VALVE-GEN',
          componentName: '通用电磁阀',
          unitQty: 2,
          scrapRate: 0,
          unitPrice: 300,
        },
      ],
    }),
  });
  expect(snap2Resp.status).toBe(200);
  const snap2 = (await snap2Resp.json()) as { data: { id: string } };

  const diffResp = await admin.fetch(
    `/mrp/bom-snapshots/diff?fromId=${snap1.data.id}&toId=${snap2.data.id}&referenceRevenueExTax=10000`,
  );
  expect(diffResp.status).toBe(200);
  const diffJson = (await diffResp.json()) as {
    data: {
      totalCostDelta: number;
      marginImpactPct: number;
      addedCount: number;
    };
  };
  expect(diffJson.data.addedCount).toBe(1);
  expect(diffJson.data.totalCostDelta).toBe(900);
  expect(diffJson.data.marginImpactPct).toBe(-9);

  // 4. Run MRP simulation on PRJ-MRP-001 using V1.0 (qty=2 * 1 = 2 gross; effAvail=1 -> netReq=1 -> MOQ=5 -> excess=4 -> obsolescence=4*600=2400)
  const simResp = await admin.fetch('/mrp/simulate', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      demandScope: 'project',
      targetCode: 'PRJ-MRP-001',
      bomSnapshotId: snap1.data.id,
      marginRedlinePct: 18,
      laborOverheadPct: 8,
    }),
  });
  expect(simResp.status).toBe(200);
  const simJson = (await simResp.json()) as {
    data: {
      run: {
        id: string;
        shortageItemsCount: number;
        totalObsolescenceCost: number;
        stage2BookMarginPct: number;
        stage2RiskMarginPct: number;
        stage3ActualMarginPct: number;
      };
      purchaseSuggestions: Array<{
        materialCode: string;
        grossRequirement: number;
        otherReservedQty: number;
        effectiveAvailable: number;
        netRequirement: number;
        suggestedPurchaseQty: number;
        excessQty: number;
        obsolescenceRiskCost: number;
      }>;
    };
  };
  const sensorRow = simJson.data.purchaseSuggestions.find(
    (s) => s.materialCode === 'SENSOR-DED',
  );
  expect(sensorRow).toBeDefined();
  expect(sensorRow!.grossRequirement).toBe(2);
  expect(sensorRow!.otherReservedQty).toBe(2);
  expect(sensorRow!.effectiveAvailable).toBe(1);
  expect(sensorRow!.netRequirement).toBe(1);
  expect(sensorRow!.suggestedPurchaseQty).toBe(5);
  expect(sensorRow!.excessQty).toBe(4);
  expect(sensorRow!.obsolescenceRiskCost).toBe(2400);
  expect(simJson.data.run.totalObsolescenceCost).toBe(2400);
  expect(simJson.data.run.stage2RiskMarginPct).toBeLessThan(
    simJson.data.run.stage2BookMarginPct,
  );
  expect(simJson.data.run.stage3ActualMarginPct).toBe(80);

  // 5. Refresh pre-aggregated cache, verify time-series, status summary, BOM relations, archiving & drilldown
  const refreshResp = await admin.fetch('/mrp/cache/refresh', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({}),
  });
  expect(refreshResp.status).toBe(200);

  const ovResp = await admin.fetch(
    '/mrp/overview?timeBucket=month&projectStatus=in_progress',
  );
  expect(ovResp.status).toBe(200);
  const ovJson = (await ovResp.json()) as {
    data: {
      cacheMeta: { lastComputedAt: string | null };
      statusSummary: Array<{ status: string; count: number }>;
      timeSeries: Array<{ period: string; revenueExTax: number }>;
      rows: Array<{
        targetKey: string;
        projectStatus: string;
        formulaTrace: { revenueExTax: number; stage3Equation: string };
      }>;
    };
  };
  expect(ovJson.data.cacheMeta.lastComputedAt).toBeTruthy();
  expect(ovJson.data.statusSummary.length).toBe(5);
  expect(ovJson.data.timeSeries[0]?.period).toBe('2026-12');
  expect(ovJson.data.rows[0]?.projectStatus).toBe('in_progress');
  expect(ovJson.data.rows[0]?.formulaTrace.revenueExTax).toBe(10000);

  // Test parent-child BOM relations endpoint
  const relResp = await admin.fetch('/mrp/bom-relations?search=CABINET-01');
  expect(relResp.status).toBe(200);
  const relJson = (await relResp.json()) as {
    data: { total: number; rows: Array<{ parentCode: string }> };
  };
  expect(relJson.data.total).toBeGreaterThanOrEqual(1);
  expect(relJson.data.rows[0]?.parentCode).toBe('CABINET-01');

  // Test archive and unarchive lifecycle
  const archResp = await admin.fetch('/mrp/projects/PRJ-MRP-001/archive', {
    method: 'PATCH',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ isArchived: true, archiveNote: '测试归档' }),
  });
  expect(archResp.status).toBe(200);
  const activeOnlyResp = await admin.fetch(
    '/mrp/overview?archiveFilter=active',
  );
  const activeOnlyJson = (await activeOnlyResp.json()) as {
    data: { rows: Array<{ targetKey: string }> };
  };
  expect(
    activeOnlyJson.data.rows.some((r) => r.targetKey === 'PRJ-MRP-001'),
  ).toBe(false);
  const unarchResp = await admin.fetch('/mrp/projects/PRJ-MRP-001/archive', {
    method: 'PATCH',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ isArchived: false }),
  });
  expect(unarchResp.status).toBe(200);

  const drillResp = await admin.fetch(
    '/mrp/drilldown?targetKey=PRJ-MRP-001&laborOverheadPct=8',
  );
  expect(drillResp.status).toBe(200);
  const drillJson = (await drillResp.json()) as {
    data: {
      reconciliation: {
        revenueExTax: number;
        stage3ActualMaterialCost: number;
        stage3ActualMarginPct: number;
      };
      salesOrders: Array<{ docCode: string }>;
      materialOuts: Array<{ docCode: string; natMoney: number }>;
    };
  };
  expect(drillJson.data.reconciliation.revenueExTax).toBe(10000);
  expect(drillJson.data.reconciliation.stage3ActualMaterialCost).toBe(1200);
  expect(drillJson.data.reconciliation.stage3ActualMarginPct).toBe(80);
  expect(drillJson.data.salesOrders[0]?.docCode).toBe('XSDD-MRP-001');
  expect(drillJson.data.materialOuts[0]?.docCode).toBe('CLLK-001');

  // 6. Verify UTF-8 BOM CSV exports for both run suggestions and margin overview
  const exportRunResp = await admin.fetch(
    `/mrp/runs/${simJson.data.run.id}/export`,
  );
  expect(exportRunResp.status).toBe(200);
  const runBytes = new Uint8Array(await exportRunResp.arrayBuffer());
  expect(runBytes[0]).toBe(0xef);
  expect(runBytes[1]).toBe(0xbb);
  expect(runBytes[2]).toBe(0xbf);

  const exportOverviewResp = await admin.fetch('/mrp/margins/export');
  expect(exportOverviewResp.status).toBe(200);
  const overviewBytes = new Uint8Array(await exportOverviewResp.arrayBuffer());
  expect(overviewBytes[0]).toBe(0xef);
  expect(overviewBytes[1]).toBe(0xbb);
  expect(overviewBytes[2]).toBe(0xbf);

  // 7. OPT-03: 100% material demand sources CSV export (no 40-item truncation)
  const sensorItem = simJson.data.purchaseSuggestions.find(
    (s) => s.materialCode === 'SENSOR-DED',
  );
  expect(sensorItem).toBeDefined();
  const exportSourcesResp = await admin.fetch(
    `/mrp/runs/${simJson.data.run.id}/materials/SENSOR-DED/sources/export`,
  );
  expect(exportSourcesResp.status).toBe(200);
  const sourcesBytes = new Uint8Array(await exportSourcesResp.arrayBuffer());
  expect(sourcesBytes[0]).toBe(0xef);
  expect(sourcesBytes[1]).toBe(0xbb);
  expect(sourcesBytes[2]).toBe(0xbf);
  const sourcesText = new TextDecoder().decode(sourcesBytes);
  expect(sourcesText).toContain('SENSOR-DED');
  expect(sourcesText).toContain('XSDD-MRP-001');

  // 8. OPT-01 (Plan A) & OPT-04: project without BOM has null Stage 1/2 margins (never fake 92%),
  //    and localized incremental cache refresh updates only the specified projectCodes
  await recRepo.createOne({
    values: {
      id: 'test-so-nobom-1',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'sales_order::so-nobom-1::0',
      docId: 'so-nobom-1',
      docCode: 'XSDD-NOBOM-001',
      docDate: '2026-12-02',
      projectCode: 'PRJ-NO-BOM-001',
      partnerName: '无BOM测试客户',
      materialCode: 'CUSTOM-NOBOM-999',
      materialName: '定制无BOM设备',
      qty: 1,
      amount: 11300,
      status: 'approved',
      rawPayload: JSON.stringify({
        code: 'XSDD-NOBOM-001',
        qty: 1,
        sendQty: 0,
        oriSum: 11300,
        taxRate: 13,
      }),
      isMock: true,
      syncedAt: now,
    },
  });
  await refreshMrpProjectMarginsCache(db);
  const incRes = await refreshMrpProjectMarginsCache(db, {
    projectCodes: ['PRJ-MRP-001'],
  });
  expect(incRes.incremental).toBe(true);
  expect(incRes.rowCount).toBe(1);

  const noBomOverviewResp = await admin.fetch(
    '/mrp/overview?search=PRJ-NO-BOM-001&includeObsolete=true',
  );
  expect(noBomOverviewResp.status).toBe(200);
  const noBomJson = (await noBomOverviewResp.json()) as {
    data: {
      rows: Array<{
        projectCode: string | null;
        hasBom: boolean;
        stage1MarginPct: number | null;
        stage2BookMarginPct: number | null;
        stage2RiskMarginPct: number | null;
      }>;
    };
  };
  const noBomRow = noBomJson.data.rows.find(
    (r) => r.projectCode === 'PRJ-NO-BOM-001',
  );
  expect(noBomRow).toBeDefined();
  expect(noBomRow?.hasBom).toBe(false);
  expect(noBomRow?.stage1MarginPct).toBeNull();
  expect(noBomRow?.stage2BookMarginPct).toBeNull();
  expect(noBomRow?.stage2RiskMarginPct).toBeNull();
});

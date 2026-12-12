// @vitest-environment node
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { databaseManagerToken } from '@nocobase/db';
import { expect } from 'vitest';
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

test('Receivables real YS fin_ar_event aggregation, SO/invoice enrichment, filters, pagination, and CSV export', async ({
  testApp,
}) => {
  // 1. Unauthenticated access must be rejected
  const unauthResp = await testApp.fetch(
    new Request('http://localhost/api/receivables/overview'),
  );
  expect(unauthResp.status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const database =
    testApp.application.container.resolve(databaseManagerToken);
  const ysRepo = database.connection().repository('syncYsRecords');
  const now = new Date();

  await ysRepo.createOne({
    values: {
      id: 'so-1',
      domainGroup: 'sales',
      unitKey: 'sales_order',
      rowUid: 'so-1',
      docCode: 'IMX2601TEST-01',
      docDate: '2026-09-01',
      partnerName: '测试新能源有限公司',
      ownerName: '张明远',
      orgName: '储能1组',
      projectCode: 'IMX2601TEST-01',
      amount: 200000,
      qty: 1,
      isMock: false,
      syncedAt: now,
      rawPayload: JSON.stringify({
        code: 'IMX2601TEST-01',
        orderPayMoney: 200000,
        collectMoney: 50000,
        receiver: '陈工',
        receiveMobile: '13800001111',
        saleDepartmentId_name: '储能1组',
        projectId_code: 'IMX2601TEST-01',
        projectId_name: '测试储能项目',
        orderDefineCharacter__TR05_name: '储能项目',
      }),
    },
  });

  await ysRepo.createOne({
    values: {
      id: 'inv-1',
      domainGroup: 'sales',
      unitKey: 'sales_invoice',
      rowUid: 'inv-1',
      docCode: 'XSFP20260910001',
      docDate: '2026-09-10',
      partnerName: '测试新能源有限公司',
      ownerName: '张明远',
      orgName: '储能1组',
      amount: 0,
      qty: 1,
      isMock: false,
      syncedAt: now,
      rawPayload: JSON.stringify({
        code: 'XSFP20260910001',
        einvoiceHm: '263100009999',
        orderNo: 'IMX2601TEST-01',
        natAccReceiveMoney: 200000,
        saleInvoiceDetails_saleUserName: '张明远',
        saleInvoiceDetails_saleDeptName: '储能1组',
      }),
    },
  });

  await ysRepo.createOne({
    values: {
      id: 'ar-1',
      domainGroup: 'finance',
      unitKey: 'fin_ar_event',
      rowUid: 'ar-1',
      docCode: 'AR20260910001',
      docDate: '2026-09-10',
      partnerName: '测试新能源有限公司',
      orgName: '储能1组',
      amount: 0,
      qty: 1,
      isMock: false,
      syncedAt: now,
      rawPayload: JSON.stringify({
        code: 'AR20260910001',
        accDate: '2026-09-10',
        customerName: '测试新能源有限公司',
        bodyItem_orderNo: 'IMX2601TEST-01',
        bodyItem_accBalance: 100000,
        bodyItem_grandsonItem_expireDate: '2026-10-10',
        srcBillType_name: '销售发票',
        oriCurrencyCode: 'CNY',
        bodyItem_accExchangeRate: 1,
      }),
    },
  });

  await ysRepo.createOne({
    values: {
      id: 'ar-2',
      domainGroup: 'finance',
      unitKey: 'fin_ar_event',
      rowUid: 'ar-2',
      docCode: 'AR20260915002',
      docDate: '2026-09-15',
      partnerName: '测试新能源有限公司',
      orgName: '储能1组',
      amount: 0,
      qty: 1,
      isMock: false,
      syncedAt: now,
      rawPayload: JSON.stringify({
        code: 'AR20260915002',
        accDate: '2026-09-15',
        customerName: '测试新能源有限公司',
        bodyItem_orderNo: 'IMX2601TEST-01',
        bodyItem_accBalance: 50000,
        bodyItem_grandsonItem_expireDate: '9999-12-31',
        srcBillType_name: '销售发票',
        oriCurrencyCode: 'CNY',
        bodyItem_accExchangeRate: 1,
      }),
    },
  });

  await ysRepo.createOne({
    values: {
      id: 'ar-3',
      domainGroup: 'finance',
      unitKey: 'fin_ar_event',
      rowUid: 'ar-3',
      docCode: 'AR20261201003',
      docDate: '2026-12-01',
      partnerName: '中集装备有限公司',
      orgName: '项目部',
      amount: 0,
      qty: 1,
      isMock: false,
      syncedAt: now,
      rawPayload: JSON.stringify({
        code: 'AR20261201003',
        accDate: '2026-12-01',
        customerName: '中集装备有限公司',
        bodyItem_orderNo: 'IMX2612UNBILLED-02',
        bodyItem_accBalance: 80000,
        bodyItem_grandsonItem_expireDate: '9999-12-31',
        srcBillType_name: '签收确认单',
        oriCurrencyCode: 'USD',
        bodyItem_accExchangeRate: 7.2,
      }),
    },
  });

  // 2. Refresh ledger from YS mirror
  const refreshResp = await testApp.fetch(
    new Request('http://localhost/api/receivables/refresh', {
      method: 'POST',
      headers: { ...JSON_HEADERS, cookie: admin.cookie },
    }),
  );
  expect(refreshResp.status).toBe(200);
  const refreshBody = (await refreshResp.json()) as {
    data: { source: string; upserted: number; totalUnpaidAmt: number };
  };
  expect(refreshBody.data.source).toBe('ys_mirror');
  expect(refreshBody.data.upserted).toBe(2);
  expect(refreshBody.data.totalUnpaidAmt).toBe(230000);

  // 3. Overview with pagination, KPIs, enrichment, and FX tag
  const overviewResp = await testApp.fetch(
    new Request(
      'http://localhost/api/receivables/overview?page=1&pageSize=50',
      {
        headers: { cookie: admin.cookie },
      },
    ),
  );
  expect(overviewResp.status).toBe(200);
  const overviewBody = (await overviewResp.json()) as {
    data: {
      total: number;
      kpis: {
        totalUnpaidAmt: number;
        unbilledCount: number;
        unbilledAmt: number;
      };
      filterOptions: { salesDepts: string[]; salesPersons: string[] };
      rows: Array<{
        arDocCode: string;
        unpaidAmt: number;
        invoiceNo: string | null;
        customerContact: string | null;
        dueDate: string;
        riskPool: string;
        stageLabel: string | null;
      }>;
    };
  };
  expect(overviewBody.data.total).toBe(2);
  expect(overviewBody.data.kpis.totalUnpaidAmt).toBe(230000);
  expect(overviewBody.data.kpis.unbilledCount).toBe(1);
  expect(overviewBody.data.kpis.unbilledAmt).toBe(80000);
  expect(overviewBody.data.filterOptions.salesDepts).toContain('储能1组');
  expect(overviewBody.data.filterOptions.salesPersons).toContain('张明远');

  const first = overviewBody.data.rows.find(
    (r) => r.arDocCode === 'IMX2601TEST-01',
  );
  expect(first?.unpaidAmt).toBe(150000);
  expect(first?.invoiceNo).toBe('263100009999');
  expect(first?.customerContact).toBe('陈工');
  expect(first?.dueDate).toBe('2026-10-10');

  const unbilled = overviewBody.data.rows.find(
    (r) => r.arDocCode === 'IMX2612UNBILLED-02',
  );
  expect(unbilled?.riskPool).toBe('unbilled');
  expect(unbilled?.dueDate).toBe('2026-12-31');
  expect(unbilled?.stageLabel).toContain('USD@7.2');

  // 4. Full-scope CSV export
  const csvResp = await testApp.fetch(
    new Request('http://localhost/api/receivables/export?riskPool=all', {
      headers: { cookie: admin.cookie },
    }),
  );
  expect(csvResp.status).toBe(200);
  const csvBuf = new Uint8Array(await csvResp.arrayBuffer());
  expect(csvBuf[0]).toBe(0xef);
  expect(csvBuf[1]).toBe(0xbb);
  expect(csvBuf[2]).toBe(0xbf);
  const csvText = new TextDecoder('utf-8').decode(csvBuf);
  expect(csvText).toContain('IMX2601TEST-01');
  expect(csvText).toContain('IMX2612UNBILLED-02');
});

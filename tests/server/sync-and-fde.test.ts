import { randomUUID } from 'node:crypto';
// @vitest-environment node
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../../server/standalone.js';
import {
  assertReadonlyGatewayPath,
  parseJsonPreservingBigIntIds,
} from '../../server/services/ys-openapi-client.js';

// Isolate test CSRF origin from machine-local .env (e.g. WSL LAN IP).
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

test('YS sync mock flow, FDE dev tasks lifecycle, CLI manifest exposure, and member isolation work end-to-end', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);

  // 1. CLI manifest offers sync & fde commands to admin
  const manifestResp = await admin.fetch('/cli/manifest');
  expect(manifestResp.status).toBe(200);
  const manifestJson = (await manifestResp.json()) as {
    data: { commands: Array<{ id: string }>; identity: { actions: string[] } };
  };
  const commandIds = manifestJson.data.commands.map((c) => c.id);
  expect(manifestJson.data.identity.actions).toEqual(
    expect.arrayContaining([
      'sync/read',
      'sync/run',
      'fde/devTaskRead',
      'fde/devTaskReport',
    ]),
  );
  expect(commandIds).toEqual(
    expect.arrayContaining([
      'sync:status',
      'sync:trigger',
      'fde:dev-task:list',
      'fde:dev-task:report',
    ]),
  );

  // 2. Trigger Mock YS Sync idempotently & read mirrored tables
  const idemKey = `test-sync-${randomUUID()}`;
  const triggerResp = await admin.fetch('/sync/trigger', {
    method: 'POST',
    headers: { ...ORIGIN_HEADERS, 'Idempotency-Key': idemKey },
    body: JSON.stringify({ domain: 'all' }),
  });
  expect(triggerResp.status).toBe(200);
  const triggerData = (await triggerResp.json()) as {
    data: { replayed: boolean; log: { status: string; recordCount: number } };
  };
  expect(triggerData.data.replayed).toBe(false);
  expect(triggerData.data.log.status).toBe('succeeded');
  expect(triggerData.data.log.recordCount).toBe(12);

  const replayResp = await admin.fetch('/sync/trigger', {
    method: 'POST',
    headers: { ...ORIGIN_HEADERS, 'Idempotency-Key': idemKey },
    body: JSON.stringify({ domain: 'all' }),
  });
  expect(replayResp.status).toBe(200);
  const replayData = (await replayResp.json()) as {
    data: { replayed: boolean };
  };
  expect(replayData.data.replayed).toBe(true);

  const contractsResp = await admin.fetch('/sync/contracts?page=1&pageSize=10');
  expect(contractsResp.status).toBe(200);
  const contractsData = (await contractsResp.json()) as {
    data: Array<{ contractNo: string }>;
    meta: { total: number };
  };
  expect(contractsData.meta.total).toBeGreaterThanOrEqual(4);

  // 3. FDE dev task creation, duplicate guard (409), and report flow
  const createResp = await admin.fetch('/fde/devTasks', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      code: 'FDE-TEST-001',
      title: 'Test Cockpit Feature',
      targetDomain: 'cockpit',
      specSummary: 'Implement KPI cards reading from sync_ys tables.',
    }),
  });
  expect(createResp.status).toBe(201);
  const created = (await createResp.json()) as {
    data: { id: string; branchName: string; status: string };
  };
  expect(created.data.branchName).toBe('feat/fde-test-001');

  const duplicateResp = await admin.fetch('/fde/devTasks', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      code: 'FDE-TEST-001',
      title: 'Duplicate Test',
      targetDomain: 'cockpit',
      specSummary: 'Duplicate code should be rejected with 409.',
    }),
  });
  expect(duplicateResp.status).toBe(409);

  const reportResp = await admin.fetch(
    `/fde/devTasks/${created.data.id}/report`,
    {
      method: 'POST',
      headers: ORIGIN_HEADERS,
      body: JSON.stringify({
        status: 'review',
        reportSummary: 'Committed on feat/fde-test-001 and passed typecheck.',
      }),
    },
  );
  expect(reportResp.status).toBe(200);
  const reported = (await reportResp.json()) as {
    data: { status: string; reportSummary: string };
  };
  expect(reported.data.status).toBe('review');

  // 3b. Daily Markdown devlogs endpoint returns dated logs & supports keyword filtering
  const devlogsResp = await admin.fetch('/fde/devlogs');
  expect(devlogsResp.status).toBe(200);
  const devlogsJson = (await devlogsResp.json()) as {
    data: Array<{
      date: string;
      relativePath: string;
      requirementCount: number;
    }>;
  };
  expect(devlogsJson.data.length).toBeGreaterThanOrEqual(3);
  expect(devlogsJson.data[0]?.relativePath).toMatch(
    /^docs\/devlogs\/\d{4}-\d{2}-\d{2}\.md$/u,
  );

  // 4. Plain member user cannot access sync or fde endpoints or CLI commands
  const memberCreate = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      ...ORIGIN_HEADERS,
      'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
    },
    body: JSON.stringify({
      name: 'plainmember',
      username: 'plainmember',
      email: 'plainmember@example.test',
      password: 'Member-test-123!',
      roleScopes: { app: ['member'] },
    }),
  });
  expect(memberCreate.status).toBe(201);
  const member = await signIn(testApp, {
    username: 'plainmember',
    password: 'Member-test-123!',
  });

  const memberSync = await member.fetch('/sync/contracts');
  expect(memberSync.status).toBe(403);
  const memberFde = await member.fetch('/fde/devTasks');
  expect(memberFde.status).toBe(403);
  const memberDevlogs = await member.fetch('/fde/devlogs');
  expect(memberDevlogs.status).toBe(403);
  const memberManifest = (await (
    await member.fetch('/cli/manifest')
  ).json()) as {
    data: { identity: { actions: string[] } };
  };
  expect(memberManifest.data.identity.actions).not.toContain('sync/read');
  expect(memberManifest.data.identity.actions).not.toContain('fde/devTaskRead');
});

test('YS 60-API catalog, dev-sync switch, org role mapping, upstream/downstream validation, and inbox notification delivery work end-to-end', async ({
  testApp,
}) => {
  // 64-bit YonSuite Snowflake IDs (19 digits) must be preserved losslessly as strings without IEEE-754 truncation
  const bigIdParsed = parseJsonPreservingBigIntIds(
    '{"code":"200","data":[{"id":2359774613292974123,"qty":50},{"id":2359774613292974987,"qty":12}]}',
  ) as { data: Array<{ id: unknown; qty: unknown }> };
  expect(bigIdParsed.data[0]?.id).toBe('2359774613292974123');
  expect(bigIdParsed.data[1]?.id).toBe('2359774613292974987');
  expect(bigIdParsed.data[0]?.qty).toBe(50);

  // Readonly path guard blocks write endpoints strictly without false-positiving /openapi/
  expect(() =>
    assertReadonlyGatewayPath(
      '/iuap-api-gateway/yonbip/sd/voucherorder/singleSave',
    ),
  ).toThrow(/安全阻断/u);
  expect(() =>
    assertReadonlyGatewayPath('/iuap-api-gateway/yonbip/sd/voucherorder/open'),
  ).toThrow(/安全阻断/u);
  expect(() =>
    assertReadonlyGatewayPath('/iuap-api-gateway/yonbip/sd/voucherorder/list'),
  ).not.toThrow();
  expect(() =>
    assertReadonlyGatewayPath(
      '/iuap-api-gateway/yonbip/fi/ficloud/openapi/voucher/queryVouchers',
    ),
  ).not.toThrow();

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);

  // 1. Catalog exposes all 64 authorized readonly APIs across 6 domain groups and 34 capability units
  const catalogResp = await admin.fetch('/sync/catalog');
  expect(catalogResp.status).toBe(200);
  const catalogJson = (await catalogResp.json()) as {
    data: {
      totals: {
        totalAuthorizedApis: number;
        totalUnits: number;
        autoSyncEnabledUnits: number;
      };
      domainGroups: Array<{ key: string }>;
    };
  };
  expect(catalogJson.data.totals.totalAuthorizedApis).toBe(64);
  expect(catalogJson.data.totals.totalUnits).toBe(34);
  expect(catalogJson.data.totals.autoSyncEnabledUnits).toBe(0);
  expect(catalogJson.data.domainGroups).toHaveLength(6);

  // 2. Runtime settings switch & rate-limit & global auto-sync update works cleanly
  const updateSettingsResp = await admin.fetch('/sync/settings', {
    method: 'PUT',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      devOpenApiEnabled: false,
      syncSource: 'mock',
      qpsLimit: 2,
      maxPagesPerRun: 3,
      autoNotifyOnAnomaly: true,
      autoSyncEnabled: false,
      defaultIntervalMinutes: 30,
    }),
  });
  expect(updateSettingsResp.status).toBe(200);

  // Auto-run skips cleanly when global auto-sync switch is off
  const skipAutoResp = await admin.fetch('/sync/autoRunDue', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ maxUnitsPerTick: 2 }),
  });
  expect(skipAutoResp.status).toBe(200);
  const skipAutoJson = (await skipAutoResp.json()) as {
    data: { skipped: boolean; reason: string | null };
  };
  expect(skipAutoJson.data.skipped).toBe(true);
  expect(skipAutoJson.data.reason).toBe('global-auto-sync-disabled');

  // 3. Sync organization roles and verify binding to local admin user
  const orgSyncResp = await admin.fetch('/sync/orgMembers/sync', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({}),
  });
  expect(orgSyncResp.status).toBe(200);
  const orgListResp = await admin.fetch('/sync/orgMembers');
  expect(orgListResp.status).toBe(200);
  const orgListJson = (await orgListResp.json()) as {
    data: {
      rows: Array<{ businessRole: string; nocobaseUserId: string | null }>;
    };
  };
  expect(orgListJson.data.rows.length).toBeGreaterThanOrEqual(6);
  expect(orgListJson.data.rows.some((r) => Boolean(r.nocobaseUserId))).toBe(
    true,
  );

  // 4. Trigger unit sync for purchase orders -> detects missing projectCode anomaly -> delivers in-app notification
  const unitSyncResp = await admin.fetch(
    '/sync/units/scm_purchase_order/trigger',
    {
      method: 'POST',
      headers: ORIGIN_HEADERS,
      body: JSON.stringify({ mode: 'incremental' }),
    },
  );
  expect(unitSyncResp.status).toBe(200);

  // 5. Field discovery & per-unit config (autoSyncEnabled, intervalMinutes, visibleColumns, resetBackfill)
  const fieldsResp = await admin.fetch('/sync/units/scm_purchase_order/fields');
  expect(fieldsResp.status).toBe(200);
  const fieldsJson = (await fieldsResp.json()) as {
    data: {
      sampleCount: number;
      fields: Array<{ key: string; source: string }>;
    };
  };
  expect(fieldsJson.data.sampleCount).toBeGreaterThanOrEqual(1);
  expect(fieldsJson.data.fields.some((f) => f.source === 'raw')).toBe(true);

  const unitCfgResp = await admin.fetch(
    '/sync/units/scm_purchase_order/config',
    {
      method: 'PATCH',
      headers: ORIGIN_HEADERS,
      body: JSON.stringify({
        autoSyncEnabled: true,
        intervalMinutes: 15,
        visibleColumns: ['docCode', 'projectCode', 'raw.vendor_name'],
        resetBackfill: true,
      }),
    },
  );
  expect(unitCfgResp.status).toBe(200);
  const unitCfgJson = (await unitCfgResp.json()) as {
    data: {
      autoSyncEnabled: boolean;
      intervalMinutes: number;
      backfillNextPage: number;
      backfillDone: boolean;
      visibleColumns: string[] | null;
    };
  };
  expect(unitCfgJson.data.autoSyncEnabled).toBe(true);
  expect(unitCfgJson.data.intervalMinutes).toBe(15);
  expect(unitCfgJson.data.backfillNextPage).toBe(1);
  expect(unitCfgJson.data.backfillDone).toBe(false);
  expect(unitCfgJson.data.visibleColumns).toEqual([
    'docCode',
    'projectCode',
    'raw.vendor_name',
  ]);

  // Enable global auto-sync and verify autoRunDue executes the due unit
  await admin.fetch('/sync/settings', {
    method: 'PUT',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ autoSyncEnabled: true }),
  });
  const dueRunResp = await admin.fetch('/sync/autoRunDue', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ maxUnitsPerTick: 2 }),
  });
  expect(dueRunResp.status).toBe(200);
  const dueRunJson = (await dueRunResp.json()) as {
    data: { skipped: boolean; syncedUnits: string[]; fetched: number };
  };
  expect(dueRunJson.data.skipped).toBe(false);
  expect(dueRunJson.data.syncedUnits).toContain('scm_purchase_order');
  expect(dueRunJson.data.fetched).toBeGreaterThanOrEqual(1);

  const anomaliesResp = await admin.fetch('/sync/anomalies?page=1&pageSize=10');
  expect(anomaliesResp.status).toBe(200);
  const anomaliesJson = (await anomaliesResp.json()) as {
    data: Array<{
      id: string;
      ruleCode: string;
      upstreamImpact: string;
      downstreamImpact: string;
      notificationStatus: string;
    }>;
  };
  const missingPrjAnomaly = anomaliesJson.data.find(
    (a) => a.ruleCode === 'missing_project_code',
  );
  expect(missingPrjAnomaly).toBeDefined();
  expect(missingPrjAnomaly?.upstreamImpact).toContain('上游溯源');
  expect(missingPrjAnomaly?.downstreamImpact).toContain('下游影响');

  // Verify missingProjectCode drilldown filter & unitKey anomaly filter & batch manual sync
  const missingPrjRecResp = await admin.fetch(
    '/sync/records?unitKey=scm_purchase_order&missingProjectCode=true&page=1&pageSize=10',
  );
  expect(missingPrjRecResp.status).toBe(200);
  const missingPrjRecJson = (await missingPrjRecResp.json()) as {
    data: Array<{ docCode: string; projectCode: string | null }>;
    meta: { total: number };
  };
  expect(missingPrjRecJson.meta.total).toBeGreaterThanOrEqual(1);
  expect(missingPrjRecJson.data.every((r) => !r.projectCode)).toBe(true);

  const unitAnomResp = await admin.fetch(
    '/sync/anomalies?unitKey=scm_purchase_order&status=open&category=data_health&page=1&pageSize=10',
  );
  expect(unitAnomResp.status).toBe(200);
  const unitAnomJson = (await unitAnomResp.json()) as {
    data: Array<{ unitKey: string; category: string }>;
  };
  expect(unitAnomJson.data.length).toBeGreaterThanOrEqual(1);
  expect(
    unitAnomJson.data.every(
      (a) => a.unitKey === 'scm_purchase_order' && a.category === 'data_health',
    ),
  ).toBe(true);

  const syncErrAnomResp = await admin.fetch(
    '/sync/anomalies?category=sync_error&status=open&page=1&pageSize=10',
  );
  expect(syncErrAnomResp.status).toBe(200);
  const syncErrAnomJson = (await syncErrAnomResp.json()) as {
    data: Array<{ category: string }>;
  };
  expect(syncErrAnomJson.data).toHaveLength(0);

  // Verify catalog exposes separated openSyncErrors vs openDataHealthIssues totals
  const catalogAfterResp = await admin.fetch('/sync/catalog');
  expect(catalogAfterResp.status).toBe(200);
  const catalogAfterJson = (await catalogAfterResp.json()) as {
    data: {
      totals: {
        openAnomalies: number;
        openSyncErrors: number;
        openDataHealthIssues: number;
      };
    };
  };
  expect(catalogAfterJson.data.totals.openSyncErrors).toBe(0);
  expect(
    catalogAfterJson.data.totals.openDataHealthIssues,
  ).toBeGreaterThanOrEqual(1);
  expect(catalogAfterJson.data.totals.openAnomalies).toBe(
    catalogAfterJson.data.totals.openSyncErrors +
      catalogAfterJson.data.totals.openDataHealthIssues,
  );

  // Verify table field filters on /sync/logs and /sync/records
  const filteredLogsResp = await admin.fetch(
    '/sync/logs?status=succeeded&domain=scm_purchase_order&mode=mock&page=1&pageSize=10',
  );
  expect(filteredLogsResp.status).toBe(200);
  const filteredLogsJson = (await filteredLogsResp.json()) as {
    data: Array<{ status: string; domain: string; mode: string }>;
  };
  expect(filteredLogsJson.data.length).toBeGreaterThanOrEqual(1);
  expect(
    filteredLogsJson.data.every(
      (l) =>
        l.status === 'succeeded' &&
        l.domain === 'scm_purchase_order' &&
        l.mode === 'mock',
    ),
  ).toBe(true);

  const failedLogsResp = await admin.fetch(
    '/sync/logs?status=failed&page=1&pageSize=10',
  );
  expect(failedLogsResp.status).toBe(200);
  const failedLogsJson = (await failedLogsResp.json()) as {
    data: Array<{ status: string }>;
  };
  expect(failedLogsJson.data).toHaveLength(0);

  const filteredRecResp = await admin.fetch(
    '/sync/records?unitKey=scm_purchase_order&source=mock&filterField=docCode&filterValue=PO-MOCK&page=1&pageSize=10',
  );
  expect(filteredRecResp.status).toBe(200);
  const filteredRecJson = (await filteredRecResp.json()) as {
    data: Array<{ docCode: string; isMock: boolean }>;
  };
  expect(filteredRecJson.data.length).toBeGreaterThanOrEqual(1);
  expect(
    filteredRecJson.data.every(
      (r) => r.isMock && r.docCode.includes('PO-MOCK'),
    ),
  ).toBe(true);

  // Verify CSV export endpoint respects filters & raw.* columns with UTF-8 BOM
  const exportResp = await admin.fetch(
    '/sync/records/export?unitKey=scm_purchase_order&source=mock&columns=docCode,projectCode,raw.vendor_name',
  );
  expect(exportResp.status).toBe(200);
  expect(exportResp.headers.get('content-type')).toContain('text/csv');
  const exportBytes = new Uint8Array(await exportResp.arrayBuffer());
  expect(Array.from(exportBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  const exportCsv = new TextDecoder('utf-8').decode(exportBytes);
  expect(exportCsv).toContain('PO-MOCK-202612-001');
  expect(exportCsv).toContain('浙江高压阀门制造厂(样本)');

  const anomExportResp = await admin.fetch(
    '/sync/anomalies/export?category=data_health&status=open',
  );
  expect(anomExportResp.status).toBe(200);
  expect(anomExportResp.headers.get('content-type')).toContain('text/csv');
  const anomCsv = new TextDecoder('utf-8').decode(
    new Uint8Array(await anomExportResp.arrayBuffer()),
  );
  expect(anomCsv).toContain('数据健康度');

  const logsExportResp = await admin.fetch(
    '/sync/logs/export?status=succeeded&mode=mock',
  );
  expect(logsExportResp.status).toBe(200);
  expect(logsExportResp.headers.get('content-type')).toContain('text/csv');
  const logsCsv = new TextDecoder('utf-8').decode(
    new Uint8Array(await logsExportResp.arrayBuffer()),
  );
  expect(logsCsv).toContain('scm_purchase_order');

  const batchResp = await admin.fetch('/sync/triggerBatch', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ scope: 'domainGroup', domainGroup: 'org' }),
  });
  expect(batchResp.status).toBe(200);
  const batchJson = (await batchResp.json()) as {
    data: { totalRequested: number; succeededCount: number };
  };
  expect(batchJson.data.totalRequested).toBe(4);
  expect(batchJson.data.succeededCount).toBe(4);

  // Verify batchAutoSync & background continuous sync job endpoints
  const batchAutoResp = await admin.fetch('/sync/units/batchAutoSync', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      enabled: true,
      scope: 'domainGroup',
      domainGroup: 'org',
      intervalMinutes: 60,
    }),
  });
  expect(batchAutoResp.status).toBe(200);
  const batchAutoJson = (await batchAutoResp.json()) as {
    data: { updatedCount: number; enabled: boolean };
  };
  expect(batchAutoJson.data.enabled).toBe(true);
  expect(batchAutoJson.data.updatedCount).toBe(4);

  const bgStartResp = await admin.fetch('/sync/jobs/start', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({
      mode: 'single_pass',
      scope: 'domainGroup',
      domainGroup: 'org',
      pagesPerCycle: 3,
    }),
  });
  expect(bgStartResp.status).toBe(200);
  const bgStartJson = (await bgStartResp.json()) as {
    data: { jobId: string | null; totalUnits: number };
  };
  expect(bgStartJson.data.jobId).toBeTruthy();
  expect(bgStartJson.data.totalUnits).toBe(4);

  // Wait briefly for the 4 mock org units to finish in background so test DB closes cleanly
  for (let i = 0; i < 20; i += 1) {
    const curResp = await admin.fetch('/sync/jobs/current');
    const curJson = (await curResp.json()) as { data: { status: string } };
    if (curJson.data.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 100));
  }

  // Verify the responsible local user actually received the durable notification in /notificationInApp
  const unreadResp = await admin.fetch(
    '/notificationInApp/messages/unreadCount',
  );
  expect(unreadResp.status).toBe(200);
  const unreadJson = (await unreadResp.json()) as { data: { count: number } };
  expect(unreadJson.data.count).toBeGreaterThanOrEqual(1);

  // Verify multi-table join export presets, range preview, and <50k-row UTF-8 BOM CSV part download
  const presetsResp = await admin.fetch('/sync/join-export/presets');
  expect(presetsResp.status).toBe(200);
  const presetsJson = (await presetsResp.json()) as {
    data: Array<{ key: string; columnCount: number }>;
  };
  expect(presetsJson.data.length).toBeGreaterThanOrEqual(4);
  expect(
    presetsJson.data.find((p) => p.key === 'sales_order_bom')?.columnCount,
  ).toBe(71);

  const previewResp = await admin.fetch('/sync/join-export/preview', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({
      preset: 'sales_order_bom',
      joinMode: 'left',
      partSize: 45000,
    }),
  });
  expect(previewResp.status).toBe(200);
  const previewJson = (await previewResp.json()) as {
    data: { totalRows: number; totalParts: number; columnCount: number };
  };
  expect(previewJson.data.columnCount).toBe(71);
  expect(previewJson.data.totalParts).toBeGreaterThanOrEqual(1);

  const joinCsvResp = await admin.fetch(
    '/sync/join-export/download?preset=sales_order_bom&joinMode=left&partSize=45000&part=1',
  );
  expect(joinCsvResp.status).toBe(200);
  const joinBytes = new Uint8Array(await joinCsvResp.arrayBuffer());
  expect(joinBytes[0]).toBe(0xef);
  expect(joinBytes[1]).toBe(0xbb);
  expect(joinBytes[2]).toBe(0xbf);
  const joinText = new TextDecoder().decode(joinBytes);
  expect(joinText).toContain('累计预收款开票金额');
  expect(joinText).toContain('BOM匹配方式');
});

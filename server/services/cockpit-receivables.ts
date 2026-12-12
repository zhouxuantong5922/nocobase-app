import { randomUUID } from 'node:crypto';
import type { NotificationService } from '@nocobase/app-plugin-notification/server';
import type { DatabaseManager, RepositoryRecord } from '@nocobase/db';

export const COCKPIT_AR_NOTIFICATION_KIND = 'cockpit.ar.reminder';

export type ArRiskPool =
  'upcoming' | 'overdue_mild' | 'overdue_mid' | 'overdue_high' | 'unbilled';

export interface CockpitArLedgerRow extends RepositoryRecord {
  id: string;
  arDocCode: string;
  orderNo: string | null;
  invoiceNo: string | null;
  projectCode: string | null;
  projectName: string | null;
  customerCode: string | null;
  customerName: string;
  customerContact: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  salesDept: string | null;
  salesPerson: string | null;
  assigneeUserId: string | null;
  stageLabel: string | null;
  dueDate: string;
  overdueDays: number;
  contractAmt: number;
  invoicedAmt: number;
  receivedAmt: number;
  unpaidAmt: number;
  riskPool: ArRiskPool;
  isWarranty: boolean | number;
  isDisputed: boolean | number;
  promisedDate: string | null;
  remindCount: number;
  lastRemindedAt: Date | string | null;
  updatedAt: Date | string;
}

export interface CockpitArActionRow extends RepositoryRecord {
  id: string;
  ledgerId: string;
  arDocCode: string;
  actionType: string;
  promisedDate: string | null;
  note: string | null;
  operatorId: string | null;
  operatorName: string | null;
  createdAt: Date | string;
}

export interface ReceivablesQuery {
  readonly riskPool?: string;
  readonly search?: string;
  readonly salesDept?: string;
  readonly salesPerson?: string;
  readonly includeWarranty?: boolean;
  readonly page?: number;
  readonly pageSize?: number;
}

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysYmd(baseYmd: string, days: number): string {
  const ts = new Date(`${baseYmd.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(ts)) return todayYmd();
  return new Date(ts + days * 86_400_000).toISOString().slice(0, 10);
}

function diffDays(dueYmd: string, refYmd = todayYmd()): number {
  const d1 = new Date(`${dueYmd.slice(0, 10)}T00:00:00Z`).getTime();
  const d2 = new Date(`${refYmd.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.floor((d2 - d1) / 86_400_000);
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function toBool(v: boolean | number | null | undefined): boolean {
  return v === true || v === 1;
}

function toStr(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parsePayload(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function isValidExpireDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return false;
  const ymd = v.slice(0, 10);
  return ymd < '2099-01-01' && ymd > '2000-01-01';
}

function classifyPool(
  overdueDays: number,
  invoicedAmt: number,
  unpaidAmt: number,
  isUnbilledHint: boolean,
): ArRiskPool {
  if (isUnbilledHint && invoicedAmt <= 0 && unpaidAmt > 0) return 'unbilled';
  if (overdueDays >= 30) return 'overdue_high';
  if (overdueDays >= 8) return 'overdue_mid';
  if (overdueDays >= 1) return 'overdue_mild';
  return 'upcoming';
}

async function fetchAllUnitRecords(
  conn: ReturnType<DatabaseManager['connection']>,
  unitKey: string,
): Promise<RepositoryRecord[]> {
  const ysRepo = conn.repository<RepositoryRecord>('syncYsRecords');
  const all: RepositoryRecord[] = [];
  const batchSize = 2000;
  let offset = 0;
  for (let i = 0; i < 40; i += 1) {
    const batch = await ysRepo.findMany({
      filter: { unitKey },
      limit: batchSize,
      offset,
    });
    all.push(...batch);
    if (batch.length < batchSize) break;
    offset += batchSize;
  }
  return all;
}

export function buildCollectionTemplates(row: CockpitArLedgerRow) {
  const amountStr = Number(row.unpaidAmt || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const contact = row.customerContact || '财务及项目负责人';
  const contractRef = row.orderNo || row.arDocCode;
  const projectRef = row.projectName || row.projectCode || '成套消防设备项目';
  const invoiceInfo = row.invoiceNo ? `（发票号：${row.invoiceNo}）` : '';

  if (row.overdueDays <= 0) {
    const remainDays = Math.abs(row.overdueDays);
    return {
      stageTitle: `临期友好提示（距到期还有 ${remainDays} 天）`,
      wechatText: `【友好付款提示】${contact}您好！感谢贵司一直以来的支持。根据双方签署的《${projectRef}》（单号：${contractRef}）约定，贵司有一笔${row.stageLabel || '合同进度款'}将于 ${row.dueDate} 到期，金额为 ¥${amountStr}${invoiceInfo}。麻烦您提前协助安排付款流程，如财务对账或发票核验有任何需要配合的地方，请随时联系我！`,
      emailSubject: `【账单提醒】上海铁人消防 - ${row.customerName} 即将到期款项对账函（${row.dueDate}到期）`,
      emailBody: [
        `尊敬的 ${row.customerName} 财务部 / ${contact}：`,
        ``,
        `您好！截至今日，贵司在我司的即将到期应付明细如下：`,
        `• 关联项目/合同：${projectRef}（${contractRef}）`,
        `• 款项节点：${row.stageLabel || '项目进度款'}`,
        `• 应收未核销金额：¥${amountStr} 元`,
        `• 合同约定到期日：${row.dueDate}`,
        ``,
        `为确保贵司按期顺利付款，烦请核对上述账目及对应增值税发票信息${invoiceInfo}，于 ${row.dueDate} 前安排汇款；如已安排付款，请惠赐付款回单以便我司财务及时核销。`,
        ``,
        `顺颂商祺！`,
        `上海铁人消防成套设备有限公司 · 商务与财务协同中心`,
      ].join('\n'),
    };
  }

  if (row.overdueDays < 30) {
    return {
      stageTitle: `常规逾期督促（已逾期 ${row.overdueDays} 天）`,
      wechatText: `${contact}您好！核对财务台账发现，贵司《${projectRef}》（单号：${contractRef}）项下的一笔 ¥${amountStr} 款项已于 ${row.dueDate} 到期，目前已逾期 ${row.overdueDays} 天${invoiceInfo}，暂未查到入账记录。请问这笔款项目前在贵司内部审批到哪一步了？如果已在走付款流程，麻烦告知一下预计付款时间，我好向公司财务做个报备，避免影响贵司后续项目的信用额度。辛苦您帮忙推进一下！`,
      emailSubject: `【逾期付款提示】${row.customerName} 应收款项逾期 ${row.overdueDays} 天提醒函（${contractRef}）`,
      emailBody: [
        `尊敬的 ${row.customerName} ${contact}：`,
        ``,
        `您好！根据双方签订的《${projectRef}》（单号：${contractRef}）付款条款，贵司应于 ${row.dueDate} 支付的 ¥${amountStr} 元款项，截至今日已逾期 ${row.overdueDays} 天。`,
        `截至目前我司财务尚未收到该笔款项。为保障后续项目交付与维保服务顺利开展，请贵司尽快核实付款进度，并于 3 个工作日内安排支付或回复本邮件告知确切付款日期。`,
        ``,
        `如已付款，请及时反馈水单凭证。感谢理解与配合！`,
        `上海铁人消防成套设备有限公司`,
      ].join('\n'),
    };
  }

  return {
    stageTitle: `重度逾期信控预警（已逾期 ${row.overdueDays} 天 · 触发锁单阈值）`,
    wechatText: `${contact}您好！关于贵司《${projectRef}》（单号：${contractRef}）逾期 ${row.overdueDays} 天的 ¥${amountStr} 欠款，我司此前已多次提醒但至今仍未收到回款。按照公司财务风控规定，系统即将自动冻结贵司的信用额度，届时贵司在手新订单的排产、发货及备品备件领用都将受到系统拦截。请您务必协调贵司财务与管理层，在本周五 17:00 前优先安排该笔款项支付，避免触发系统锁单及后续违约流程。期待您的明确回复！`,
    emailSubject: `【重要/正式催款函】关于 ${row.customerName} 严重逾期账款的催收通知（逾期 ${row.overdueDays} 天）`,
    emailBody: [
      `致：${row.customerName} 财务部及管理层`,
      ``,
      `贵司与我司签署的《${projectRef}》（单号：${contractRef}），我司已严格履行设备交付及开票义务。依据合同约定，贵司应于 ${row.dueDate} 前向我司支付款项 ¥${amountStr} 元，截至今日已严重逾期 ${row.overdueDays} 天。`,
      ``,
      `现正式通知贵司：`,
      `1. 信用与业务限制：我司系统已将贵司信用状态调整为“逾期预警”，若在 5 个工作日内仍未收到全额欠款，我司将正式暂停贵司所有未执行订单的排产、发货及技术支持服务。`,
      `2. 违约责任保留：针对逾期产生的资金占用损失，我司保留依据合同条款追索逾期付款违约金的权利。`,
      ``,
      `请贵司高度重视此次催款通知，尽快安排全额汇款并将水单发送至我司商务对接人。`,
      `上海铁人消防成套设备有限公司（财务与风控中心）`,
    ].join('\n'),
  };
}

let refreshInFlight: Promise<{
  source: string;
  upserted: number;
  removed: number;
  scannedArLines: number;
  totalUnpaidAmt: number;
}> | null = null;

export function scheduleReceivablesRefresh(database: DatabaseManager): void {
  if (refreshInFlight) return;
  refreshInFlight = refreshReceivablesLedger(database)
    .catch((err) => {
      console.error('[receivables] background refresh failed:', err);
      return {
        source: 'error',
        upserted: 0,
        removed: 0,
        scannedArLines: 0,
        totalUnpaidAmt: 0,
      };
    })
    .finally(() => {
      refreshInFlight = null;
    });
}

export async function refreshReceivablesLedger(database: DatabaseManager) {
  const conn = database.connection();
  const ledgerRepo = conn.repository<CockpitArLedgerRow>('cockpitArLedgers');
  const orgMemberRepo = conn.repository('syncYsOrgMembers');

  const [
    members,
    arRecords,
    salesOrderRecords,
    salesInvoiceRecords,
    collectionRecords,
    existingRows,
  ] = await Promise.all([
    orgMemberRepo.findMany({ limit: 1000 }),
    fetchAllUnitRecords(conn, 'fin_ar_event'),
    fetchAllUnitRecords(conn, 'sales_order'),
    fetchAllUnitRecords(conn, 'sales_invoice'),
    fetchAllUnitRecords(conn, 'fin_collection'),
    ledgerRepo.findMany({ limit: 10000 }),
  ]);

  const userByName = new Map<string, string>();
  for (const m of members) {
    const name = toStr(m.name).trim();
    const uid = toStr(m.nocobaseUserId).trim();
    if (name && uid) userByName.set(name, uid);
  }

  // 1. 按销售订单号聚合合同、收款、联系人、业务员
  const orderMap = new Map<
    string,
    {
      contractAmt: number;
      collectMoney: number;
      customerName: string;
      customerCode: string | null;
      customerContact: string | null;
      customerPhone: string | null;
      salesDept: string | null;
      salesPerson: string | null;
      projectCode: string | null;
      projectName: string | null;
      salesType: string | null;
    }
  >();

  for (const rec of salesOrderRecords) {
    const p = parsePayload(rec.rawPayload);
    const orderNo = toStr(p.code || rec.docCode).trim();
    if (!orderNo) continue;

    const orderPrices = parsePayload(p.orderPrices);
    const exchRate = toNum(orderPrices.exchRate, 1) || 1;
    const headerPayMoney = toNum(p.orderPayMoney, 0) * exchRate;
    const linePayMoney =
      toNum(p.payMoney || p.oriSum || rec.amount, 0) * exchRate;
    const collectMoney = toNum(p.collectMoney, 0) * exchRate;

    const prev = orderMap.get(orderNo);
    if (!prev) {
      orderMap.set(orderNo, {
        contractAmt: headerPayMoney > 0 ? headerPayMoney : linePayMoney,
        collectMoney,
        customerName: toStr(
          p.invoiceAgentId_name || p.receiverCustId_name || rec.partnerName,
        ).trim(),
        customerCode: toStr(p.receiverCustId_code).trim() || null,
        customerContact: toStr(p.receiver).trim() || null,
        customerPhone: toStr(p.receiveMobile).trim() || null,
        salesDept:
          toStr(
            p.saleDepartmentId_name || p.salesDept_name || rec.orgName,
          ).trim() || null,
        salesPerson: toStr(p.corpContact_name || rec.ownerName).trim() || null,
        projectCode: toStr(p.projectId_code || rec.projectCode).trim() || null,
        projectName:
          toStr(p.orderDefineCharacter__TR21 || p.projectId_name).trim() ||
          null,
        salesType: toStr(p.orderDefineCharacter__TR05_name).trim() || null,
      });
    } else {
      if (headerPayMoney > prev.contractAmt) prev.contractAmt = headerPayMoney;
      if (collectMoney > prev.collectMoney) prev.collectMoney = collectMoney;
      if (!prev.customerContact && p.receiver) {
        prev.customerContact = toStr(p.receiver).trim() || null;
      }
      if (!prev.customerPhone && p.receiveMobile) {
        prev.customerPhone = toStr(p.receiveMobile).trim() || null;
      }
      if (!prev.salesPerson && rec.ownerName) {
        prev.salesPerson = toStr(rec.ownerName).trim() || null;
      }
    }
  }

  // 2. 按销售订单号聚合开票金额、发票号、业务员与部门
  const invoiceMap = new Map<
    string,
    {
      invoicedAmt: number;
      invoiceNo: string | null;
      salesPerson: string | null;
      salesDept: string | null;
    }
  >();

  for (const rec of salesInvoiceRecords) {
    const p = parsePayload(rec.rawPayload);
    const orderNo = toStr(
      p.orderNo || p.firstupcode || p.saleInvoiceDefineCharacter__TR20,
    ).trim();
    if (!orderNo) continue;

    const amt = toNum(p.natAccReceiveMoney || p.natSum || p.oriSum, 0);
    const invNo = toStr(p.einvoiceHm || p.code || rec.docCode).trim() || null;
    const salesPerson =
      toStr(
        p.saleInvoiceDetails_saleUserName ||
          p.saleInvoiceDetails_workTransferOwner_name ||
          rec.ownerName,
      ).trim() || null;
    const salesDept =
      toStr(p.saleInvoiceDetails_saleDeptName || rec.orgName).trim() || null;

    const prev = invoiceMap.get(orderNo);
    if (!prev) {
      invoiceMap.set(orderNo, {
        invoicedAmt: amt,
        invoiceNo: invNo,
        salesPerson,
        salesDept,
      });
    } else {
      prev.invoicedAmt = round2(prev.invoicedAmt + amt);
      if (!prev.invoiceNo && invNo) prev.invoiceNo = invNo;
      if (!prev.salesPerson && salesPerson) prev.salesPerson = salesPerson;
      if (!prev.salesDept && salesDept) prev.salesDept = salesDept;
    }
  }

  // 3. 按销售订单号聚合收款单核销金额
  const collectionMap = new Map<string, number>();
  for (const rec of collectionRecords) {
    const p = parsePayload(rec.rawPayload);
    const orderNo = toStr(p.bodyItemOrderNo).trim();
    if (!orderNo) continue;
    const rate = toNum(p.bodyItemExchangeRate, 1) || 1;
    const verifyAmt = toNum(p.bodyItem_verifyAmount, 0) * rate;
    if (verifyAmt <= 0) continue;
    collectionMap.set(
      orderNo,
      round2((collectionMap.get(orderNo) ?? 0) + verifyAmt),
    );
  }

  const existingByCode = new Map(existingRows.map((r) => [r.arDocCode, r]));
  const today = todayYmd();
  const now = new Date();

  // 4. 优先使用真实 YS fin_ar_event 未核销余额（bodyItem_accBalance > 0）按订单/应收单归集
  if (arRecords.length > 0) {
    const grouped = new Map<
      string,
      {
        arDocCode: string;
        orderNo: string | null;
        customerName: string;
        projectCode: string | null;
        projectName: string | null;
        salesDept: string | null;
        srcBillTypeName: string;
        unpaidAmt: number;
        dueDate: string;
        hasRealExpire: boolean;
        origCurrency: string;
        exchangeRate: number;
        lineCount: number;
      }
    >();

    for (const rec of arRecords) {
      const p = parsePayload(rec.rawPayload);
      const unpaid = toNum(
        p.bodyItem_accBalance ??
          p.bodyItem_orgBalance ??
          p.bodyItem_grandsonItem_accBalance ??
          rec.amount,
        0,
      );
      if (unpaid <= 0.01) continue;

      const rawDocCode = toStr(p.code || rec.docCode || rec.id).trim();
      const orderNo =
        toStr(p.bodyItem_orderNo || p.bodyItem_oriBillNo).trim() || null;
      const groupKey = orderNo || rawDocCode;

      const rawExpire = toStr(p.bodyItem_grandsonItem_expireDate).trim();
      const accDate =
        toStr(p.accDate || p.srcBillDate || rec.docDate).slice(0, 10) || today;
      const hasRealExpire = isValidExpireDate(rawExpire);
      const dueDate = hasRealExpire
        ? rawExpire.slice(0, 10)
        : addDaysYmd(accDate, 30);

      const origCurrency =
        toStr(p.oriCurrencyCode || p.accCurrencyCode || 'CNY').trim() || 'CNY';
      const exchangeRate =
        toNum(p.bodyItem_accExchangeRate ?? p.bodyItem_orgExchangeRate, 1) || 1;
      const srcBillTypeName = toStr(
        p.srcBillType_name || p.bizBillType_name || '应收事项',
      ).trim();
      const customerName = toStr(
        p.customerName || rec.partnerName || '未知客户',
      ).trim();
      const projectName = toStr(p.bodyItem_project_name).trim() || null;
      const salesDept =
        toStr(p.bodyItem_dept_name || rec.orgName).trim() || null;

      const existing = grouped.get(groupKey);
      if (!existing) {
        grouped.set(groupKey, {
          arDocCode: groupKey,
          orderNo,
          customerName,
          projectCode: toStr(rec.projectCode).trim() || null,
          projectName,
          salesDept,
          srcBillTypeName,
          unpaidAmt: round2(unpaid),
          dueDate,
          hasRealExpire,
          origCurrency,
          exchangeRate,
          lineCount: 1,
        });
      } else {
        existing.unpaidAmt = round2(existing.unpaidAmt + unpaid);
        existing.lineCount += 1;
        // 取最早的到期日作为催收基准
        if (dueDate < existing.dueDate) {
          existing.dueDate = dueDate;
          existing.hasRealExpire = hasRealExpire;
        }
        if (!existing.projectName && projectName) {
          existing.projectName = projectName;
        }
        if (!existing.salesDept && salesDept) {
          existing.salesDept = salesDept;
        }
      }
    }

    let upserted = 0;
    let totalUnpaidAmt = 0;
    const activeCodes = new Set<string>();

    for (const grp of grouped.values()) {
      activeCodes.add(grp.arDocCode);
      totalUnpaidAmt = round2(totalUnpaidAmt + grp.unpaidAmt);

      const so = grp.orderNo ? orderMap.get(grp.orderNo) : undefined;
      const inv = grp.orderNo ? invoiceMap.get(grp.orderNo) : undefined;
      const collAmt = grp.orderNo ? (collectionMap.get(grp.orderNo) ?? 0) : 0;
      const prev = existingByCode.get(grp.arDocCode);

      const contractAmt = round2(
        Math.max(so?.contractAmt ?? 0, grp.unpaidAmt + collAmt),
      );
      const invoicedAmt = round2(inv?.invoicedAmt ?? 0);
      const receivedAmt = round2(Math.max(so?.collectMoney ?? 0, collAmt));
      const overdue = diffDays(grp.dueDate, today);

      const salesPerson =
        so?.salesPerson ||
        inv?.salesPerson ||
        prev?.salesPerson ||
        '未分配销售';
      const salesDept =
        so?.salesDept ||
        inv?.salesDept ||
        grp.salesDept ||
        prev?.salesDept ||
        '营销中心';

      const termTag = grp.hasRealExpire ? '合同账期' : '默认30天账期';
      const fxTag =
        grp.origCurrency !== 'CNY'
          ? ` · ${grp.origCurrency}@${grp.exchangeRate}`
          : '';
      const stageLabel = `${grp.srcBillTypeName}（${termTag}${fxTag}）`;
      const isUnbilledHint =
        invoicedAmt <= 0 && !grp.srcBillTypeName.includes('发票');
      const isWarranty =
        prev !== undefined
          ? toBool(prev.isWarranty)
          : /质保|保修/.test(
              `${grp.projectName ?? ''}${so?.salesType ?? ''}${grp.srcBillTypeName}`,
            );

      const values: Omit<CockpitArLedgerRow, 'id'> = {
        arDocCode: grp.arDocCode,
        orderNo: grp.orderNo,
        invoiceNo: inv?.invoiceNo ?? prev?.invoiceNo ?? null,
        projectCode: so?.projectCode ?? grp.projectCode ?? null,
        projectName:
          so?.projectName ?? grp.projectName ?? so?.salesType ?? null,
        customerCode: so?.customerCode ?? prev?.customerCode ?? null,
        customerName: so?.customerName || grp.customerName,
        customerContact:
          prev?.customerContact || so?.customerContact || '财务对账人',
        customerPhone: prev?.customerPhone || so?.customerPhone || null,
        customerEmail: prev?.customerEmail || null,
        salesDept,
        salesPerson,
        assigneeUserId:
          userByName.get(salesPerson) ?? prev?.assigneeUserId ?? null,
        stageLabel,
        dueDate: grp.dueDate,
        overdueDays: overdue,
        contractAmt,
        invoicedAmt,
        receivedAmt,
        unpaidAmt: grp.unpaidAmt,
        riskPool: classifyPool(
          overdue,
          invoicedAmt,
          grp.unpaidAmt,
          isUnbilledHint,
        ),
        isWarranty,
        isDisputed: prev ? toBool(prev.isDisputed) : false,
        promisedDate: prev?.promisedDate ?? null,
        remindCount: prev?.remindCount ?? 0,
        lastRemindedAt: prev?.lastRemindedAt ?? null,
        updatedAt: now,
      };

      if (prev) {
        await ledgerRepo.updateOne({ filter: { id: prev.id }, values });
      } else {
        await ledgerRepo.createOne({
          values: { id: randomUUID(), ...values },
        });
      }
      upserted += 1;
    }

    // 清理已全额核销或历史演示脏数据，确保台账与当前 YS 实时未核销余额 100% 一致
    let removed = 0;
    for (const old of existingRows) {
      if (!activeCodes.has(old.arDocCode)) {
        await ledgerRepo.deleteOne({ filter: { id: old.id } });
        removed += 1;
      }
    }

    return {
      source: 'ys_mirror',
      upserted,
      removed,
      scannedArLines: arRecords.length,
      totalUnpaidAmt,
    };
  }

  return {
    source: 'ys_mirror_empty',
    upserted: 0,
    removed: 0,
    scannedArLines: 0,
    totalUnpaidAmt: 0,
  };
}

function applyReceivablesFilter(
  all: CockpitArLedgerRow[],
  query: ReceivablesQuery,
) {
  const today = todayYmd();
  const activeRows = all.filter((r) =>
    query.includeWarranty ? true : !toBool(r.isWarranty),
  );

  const deptSet = new Set<string>();
  const personSet = new Set<string>();
  for (const r of activeRows) {
    if (r.salesDept) deptSet.add(r.salesDept);
    if (r.salesPerson) personSet.add(r.salesPerson);
  }

  const kw = query.search?.trim().toLowerCase() ?? '';
  const scopedRows = activeRows.filter((r) => {
    if (
      query.salesDept &&
      query.salesDept !== 'all' &&
      r.salesDept !== query.salesDept
    ) {
      return false;
    }
    if (
      query.salesPerson &&
      query.salesPerson !== 'all' &&
      r.salesPerson !== query.salesPerson
    ) {
      return false;
    }
    if (!kw) return true;
    return (
      r.customerName.toLowerCase().includes(kw) ||
      r.arDocCode.toLowerCase().includes(kw) ||
      (r.orderNo ?? '').toLowerCase().includes(kw) ||
      (r.invoiceNo ?? '').toLowerCase().includes(kw) ||
      (r.projectCode ?? '').toLowerCase().includes(kw) ||
      (r.projectName ?? '').toLowerCase().includes(kw) ||
      (r.salesPerson ?? '').toLowerCase().includes(kw) ||
      (r.salesDept ?? '').toLowerCase().includes(kw)
    );
  });

  const kpis = {
    totalUnpaidAmt: 0,
    totalCount: scopedRows.length,
    upcomingAmt: 0,
    upcomingCount: 0,
    overdueMildMidAmt: 0,
    overdueMildMidCount: 0,
    overdueHighAmt: 0,
    overdueHighCount: 0,
    unbilledAmt: 0,
    unbilledCount: 0,
    silencedCount: 0,
  };

  let realExpireCount = 0;
  let estimatedExpireCount = 0;
  let lastRefreshedAt: string | null = null;

  for (const r of scopedRows) {
    const amt = Number(r.unpaidAmt || 0);
    kpis.totalUnpaidAmt = round2(kpis.totalUnpaidAmt + amt);
    const isSilenced =
      toBool(r.isDisputed) ||
      Boolean(r.promisedDate && r.promisedDate >= today);
    if (isSilenced) kpis.silencedCount += 1;

    if ((r.stageLabel ?? '').includes('合同账期')) {
      realExpireCount += 1;
    } else {
      estimatedExpireCount += 1;
    }

    const updatedIso =
      r.updatedAt instanceof Date
        ? r.updatedAt.toISOString()
        : toStr(r.updatedAt);
    if (updatedIso && (!lastRefreshedAt || updatedIso > lastRefreshedAt)) {
      lastRefreshedAt = updatedIso;
    }

    if (r.riskPool === 'upcoming') {
      kpis.upcomingAmt = round2(kpis.upcomingAmt + amt);
      kpis.upcomingCount += 1;
    } else if (r.riskPool === 'overdue_mild' || r.riskPool === 'overdue_mid') {
      kpis.overdueMildMidAmt = round2(kpis.overdueMildMidAmt + amt);
      kpis.overdueMildMidCount += 1;
    } else if (r.riskPool === 'overdue_high') {
      kpis.overdueHighAmt = round2(kpis.overdueHighAmt + amt);
      kpis.overdueHighCount += 1;
    } else if (r.riskPool === 'unbilled') {
      kpis.unbilledAmt = round2(kpis.unbilledAmt + amt);
      kpis.unbilledCount += 1;
    }
  }

  const filtered = scopedRows
    .filter((r) => {
      if (!query.riskPool || query.riskPool === 'all') return true;
      if (query.riskPool === 'overdue_active') {
        return r.riskPool === 'overdue_mild' || r.riskPool === 'overdue_mid';
      }
      return r.riskPool === query.riskPool;
    })
    .sort((a, b) => {
      const diffAmt = Number(b.unpaidAmt || 0) - Number(a.unpaidAmt || 0);
      if (Number(b.overdueDays) !== Number(a.overdueDays)) {
        return Number(b.overdueDays) - Number(a.overdueDays);
      }
      return diffAmt;
    });

  return {
    today,
    kpis,
    filtered,
    filterOptions: {
      salesDepts: [...deptSet].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      salesPersons: [...personSet].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    },
    scopeMetadata: {
      totalLedgerCount: all.length,
      activeCount: activeRows.length,
      warrantyCount: all.length - activeRows.length,
      matchedCount: filtered.length,
      totalUnpaidAmt: kpis.totalUnpaidAmt,
      defaultTermDays: 30,
      realExpireCount,
      estimatedExpireCount,
      lastRefreshedAt,
    },
  };
}

export async function getReceivablesOverview(
  database: DatabaseManager,
  query: ReceivablesQuery,
) {
  const conn = database.connection();
  const ledgerRepo = conn.repository<CockpitArLedgerRow>('cockpitArLedgers');
  const actionRepo = conn.repository<CockpitArActionRow>('cockpitArActions');

  let all = await ledgerRepo.findMany({ limit: 10000 });
  if (all.length === 0) {
    await refreshReceivablesLedger(database);
    all = await ledgerRepo.findMany({ limit: 10000 });
  }

  const { today, kpis, filtered, filterOptions, scopeMetadata } =
    applyReceivablesFilter(all, query);

  const pageSize = Math.min(Math.max(Number(query.pageSize) || 50, 10), 200);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(Number(query.page) || 1, 1), totalPages);
  const start = (page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const recentActions = await actionRepo.findMany({
    sort: (s) => s.field('createdAt').desc(),
    limit: 20,
  });

  return {
    kpis,
    scopeMetadata,
    filterOptions,
    page,
    pageSize,
    total,
    totalPages,
    rows: pageRows.map((r) => {
      const isSilenced =
        toBool(r.isDisputed) ||
        Boolean(r.promisedDate && r.promisedDate >= today);
      return {
        ...r,
        isWarranty: toBool(r.isWarranty),
        isDisputed: toBool(r.isDisputed),
        isSilenced,
        templates: buildCollectionTemplates(r),
      };
    }),
    recentActions,
  };
}

function csvCell(v: unknown): string {
  const s = toStr(v).replaceAll('"', '""');
  return `"${s}"`;
}

export async function exportReceivablesCsv(
  database: DatabaseManager,
  query: ReceivablesQuery,
): Promise<{ filename: string; content: string; rowCount: number }> {
  const conn = database.connection();
  const ledgerRepo = conn.repository<CockpitArLedgerRow>('cockpitArLedgers');
  const all = await ledgerRepo.findMany({ limit: 10000 });
  const { filtered } = applyReceivablesFilter(all, query);

  const headers = [
    '单据/订单号',
    '客户名称',
    '客户联系人',
    '联系电话',
    '项目编码',
    '项目/业务类型',
    '销售部门',
    '销售负责人',
    '发票号',
    '款项节点与账期口径',
    '到期日',
    '逾期天数',
    '风险池',
    '合同总额(CNY)',
    '已开票金额(CNY)',
    '已收款金额(CNY)',
    '未核销应收余额(CNY)',
    '承诺回款日',
    '争议挂账',
    '已催次数',
  ];

  const poolLabels: Record<ArRiskPool, string> = {
    upcoming: '临期提示',
    overdue_mild: '轻度逾期(1-7天)',
    overdue_mid: '中度逾期(8-29天)',
    overdue_high: '高危逾期(≥30天)',
    unbilled: '已签收/出库未开票',
  };

  const lines = [headers.map(csvCell).join(',')];
  for (const r of filtered) {
    lines.push(
      [
        r.arDocCode,
        r.customerName,
        r.customerContact ?? '',
        r.customerPhone ?? '',
        r.projectCode ?? '',
        r.projectName ?? '',
        r.salesDept ?? '',
        r.salesPerson ?? '',
        r.invoiceNo ?? '',
        r.stageLabel ?? '',
        r.dueDate,
        r.overdueDays,
        poolLabels[r.riskPool] ?? r.riskPool,
        r.contractAmt,
        r.invoicedAmt,
        r.receivedAmt,
        r.unpaidAmt,
        r.promisedDate ?? '',
        toBool(r.isDisputed) ? '是' : '否',
        r.remindCount,
      ]
        .map(csvCell)
        .join(','),
    );
  }

  return {
    filename: `receivables-ledger-${todayYmd()}.csv`,
    content: `\uFEFF${lines.join('\r\n')}`,
    rowCount: filtered.length,
  };
}

export async function recordReceivableAction(
  database: DatabaseManager,
  input: {
    readonly ledgerId: string;
    readonly actionType:
      | 'copy_wechat'
      | 'send_email'
      | 'promise_date'
      | 'dispute_hold'
      | 'dispute_release';
    readonly promisedDate?: string;
    readonly note?: string;
    readonly operatorId?: string | null;
    readonly operatorName?: string | null;
  },
) {
  const conn = database.connection();
  const ledgerRepo = conn.repository<CockpitArLedgerRow>('cockpitArLedgers');
  const actionRepo = conn.repository<CockpitArActionRow>('cockpitArActions');

  const ledger = await ledgerRepo.findOne({ filter: { id: input.ledgerId } });
  if (!ledger) {
    throw new Error(`Receivable ledger ${input.ledgerId} not found.`);
  }

  const now = new Date();
  const patch: Partial<CockpitArLedgerRow> = { updatedAt: now };

  if (input.actionType === 'copy_wechat' || input.actionType === 'send_email') {
    patch.remindCount = Number(ledger.remindCount || 0) + 1;
    patch.lastRemindedAt = now;
  } else if (input.actionType === 'promise_date' && input.promisedDate) {
    patch.promisedDate = input.promisedDate;
  } else if (input.actionType === 'dispute_hold') {
    patch.isDisputed = true;
  } else if (input.actionType === 'dispute_release') {
    patch.isDisputed = false;
  }

  await ledgerRepo.updateOne({ filter: { id: ledger.id }, values: patch });

  const action = await actionRepo.createOne({
    values: {
      id: randomUUID(),
      ledgerId: ledger.id,
      arDocCode: ledger.arDocCode,
      actionType: input.actionType,
      promisedDate: input.promisedDate ?? null,
      note: input.note ?? null,
      operatorId: input.operatorId ?? null,
      operatorName: input.operatorName ?? '当前登录人',
      createdAt: now,
    },
  });

  return { action };
}

export async function dispatchReceivableReminders(
  database: DatabaseManager,
  notifier: NotificationService | null,
  fallbackUserId: string | null,
) {
  const conn = database.connection();
  const ledgerRepo = conn.repository<CockpitArLedgerRow>('cockpitArLedgers');
  const actionRepo = conn.repository<CockpitArActionRow>('cockpitArActions');

  const today = todayYmd();
  const rows = await ledgerRepo.findMany({ limit: 10000 });

  const candidates = rows.filter((r) => {
    if (toBool(r.isWarranty) || toBool(r.isDisputed)) return false;
    if (r.promisedDate && r.promisedDate >= today) return false;
    return Number(r.unpaidAmt || 0) > 0 && Number(r.overdueDays) >= -7;
  });

  const byUser = new Map<string, CockpitArLedgerRow[]>();
  for (const row of candidates) {
    const uid = row.assigneeUserId || fallbackUserId;
    if (!uid) continue;
    const list = byUser.get(uid) ?? [];
    list.push(row);
    byUser.set(uid, list);
  }

  let notifiedUsers = 0;
  for (const [userId, items] of byUser.entries()) {
    const totalAmt = items.reduce((s, x) => s + Number(x.unpaidAmt || 0), 0);
    const highCount = items.filter((x) => x.overdueDays >= 30).length;

    if (notifier) {
      await notifier.notify(COCKPIT_AR_NOTIFICATION_KIND, {
        to: [userId],
        data: {
          count: String(items.length),
          highCount: String(highCount),
          totalAmount: totalAmt.toLocaleString('zh-CN', {
            minimumFractionDigits: 2,
          }),
          sampleCustomer: items[0]?.customerName ?? '',
        },
        target: { type: 'route', path: '/cockpit/receivables' },
        idempotencyKey: `cockpit-ar-${today}-${userId}`,
      });
    }
    notifiedUsers += 1;
  }

  const firstCandidate = candidates[0];
  if (firstCandidate) {
    await actionRepo.createOne({
      values: {
        id: randomUUID(),
        ledgerId: firstCandidate.id,
        arDocCode: `BATCH-${today}`,
        actionType: 'notify_push',
        promisedDate: null,
        note: `自动推手触发：扫描 ${candidates.length} 笔待催收单据，向 ${notifiedUsers} 位责任人投递站内督办卡`,
        operatorId: fallbackUserId,
        operatorName: '自动催收推手引擎',
        createdAt: new Date(),
      },
    });
  }

  return { scannedCount: candidates.length, notifiedUsers };
}

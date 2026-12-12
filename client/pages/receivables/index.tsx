import { copyText, useApiClient, useToaster } from '@nocobase/app-client';
import {
  AlertTriangleIcon,
  BellRingIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  FileWarningIcon,
  MailIcon,
  PauseCircleIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
} from 'lucide-react';
import { type ReactElement, useCallback, useMemo, useState } from 'react';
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

interface ReceivableRow {
  readonly id: string;
  readonly arDocCode: string;
  readonly orderNo: string | null;
  readonly invoiceNo: string | null;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly customerName: string;
  readonly customerContact: string | null;
  readonly customerEmail: string | null;
  readonly salesDept: string | null;
  readonly salesPerson: string | null;
  readonly stageLabel: string | null;
  readonly dueDate: string;
  readonly overdueDays: number;
  readonly contractAmt: number;
  readonly invoicedAmt: number;
  readonly receivedAmt: number;
  readonly unpaidAmt: number;
  readonly riskPool: string;
  readonly isWarranty: boolean;
  readonly isDisputed: boolean;
  readonly isSilenced: boolean;
  readonly promisedDate: string | null;
  readonly remindCount: number;
  readonly templates: {
    readonly stageTitle: string;
    readonly wechatText: string;
    readonly emailSubject: string;
    readonly emailBody: string;
  };
}

interface ReceivablesOverviewResponse {
  readonly data: {
    readonly kpis: {
      readonly totalUnpaidAmt: number;
      readonly totalCount: number;
      readonly upcomingAmt: number;
      readonly upcomingCount: number;
      readonly overdueMildMidAmt: number;
      readonly overdueMildMidCount: number;
      readonly overdueHighAmt: number;
      readonly overdueHighCount: number;
      readonly unbilledAmt: number;
      readonly unbilledCount: number;
      readonly silencedCount: number;
    };
    readonly scopeMetadata: {
      readonly totalLedgerCount: number;
      readonly activeCount: number;
      readonly warrantyCount: number;
      readonly matchedCount: number;
      readonly totalUnpaidAmt: number;
      readonly defaultTermDays: number;
      readonly realExpireCount: number;
      readonly estimatedExpireCount: number;
      readonly lastRefreshedAt: string | null;
    };
    readonly filterOptions: {
      readonly salesDepts: readonly string[];
      readonly salesPersons: readonly string[];
    };
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
    readonly rows: readonly ReceivableRow[];
    readonly recentActions: readonly {
      readonly id: string;
      readonly arDocCode: string;
      readonly actionType: string;
      readonly promisedDate: string | null;
      readonly note: string | null;
      readonly operatorName: string | null;
      readonly createdAt: string;
    }[];
  };
}

function fmtMoney(val: number): string {
  return `¥${Number(val || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function ReceivablesCockpitPage(): ReactElement {
  const api = useApiClient();
  const toaster = useToaster();

  const [riskPool, setRiskPool] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [salesDept, setSalesDept] = useState<string>('all');
  const [salesPerson, setSalesPerson] = useState<string>('all');
  const [includeWarranty, setIncludeWarranty] = useState<boolean>(false);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [busy, setBusy] = useState<boolean>(false);

  const [selectedRow, setSelectedRow] = useState<ReceivableRow | null>(null);
  const [promisedDateInput, setPromisedDateInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');

  const queryPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set('riskPool', riskPool);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    if (search.trim()) params.set('search', search.trim());
    if (salesDept !== 'all') params.set('salesDept', salesDept);
    if (salesPerson !== 'all') params.set('salesPerson', salesPerson);
    if (includeWarranty) params.set('includeWarranty', 'true');
    return `/receivables/overview?${params.toString()}`;
  }, [
    riskPool,
    page,
    pageSize,
    search,
    salesDept,
    salesPerson,
    includeWarranty,
  ]);

  const exportUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set('riskPool', riskPool);
    if (search.trim()) params.set('search', search.trim());
    if (salesDept !== 'all') params.set('salesDept', salesDept);
    if (salesPerson !== 'all') params.set('salesPerson', salesPerson);
    if (includeWarranty) params.set('includeWarranty', 'true');
    return `/api/receivables/export?${params.toString()}`;
  }, [riskPool, search, salesDept, salesPerson, includeWarranty]);

  const overviewQuery = useListData<ReceivablesOverviewResponse>(queryPath, {
    keepPreviousData: true,
  });
  const payload = overviewQuery.data?.data;
  const kpis = payload?.kpis;
  const scopeMeta = payload?.scopeMetadata;
  const rows = payload?.rows ?? [];
  const actions = payload?.recentActions ?? [];

  const handleRefreshLedger = useCallback(async () => {
    setBusy(true);
    try {
      const res = await api.request<{
        data: {
          source: string;
          upserted: number;
          scannedArLines?: number;
          totalUnpaidAmt?: number;
        };
      }>({
        method: 'POST',
        path: '/receivables/refresh',
      });
      toaster.show({
        type: 'success',
        title: '应收台账已刷新',
        description: `已扫描 YS 应收事项 ${res.data.scannedArLines ?? 0} 条，归集未核销台账 ${res.data.upserted} 笔（合计 ${fmtMoney(res.data.totalUnpaidAmt ?? 0)}）`,
      });
      overviewQuery.reload();
    } catch (err) {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '刷新应收台账失败',
      });
    } finally {
      setBusy(false);
    }
  }, [api, overviewQuery, toaster]);

  const handleDispatchReminders = useCallback(async () => {
    setBusy(true);
    try {
      const res = await api.request<{
        data: { scannedCount: number; notifiedUsers: number };
      }>({
        method: 'POST',
        path: '/receivables/dispatch-reminders',
      });
      toaster.show({
        type: 'success',
        title: '自动催收推手已执行',
        description: `扫描 ${res.data.scannedCount} 笔待跟进应收单，已向 ${res.data.notifiedUsers} 位责任人投递站内督办卡`,
      });
      overviewQuery.reload();
    } catch (err) {
      toaster.show({
        type: 'error',
        title: err instanceof Error ? err.message : '执行自动催收推手失败',
      });
    } finally {
      setBusy(false);
    }
  }, [api, overviewQuery, toaster]);

  const submitAction = useCallback(
    async (
      row: ReceivableRow,
      actionType:
        | 'copy_wechat'
        | 'send_email'
        | 'promise_date'
        | 'dispute_hold'
        | 'dispute_release',
      extra?: { promisedDate?: string; note?: string },
    ) => {
      await api.request({
        method: 'POST',
        path: '/receivables/action',
        json: {
          ledgerId: row.id,
          actionType,
          ...extra,
        },
      });
      overviewQuery.reload();
    },
    [api, overviewQuery],
  );

  const handleCopyWechat = useCallback(
    async (row: ReceivableRow) => {
      const copied = await copyText(row.templates.wechatText);
      await submitAction(row, 'copy_wechat', {
        note: '已复制微信催收话术准备发送',
      });
      toaster.show({
        type: copied ? 'success' : 'warning',
        title: copied
          ? '微信催收话术已复制到剪贴板'
          : '已记录催收计次（浏览器未允许自动写入剪贴板，请在弹窗内手动复制）',
        description: `已自动记录 ${row.arDocCode} 催收次数（累计 ${row.remindCount + 1} 次）`,
      });
    },
    [submitAction, toaster],
  );

  const handleSendEmailRecord = useCallback(
    async (row: ReceivableRow) => {
      await submitAction(row, 'send_email', {
        note: `向 ${row.customerEmail || row.customerName} 发送正式催款对账函`,
      });
      toaster.show({
        type: 'success',
        title: '正式对账函发送已登记',
        description: `主题：${row.templates.emailSubject}`,
      });
    },
    [submitAction, toaster],
  );

  const handleSavePromise = useCallback(async () => {
    if (!selectedRow || !promisedDateInput) return;
    await submitAction(selectedRow, 'promise_date', {
      promisedDate: promisedDateInput,
      note: noteInput || `客户承诺于 ${promisedDateInput} 前回款，开启静默宽限`,
    });
    toaster.show({
      type: 'success',
      title: '回款承诺日已锁定',
      description: `在 ${promisedDateInput} 前系统将自动暂停对该笔单据重复催办`,
    });
    setSelectedRow(null);
    setPromisedDateInput('');
    setNoteInput('');
  }, [noteInput, promisedDateInput, selectedRow, submitAction, toaster]);

  return (
    <RouteChildPage>
      <PageContainer className='space-y-4 p-3 sm:p-4'>
        <PageHeader
          title='智能催收推手工作台（业财协同闭环）'
          description='自动汇聚 YonSuite 销售订单、开票与应收事务台账，按风险池自动生成话术、推送销售站内督办，并支持回款承诺日静默防骚扰。'
          actions={
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                variant='outline'
                size='sm'
                onClick={() => {
                  const link = document.createElement('a');
                  link.href = exportUrl;
                  link.download = '';
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
              >
                <DownloadIcon className='mr-1.5 h-4 w-4' />
                导出 CSV ({payload?.total ?? 0} 笔)
              </Button>
              <Button
                variant='outline'
                size='sm'
                disabled={busy}
                onClick={() => void handleRefreshLedger()}
              >
                <RefreshCwIcon className='mr-1.5 h-4 w-4' />
                同步 YS 应收底数
              </Button>
              <Button
                size='sm'
                disabled={busy}
                onClick={() => void handleDispatchReminders()}
              >
                <BellRingIcon className='mr-1.5 h-4 w-4' />
                立即触发一轮自动推手
              </Button>
            </div>
          }
        />

        {scopeMeta && (
          <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground'>
            <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
              <span>
                <strong className='text-foreground'>统计口径：</strong>
                YS
                应收事项未核销本币余额（CNY）按订单/单据归集，关联销售订单、销售发票与收款单
              </span>
              <span>
                在库台账{' '}
                <strong className='text-foreground'>
                  {scopeMeta.totalLedgerCount}
                </strong>{' '}
                笔（未核销合计{' '}
                <strong className='font-mono text-foreground'>
                  {fmtMoney(scopeMeta.totalUnpaidAmt)}
                </strong>
                ）
              </span>
              <span>
                账期来源：合同到期日{' '}
                <strong className='text-foreground'>
                  {scopeMeta.realExpireCount}
                </strong>{' '}
                笔 / 无到期日按记账日+{scopeMeta.defaultTermDays}天推算{' '}
                <strong className='text-foreground'>
                  {scopeMeta.estimatedExpireCount}
                </strong>{' '}
                笔
              </span>
            </div>
            {scopeMeta.lastRefreshedAt && (
              <span className='font-mono text-[11px]'>
                更新于{' '}
                {new Date(scopeMeta.lastRefreshedAt).toLocaleString('zh-CN')}
              </span>
            )}
          </div>
        )}

        <div className='mb-4 grid gap-4 sm:grid-cols-4'>
          <Card
            className={`cursor-pointer transition ${riskPool === 'upcoming' ? 'ring-2 ring-primary' : ''}`}
            onClick={() =>
              setRiskPool(riskPool === 'upcoming' ? 'all' : 'upcoming')
            }
          >
            <CardHeader className='flex flex-row items-center justify-between pb-2'>
              <CardTitle className='text-sm font-medium text-muted-foreground'>
                临期预警池（7天内到期）
              </CardTitle>
              <CalendarClockIcon className='h-4 w-4 text-sky-600' />
            </CardHeader>
            <CardContent>
              <div className='text-2xl font-bold'>
                {fmtMoney(kpis?.upcomingAmt ?? 0)}
              </div>
              <p className='mt-1 text-xs text-muted-foreground'>
                共 {kpis?.upcomingCount ?? 0} 笔 · 提前对账防被动逾期
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition ${riskPool === 'overdue_active' ? 'ring-2 ring-primary' : ''}`}
            onClick={() =>
              setRiskPool(
                riskPool === 'overdue_active' ? 'all' : 'overdue_active',
              )
            }
          >
            <CardHeader className='flex flex-row items-center justify-between pb-2'>
              <CardTitle className='text-sm font-medium text-muted-foreground'>
                常规逾期池（1~29 天）
              </CardTitle>
              <AlertTriangleIcon className='h-4 w-4 text-amber-500' />
            </CardHeader>
            <CardContent>
              <div className='text-2xl font-bold text-amber-600'>
                {fmtMoney(kpis?.overdueMildMidAmt ?? 0)}
              </div>
              <p className='mt-1 text-xs text-muted-foreground'>
                共 {kpis?.overdueMildMidCount ?? 0} 笔 · 需锁定预计回款日
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition ${riskPool === 'overdue_high' ? 'ring-2 ring-primary' : ''}`}
            onClick={() =>
              setRiskPool(riskPool === 'overdue_high' ? 'all' : 'overdue_high')
            }
          >
            <CardHeader className='flex flex-row items-center justify-between pb-2'>
              <CardTitle className='text-sm font-medium text-muted-foreground'>
                高危锁单池（逾期 ≥30 天）
              </CardTitle>
              <ShieldAlertIcon className='h-4 w-4 text-destructive' />
            </CardHeader>
            <CardContent>
              <div className='text-2xl font-bold text-destructive'>
                {fmtMoney(kpis?.overdueHighAmt ?? 0)}
              </div>
              <p className='mt-1 text-xs text-muted-foreground'>
                共 {kpis?.overdueHighCount ?? 0} 笔 · 触发信控锁单预警
              </p>
            </CardContent>
          </Card>

          <Card
            className={`cursor-pointer transition ${riskPool === 'unbilled' ? 'ring-2 ring-primary' : ''}`}
            onClick={() =>
              setRiskPool(riskPool === 'unbilled' ? 'all' : 'unbilled')
            }
          >
            <CardHeader className='flex flex-row items-center justify-between pb-2'>
              <CardTitle className='text-sm font-medium text-muted-foreground'>
                已发货未开票敞口
              </CardTitle>
              <FileWarningIcon className='h-4 w-4 text-indigo-600' />
            </CardHeader>
            <CardContent>
              <div className='text-2xl font-bold text-indigo-600'>
                {fmtMoney(kpis?.unbilledAmt ?? 0)}
              </div>
              <p className='mt-1 text-xs text-muted-foreground'>
                共 {kpis?.unbilledCount ?? 0} 笔 · 静默宽限中{' '}
                {kpis?.silencedCount ?? 0} 笔
              </p>
            </CardContent>
          </Card>
        </div>

        <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Input
              className='h-8 w-64 text-xs'
              placeholder='搜索客户 / 合同号 / 发票号 / 销售员...'
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className='h-8 rounded-md border bg-background px-2 text-xs'
              value={salesDept}
              onChange={(e) => {
                setSalesDept(e.target.value);
                setPage(1);
              }}
            >
              <option value='all'>全部销售部门</option>
              {(payload?.filterOptions.salesDepts ?? []).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              className='h-8 rounded-md border bg-background px-2 text-xs'
              value={salesPerson}
              onChange={(e) => {
                setSalesPerson(e.target.value);
                setPage(1);
              }}
            >
              <option value='all'>全部销售负责人</option>
              {(payload?.filterOptions.salesPersons ?? []).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            {riskPool !== 'all' && (
              <Button
                variant='ghost'
                size='sm'
                onClick={() => {
                  setRiskPool('all');
                  setPage(1);
                }}
              >
                清除分池筛选
              </Button>
            )}
          </div>
          <label className='flex cursor-pointer items-center gap-2 text-xs text-muted-foreground'>
            <Checkbox
              checked={includeWarranty}
              onCheckedChange={(v) => {
                setIncludeWarranty(v === true);
                setPage(1);
              }}
            />
            显示远期未到期质保金 ({scopeMeta?.warrantyCount ?? 0} 笔)
          </label>
        </div>

        <Card className='mb-4 overflow-hidden'>
          <div className='max-h-[65vh] overflow-auto'>
            <table className='w-full text-left text-xs'>
              <thead className='sticky top-0 z-10 border-b bg-muted text-muted-foreground'>
                <tr>
                  <th className='whitespace-nowrap px-2.5 py-2'>
                    单据 / 关联项目
                  </th>
                  <th className='whitespace-nowrap px-2.5 py-2'>
                    客户与对接人
                  </th>
                  <th className='whitespace-nowrap px-2.5 py-2'>
                    款项节点 / 发票
                  </th>
                  <th className='whitespace-nowrap px-2.5 py-2'>
                    到期日 / 账龄
                  </th>
                  <th className='whitespace-nowrap px-2.5 py-2 text-right'>
                    未核销应收额 (CNY)
                  </th>
                  <th className='whitespace-nowrap px-2.5 py-2'>
                    负责人 / 交互状态
                  </th>
                  <th className='sticky right-0 z-20 whitespace-nowrap bg-muted px-2.5 py-2 text-right shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]'>
                    一键催收推手
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y'>
                {rows.map((row) => (
                  <tr key={row.id} className='hover:bg-muted/30'>
                    <td className='px-3 py-2.5'>
                      <div className='font-mono font-semibold'>
                        {row.arDocCode}
                      </div>
                      <div className='text-[11px] text-muted-foreground'>
                        {row.projectCode || row.orderNo || '—'} ·{' '}
                        {row.projectName || ''}
                      </div>
                    </td>
                    <td className='px-3 py-2.5'>
                      <div className='font-medium'>{row.customerName}</div>
                      <div className='text-[11px] text-muted-foreground'>
                        {row.customerContact || '未维护联系人'}
                      </div>
                    </td>
                    <td className='px-3 py-2.5'>
                      <div>{row.stageLabel || '进度款'}</div>
                      <div className='font-mono text-[11px] text-muted-foreground'>
                        {row.invoiceNo ? `发票: ${row.invoiceNo}` : '暂未开票'}
                      </div>
                    </td>
                    <td className='px-3 py-2.5'>
                      <div className='font-mono'>{row.dueDate}</div>
                      <div className='mt-0.5'>
                        {row.overdueDays > 0 ? (
                          <StatusBadge
                            tone='warning'
                            className={
                              row.overdueDays >= 30
                                ? 'border-destructive/40 bg-destructive/10 text-destructive'
                                : undefined
                            }
                          >
                            逾期 {row.overdueDays} 天
                          </StatusBadge>
                        ) : (
                          <StatusBadge tone='info'>
                            还有 {Math.abs(row.overdueDays)} 天到期
                          </StatusBadge>
                        )}
                      </div>
                    </td>
                    <td className='px-3 py-2.5 text-right font-mono font-semibold'>
                      {fmtMoney(row.unpaidAmt)}
                    </td>
                    <td className='px-3 py-2.5'>
                      <div>
                        {row.salesPerson || '—'}{' '}
                        <span className='text-muted-foreground'>
                          ({row.salesDept || '营销部'})
                        </span>
                      </div>
                      <div className='mt-0.5 flex flex-wrap items-center gap-1'>
                        {row.isDisputed && (
                          <StatusBadge tone='warning'>争议挂账静默</StatusBadge>
                        )}
                        {row.promisedDate && (
                          <StatusBadge tone='success'>
                            承诺 {row.promisedDate} 回款
                          </StatusBadge>
                        )}
                        {!row.isSilenced && (
                          <span className='text-[11px] text-muted-foreground'>
                            已催 {row.remindCount} 次
                          </span>
                        )}
                      </div>
                    </td>
                    <td className='px-3 py-2.5 text-right'>
                      <div className='flex justify-end gap-1.5'>
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => void handleCopyWechat(row)}
                        >
                          <CopyIcon className='mr-1 h-3.5 w-3.5' />
                          复制微信话术
                        </Button>
                        <Button
                          size='sm'
                          variant='secondary'
                          onClick={() => {
                            setSelectedRow(row);
                            setPromisedDateInput(row.promisedDate ?? '');
                            setNoteInput('');
                          }}
                        >
                          话术预览 / 填承诺日
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td
                      colSpan={7}
                      className='px-4 py-8 text-center text-muted-foreground'
                    >
                      当前筛选条件下暂无待催收单据
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className='flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground'>
            <div>
              共{' '}
              <strong className='text-foreground'>{payload?.total ?? 0}</strong>{' '}
              笔未核销台账，第{' '}
              <strong className='text-foreground'>
                {payload?.page ?? page} / {payload?.totalPages ?? 1}
              </strong>{' '}
              页
            </div>
            <div className='flex items-center gap-2'>
              <select
                className='h-7 rounded-md border bg-background px-2 text-xs'
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value) || 50);
                  setPage(1);
                }}
              >
                <option value={20}>20 笔/页</option>
                <option value={50}>50 笔/页</option>
                <option value={100}>100 笔/页</option>
                <option value={200}>200 笔/页</option>
              </select>
              <Button
                size='sm'
                variant='outline'
                className='h-7 px-2 text-xs'
                disabled={(payload?.page ?? page) <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <Button
                size='sm'
                variant='outline'
                className='h-7 px-2 text-xs'
                disabled={(payload?.page ?? page) >= (payload?.totalPages ?? 1)}
                onClick={() =>
                  setPage((p) => Math.min(payload?.totalPages ?? 1, p + 1))
                }
              >
                下一页
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-sm'>
              自动推手与销售互动闭环日志（最近 20 条）
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-1.5 text-xs'>
            {actions.map((act) => (
              <div
                key={act.id}
                className='flex items-center justify-between border-b py-1.5 last:border-b-0'
              >
                <div>
                  <span className='font-mono font-medium'>{act.arDocCode}</span>{' '}
                  <span className='text-muted-foreground'>
                    [{act.operatorName || '系统'}]
                  </span>{' '}
                  {act.note || act.actionType}
                </div>
                <span className='font-mono text-[11px] text-muted-foreground'>
                  {new Date(act.createdAt).toLocaleString('zh-CN')}
                </span>
              </div>
            ))}
            {actions.length === 0 && (
              <div className='text-muted-foreground'>
                暂无互动记录，点击上方按钮或行内操作即可生成闭环留痕。
              </div>
            )}
          </CardContent>
        </Card>

        <Dialog
          open={Boolean(selectedRow)}
          onOpenChange={(open) => {
            if (!open) setSelectedRow(null);
          }}
        >
          {selectedRow && (
            <DialogContent className='max-w-2xl'>
              <DialogHeader>
                <DialogTitle>
                  {selectedRow.customerName} ·{' '}
                  {selectedRow.templates.stageTitle}
                </DialogTitle>
                <DialogDescription>
                  单据号：{selectedRow.arDocCode} ｜ 未核销金额：
                  {fmtMoney(selectedRow.unpaidAmt)}
                </DialogDescription>
              </DialogHeader>

              <div className='space-y-4 text-xs'>
                <div>
                  <div className='mb-1 flex items-center justify-between font-semibold'>
                    <span>1. 微信 / 企微催收话术（已自动植入业务单号）</span>
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => void handleCopyWechat(selectedRow)}
                    >
                      <CopyIcon className='mr-1 h-3.5 w-3.5' />
                      一键复制并计次
                    </Button>
                  </div>
                  <div className='rounded-md border bg-muted/40 p-3 leading-relaxed'>
                    {selectedRow.templates.wechatText}
                  </div>
                </div>

                <div>
                  <div className='mb-1 flex items-center justify-between font-semibold'>
                    <span>2. 正式对账 / 催款邮件模板</span>
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => void handleSendEmailRecord(selectedRow)}
                    >
                      <MailIcon className='mr-1 h-3.5 w-3.5' />
                      登记发送正式邮件函
                    </Button>
                  </div>
                  <pre className='max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-sans leading-relaxed'>
                    {`主题：${selectedRow.templates.emailSubject}\n\n${selectedRow.templates.emailBody}`}
                  </pre>
                </div>

                <div className='rounded-md border p-3'>
                  <div className='mb-2 font-semibold'>
                    3. 业财协同反馈（填报预计回款日后，宽限期内自动静默防骚扰）
                  </div>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Input
                      type='date'
                      className='w-44'
                      value={promisedDateInput}
                      onChange={(e) => setPromisedDateInput(e.target.value)}
                    />
                    <Input
                      className='flex-1'
                      placeholder='备注跟进情况（如：客户财务周五集中网银付款）'
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                    />
                    <Button size='sm' onClick={() => void handleSavePromise()}>
                      <CheckCircle2Icon className='mr-1 h-3.5 w-3.5' />
                      锁定回款承诺日
                    </Button>
                  </div>
                </div>
              </div>

              <DialogFooter className='sm:justify-between'>
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() =>
                    void (async () => {
                      await submitAction(
                        selectedRow,
                        selectedRow.isDisputed
                          ? 'dispute_release'
                          : 'dispute_hold',
                        {
                          note: selectedRow.isDisputed
                            ? '解除争议挂账，恢复正常催收'
                            : '工程验收变更核对中，申请争议挂账静默',
                        },
                      );
                      setSelectedRow(null);
                    })()
                  }
                >
                  <PauseCircleIcon className='mr-1 h-3.5 w-3.5' />
                  {selectedRow.isDisputed
                    ? '解除争议挂账'
                    : '标记争议挂账（暂停催收）'}
                </Button>
                <Button variant='outline' onClick={() => setSelectedRow(null)}>
                  关闭
                </Button>
              </DialogFooter>
            </DialogContent>
          )}
        </Dialog>
      </PageContainer>
    </RouteChildPage>
  );
}

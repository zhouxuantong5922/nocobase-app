import type { Application } from '@nocobase/app-server/application';
import {
  agentsToken,
  commandRef,
  type SubjectAssembly,
} from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  notificationKindRegistryToken,
  notificationServiceToken,
} from '@nocobase/app-plugin-notification/server';
import { schedulerServiceToken } from '@nocobase/app-plugin-scheduler/server/tokens';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceProvider } from '@nocobase/service-provider';
import {
  getDefaultDevRepoUrl,
  type FdeDevTaskRow,
} from '../services/fde-dev-tasks.js';
import {
  getYsCatalogOverview,
  getYsSyncSettings,
  runDueYsAutoSyncUnits,
  YS_ANOMALY_NOTIFICATION_KIND,
} from '../services/ys-governance.js';

const DOMAIN_COLLECTIONS = [
  { name: 'syncYsWatermarks', title: 'YS 同步任务与水位线' },
  { name: 'syncYsLogs', title: 'YS 同步流水日志' },
  { name: 'syncYsSalesContracts', title: 'YS 销售合同镜像' },
  { name: 'syncYsPurchaseOrders', title: 'YS 采购订单镜像' },
  { name: 'syncYsCostLedgers', title: 'YS 报销与工时台账' },
  { name: 'syncYsSettings', title: 'YS 同步开关与限流设置' },
  { name: 'syncYsUnitConfigs', title: 'YS 业务单元自动同步与列配置' },
  { name: 'syncYsRecords', title: 'YS 标准化只读单据镜像' },
  { name: 'syncYsOrgMembers', title: 'YS 组织员工与角色映射' },
  { name: 'syncYsAnomalies', title: 'YS 数据校验异常与上下游告警' },
  { name: 'fdeDevTasks', title: 'FDE 研发任务工单' },
  { name: 'cockpitArLedgers', title: '驾驶舱应收催收台账' },
  { name: 'cockpitArActions', title: '驾驶舱催收互动留痕' },
] as const;

const AGENT_DEFAULT_ACTIONS = [
  'user/read',
  'sync/read',
  'sync/run',
  'fde/devTaskRead',
  'fde/devTaskReport',
] as const;

export default class DomainSetupProvider extends ServiceProvider<Application> {
  public readonly name = 'app/domain-setup';
  private releases: Array<() => void> = [];

  public override async boot(): Promise<void> {
    const { container } = this.app;

    if (container.has(authorizationToken)) {
      const authz = container.resolve(authorizationToken);
      for (const collection of DOMAIN_COLLECTIONS) {
        authz.database.collections.add(collection);
      }
    }

    if (container.has(notificationKindRegistryToken)) {
      const registry = container.resolve(notificationKindRegistryToken);
      this.releases.push(
        registry.register({
          id: YS_ANOMALY_NOTIFICATION_KIND,
          contributor: 'my-app',
          contributorLabel: '用友 YS 数据同步与校验中心',
          category: '用友 YS 数据质检',
          categoryKey: 'ys-sync-anomaly',
          name: 'YS 单据同步校验与上下游影响告警',
          trigger:
            '当 YS 只读同步或数据校验检出缺项目编码、接口异常或预算超支时触发',
          recipients:
            '单据经办人或该业务域绑定的岗位责任人（项目经理/采购/仓储/财务）',
          businessRule:
            '在 YS 同步设置中开启异常自动通知，或在异常台账点击手动催办时发送',
          locales: ['zh-CN', 'en-US'],
          languagePolicy: '按接收人界面语言渲染中文或英文告警及上下游影响分析',
          variables: [
            { name: 'severity', description: '风险等级' },
            { name: 'unitTitle', description: '所属 YS 业务单元' },
            { name: 'title', description: '异常标题' },
            { name: 'detail', description: '异常明细描述' },
            { name: 'upstreamImpact', description: '上游溯源检查点' },
            { name: 'downstreamImpact', description: '下游阻断影响链路' },
            { name: 'ownerRoleTitle', description: '责任岗位角色' },
            { name: 'ownerName', description: '责任人姓名' },
          ],
          channels: { 'in-app': 'required' },
          content({ locale, data }) {
            const pickText = (val: unknown, fallback = ''): string =>
              typeof val === 'string'
                ? val
                : typeof val === 'number'
                  ? String(val)
                  : fallback;
            const isEn = locale.toLowerCase().startsWith('en');
            const sev = pickText(data.severity, 'HIGH');
            const unit = pickText(data.unitTitle, 'YS Table');
            const headline = pickText(data.title);
            const detail = pickText(data.detail);
            const up = pickText(data.upstreamImpact);
            const down = pickText(data.downstreamImpact);
            const role = pickText(data.ownerRoleTitle);
            const owner = pickText(data.ownerName);

            if (isEn) {
              return {
                title: `[YS ${sev}] ${headline}`,
                body: `Unit: ${unit} | Role: ${role} (${owner})\n${detail}\n${up}\n${down}`,
              };
            }
            return {
              title: `【YS质检·${sev}】${headline}`,
              body: [
                `业务表：${unit} ｜ 责任岗位：${role}（${owner}）`,
                `问题详情：${detail}`,
                up,
                down,
              ].join('\n'),
            };
          },
          sample: {
            severity: 'HIGH',
            unitTitle: '采购订单',
            title: '【采购订单】检出 2 条明细缺失项目编码',
            detail:
              '抽样单据号：PO-SAMPLE-001。需补齐项目辅助项以保障单项目成本核算。',
            upstreamImpact:
              '上游溯源【项目主档案 → 采购请购单】：请核查请购推单是否带入项目号。',
            downstreamImpact:
              '下游影响【采购入库单 → 应付事务单】：将导致项目动态成本归集断链。',
            ownerRoleTitle: '采购与供应链专员',
            ownerName: '示例采购员',
          },
        }),
      );
      this.releases.push(
        registry.register({
          id: 'cockpit.ar.reminder',
          contributor: 'my-app',
          contributorLabel: '经营可视化驾驶舱 · 智能催收',
          category: '应收回款督办',
          categoryKey: 'cockpit-ar-reminder',
          name: '临期与逾期应收款项催办提醒',
          trigger: '自动催收推手扫描到名下存在未静默的临期或逾期应收款时触发',
          recipients: '对应合同/应收单的销售负责人',
          businessRule: '已标记争议挂账、处于承诺回款宽限期内或远期质保金自动跳过',
          locales: ['zh-CN', 'en-US'],
          languagePolicy: '按接收人界面语言渲染',
          variables: [
            { name: 'count', description: '待催收笔数' },
            { name: 'highCount', description: '超30天高危笔数' },
            { name: 'totalAmount', description: '待催收总金额' },
            { name: 'sampleCustomer', description: '代表客户名称' },
          ],
          channels: { 'in-app': 'required' },
          content({ locale, data }) {
            const isEn = locale.toLowerCase().startsWith('en');
            return isEn
              ? {
                  title: `[AR Reminder] ${data.count} receivables due (¥${data.totalAmount})`,
                  body: `High risk (>=30d): ${data.highCount}. Top customer: ${data.sampleCustomer}. Open Cockpit to send reminders.`,
                }
              : {
                  title: `【应收催办】您有 ${data.count} 笔待跟进回款（合计 ¥${data.totalAmount}）`,
                  body: `其中逾期超 30 天高危 ${data.highCount} 笔（含 ${data.sampleCustomer} 等），请进入驾驶舱一键生成催款话术或填报预计回款日。`,
                };
          },
          sample: {
            count: '3',
            highCount: '1',
            totalAmount: '1,458,000.00',
            sampleCustomer: '浙江海湾石化建设集团',
          },
        }),
      );
    }

    if (
      container.has(schedulerServiceToken) &&
      container.has(databaseManagerToken)
    ) {
      const scheduler = container.resolve(schedulerServiceToken);
      const database = container.resolve(databaseManagerToken);
      const getNotifier = () =>
        container.has(notificationServiceToken)
          ? container.resolve(notificationServiceToken)
          : null;

      scheduler.registerTarget<{ readonly maxUnitsPerTick?: number }>({
        type: 'app.ys-auto-sync',
        title: '用友 YS 定时自动同步轮询',
        validate(config) {
          if (
            config === null ||
            typeof config !== 'object' ||
            Array.isArray(config)
          ) {
            return { valid: false, reason: 'config-must-be-object' };
          }
          const raw = (config as { maxUnitsPerTick?: unknown }).maxUnitsPerTick;
          if (
            raw !== undefined &&
            (typeof raw !== 'number' ||
              !Number.isInteger(raw) ||
              raw < 1 ||
              raw > 10)
          ) {
            return {
              valid: false,
              reason: 'maxUnitsPerTick-must-be-integer-between-1-and-10',
            };
          }
          return { valid: true };
        },
        async describe() {
          try {
            const [settings, overview] = await Promise.all([
              getYsSyncSettings(database),
              getYsCatalogOverview(database),
            ]);
            const enabledCount = overview.totals.autoSyncEnabledUnits;
            return {
              targetLabel: '用友 YS 受控自动增量同步',
              description: settings.autoSyncEnabled
                ? `已开启（数据源：${settings.effectiveSource}，限速 ${settings.qpsLimit} req/s，已启用 ${enabledCount} 个业务单元）`
                : `总开关未开启（已勾选 ${enabledCount} 个业务单元，可在 YS 数据同步页一键开启）`,
              href: '/sync',
              state: settings.autoSyncEnabled ? 'ready' : 'disabled',
            };
          } catch {
            return {
              targetLabel: '用友 YS 受控自动增量同步',
              href: '/sync',
              state: 'ready',
            };
          }
        },
        async start(config, context) {
          const outcome = await runDueYsAutoSyncUnits(database, getNotifier(), {
            maxUnitsPerTick: config.maxUnitsPerTick ?? 2,
            operatorId: `scheduler:${context.occurrenceId}`,
          });
          if (outcome.skipped) {
            return {
              state: 'skipped',
              reason: outcome.reason,
            };
          }
          if (
            outcome.failedCount > 0 &&
            outcome.failedCount >= outcome.syncedUnits.length
          ) {
            return {
              state: 'failed',
              reason: `ys-sync-all-units-failed:${outcome.syncedUnits.join(',')}`,
            };
          }
          return {
            state: 'completed',
            outcome: 'succeeded',
            result: {
              syncedUnits: outcome.syncedUnits,
              fetched: outcome.fetched,
              inserted: outcome.inserted,
              updated: outcome.updated,
              failedCount: outcome.failedCount,
            },
          };
        },
      });

      scheduler.defineSchedule({
        key: 'sync.ys-auto-poll',
        title: '用友 YS 受控自动同步轮询',
        description:
          '每 5 分钟检查开启自动同步且到期的 YS 业务单元，按全局 QPS 限速串行执行历史断点续拉或增量水位线同步',
        schedule: { cron: '*/5 * * * *', timezone: 'Asia/Shanghai' },
        target: {
          type: 'app.ys-auto-sync',
          config: { maxUnitsPerTick: 2 },
        },
      });
    }

    if (!container.has(agentsToken)) return;
    const agents = container.resolve(agentsToken);

    this.releases.push(
      agents.actions.provide(() => [
        {
          key: 'user/read',
          group: 'users',
          title: { key: '读取用户范围', ns: '' },
          groupTitle: { key: '用户与组织', ns: '' },
          description: { key: '读取用户可见范围及成员名单', ns: '' },
          defaultOn: true,
        },
        {
          key: 'sync/read',
          group: 'sync',
          title: { key: '读取 YS 同步镜像', ns: '' },
          groupTitle: { key: '用友 YS 数据同步', ns: '' },
          description: {
            key: '查询 YS 同步水位、日志及销售合同/采购/成本只读镜像',
            ns: '',
          },
          defaultOn: true,
        },
        {
          key: 'sync/run',
          group: 'sync',
          title: { key: '触发 YS 数据同步', ns: '' },
          groupTitle: { key: '用友 YS 数据同步', ns: '' },
          description: {
            key: '按当前环境策略执行 Mock 或受控手动镜像拉取',
            ns: '',
          },
          defaultOn: true,
        },
        {
          key: 'fde/devTaskRead',
          group: 'fde',
          title: { key: '查看 FDE 研发工单', ns: '' },
          groupTitle: { key: 'FDE 研发协同', ns: '' },
          description: { key: '查看研发工单与目标 Git 分支配置', ns: '' },
          defaultOn: true,
        },
        {
          key: 'fde/devTaskReport',
          group: 'fde',
          title: { key: '回传 FDE 研发结果', ns: '' },
          groupTitle: { key: 'FDE 研发协同', ns: '' },
          description: {
            key: '将分支提交说明与验证状态回写至 FDE 研发工单',
            ns: '',
          },
          defaultOn: true,
        },
      ]),
    );

    this.releases.push(
      agents.agents.setDefaults(() => ({
        instructions: null,
        actions: [...AGENT_DEFAULT_ACTIONS],
      })),
    );

    try {
      await agents.agents.applyDefaults({ preserveInstructions: true });
    } catch {
      // Initial schema migration checks may boot before agAgents rows exist.
    }

    this.releases.push(
      agents.subjects.register({
        kind: 'devTask',
        title: { key: 'FDE 研发任务', ns: '' },
        path: '/digital-human/dev-tasks',
        triggers: {
          dispatch: { key: '派发源码开发', ns: '' },
        },
        context: {
          async assemble(conn, claim): Promise<SubjectAssembly> {
            const task = await conn
              .repository<FdeDevTaskRow>('fdeDevTasks')
              .findOne({ filter: { id: claim.run.subject.id } });
            if (!task) {
              throw new Error(
                `Dev task ${claim.run.subject.id} does not exist.`,
              );
            }
            const repoUrl = task.repoUrl?.trim() || getDefaultDevRepoUrl();
            const latestInput = claim.inputs.at(-1)?.text ?? task.specSummary;
            const reportCmd = commandRef(
              claim.cli,
              'fde dev-task report',
              '--file',
            );

            return {
              subject: {
                key: task.code,
                title: task.title,
                url: '/digital-human/dev-tasks',
                noun: 'dev task',
              },
              guidance: {
                rules: [
                  'Before editing code, read AGENTS.md, docs/architecture.md, and docs/specs/ in full.',
                  `Work strictly inside the checked-out Git repository on branch ${task.branchName}.`,
                  'Run pnpm typecheck (and relevant checks) before committing and pushing your branch.',
                  `Report completion summary and commit hash back to the platform using ${reportCmd}.`,
                ],
                whenBlocked:
                  'Explain the exact blocker (git auth, test failure, or missing Spec detail) and update status via CLI report.',
              },
              task: [
                `研发工单编号：${task.code}`,
                `目标能力域：${task.targetDomain}`,
                `Git 基础分支：${task.baseBranch} → 开发分支：${task.branchName}`,
                `Spec 摘要：\n${task.specSummary}`,
              ].join('\n'),
              context: JSON.stringify(
                {
                  id: task.id,
                  code: task.code,
                  targetDomain: task.targetDomain,
                  baseBranch: task.baseBranch,
                  branchName: task.branchName,
                  status: task.status,
                },
                null,
                2,
              ),
              turn: {
                prompt: latestInput,
                fresh:
                  '这是一个独立的 Git 分支研发工作区（模式 2）。请先确认当前处于目标分支后按 Spec 编码、验证并提交推送。',
                resumed:
                  '继续在该分支工作区推进未完成的改造与验证，完成后推送并回传工单结果。',
              },
              data: {
                id: task.id,
                code: task.code,
                targetDomain: task.targetDomain,
                branchName: task.branchName,
                baseBranch: task.baseBranch,
                repoUrl,
              },
              dirs: [
                {
                  kind: 'repo',
                  url: repoUrl,
                  defaultBranch: task.baseBranch || 'main',
                  branch: task.branchName,
                  path: 'nocobase-app',
                },
              ],
              scopes: [],
            };
          },
        },
        sink: {
          async onRunFinished(tx, run): Promise<void> {
            const repo = tx.conn.repository<FdeDevTaskRow>('fdeDevTasks');
            const current = await repo.findOne({
              filter: { id: run.subject.id },
            });
            if (!current) return;

            const nextStatus =
              run.status === 'completed'
                ? 'review'
                : run.status === 'cancelled'
                  ? 'draft'
                  : 'failed';
            const fallbackSummary =
              current.reportSummary ||
              run.summary ||
              (run.failureReason
                ? `执行未完成（${run.failureReason}）：${run.failureDetail ?? ''}`
                : null);

            await repo.updateOne({
              filter: { id: current.id },
              values: {
                status: nextStatus,
                reportSummary: fallbackSummary,
                updatedAt: new Date(),
              },
            });
          },
        },
      }),
    );
  }

  public override shutdown(): Promise<void> {
    for (const release of this.releases.splice(0)) release();
    return Promise.resolve();
  }
}

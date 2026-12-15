import fileUi from '../extensions/nocobase-file-component-ui/locales/zh-CN.js';
import type { AppResource } from './en-US.js';
import systemZhCN from './system/zh-CN.js';

const zhCN: AppResource = {
  ...systemZhCN,
  ...fileUi,
  navigation: {
    ...systemZhCN.navigation,
    syncYs: 'YS 数据同步',
    syncTopology: '业财工程拓扑',
    grossMargin: '全链路毛利率分析',
    mrpCenter: 'MRP 净需求模拟',
    receivablesCenter: '智能催收推手',
    analyticsCenter: '数据分析中心',
    cockpit: '经营可视化驾驶舱',
    engDrawings: '工程图纸库 (NAS 7级·建设中)',
    flowTracking: '销采跟单与交付进度表 (建设中)',
    dhHub: '内部 AI 与储能方案库',
    dhOverview: '数字员工与方案总览',
    dhDevTasks: 'Runner 研发工单 (Git)',
    engSop: '3D 音视频 SOP / 过关考 (建设中)',
    assetsAudit: 'IT 资产盘点与审计日志 (建设中)',
  },
  portal: {
    quickLaunchTitle: '统一工作台核心能力域',
    quickLaunchDescription:
      '同源兼容企业内网 Web 门户与钉钉 / 飞书统一工作台入口，按当前架构基线分阶段持续迭代。',
    openModule: '进入模块',
  },
  analytics: {
    traceabilityNote:
      '原始币种、当时汇率（日期/类型）、原币单价金额与折算人民币数据完整保留并可逐行溯源；外币行按原始单据 exchRate 折算，汇率缺失时不伪造折算并显式标记。',
    warning: {
      fxMissing:
        '存在 {{count}} 行外币汇率缺失，折算金额已留空并标记，原币数据仍完整保留',
    },
    kpi: {
      convertedIncluded: '含税采购总额（折算 CNY）',
      convertedExcluded: '无税采购总额（折算 CNY）',
    },
    exportCount: '导出 CSV（可选字段，当前 {{count}} 条）',
    columns: {
      originalCurrency: '原始币种',
      exchangeRate: '当时汇率',
      originalExcludedAmount: '原币无税金额',
      originalIncludedAmount: '原币含税金额',
      convertedExcludedAmount: '折算无税金额(CNY)',
      convertedIncludedAmount: '折算含税金额(CNY)',
      convertedMinPrice: '折算最低价',
      convertedMaxPrice: '折算最高价',
      convertedLatestPrice: '折算最新价',
      convertedAvgPrice: '折算平均价',
      action: '操作',
      originalPriceExTax: '原币无税单价',
      originalPriceIncTax: '原币含税单价',
      originalAmountExTax: '原币无税金额',
      originalAmountIncTax: '原币含税金额',
      convertedPriceExTax: '折算无税单价',
      convertedPriceIncTax: '折算含税单价',
      convertedAmountExTax: '折算无税金额',
      convertedAmountIncTax: '折算含税金额',
      traceAction: '溯源',
    },
    drilldown: {
      exportButton: '导出明细 CSV（可选字段）',
    },
    fieldsDialog: {
      titleSummary: 'CSV 导出字段选择 — 采购价格聚合表',
      titleDrilldown: 'CSV 导出字段选择 — 采购订单溯源明细',
      description:
        '按当前筛选导出所选字段；每个字段均展示原始 YS 字段来源映射与换算/聚合规则，映射覆盖全部返回字段。',
      loading: '正在加载完整字段映射目录…',
      loadFailed: '字段目录加载失败，请稍后重试',
      selectAll: '全选',
      resetDefault: '恢复默认',
      clear: '清空',
      selectedCount: '已选 {{count}} / {{total}} 个字段',
      export: '导出 CSV（{{count}} 列）',
      cancel: '取消',
      selectAtLeastOne: '请至少选择 1 个导出字段',
      sourceFields: '原始字段',
      derivedFrom: '派生自 {{field}}',
      excludedTitle: '排除的表头级 / ID 字段（不参与行金额计算）',
      group: {
        dimension: '基础维度',
        fx: '原始币种与汇率',
        original: '原币口径',
        converted: '折算人民币口径',
        stats: '统计与波动',
        trace: '原始记录溯源',
      },
    },
    trace: {
      title: '原始数据溯源',
      description: '镜像记录 ↔ YS 原始字段 ↔ 归一化/折算字段完整对应关系。',
      missingRecord: '未找到原始记录或该来源单元不支持溯源',
      sourceRecord: '原始记录主键',
      unitKey: '来源单元',
      docCode: '单据编号',
      lineId: 'YS 行 ID',
      outputField: '输出字段',
      rawField: '原始字段',
      rawValue: '原始值',
      normalizedValue: '归一化值',
      convertedValue: '折算值',
      formula: '规则/公式',
      excludedTitle: '排除的表头级 / ID 字段原始值',
    },
  },
};

export default zhCN;

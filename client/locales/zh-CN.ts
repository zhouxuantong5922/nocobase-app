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
};

export default zhCN;

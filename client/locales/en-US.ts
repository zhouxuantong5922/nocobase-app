import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';

const enUS = {
  ...systemEnUS,
  ...fileUi,
  navigation: {
    ...systemEnUS.navigation,
    syncYs: 'YS Data Sync',
    syncTopology: 'ERP Engineering Topology',
    grossMargin: 'Gross Margin Analysis',
    mrpCenter: 'MRP Net Demand',
    receivablesCenter: 'Receivables Copilot',
    analyticsCenter: 'Analytics Hub',
    cockpit: 'Executive Cockpit',
    engDrawings: 'Engineering Drawings (WIP)',
    flowTracking: 'Sales & Procurement Flow (WIP)',
    dhHub: 'Internal AI & Solutions',
    dhOverview: 'AI & Solutions Overview',
    dhDevTasks: 'Runner Dev Tasks (Git)',
    engSop: '3D SOP & Exam (WIP)',
    assetsAudit: 'IT Assets & Audit Logs (WIP)',
  },
  portal: {
    quickLaunchTitle: 'Unified Workbench Modules',
    quickLaunchDescription:
      'Dual-entry unified platform modules aligned with intranet Web portal & DingTalk workbench.',
    openModule: 'Open module',
  },
};

export type AppResource = LocaleResource<typeof enUS>;

export default enUS;

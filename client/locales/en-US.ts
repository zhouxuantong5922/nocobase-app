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
  analytics: {
    traceabilityNote:
      'Original currency, historical exchange rate (date/type), original-currency amounts and converted CNY amounts are preserved with line-level traceability; FX rates come from the source document exchRate and are never fabricated.',
    warning: {
      fxMissing:
        '{{count}} line(s) have missing foreign exchange rates; converted values are left blank and flagged while original data is kept intact',
    },
    kpi: {
      convertedIncluded: 'Total Purchases Incl. Tax (converted CNY)',
      convertedExcluded: 'Total Purchases Excl. Tax (converted CNY)',
    },
    exportCount: 'Export CSV (selectable fields, {{count}} rows)',
    columns: {
      originalCurrency: 'Original Currency',
      exchangeRate: 'FX Rate at Time',
      originalExcludedAmount: 'Original Amount (Excl. Tax)',
      originalIncludedAmount: 'Original Amount (Incl. Tax)',
      convertedExcludedAmount: 'Converted Amount Excl. Tax (CNY)',
      convertedIncludedAmount: 'Converted Amount Incl. Tax (CNY)',
      convertedMinPrice: 'Converted Min Price',
      convertedMaxPrice: 'Converted Max Price',
      convertedLatestPrice: 'Converted Latest Price',
      convertedAvgPrice: 'Converted Avg Price',
      action: 'Actions',
      originalPriceExTax: 'Original Unit Price (Excl. Tax)',
      originalPriceIncTax: 'Original Unit Price (Incl. Tax)',
      originalAmountExTax: 'Original Amount (Excl. Tax)',
      originalAmountIncTax: 'Original Amount (Incl. Tax)',
      convertedPriceExTax: 'Converted Unit Price (Excl. Tax)',
      convertedPriceIncTax: 'Converted Unit Price (Incl. Tax)',
      convertedAmountExTax: 'Converted Amount (Excl. Tax)',
      convertedAmountIncTax: 'Converted Amount (Incl. Tax)',
      traceAction: 'Trace',
    },
    drilldown: {
      exportButton: 'Export Detail CSV (selectable fields)',
    },
    fieldsDialog: {
      titleSummary: 'CSV Export Fields — Purchase Price Summary',
      titleDrilldown: 'CSV Export Fields — Purchase Order Traceability Detail',
      description:
        'Export selected fields under current filters. Every field shows its raw YS source mapping and conversion/aggregation rule; mappings cover all returned fields.',
      loading: 'Loading complete field mapping catalog…',
      loadFailed: 'Failed to load field catalog',
      selectAll: 'Select all',
      resetDefault: 'Reset default',
      clear: 'Clear',
      selectedCount: '{{count}} / {{total}} fields selected',
      export: 'Export CSV ({{count}} columns)',
      cancel: 'Cancel',
      selectAtLeastOne: 'Select at least one export field',
      sourceFields: 'Raw fields',
      derivedFrom: 'Derived from {{field}}',
      excludedTitle:
        'Excluded header-level / ID fields (not used as line amounts)',
      group: {
        dimension: 'Dimensions',
        fx: 'Original Currency & FX Rate',
        original: 'Original Currency Values',
        converted: 'Converted CNY Values',
        stats: 'Statistics & Variance',
        trace: 'Source Record Traceability',
      },
    },
    trace: {
      title: 'Source Data Traceability',
      description:
        'Complete mapping between mirror record, raw YS fields and normalized/converted values.',
      missingRecord: 'Source record not found or unsupported source unit',
      sourceRecord: 'Source Record ID',
      unitKey: 'Source Unit',
      docCode: 'Document No.',
      lineId: 'YS Line ID',
      outputField: 'Output Field',
      rawField: 'Raw Field',
      rawValue: 'Raw Value',
      normalizedValue: 'Normalized Value',
      convertedValue: 'Converted Value',
      formula: 'Rule / Formula',
      excludedTitle: 'Excluded header-level / ID field raw values',
    },
  },
};

export type AppResource = LocaleResource<typeof enUS>;

export default enUS;

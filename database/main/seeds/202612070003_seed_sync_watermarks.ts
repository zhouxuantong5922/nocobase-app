import { defineSeed } from '@nocobase/db';

const DEFAULT_DOMAINS = [
  {
    id: 'wm-sales-contracts',
    domain: 'sales_contracts',
    domainTitle: 'YS 销售合同与回款镜像',
  },
  {
    id: 'wm-purchase-orders',
    domain: 'purchase_orders',
    domainTitle: 'YS 采购订单与付款镜像',
  },
  {
    id: 'wm-cost-ledgers',
    domain: 'cost_ledgers',
    domainTitle: 'YS 报销与工时成本镜像',
  },
] as const;

export default defineSeed({
  name: '202612070003_seed_sync_watermarks',

  async run(context) {
    const repo = context.repository('syncYsWatermarks');
    const now = new Date();
    for (const item of DEFAULT_DOMAINS) {
      const exists = await repo.exists({ filter: { domain: item.domain } });
      if (exists) continue;
      await repo.createOne({
        values: {
          id: item.id,
          domain: item.domain,
          domainTitle: item.domainTitle,
          syncMode: 'mock',
          cursor: null,
          lastSyncedAt: null,
          status: 'idle',
          recordCount: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
  },
});

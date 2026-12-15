# 功能设计说明书（Spec）：数据分析中心采购订单溯源与 CSV 字段选择

- **功能标识 / 所属域**：`analytics-purchase-traceability`（数据分析中心 `analytics`，采购供应域）
- **所属架构层级**：L4 统一平台（经营可视化驾驶舱 › 数据分析中心）
- **面向 L5 角色视图**：采购部 / 领导层 / 财务（经 `/api/analytics/*` 权限策略校验）
- **数据安全分级**：黄级（内部受控）
- **数据库表前缀**：不新增表；只读既有 `sync_ys_records`（`sync_` 域 YS 镜像记录）与供应商主档镜像
- **Git 分支**：当前分支 `feat/cockpit-receivables`（或新分支 `feat/analytics-purchase-traceability`）
- **当前状态**：已实现（待验收）
- **参考规范**：`docs/architecture.md`、`AGENTS.md`、`.agents/skills/nocobase-app-development/SKILL.md`

---

## 1. 目标与业务范围

### 1.1 业务目标与省时基线（FDE 视角）

**现状问题**（已用本地 `ys_mirror_dev` 实证）：

- `scm_purchase_order` 真实 `rawPayload` 外币行示例：`currency_code=USD`、`natCurrency_code=CNY`、`exchRate=6.7069`、`exchRateDate=2026-12-09`、`oriUnitPrice=42.04`、`purchaseOrders_natUnitPrice=281.958`、`listOriSum=252.24`、`purchaseOrders_natSum=1691.75`。
- 现 `server/services/analytics-procurement.ts` 取 `natCurrency_code` 当币种（外币行被错误标成 CNY），且读取了并不存在的 `raw.natUnitPrice` 后回退到 `oriUnitPrice`，把 42.04 USD 当作 42.04 CNY 参与聚合；原始币种与当时汇率完全丢失，无法溯源。
- CSV 导出固定 15 列，无法按需选择字段，也缺少原币/汇率/原始记录映射。

**目标**：

1. 保留换算后人民币分析口径，同时完整保留**原始币种、当时汇率（汇率值/日期/类型）、原币单价与金额、折算人民币单价与金额**以及**原始记录对应关系**（`recordId` / `rowUid` / `lineId` / `docCode`）。
2. 提供 CSV 导出字段选择（聚合主表 + 钻取明细），字段目录由服务端统一注册，**每个可选/返回字段都有完整映射（原始字段 + 转换公式/兜底链）**，外债字段缺失时不伪造汇率并显式标记。
3. 修复采购入库来源单元键不一致：`scm_purchase_in` → 镜像实际 `unitKey=scm_pur_in`（保留旧参数别名兼容）。

**省时基线**：原人工核对一笔外币采购单需在 YS 原单与分析表间逐字段比对（约 5–10 分钟/张，且易把 USD 当 CNY）；改造后页面/导出直接给出原币↔折算↔原始记录字段级对应关系，单笔核对 < 1 分钟。

### 1.2 核心场景与边界

- **本次包含（In Scope）**：
  - `analytics-procurement` 数据归一化层增加原币/汇率/双口径金额/溯源标识字段，并统一字段映射注册表。
  - 主表按「供应商 × 物料 × 原始币种」聚合，输出原币口径与折算 CNY 口径双列、汇率区间/加权均值/最新汇率；KPI 总额统一按折算 CNY 汇总。
  - 钻取明细返回逐行原币与折算明细、汇率、原始记录标识；新增明细行级溯源查询。
  - CSV 导出支持 `fields` 字段选择（主表聚合与钻取明细），未知字段返回 400。
  - 字段目录/映射 API；前端字段选择弹窗、映射说明与溯源弹窗；`zh-CN` / `en-US` 词条。
  - 补充服务端测试（含外币采购订单夹具与映射完整性断言）。
- **本次不做（Out of Scope）**：
  - 不修改 `sync_ys_records` 表结构、`rawPayload` 与 YS 同步逻辑，不做历史落库重算（实时读取 `rawPayload` 计算）。
  - 不写回 YS、不改其他分析报表（毛利/MRP/催收）；不拆分/重构 `analytics` 其他领域规划卡片。
  - 不改变既有权限模型（沿用 `syncYsRecords:read` 校验）。

---

## 2. 数据表与外部数据源设计

### 2.1 新增 / 变更数据表（NocoBase 扩展库）

无新增/变更表与迁移。读取既有：

| 物理表 (Collection)                       | 用途                                                                                                         | 关键字段                                                                                                                                   |
| :---------------------------------------- | :----------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| `syncYsRecords`（`sync_ys_records`）      | YS 镜像原始记录（`unitKey`: `scm_purchase_order` / `scm_pur_in` / `mfg_subcontract_order`、`master_vendor`） | `id`, `rowUid`, `docId`, `lineId`, `docCode`, `docDate`, `partnerName`, `projectCode`, `materialCode`, `materialName`, `qty`, `rawPayload` |
| 供应商主档记录（`unitKey=master_vendor`） | `vendorCode ↔ vendorName` 补全                                                                               | `rawPayload.code` / `rawPayload.name`                                                                                                      |

### 2.2 归一化行模型与完整字段映射

新增字段注册表作为唯一事实源（`server/services/analytics-procurement-fields.ts`），同时驱动聚合返回、钻取返回、CSV 表头/取值与字段目录 API。下表中「原始字段」均为 `rawPayload` JSON 路径；`sync.*` 为 `syncYsRecords` 列。

#### 2.2.1 采购订单（`scm_purchase_order`）完整映射（逐字段）

| 输出字段                   | 含义                         | 原始字段 / 来源                                                                                    | 转换与兜底规则                                                                                                                  |
| :------------------------- | :--------------------------- | :------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `recordId`                 | 镜像记录主键（溯源锚点）     | `sync.id`                                                                                          | 直取                                                                                                                            |
| `rowUid`                   | 行唯一键                     | `sync.rowUid`                                                                                      | 直取                                                                                                                            |
| `lineId`                   | YS 行 ID                     | `sync.lineId`；`raw.purchaseOrders_id` / `raw.detailId` / `raw.id`                                 | 依序取首个非空                                                                                                                  |
| `docId`                    | YS 单据 ID                   | `sync.docId`；`raw.purchaseOrders_id` / `raw.id`                                                   | 依序取首个非空                                                                                                                  |
| `docCode`                  | 单据编号                     | `sync.docCode`；`raw.code`                                                                         | 依序取首个非空                                                                                                                  |
| `docDate`                  | 单据日期                     | `raw.auditTime` / `raw.auditDate` / `raw.vouchdate` / `raw.createTime`；`sync.docDate`             | 取前 10 位 `YYYY-MM-DD`                                                                                                         |
| `projectCode`              | 项目编码                     | `sync.projectCode`；`raw.purchaseOrders_project_code` / `raw.project_code`                         | 去空                                                                                                                            |
| `vendorCode`               | 供应商编码                   | `raw.vendor_code` / `raw.vendorCode`；`master_vendor` 按 `raw.vendor_name`/`sync.partnerName` 反查 | 缺失记 `UNKNOWN`                                                                                                                |
| `vendorName`               | 供应商名称                   | `raw.vendor_name` / `sync.partnerName`；`master_vendor` 按编码反查                                 | 缺失回退 `vendorCode`                                                                                                           |
| `materialCode`             | 物料编码                     | `raw.product_cCode` / `raw.productsku_cCode` / `raw.productCode`；`sync.materialCode`              | 依序取首个非空；为空行跳过                                                                                                      |
| `materialName`             | 物料名称                     | `raw.product_cName` / `raw.productsku_cName` / `raw.productName`；`sync.materialName`              | 缺失回退 `materialCode`                                                                                                         |
| `qty`                      | 计价数量                     | `raw.purchaseOrders_priceQty` / `raw.priceQty` / `raw.qty`；`sync.qty`                             | 必填，`<=0` 行跳过，保留 4 位                                                                                                   |
| `taxRate`                  | 税率(%)                      | `raw.taxRate` / `raw.listTaxRate`                                                                  | 缺省 13（保持现行为）                                                                                                           |
| `originalCurrency`         | **原始币种**                 | `raw.currency_code` / `raw.currency_name` / `raw.currency`                                         | 缺省 `'CNY'`                                                                                                                    |
| `baseCurrency`             | 本位币种                     | `raw.natCurrency_code` / `raw.natCurrency_name`                                                    | 缺省 `'CNY'`                                                                                                                    |
| `exchangeRate`             | **当时汇率**                 | `raw.exchRate`                                                                                     | 原始币种=本位币时固定 `1`；外币且 `exchRate>0` 直取；外币且缺失/非法时置 `null` 并标记 `fxMissing=true`（不再用固定汇率表伪造） |
| `exchangeRateDate`         | 汇率日期                     | `raw.exchRateDate`                                                                                 | 取前 10 位；缺失为空                                                                                                            |
| `exchangeRateType`         | 汇率类型                     | `raw.exchRateType_name` / `raw.exchRateType`                                                       | 直取                                                                                                                            |
| `originalUnitPriceExTax`   | 原币无税单价                 | `raw.oriUnitPrice`                                                                                 | 缺失时用原币含税单价/(1+税率)                                                                                                   |
| `originalUnitPriceIncTax`  | 原币含税单价                 | `raw.oriTaxUnitPrice`                                                                              | 缺失时用原币无税单价×(1+税率)                                                                                                   |
| `originalAmountExTax`      | 原币无税行金额               | `raw.listOriSum` - `raw.listOriTax`                                                                | 缺失时 `qty × originalUnitPriceExTax`                                                                                           |
| `originalAmountIncTax`     | 原币含税行金额               | `raw.listOriSum`                                                                                   | 缺失时 `qty × originalUnitPriceIncTax`                                                                                          |
| `convertedUnitPriceExTax`  | 折算本位币无税单价           | `raw.purchaseOrders_natUnitPrice` / `raw.natUnitPrice`                                             | 缺失时 `originalUnitPriceExTax × exchangeRate`；汇率缺失则该值 `null`                                                           |
| `convertedUnitPriceIncTax` | 折算本位币含税单价           | `raw.purchaseOrders_natTaxUnitPrice` / `raw.natTaxUnitPrice`                                       | 缺失时 `originalUnitPriceIncTax × exchangeRate`                                                                                 |
| `convertedAmountExTax`     | 折算本位币无税金额           | `raw.purchaseOrders_natMoney` / `raw.natMoney`                                                     | 缺失时 `originalAmountExTax × exchangeRate`                                                                                     |
| `convertedAmountIncTax`    | 折算本位币含税金额           | `raw.purchaseOrders_natSum` / `raw.natSum`                                                         | 缺失时 `originalAmountIncTax × exchangeRate`                                                                                    |
| `rawUnitPriceExTax`        | 原始载荷值留痕（可选溯源列） | `raw.oriUnitPrice` 原值                                                                            | 与 `originalUnitPriceExTax` 同值，用于溯源展示对照                                                                              |
| `rawExchangeRate`          | 原始汇率留痕（可选溯源列）   | `raw.exchRate` 原值                                                                                | 与 `exchangeRate` 同值，缺失为 `null`                                                                                           |

**明确排除的表头级字段（不得当作行金额/汇率）**：`raw.moneysum`、`raw.oriSum`、`raw.oriTax`、`raw.natTax`（实测为单据表头合计；如 USD 行 `moneysum=154912.9` 与行金额 `listOriSum=252.24` 不同），在字段目录中登记为 `excludedRawFields` 并标注原因。

#### 2.2.2 其他来源单元映射完整性

同一字段注册表为每个来源单元提供完整映射条目（原始字段路径列表 + 兜底公式；缺失字段用 `fallback` 显式声明，不允许空映射）：

- **采购入库单（`scm_pur_in`，兼容入参别名 `scm_purchase_in`）**：按采购入库载荷字段映射原币/汇率/金额；若某字段不存在，填入该单元的显式兜底链（同采购订单一致的原币×汇率推导），字段目录返回该单元的 `rawFields` 与 `fallback` 供前端展示。
- **委外订单（`mfg_subcontract_order`）**：已确认可用字段 `orderSubcontractProduct_oriUnitPrice`、`orderSubcontractProduct_oriTaxUnitPrice`、`orderSubcontractProduct_natUnitPrice`、`orderSubcontractProduct_natTaxUnitPrice`、`orderSubcontractProduct_oriSum`、`orderSubcontractProduct_oriTax`、`orderSubcontractProduct_natSum`、`orderSubcontractProduct_natMoney`、`orderSubcontractProduct_taxRate`、`orderSubcontract_fcId`、`orderSubcontract_tcId`、`netMoneyFC`、`netMoneyTC`；汇率优先 `raw.exchRate`，缺失时由 `natUnitPrice/oriUnitPrice`（或 `netMoneyTC/netMoneyFC`）推导并在溯源中标注 `derived`。
- **映射完整性规则**：字段目录中每个可导出/返回字段在 3 个来源单元下都必须有 `rawFields[]` 或 `deriveFrom`（二者至少其一非空）；服务层启动/测试断言无孤儿字段、无未登记字段。

### 2.3 外部底座依赖与防环链设计

- 只读 `syncYsRecords.rawPayload`（YS 15 分钟只读镜像落库后的记录），不直连 YS、不写回、不修改同步表；无四段式写回场景。
- 本地离线（`YS_SYNC_MODE=mock`）与生产运行路径一致，全部读取本地 NocoBase 库中的镜像记录。
- 汇率缺失时**不伪造**：保留原币金额，折算字段可为 `null`，行上 `fxMissing=true`，页面显示「汇率缺失」徽标，CSV 中原币字段照常导出。

---

## 3. API 路由与权限 ID 设计

### 3.1 后端接口列表（沿用 `/api/analytics/*` 鉴权：`auth.required()` + `syncYsRecords:read` 策略）

| 方法  | 路径                                              | 权限动作             | 请求参数 (Zod 校验)                                                                            | 返回说明                                                                                                                                                                                                                                                                                                                                                                 |
| :---- | :------------------------------------------------ | :------------------- | :--------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET` | `/api/analytics/supplier-prices`                  | `syncYsRecords:read` | 既有筛选 + `currency` 按**原始币种**过滤；`sourceUnit` 兼容 `scm_purchase_in`→`scm_pur_in`     | 行新增：`originalCurrency`, `baseCurrency`, `exchangeRateMin/Max/Avg`, `latestExchangeRate/Date`, `original*` 原币金额与价格、`converted*` 折算金额与价格（旧字段 `currency`/`taxIncludedAmount`/价格保留，`currency`=原始币种、`*Amount`/`*Price`=折算 CNY 兼容语义），`fxMissingCount`；KPI 总额统一按折算 CNY 汇总                                                    |
| `GET` | `/api/analytics/supplier-prices/drilldown`        | `syncYsRecords:read` | 既有参数                                                                                       | `orders[]` 新增：`recordId`, `rowUid`, `lineId`, `docId`, `taxRate`, `originalCurrency`, `baseCurrency`, `exchangeRate`, `exchangeRateDate`, `exchangeRateType`, `originalUnitPriceExTax/IncTax`, `originalAmountExTax/IncTax`, `convertedUnitPriceExTax/IncTax`, `convertedAmountExTax/IncTax`, `fxMissing`（旧 `currency`/`unitPrice*`/`amount*` 保留为折算 CNY 兼容） |
| `GET` | `/api/analytics/supplier-prices/fields`           | `syncYsRecords:read` | `sourceUnit`, `scope=summary\|drilldown`                                                       | `{ data: { sourceUnit, fields: [{ key, zhLabel, enLabel, group, dataType, scope, defaultSelected, mapping: { [unit]: { rawFields[], deriveFrom?, formula } }, excludedRawFields[] }] } }`；字段覆盖全部返回与导出字段                                                                                                                                                    |
| `GET` | `/api/analytics/supplier-prices/trace`            | `syncYsRecords:read` | `recordId`（必填，`apiValidator`）                                                             | `{ data: { record: { recordId, rowUid, lineId, docId, docCode, unitKey, docDate }, items: [{ outputField, zhLabel, rawField, rawValue, normalizedValue, convertedValue?, formula }] } }`；按行展示原始字段↔归一化/折算字段完整对应                                                                                                                                       |
| `GET` | `/api/analytics/supplier-prices/export`           | `syncYsRecords:read` | 既有筛选 + `fields`（逗号分隔 key，`apiValidator` + 白名单校验，未知 key 返回 400 `ApiError`） | UTF-8 BOM CSV；表头与列顺序来自字段注册表（中文标签）；仅输出所选字段；空 fields 用默认列（现有 15 列 + 原始币种/汇率/原币金额/折算金额/溯源列）                                                                                                                                                                                                                         |
| `GET` | `/api/analytics/supplier-prices/drilldown/export` | `syncYsRecords:read` | 同 drilldown 参数 + `fields`（scope=drilldown 白名单）                                         | 明细行级 UTF-8 BOM CSV，含原币/汇率/折算/溯源字段可勾选                                                                                                                                                                                                                                                                                                                  |

- 所有路由保持 `describeRoute()` 文档声明，新增 `fields`/`trace` 参数使用 Zod `apiValidator('query', ...)`；错误统一抛 `ApiError`。
- 字段注册表是参数校验、表头顺序、取值与映射 API 的唯一来源，避免遗漏。

### 3.2 权限 ID 与多角色数据隔离

- 权限沿用 `syncYsRecords:read` + `requireCollectionPolicy(..., 'analytics')`，不新增页面或动作权限；导出与溯源接口同样强制鉴权，未登录 401、无权限 403。
- 数据范围与现有数据分析中心一致（镜像记录只读）。

### 3.3 指标口径说明

- 分组键：`vendorCode × materialCode × originalCurrency`（原币种独立成组，避免不同币种金额混加）。
- **原币口径**：金额/价格来自 `ori*` / `listOri*` 字段，单位原始币种。
- **折算 CNY 口径（保留换算后分析）**：金额/价格优先取 `purchaseOrders_nat*`，缺失时按各行 `exchRate` 折算；KPI 汇总总额与含税/无税总额统一为折算 CNY（`baseCurrency`）。
- **汇率口径**：`exchangeRateMin/Max` 取组内行级有效汇率极值；`exchangeRateAvg` 按行折算含税金额加权（`Σ(rate×convertedAmountIncTax)/ΣconvertedAmountIncTax`）；`latestExchangeRate/Date` 取单据日期最新行的汇率；同币种组固定 1。
- 价差波动率、最低/最高/最新/平均价同时提供原币与折算两套值（共用一个 `priceMode` 含税/无税切换），公式与原实现一致。
- `latestDocDate`、`orderCount` 等统计字段保持既有口径。

---

## 4. 前端页面路径与交互设计

### 4.1 路由与门户挂载（`client/routes.ts`）

- 路由不变：`/cockpit/analytics`（`client/pages/analytics/index.tsx`），不新增页面/权限 ID。

### 4.2 页面与组件规范

- **溯源说明条**：采购价格分析卡片顶部增加说明：原币口径与折算 CNY 口径并存；外币行展示当时汇率（日期/类型）；汇率缺失显式警示。
- **主表列调整**：增加「原始币种」「当时汇率（区间/加权均值）」「原币无税/含税金额」「折算无税/含税金额(CNY)」；原最低/最高/最新/平均价列表头明确标注「折算 CNY」并在悬浮提示中给原币价；金额格式化按各自币种（原币按 `originalCurrency`，折算按 CNY）。
- **「CSV 导出」字段选择弹窗**：点击导出打开字段选择 `Dialog`（读取 `/fields`），按分组勾选（基础维度 / 原始币种与汇率 / 原币口径 / 折算 CNY 口径 / 统计与溯源），展示每个字段的来源原始字段与公式；提供全选/恢复默认/清空；确认后带 `fields=` 参数下载当前筛选全量 CSV；仅允许选择 ≥1 个字段（否则禁用导出并提示）。
- **钻取弹窗**：
  - 历史明细表新增原币币种、汇率、原币无税/含税单价与金额、折算无税/含税单价与金额列；保持宽表可横向滚动。
  - 新增「导出明细 CSV」按钮，复用字段选择弹窗（`scope=drilldown`）。
  - 每行新增「溯源」按钮，调用 `/trace?recordId=` 打开溯源 `Dialog`，表格展示输出字段 / 原始 YS 字段 / 原始值 / 归一化值 / 折算值 / 公式，并保留「前往 YS 台账查原单」链接。
- **样式与词条**：仅用语义 Tailwind Token；新增文案写入 `client/locales/zh-CN.ts` 与 `en-US.ts`（不走 `client/locales/system/`）；服务端错误文案按需写 `server/locales/`。

---

## 5. 验收用例（Acceptance Criteria，目标 ≥80 分验收）

### 5.1 业务与协同验收

1. **外币采购订单溯源**：夹具（USD / CNY / `exchRate=6.7069` / `exchRateDate` / `oriUnitPrice=42.04` / `purchaseOrders_natUnitPrice=281.958` / `listOriSum` / `purchaseOrders_natSum`）聚合结果：分组按 `originalCurrency=USD`；原币单价/金额与折算 CNY 单价/金额分别正确；`exchangeRate` 区间/加权均值/最新值正确；KPI 总额按折算 CNY 汇总。
2. **汇率缺失不伪造**：外币行缺少 `exchRate` 时折算值为 `null`、`fxMissing=true`、原币数据完整保留，CSV 正常导出。
3. **CSV 字段选择**：`fields=...` 仅输出所选列且顺序/中文表头正确；未知字段返回 400 JSON 错误；默认导出包含完整字段；UTF-8 BOM；明细 CSV 可选原币/汇率/溯源字段。
4. **完整映射**：`/fields` 返回字段覆盖聚合/明细全部返回字段；每个字段在 3 个来源单元下均有 `rawFields` 或 `deriveFrom`；`excludedRawFields` 列出表头级字段与排除原因；`/trace` 返回 `recordId` 对应行字段级映射（原始字段、原始值、归一化值、折算值、公式）。
5. **兼容性**：现有 CNY 测试夹具与默认导出断言保持通过；`scm_purchase_in` 参数兼容映射到 `scm_pur_in`。

### 5.2 权限与安全红线验收

1. 新接口（fields/trace/drilldown export）未登录 401、无权限 403。
2. 授权安全测试 `pnpm exec vitest run tests/server/authorization-assignment-safety.test.ts` 通过。

### 5.3 工程自动化门禁（交付前必跑）

```bash
pnpm nocobase db apply
pnpm nocobase locales check
pnpm check
```

---

## 6. 待人工确认事项

1. 主表仍保留「折算 CNY」价格统计列，同时新增原币金额/原始币种/汇率列；原币单价统计列放到钻取明细、CSV 选择与溯源弹窗中，是否满足要求？
2. CSV 字段选择覆盖聚合主表 + 钻取明细两处，是否同意？
3. 外币汇率缺失时「不伪造、折算留空并标记」策略是否确认？

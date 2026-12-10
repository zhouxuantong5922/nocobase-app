export type YsDomainGroup = 'org' | 'master' | 'sales' | 'scm' | 'mfg' | 'fin';

export type YsBusinessRole =
  'admin' | 'pm' | 'sales' | 'buyer' | 'warehouse' | 'mfg' | 'finance';

export interface YsAuthorizedApi {
  readonly seq: number;
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly proxyPath: string;
  readonly gatewayPath: string;
  readonly categoryPath: string;
  readonly role: 'list' | 'detail' | 'tree' | 'query';
  readonly newlyAdded: boolean;
}

export interface YsFieldMapping {
  readonly detailListKeys: readonly string[];
  readonly docIdKeys: readonly string[];
  readonly lineIdKeys: readonly string[];
  readonly docCodeKeys: readonly string[];
  readonly docDateKeys: readonly string[];
  readonly pubtsKeys: readonly string[];
  readonly statusKeys: readonly string[];
  readonly orgKeys: readonly string[];
  readonly partnerKeys: readonly string[];
  readonly projectKeys: readonly string[];
  readonly ownerKeys: readonly string[];
  readonly materialCodeKeys: readonly string[];
  readonly materialNameKeys: readonly string[];
  readonly qtyKeys: readonly string[];
  readonly amountKeys: readonly string[];
}

export interface YsCapabilityUnit {
  readonly unitKey: string;
  readonly title: string;
  readonly domainGroup: YsDomainGroup;
  readonly erpModule: string;
  readonly businessPurpose: string;
  readonly ownerRole: YsBusinessRole;
  readonly ownerRoleTitle: string;
  readonly syncModeHint: 'paged_post' | 'tree_post' | 'condition_post';
  readonly timeField: string | null;
  readonly requireProjectCode: boolean;
  readonly pagerStyle?: 'flat' | 'pager' | 'page' | 'data';
  /** 超大慢表（如应收/应付事务）按月切片回填，避免深翻页触发用友 30 秒超时 (310504) */
  readonly sliceBackfillByMonth?: boolean;
  readonly requestBody?: Readonly<Record<string, unknown>>;
  readonly usesTenantId?: boolean;
  readonly extraParamsHint?: string;
  readonly upstreamUnits: readonly string[];
  readonly downstreamUnits: readonly string[];
  readonly apis: readonly YsAuthorizedApi[];
  readonly mapping: YsFieldMapping;
}

export interface YsDomainGroupMeta {
  readonly key: YsDomainGroup;
  readonly title: string;
  readonly subtitle: string;
  readonly defaultRole: YsBusinessRole;
}

export const YS_BUSINESS_ROLE_LABELS: Readonly<Record<YsBusinessRole, string>> =
  {
    admin: '系统与主数据管理员',
    pm: '项目经理 / PMO',
    sales: '营销与商务专员',
    buyer: '采购与供应链专员',
    warehouse: '仓储与发料主管',
    mfg: '生产委外与质检主管',
    finance: '财务核算会计',
  };

export const YS_DOMAIN_GROUPS: readonly YsDomainGroupMeta[] = [
  {
    key: 'org',
    title: '一、组织、人员与角色',
    subtitle:
      '业务单元、部门树、员工档案、BIP角色与用户身份（异常通知责任人底座）',
    defaultRole: 'admin',
  },
  {
    key: 'master',
    title: '二、核心基础主档案',
    subtitle:
      '项目、物料、客户、供应商、仓库主档（全链路单据编码翻译与关联基准）',
    defaultRole: 'pm',
  },
  {
    key: 'sales',
    title: '三、营销与销售交付',
    subtitle:
      '销售订单 → 销售发货 → 销售出库 → 销售发票（支撑 3:3:3:1 回款前段）',
    defaultRole: 'sales',
  },
  {
    key: 'scm',
    title: '四、采购与库存闭环',
    subtitle:
      '请购 → 采购订单 → 到货 → 采购入库 → 材料出库/产品入库 → 现存量与采购发票',
    defaultRole: 'buyer',
  },
  {
    key: 'mfg',
    title: '五、生产委外与质量检验',
    subtitle: '生产订单、委外加工订单与来料/完工质量检验单',
    defaultRole: 'mfg',
  },
  {
    key: 'fin',
    title: '六、业财往来与总账成本',
    subtitle: '应收/收款、应付/付款、存货期间结存、会计科目余额与总账凭证核对',
    defaultRole: 'finance',
  },
] as const;

const DEFAULT_MAPPING: YsFieldMapping = {
  detailListKeys: ['details', 'bodys', 'items'],
  docIdKeys: ['id', 'billId'],
  lineIdKeys: [
    'bodyItem_grandsonItem_id',
    'bodyItem_id',
    'purchaseOrders_id',
    'orderProduct_id',
    'purInRecordsDefineCharacter__id',
    'materialOutsDefineCharacter__id',
    'productDefineDts__id',
    'orderDetailIdKey',
    'idKey',
    'uniquekey',
    'detailId',
    'OrderProduct_lineNo',
    'orderProduct_lineNo',
    'lineno',
    'id',
  ],
  docCodeKeys: ['code', 'billCode', 'voucherno', 'orderCode', 'name'],
  docDateKeys: ['vouchdate', 'billDate', 'createDate', 'createTime', 'pubts'],
  pubtsKeys: ['pubts', 'modifyTime', 'auditTime', 'createTime'],
  statusKeys: ['statusName', 'statusCode', 'verifystate', 'status', 'enable'],
  orgKeys: ['org_name', 'orgName', 'salesOrgId_name', 'accentity_name'],
  partnerKeys: [
    'vendor_name',
    'agentId_name',
    'customer_name',
    'customerName',
    'department_name',
    'departmentName',
  ],
  projectKeys: [
    'project_code',
    'projectId_code',
    'purchaseOrders_project_code',
    'OrderProduct_projectCode',
    'projectCode',
  ],
  ownerKeys: [
    'corpContactUserName',
    'creator',
    'creatorName',
    'operatorName',
    'psndoc_name',
    'principal_name',
  ],
  materialCodeKeys: [
    'product_cCode',
    'productCode',
    'OrderProduct_productCode',
    'materialCode',
  ],
  materialNameKeys: [
    'product_cName',
    'productName',
    'OrderProduct_productName',
    'materialName',
    'name',
  ],
  qtyKeys: ['qty', 'OrderProduct_quantity', 'currentqty', 'subQty'],
  amountKeys: [
    'oriSum',
    'listOriSum',
    'natMoney',
    'oriMoney',
    'amount',
    'payMoney',
  ],
};

function api(
  seq: number,
  name: string,
  method: 'GET' | 'POST',
  proxyPath: string,
  categoryPath: string,
  role: 'list' | 'detail' | 'tree' | 'query',
  newlyAdded = true,
): YsAuthorizedApi {
  return {
    seq,
    name,
    method,
    proxyPath,
    gatewayPath: `/iuap-api-gateway${proxyPath}`,
    categoryPath,
    role,
    newlyAdded,
  };
}

export const YS_CAPABILITY_UNITS: readonly YsCapabilityUnit[] = [
  // ==================== 1. 组织、人员与角色 (10 APIs) ====================
  {
    unitKey: 'org_unit',
    title: '业务单元（组织架构）',
    domainGroup: 'org',
    erpModule: '数字化建模 · 多组织',
    businessPurpose: '同步公司法人与业务组织层级，作为多组织业财隔离基准',
    ownerRole: 'admin',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.admin,
    syncModeHint: 'tree_post',
    timeField: null,
    requireProjectCode: false,
    upstreamUnits: [],
    downstreamUnits: ['org_dept', 'org_staff', 'master_warehouse'],
    apis: [
      api(
        1,
        '业务单元列表查询',
        'POST',
        '/yonbip/digitalModel/orgunit/querytree',
        '应用平台 - 数字化建模 - 组织管理 - 业务单元',
        'tree',
      ),
      api(
        2,
        '业务单元详情查询',
        'GET',
        '/yonbip/digitalModel/orgunit/detail',
        '应用平台 - 数字化建模 - 组织管理 - 业务单元',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      orgKeys: ['name', 'org_name', 'orgName'],
      materialNameKeys: ['name', 'shortname'],
    },
  },
  {
    unitKey: 'org_dept',
    title: '部门档案树',
    domainGroup: 'org',
    erpModule: '数字化建模 · 组织管理',
    businessPurpose:
      '同步营销、客服、工程、采购、车间等部门结构，对齐项目与领料归属部门',
    ownerRole: 'admin',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.admin,
    syncModeHint: 'tree_post',
    timeField: null,
    requireProjectCode: false,
    requestBody: { externalData: {} },
    upstreamUnits: ['org_unit'],
    downstreamUnits: ['org_staff', 'master_project', 'scm_material_out'],
    apis: [
      api(
        3,
        '部门树查询',
        'POST',
        '/yonbip/digitalModel/admindept/tree',
        '应用平台 - 数字化建模 - 组织管理 - 部门',
        'tree',
      ),
      api(
        4,
        '部门详情查询',
        'GET',
        '/yonbip/digitalModel/admindept/detail',
        '应用平台 - 数字化建模 - 组织管理 - 部门',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      orgKeys: ['org_name', 'parent_name', 'orgName'],
      partnerKeys: ['name', 'dept_name'],
      materialNameKeys: ['name', 'shortname'],
    },
  },
  {
    unitKey: 'org_staff',
    title: '员工（人员）档案',
    domainGroup: 'org',
    erpModule: '基础数据 · 人员信息',
    businessPurpose:
      '同步经办人、项目经理、采购员姓名/手机/邮箱，绑定本地 NocoBase 账号接收告警',
    ownerRole: 'admin',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.admin,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_unit', 'org_dept'],
    downstreamUnits: [
      'org_role',
      'master_project',
      'sales_order',
      'scm_purchase_order',
    ],
    apis: [
      api(
        5,
        '员工列表查询',
        'POST',
        '/yonbip/digitalModel/staff/list',
        '应用平台 - 基础数据 - 人员信息 - 员工',
        'list',
      ),
      api(
        6,
        '员工详情查询',
        'GET',
        '/yonbip/digitalModel/staff/detail',
        '应用平台 - 基础数据 - 人员信息 - 员工',
        'detail',
      ),
      api(
        7,
        '通过用户ID查询员工信息',
        'POST',
        '/yonbip/digitalModel/staffQry/getStaff',
        '应用平台 - 基础数据 - 人员信息 - 员工',
        'query',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code', 'staff_code', 'mobile'],
      materialNameKeys: ['name', 'userName'],
      orgKeys: ['org_name', 'mainJobList_org_id_name', 'orgName'],
      partnerKeys: ['dept_name', 'mainJobList_dept_id_name', 'deptName'],
    },
  },
  {
    unitKey: 'org_role',
    title: 'BIP 角色与用户身份关联',
    domainGroup: 'org',
    erpModule: '数字化建模 · 权限管理',
    businessPurpose:
      '同步 YonSuite 角色及角色下绑定的用户身份，实现按角色自动路由数据异常通知',
    ownerRole: 'admin',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.admin,
    syncModeHint: 'tree_post',
    timeField: null,
    requireProjectCode: false,
    requestBody: { systemCode: 'diwork' },
    usesTenantId: true,
    upstreamUnits: ['org_staff'],
    downstreamUnits: [],
    apis: [
      api(
        8,
        '查询租户下角色列表',
        'POST',
        '/yonbip/digitalModel/role/getTenantRoles',
        '应用平台 - 数字化建模 - 权限管理 - BIP角色',
        'list',
      ),
      api(
        9,
        '查询角色关联的用户身份',
        'POST',
        '/yonbip/digitalModel/role/auth/usersByRole',
        '应用平台 - 数字化建模 - 权限管理 - BIP角色',
        'query',
      ),
      api(
        10,
        '租户下用户身份列表查询',
        'POST',
        '/yonbip/digitalModel/role/users',
        '应用平台 - 数字化建模 - 权限管理 - 友户通用户身份',
        'list',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['roleCode', 'code', 'userCode', 'id'],
      materialNameKeys: ['roleName', 'name', 'userName'],
    },
  },

  // ==================== 2. 核心基础主档案 (8 APIs) ====================
  {
    unitKey: 'master_project',
    title: '项目主档案',
    domainGroup: 'master',
    erpModule: '项目云 / 基础数据 · 项目',
    businessPurpose:
      '全公司项目唯一台账（替代静态种子），贯穿销售、专料采购、制造、出库与项目成本',
    ownerRole: 'pm',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.pm,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_dept', 'org_staff', 'master_customer'],
    downstreamUnits: [
      'sales_order',
      'scm_purchase_order',
      'mfg_production_order',
      'scm_material_out',
    ],
    apis: [
      api(
        11,
        '项目详情分页查询 V4',
        'POST',
        '/yonbip/digitalModel/basedoc/project/batchQueryDetail',
        '应用平台 - 基础数据 - 项目信息 - 项目',
        'list',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code', 'projectCode'],
      projectKeys: ['code', 'projectCode'],
      materialNameKeys: ['name', 'projectName'],
      ownerKeys: ['principal_name', 'manager_name', 'creator'],
    },
  },
  {
    unitKey: 'master_material',
    title: '物料（存货）档案',
    domainGroup: 'master',
    erpModule: '基础数据 · 物料信息',
    businessPurpose:
      '同步成套消防柜、泵组、阀门、PLC等物料编码、规格型号与主辅计量单位',
    ownerRole: 'admin',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.admin,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_unit'],
    downstreamUnits: [
      'sales_order',
      'scm_purchase_order',
      'mfg_production_order',
      'scm_material_out',
      'scm_current_stock',
    ],
    apis: [
      api(
        12,
        '物料档案分页查询 V2',
        'POST',
        '/yonbip/digitalModel/product/listproductbycondition',
        '应用平台 - 基础数据 - 物料信息 - 物料',
        'list',
      ),
      api(
        13,
        '物料档案批量详情查询 V3',
        'POST',
        '/yonbip/digitalModel/product/batchdetailnew',
        '应用平台 - 基础数据 - 物料信息 - 物料',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code', 'cCode'],
      materialCodeKeys: ['code', 'cCode'],
      materialNameKeys: ['name', 'cName'],
    },
  },
  {
    unitKey: 'master_customer',
    title: '客户档案',
    domainGroup: 'master',
    erpModule: '基础数据 · 客户信息',
    businessPurpose:
      '同步业主/总包客户信用与结算信息，支撑销售订单与应收账款账龄核对',
    ownerRole: 'sales',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.sales,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_unit'],
    downstreamUnits: [
      'master_project',
      'sales_order',
      'fin_ar_event',
      'fin_collection',
    ],
    apis: [
      api(
        14,
        '客户档案列表查询 V2',
        'POST',
        '/yonbip/digitalModel/merchant/newlist',
        '应用平台 - 基础数据 - 客户信息 - 客户',
        'list',
      ),
      api(
        15,
        '客户明细查询(管理组织/使用组织) V1',
        'POST',
        '/yonbip/PFC/merchant/v1/batchDetail',
        '应用平台 - 基础数据 - 客户信息 - 客户',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code'],
      partnerKeys: ['name'],
      materialNameKeys: ['name'],
    },
  },
  {
    unitKey: 'master_vendor',
    title: '供应商档案',
    domainGroup: 'master',
    erpModule: '基础数据 · 供应商信息',
    businessPurpose:
      '同步专料与外协加工供应商主档，支撑采购订单比价、交期准时率与应付核销',
    ownerRole: 'buyer',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.buyer,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    pagerStyle: 'page',
    upstreamUnits: ['org_unit'],
    downstreamUnits: [
      'scm_purchase_order',
      'mfg_subcontract_order',
      'fin_ap_event',
      'fin_payment',
    ],
    apis: [
      api(
        16,
        '供应商档案自定义分页查询',
        'POST',
        '/yonbip/digitalModel/vendor/queryByPage',
        '应用平台 - 基础数据 - 供应商信息 - 供应商',
        'list',
      ),
      api(
        17,
        '供应商档案详情查询',
        'GET',
        '/yonbip/digitalModel/vendor/detail',
        '应用平台 - 基础数据 - 供应商信息 - 供应商',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code'],
      partnerKeys: ['name'],
      materialNameKeys: ['name'],
    },
  },
  {
    unitKey: 'master_warehouse',
    title: '仓库档案',
    domainGroup: 'master',
    erpModule: '基础数据 · 仓库信息',
    businessPurpose:
      '同步总仓、车间仓与项目虚拟专属仓信息，支撑防跨项目挪料稽核',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_unit'],
    downstreamUnits: ['scm_pur_in', 'scm_material_out', 'scm_current_stock'],
    apis: [
      api(
        18,
        '仓库详情分页查询 V5',
        'POST',
        '/yonbip/digitalModel/warehouse/batchQueryDetail',
        '应用平台 - 基础数据 - 物流信息 - 仓库',
        'list',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['code'],
      materialNameKeys: ['name'],
    },
  },

  // ==================== 3. 营销与销售交付 (8 APIs: 含销售发票) ====================
  {
    unitKey: 'sales_order',
    title: '销售订单',
    domainGroup: 'sales',
    erpModule: '供应链云 · 销售管理',
    businessPurpose:
      '核心接单合同与金额基准（ys-stats 已实证 4,327 条），驱动下游排产、发货与回款',
    ownerRole: 'sales',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.sales,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_customer', 'master_project', 'master_material'],
    downstreamUnits: [
      'sales_delivery',
      'sales_out',
      'sales_invoice',
      'mfg_production_order',
      'fin_ar_event',
    ],
    apis: [
      api(
        19,
        '销售订单列表查询',
        'POST',
        '/yonbip/sd/voucherorder/list',
        '供应链云 - 销售服务 - 销售管理 - 销售订单',
        'list',
        false,
      ),
      api(
        20,
        '销售订单详情查询',
        'GET',
        '/yonbip/sd/voucherorder/detail',
        '供应链云 - 销售服务 - 销售管理 - 销售订单',
        'detail',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      detailListKeys: ['orderDetails', 'details', 'bodys'],
      lineIdKeys: [
        'orderDetailIdKey',
        'idKey',
        'orderDetailId',
        'detailId',
        'id',
      ],
      orgKeys: ['salesOrgId_name', 'settlementOrgId_name', 'orgName'],
      partnerKeys: ['agentId_name', 'receiverCustId_name', 'customerName'],
      projectKeys: ['projectId_code', 'mainprojectId_code', 'projectCode'],
      ownerKeys: ['corpContactUserName', 'creator'],
      materialCodeKeys: ['productCode', 'realProductCode', 'skuCode'],
      materialNameKeys: ['productName', 'skuName'],
      qtyKeys: ['qty', 'subQty', 'priceQty'],
      amountKeys: ['oriSum', 'payMoney', 'realMoney'],
    },
  },
  {
    unitKey: 'sales_delivery',
    title: '销售发货单',
    domainGroup: 'sales',
    erpModule: '供应链云 · 销售管理',
    businessPurpose:
      '跟踪成套消防设备发货通知与物流里程碑，触发 30% 发货款催收节点',
    ownerRole: 'sales',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.sales,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['sales_order'],
    downstreamUnits: ['sales_out', 'sales_invoice'],
    apis: [
      api(
        21,
        '销售发货列表查询',
        'POST',
        '/yonbip/sd/voucherdelivery/list',
        '供应链云 - 销售服务 - 销售管理 - 销售发货单',
        'list',
      ),
      api(
        22,
        '销售发货详情查询',
        'GET',
        '/yonbip/sd/voucherdelivery/detail',
        '供应链云 - 销售服务 - 销售管理 - 销售发货单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'sales_out',
    title: '销售出库单',
    domainGroup: 'sales',
    erpModule: '供应链云 · 库存管理',
    businessPurpose:
      '确认产成品实物出库与收入成本结转，作为应收确认与存货核算直接凭证',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['sales_order', 'sales_delivery', 'scm_product_in'],
    downstreamUnits: ['sales_invoice', 'fin_ar_event', 'fin_inventory_cost'],
    apis: [
      api(
        23,
        '销售出库列表查询',
        'POST',
        '/yonbip/scm/salesout/list',
        '供应链云 - 采购供应 - 库存管理 - 销售出库单',
        'list',
      ),
      api(
        24,
        '销售出库详情查询',
        'GET',
        '/yonbip/scm/salesout/detail',
        '供应链云 - 采购供应 - 库存管理 - 销售出库单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'sales_invoice',
    title: '销售发票',
    domainGroup: 'sales',
    erpModule: '供应链云 · 销售管理',
    businessPurpose: '跟踪项目已开票金额与未开票敞口，衔接应收单与客户回款对账',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['sales_order', 'sales_out'],
    downstreamUnits: ['fin_ar_event', 'fin_collection', 'fin_gl_voucher'],
    apis: [
      api(
        44,
        '销售发票列表查询',
        'POST',
        '/yonbip/sd/vouchersaleinvoice/list',
        '供应链云 - 销售服务 - 销售管理 - 销售发票',
        'list',
      ),
      api(
        45,
        '销售发票详情查询',
        'GET',
        '/yonbip/sd/vouchersaleinvoice/detail',
        '供应链云 - 销售服务 - 销售管理 - 销售发票',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },

  // ==================== 4. 采购与库存闭环 (15 APIs: 含采购发票) ====================
  {
    unitKey: 'scm_apply',
    title: '采购请购单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 采购管理',
    businessPurpose:
      '工程深化 BOM 定额转专料请购源头，校验是否挂接有效项目编码',
    ownerRole: 'buyer',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.buyer,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_project', 'master_material'],
    downstreamUnits: ['scm_purchase_order'],
    apis: [
      api(
        27,
        '请购单列表查询',
        'POST',
        '/yonbip/scm/applyorder/list',
        '供应链云 - 采购供应 - 采购管理 - 请购单',
        'list',
      ),
      api(
        28,
        '请购单详情查询',
        'GET',
        '/yonbip/scm/applyorder/detail',
        '供应链云 - 采购供应 - 采购管理 - 请购单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'scm_purchase_order',
    title: '采购订单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 采购管理',
    businessPurpose:
      '核心物资采购合同台账（ys-stats 已实证 38,657 条），支撑历史均价对比与超预算拦截',
    ownerRole: 'buyer',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.buyer,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_project', 'master_vendor', 'scm_apply'],
    downstreamUnits: [
      'scm_arrival',
      'scm_pur_in',
      'scm_pur_invoice',
      'fin_ap_event',
      'fin_payment',
    ],
    apis: [
      api(
        25,
        '采购订单列表查询',
        'POST',
        '/yonbip/scm/purchaseorder/list',
        '供应链云 - 采购供应 - 采购管理 - 采购订单',
        'list',
        false,
      ),
      api(
        26,
        '采购订单详情查询',
        'GET',
        '/yonbip/scm/purchaseorder/detail',
        '供应链云 - 采购供应 - 采购管理 - 采购订单',
        'detail',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      detailListKeys: ['purchaseOrders', 'orderDetails', 'details'],
      lineIdKeys: ['purchaseOrders_id', 'detailId', 'id'],
      orgKeys: ['org_name', 'demandOrg_name', 'orgName'],
      partnerKeys: ['vendor_name', 'invoiceVendor_name', 'supplierName'],
      projectKeys: [
        'purchaseOrders_project_code',
        'project_code',
        'projectCode',
      ],
      materialCodeKeys: ['product_cCode', 'productsku_cCode', 'productCode'],
      materialNameKeys: ['product_cName', 'productsku_cName', 'productName'],
      qtyKeys: ['qty', 'purchaseOrders_subQty', 'purchaseOrders_priceQty'],
      amountKeys: ['listOriSum', 'purchaseOrders_natSum', 'oriSum'],
    },
  },
  {
    unitKey: 'scm_arrival',
    title: '采购到货单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 采购管理',
    businessPurpose:
      '监控供应商交期准时率（OTD）与待检物资，衔接来料质检与采购入库',
    ownerRole: 'buyer',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.buyer,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['scm_purchase_order'],
    downstreamUnits: ['mfg_inspect_order', 'scm_pur_in'],
    apis: [
      api(
        29,
        '到货单列表查询',
        'POST',
        '/yonbip/scm/arrivalorder/list',
        '供应链云 - 采购供应 - 采购管理 - 到货单',
        'list',
      ),
      api(
        30,
        '到货单详情查询',
        'GET',
        '/yonbip/scm/arrivalorder/detail',
        '供应链云 - 采购供应 - 采购管理 - 到货单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'scm_pur_in',
    title: '采购入库单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 库存管理',
    businessPurpose:
      '确认专料入库数量与暂估入库成本，更新项目物料齐套率与现存量',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['scm_purchase_order', 'scm_arrival', 'mfg_inspect_order'],
    downstreamUnits: [
      'scm_current_stock',
      'scm_material_out',
      'scm_pur_invoice',
      'fin_ap_event',
      'fin_inventory_cost',
    ],
    apis: [
      api(
        31,
        '采购入库列表查询',
        'POST',
        '/yonbip/scm/purinrecord/list',
        '供应链云 - 采购供应 - 库存管理 - 采购入库单',
        'list',
      ),
      api(
        32,
        '采购入库详情查询',
        'GET',
        '/yonbip/scm/purinrecord/detail',
        '供应链云 - 采购供应 - 库存管理 - 采购入库单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'scm_material_out',
    title: '材料出库单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 库存管理',
    businessPurpose:
      '车间与工程现场领料实绩（ys-stats 已实证 77,453 条），单项目材料成本穿透核心数据源',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_project', 'scm_pur_in', 'mfg_production_order'],
    downstreamUnits: [
      'scm_current_stock',
      'fin_inventory_cost',
      'fin_gl_voucher',
    ],
    apis: [
      api(
        33,
        '材料出库列表查询',
        'POST',
        '/yonbip/scm/materialout/list',
        '供应链云 - 采购供应 - 库存管理 - 材料出库单',
        'list',
        false,
      ),
      api(
        34,
        '材料出库详情查询',
        'GET',
        '/yonbip/scm/materialout/detail',
        '供应链云 - 采购供应 - 库存管理 - 材料出库单',
        'detail',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      detailListKeys: ['materOuts', 'materialOuts', 'details'],
      lineIdKeys: ['materialOutsDefineCharacter__id', 'detailId', 'lineno'],
      orgKeys: ['org_name', 'factory_name', 'accountOrg_name'],
      partnerKeys: ['department_name', 'vendor_name', 'bustype_name'],
      projectKeys: ['project_code', 'projectCode', 'cprojectid_code'],
      materialCodeKeys: ['product_cCode', 'productCode'],
      materialNameKeys: ['product_cName', 'productName'],
      qtyKeys: ['qty', 'subQty', 'contactsQuantity'],
      amountKeys: ['natMoney', 'oriMoney', 'amount'],
    },
  },
  {
    unitKey: 'scm_product_in',
    title: '产成品入库单',
    domainGroup: 'scm',
    erpModule: '供应链云 · 库存管理',
    businessPurpose:
      '车间成套消防柜/泵橇完工入库确认，衔接完工质检与销售出库发货',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['mfg_production_order', 'mfg_inspect_order'],
    downstreamUnits: ['scm_current_stock', 'sales_out', 'fin_inventory_cost'],
    apis: [
      api(
        35,
        '产品入库列表查询',
        'POST',
        '/yonbip/scm/storeprorecord/list',
        '供应链云 - 采购供应 - 库存管理 - 产品入库',
        'list',
      ),
      api(
        36,
        '产品入库详情查询',
        'GET',
        '/yonbip/scm/storeprorecord/detail',
        '供应链云 - 采购供应 - 库存管理 - 产品入库',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'scm_current_stock',
    title: '库存现存量快照',
    domainGroup: 'scm',
    erpModule: '供应链云 · 库存管理',
    businessPurpose:
      '实时核查各仓库、货位与批次可用库存，支撑 BOM 齐套计算与安全库存预警',
    ownerRole: 'warehouse',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.warehouse,
    syncModeHint: 'condition_post',
    timeField: null,
    requireProjectCode: false,
    upstreamUnits: [
      'master_warehouse',
      'master_material',
      'scm_pur_in',
      'scm_material_out',
    ],
    downstreamUnits: ['fin_inventory_cost'],
    apis: [
      api(
        37,
        '现存量查询 V2',
        'POST',
        '/yonbip/scm/stock/QueryCurrentStocksByCondition',
        '供应链云 - 采购供应 - 库存管理 - 现存量表',
        'query',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docCodeKeys: ['product_code', 'product', 'warehouse_name', 'id'],
      materialCodeKeys: ['product_code', 'product'],
      materialNameKeys: ['product_name', 'warehouse_name'],
      qtyKeys: ['currentqty', 'availableqty', 'qty'],
    },
  },
  {
    unitKey: 'scm_pur_invoice',
    title: '采购发票',
    domainGroup: 'scm',
    erpModule: '供应链云 · 采购管理',
    businessPurpose: '供应商进项发票核对，衔接采购入库暂估冲回与应付账款确认',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['scm_purchase_order', 'scm_pur_in'],
    downstreamUnits: ['fin_ap_event', 'fin_payment', 'fin_gl_voucher'],
    apis: [
      api(
        46,
        '采购发票列表查询',
        'POST',
        '/yonbip/scm/purinvoice/list',
        '供应链云 - 采购供应 - 采购管理 - 采购发票',
        'list',
      ),
      api(
        47,
        '采购发票详情',
        'GET',
        '/yonbip/scm/purinvoice/detail',
        '供应链云 - 采购供应 - 采购管理 - 采购发票',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },

  // ==================== 5. 生产委外与质检 (10 APIs) ====================
  {
    unitKey: 'mfg_bom',
    title: '物料清单 (BOM)',
    domainGroup: 'mfg',
    erpModule: '制造云 · 工程数据 (BOM)',
    businessPurpose:
      '全量标准/项目物料清单（17.4 万+ 母子件行），含单耗（分子/分母）、损耗率、虚拟件、WBS 项目号与提前期偏置，直接驱动 MRP 多级展开与毛利卷算',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    sliceBackfillByMonth: true,
    upstreamUnits: [
      'org_unit',
      'master_material',
      'master_project',
      'sales_order',
    ],
    downstreamUnits: [
      'mfg_plan_order',
      'mfg_production_order',
      'mfg_subcontract_order',
      'scm_material_out',
    ],
    apis: [
      api(
        61,
        '标准物料清单列表查询',
        'POST',
        '/yonbip/mfg/v1.0/bom/list',
        '制造云 - 工程数据 - 标准物料清单（BOM）',
        'list',
        false,
      ),
      api(
        62,
        '物料清单查询',
        'POST',
        '/yonbip/mfg/bom/queryBom',
        '制造云 - 工程数据 - 物料清单（按母件展开）',
        'detail',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docIdKeys: ['bomId', 'id'],
      lineIdKeys: ['bomComponent_id', 'bomComponentId', 'id'],
      docCodeKeys: ['productCode', 'code'],
      docDateKeys: ['effectiveDate', 'vouchdate'],
      pubtsKeys: ['pubts', 'BomComponent_pubts'],
      statusKeys: ['useTypeName', 'versionCode'],
      orgKeys: ['orgName', 'BomComponent_orgName'],
      partnerKeys: ['productName', 'wbsName'],
      projectKeys: ['wbsCode', 'wbs'],
      ownerKeys: ['submitterName', 'creator', 'operator'],
      materialCodeKeys: ['bomComponent_productCode', 'productCode'],
      materialNameKeys: ['bomComponent_productName', 'productName'],
      qtyKeys: ['BomComponent_quantity', 'BomComponent_numeratorQuantity'],
      amountKeys: ['BomComponent_scrap'],
    },
  },
  {
    unitKey: 'mfg_sales_forecast',
    title: '计划独立需求 (备货预测)',
    domainGroup: 'mfg',
    erpModule: '制造云 · 需求计划 (MFC)',
    businessPurpose:
      '无销售订单时的提前备货与市场预测独立需求（YCD 单据），与销售订单合并作为 MRP 毛需求输入',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['org_unit', 'master_material'],
    downstreamUnits: ['mfg_plan_order', 'mfg_bom'],
    apis: [
      api(
        63,
        '计划独立需求列表查询',
        'POST',
        '/yonbip/MFC/api/salesForecast/list',
        '制造云 - 计划管理 - 计划独立需求',
        'list',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docIdKeys: ['id'],
      lineIdKeys: ['salesForecastDetailId', 'id'],
      docCodeKeys: ['code'],
      docDateKeys: [
        'salesForecastDetailRequirementDate',
        'salesForecastDetailEffectiveDate',
        'vouchdate',
      ],
      pubtsKeys: ['detailpubts', 'pubts', 'modifyTime'],
      statusKeys: ['transTypeName', 'status'],
      orgKeys: ['orgName'],
      partnerKeys: ['userDefineCharacterH__TR001', 'creator'],
      ownerKeys: ['creator', 'modifier'],
      materialCodeKeys: ['salesForecastDetailProductCode'],
      materialNameKeys: [
        'salesForecastDetailMaterialName',
        'salesForecastDetailMaterialModel',
      ],
      qtyKeys: ['salesForecastDetailRequirementNumber', 'assistUnitCount'],
      amountKeys: [
        'userDefineCharacterB__TR003',
        'userDefineCharacterH__TR004',
      ],
    },
  },
  {
    unitKey: 'mfg_plan_order',
    title: '计划订单 (MRP 结果)',
    domainGroup: 'mfg',
    erpModule: '制造云 · 物料需求计划 (MRP)',
    businessPurpose:
      'YonSuite MRP 运算产出的自制/采购/委外计划订单（GEN 单据，1.47 万+ 行），保留来源销售订单/预测单及项目号，用于防重下单与核验采购建议',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: null,
    requireProjectCode: false,
    pagerStyle: 'data',
    extraParamsHint:
      '系统自动从【业务单元】取 orgId 并拉取 2020-01-01 至今日，也可覆盖 {"orgId":"...","startDate":"2025-01-01","endDate":"2026-12-31"}',
    upstreamUnits: ['org_unit', 'sales_order', 'mfg_sales_forecast', 'mfg_bom'],
    downstreamUnits: [
      'mfg_production_order',
      'mfg_subcontract_order',
      'scm_apply',
      'scm_purchase_order',
    ],
    apis: [
      api(
        64,
        '计划订单列表查询',
        'POST',
        '/yonbip/mfg/requirementsplanning/getPlanOrderList',
        '制造云 - 计划管理 - 需求计划 - 计划订单',
        'list',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      docIdKeys: ['id'],
      lineIdKeys: ['id'],
      docCodeKeys: ['code'],
      docDateKeys: ['startDate', 'finishDate'],
      pubtsKeys: ['startDate', 'finishDate'],
      statusKeys: ['planParamName', 'transTypeCode', 'status'],
      orgKeys: ['orgCode', 'demandOrgCode'],
      partnerKeys: ['firstupcode', 'upcode', 'planParamName'],
      projectKeys: ['projectIdCode', 'wbsCode'],
      materialCodeKeys: ['productCode', 'sourceMaterialCode'],
      materialNameKeys: ['projectIdName', 'wbsName', 'productCode'],
      qtyKeys: ['originQuantity', 'suggestPlanQuantity', 'issuedQuantity'],
      amountKeys: ['issuedQuantity'],
    },
  },
  {
    unitKey: 'mfg_production_order',
    title: '生产订单',
    domainGroup: 'mfg',
    erpModule: '制造云 · 生产管理',
    businessPurpose:
      '按单装配（MTO）车间生产任务（ys-stats 已实证 1,410 条），驱动限额领料与完工入库',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_project', 'sales_order', 'master_material'],
    downstreamUnits: [
      'scm_material_out',
      'mfg_inspect_order',
      'scm_product_in',
    ],
    apis: [
      api(
        38,
        '生产订单列表查询',
        'POST',
        '/yonbip/mfg/productionorder/list',
        '制造云 - 生产制造 - 生产管理 - 生产订单',
        'list',
        false,
      ),
      api(
        39,
        '生产订单详情查询',
        'GET',
        '/yonbip/mfg/productionorder/detail',
        '制造云 - 生产制造 - 生产管理 - 生产订单',
        'detail',
        false,
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      detailListKeys: ['orderProduct', 'productionOrderDetail', 'details'],
      lineIdKeys: ['orderProduct_id', 'uniquekey', 'id'],
      orgKeys: ['orgName', 'OrderProduct_orgName'],
      partnerKeys: ['departmentName', 'OrderProduct_bomUseTypeName'],
      projectKeys: ['OrderProduct_projectCode', 'projectCode'],
      materialCodeKeys: ['OrderProduct_productCode', 'productCode'],
      materialNameKeys: ['OrderProduct_productName', 'productName'],
      qtyKeys: ['OrderProduct_quantity', 'OrderProduct_mrpQuantity', 'qty'],
      amountKeys: ['amount', 'planCost'],
    },
  },
  {
    unitKey: 'mfg_subcontract_order',
    title: '委外订单',
    domainGroup: 'mfg',
    erpModule: '制造云 · 委外管理',
    businessPurpose:
      '跟踪全程委外加工单据、发料与加工费结算，纳入项目外协成本归集',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: true,
    upstreamUnits: ['master_project', 'master_vendor'],
    downstreamUnits: ['scm_material_out', 'mfg_inspect_order', 'fin_ap_event'],
    apis: [
      api(
        40,
        '委外订单列表查询',
        'POST',
        '/yonbip/mfg/subcontractorder/list',
        '制造云 - 生产制造 - 委外管理 - 委外订单',
        'list',
      ),
      api(
        41,
        '委外订单详情查询',
        'GET',
        '/yonbip/mfg/subcontractorder/detail',
        '制造云 - 生产制造 - 委外管理 - 委外订单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'mfg_inspect_order',
    title: '质量检验单',
    domainGroup: 'mfg',
    erpModule: '制造云 · 质量检验',
    businessPurpose:
      '覆盖到货来料质检与成套设备完工出厂质检判定，阻断不合格品流入现场',
    ownerRole: 'mfg',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.mfg,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: [
      'scm_arrival',
      'mfg_production_order',
      'mfg_subcontract_order',
    ],
    downstreamUnits: ['scm_pur_in', 'scm_product_in'],
    apis: [
      api(
        42,
        '检验单列表查询',
        'POST',
        '/yonbip/QMS_QIT/inspectorder/list',
        '制造云 - 质量管理 - 质量检验 - 检验单',
        'list',
      ),
      api(
        43,
        '检验单详情查询',
        'GET',
        '/yonbip/QMS_QIT/inspectorder/detail',
        '制造云 - 质量管理 - 质量检验 - 检验单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },

  // ==================== 6. 业财往来与总账成本 (13 APIs) ====================
  {
    unitKey: 'fin_ar_event',
    title: '应收事务单',
    domainGroup: 'fin',
    erpModule: '财务云 · 应收管理',
    businessPurpose:
      '核算客户销售应收确认、账龄与逾期敞口，衔接销售发票与收款核销',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    sliceBackfillByMonth: true,
    upstreamUnits: ['sales_order', 'sales_out', 'sales_invoice'],
    downstreamUnits: ['fin_collection', 'fin_gl_voucher'],
    apis: [
      api(
        48,
        '应收事务列表查询',
        'POST',
        '/yonbip/EFI/arPublicEvent/list',
        '财务云 - 财务会计 - 应收管理 - 应收事务',
        'list',
      ),
      api(
        49,
        '应收事务详情查询',
        'GET',
        '/yonbip/EFI/arPublicEvent/detail',
        '财务云 - 财务会计 - 应收管理 - 应收事务',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'fin_collection',
    title: '收款单',
    domainGroup: 'fin',
    erpModule: '财务云 · 应收管理',
    businessPurpose:
      '项目实收回款流水（预付款/发货款/消检款/质保金），计算回款率与垫资敞口',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['sales_order', 'fin_ar_event'],
    downstreamUnits: ['fin_gl_voucher'],
    apis: [
      api(
        50,
        '收款单列表查询',
        'POST',
        '/yonbip/EFI/collection/list',
        '财务云 - 财务会计 - 应收管理 - 收款单',
        'list',
      ),
      api(
        51,
        '收款单详情查询',
        'GET',
        '/yonbip/EFI/collection/detail',
        '财务云 - 财务会计 - 应收管理 - 收款单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'fin_ap_event',
    title: '应付事务单',
    domainGroup: 'fin',
    erpModule: '财务云 · 应付管理',
    businessPurpose:
      '核算供应商采购应付账款确认与账期，支撑供应商对账与资金排程',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    sliceBackfillByMonth: true,
    upstreamUnits: ['scm_purchase_order', 'scm_pur_in', 'scm_pur_invoice'],
    downstreamUnits: ['fin_payment', 'fin_gl_voucher'],
    apis: [
      api(
        52,
        '应付事务列表查询',
        'POST',
        '/yonbip/EFI/apPublicEvent/list',
        '财务云 - 财务会计 - 应付管理 - 应付事务',
        'list',
      ),
      api(
        53,
        '应付事务详情查询',
        'GET',
        '/yonbip/EFI/apPublicEvent/detail',
        '财务云 - 财务会计 - 应付管理 - 应付事务',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'fin_payment',
    title: '付款单',
    domainGroup: 'fin',
    erpModule: '财务云 · 应付管理',
    businessPurpose:
      '供应商实付资金台账，联合采购订单与项目目标成本触发超预算红线预警',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'paged_post',
    timeField: 'pubts',
    requireProjectCode: false,
    upstreamUnits: ['scm_purchase_order', 'fin_ap_event'],
    downstreamUnits: ['fin_gl_voucher'],
    apis: [
      api(
        54,
        '付款单列表查询',
        'POST',
        '/yonbip/EFI/payment/list',
        '财务云 - 财务会计 - 应付管理 - 付款单',
        'list',
      ),
      api(
        55,
        '付款单详情查询',
        'GET',
        '/yonbip/EFI/payment/detail',
        '财务云 - 财务会计 - 应付管理 - 付款单',
        'detail',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'fin_gl_voucher',
    title: '总账会计凭证',
    domainGroup: 'fin',
    erpModule: '财务云 · 总账',
    businessPurpose:
      '事项会计总账凭证查询，用于月底业财总分对账（低频对账，无需高频轮询）',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'condition_post',
    timeField: null,
    requireProjectCode: false,
    pagerStyle: 'pager',
    requestBody: { accbookCode: '0001' },
    extraParamsHint:
      '默认账簿编码为 0001（上海铁人主账簿），如需切换其他账簿可配置 {"accbookCode":"账簿编码"}',
    upstreamUnits: [
      'sales_invoice',
      'scm_pur_invoice',
      'fin_collection',
      'fin_payment',
      'fin_inventory_cost',
    ],
    downstreamUnits: ['fin_subject_balance'],
    apis: [
      api(
        56,
        '凭证列表查询',
        'POST',
        '/yonbip/fi/ficloud/openapi/voucher/queryVouchers',
        '财务云 - 财务会计 - 总账 - 凭证',
        'query',
      ),
      api(
        57,
        '凭证详情查询',
        'POST',
        '/yonbip/EFI/openapi/voucher/queryVoucherById',
        '财务云 - 财务会计 - 总账 - 凭证',
        'detail',
      ),
    ],
    mapping: {
      ...DEFAULT_MAPPING,
      detailListKeys: ['body', 'details', 'bodys'],
      docIdKeys: ['id', 'voucherid'],
      lineIdKeys: ['id', 'recordnumber'],
      docCodeKeys: ['displayname', 'billcode', 'code'],
      docDateKeys: ['period', 'businessDate', 'maketime'],
      pubtsKeys: ['maketime', 'businessDate', 'period'],
      statusKeys: ['voucherstatus'],
      orgKeys: ['accbook', 'pk_org', 'accentity'],
      materialNameKeys: ['description', 'displayname'],
      qtyKeys: ['quantity', 'debit_quantity', 'credit_quantity'],
      amountKeys: [
        'debit_org',
        'credit_org',
        'debit_original',
        'credit_original',
      ],
    },
  },
  {
    unitKey: 'fin_subject_balance',
    title: '会计科目与科目余额',
    domainGroup: 'fin',
    erpModule: '财务云 · 总账 / 智能会计中台',
    businessPurpose:
      '查询会计科目体系与期间科目余额，支撑经营驾驶舱财务总账口径校验',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'condition_post',
    timeField: null,
    requireProjectCode: false,
    upstreamUnits: ['fin_gl_voucher'],
    downstreamUnits: [],
    apis: [
      api(
        58,
        '科目查询',
        'POST',
        '/yonbip/fi/fipub/basedoc/querybd',
        '财务云 - 智能会计中台 - 财务公共 - 会计科目',
        'query',
      ),
      api(
        59,
        '科目余额查询',
        'POST',
        '/yonbip/fi/ficloud/api/querySubjectBalance',
        '财务云 - 财务会计 - 总账',
        'query',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
  {
    unitKey: 'fin_inventory_cost',
    title: '存货核算期间结存',
    domainGroup: 'fin',
    erpModule: '财务云 · 存货核算',
    businessPurpose:
      '核算出入库实际成本与期末结存金额，校准材料出库暂估单价差异',
    ownerRole: 'finance',
    ownerRoleTitle: YS_BUSINESS_ROLE_LABELS.finance,
    syncModeHint: 'condition_post',
    timeField: null,
    requireProjectCode: false,
    requestBody: { dataType: '0' },
    extraParamsHint:
      '系统自动从上游【组织单元/应收事务/现存量】关联推导会计主体(accentity)、账簿(accBook)、核算目的(accpurpose)、仓库/物料/批次及初始日期至今日期；如需指定历史期末日期可配置 {"dataType":"0","date":"2026-11-30"}',
    upstreamUnits: [
      'org_unit',
      'master_material',
      'master_warehouse',
      'scm_current_stock',
      'scm_pur_in',
      'scm_material_out',
      'scm_product_in',
      'fin_ar_event',
    ],
    downstreamUnits: ['fin_gl_voucher'],
    apis: [
      api(
        60,
        '存货成本查询',
        'POST',
        '/yonbip/EFI/fieia/queryBalance',
        '财务云 - 财务会计 - 存货核算 - 期间结存',
        'query',
      ),
    ],
    mapping: DEFAULT_MAPPING,
  },
] as const;

export function getCapabilityUnit(
  unitKey: string,
): YsCapabilityUnit | undefined {
  return YS_CAPABILITY_UNITS.find((u) => u.unitKey === unitKey);
}

export function getUnitTitleMap(): ReadonlyMap<string, string> {
  return new Map(YS_CAPABILITY_UNITS.map((u) => [u.unitKey, u.title]));
}

export function listAllAuthorizedApis(): readonly (YsAuthorizedApi & {
  readonly unitKey: string;
  readonly unitTitle: string;
  readonly domainGroup: YsDomainGroup;
  readonly erpModule: string;
  readonly businessPurpose: string;
  readonly ownerRole: YsBusinessRole;
  readonly ownerRoleTitle: string;
})[] {
  const items: Array<
    YsAuthorizedApi & {
      readonly unitKey: string;
      readonly unitTitle: string;
      readonly domainGroup: YsDomainGroup;
      readonly erpModule: string;
      readonly businessPurpose: string;
      readonly ownerRole: YsBusinessRole;
      readonly ownerRoleTitle: string;
    }
  > = [];

  for (const unit of YS_CAPABILITY_UNITS) {
    for (const a of unit.apis) {
      items.push({
        ...a,
        unitKey: unit.unitKey,
        unitTitle: unit.title,
        domainGroup: unit.domainGroup,
        erpModule: unit.erpModule,
        businessPurpose: unit.businessPurpose,
        ownerRole: unit.ownerRole,
        ownerRoleTitle: unit.ownerRoleTitle,
      });
    }
  }
  return items.sort((x, y) => x.seq - y.seq);
}

import os
import pandas as pd

# 1. 读取基准表（销售订单列表）
df_so = pd.read_excel("销售订单列表_列表_1211.xlsx")
# 清理列名空格
df_so.columns = df_so.columns.str.strip()

# 自动识别销售订单号列（请根据实际表头确认，通常为 '单据编号' 或 '销售订单号'）
so_col_main = [
    c for c in df_so.columns if "单据编号" in c or "销售订单号" in c or "订单编号" in c
][0]
df_so[so_col_main] = df_so[so_col_main].astype(str).str.strip()

# 按销售订单号去重，保留订单头核心字段（剔除物料/BOM行干扰）
keep_cols = [
    c
    for c in df_so.columns
    if any(k in c for k in ["单据编号", "订单", "客户", "项目", "日期", "状态", "金额", "业务员", "部门"])
]
df_so_unique = df_so[keep_cols].drop_duplicates(subset=[so_col_main]).copy()

# 2. 读取并合并 3 个 BOM 聚合表（只提取不重复的销售订单号，忽略 BOM 明细）
bom_files = [
    "2026年销售订单与BOM聚合表_第1卷.csv",
    "2026年销售订单与BOM聚合表_第2卷.csv",
    "2026年销售订单与BOM聚合表_第3卷.csv",
]

bom_orders = set()
for f in bom_files:
    if os.path.exists(f):
        # 兼容 UTF-8 与 GBK 编码
        try:
            df_b = pd.read_csv(f, encoding="utf-8-sig", low_memory=False)
        except UnicodeDecodeError:
            df_b = pd.read_csv(f, encoding="gbk", low_memory=False)
        df_b.columns = df_b.columns.str.strip()
        so_col_bom = [
            c for c in df_b.columns if "单据编号" in c or "销售订单号" in c or "订单编号" in c
        ][0]
        orders = df_b[so_col_bom].dropna().astype(str).str.strip().unique()
        bom_orders.update(orders)

# 3. 计算差异
so_orders = set(df_so_unique[so_col_main].dropna())

# 差异 A：在《销售订单列表》中存在，但 3 个 BOM 聚合表中【缺失/未导出】的订单（核心排查目标）
missing_in_bom = so_orders - bom_orders
df_missing = df_so_unique[df_so_unique[so_col_main].isin(missing_in_bom)].copy()
df_missing["差异类型"] = "缺失BOM聚合数据（需补导）"

# 差异 B：在 3 个 BOM 聚合表中存在，但不在《销售订单列表_1211》中的订单（如跨期/非2026订单）
extra_in_bom = sorted(list(bom_orders - so_orders))
df_extra = pd.DataFrame({
    so_col_main: extra_in_bom,
    "差异类型": "仅存在于BOM聚合表（不在1211销售订单列表）",
})

# 4. 导出多 Sheet Excel 报告
output_file = "销售订单与BOM聚合表_差异核对结果_1211.xlsx"
with pd.ExcelWriter(output_file, engine="openpyxl") as writer:
    # Sheet 1：核对汇总
    summary = pd.DataFrame({
        "核对指标": [
            "销售订单列表(1211)去重订单总数",
            "BOM聚合表(1-3卷合并)去重订单总数",
            "已成功匹配导出BOM的订单数",
            "【重点差异】销售订单列表有、但BOM表缺失的订单数",
            "【反向差异】BOM表有、但销售订单列表(1211)没有的订单数",
        ],
        "数量": [
            len(so_orders),
            len(bom_orders),
            len(so_orders & bom_orders),
            len(df_missing),
            len(df_extra),
        ],
    })
    summary.to_excel(writer, sheet_name="1_核对汇总", index=False)

    # Sheet 2：缺失 BOM 的销售订单明细（重点关注）
    df_missing.to_excel(writer, sheet_name="2_缺失BOM的销售订单明细", index=False)

    # Sheet 3：反向差异明细
    df_extra.to_excel(writer, sheet_name="3_仅BOM表存在的订单号", index=False)

print(f"核对完成！已输出文件：{output_file}")
print(f"销售订单总数：{len(so_orders)} | 缺失BOM订单数：{len(df_missing)}")

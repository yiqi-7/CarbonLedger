/**
 * 区域电网平均二氧化碳排放因子（按省级行政区自动匹配）。
 *
 * 数据来源：
 * - 区域划分与所含省级行政区：随项目提供的《全国省级行政区区域划分汇总及对应碳排放因子》，
 *   7 个区域电网（华北/东北/华东/华中/西北/南方/西南）。
 * - 分年度因子：区域电力平均二氧化碳排放因子（kgCO₂/kWh）2021–2023 年值。
 *
 * 2024 年及以后官方尚未按区域公布，界面提示“暂沿用 2023 年公布值”，
 * 一旦公布只需在 REGION_FACTORS 中补一条年度数据即可全站生效。
 */

export const ACCOUNTING_YEARS = [2021, 2022, 2023, 2024, 2025, 2026]

/** 区域 → 所含省级行政区（名称与原始表格一致） */
export const REGIONS = [
  { name: '华北', provinces: ['北京市', '天津市', '河北省', '山西省', '内蒙古自治区'] },
  { name: '东北', provinces: ['辽宁省', '吉林省', '黑龙江省'] },
  { name: '华东', provinces: ['上海市', '江苏省', '浙江省', '安徽省', '福建省', '江西省', '山东省'] },
  { name: '华中', provinces: ['河南省', '湖北省', '湖南省'] },
  { name: '西北', provinces: ['陕西省', '甘肃省', '青海省', '宁夏回族自治区', '新疆维吾尔自治区'] },
  { name: '南方', provinces: ['广东省', '广西壮族自治区', '海南省', '香港特别行政区', '澳门特别行政区', '台湾省'] },
  { name: '西南', provinces: ['重庆市', '四川省', '贵州省', '云南省', '西藏自治区'] },
]

/** 区域电网碳因子（kgCO₂/kWh），按年度 */
export const REGION_FACTORS = {
  2021: { 华北: 0.7120, 东北: 0.6012, 华东: 0.5992, 华中: 0.5354, 西北: 0.5951, 南方: 0.4326, 西南: 0.2113 },
  2022: { 华北: 0.6776, 东北: 0.5564, 华东: 0.5617, 华中: 0.5395, 西北: 0.5857, 南方: 0.3869, 西南: 0.2268 },
  2023: { 华北: 0.6361, 东北: 0.5122, 华东: 0.5500, 华中: 0.5271, 西北: 0.5543, 南方: 0.4042, 西南: 0.2472 },
}

/** 已公布区域因子的最新年度 */
export const LATEST_FACTOR_YEAR = 2023

/** 省份下拉选项（按区域顺序展开） */
export const PROVINCES = REGIONS.flatMap(region => region.provinces)

const normalize = name => String(name || '').trim()
  .replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|省|市)$/u, '')

const PROVINCE_INDEX = new Map()
for (const region of REGIONS) {
  for (const province of region.provinces) PROVINCE_INDEX.set(normalize(province), region.name)
}

/** 省份 → 区域名；无法识别返回 null */
export function regionOfProvince(province) {
  return PROVINCE_INDEX.get(normalize(province)) || null
}

/** 某年度可用的因子表；未公布年度回退到最近公布年度 */
export function factorTableOf(year) {
  const numeric = Number(year)
  if (REGION_FACTORS[numeric]) return { table: REGION_FACTORS[numeric], factorYear: numeric, fallback: false }
  return { table: REGION_FACTORS[LATEST_FACTOR_YEAR], factorYear: LATEST_FACTOR_YEAR, fallback: true }
}

/**
 * 按省份与核算年度取区域因子。
 * 返回 { region, factor, factorYear, requestedYear, fallback } 或 null。
 */
export function regionalFactor(province, year) {
  const region = regionOfProvince(province)
  if (!region) return null
  const { table, factorYear, fallback } = factorTableOf(year)
  const factor = table[region]
  if (factor == null) return null
  return { region, factor, factorYear, requestedYear: Number(year) || factorYear, fallback }
}

/** 展示文案：华东区域 · 2023 年 · 0.5500 kgCO₂e/kWh（不含未公布年度的说明） */
export function regionalFactorLabel(province, year) {
  const matched = regionalFactor(province, year)
  if (!matched) return ''
  return `${matched.region}区域 · ${matched.factorYear} 年 · ${matched.factor.toFixed(4)} kgCO₂e/kWh`
}

/** 悬浮说明：未公布年度时提示暂沿用哪一年的值 */
export function regionalFactorDetail(province, year) {
  const matched = regionalFactor(province, year)
  if (!matched) return ''
  return matched.fallback
    ? `${matched.requestedYear} 年区域因子尚未公布，暂沿用 ${matched.factorYear} 年公布值`
    : `${matched.factorYear} 年区域电网排放因子`
}

/** 把已保存的因子值反查区域（用于历史数据回显），匹配不到返回 null */
export function regionOfFactor(factor) {
  if (factor == null || factor === '') return null
  const value = Number(factor)
  for (const year of Object.keys(REGION_FACTORS)) {
    const hit = Object.entries(REGION_FACTORS[year]).find(([, v]) => Math.abs(v - value) < 1e-9)
    if (hit) return hit[0]
  }
  return null
}
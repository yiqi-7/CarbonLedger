/**
 * GB/T 51366-2019 表 E.0.1 条文说明：
 * 混凝土默认运输距离 40 km，其他建材默认 500 km。
 * 这里只提供“新建记录时的默认值”，录入后允许人工修改。
 */
export const TRANSPORT_DEFAULT_DISTANCE = { concrete: 40, other: 500 }

export function defaultTransportDistance(materialName) {
  return /混凝土/.test(String(materialName || '')) ? TRANSPORT_DEFAULT_DISTANCE.concrete : TRANSPORT_DEFAULT_DISTANCE.other
}
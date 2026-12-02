/**
 * 本地演示数据：沿用 design-preview 原型里的项目与活动数据。
 *
 * 原型（feature/design-preview 分支）自带一套演示数据：六个项目、滨江科创中心的
 * 建材/运输/施工/回收明细、待审批账号与版本命名。本脚本把这套数据写进真实后端，
 * 排放与成本由系统按标准因子重新核算（原型里的汇总数字与自己的明细行对不上，
 * 这里以明细行为准，保证表内数值自洽）。
 *
 * 用法：node scripts/demo/seed-demo.mjs [apiBase]
 */
const base = process.argv[2] || process.env.DEMO_API || 'http://127.0.0.1:3100/api'

let token = ''
async function api(path, method = 'GET', body) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { /* 文件响应不是 JSON */ }
  return { status: response.status, text, data }
}
async function ok(path, method, body) {
  const result = await api(path, method, body)
  if (result.status >= 400) throw new Error(`${method} ${path} -> ${result.status} ${result.text.slice(0, 240)}`)
  return result.data
}

/* ---------------- 原型数据 ---------------- */

// 项目目录（design-preview/src/App.vue 的 directoryProjects）
const PROJECTS = [
  { projectName: '滨江科创中心', province: '浙江省', cityDistrict: '杭州市', buildingArea: 48600, workflowStatus: 'IN_REVIEW', accountingPeriod: '2025', versionName: '施工阶段数据复核', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2025 },
  { projectName: '云栖智造园', province: '浙江省', cityDistrict: '杭州市', buildingArea: 126000, workflowStatus: 'ACCOUNTING', accountingPeriod: '2025', versionName: '建材与运输数据更新', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2025 },
  { projectName: '临港科创社区', province: '上海市', cityDistrict: '浦东新区', buildingArea: 86400, workflowStatus: 'ARCHIVED', accountingPeriod: '2025', versionName: '回收阶段参数调整', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2024 },
  { projectName: '甬江生态新城', province: '浙江省', cityDistrict: '宁波市', buildingArea: 152300, workflowStatus: 'ACCOUNTING', accountingPeriod: '2025', versionName: '项目初始建档', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2024 },
  { projectName: '滨江人才公寓', province: '浙江省', cityDistrict: '杭州市', buildingArea: 63800, workflowStatus: 'IN_REVIEW', accountingPeriod: '2025', versionName: '施工阶段数据复核', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2025 },
  { projectName: '钱塘智慧产业园', province: '浙江省', cityDistrict: '杭州市', buildingArea: 98700, workflowStatus: 'ARCHIVED', accountingPeriod: '2025', versionName: '项目初始建档', gridEmissionFactor: 0.5366, gridEmissionFactorYear: 2024 },
]

// 滨江科创中心明细（原型“导入清单”2.1–2.4 的行数据）
// 建材：[材料, 类别, 单位, 用量, 排放因子 kgCO₂e/单位, 市场价, 成交价]
const BUILD_ROWS = [
  ['铸造生铁', '金属', 't', 182, 1240, 1000, 900],
  ['水泥P52.5', '水泥及砂浆', 't', 376, 471, 900, 700],
  ['钢绞板', '金属', 't', 46, 478, 900, 800],
  ['通用陶瓷砖', '其他', '㎡', 860, 21, 700, 600],
  ['页岩石', '其他', 't', 230, 1, 600, 600],
]
// 运输：[标准运输方式, 运输货物, 运输量 t, 运距 km, 运输单价 元/(t·km)]
const TRANSPORT_ROWS = [
  [1, '通用陶瓷砖', 86, 40, 0.8],
  [10, '铸造生铁', 182, 120, 0.5],
  [2, '水泥P52.5', 376, 40, 0.6],
  [7, '页岩石', 230, 60, 0.4],
]
// 施工：[标准机械编号, 台班数, 台班单价]
const CONSTRUCTION_ROWS = [
  [1, 12, 1480],
  [76, 18, 1120],
  [5, 9, 1180],
]
// 回收：[材料, 类别, 单位, 回收量, 回收因子, 回收系数, 回收单价]
const RECYCLING_ROWS = [
  ['铸造生铁', '金属', 't', 154.7, 1240, 0.85, 2100],
  ['钢绞板', '金属', 't', 36.8, 478, 0.8, 2600],
]

/* ---------------- 写入 ---------------- */

token = (await ok('/auth/login', 'POST', { username: 'admin', password: 'admin' })).accessToken
const log = line => console.log(line)

// 账号：原型平台用户里挑三人通过审批，另留一位待审批便于演示管理端
const userPlan = [
  { username: 'zhangwei', password: 'zhangwei123', displayName: '张伟', organization: '华东建筑设计院', applicationReason: '项目数据填报', approve: true },
  { username: 'liuyang', password: 'liuyang123', displayName: '刘洋', organization: '绿循再生资源', applicationReason: '供应商数据接入', approve: true },
  { username: 'wangfang', password: 'wangfang123', displayName: '王芳', organization: '临港科创社区项目部', applicationReason: '项目查看与导出', approve: true },
  { username: 'chenjing', password: 'chenjing123', displayName: '陈静', organization: '滨江建设集团', applicationReason: '项目审计查看', approve: false },
]
const userIds = {}
for (const user of userPlan) {
  const { approve, ...payload } = user
  const created = await api('/auth/register', 'POST', payload)
  if (created.status === 409) {
    const existing = (await ok('/admin/users')).find(item => item.username === user.username)
    userIds[user.username] = existing?.id
    log(`账号 ${user.username} 已存在，跳过注册`)
  } else if (created.status >= 400) {
    throw new Error(`注册 ${user.username} 失败: ${created.text.slice(0, 200)}`)
  } else {
    userIds[user.username] = created.data.id
    if (approve) { await ok(`/admin/users/${created.data.id}/approve`, 'POST'); log(`已通过账号 ${user.username}`) }
    else log(`待审批账号 ${user.username}`)
  }
}

const existingProjects = await ok('/projects')
const projectIds = {}
const scaleOf = area => area / 48600

for (const definition of PROJECTS) {
  const found = existingProjects.find(project => project.projectName === definition.projectName)
  const { versionName, ...projectPayload } = definition
  const created = found || await ok('/projects', 'POST', {
    ...projectPayload,
    buildingType: '公共建筑',
    structureType: '框架剪力墙',
    designLife: '50',
    accountingStandard: 'GB/T 51366-2019',
    primaryEnergySystems: '电力、柴油',
    outputValueWanYuan: Math.round(definition.buildingArea / 15),
  })
  projectIds[definition.projectName] = created.id
  log(`项目 ${definition.projectName}（id=${created.id}）`)

  const workspace = await ok(`/projects/${created.id}/analysis/workspace`)
  if (workspace.buildMaterials.length) { log('  已有活动数据，跳过明细写入'); continue }

  // 滨江按原型原始量；其他项目按建筑面积等比缩放，避免六个项目数字雷同
  const scale = definition.projectName === '滨江科创中心' ? 1 : scaleOf(definition.buildingArea)
  const round = value => Math.max(1, Math.round(value * scale))

  for (const [materialName, type, unit, quantity, factor, marketPrice, unitPrice] of BUILD_ROWS) {
    await ok(`/projects/${created.id}/build-materials`, 'POST', {
      materialName, type, unit, quantity: round(quantity), emissionFactor: factor,
      marketPrice, unitPrice, dataSource: '材料采购清单', reviewStatus: 'VERIFIED',
    })
  }
  for (const [standardNo, transcribed, quantity, distance, unitPrice] of TRANSPORT_ROWS) {
    await ok(`/projects/${created.id}/transport-records`, 'POST', {
      standardNo, transportedMaterial: transcribed, transportQuantity: round(quantity),
      transportDistance: distance, transportUnitPrice: unitPrice, dataSource: '物流结算单', reviewStatus: 'PENDING_REVIEW',
    })
  }
  for (const [standardMachineryNo, shiftCount, shiftUnitPrice] of CONSTRUCTION_ROWS) {
    await ok(`/projects/${created.id}/construction-records`, 'POST', {
      standardMachineryNo, shiftCount: round(shiftCount), shiftUnitPrice,
      dataSource: '现场台班记录', reviewStatus: 'DRAFT',
    })
  }
  for (const [materialName, materialType, unit, quantity, factor, coefficient, unitPrice] of RECYCLING_ROWS) {
    await ok(`/projects/${created.id}/recycling-records`, 'POST', {
      materialName, materialType, unit, recyclingQuantity: round(quantity * 10) / 10,
      recyclingFactor: factor, recyclingCoefficient: coefficient, recyclingUnitPrice: unitPrice,
      dataSource: '废料回收单', reviewStatus: 'VERIFIED',
    })
  }
  log('  已写入建材/运输/施工/回收明细')
}

// 成员：张伟是滨江编辑者、刘洋是云栖编辑者、王芳是临港查看者
const memberPlan = [
  ['滨江科创中心', 'zhangwei', 'EDITOR'],
  ['云栖智造园', 'liuyang', 'EDITOR'],
  ['临港科创社区', 'wangfang', 'VIEWER'],
]
for (const [projectName, username, role] of memberPlan) {
  const projectId = projectIds[projectName]
  const userId = userIds[username]
  if (!projectId || !userId) continue
  const members = await ok(`/projects/${projectId}/members`)
  if (members.some(member => member.userId === userId)) continue
  await ok(`/projects/${projectId}/members`, 'POST', { userId, role })
  log(`项目 ${projectName} 成员 ${username}（${role}）`)
}

// 版本：用原型里的版本命名，保存当前核算快照
for (const definition of PROJECTS) {
  const projectId = projectIds[definition.projectName]
  if (!projectId) continue
  const versions = await ok(`/projects/${projectId}/versions`)
  if (versions.length) continue
  await ok(`/projects/${projectId}/versions`, 'POST', { name: definition.versionName, changeNote: `${definition.projectName} ${definition.accountingPeriod} 年度核算快照` })
  log(`项目 ${definition.projectName} 保存版本「${definition.versionName}」`)
}

/* ---------------- 汇总 ---------------- */
console.log('')
for (const definition of PROJECTS) {
  const projectId = projectIds[definition.projectName]
  if (!projectId) continue
  const workspace = await ok(`/projects/${projectId}/analysis/workspace`)
  const records = workspace.buildMaterials.length + workspace.transportRecords.length + workspace.constructionRecords.length + workspace.recyclingRecords.length
  console.log(`${definition.projectName}：记录 ${records} 条，净排放 ${workspace.summary.emission.netEmission.toFixed(2)} tCO₂e，净成本 ${workspace.summary.cost.netCostWanYuan.toFixed(2)} 万元`)
}
console.log('\n演示账号：admin / admin（管理员）')
console.log('已通过：zhangwei / zhangwei123（滨江编辑者）、liuyang / liuyang123（云栖编辑者）、wangfang / wangfang123（临港查看者）')
console.log('待审批：chenjing / chenjing123（管理端“待审批”可见）')
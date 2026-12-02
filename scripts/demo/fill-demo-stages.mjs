/**
 * 补齐演示项目缺失的阶段数据：只给“该阶段为空”的项目补记录，已有数据的项目不动。
 * 用法：node scripts/demo/fill-demo-stages.mjs [apiBase]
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
  if (response.status >= 400) throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 200)}`)
  return data
}
token = (await api('/auth/login', 'POST', { username: 'admin', password: 'admin' })).accessToken

const projects = await api('/projects')
async function workspaceOf(id) { return api(`/projects/${id}/analysis/workspace`) }
async function createStageRecords(projectId, stage, rows) {
  for (const row of rows) await api(`/projects/${projectId}/${stage}`, 'POST', row)
}

for (const project of projects) {
  const workspace = await workspaceOf(project.id)
  const gaps = []
  if (!workspace.transportRecords.length) gaps.push('运输')
  if (!workspace.constructionRecords.length) gaps.push('施工')
  if (!workspace.recyclingRecords.length) gaps.push('回收')
  if (!gaps.length) { console.log(`${project.projectName}：四阶段数据齐全，跳过`); continue }

  const area = Number(workspace.projectInfo.buildingArea) || 0
  const buildRows = workspace.buildMaterials || []
  const mainMaterial = buildRows[0]?.materialName || '主要建材'
  const mainQuantity = Number(buildRows[0]?.quantity) || Math.round(area / 60)

  if (!workspace.transportRecords.length) {
    await createStageRecords(project.id, 'transport-records', [
      { standardNo: 1, transportedMaterial: mainMaterial, transportQuantity: Math.round(mainQuantity), transportDistance: 80, transportUnitPrice: 1.6, dataSource: '物流结算单', reviewStatus: 'VERIFIED' },
      { standardNo: 2, transportedMaterial: '预拌混凝土', transportQuantity: Math.round(area / 9), transportDistance: 35, transportUnitPrice: 1.2, dataSource: '混凝土运输单', reviewStatus: 'PENDING_REVIEW' },
    ])
  }
  if (!workspace.constructionRecords.length) {
    await createStageRecords(project.id, 'construction-records', [
      { standardMachineryNo: 1, shiftCount: Math.max(20, Math.round(area / 400)), shiftUnitPrice: 1350, dataSource: '现场台班记录', reviewStatus: 'VERIFIED' },
      { standardMachineryNo: 3, shiftCount: Math.max(10, Math.round(area / 900)), shiftUnitPrice: 1650, dataSource: '现场台班记录', reviewStatus: 'DRAFT' },
    ])
  }
  if (!workspace.recyclingRecords.length) {
    const recyclingQuantity = Math.max(5, Math.round(mainQuantity * 0.12))
    await createStageRecords(project.id, 'recycling-records', [
      { materialName: mainMaterial, materialType: '金属', unit: 't', recyclingQuantity, recyclingFactor: Number(buildRows[0]?.emissionFactor) || 2200, recyclingCoefficient: 0.8, recyclingUnitPrice: 2100, dataSource: '废料回收单', reviewStatus: 'VERIFIED' },
    ])
  }

  const after = await workspaceOf(project.id)
  console.log(`${project.projectName}：补齐 ${gaps.join('、')}，现为 建材${after.buildMaterials.length}/运输${after.transportRecords.length}/施工${after.constructionRecords.length}/回收${after.recyclingRecords.length}，净排放 ${after.summary.emission.netEmission.toFixed(2)} tCO₂e`)
}
<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { Download, FileText, FileSpreadsheet, FileDown, Info, Save, PenLine, Trash2, X, History as HistoryIcon } from 'lucide-vue-next'
import { useWorkspace, number as n } from './useWorkspace.js'
import { apiRequest } from './api.js'
import { regionOfProvince } from './data/regionGridFactors.js'
/* 版本与报告 / 导出报告两页：结构照搬原型 version-page 与 report-page，
   只把静态示例数据换成 useWorkspace 提供的真实版本、汇总与活动记录。 */
const props = defineProps({ page: String, project: Object, workspace: Object, refresh: Function })
const emit = defineEmits(['navigate'])
const { error, busy, versions, versionName, changeNote, detail, summary, records, saveVersion, viewVersion, renameVersion, deleteVersion, download } = useWorkspace(props)

const clearError = () => { error.value = '' }
const text = (value, fallback = '未填写') => { const raw = value == null ? '' : String(value).trim(); return raw || fallback }
const projectName = computed(() => props.project?.projectName || props.workspace?.projectInfo?.projectName || '未命名项目')
const info = computed(() => ({ ...(props.workspace?.projectInfo || {}), ...(props.project || {}) }))
const periodText = computed(() => text(info.value.accountingPeriod, '核算期未填写'))
const dateTime = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false }) }
const dateOnly = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('zh-CN') }
const extension = format => format === 'excel' ? 'xlsx' : format === 'pdf' ? 'pdf' : 'docx'
const reportFormats = [
  { format: 'excel', label: 'Excel 明细工作簿', hint: '包含活动数据、排放因子与建材成本明细', icon: FileSpreadsheet, primary: false },
  { format: 'pdf', label: 'PDF 核算报告', hint: '包含项目概况、排放构成与阶段汇总', icon: FileText, primary: true },
  { format: 'word', label: 'Word 报告书', hint: '按报告模板生成，可直接编辑签发', icon: FileDown, primary: false },
]
const downloadCurrent = format => download(`reports/current/${format}`, `${projectName.value}-当前核算.${extension(format)}`)
const downloadVersion = (version, format) => download(`reports/${version.id}/${format}`, `${projectName.value}-v${version.versionNumber}.${extension(format)}`)
const latestVersion = computed(() => versions.value[0] || null)
const recentVersions = computed(() => versions.value.slice(0, 4))
const detailRecordCount = computed(() => (detail.value?.buildMaterials?.length || 0) + (detail.value?.transportRecords?.length || 0) + (detail.value?.constructionRecords?.length || 0) + (detail.value?.recyclingRecords?.length || 0))

/* 导出报告：封面信息可填写并保存到项目（PATCH /reports/metadata），项目概况来自项目 / 工作区数据。 */
const area = computed(() => Number(info.value.buildingArea) || 0)
const coverFields = [
  { key: 'reportNumber', label: '报告编号', placeholder: '如 GB/T51366-2019-项目名称' },
  { key: 'compilingOrganization', label: '编制单位', placeholder: '填写编制单位' },
  { key: 'commissioningOrganization', label: '委托单位', placeholder: '填写委托单位' },
  { key: 'baselineStart', label: '核算基准期（起）', placeholder: '如 2025-01-01' },
  { key: 'baselineEnd', label: '核算基准期（止）', placeholder: '如 2025-12-31' },
  { key: 'issueDate', label: '签发日期', placeholder: '如 2025-12-31' },
  { key: 'compiler', label: '编制人', placeholder: '填写编制人' },
  { key: 'reviewer', label: '审核人', placeholder: '填写审核人' },
  { key: 'approver', label: '批准人', placeholder: '填写批准人' },
]
const cover = reactive({ reportNumber: '', compilingOrganization: '', commissioningOrganization: '', baselineStart: '', baselineEnd: '', issueDate: '', compiler: '', reviewer: '', approver: '' })
const coverLoading = ref(false), coverSaving = ref(false), coverNotice = ref('')
function fillCover(source) {
  for (const field of coverFields) {
    const value = source?.[field.key]
    cover[field.key] = value == null ? '' : String(value)
  }
}
async function loadCover() {
  if (!props.project?.id) return
  coverLoading.value = true
  coverNotice.value = ''
  try {
    const metadata = await apiRequest(`/projects/${props.project.id}/reports/metadata`)
    fillCover(metadata)
  } catch (error) {
    coverNotice.value = error.message || '封面信息加载失败'
  } finally {
    coverLoading.value = false
  }
}
async function saveCover() {
  if (!props.project?.id || coverSaving.value) return
  coverSaving.value = true
  coverNotice.value = ''
  try {
    const payload = Object.fromEntries(coverFields.map(field => [field.key, String(cover[field.key] ?? '').trim()]))
    fillCover(await apiRequest(`/projects/${props.project.id}/reports/metadata`, { method: 'PATCH', body: payload }))
    coverNotice.value = '封面信息已保存，导出的报告将使用这些内容'
    await props.refresh?.()
  } catch (error) {
    coverNotice.value = error.message || '保存失败'
  } finally {
    coverSaving.value = false
  }
}
watch(() => props.project?.id, () => { if (props.page === '导出报告') loadCover() }, { immediate: true })
const overviewRows = computed(() => [
  ['项目名称', text(info.value.projectName), '项目地址', text(info.value.address)],
  ['建筑类型 / 功能', text(info.value.buildingType), '地上 / 地下建筑面积', areaText.value],
  ['结构形式', text(info.value.structureType), '设计使用年限', text(info.value.designLife)],
  ['核算期', text(info.value.accountingPeriod), '主要能源系统', text(info.value.primaryEnergySystems)],
])
const areaText = computed(() => {
  const above = info.value.aboveGroundArea, below = info.value.belowGroundArea
  if (above != null || below != null) return `地上 ${above != null ? n(above) : '—'} / 地下 ${below != null ? n(below) : '—'} ㎡`
  return area.value > 0 ? `${n(area.value)} ㎡（总建筑面积）` : '未填写'
})
const gridFactorText = computed(() => {
  const factor = info.value.gridEmissionFactor, year = info.value.gridEmissionFactorYear
  if (factor == null || factor === '') return '未填写'
  // 区域按项目所在省份反查，便于报告读者核对用的是哪张区域电网因子表
  const region = regionOfProvince(info.value.province)
  const prefix = region ? `${region}区域 · ` : ''
  return `${prefix}${n(factor, 4)} kgCO₂e/kWh${year == null || year === '' ? '' : `（${year} 年）`}`
})
const sumOf = (rows, pick) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0)
const stageTables = computed(() => {
  const [build, transport, construction, recycling] = records.value
  return [
    {
      title: '2.1 建材生产阶段',
      cols: ['材料名称', '类型', '用量（含计量单位）', '碳排放因子(kgCO₂e/单位)', '碳排放量(tCO₂e)', '市场价（元/单位）', '成交价（元/单位）', '总价（万元）', '回收因子(kgCO₂e/单位)', '回收系数(0–1)'],
      numericCols: [2, 3, 4, 5, 6, 7, 8, 9],
      rows: build.map(r => [r.materialName, r.type, `${n(r.quantity)} ${r.unit}`, n(r.emissionFactor, 6), n(r.emissionAmount), n(r.marketPrice), n(r.unitPrice), n(r.totalPrice), n(r.recyclingFactor), n(r.recyclingCoefficient)]),
      summary: ['汇总', '—', '—', '—', n(summary.value.build?.totalEmission), '—', '—', n(summary.value.build?.totalMaterialCost), '—', '—'],
      empty: '暂无建材记录，导入或新增建材清单后在此汇总。',
    },
    {
      title: '2.2 建材运输阶段',
      cols: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '排放因子(kgCO₂e/(t·km))', '碳排放量(tCO₂e)', '运输单价（元/km）', '运输总价（万元）'],
      numericCols: [2, 3, 5, 6, 7, 8],
      rows: transport.map(r => [r.vehicleName, r.transportedMaterial, n(r.transportQuantity), n(r.transportDistance), r.energyType, n(r.emissionFactor, 6), n(r.emissionAmount), n(r.transportUnitPrice), n(r.transportTotalPrice)]),
      summary: ['汇总', '—', n(sumOf(transport, r => r.transportQuantity)), '—', '—', '—', n(summary.value.transport?.totalEmission), '—', n(sumOf(transport, r => r.transportTotalPrice))],
      empty: '暂无运输记录，导入或新增运输清单后在此汇总。',
    },
    {
      title: '2.3 建造阶段',
      cols: ['机械名称', '台班数（台班）', '能源类型', '单位台班能耗（能源单位/台班）', '能源总耗（能源单位）', '排放因子(kgCO₂e/单位能耗)', '碳排放量(tCO₂e)', '台班单价（元）', '台班总价（万元）'],
      numericCols: [1, 3, 4, 5, 6, 7, 8],
      rows: construction.map(r => [`${r.machineryName}${r.standardSpecification ? ` ${r.standardSpecification}` : ''}`, n(r.shiftCount), r.energyType, `${n(r.energyPerShift)} ${r.energyUnit}`, `${n(r.totalEnergy)} ${r.energyUnit}`, n(r.emissionFactor, 6), n(r.emissionAmount / 1000), n(r.shiftUnitPrice), n(r.totalPrice)]),
      summary: ['汇总', n(summary.value.construction?.totalShiftCount), '—', '—', '—', '—', n((summary.value.construction?.totalEmission || 0) / 1000), '—', n(sumOf(construction, r => r.totalPrice))],
      empty: '暂无施工记录，新增台班后在此汇总。',
    },
    {
      title: '2.4 回收利用',
      cols: ['回收材料', '材料类别', '回收量', '回收因子(kgCO₂e/单位)', '回收系数(0–1)', '回收减碳量(tCO₂e)', '回收单价（元/单位）', '回收残值（万元）'],
      numericCols: [2, 3, 4, 5, 6, 7],
      rows: recycling.map(r => [r.materialName, r.materialType, `${n(r.recyclingQuantity)} ${r.unit}`, n(r.recyclingFactor, 6), n(r.recyclingCoefficient), n(r.reductionAmount), n(r.recyclingUnitPrice), n(r.residualValue)]),
      summary: ['汇总', '—', n(summary.value.recycling?.totalRecyclingQuantity), '—', '—', n(summary.value.recycling?.totalReduction), '—', n(summary.value.recycling?.estimatedResidualValue)],
      empty: '暂无回收记录，新增回收清单后在此汇总减碳量。',
    },
  ]
})
const netEmission = computed(() => Number(summary.value.emission?.netEmission) || 0)
const netCost = computed(() => Number(summary.value.cost?.netCostWanYuan) || 0)
const share = (part, total) => total === 0 ? '0.0' : n((part / total) * 100, 1)
const perArea = value => area.value > 0 ? n((value * 1000) / area.value, 2) : '—'
const stageSummaryRows = computed(() => {
  const emissions = summary.value.emission?.stages || [], costs = summary.value.cost?.costStages || []
  const labels = ['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段']
  const rows = labels.map((label, index) => {
    const emission = Number(emissions[index]?.emission) || 0
    const cost = Number(costs[index]?.costWanYuan) || 0
    return [label, n(emission), perArea(emission), n(cost), emission > 0 ? n((cost * 10000) / emission, 0) : '—', share(emission, netEmission.value), share(cost, netCost.value)]
  })
  rows.push(['汇总', n(netEmission.value), perArea(netEmission.value), n(netCost.value), n(summary.value.cost?.costPerEmissionYuanPerTCO2e, 0), '100', '100'])
  return rows
})
</script>
<template>
<section v-if="page==='版本与报告'" class="version-page">
  <div v-if="error" class="workspace-error" role="alert"><span>{{error}}</span><button type="button" aria-label="关闭错误" @click="clearError"><X :size="16"/></button></div>
  <div class="page-title">
    <div>
      <div class="eyebrow">版本管理 · {{projectName}} · {{periodText}}</div>
      <h1>版本与报告</h1>
      <p>保存核算数据快照、查看历史版本，并导出 Excel 明细或 PDF 报告。</p>
    </div>
    <div class="title-actions"><button class="primary-btn" type="submit" form="version-save" :disabled="busy"><Save :size="16"/>{{busy?'处理中…':'保存版本'}}</button></div>
  </div>
  <div class="version-layout">
    <div class="version-main">
      <article class="wcard">
        <header class="wcard-head"><div><h2>版本列表</h2><p>每次保存版本将记录当前核算数据快照。</p></div><span class="wcard-hint">{{versions.length}} 个版本</span></header>
        <div class="wcard-body">
          <form id="version-save" class="version-save" @submit.prevent="saveVersion">
            <div class="info-form">
              <label>版本名称<input v-model="versionName" maxlength="120" placeholder="留空使用默认版本名称"/></label>
              <label>变更说明<input v-model="changeNote" maxlength="2000" placeholder="本次核算变更说明（选填）"/></label>
            </div>
            <p class="version-save-hint">填写后点击右上角“保存版本”，将当前核算数据保存为不可变快照。</p>
          </form>
          <div class="table-wrap"><table class="wtable"><thead><tr><th>版本号</th><th>版本名称</th><th>保存时间</th><th>操作</th></tr></thead><tbody>
            <tr v-for="(v,index) in versions" :key="v.id">
              <td><b class="tabular-nums">v{{v.versionNumber}}</b></td>
              <td><b>{{v.name||'未命名版本'}}</b><span v-if="index===0" class="current-tag">当前版本</span><small v-if="v.changeNote" class="version-note">{{v.changeNote}}</small></td>
              <td><span class="tabular-nums">{{dateTime(v.createdAt)}}</span><small>{{v.createdBy}} 保存</small></td>
              <td><span class="admin-actions"><button class="mini-btn" type="button" :disabled="busy" @click="viewVersion(v)"><FileText :size="14"/>查看</button><button class="mini-btn" type="button" :disabled="busy" @click="renameVersion(v)"><PenLine :size="14"/>重命名</button><button class="mini-btn" type="button" :disabled="busy" @click="downloadVersion(v,'excel')">Excel</button><button class="mini-btn" type="button" :disabled="busy" @click="downloadVersion(v,'pdf')">PDF</button><button class="mini-btn reject" type="button" :disabled="busy" @click="deleteVersion(v)"><Trash2 :size="14"/>删除</button></span></td>
            </tr>
            <tr v-if="!versions.length"><td colspan="4" class="empty">暂无版本记录，填写版本名称后点击右上角“保存版本”生成第一个核算快照。</td></tr>
          </tbody></table></div>
        </div>
      </article>
      <article class="wcard version-logs">
        <header class="wcard-head"><div><h2>版本变更记录</h2><p>最近四次保存的关键变更说明。</p></div><span class="wcard-hint">按时间倒序</span></header>
        <div class="wcard-body">
          <ul v-if="recentVersions.length" class="version-timeline">
            <li v-for="v in recentVersions" :key="v.id"><b>v{{v.versionNumber}}</b><span>{{v.changeNote||'未填写变更说明'}}</span><small>{{dateTime(v.createdAt)}} · {{v.createdBy}}</small></li>
          </ul>
          <p v-else class="empty">暂无版本变更记录，保存版本后按时间倒序展示。</p>
        </div>
      </article>
    </div>
    <div class="version-side">
      <article class="wcard">
        <header class="wcard-head"><div><h2>报告导出</h2><p>导出内容基于当前版本的项目信息、排放与成本数据。</p></div></header>
        <div class="wcard-body">
          <div class="report-options">
            <div v-for="f in reportFormats" :key="f.format" class="report-option"><span class="report-icon"><component :is="f.icon" :size="20"/></span><div><b>{{f.label}}</b><small>{{f.hint}}</small></div><button :class="f.primary?'primary-btn':'outline-btn'" type="button" :disabled="busy" @click="downloadCurrent(f.format)"><Download :size="15"/>导出</button></div>
          </div>
          <div class="info-note"><Info :size="17"/><span>报告由服务器按当前已保存数据即时生成，下载后可直接打开。</span></div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>版本概况</h2><p>当前项目的版本与最近一次核算结果。</p></div></header>
        <div class="wcard-body">
          <div class="stat-list">
            <div><span>当前版本</span><b>{{latestVersion?'v'+latestVersion.versionNumber:'—'}}</b></div>
            <div><span>版本数量</span><b>{{versions.length}}</b></div>
            <div><span>最近保存</span><b>{{latestVersion?dateOnly(latestVersion.createdAt):'—'}}</b></div>
            <div><span>当前版本净排放</span><b>{{latestVersion?n(latestVersion.netEmission):'—'}} <small>tCO₂e</small></b></div>
          </div>
        </div>
      </article>
    </div>
  </div>
</section>

<section v-else-if="page==='导出报告'" class="report-page">
  <div v-if="error" class="workspace-error" role="alert"><span>{{error}}</span><button type="button" aria-label="关闭错误" @click="clearError"><X :size="16"/></button></div>
  <div class="page-title">
    <div><div class="eyebrow">报告中心 · {{projectName}} · {{periodText}}</div><h1>导出报告</h1>
      <p>汇总项目概况、四个阶段分项数据与数据汇总，点击右上角按报告模板生成 Word 报告书。</p></div>
    <div class="title-actions"><button class="outline-btn" type="button" :disabled="busy" @click="downloadCurrent('excel')"><Download :size="16"/>Excel 明细</button><button class="outline-btn" type="button" :disabled="busy" @click="downloadCurrent('pdf')"><Download :size="16"/>PDF 报告</button><button class="outline-btn" type="button" @click="emit('navigate','版本与报告')"><HistoryIcon :size="16"/>版本管理</button><button class="primary-btn" type="button" :disabled="busy" @click="downloadCurrent('word')"><FileDown :size="16"/>{{busy?'生成中…':'导出报告'}}</button></div>
  </div>
  <div class="report-main">
    <article class="wcard">
      <header class="wcard-head"><div><h2>报告封面信息</h2><p>可在此填写，保存后导出报告即使用这些内容；留空时报告显示【填写】。</p></div><div class="title-actions"><button class="outline-btn" type="button" :disabled="coverLoading||coverSaving" @click="loadCover">{{ coverLoading ? '读取中…' : '重新读取' }}</button><button class="primary-btn" type="button" :disabled="coverSaving" @click="saveCover"><Save :size="16"/>{{ coverSaving ? '保存中…' : '保存封面信息' }}</button></div></header>
      <div class="wcard-body">
        <div v-if="coverNotice" class="report-cover-notice" role="status">{{ coverNotice }}</div>
        <div class="report-cover">
          <label v-for="field in coverFields" :key="field.key">{{field.label}}<input v-model="cover[field.key]" :placeholder="field.placeholder" :maxlength="field.key==='reportNumber'?120:120"/></label>
        </div>
      </div>
    </article>
    <article class="wcard">
      <header class="wcard-head"><div><h2>项目概况</h2><p>项目基本信息与核算边界。</p></div></header>
      <div class="wcard-body"><div class="table-wrap"><table class="wtable report-kv"><tbody>
        <tr v-for="(row,index) in overviewRows" :key="index"><th>{{row[0]}}</th><td>{{row[1]}}</td><th>{{row[2]}}</th><td>{{row[3]}}</td></tr>
        <tr><th>电网排放因子及年份</th><td colspan="3">{{gridFactorText}}</td></tr>
      </tbody></table></div></div>
    </article>
    <article v-for="tbl in stageTables" :key="tbl.title" class="wcard">
      <header class="wcard-head"><div><h2>{{tbl.title}}</h2><p>分项明细数据，与阶段导入清单一致。</p></div><span class="wcard-hint">{{tbl.rows.length}} 行明细</span></header>
      <div class="wcard-body"><div class="table-wrap"><table class="wtable report-table">
        <thead><tr><th v-for="h in tbl.cols" :key="h">{{h}}</th></tr></thead>
        <tbody>
          <tr v-for="(r,ri) in tbl.rows" :key="ri"><td v-for="(c,ci) in r" :key="ci"><span :class="{ 'tabular-nums': tbl.numericCols?.includes(ci) }">{{c}}</span></td></tr>
          <tr v-if="!tbl.rows.length"><td :colspan="tbl.cols.length" class="empty">{{tbl.empty}}</td></tr>
          <tr class="stage-table-sum"><td v-for="(c,ci) in tbl.summary" :key="ci"><span :class="{ 'tabular-nums': tbl.numericCols?.includes(ci) }">{{c}}</span></td></tr>
        </tbody>
      </table></div></div>
    </article>
    <article class="wcard">
      <header class="wcard-head"><div><h2>数据汇总</h2><p>各阶段碳排放、成本与占比汇总。</p></div></header>
      <div class="wcard-body"><div class="table-wrap"><table class="wtable report-table">
        <thead><tr><th>阶段</th><th>碳排放总量(tCO₂e)</th><th>单位面积碳排放量(kgCO₂e/㎡)</th><th>成本(万元)</th><th>单位碳排放成本(元/tCO₂e)</th><th>碳排放占比(%)</th><th>成本占比(%)</th></tr></thead>
        <tbody><tr v-for="(r,ri) in stageSummaryRows" :key="ri"><td v-for="(c,ci) in r" :key="ci"><span :class="{ 'tabular-nums': ci > 0 }">{{c}}</span></td></tr></tbody>
      </table></div></div>
    </article>
  </div>
</section>

<div v-if="detail" class="modal-overlay" @click.self="detail=null"><section class="modal-card version-view" role="dialog" aria-modal="true" aria-label="版本快照详情">
  <header class="modal-head"><div><h2>版本 v{{detail.versionNumber}} · {{detail.name||'未命名版本'}}</h2><p>{{detail.project?.projectName||projectName}} · 保存于 {{dateTime(detail.savedAt)}}</p></div><button class="mini-btn" type="button" aria-label="关闭" @click="detail=null"><X :size="18"/></button></header>
  <div class="snapshot-grid">
    <div><small>净排放</small><b>{{n(detail.summary?.emission?.netEmission)}}</b><span>tCO₂e</span></div>
    <div><small>净成本</small><b>{{n(detail.summary?.cost?.netCostWanYuan)}}</b><span>万元</span></div>
    <div><small>单位面积排放</small><b>{{n(detail.summary?.emission?.unitAreaNetEmission,2)}}</b><span>kgCO₂e/㎡</span></div>
    <div><small>活动记录</small><b>{{detailRecordCount}}</b><span>条</span></div>
  </div>
  <div class="table-wrap snapshot-table"><table class="wtable"><thead><tr><th>阶段</th><th>排放 / 减碳（tCO₂e）</th><th>记录数</th></tr></thead><tbody>
    <tr><td>建材生产</td><td>{{n(detail.summary?.build?.totalEmission)}}</td><td>{{detail.buildMaterials?.length||0}}</td></tr>
    <tr><td>运输配送</td><td>{{n(detail.summary?.transport?.totalEmission)}}</td><td>{{detail.transportRecords?.length||0}}</td></tr>
    <tr><td>现场施工</td><td>{{n((detail.summary?.construction?.totalEmission||0)/1000)}}</td><td>{{detail.constructionRecords?.length||0}}</td></tr>
    <tr><td>回收减碳</td><td>−{{n(detail.summary?.recycling?.totalReduction)}}</td><td>{{detail.recyclingRecords?.length||0}}</td></tr>
  </tbody></table></div>
  <footer class="modal-actions"><button type="button" class="outline-btn" @click="detail=null">关闭</button><button type="button" class="primary-btn" :disabled="busy" @click="downloadVersion(detail,'excel')"><Download :size="16"/>下载该版本 Excel</button><button type="button" class="outline-btn" :disabled="busy" @click="downloadVersion(detail,'pdf')"><Download :size="16"/>下载该版本 PDF</button></footer>
</section></div>
</template>
<style scoped>
/* 保存版本表单嵌在版本列表卡片内，样式沿用全局 .info-form，仅压缩底部间距。 */
.version-save { margin-bottom: 12px; }
.version-save-hint { margin: 10px 0 0; color: #8998a9; font-size: 12.5px; line-height: 1.6; }
.version-logs > .wcard-body > .empty { flex: 1 1 auto; }
.version-note { display: block; margin: 5px 0 0; color: #8998a9; font-size: 12.5px; line-height: 1.6; }
/* 版本页操作列有五个按钮，允许在窄列内换行，避免被 overflow:hidden 截断。 */
.version-page .wtable .admin-actions { flex-wrap: wrap; }
.workspace-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; padding: 13px 16px; border: 1px solid #ae645e; border-radius: 8px; color: #ffd8cd; background: #3e262c; }
.workspace-error button { background: none; border: 0; color: inherit; }
/* 版本详情弹窗：与 WorkspaceContent 的 version-view 保持同一套外观。 */
.modal-overlay { position: fixed; inset: 0; background: #040c19b8; z-index: 100; display: flex; align-items: center; justify-content: center; }
.modal-head { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 22px; }
.modal-head h2 { margin: 0 0 8px; font-size: 21px; }
.modal-head p { color: #aebed2; margin: 0; line-height: 1.6; }
.modal-actions { display: flex; justify-content: flex-end; gap: 12px; margin-top: 24px; }
.version-view { width: min(820px, calc(100vw - 32px)); max-height: 88vh; overflow: auto; padding: 26px; background: #10243e; color: #e8eff7; border: 1px solid #29415f; border-radius: 14px; }
.version-view .modal-head { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.version-view .modal-head h2 { margin: 0 0 8px; font-size: 20px; }
.version-view .modal-head p { margin: 0; color: #aebed2; line-height: 1.6; }
.snapshot-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 18px; }
.snapshot-grid > div { background: #0a1c32; border: 1px solid #29415f; border-radius: 10px; padding: 14px 16px; }
.snapshot-grid small { display: block; color: #a9bccf; font-size: 12px; margin-bottom: 8px; }
.snapshot-grid b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
.snapshot-grid span { color: #9fb2c6; font-size: 12px; }
.snapshot-table { max-height: 300px; overflow: auto; }
.version-view .modal-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
</style>
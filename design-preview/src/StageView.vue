<script setup>
import { computed, ref, watch } from 'vue'
import { Plus, Upload, Download, Trash2, X, RefreshCw, Save, Check } from 'lucide-vue-next'
import { useWorkspace, number as n, stageNames } from './useWorkspace.js'
import { apiRequest } from './api.js'
import { defaultTransportDistance } from './transportDefaults.js'
import SearchableSelect from './SearchableSelect.vue'
import { machineCatalog, transportVehicles } from './data/referenceData.js'

/* 生命周期阶段页：结构照 proto-App.vue 的 stage-page，数据全部取自服务端 workspace。
   单位约定：阶段值 = 建材 build.totalEmission / 运输 transport.totalEmission /
   施工 construction.totalEmission ÷ 1000 / 回收 recycling.totalReduction。 */
const props = defineProps({
  page: { type: String, default: '' },
  project: { type: Object, default: null },
  workspace: { type: Object, default: null },
  refresh: { type: Function, default: () => {} },
})
const project = computed(() => ({ ...props.project, name: props.project?.projectName || props.project?.name || '未命名项目' }))
const { error, busy, summary, records, stages, deleteRecord, importFile, download, paths } = useWorkspace(props)

/* ---------------- 阶段定位与汇总 ---------------- */
const stageIndex = computed(() => Math.max(stageNames.indexOf(props.page), 0))
const stageName = computed(() => stageNames[stageIndex.value])
const stageRows = computed(() => records.value[stageIndex.value] || [])
const emptyHint = computed(() => stageIndex.value < 3 ? '，或导入 Excel 清单' : '，填写第一条回收记录')
const stageValue = computed(() => Number(stages.value[stageIndex.value]?.value) || 0)
const totalAbs = computed(() => stages.value.reduce((sum, s) => sum + Math.abs(Number(s.value) || 0), 0))
const shareText = computed(() => totalAbs.value > 0 ? `${n(Math.abs(stageValue.value) / totalAbs.value * 100, 1)}%` : '—')

const analysisTitles = ['主要材料碳排放排行', '运输记录碳排放趋势', '施工能源构成', '回收类别减排构成']
const importTitles = ['2.1 建材生产阶段', '2.2 建材运输阶段', '2.3 建造阶段', '2.4 回收利用']
const recycleColors = ['#a98ae8', '#61acdc', '#7ad0b6', '#fac379']

/* ---------------- 图表数据（建材 / 运输 / 施工 / 回收） ---------------- */
const barWidth = (value, max) => `${max > 0 ? Math.min(Math.abs(Number(value) || 0) / max * 100, 100).toFixed(2) : 0}%`

// 建材：主要材料排放排行（排放量 tCO₂e，降序前 6 项）
const materialRows = computed(() => stageRows.value
  .map(row => ({ name: row.materialName || '—', value: Math.abs(Number(row.emissionAmount) || 0) }))
  .sort((a, b) => b.value - a.value)
  .slice(0, 6))
const materialMax = computed(() => Math.max(...materialRows.value.map(row => row.value), 0))

// 运输：按运输方式汇总排放（tCO₂e），降序前 6 项画出趋势折线
function niceMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 1
  const base = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 4, 5, 10].find(item => value <= item * base) || 10
  return step * base
}
function shortName(value) {
  const text = String(value ?? '—')
  const cut = text.replace(/运输.*$/, '').trim() || text
  return cut.length > 8 ? `${cut.slice(0, 8)}…` : cut
}
const transportChart = computed(() => {
  /* 与「项目概览 · 运输碳排放」同源：按运输记录逐条取数、按排放降序，
     标签带上货物名称，避免同一车型多条记录被误认为重复。 */
  const list = stageRows.value
    .map((row, index) => {
      const vehicle = shortName(row.vehicleName || '未填写车辆')
      const material = String(row.transportedMaterial || '未填写货物')
      const label = material.length > 6 ? `${material.slice(0, 6)}…` : material
      return {
        name: `${vehicle} · ${material}`,
        short: `${vehicle}·${label}`,
        value: Math.abs(Number(row.emissionAmount) || 0),
        key: row.id ?? index,
      }
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 6)
  const count = list.length
  const yMax = niceMax(Math.max(...list.map(item => item.value), 0))
  const points = list.map((item, index) => ({
    ...item,
    x: count > 0 ? (index + 0.5) * (400 / count) : 200,
    y: 190 - (item.value / yMax) * 180
  }))
  const line = points.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  const last = points[points.length - 1]
  return {
    points,
    line,
    area: points.length > 1 ? `${line} ${last.x.toFixed(1)},190 ${points[0].x.toFixed(1)},190` : '',
    ticks: [1, 0.75, 0.5, 0.25, 0].map(rate => n(yMax * rate, 4))
  }
})

// 施工：能源构成（kgCO₂e ÷ 1000 → tCO₂e）
const energyRows = computed(() => {
  const grouped = new Map()
  for (const row of stageRows.value) {
    const key = row.energyType || '其他能源'
    grouped.set(key, (grouped.get(key) || 0) + (Number(row.emissionAmount) || 0) / 1000)
  }
  const list = [...grouped.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  const total = list.reduce((sum, item) => sum + item.value, 0)
  return list.map(item => ({ ...item, percent: total > 0 ? item.value / total * 100 : 0 }))
})
const energyMax = computed(() => Math.max(...energyRows.value.map(row => row.value), 0))

// 回收：类别减排构成（reductionAmount 为正数，表示减碳量）
const recycleRows = computed(() => {
  const grouped = new Map()
  for (const row of stageRows.value) {
    const key = row.materialType || '其他'
    grouped.set(key, (grouped.get(key) || 0) + Math.abs(Number(row.reductionAmount) || 0))
  }
  let list = [...grouped.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  if (list.length > 4) list = [...list.slice(0, 3), { name: '其他', value: list.slice(3).reduce((sum, item) => sum + item.value, 0) }]
  const total = list.reduce((sum, item) => sum + item.value, 0)
  return list.map((item, index) => ({ ...item, percent: total > 0 ? item.value / total * 100 : 0, color: recycleColors[index % recycleColors.length] }))
})
const recycleDonut = computed(() => {
  if (!recycleRows.value.length) return 'conic-gradient(#e3ebf3 0 100%)'
  let at = 0
  const stops = recycleRows.value.map(row => {
    const start = at
    at += row.percent
    return `${row.color} ${start.toFixed(2)}% ${at.toFixed(2)}%`
  })
  return `conic-gradient(${stops.join(',')})`
})

/* ---------------- 记录表列定义（与 WorkspaceContent 保持一致） ---------------- */
const columns = [
  ['材料名称', '类别', '用量（含计量单位）', '碳排放因子 (kgCO₂e/单位)', '碳排放量 (tCO₂e)', '市场价 (元/单位)', '成交价 (元/单位)', '总价 (万元)', '回收因子 (kgCO₂e/单位)', '回收系数 (0–1)'],
  ['车辆', '运输货物', '运输量 (t)', '运距 (km)', '能源类型', '碳排放因子 (kgCO₂e/(t·km))', '碳排放量 (tCO₂e)', '运输单价 (元/km)', '总价 (万元)'],
  ['机械名称', '台班数（台班）', '能源类型', '台班能耗 (能源单位/台班)', '能源总耗 (能源单位)', '碳排放量 (tCO₂e)', '台班单价 (元)', '总价 (万元)'],
  ['回收材料', '类别', '回收量（含计量单位）', '回收因子 (kgCO₂e/单位)', '回收系数 (0–1)', '减碳量 (tCO₂e)', '回收单价 (元/单位)', '残值 (万元)']
]
const stageColumns = computed(() => columns[stageIndex.value] || [])
function cells(stage, row) {
  return [
    [row.materialName || '—', row.type || '—', `${n(row.quantity)} ${row.unit || ''}`.trim(), n(row.emissionFactor, 6), n(row.emissionAmount), n(row.marketPrice), n(row.unitPrice), n(row.totalPrice), n(row.recyclingFactor, 6), n(row.recyclingCoefficient)],
    [row.vehicleName || '—', row.transportedMaterial || '—', n(row.transportQuantity), n(row.transportDistance), row.energyType || '—', n(row.emissionFactor, 6), n(row.emissionAmount), n(row.transportUnitPrice), n(row.transportTotalPrice)],
    [`${row.machineryName || '—'} ${row.standardSpecification || ''}`.trim(), n(row.shiftCount), row.energyType || '—', `${n(row.energyPerShift)} ${row.energyUnit || ''}`.trim(), `${n(row.totalEnergy)} ${row.energyUnit || ''}`.trim(), n((Number(row.emissionAmount) || 0) / 1000), n(row.shiftUnitPrice), n(row.totalPrice)],
    [row.materialName || '—', row.materialType || '—', `${n(row.recyclingQuantity)} ${row.unit || ''}`.trim(), n(row.recyclingFactor, 6), n(row.recyclingCoefficient), n(row.reductionAmount), n(row.recyclingUnitPrice), n(row.residualValue)]
  ][stage] || []
}
const numericCellIndexes = [[2, 3, 4, 5, 6, 7, 8, 9], [2, 3, 5, 6, 7, 8], [1, 3, 4, 5, 6, 7], [2, 3, 4, 5, 6, 7]]
const isNumericCell = (stage, index) => numericCellIndexes[stage]?.includes(index)

/* ---------------- 导入 / 导出 / 刷新 ---------------- */
const fileInput = ref(null), importStage = ref(0), importMessage = ref(''), loading = ref(false)
function pickImport() {
  importStage.value = stageIndex.value
  importMessage.value = ''
  fileInput.value?.click()
}
async function onImport(event) {
  const file = event.target.files?.[0]
  if (file) {
    const result = await importFile(importStage.value, file)
    if (result) {
      const parts = [`新增 ${result.imported ?? 0} 条`]
      if (Number(result.updated ?? 0) > 0) parts.push(`更新 ${result.updated} 条`)
      if (Number(result.skippedRows ?? 0) > 0) parts.push(`跳过 ${result.skippedRows} 条`)
      importMessage.value = `${parts.join('，')}${result.sheetName ? `（${result.sheetName}）` : ''}`
    }
  }
  event.target.value = ''
}
const exportList = () => download(`exports/${paths[stageIndex.value]}`, `${project.value.name}-${stageNames[stageIndex.value]}.xlsx`)
const clearError = () => { error.value = '' }
async function refreshData() {
  if (busy.value || loading.value) return
  loading.value = true
  error.value = ''
  try {
    await props.refresh?.()
    priceEdits.value = {}
  } catch (e) {
    error.value = e.message || '刷新失败，请重试'
  } finally {
    loading.value = false
  }
}
// 切换阶段时清掉上一个阶段的导入提示与未提交的草稿行。
watch(() => props.page, () => {
  importMessage.value = ''
  cancelDrafts()
  priceEdits.value = {}
  priceHint.value = ''
  clearTimeout(priceHintTimer)
  // 建材阶段的材料名称依赖项目级因子库，进页就先拉一次（失败会降级成纯文本输入）
  if (stageIndex.value === 0) loadBuildFactors()
})

/* ---------------- 草稿行录入（替代弹窗与单行内联表单） ----------------
   点一次「新增记录」就在表尾追加一行空白草稿，可以连续点出多行；
   所有行一起填完后再点「保存全部」，逐条串行 POST 到当前阶段的记录接口。
   回收阶段（stageIndex === 3）由建材记录联动生成，不提供新增。 */
/* 记录表分页：默认每页 20 行，可切 50/100 */
const tablePage = ref(1)
const tablePageSize = ref(20)
const TABLE_PAGE_SIZES = [20, 50, 100]
const tablePageCount = computed(() => Math.max(1, Math.ceil(stageRows.value.length / tablePageSize.value)))
const pagedRows = computed(() => {
  const start = (tablePage.value - 1) * tablePageSize.value
  return stageRows.value.slice(start, start + tablePageSize.value)
})
const tableRangeText = computed(() => {
  const total = stageRows.value.length
  if (!total) return ''
  const start = (tablePage.value - 1) * tablePageSize.value + 1
  const end = Math.min(tablePage.value * tablePageSize.value, total)
  return `第 ${start}–${end} 条 / 共 ${total} 条`
})
const tablePageButtons = computed(() => {
  const last = tablePageCount.value
  const current = tablePage.value
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const numbers = new Set([1, last, current, current - 1, current + 1])
  const list = [...numbers].filter(n => n >= 1 && n <= last).sort((a, b) => a - b)
  const result = []
  list.forEach((n, i) => {
    if (i > 0 && n - list[i - 1] > 1) result.push(`gap-${n}`)
    result.push(n)
  })
  return result
})
function goTablePage(target) {
  tablePage.value = Math.min(Math.max(1, target), tablePageCount.value)
}
function changeTablePageSize(event) {
  tablePageSize.value = Number(event.target.value)
  tablePage.value = 1
}
/* 切换阶段或记录数变化后，页码越界时回到最后一页 */
watch([stageIndex, () => stageRows.value.length], () => {
  if (tablePage.value > tablePageCount.value) tablePage.value = tablePageCount.value
  if (stageRows.value.length <= tablePageSize.value) tablePage.value = 1
})
/* 翻页/切换每页条数时丢弃未提交的价格输入，避免旧页面的编辑值串到新页面 */
watch([tablePage, tablePageSize], () => { priceEdits.value = {} })

/* 草稿行数组：每项 = { key, form, distanceTouched, invalid }
   key 用于 :key 与聚焦定位；distanceTouched / invalid 是「这一行」的状态，不跨行共享。 */
const drafts = ref([])
const inlineSaving = ref(false)
const inlineError = ref('')
const inlineMessage = ref('')
/* 已有记录价格列的行内编辑状态：key = 阶段:记录 id:字段 */
const priceEdits = ref({})
const priceHint = ref('')
let priceHintTimer = 0
const tableEl = ref(null)
const transportStandards = ref([])
const machineryStandards = ref([])
let draftSeq = 0
let standardsLoading = ''
let messageTimer = 0
const BUILD_TYPES = ['金属', '水泥及砂浆', '砌体', '保温材料', '玻璃', '其他']
const RECYCLING_TYPES = ['金属', '保温材料', '玻璃', '其他']
/* 运输货物直接从已录入的建材清单里选，不混入标准附录条目 */
const buildMaterialNames = computed(() => [...new Set((records.value[0] || []).map(row => row.materialName).filter(Boolean))])
// 仅用于行内预览：施工能源的排放因子（实际数值以服务端核算为准）
const ENERGY_PREVIEW_FACTOR = { 柴油: 2.63, 汽油: 2.34, 电力: 0.581 }

/* 每个阶段的空白草稿：字段、默认值与单位沿用原先的单行内联表单 */
function blankForm(stage) {
  if (stage === 0) return { materialName: '', type: '金属', unit: 't', quantity: '', emissionFactor: '', marketPrice: '', unitPrice: '', recyclingFactor: '', recyclingCoefficient: '' }
  if (stage === 1) return { vehicleName: '', standardNo: '', transportedMaterial: '', transportQuantity: '', transportDistance: String(defaultTransportDistance('')), transportUnitPrice: '' }
  if (stage === 2) return { machineryName: '', standardMachineryNo: '', shiftCount: '', shiftUnitPrice: '' }
  return { materialName: '', materialType: '金属', unit: 't', recyclingQuantity: '', recyclingFactor: '', recyclingCoefficient: '0.8', recyclingUnitPrice: '' }
}
async function loadStandards(stage) {
  const endpoint = stage === 1 ? '/standards/transport-factors' : stage === 2 ? '/standards/construction-machinery' : ''
  if (!endpoint) return
  const target = stage === 1 ? transportStandards : machineryStandards
  if (target.value.length || standardsLoading === endpoint) return
  standardsLoading = endpoint
  try {
    target.value = await apiRequest(endpoint)
  } catch (e) {
    inlineError.value = e.message || '标准库加载失败，请重试'
  } finally {
    standardsLoading = ''
  }
}
/* ---------------- 标准库可搜索下拉 ----------------
   建材：GET /projects/:id/build-factors（项目级建材因子库，只取名称/类别/单位/因子）。
   车辆与机械：前端 referenceData.js（与 /standards 目录条目一一对应），
   选中后仍按名称回查标准库拿 standardNo，提交给服务端的载荷与自动带出口径都不变。 */
const buildFactors = ref([])
const buildFactorLoading = ref(false)
const buildFactorFailure = ref('')
let buildFactorLoadedFor = null
const buildFactorOptions = computed(() => buildFactors.value
  .filter(factor => String(factor?.name ?? '').trim())
  .map(factor => ({
    value: String(factor.name),
    label: String(factor.name),
    hint: [factor.category, factor.materialUnit ? `单位 ${factor.materialUnit}` : ''].filter(Boolean).join(' · '),
    factor,
  })))
const buildFactorEmptyText = computed(() => buildFactorFailure.value ? '标准材料库未加载，可直接输入' : '无匹配项，可直接输入')

async function loadBuildFactors(force = false) {
  const projectId = props.project?.id
  if (!projectId || buildFactorLoading.value) return
  if (!force && buildFactorLoadedFor === projectId && buildFactors.value.length) return
  buildFactorLoading.value = true
  try {
    const list = await apiRequest(`/projects/${projectId}/build-factors`)
    buildFactors.value = Array.isArray(list) ? list : []
    buildFactorLoadedFor = projectId
    buildFactorFailure.value = ''
  } catch (e) {
    // 因子库拉取失败时降级为纯文本输入，不阻塞新增记录
    buildFactors.value = []
    buildFactorLoadedFor = null
    buildFactorFailure.value = e.message || '标准材料库加载失败'
  } finally {
    buildFactorLoading.value = false
  }
}

/* 首次进入建材阶段与项目切换时都要重新取该项目的因子库（成功后才复用缓存） */
watch(() => props.project?.id, projectId => {
  buildFactors.value = []
  buildFactorLoadedFor = null
  buildFactorFailure.value = ''
  if (projectId && stageIndex.value === 0) loadBuildFactors()
}, { immediate: true })

const machineDisplayOf = machine => `${machine?.name ?? ''} ${machine?.spec ?? ''}`.trim()
const transportVehicleOptions = computed(() => transportVehicles.map(vehicle => ({
  value: vehicle.name,
  label: vehicle.name,
  hint: `因子 ${vehicle.factor}`,
})))
const constructionMachineOptions = computed(() => machineCatalog.map(machine => ({
  value: machineDisplayOf(machine),
  label: machine.name,
  hint: machine.spec || machine.specType || '',
  // 机械名称重名多：把规格并入搜索词，输入「1m³」也能定位到具体台班条目
  keywords: machine.spec || '',
})))
const transportStandardByName = name => transportStandards.value.find(item => item.name === String(name ?? '').trim()) || null
const machineryStandardByDisplay = display => machineryStandards.value.find(item => machineDisplayOf(item) === String(display ?? '').trim()) || null

/* 建材：选中标准材料后带出类别/单位/因子/回收因子/回收系数；手动改名不会清掉已填内容（视为自定义材料）。 */
function applyBuildFactor(draft, option) {
  const factor = option?.factor
  if (!factor) return
  draft.form.materialName = String(factor.name ?? '')
  draft.form.type = factor.category || draft.form.type
  draft.form.unit = factor.materialUnit || draft.form.unit
  draft.form.emissionFactor = factor.emissionFactor == null ? '' : String(factor.emissionFactor)
  draft.form.recyclingFactor = factor.recyclingFactor == null ? '' : String(factor.recyclingFactor)
  draft.form.recyclingCoefficient = factor.recyclingCoefficient == null ? '' : String(factor.recyclingCoefficient)
  draft.invalid = false
}

/* 车辆：输入框里是车辆名称，standardNo 才是提交给服务端的标准编号；
   文本被改成非标准名称时清掉编号，让校验提示重新选择。 */
function updateTransportVehicleText(draft, text) {
  draft.form.vehicleName = text
  const standard = transportStandardByName(text)
  draft.form.standardNo = standard ? String(standard.standardNo) : ''
}
async function applyTransportVehicle(draft, option) {
  if (!option) return
  draft.form.vehicleName = option.value
  draft.invalid = false
  if (!transportStandards.value.length) await loadStandards(1)
  const standard = transportStandardByName(option.value)
  draft.form.standardNo = standard ? String(standard.standardNo) : ''
}

/* 机械：显示文本为「名称 规格」，standardMachineryNo 仍用于带出台班能耗与能源类型。 */
function updateConstructionMachineText(draft, text) {
  draft.form.machineryName = text
  const machine = machineryStandardByDisplay(text)
  draft.form.standardMachineryNo = machine ? String(machine.standardNo) : ''
}
async function applyConstructionMachine(draft, option) {
  if (!option) return
  draft.form.machineryName = option.value
  draft.invalid = false
  if (!machineryStandards.value.length) await loadStandards(2)
  const machine = machineryStandardByDisplay(option.value)
  draft.form.standardMachineryNo = machine ? String(machine.standardNo) : ''
}

/* 类别下拉的选项：服务端因子类别（如 混凝土/土壤）不在固定列表里时补一个当前值，避免选择框显示为空 */
function materialTypeOptions(type) {
  return type && !BUILD_TYPES.includes(type) ? [type, ...BUILD_TYPES] : BUILD_TYPES
}

function addDraft() {
  if (inlineSaving.value) return
  const stage = stageIndex.value
  if (stage === 3) return
  inlineMessage.value = ''
  inlineError.value = ''
  draftSeq += 1
  const draft = { key: draftSeq, form: blankForm(stage), distanceTouched: false, invalid: false }
  drafts.value.push(draft)
  // 不自动聚焦、不滚动页面：保持当前视野，用户自己点这一行填写
  if (stage === 0) loadBuildFactors()
  else loadStandards(stage)
}
function removeDraft(draft) {
  if (inlineSaving.value) return
  drafts.value = drafts.value.filter(item => item !== draft)
  if (!drafts.value.length) inlineError.value = ''
}
function cancelDrafts() {
  if (inlineSaving.value) return
  drafts.value = []
  inlineError.value = ''
}
function flashMessage(text) {
  clearTimeout(messageTimer)
  inlineMessage.value = text
  messageTimer = setTimeout(() => { inlineMessage.value = '' }, 3200)
}
/* 完全空白的行（只剩预置默认值）算没填，保存时忽略 */
const hasText = value => String(value ?? '').trim() !== ''
function isDraftEmpty(draft) {
  const form = draft.form
  const stage = stageIndex.value
  if (stage === 0) return !hasText(form.materialName) && !hasText(form.quantity) && !hasText(form.emissionFactor) && !hasText(form.marketPrice) && !hasText(form.unitPrice) && !hasText(form.recyclingFactor) && !hasText(form.recyclingCoefficient)
  if (stage === 1) return !hasText(form.vehicleName) && !hasText(form.standardNo) && !hasText(form.transportedMaterial) && !hasText(form.transportQuantity) && !hasText(form.transportUnitPrice) && !(draft.distanceTouched && hasText(form.transportDistance))
  if (stage === 2) return !hasText(form.machineryName) && !hasText(form.standardMachineryNo) && !hasText(form.shiftCount) && !hasText(form.shiftUnitPrice)
  return !hasText(form.materialName) && !hasText(form.recyclingQuantity) && !hasText(form.recyclingFactor) && !hasText(form.recyclingUnitPrice)
}
const transportStandardOf = draft => transportStandards.value.find(item => String(item.standardNo) === String(draft.form.standardNo)) || null
const machineOf = draft => machineryStandards.value.find(item => String(item.standardNo) === String(draft.form.standardMachineryNo)) || null
const machineEnergyTypeOf = draft => machineOf(draft)?.availableEnergyTypes?.[0] || ''
function machineEnergyPerShiftOf(draft) {
  const machine = machineOf(draft)
  return machine ? Number(machine.energyConsumption?.[machineEnergyTypeOf(draft)]) || 0 : 0
}
const energyUnitOf = draft => machineEnergyTypeOf(draft) === '电力' ? 'kWh' : 'kg'
/* 运距默认值来自 GB/T 51366-2019 表 E.0.1：混凝土 40km、其他建材 500km；
   这一行手动改过运距之后，就不再被运输货物名称覆盖。 */
function autoFillDistance(draft, event) {
  if (draft.distanceTouched) return
  // 事件里的 DOM 值比 v-model 写回更早，直接读控件值，避免慢一个字符
  const name = event?.target?.value ?? draft.form.transportedMaterial
  draft.form.transportDistance = String(defaultTransportDistance(name))
}
function markDistanceTouched(draft) {
  draft.distanceTouched = true
}
// 每行的实时预览：排放量与金额都按服务端口径估算
function previewOf(draft) {
  const form = draft.form
  const stage = stageIndex.value
  if (stage === 0) {
    const emission = (Number(form.quantity) || 0) * (Number(form.emissionFactor) || 0) / 1000
    return { emission, total: (Number(form.quantity) || 0) * (Number(form.unitPrice) || 0) / 10000, energy: 0 }
  }
  if (stage === 1) {
    const factor = Number(transportStandardOf(draft)?.emissionFactorKgPerTonneKm) || 0
    const emission = (Number(form.transportQuantity) || 0) * (Number(form.transportDistance) || 0) * factor / 1000
    const total = (Number(form.transportQuantity) || 0) * (Number(form.transportDistance) || 0) * (Number(form.transportUnitPrice) || 0) / 10000
    return { emission, total, energy: 0 }
  }
  if (stage === 2) {
    const energy = machineEnergyPerShiftOf(draft) * (Number(form.shiftCount) || 0)
    const factor = ENERGY_PREVIEW_FACTOR[machineEnergyTypeOf(draft)] || 0
    return { emission: energy * factor / 1000, total: (Number(form.shiftCount) || 0) * (Number(form.shiftUnitPrice) || 0) / 10000, energy }
  }
  const quantity = Number(form.recyclingQuantity) || 0
  const coefficient = Number(form.recyclingCoefficient) || 0
  return {
    emission: quantity * (Number(form.recyclingFactor) || 0) * coefficient / 1000,
    total: quantity * (Number(form.recyclingUnitPrice) || 0) / 10000,
    energy: 0,
  }
}

function validateDraft(draft) {
  const form = draft.form
  const stage = stageIndex.value
  if (stage === 0) {
    if (!String(form.materialName || '').trim()) return '请填写材料名称'
    if (!(Number(form.quantity) > 0)) return '用量必须大于 0'
    if (!(Number(form.emissionFactor) >= 0) || form.emissionFactor === '') return '请填写碳排放因子（不小于 0）'
    if (!(Number(form.unitPrice) > 0)) return '成交价必须大于 0'
    return ''
  }
  if (stage === 1) {
    if (!form.standardNo) return '请选择标准运输方式'
    if (!String(form.transportedMaterial || '').trim()) return '请填写运输货物'
    if (!(Number(form.transportQuantity) > 0)) return '运输量必须大于 0'
    if (!(Number(form.transportDistance) > 0)) return '运距必须大于 0'
    if (!(Number(form.transportUnitPrice) >= 0) || form.transportUnitPrice === '') return '请填写运输单价（不小于 0）'
    return ''
  }
  if (stage === 2) {
    if (!form.standardMachineryNo) return '请选择标准机械'
    const shifts = Number(form.shiftCount)
    if (!(shifts >= 1) || !Number.isInteger(shifts)) return '台班数必须是大于 0 的整数'
    if (!(Number(form.shiftUnitPrice) >= 0) || form.shiftUnitPrice === '') return '请填写台班单价（不小于 0）'
    return ''
  }
  if (!String(form.materialName || '').trim()) return '请填写回收材料名称'
  if (!RECYCLING_TYPES.includes(form.materialType)) return '请选择回收材料类别'
  if (!(Number(form.recyclingQuantity) > 0)) return '回收量必须大于 0'
  if (!(Number(form.recyclingFactor) >= 0) || form.recyclingFactor === '') return '请填写回收因子（不小于 0）'
  const coefficient = Number(form.recyclingCoefficient)
  if (!(coefficient >= 0 && coefficient <= 1)) return '回收系数应在 0–1 之间'
  if (!(Number(form.recyclingUnitPrice) >= 0) || form.recyclingUnitPrice === '') return '请填写回收单价（不小于 0）'
  return ''
}

function payloadOf(draft) {
  const form = draft.form
  const stage = stageIndex.value
  if (stage === 0) {
    return {
      materialName: form.materialName.trim(), type: form.type, unit: form.unit || 't',
      quantity: Number(form.quantity), emissionFactor: Number(form.emissionFactor),
      marketPrice: form.marketPrice === '' ? null : Number(form.marketPrice),
      unitPrice: Number(form.unitPrice),
      recyclingFactor: form.recyclingFactor === '' ? 0 : Number(form.recyclingFactor),
      recyclingCoefficient: form.recyclingCoefficient === '' ? 0 : Number(form.recyclingCoefficient),
      dataSource: '行内录入',
    }
  }
  if (stage === 1) {
    return {
      standardNo: Number(form.standardNo), transportedMaterial: form.transportedMaterial.trim(),
      transportQuantity: Number(form.transportQuantity), transportDistance: Number(form.transportDistance),
      transportUnitPrice: Number(form.transportUnitPrice), dataSource: '行内录入',
    }
  }
  if (stage === 2) {
    return {
      standardMachineryNo: Number(form.standardMachineryNo), shiftCount: Number(form.shiftCount),
      shiftUnitPrice: Number(form.shiftUnitPrice), dataSource: '行内录入',
    }
  }
  return {
    materialName: form.materialName.trim(), materialType: form.materialType, unit: form.unit || 't',
    recyclingQuantity: Number(form.recyclingQuantity), recyclingFactor: Number(form.recyclingFactor),
    recyclingCoefficient: Number(form.recyclingCoefficient), recyclingUnitPrice: Number(form.recyclingUnitPrice),
    dataSource: '行内录入',
  }
}

/* 保存全部：先整体校验（有一行不合格就一条都不提交），再逐条串行 POST。
   失败的草稿行原样保留，成功的与空白行清掉。 */
async function saveAll() {
  if (inlineSaving.value) return
  const stage = stageIndex.value
  const projectId = props.project?.id
  if (!projectId) { inlineError.value = '缺少项目信息，无法保存'; return }
  const pending = drafts.value
    .map((draft, index) => ({ draft, index }))
    .filter(item => !isDraftEmpty(item.draft))
  if (!pending.length) { inlineError.value = '请先填写至少一行内容，再点「保存全部」'; return }
  inlineError.value = ''
  const problems = []
  for (const item of pending) {
    item.draft.invalid = false
    const message = validateDraft(item.draft)
    if (message) {
      item.draft.invalid = true
      problems.push(`第 ${item.index + 1} 行：${message}`)
    }
  }
  if (problems.length) { inlineError.value = problems.join('；'); return }
  inlineSaving.value = true
  const failed = []
  let created = 0
  try {
    for (const item of pending) {
      try {
        await apiRequest(`/projects/${projectId}/${paths[stage]}`, { method: 'POST', body: payloadOf(item.draft) })
        created += 1
      } catch (e) {
        item.draft.invalid = true
        failed.push({ item, message: e.message || '保存失败，请重试' })
      }
    }
  } finally {
    inlineSaving.value = false
  }
  drafts.value = failed.map(entry => entry.item.draft)
  try {
    await props.refresh?.()
  } catch {
    // 数据刷新失败不覆盖保存结果，用户可手动点「刷新数据」
  }
  if (created > 0) flashMessage(`已新增 ${created} 条记录`)
  if (failed.length) {
    const detail = failed.map(entry => `第 ${entry.item.index + 1} 行：${entry.message}`).join('；')
    inlineError.value = created > 0 ? `另有 ${failed.length} 行保存失败（${detail}），已保留在表格里` : `保存失败（${detail}）`
  }
}

/* ---------------- 已有记录的价格行内编辑 ----------------
   价格列在表格里直接改：失焦（change）或回车时校验并 PATCH 保存；
   保存成功后重新拉取本阶段数据，服务端重算的总价/残值随表格一起更新。
   新增记录的多行草稿仍走原来的「保存全部」，两套状态互不干扰。 */
const PRICE_EDITORS = [
  {
    5: { field: 'marketPrice', label: '市场价', rule: 'nonNegative', nullable: true, placeholder: '选填' },
    6: { field: 'unitPrice', label: '成交价', rule: 'positive', nullable: false, placeholder: '必填' },
  },
  { 7: { field: 'transportUnitPrice', label: '运输单价', rule: 'nonNegative', nullable: false, placeholder: '必填' } },
  { 6: { field: 'shiftUnitPrice', label: '台班单价', rule: 'nonNegative', nullable: false, placeholder: '必填' } },
  { 6: { field: 'recyclingUnitPrice', label: '回收单价', rule: 'nonNegative', nullable: false, placeholder: '必填' } },
]
const priceEditorOf = (stage, index) => PRICE_EDITORS[stage]?.[index] || null
const priceStateKey = (stage, row, field) => `${stage}:${row.id}:${field}`
const priceTextOf = value => value == null || value === '' ? '' : String(value)
function priceStateOf(row, index) {
  const editor = priceEditorOf(stageIndex.value, index)
  return editor ? priceEdits.value[priceStateKey(stageIndex.value, row, editor.field)] || null : null
}
function priceValueOf(row, index) {
  const editor = priceEditorOf(stageIndex.value, index)
  if (!editor) return ''
  const state = priceEdits.value[priceStateKey(stageIndex.value, row, editor.field)]
  return state ? state.value : priceTextOf(row[editor.field])
}
const priceSavingOf = (row, index) => priceStateOf(row, index)?.saving === true
const priceInvalidOf = (row, index) => priceStateOf(row, index)?.invalid === true
function flashPriceHint(text) {
  clearTimeout(priceHintTimer)
  priceHint.value = text
  priceHintTimer = setTimeout(() => { priceHint.value = '' }, 2400)
}
function onPriceInput(row, index, event) {
  const editor = priceEditorOf(stageIndex.value, index)
  if (!editor) return
  const key = priceStateKey(stageIndex.value, row, editor.field)
  const state = priceEdits.value[key]
  if (state) {
    state.value = event.target.value
    state.invalid = false
    return
  }
  priceEdits.value[key] = { value: event.target.value, saving: false, invalid: false, pending: false, submittingValue: '' }
}
/* Esc 放弃本次输入，恢复服务端值（不发请求） */
function resetPrice(row, index) {
  const editor = priceEditorOf(stageIndex.value, index)
  if (!editor) return
  const key = priceStateKey(stageIndex.value, row, editor.field)
  if (priceEdits.value[key]?.saving) return
  delete priceEdits.value[key]
}
/* 校验或请求失败：把输入框还原成旧值，并沿用现有的 inline-error 条提示原因 */
function rejectPrice(key, editor, original, message) {
  const state = priceEdits.value[key]
  if (state) {
    state.value = priceTextOf(original)
    state.invalid = true
    state.saving = false
    state.pending = false
    setTimeout(() => {
      const current = priceEdits.value[key]
      if (current && !current.saving) current.invalid = false
    }, 2400)
  }
  inlineError.value = `${message}，已还原原值`
}
function priceFailureText(error) {
  const message = String(error?.message || '').trim()
  if (!message || /failed to fetch|networkerror|load failed|network request failed/i.test(message)) {
    return '网络异常，请检查连接后重试'
  }
  return message
}
async function commitPrice(row, index) {
  const stage = stageIndex.value
  const editor = priceEditorOf(stage, index)
  if (!editor || row.id == null) return
  const key = priceStateKey(stage, row, editor.field)
  const state = priceEdits.value[key]
  if (!state) return
  if (state.saving) {
    // 保存中再次触发：值变了就记下来，等当前请求结束后以最后一次为准
    if (String(state.value ?? '').trim() !== state.submittingValue) state.pending = true
    return
  }
  const projectId = props.project?.id
  if (!projectId) { inlineError.value = '缺少项目信息，无法保存价格'; return }
  const target = stageRows.value.find(item => item.id === row.id) || row
  const original = target[editor.field]
  const originalText = priceTextOf(original)
  const raw = String(state.value ?? '').trim()
  // 值没变化（含小数写法/首尾空格不同）就不发请求，直接恢复服务端展示
  if (raw === originalText || (raw !== '' && original != null && Number(raw) === Number(original))) {
    delete priceEdits.value[key]
    return
  }
  let value = null
  if (raw === '') {
    if (!editor.nullable) { rejectPrice(key, editor, original, `${editor.label}不能为空`); return }
  } else {
    const parsed = Number(raw)
    const valid = Number.isFinite(parsed) && (editor.rule === 'positive' ? parsed > 0 : parsed >= 0)
    if (!valid) {
      rejectPrice(key, editor, original, editor.rule === 'positive' ? `${editor.label}必须大于 0` : `${editor.label}不能小于 0`)
      return
    }
    value = parsed
  }
  state.saving = true
  state.invalid = false
  state.submittingValue = raw
  inlineError.value = ''
  try {
    await apiRequest(`/projects/${projectId}/${paths[stage]}/${target.id}`, {
      method: 'PATCH',
      body: { [editor.field]: value },
    })
  } catch (error) {
    rejectPrice(key, editor, original, `${editor.label}保存失败：${priceFailureText(error)}`)
    return
  }
  let refreshed = true
  try {
    await props.refresh?.()
  } catch {
    // 刷新失败不掩盖「已保存」：保留刚提交的值，用户可手动点「刷新数据」
    refreshed = false
  }
  const pending = state.pending === true
  state.saving = false
  state.pending = false
  if (refreshed && !pending) {
    delete priceEdits.value[key]
  } else if (!pending) {
    // 只有「刷新失败」时才需要保留刚提交的值；有待提交的新值时不能覆盖用户后输入的内容
    state.value = priceTextOf(value)
  }
  flashPriceHint(`已保存 · ${editor.label}`)
  if (pending) {
    // 后一次输入覆盖前一次：用最新值再提交一遍
    const latest = stageRows.value.find(item => item.id === target.id) || target
    if (stage === stageIndex.value) await commitPrice(latest, index)
  }
}
</script>

<template>
<section class="stage-page">
  <input ref="fileInput" type="file" accept=".xlsx,.xls" hidden @change="onImport"/>
  <div v-if="error" class="workspace-error" role="alert">{{ error }}<button type="button" aria-label="关闭错误" @click="clearError"><X :size="16"/></button></div>
  <div v-if="importMessage" class="workspace-success" role="status">{{ importMessage }}</div>
  <div v-if="inlineMessage" class="workspace-success" role="status">{{ inlineMessage }}</div>
  <div v-if="inlineError" class="workspace-error inline-error" role="alert"><span>{{ inlineError }}</span><button type="button" aria-label="关闭错误" @click="inlineError=''"><X :size="16"/></button></div>

  <div class="page-title">
    <div>
      <div class="eyebrow">生命周期阶段 · {{ project.name }}</div>
      <h1>{{ page }}</h1>
    </div>
    <div class="title-actions">
      <button class="outline-btn" type="button" :disabled="busy || loading" @click="refreshData"><RefreshCw :size="16"/>{{ loading ? '刷新中…' : '刷新数据' }}</button>
            <!-- 回收阶段的数据由建材记录自动联动生成，不提供手工新增 -->
      <template v-if="stageIndex !== 3">
        <button v-if="drafts.length" class="outline-btn" type="button" :disabled="busy || inlineSaving" @click="addDraft"><Plus :size="16"/>新增记录</button>
        <button v-else class="primary-btn" type="button" :disabled="busy" @click="addDraft"><Plus :size="17"/>新增记录</button>
        
      </template>
    </div>
  </div>

  <div class="stage-summary stage-summary-strip">
    <div class="stage-summary-main">
      <small>{{ stageIndex === 3 ? '阶段减碳量' : '阶段汇总碳排放' }}</small>
      <b>{{ n(stageValue) }} <i>tCO₂e</i></b>
    </div>
    <div class="stage-summary-metric"><small>占项目总碳排放</small><b>{{ shareText }}</b></div>
    <div class="stage-summary-metric"><small>本阶段记录</small><b>{{ n(stageRows.length, 0) }} <i>条</i></b></div>
  </div>

  <div class="stage-detail-grid">
    <article class="stage-card">
      <header class="stage-analysis-head">
        <div class="stage-head-main"><h2>{{ analysisTitles[stageIndex] }}</h2></div>
        <div v-if="stageIndex === 0" class="stage-head-side">
          <a class="price-guide-link stage-price-link" href="https://www.zjzj.net/index?m=index" target="_blank" rel="noopener noreferrer">市场指导价格</a>
        </div>
        <div v-if="stageIndex === 0" class="stage-head-tail" aria-hidden="true"></div>
      </header>

      <div v-if="stageIndex === 0" class="stage-bars">
        <p v-if="!materialRows.length" class="stage-empty">暂无建材记录，新增材料后生成碳排放排行。</p>
        <div v-for="(row, index) in materialRows" :key="row.name + index" class="stage-bar-row">
          <span>{{ row.name }}</span>
          <div class="bar-track"><i :style="{ width: barWidth(row.value, materialMax) }"></i></div>
          <b>{{ n(row.value) }} <small>tCO₂e</small></b>
        </div>
      </div>

      <div v-else-if="stageIndex === 1" class="stage-line-chart">
        <div class="slc-y"><span v-for="(tick, index) in transportChart.ticks" :key="index">{{ tick }}</span></div>
        <div class="slc-area">
          <div class="slc-grid"><i></i><i></i><i></i><i></i><i></i></div>
          <svg v-if="transportChart.points.length" viewBox="0 0 400 200" preserveAspectRatio="none" aria-label="各运输方式碳排放趋势">
            <polygon v-if="transportChart.area" :points="transportChart.area" fill="#4ad6b0" fill-opacity="0.10"/>
            <polyline v-if="transportChart.points.length > 1" :points="transportChart.line" fill="none" stroke="#4ad6b0" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
          </svg>
          <p v-else class="stage-empty">暂无运输记录，新增运输记录后生成趋势图。</p>
          <template v-if="transportChart.points.length">
            <!-- 标记点用 HTML 绘制：SVG 横向拉伸会把 circle 压成椭圆，这里按同一百分比坐标叠加正圆 -->
            <div class="slc-dots" aria-hidden="true">
              <i v-for="point in transportChart.points" :key="'dot-' + point.name" :style="{ left: (point.x / 4).toFixed(2) + '%', top: (point.y / 2).toFixed(2) + '%' }"></i>
            </div>
            <div class="slc-tags">
              <span v-for="point in transportChart.points" :key="'tag-' + point.name" :style="{ left: (point.x / 4).toFixed(2) + '%', top: (point.y / 2).toFixed(2) + '%' }">{{ n(point.value, 2) }}</span>
            </div>
          </template>
          <div class="slc-x">
            <span v-for="point in transportChart.points" :key="'label-' + point.name">{{ point.short }}</span>
          </div>
        </div>
      </div>

      <div v-else-if="stageIndex === 2">
        <p v-if="!energyRows.length" class="stage-empty">暂无施工记录，新增机械台班后生成能源构成。</p>
        <!-- 只有一种能源时堆叠条恒为 100%，没有信息量，改为指标行 -->
        <template v-else-if="energyRows.length === 1">
          <div class="stage-single">
            <div><small>能源类型</small><b>{{ energyRows[0].name }}</b></div>
            <div><small>碳排放量</small><b>{{ n(energyRows[0].value) }} <i>tCO₂e</i></b></div>
            <div><small>占本阶段</small><b>100%</b></div>
          </div>
        </template>
        <template v-else>
          <div class="energy-stack"><i v-for="(row, index) in energyRows" :key="row.name" :style="{ width: barWidth(row.value, energyMax) }" :class="'energy-' + (index % 3)"></i></div>
          <div class="composition-list energy-legend">
            <div v-for="(row, index) in energyRows" :key="row.name"><i :class="'dot-' + (index % 4)"></i><span>{{ row.name }}</span><b>{{ n(row.value) }} tCO₂e</b><small>{{ n(row.percent, 1) }}%</small></div>
          </div>
        </template>
      </div>

      <template v-else-if="recycleRows.length === 1">
        <div class="stage-single">
          <div><small>回收类别</small><b>{{ recycleRows[0].name }}</b></div>
          <div><small>减碳量</small><b>{{ n(recycleRows[0].value) }} <i>tCO₂e</i></b></div>
          <div><small>类别占比</small><b>100%</b></div>
        </div>
      </template>
      <div v-else-if="recycleRows.length" class="recycle-chart">
        <div class="recycle-donut" :style="{ background: recycleDonut }"><div><b>100%</b><small>类别占比</small></div></div>
        <div class="recycle-legend recycle-detail">
          <div v-for="(row, index) in recycleRows" :key="row.name">
            <i :class="'recycle-' + index"></i>
            <span>{{ row.name }}</span>
            <b>{{ n(row.value) }} tCO₂e</b>
            <span class="recycle-share"><span class="recycle-share-track"><i :style="{ width: row.percent + '%' }"></i></span></span>
            <small class="recycle-percent">{{ n(row.percent, 1) }}%</small>
          </div>
        </div>
      </div>
      <p v-else class="stage-empty">暂无回收记录，新增回收材料后生成减排构成。</p>
    </article>

    <article class="stage-card stage-import">
      <header>
        <div>
          <h2>{{ importTitles[stageIndex] }} · 分项导入清单</h2>
        </div>
        <div class="stage-import-actions">
          <span v-if="priceHint" class="price-save-hint" role="status"><Check :size="13"/>{{ priceHint }}</span>
          <template v-if="drafts.length && stageIndex !== 3">
            <button class="outline-btn" type="button" :disabled="inlineSaving" @click="cancelDrafts"><X :size="15"/>取消</button>
            <button class="primary-btn" type="button" :disabled="inlineSaving || busy" @click="saveAll"><Save :size="16"/>{{ inlineSaving ? '保存中…' : '保存全部' }}</button>
          </template>
          <button class="outline-btn" type="button" :disabled="busy" @click="exportList"><Download :size="15"/>导出清单</button>
          <button class="outline-btn" type="button" :disabled="busy" @click="pickImport"><Upload :size="15"/>导入清单</button>
        </div>
      </header>
      <datalist id="transport-material-options"><option v-for="name in buildMaterialNames" :key="name" :value="name"></option></datalist>

      <div class="table-wrap">
        <table ref="tableEl" class="stage-table">
          <thead><tr><th v-for="header in stageColumns" :key="header">{{ header }}</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in pagedRows" :key="row.id || index">
              <td v-for="(cell, cellIndex) in cells(stageIndex, row)" :key="cellIndex">
                <!-- 已有记录的价格列直接可改：失焦或回车自动 PATCH，其余列保持只读文本 -->
                <input
                  v-if="row.id != null && priceEditorOf(stageIndex, cellIndex)"
                  class="cell-input price-inline"
                  :class="{ 'is-saving': priceSavingOf(row, cellIndex), 'is-invalid': priceInvalidOf(row, cellIndex) }"
                  type="number"
                  step="any"
                  :value="priceValueOf(row, cellIndex)"
                  :placeholder="priceEditorOf(stageIndex, cellIndex).placeholder"
                  :disabled="priceSavingOf(row, cellIndex)"
                  :aria-label="priceEditorOf(stageIndex, cellIndex).label"
                  :title="`${priceEditorOf(stageIndex, cellIndex).label}：失焦或回车自动保存`"
                  :data-record-id="row.id"
                  :data-price-field="priceEditorOf(stageIndex, cellIndex).field"
                  @input="onPriceInput(row, cellIndex, $event)"
                  @change="commitPrice(row, cellIndex)"
                  @keydown.enter.prevent="commitPrice(row, cellIndex)"
                  @keydown.esc.prevent="resetPrice(row, cellIndex)"
                />
                <span v-else :class="{ 'tabular-nums': isNumericCell(stageIndex, cellIndex) }">{{ cell }}</span>
              </td>
              <td><button class="mini-btn reject" type="button" :disabled="busy" @click="deleteRecord(stageIndex, row)"><Trash2 :size="14"/>删除</button></td>
            </tr>

            <!-- 草稿行：可连续追加多行，统一「保存全部」；行内不再有逐行确认按钮 -->
            <tr v-for="draft in drafts" :key="draft.key" class="inline-row" :class="{ 'is-invalid': draft.invalid }" :data-draft-key="draft.key" @input="draft.invalid = false" @change="draft.invalid = false">
              <template v-if="stageIndex === 0">
                <td>
                  <SearchableSelect v-model="draft.form.materialName" :options="buildFactorOptions" :empty-text="buildFactorEmptyText" placeholder="材料名称" aria-label="材料名称" @select="applyBuildFactor(draft, $event)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/>
                </td>
                <td><select v-model="draft.form.type" class="cell-input" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"><option v-for="t in materialTypeOptions(draft.form.type)" :key="t" :value="t">{{ t }}</option></select></td>
                <td class="cell-pair"><input v-model="draft.form.quantity" class="cell-input" type="number" min="0" step="any" placeholder="用量" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/><input v-model="draft.form.unit" class="cell-input unit-input" maxlength="20" placeholder="单位" aria-label="计量单位" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.emissionFactor" class="cell-input" type="number" min="0" step="any" placeholder="因子" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly" title="按 用量×因子÷1000 预估，保存后以服务端核算为准">{{ n(previewOf(draft).emission) }}</td>
                <td><input v-model="draft.form.marketPrice" class="cell-input" type="number" min="0" step="any" placeholder="选填" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.unitPrice" class="cell-input" type="number" min="0" step="any" placeholder="成交价" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ n(previewOf(draft).total) }}</td>
                <td><input v-model="draft.form.recyclingFactor" class="cell-input" type="number" min="0" step="any" placeholder="选填" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.recyclingCoefficient" class="cell-input" type="number" min="0" max="1" step="any" placeholder="0–1" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
              </template>

              <template v-else-if="stageIndex === 1">
                <td>
                  <SearchableSelect :model-value="draft.form.vehicleName" :options="transportVehicleOptions" :allow-custom="false" placeholder="搜索车辆" aria-label="车辆" @update:model-value="updateTransportVehicleText(draft, $event)" @select="applyTransportVehicle(draft, $event)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/>
                </td>
                <td><input v-model="draft.form.transportedMaterial" class="cell-input" list="transport-material-options" placeholder="运输货物" @input="autoFillDistance(draft, $event)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.transportQuantity" class="cell-input" type="number" min="0" step="any" placeholder="t" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.transportDistance" class="cell-input" type="number" min="0" step="any" title="默认运距：混凝土 40 km，其他建材 500 km，可修改" @input="markDistanceTouched(draft)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ transportStandardOf(draft)?.energyType || '—' }}</td>
                <td class="cell-readonly">{{ transportStandardOf(draft) ? n(transportStandardOf(draft).emissionFactorKgPerTonneKm, 3) : '—' }}</td>
                <td class="cell-readonly">{{ n(previewOf(draft).emission) }}</td>
                <td><input v-model="draft.form.transportUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="元/(t·km)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ n(previewOf(draft).total) }}</td>
              </template>

              <template v-else-if="stageIndex === 2">
                <td>
                  <SearchableSelect :model-value="draft.form.machineryName" :options="constructionMachineOptions" :allow-custom="false" placeholder="搜索机械" aria-label="机械名称" @update:model-value="updateConstructionMachineText(draft, $event)" @select="applyConstructionMachine(draft, $event)" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/>
                </td>
                <td><input v-model="draft.form.shiftCount" class="cell-input" type="number" min="1" step="1" placeholder="台班" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ machineEnergyTypeOf(draft) || '—' }}</td>
                <td class="cell-readonly">{{ machineOf(draft) ? `${n(machineEnergyPerShiftOf(draft))} ${energyUnitOf(draft)}` : '—' }}</td>
                <td class="cell-readonly">{{ machineOf(draft) ? `${n(previewOf(draft).energy)} ${energyUnitOf(draft)}` : '—' }}</td>
                <td class="cell-readonly">{{ n(previewOf(draft).emission) }}</td>
                <td><input v-model="draft.form.shiftUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="台班单价" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ n(previewOf(draft).total) }}</td>
              </template>

              <template v-else>
                <td><input v-model="draft.form.materialName" class="cell-input" placeholder="回收材料" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><select v-model="draft.form.materialType" class="cell-input" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"><option v-for="t in RECYCLING_TYPES" :key="t" :value="t">{{ t }}</option></select></td>
                <td class="cell-pair"><input v-model="draft.form.recyclingQuantity" class="cell-input" type="number" min="0" step="any" placeholder="回收量" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/><input v-model="draft.form.unit" class="cell-input unit-input" maxlength="20" placeholder="单位" aria-label="计量单位" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.recyclingFactor" class="cell-input" type="number" min="0" step="any" placeholder="因子" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td><input v-model="draft.form.recyclingCoefficient" class="cell-input" type="number" min="0" max="1" step="any" placeholder="0–1" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ n(previewOf(draft).emission) }}</td>
                <td><input v-model="draft.form.recyclingUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="回收单价" @keydown.enter.prevent="saveAll" @keydown.esc="cancelDrafts"/></td>
                <td class="cell-readonly">{{ n(previewOf(draft).total) }}</td>
              </template>

              <td class="inline-actions">
                <button class="mini-btn reject" type="button" :disabled="inlineSaving" @click="removeDraft(draft)"><X :size="14"/>移除</button>
              </td>
            </tr>

            <tr v-if="!stageRows.length && !drafts.length">
              <td :colspan="stageColumns.length + 1" class="stage-empty">暂无{{ stageName }}记录。点击右上角“新增记录”{{ emptyHint }}。</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="stageRows.length > tablePageSize" class="table-pager">
        <span class="pager-range">{{ tableRangeText }}</span>
        <label class="pager-size">每页
          <select :value="tablePageSize" @change="changeTablePageSize">
            <option v-for="size in TABLE_PAGE_SIZES" :key="size" :value="size">{{ size }} 条</option>
          </select>
        </label>
        <div class="pager-pages">
          <button type="button" class="pager-btn" :disabled="tablePage <= 1" @click="goTablePage(tablePage - 1)">‹</button>
          <template v-for="item in tablePageButtons" :key="item">
            <span v-if="typeof item === 'string'" class="pager-gap">…</span>
            <button v-else type="button" class="pager-btn" :class="{ active: item === tablePage }" @click="goTablePage(item)">{{ item }}</button>
          </template>
          <button type="button" class="pager-btn" :disabled="tablePage >= tablePageCount" @click="goTablePage(tablePage + 1)">›</button>
        </div>
      </div>
    </article>
  </div>
</section>
</template>

<style scoped>
.workspace-error, .workspace-success { margin: 0 0 18px; padding: 13px 16px; border: 1px solid #ae645e; border-radius: 8px; color: #ffd8cd; background: #3e262c; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.workspace-success { color: #bdf0dd; background: #123b35; border-color: #2c6c5a; }
.workspace-error button { background: none; border: 0; color: inherit; cursor: pointer; padding: 0; }
.stage-empty { margin: 0; padding: 30px 20px; text-align: center; color: #8294aa; font-size: 14px; line-height: 1.7; }
.stage-import-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; }
/* 因子出处：放在导入清单标题下方，与填报时引用的附录对应 */
/* ---------- 行内录入行 ---------- */
.inline-error { margin-top: -6px; }
.stage-table .inline-row > td { vertical-align: middle; padding: 8px 8px; background: #f6fbff; }
.stage-table .inline-row .cell-input,
.stage-table .price-inline {
  width: 100%; min-width: 64px; height: 34px; box-sizing: border-box;
  padding: 0 8px; font-size: 13px; color: #1f3b57;
  border: 1px solid #cbddec; border-radius: 6px; background: #fff;
  font-family: inherit;
}
.stage-table .inline-row .cell-input:focus,
.stage-table .price-inline:focus { outline: none; border-color: #6fb2ee; box-shadow: 0 0 0 2px #6fb2ee33; }
/* 已有记录的价格输入：紧凑一点，避免把整张表撑得过宽 */
.stage-table .price-inline { width: 96px; min-width: 96px; height: 32px; padding: 0 7px; font-variant-numeric: tabular-nums; }
.stage-table .price-inline.is-saving { opacity: .55; cursor: progress; }
.stage-table .price-inline.is-invalid { border-color: #d9a79f; background: #fff4f1; }
/* 价格自动保存的轻量提示：只在表格标题栏短暂出现，不遮挡内容 */
.price-save-hint {
  display: inline-flex; align-items: center; gap: 5px; margin-right: auto;
  padding: 5px 10px; border-radius: 999px; background: #e8f7f1;
  color: #1f7a5e; font-size: 12.5px; font-weight: 600; white-space: nowrap;
}
.stage-table .inline-row .cell-pair { display: flex; gap: 6px; align-items: center; }
.stage-table .inline-row .cell-pair .cell-input { min-width: 0; }
.stage-table .inline-row .cell-pair .unit-input { width: 58px; flex: 0 0 58px; }
.stage-table .inline-row .cell-readonly { color: #55708c; font-variant-numeric: tabular-nums; font-size: 13px; white-space: nowrap; }
.stage-table .inline-row .inline-actions { white-space: nowrap; }
.stage-table .inline-row .inline-actions .mini-btn { margin-right: 6px; }
.stage-table .inline-row .inline-actions .mini-btn:last-child { margin-right: 0; }
/* 草稿行校验/保存失败：整行淡淡标红，配合顶部「第 N 行」提示定位 */
.stage-table .inline-row.is-invalid > td { background: #fff4f1; }
.stage-table .inline-row.is-invalid .cell-input { border-color: #d9a79f; }
/* 可搜索下拉的输入框在子组件内部，父级 scoped 样式需用 :deep 才能把校验态传进去 */
.stage-table .inline-row.is-invalid :deep(.searchable-input) { border-color: #d9a79f; }
button:disabled { opacity: .5; cursor: not-allowed; }
</style>
<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { Plus, Upload, Download, Trash2, X, RefreshCw, Save } from 'lucide-vue-next'
import { useWorkspace, number as n, stageNames } from './useWorkspace.js'
import { apiRequest } from './api.js'
import { defaultTransportDistance } from './transportDefaults.js'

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

const analysisTitles = ['主要材料排放排行', '运输记录排放趋势', '施工能源构成', '回收类别减排构成']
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
  const grouped = new Map()
  for (const row of stageRows.value) {
    const key = row.vehicleName || '未填写车辆'
    const current = grouped.get(key) || { value: 0, count: 0 }
    grouped.set(key, { value: current.value + Math.abs(Number(row.emissionAmount) || 0), count: current.count + 1 })
  }
  const list = [...grouped.entries()]
    .map(([name, item]) => ({ name, short: shortName(name), value: item.value, count: item.count }))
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
  ['材料名称', '类别', '用量（含计量单位）', '碳排放因子 (kgCO₂e/单位)', '排放量 (tCO₂e)', '市场价 (元/单位)', '成交价 (元/单位)', '总价 (万元)', '回收因子 (kgCO₂e/单位)', '回收系数 (0–1)'],
  ['车辆', '运输货物', '运输量 (t)', '运距 (km)', '能源类型', '排放因子 (kgCO₂e/(t·km))', '排放量 (tCO₂e)', '运输单价 (元/km)', '总价 (万元)'],
  ['机械名称', '台班数（台班）', '能源类型', '台班能耗 (能源单位/台班)', '能源总耗 (能源单位)', '排放量 (tCO₂e)', '台班单价 (元)', '总价 (万元)'],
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
  } catch (e) {
    error.value = e.message || '刷新失败，请重试'
  } finally {
    loading.value = false
  }
}
// 切换阶段时清掉上一个阶段的导入提示与行内编辑状态。
watch(() => props.page, () => {
  importMessage.value = ''
  cancelInline()
})

/* ---------------- 行内录入（替代弹窗） ----------------
   直接在记录表末尾插入一行可编辑记录，保存时按阶段 POST 到对应记录接口；
   不经过 useWorkspace 的 editorStage/createRecord，避免遗留弹窗状态。 */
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

const inlineOpen = ref(false)
const inlineSaving = ref(false)
const inlineError = ref('')
const inlineMessage = ref('')
const inlineForm = ref({})
const firstField = ref(null)
/* 运距默认值来自 GB/T 51366-2019 表 E.0.1：混凝土 40km、其他建材 500km；
   用户手动改过之后不再被运输货物名称覆盖。 */
const distanceTouched = ref(false)
const transportStandards = ref([])
const machineryStandards = ref([])
const BUILD_TYPES = ['金属', '水泥及砂浆', '砌体', '保温材料', '玻璃', '其他']
const RECYCLING_TYPES = ['金属', '保温材料', '玻璃', '其他']
/* 运输货物直接从已录入的建材清单里选，不混入标准附录条目 */
const buildMaterialNames = computed(() => [...new Set((records.value[0] || []).map(row => row.materialName).filter(Boolean))])
// 仅用于行内预览：施工能源的排放因子（实际数值以服务端核算为准）
const ENERGY_PREVIEW_FACTOR = { 柴油: 2.63, 汽油: 2.34, 电力: 0.581 }

function resetInlineForm() {
  const stage = stageIndex.value
  distanceTouched.value = false
  if (stage === 0) inlineForm.value = { materialName: '', type: '金属', unit: 't', quantity: '', emissionFactor: '', marketPrice: '', unitPrice: '', recyclingFactor: '', recyclingCoefficient: '' }
  else if (stage === 1) inlineForm.value = { standardNo: '', transportedMaterial: '', transportQuantity: '', transportDistance: String(defaultTransportDistance('')), transportUnitPrice: '' }
  else if (stage === 2) inlineForm.value = { standardMachineryNo: '', shiftCount: '', shiftUnitPrice: '' }
  else inlineForm.value = { materialName: '', materialType: '金属', unit: 't', recyclingQuantity: '', recyclingFactor: '', recyclingCoefficient: '0.8', recyclingUnitPrice: '' }
}
async function loadStandards(stage) {
  try {
    if (stage === 1 && !transportStandards.value.length) transportStandards.value = await apiRequest('/standards/transport-factors')
    if (stage === 2 && !machineryStandards.value.length) machineryStandards.value = await apiRequest('/standards/construction-machinery')
  } catch (e) {
    inlineError.value = e.message || '标准库加载失败，请重试'
  }
}
async function startInline() {
  inlineMessage.value = ''
  inlineError.value = ''
  resetInlineForm()
  inlineOpen.value = true
  await loadStandards(stageIndex.value)
  nextTick(() => firstField.value?.focus?.())
}
function cancelInline() {
  inlineOpen.value = false
  inlineError.value = ''
  inlineForm.value = {}
}
const selectedTransport = computed(() => transportStandards.value.find(item => String(item.standardNo) === String(inlineForm.value.standardNo)) || null)
/* 选择/修改运输货物时刷新默认运距；用户手动改过运距就不再覆盖 */
watch(() => inlineForm.value.transportedMaterial, name => {
  if (!inlineOpen.value || stageIndex.value !== 1 || distanceTouched.value) return
  inlineForm.value.transportDistance = String(defaultTransportDistance(name))
})
function markDistanceTouched() {
  distanceTouched.value = true
}
const selectedMachine = computed(() => machineryStandards.value.find(item => String(item.standardNo) === String(inlineForm.value.standardMachineryNo)) || null)
const machineEnergyType = computed(() => selectedMachine.value?.availableEnergyTypes?.[0] || '')
const machineEnergyPerShift = computed(() => {
  const machine = selectedMachine.value
  if (!machine) return 0
  return Number(machine.energyConsumption?.[machineEnergyType.value]) || 0
})
// 行内实时预览：排放量与金额都按服务端口径估算
const inlinePreview = computed(() => {
  const form = inlineForm.value
  const stage = stageIndex.value
  if (stage === 0) {
    const emission = (Number(form.quantity) || 0) * (Number(form.emissionFactor) || 0) / 1000
    return { emission, total: (Number(form.quantity) || 0) * (Number(form.unitPrice) || 0) / 10000, energy: 0 }
  }
  if (stage === 1) {
    const std = selectedTransport.value
    const factor = Number(std?.emissionFactorKgPerTonneKm) || 0
    const emission = (Number(form.transportQuantity) || 0) * (Number(form.transportDistance) || 0) * factor / 1000
    const total = (Number(form.transportQuantity) || 0) * (Number(form.transportDistance) || 0) * (Number(form.transportUnitPrice) || 0) / 10000
    return { emission, total, energy: 0 }
  }
  if (stage === 2) {
    const energy = machineEnergyPerShift.value * (Number(form.shiftCount) || 0)
    const factor = ENERGY_PREVIEW_FACTOR[machineEnergyType.value] || 0
    return { emission: energy * factor / 1000, total: (Number(form.shiftCount) || 0) * (Number(form.shiftUnitPrice) || 0) / 10000, energy }
  }
  const quantity = Number(form.recyclingQuantity) || 0
  const coefficient = Number(form.recyclingCoefficient) || 0
  return {
    emission: quantity * (Number(form.recyclingFactor) || 0) * coefficient / 1000,
    total: quantity * (Number(form.recyclingUnitPrice) || 0) / 10000,
    energy: 0,
  }
})
const inlineEnergyUnit = computed(() => {
  const type = machineEnergyType.value
  return type === '电力' ? 'kWh' : 'kg'
})

function validateInline() {
  const form = inlineForm.value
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

function payloadOf() {
  const form = inlineForm.value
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

async function saveInline() {
  if (inlineSaving.value) return
  const invalid = validateInline()
  if (invalid) { inlineError.value = invalid; return }
  const projectId = props.project?.id
  if (!projectId) { inlineError.value = '缺少项目信息，无法保存'; return }
  inlineSaving.value = true
  inlineError.value = ''
  try {
    await apiRequest(`/projects/${projectId}/${paths[stageIndex.value]}`, { method: 'POST', body: payloadOf() })
    await props.refresh?.()
    inlineOpen.value = false
    inlineForm.value = {}
    inlineMessage.value = `已新增 1 条${stageName.value}记录`
    setTimeout(() => { inlineMessage.value = '' }, 3200)
  } catch (e) {
    // 保留用户输入，直接显示后端返回的校验文案
    inlineError.value = e.message || '保存失败，请重试'
  } finally {
    inlineSaving.value = false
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
      <button v-if="stageIndex !== 3" class="primary-btn" type="button" :disabled="busy" @click="inlineOpen ? cancelInline() : startInline()">
        <component :is="inlineOpen ? X : Plus" :size="17"/>{{ inlineOpen ? '取消录入' : '新增记录' }}
      </button>
    </div>
  </div>

  <div class="stage-summary stage-summary-strip">
    <div class="stage-summary-main">
      <small>{{ stageIndex === 3 ? '阶段减碳量' : '阶段汇总排放' }}</small>
      <b>{{ n(stageValue) }} <i>tCO₂e</i></b>
    </div>
    <div class="stage-summary-metric"><small>占项目总排放</small><b>{{ shareText }}</b></div>
    <div class="stage-summary-metric"><small>本阶段记录</small><b>{{ n(stageRows.length, 0) }} <i>条</i></b></div>
  </div>

  <div class="stage-detail-grid">
    <article class="stage-card">
      <header class="stage-analysis-head">
        <div class="stage-head-main"><h2>{{ analysisTitles[stageIndex] }}</h2></div>
        <div v-if="stageIndex === 0" class="stage-head-side">
          <a class="price-guide-link stage-price-link" href="https://www.zjzj.net/" target="_blank" rel="noopener noreferrer">市场指导价格</a>
        </div>
        <div v-if="stageIndex === 0" class="stage-head-tail" aria-hidden="true"></div>
      </header>

      <div v-if="stageIndex === 0" class="stage-bars">
        <p v-if="!materialRows.length" class="stage-empty">暂无建材记录，新增材料后生成排放排行。</p>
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
              <span v-for="point in transportChart.points" :key="'tag-' + point.name" :style="{ left: (point.x / 4).toFixed(2) + '%', top: (point.y / 2).toFixed(2) + '%' }">{{ n(point.value) }}</span>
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
            <div><small>排放量</small><b>{{ n(energyRows[0].value) }} <i>tCO₂e</i></b></div>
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
          <button class="outline-btn" type="button" :disabled="busy" @click="exportList"><Download :size="15"/>导出清单</button>
          <button class="outline-btn" type="button" :disabled="busy" @click="pickImport"><Upload :size="15"/>导入清单</button>
        </div>
      </header>
      <datalist id="transport-material-options"><option v-for="name in buildMaterialNames" :key="name" :value="name"></option></datalist>

      <div class="table-wrap">
        <table class="stage-table">
          <thead><tr><th v-for="header in stageColumns" :key="header">{{ header }}</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in pagedRows" :key="row.id || index">
              <td v-for="(cell, cellIndex) in cells(stageIndex, row)" :key="cellIndex"><span :class="{ 'tabular-nums': isNumericCell(stageIndex, cellIndex) }">{{ cell }}</span></td>
              <td><button class="mini-btn reject" type="button" :disabled="busy" @click="deleteRecord(stageIndex, row)"><Trash2 :size="14"/>删除</button></td>
            </tr>

            <!-- 行内录入：直接写在表格最后一行，保存后落库 -->
            <tr v-if="inlineOpen && stageIndex !== 3" class="inline-row">
              <template v-if="stageIndex === 0">
                <td><input ref="firstField" v-model="inlineForm.materialName" class="cell-input" placeholder="材料名称" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><select v-model="inlineForm.type" class="cell-input" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"><option v-for="t in BUILD_TYPES" :key="t" :value="t">{{ t }}</option></select></td>
                <td class="cell-pair"><input v-model="inlineForm.quantity" class="cell-input" type="number" min="0" step="any" placeholder="用量" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/><input v-model="inlineForm.unit" class="cell-input unit-input" maxlength="20" placeholder="单位" aria-label="计量单位" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.emissionFactor" class="cell-input" type="number" min="0" step="any" placeholder="因子" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly" title="按 用量×因子÷1000 预估，保存后以服务端核算为准">{{ n(inlinePreview.emission) }}</td>
                <td><input v-model="inlineForm.marketPrice" class="cell-input" type="number" min="0" step="any" placeholder="选填" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.unitPrice" class="cell-input" type="number" min="0" step="any" placeholder="成交价" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ n(inlinePreview.total) }}</td>
                <td><input v-model="inlineForm.recyclingFactor" class="cell-input" type="number" min="0" step="any" placeholder="选填" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.recyclingCoefficient" class="cell-input" type="number" min="0" max="1" step="any" placeholder="0–1" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
              </template>

              <template v-else-if="stageIndex === 1">
                <td><select ref="firstField" v-model="inlineForm.standardNo" class="cell-input" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"><option value="">选择运输方式</option><option v-for="s in transportStandards" :key="s.standardNo" :value="String(s.standardNo)">{{ s.name }}</option></select></td>
                <td><input v-model="inlineForm.transportedMaterial" class="cell-input" list="transport-material-options" placeholder="运输货物" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.transportQuantity" class="cell-input" type="number" min="0" step="any" placeholder="t" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.transportDistance" class="cell-input" type="number" min="0" step="any" title="默认运距：混凝土 40 km，其他建材 500 km，可修改" @input="markDistanceTouched" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ selectedTransport?.energyType || '—' }}</td>
                <td class="cell-readonly">{{ selectedTransport ? n(selectedTransport.emissionFactorKgPerTonneKm, 3) : '—' }}</td>
                <td class="cell-readonly">{{ n(inlinePreview.emission) }}</td>
                <td><input v-model="inlineForm.transportUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="元/(t·km)" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ n(inlinePreview.total) }}</td>
              </template>

              <template v-else-if="stageIndex === 2">
                <td><select ref="firstField" v-model="inlineForm.standardMachineryNo" class="cell-input" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"><option value="">选择标准机械</option><option v-for="m in machineryStandards" :key="m.standardNo" :value="String(m.standardNo)">{{ m.name }} {{ m.spec }}</option></select></td>
                <td><input v-model="inlineForm.shiftCount" class="cell-input" type="number" min="1" step="1" placeholder="台班" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ machineEnergyType || '—' }}</td>
                <td class="cell-readonly">{{ selectedMachine ? `${n(machineEnergyPerShift)} ${inlineEnergyUnit}` : '—' }}</td>
                <td class="cell-readonly">{{ selectedMachine ? `${n(inlinePreview.energy)} ${inlineEnergyUnit}` : '—' }}</td>
                <td class="cell-readonly">{{ n(inlinePreview.emission) }}</td>
                <td><input v-model="inlineForm.shiftUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="台班单价" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ n(inlinePreview.total) }}</td>
              </template>

              <template v-else>
                <td><input ref="firstField" v-model="inlineForm.materialName" class="cell-input" placeholder="回收材料" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><select v-model="inlineForm.materialType" class="cell-input" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"><option v-for="t in RECYCLING_TYPES" :key="t" :value="t">{{ t }}</option></select></td>
                <td class="cell-pair"><input v-model="inlineForm.recyclingQuantity" class="cell-input" type="number" min="0" step="any" placeholder="回收量" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/><input v-model="inlineForm.unit" class="cell-input unit-input" maxlength="20" placeholder="单位" aria-label="计量单位" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.recyclingFactor" class="cell-input" type="number" min="0" step="any" placeholder="因子" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td><input v-model="inlineForm.recyclingCoefficient" class="cell-input" type="number" min="0" max="1" step="any" placeholder="0–1" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ n(inlinePreview.emission) }}</td>
                <td><input v-model="inlineForm.recyclingUnitPrice" class="cell-input" type="number" min="0" step="any" placeholder="回收单价" @keydown.enter.prevent="saveInline" @keydown.esc="cancelInline"/></td>
                <td class="cell-readonly">{{ n(inlinePreview.total) }}</td>
              </template>

              <td class="inline-actions">
                <button class="mini-btn inline-save" type="button" :disabled="inlineSaving" @click="saveInline"><Save :size="14"/>{{ inlineSaving ? '保存中…' : '保存' }}</button>
                <button class="mini-btn reject" type="button" :disabled="inlineSaving" @click="cancelInline">取消</button>
              </td>
            </tr>

            <tr v-if="!stageRows.length && !inlineOpen">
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
.stage-table .inline-row .cell-input {
  width: 100%; min-width: 64px; height: 34px; box-sizing: border-box;
  padding: 0 8px; font-size: 13px; color: #1f3b57;
  border: 1px solid #cbddec; border-radius: 6px; background: #fff;
  font-family: inherit;
}
.stage-table .inline-row .cell-input:focus { outline: none; border-color: #6fb2ee; box-shadow: 0 0 0 2px #6fb2ee33; }
.stage-table .inline-row .cell-pair { display: flex; gap: 6px; align-items: center; }
.stage-table .inline-row .cell-pair .cell-input { min-width: 0; }
.stage-table .inline-row .cell-pair .unit-input { width: 58px; flex: 0 0 58px; }
.stage-table .inline-row .cell-readonly { color: #55708c; font-variant-numeric: tabular-nums; font-size: 13px; white-space: nowrap; }
.stage-table .inline-row .inline-actions { white-space: nowrap; }
.stage-table .inline-row .inline-actions .mini-btn { margin-right: 6px; }
.stage-table .inline-row .inline-save { color: #1f7357; border-color: #9fd3c1; background: #e9f7f1; }
button:disabled { opacity: .5; cursor: not-allowed; }
</style>
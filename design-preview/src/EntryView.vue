<script setup>
import { computed, ref, watch } from 'vue'
import { Download, Upload, Search, Save, Send, CheckCircle2 } from 'lucide-vue-next'
import { useWorkspace, number as n, stageNames } from './useWorkspace.js'

const props = defineProps({ page: String, project: Object, workspace: Object, refresh: Function })
const { error, busy, ledger, summary, submit, download, importFile, paths, refresh } = useWorkspace(props)

const search = ref('')
const stageIndex = ref(0)
const fileInput = ref(null)
const notice = ref('')
let toastTimer
function toast(message) {
  notice.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { notice.value = '' }, 2400)
}
watch(error, value => { if (value) toast(value) })

const projectName = computed(() => props.project?.projectName || props.project?.name || '未命名项目')
const period = computed(() => String(props.project?.accountingPeriod || '').trim() || '核算周期未填写')
const stageLabels = { build: '建材生产', transport: '运输配送', construction: '现场施工', recycling: '回收处置' }
const statusLabels = { DRAFT: '草稿', PENDING_REVIEW: '待复核', VERIFIED: '已核验' }
const stageLabel = stage => stageLabels[stage] || stage || '—'
const statusLabel = status => statusLabels[status] || status || '—'
const statusClass = status => status === 'VERIFIED' ? 'verified' : status === 'PENDING_REVIEW' ? 'review' : 'todo'

const rows = computed(() => {
  const list = Array.isArray(ledger.value) ? ledger.value : []
  const keyword = search.value.trim().toLowerCase()
  if (!keyword) return list
  return list.filter(row => `${row.name || ''}${row.dataSource || ''}`.toLowerCase().includes(keyword))
})
const hasRows = computed(() => (Array.isArray(ledger.value) ? ledger.value : []).length > 0)
const draftCount = computed(() => (Array.isArray(ledger.value) ? ledger.value : []).filter(row => row.reviewStatus === 'DRAFT').length)
const pendingCount = computed(() => (Array.isArray(ledger.value) ? ledger.value : []).filter(row => row.reviewStatus === 'PENDING_REVIEW').length)
const netEmission = computed(() => summary.value.emission?.netEmission ?? null)
const completedStages = computed(() => Math.min(new Set((Array.isArray(ledger.value) ? ledger.value : []).map(row => row.stage)).size, 4))
const completion = computed(() => completedStages.value / 4 * 100)

async function saveDraft() {
  try {
    await refresh()
    if (!error.value) toast('台账已同步，新增记录保存后即为草稿')
  } catch (e) {
    toast(e.message || '台账同步失败，请重试')
  }
}
async function submitLedger() {
  if (!draftCount.value) return
  await submit()
  if (!error.value) toast('核算已提交，草稿记录进入待复核')
}
function exportList() {
  if (stageIndex.value === 3) {
    toast('回收减碳阶段暂不提供导出清单')
    return
  }
  download(`exports/${paths[stageIndex.value]}`, `${projectName.value}-${stageNames[stageIndex.value]}.xlsx`)
}
function pickImport() {
  if (stageIndex.value === 3) {
    toast('回收减碳阶段暂不支持导入清单，请在阶段页面新增记录')
    return
  }
  fileInput.value?.click()
}
async function onImport(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return
  const result = await importFile(stageIndex.value, file)
  if (result) toast(`已导入 ${n(result.imported ?? 0, 0)} 条，跳过 ${n(result.skippedRows ?? 0, 0)} 条`)
}
</script>

<template>
<section class="entry-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">数据录入 · {{ projectName }} · {{ period }}</div>
      <h1>数据填报</h1>
      <p>按建造生命周期阶段录入活动数据，核算结果自动关联项目碳数据。</p>
    </div>
    <div class="title-actions">
      <select v-model.number="stageIndex" class="outline-btn" aria-label="导入导出清单所属阶段" title="导入/导出清单所属阶段">
        <option v-for="(name, index) in stageNames" :key="name" :value="index">{{ name }}</option>
      </select>
      <button class="outline-btn" :disabled="busy" @click="exportList"><Download :size="16"/>导出清单</button>
      <button class="primary-btn" :disabled="busy" @click="pickImport"><Upload :size="16"/>导入清单</button>
    </div>
  </div>
  <div class="entry-content">
    <div class="entry-toolbar">
      <div><h2>活动数据台账</h2><p>仅搜索已添加的材料、车辆、机械记录，不匹配内置附录数据。</p></div>
      <label class="search-field"><Search :size="18"/><input v-model="search" placeholder="搜索活动项目、数据来源…"/></label>
    </div>
    <div class="entry-actionbar">
      <div><b>当前项目</b><small>{{ projectName }} · 建造碳数据</small></div>
      <div class="entry-btn-group">
        <button class="outline-btn" :disabled="busy" @click="saveDraft"><Save :size="15"/>保存草稿</button>
        <button class="primary-btn" :disabled="busy || !draftCount" @click="submitLedger"><Send :size="15"/>提交核算</button>
      </div>
    </div>
    <div class="entry-stats">
      <div><small>已录入条目</small><b>{{ n(ledger.length, 0) }}</b><span>条活动数据</span></div>
      <div><small>待复核</small><b>{{ n(pendingCount, 0) }}</b><span>条记录</span></div>
      <div><small>核算排放</small><b>{{ hasRows ? n(netEmission, 2) : '—' }}</b><span>tCO₂e</span></div>
      <div><small>核算完成度</small><b>{{ n(completion, 0) }}%</b><span>四个阶段</span></div>
    </div>
    <div class="table-wrap">
      <table class="wtable">
        <thead><tr><th>阶段 / 活动项目</th><th>数据来源</th><th>活动数据</th><th>排放 / 减碳（tCO₂e）</th><th>状态</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="`${row.stage}-${row.id}`">
            <td><small>{{ stageLabel(row.stage) }}</small><b class="row-item">{{ row.name || '—' }}</b></td>
            <td>{{ row.dataSource || '—' }}</td>
            <td><b class="tabular-nums">{{ n(row.quantity) }}</b> {{ row.unit || '—' }}</td>
            <td><b class="tabular-nums">{{ row.isReduction ? '−' : '' }}{{ n(row.emissionAmount) }}</b> <small>tCO₂e</small></td>
            <td><span class="status" :class="statusClass(row.reviewStatus)"><i></i>{{ statusLabel(row.reviewStatus) }}</span></td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="5" class="empty">{{ hasRows ? '没有匹配的记录，请调整搜索关键词。' : '暂无台账记录，新增或导入活动数据后显示在这里。' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <input ref="fileInput" type="file" accept=".xlsx,.xls" hidden @change="onImport"/>
  <Transition name="toast"><div v-if="notice" class="toast-message"><CheckCircle2 :size="19"/>{{ notice }}</div></Transition>
</section>
</template>
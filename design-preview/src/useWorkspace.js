import { computed, ref, watch } from 'vue'
import { apiRequest, API_BASE } from './api.js'

export const stageNames = ['建材碳排放', '运输碳排放', '施工碳排放', '回收减碳']
const paths = ['build-materials', 'transport-records', 'construction-records', 'recycling-records']
const keys = ['buildMaterials', 'transportRecords', 'constructionRecords', 'recyclingRecords']
export const number = (value, digits = 3) => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits })
export function useWorkspace(props) {
  const error = ref(''), busy = ref(false), editorStage = ref(-1), selectedStage = ref(0), editorOpen = ref(false)
  const summary = computed(() => props.workspace?.summary || {})
  const records = computed(() => keys.map(key => props.workspace?.[key] || []))
  // 施工阶段服务端汇总以 kgCO₂e 保存，展示统一换算为 tCO₂e。
  const stages = computed(() => [summary.value.build?.totalEmission, summary.value.transport?.totalEmission, (summary.value.construction?.totalEmission || 0) / 1000, summary.value.recycling?.totalReduction].map((value, index) => ({ name: stageNames[index], value: Number(value || 0), count: records.value[index].length, color: ['#64b5ff', '#66d8c0', '#ffbf69', '#b49aff'][index] })))
  const count = computed(() => records.value.reduce((sum, rows) => sum + rows.length, 0))
  const base = () => `/projects/${props.project.id}`
  const run = async fn => { if (busy.value) return; busy.value = true; error.value = ''; try { return await fn() } catch (e) { error.value = e.message || '操作失败，请重试'; return null } finally { busy.value = false } }
  const refresh = async () => { await props.refresh() }
  const openEditor = stage => { editorStage.value = stage; editorOpen.value = true; error.value = '' }
  const createRecord = payload => run(async () => { await apiRequest(`${base()}/${paths[editorStage.value]}`, { method: 'POST', body: JSON.stringify(payload) }); editorOpen.value = false; await refresh() })
  const deleteRecord = (stage, row) => { if (window.confirm(`确定删除「${row.materialName || row.vehicleName || row.machineryName || '记录'}」？`)) return run(async () => { await apiRequest(`${base()}/${paths[stage]}/${row.id}`, { method: 'DELETE' }); await refresh() }) }
  const importFile = (stage, file) => run(async () => { const body = new FormData(); body.append('file', file); const result = await apiRequest(`${base()}/imports/${paths[stage]}`, { method: 'POST', body }); await refresh(); return result })
  const download = (suffix, filename) => run(async () => { const token = localStorage.getItem('carbonledger-token'); const response = await fetch(`${API_BASE}${base()}/${suffix}`, { headers: { Authorization: `Bearer ${token}` } }); if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(Array.isArray(body.message) ? body.message.join('；') : body.message || `下载失败 (${response.status})`) } const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) })
  return { error, busy, editorStage, selectedStage, editorOpen, summary, records, stages, count, run, refresh, openEditor, createRecord, deleteRecord, importFile, download, paths }
}

import { computed, ref, watch } from 'vue'
import { apiRequest, API_BASE } from './api.js'

export const stageNames = ['建材碳排放', '运输碳排放', '施工碳排放', '回收减碳']
const paths = ['build-materials', 'transport-records', 'construction-records', 'recycling-records']
const keys = ['buildMaterials', 'transportRecords', 'constructionRecords', 'recyclingRecords']
export const number = (value, digits = 3) => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits })
export function useWorkspace(props) {
  const error = ref(''), busy = ref(false), versions = ref([]), ledger = ref([]), editorStage = ref(-1), selectedStage = ref(0), editorOpen = ref(false)
  const versionName = ref(''), changeNote = ref(''), detail = ref(null)
  const summary = computed(() => props.workspace?.summary || {})
  const records = computed(() => keys.map(key => props.workspace?.[key] || []))
  // 施工阶段服务端汇总以 kgCO₂e 保存，展示统一换算为 tCO₂e。
  const stages = computed(() => [summary.value.build?.totalEmission, summary.value.transport?.totalEmission, (summary.value.construction?.totalEmission || 0) / 1000, summary.value.recycling?.totalReduction].map((value, index) => ({ name: stageNames[index], value: Number(value || 0), count: records.value[index].length, color: ['#64b5ff', '#66d8c0', '#ffbf69', '#b49aff'][index] })))
  const count = computed(() => records.value.reduce((sum, rows) => sum + rows.length, 0))
  const base = () => `/projects/${props.project.id}`
  const run = async fn => { if (busy.value) return; busy.value = true; error.value = ''; try { return await fn() } catch (e) { error.value = e.message || '操作失败，请重试'; return null } finally { busy.value = false } }
  async function loadExtras() { if (!props.project?.id) return; const id = props.project.id; try { const [v, l] = await Promise.all([apiRequest(`${base()}/versions`), apiRequest(`${base()}/ledger`)]); if (props.project?.id !== id) return; versions.value = v; ledger.value = Array.isArray(l) ? l : l.records || l.rows || [] } catch (e) { error.value = e.message } }
  watch(() => props.project?.id, () => { versions.value = []; ledger.value = []; detail.value = null; error.value = ''; loadExtras() }, { immediate: true })
  const refresh = async () => { await props.refresh(); await loadExtras() }
  const openEditor = stage => { editorStage.value = stage; editorOpen.value = true; error.value = '' }
  const createRecord = payload => run(async () => { await apiRequest(`${base()}/${paths[editorStage.value]}`, { method: 'POST', body: JSON.stringify(payload) }); editorOpen.value = false; await refresh() })
  const deleteRecord = (stage, row) => { if (window.confirm(`确定删除「${row.materialName || row.vehicleName || row.machineryName || '记录'}」？`)) return run(async () => { await apiRequest(`${base()}/${paths[stage]}/${row.id}`, { method: 'DELETE' }); await refresh() }) }
  const importFile = (stage, file) => run(async () => { if (stage === 3) throw new Error('回收记录请使用新增记录；建材导入后会自动关联回收记录'); const body = new FormData(); body.append('file', file); const result = await apiRequest(`${base()}/imports/${paths[stage]}`, { method: 'POST', body }); await refresh(); return result })
  const saveVersion = () => run(async () => { await apiRequest(`${base()}/versions`, { method: 'POST', body: JSON.stringify({ name: versionName.value || undefined, changeNote: changeNote.value }) }); versionName.value = ''; changeNote.value = ''; await loadExtras() })
  const viewVersion = v => run(async () => { detail.value = await apiRequest(`${base()}/versions/${v.id}`) })
  const renameVersion = v => { const name = window.prompt('版本名称', v.name || `v${v.versionNumber}`); if (name?.trim()) return run(async () => { await apiRequest(`${base()}/versions/${v.id}`, { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) }); await loadExtras() }) }
  const deleteVersion = v => { if (window.confirm(`确定删除版本 v${v.versionNumber}？`)) return run(async () => { await apiRequest(`${base()}/versions/${v.id}`, { method: 'DELETE' }); await loadExtras() }) }
  const submit = () => run(async () => { await apiRequest(`${base()}/ledger/submit`, { method: 'POST' }); await refresh() })
  const download = (suffix, filename) => run(async () => { const token = localStorage.getItem('carbonledger-token'); const response = await fetch(`${API_BASE}${base()}/${suffix}`, { headers: { Authorization: `Bearer ${token}` } }); if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(Array.isArray(body.message) ? body.message.join('；') : body.message || `下载失败 (${response.status})`) } const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) })
  return { error, busy, versions, ledger, editorStage, selectedStage, editorOpen, versionName, changeNote, detail, summary, records, stages, count, run, refresh, openEditor, createRecord, deleteRecord, importFile, saveVersion, viewVersion, renameVersion, deleteVersion, submit, download, paths }
}

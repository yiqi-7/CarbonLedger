<script setup>
import { computed, ref } from 'vue'
import { Plus, Save, CheckCircle2, Info } from 'lucide-vue-next'
import { number as n } from './useWorkspace.js'
import { apiRequest } from './api.js'
import { REGIONS, REGION_FACTORS, LATEST_FACTOR_YEAR } from './data/regionGridFactors.js'

/* 因子配置页：只保留「新增碳排放因子」填报能力，并附只读的区域电网因子表。
   新增后的因子会进入分析工作区的 factors，新增建材记录时可直接选择。 */
const props = defineProps({ page: String, project: Object, workspace: Object, refresh: Function, embedded: Boolean })
const projectId = computed(() => props.project?.id || null)
const projectName = computed(() => props.project?.projectName || props.project?.name || '未命名项目')

const CATEGORIES = ['金属', '水泥及砂浆', '混凝土', '砌体', '保温材料', '玻璃', '围护材料', '墙体材料', '土壤', '其他']
const ENERGY_TYPES = ['汽油', '柴油', '电力', '内燃', '其他']

const form = ref(emptyForm())
const saving = ref(false)
const message = ref('')
const error = ref('')

function emptyForm() {
  return {
    kind: 'build',
    name: '',
    category: '金属',
    unit: 't',
    emissionFactor: '',
    recyclingFactor: '',
    recyclingCoefficient: '',
    energyType: '柴油',
  }
}

/* 区域因子：按最新公布年度展示，界面只读。 */
const factorYear = computed(() => LATEST_FACTOR_YEAR)
const regionRows = computed(() => {
  const table = REGION_FACTORS[LATEST_FACTOR_YEAR] || {}
  return REGIONS.map(region => ({
    name: region.name,
    provinces: region.provinces.join('、'),
    factor: Number(table[region.name] ?? 0),
  }))
})

async function submit() {
  if (saving.value) return
  error.value = ''
  message.value = ''
  const data = form.value
  if (!String(data.name).trim()) { error.value = data.kind === 'build' ? '请填写材料名称' : '请填写车辆名称'; return }
  if (!(Number(data.emissionFactor) >= 0) || data.emissionFactor === '') { error.value = '请填写不小于 0 的排放因子'; return }
  if (data.kind === 'build') {
    if (!String(data.unit).trim()) { error.value = '请填写计量单位'; return }
    const coefficient = data.recyclingCoefficient === '' ? 0 : Number(data.recyclingCoefficient)
    if (!(coefficient >= 0 && coefficient <= 1)) { error.value = '回收系数应在 0–1 之间'; return }
  }
  saving.value = true
  try {
    const body = data.kind === 'build'
      ? {
          name: String(data.name).trim(),
          category: data.category,
          materialUnit: String(data.unit).trim(),
          emissionFactor: Number(data.emissionFactor),
          recyclingFactor: data.recyclingFactor === '' ? 0 : Number(data.recyclingFactor),
          recyclingCoefficient: data.recyclingCoefficient === '' ? 0 : Number(data.recyclingCoefficient),
        }
      : {
          vehicleName: String(data.name).trim(),
          energyType: data.energyType,
          emissionFactor: Number(data.emissionFactor),
        }
    await apiRequest(`/projects/${projectId.value}/${data.kind === 'build' ? 'build-factors' : 'transport-factors'}`, { method: 'POST', body })
    await props.refresh?.()
    message.value = data.kind === 'build' ? '建材因子已保存，新增建材记录时可直接选择。' : '运输因子已保存，新增运输记录时可直接选择。'
    const kind = data.kind
    form.value = { ...emptyForm(), kind }
    setTimeout(() => { message.value = '' }, 4000)
  } catch (e) {
    error.value = e.message || '保存失败，请重试'
  } finally {
    saving.value = false
  }
}
</script>
<template>
<section v-if="page==='因子配置'" class="factor-page" :class="{ 'factor-page-embedded': embedded }">
  <div v-if="!embedded" class="page-title">
    <div>
      <div class="eyebrow">配置中心 · {{projectName}}</div>
      <h1>因子配置</h1>
      <p>按需填报项目自有排放因子；区域电网因子按国家公布值只读展示。</p>
    </div>
  </div>

  <div class="factor-layout">
    <article class="wcard">
      <header class="wcard-head">
        <div><h2>新增碳排放因子</h2><p>保存后立即生效，新增阶段记录时可直接选择该因子。</p></div>
        <span class="wcard-hint">填报</span>
      </header>
      <div class="wcard-body">
        <div v-if="message" class="factor-banner success"><CheckCircle2 :size="17"/>{{message}}</div>
        <div v-if="error" class="factor-banner error" role="alert">{{error}}</div>
        <form class="info-form factor-form" @submit.prevent="submit">
          <label class="span-2">因子类型
            <select v-model="form.kind">
              <option value="build">建材排放因子</option>
              <option value="transport">运输车辆因子</option>
            </select>
          </label>

          <template v-if="form.kind==='build'">
            <label>材料名称<input v-model="form.name" maxlength="120" placeholder="例如：C30 商品混凝土"/></label>
            <label>材料类别
              <select v-model="form.category"><option v-for="c in CATEGORIES" :key="c" :value="c">{{c}}</option></select>
            </label>
            <label>计量单位<input v-model="form.unit" maxlength="20" placeholder="例如：t / m³ / ㎡"/></label>
            <label>排放因子（kgCO₂e/单位）<input v-model="form.emissionFactor" type="number" min="0" step="any" placeholder="例如：295"/></label>
            <label>回收因子（kgCO₂e/单位，选填）<input v-model="form.recyclingFactor" type="number" min="0" step="any" placeholder="可回收材料填写"/></label>
            <label>回收系数（0–1，选填）<input v-model="form.recyclingCoefficient" type="number" min="0" max="1" step="any" placeholder="例如：0.8"/></label>
          </template>

          <template v-else>
            <label>车辆名称<input v-model="form.name" maxlength="120" placeholder="例如：重型柴油货车（载重 30t）"/></label>
            <label>能源类型
              <select v-model="form.energyType"><option v-for="t in ENERGY_TYPES" :key="t" :value="t">{{t}}</option></select>
            </label>
            <label class="span-2">排放因子（kgCO₂e/(t·km)）<input v-model="form.emissionFactor" type="number" min="0" step="any" placeholder="例如：0.078"/></label>
          </template>

          <div class="span-2 factor-form-actions">
            <button type="submit" class="primary-btn" :disabled="saving"><Save :size="16"/>{{saving?'保存中…':'保存因子'}}</button>
            <button type="button" class="outline-btn" :disabled="saving" @click="form=emptyForm()"><Plus :size="16"/>清空重填</button>
          </div>
        </form>
      </div>
    </article>

    <article class="wcard">
      <header class="wcard-head">
        <div><h2>区域电网碳排放因子</h2><p>{{factorYear}} 年公布值，按省级行政区归属区域匹配，只读不可修改。</p></div>
        <span class="wcard-hint">只读</span>
      </header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable factor-region-table">
          <thead><tr><th>区域</th><th>所含省级行政区</th><th>区域电网碳因子（kgCO₂/kWh）</th></tr></thead>
          <tbody>
            <tr v-for="row in regionRows" :key="row.name">
              <td><b>{{row.name}}</b></td>
              <td class="factor-region-provinces">{{row.provinces}}</td>
              <td class="tabular-nums">{{n(row.factor,4)}}</td>
            </tr>
          </tbody>
        </table></div>
        <div class="info-note"><Info :size="17"/><span>项目实际取用的因子由「项目信息」中的省份与核算期自动匹配；未公布年度沿用最近公布值。</span></div>
      </div>
    </article>
  </div>
</section>
</template>
<script setup>
import { computed, ref, toRaw, watch } from 'vue'
import { ArrowLeft, ImagePlus, Save, Trash2 } from 'lucide-vue-next'
import { apiRequest } from './api.js'
import {
  ACCOUNTING_YEARS, PROVINCES, regionalFactor, regionalFactorDetail, regionalFactorLabel,
} from './data/regionGridFactors.js'
import { citiesOfProvince } from './data/provinceCities.js'

/* 项目信息页：结构与 proto-App.vue 的「项目信息」section 逐块一致。
   - 表单状态由本组件自己持有，用 watch(props.project, immediate) 从项目对象回填；
   - 保存成功后 emit('saved', 更新后的项目)，失败交给父组件 emit('notify', 消息) 弹 toast；
   - 项目图片字符串仍由父组件持有（项目概览页共用），这里只通过 props.image 显示，
     上传/删除后 emit('image-changed', 新图片字符串)（删除时传空串）。 */
const props = defineProps({
  project: { type: Object, default: null },
  image: { type: String, default: '' },
})
const emit = defineEmits(['saved', 'image-changed', 'notify', 'navigate'])

const buildingTypes = ['公共建筑', '居住建筑', '工业建筑', '其他']
const scopeItems = [{ title: '建材生产阶段', desc: '水泥、钢材、混凝土、玻璃等主要建材的生产与上游运输碳排放。' }, { title: '运输配送阶段', desc: '建材从供应商到施工现场的公路运输产生的碳排放。' }, { title: '现场施工阶段', desc: '施工用电、柴油、汽油等能源消耗产生的碳排放。' }, { title: '回收处置阶段', desc: '建筑废料回收与再生利用带来的减碳量核算。' }]
const guideSteps = ['先完善项目基本信息与核算边界，再进入各阶段页面录入活动数据。', '在阶段页新增记录或导入 Excel 清单，保存后即可继续修改。', '完成四个阶段数据后，在碳排放分析与成本分析页核对核算结果。', '确认无误后在导出报告页生成报告。']

const saving = ref(false)
const infoImageInput = ref(null)

/* 项目对象 → 表单模型；核算期优先取其中的 4 位年份（沿用抽取前 openProject 的回填规则） */
function formOf(project) {
  const period = String(project?.accountingPeriod || '')
  const year = (period.match(/\d{4}/) || [])[0]
  return {
    name: project?.projectName || '',
    province: project?.province || '',
    city: project?.cityDistrict || '',
    area: String(project?.buildingArea ?? ''),
    floors: project?.floorCount || '',
    height: project?.buildingHeight || '',
    buildingType: project?.buildingType || '公共建筑',
    structure: project?.structureType || '',
    life: project?.designLife || '',
    start: project?.startDate || '',
    end: project?.plannedCompletionDate || '',
    manager: project?.projectManager || '',
    standard: project?.accountingStandard || 'GB/T 51366-2019',
    period: ACCOUNTING_YEARS.includes(Number(year)) ? String(year) : period,
    energy: project?.primaryEnergySystems || '',
    gridFactor: project?.gridEmissionFactor == null ? '' : String(project.gridEmissionFactor),
    gridYear: project?.gridEmissionFactorYear == null ? '' : String(project.gridEmissionFactorYear),
  }
}

const form = ref(formOf(null))
/* 保存成功后父组件回填的正是本组件刚抛出的对象（props 拿到的是它的响应式代理，用 toRaw 比对），
   此时不重建表单，避免把用户此刻的输入冲掉 */
let savedProject = null
watch(() => props.project, project => {
  if (project && toRaw(project) === savedProject) {
    savedProject = null
    return
  }
  form.value = formOf(project)
}, { immediate: true })

/* 区域电网因子：仅按省份 + 核算期自动匹配，不提供手动覆盖。 */
const regionalFactorText = computed(() => {
  const matched = regionalFactor(form.value.province, form.value.period)
  if (!matched) return form.value.province ? '未匹配到该省份的区域因子' : '请先选择省份'
  return regionalFactorLabel(form.value.province, form.value.period)
})
const regionalFactorHint = computed(() => regionalFactorDetail(form.value.province, form.value.period))

/* 省份或核算期变化时，按区域表写入因子值与年份 */
function applyRegionalFactor() {
  const matched = regionalFactor(form.value.province, form.value.period)
  if (!matched) {
    form.value.gridFactor = ''
    form.value.gridYear = ''
    return
  }
  form.value.gridFactor = matched.factor.toFixed(4)
  form.value.gridYear = String(matched.factorYear)
}

/* 换省份时清空已填城市，避免出现「广东省 杭州市」这类矛盾组合 */
function changeProvince() {
  form.value.city = ''
  applyRegionalFactor()
}

/* 「市/区」用省份联动的固定选项 */
const infoCityOptions = computed(() => citiesOfProvince(form.value.province))

function backToOverview() {
  emit('navigate', '项目概览')
}

async function save() {
  if (!props.project?.id) return
  saving.value = true
  try {
    const f = form.value
    const area = Number(String(f.area).replaceAll(',', ''))
    if (!(area > 0)) throw new Error('建筑面积必须大于 0')
    const data = {
      projectName: f.name.trim(),
      province: f.province,
      cityDistrict: f.city,
      address: [f.province, f.city].filter(Boolean).join(' '),
      buildingType: f.buildingType,
      buildingArea: area,
      floorCount: f.floors,
      buildingHeight: f.height,
      structureType: f.structure,
      designLife: f.life,
      startDate: f.start,
      plannedCompletionDate: f.end,
      projectManager: f.manager,
      accountingStandard: f.standard,
      accountingPeriod: f.period,
      primaryEnergySystems: f.energy,
      gridEmissionFactor: f.gridFactor === '' ? null : Number(f.gridFactor),
      gridEmissionFactorYear: f.gridYear === '' ? null : Number(f.gridYear),
    }
    const updated = await apiRequest(`/projects/${props.project.id}`, { method: 'PATCH', body: data })
    savedProject = updated
    emit('saved', updated)
  } catch (error) {
    emit('notify', error.message)
  } finally {
    saving.value = false
  }
}

function openInfoImagePicker() {
  infoImageInput.value?.click()
}

async function loadProjectImage(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    if (!props.project?.id) throw new Error('请先打开项目')
    if (file.size > 10 * 1024 * 1024) throw new Error('图片不能超过 10MB')
    const body = new FormData()
    body.append('file', file)
    const updated = await apiRequest(`/projects/${props.project.id}/model-image`, { method: 'POST', body })
    emit('image-changed', updated.modelImage || '')
    emit('notify', '项目图片已上传')
  } catch (error) {
    emit('notify', error.message)
  } finally {
    event.target.value = ''
  }
}

async function removeProjectImage() {
  try {
    if (!props.project?.id) return
    await apiRequest(`/projects/${props.project.id}/model-image`, { method: 'DELETE' })
    emit('image-changed', '')
    if (infoImageInput.value) infoImageInput.value.value = ''
    emit('notify', '图片已删除')
  } catch (error) {
    emit('notify', error.message)
  }
}
</script>

<template>
  <section class="info-page">
    <div class="page-title">
      <div><div class="eyebrow">项目资料 · {{ project?.projectName }}</div><h1>项目信息</h1>
        </div>
      <div class="title-actions">
        <button class="outline-btn" @click="backToOverview"><ArrowLeft :size="16"/>返回项目概览</button>
        <button class="primary-btn" :disabled="saving" @click="save"><Save :size="16"/>{{ saving ? '保存中…' : '保存信息' }}</button>
      </div>
    </div>
    <div class="info-layout">
      <div class="info-stack">
        <article class="wcard">
          <header class="wcard-head"><h2>基本信息</h2></header>
          <div class="wcard-body">
            <div class="info-form">
              <label class="span-2">项目名称<input v-model="form.name" placeholder="请输入项目名称"/></label>
              <label>省份<select v-model="form.province" @change="changeProvince"><option value="">请选择省份</option><option v-for="p in PROVINCES" :key="p" :value="p">{{p}}</option></select></label>
              <label>市 / 区<select v-model="form.city" :disabled="!form.province"><option value="">{{form.province?'请选择城市':'请先选择省份'}}</option><option v-if="form.city && !infoCityOptions.includes(form.city)" :value="form.city">{{form.city}}（历史填写）</option><option v-for="c in infoCityOptions" :key="c" :value="c">{{c}}</option></select></label>
              <label>建筑类型 / 功能<select v-model="form.buildingType"><option v-for="t in buildingTypes" :key="t">{{t}}</option></select></label>
              <label>总建筑面积（㎡）<input v-model="form.area" type="number" min="0.000001" placeholder="例如：48600"/></label>
              <label>楼层数<input v-model="form.floors" placeholder="例如：地上18层 / 地下2层"/></label>
              <label>建筑高度（米）<input v-model="form.height" placeholder="例如：45"/></label>
              <label>结构形式<input v-model="form.structure" placeholder="如 框架剪力墙结构"/></label>
              <label>设计使用年限<input v-model="form.life" placeholder="如 50 年"/></label>
              <label>核算期<select v-model="form.period" @change="applyRegionalFactor"><option value="">请选择核算年度</option><option v-for="y in ACCOUNTING_YEARS" :key="y" :value="String(y)">{{y}} 年度</option><option v-if="form.period && !ACCOUNTING_YEARS.includes(Number(form.period))" :value="form.period">{{form.period}}（历史填写）</option></select></label>
              <label class="span-2">主要能源系统<input v-model="form.energy" placeholder="电力、柴油、汽油"/></label>
              <label class="span-2">电网排放因子（按省份自动匹配区域电网）
                <input :value="regionalFactorText" readonly :title="regionalFactorHint" placeholder="选择省份与核算期后自动匹配"/>
              </label>
            </div>
          </div>
        </article>
        <article class="wcard info-image-card">
          <header class="wcard-head"><h2>项目图片</h2></header>
          <input ref="infoImageInput" class="image-input" type="file" accept="image/*" @change="loadProjectImage"/>
          <div class="wcard-body">
            <div class="project-image-frame info-image-frame">
              <img v-if="image" :src="image" alt="项目图片"/>
              <div v-if="image" class="image-actions">
                <button type="button" @click="openInfoImagePicker"><ImagePlus :size="14"/>替换</button>
                <button type="button" class="danger" @click="removeProjectImage"><Trash2 :size="14"/>删除</button>
              </div>
              <div v-else class="model-placeholder"><div class="building-model"><span></span><span></span><span></span><span></span></div><b>项目图片预览</b><small>上传项目照片作为项目封面与报告封面</small><button @click="openInfoImagePicker">选择图片</button></div>
            </div>
          </div>
        </article>
      </div>
      <div class="info-side">
        <article class="wcard">
          <header class="wcard-head"><h2>项目周期与负责人</h2></header>
          <div class="wcard-body">
            <div class="info-form">
              <label>开工日期<input v-model="form.start" type="date"/></label>
              <label>竣工日期<input v-model="form.end" type="date"/></label>
              <label>项目负责人<input v-model="form.manager" placeholder="请输入负责人"/></label>
              <label>核算标准<select v-model="form.standard"><option value="GB/T 51366-2019">《建筑碳排放计算标准》 GB/T 51366-2019</option><option v-if="form.standard && form.standard !== 'GB/T 51366-2019'">{{form.standard}}</option></select></label>
            </div>
          </div>
        </article>
        <article class="wcard">
          <header class="wcard-head"><h2>核算范围</h2></header>
          <div class="wcard-body">
            <div class="scope-list"><div v-for="(s,i) in scopeItems" :key="s.title" class="scope-item"><span class="scope-index">0{{i+1}}</span><div><b>{{s.title}}</b><small>{{s.desc}}</small></div></div></div>
          </div>
        </article>
        <article class="wcard">
          <header class="wcard-head"><h2>填写说明</h2></header>
          <div class="wcard-body"><ol class="guide-steps"><li v-for="step in guideSteps" :key="step">{{step}}</li></ol></div>
        </article>
      </div>
    </div>
  </section>
</template>
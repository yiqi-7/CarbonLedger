<script setup>
import { computed, ref, watch } from 'vue'
import { ChartPie, CircleGauge, Download, FileDown, Info, Wallet, Coins, Building2, TrendingUp, CheckCircle2 } from 'lucide-vue-next'
import { useWorkspace, number as n } from './useWorkspace.js'

const props = defineProps({ page: String, project: Object, workspace: Object, refresh: Function, mode: String })
const emit = defineEmits(['navigate'])
const { error, busy, summary, count, download } = useWorkspace(props)

const isCost = computed(() => (props.mode || (props.page === '成本分析' ? 'cost' : 'emission')) === 'cost')
const projectName = computed(() => props.project?.projectName || props.project?.name || '未命名项目')
const period = computed(() => String(props.project?.accountingPeriod || '').trim() || '核算周期未填写')
const buildingArea = computed(() => Number(props.project?.buildingArea) || 0)
const hasData = computed(() => count.value > 0)
const netEmission = computed(() => Number(summary.value.emission?.netEmission) || 0)
const unitAreaEmission = computed(() => Number(summary.value.emission?.unitAreaNetEmission) || 0)
const outputEmission = computed(() => summary.value.emission?.emissionPerOutputValue ?? null)
const netCost = computed(() => Number(summary.value.cost?.netCostWanYuan) || 0)

const notice = ref('')
let toastTimer
function toast(message) {
  notice.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { notice.value = '' }, 2400)
}
watch(error, value => { if (value) toast(value) })

/* 四阶段排放：施工按 kg→t 换算，回收按减碳量取负。 */
const emissionValues = computed(() => {
  const source = summary.value
  return [
    { key: 'build', name: '建材生产', color: '#4b8fe2', note: '水泥、钢材、玻璃等材料生产排放', value: Number(source.build?.totalEmission) || 0 },
    { key: 'transport', name: '运输配送', color: '#5fb4d4', note: '材料公路运输与车辆记录排放', value: Number(source.transport?.totalEmission) || 0 },
    { key: 'construction', name: '现场施工', color: '#8ea9e8', note: '施工用电与化石能源消耗排放', value: (Number(source.construction?.totalEmission) || 0) / 1000 },
    { key: 'recycling', name: '回收减碳', color: '#66c9ab', note: '建筑废料回收处置带来的减碳量', value: -(Number(source.recycling?.totalReduction) || 0) },
  ]
})
/* 饼图与占比只计三个排放阶段：回收减碳是负值，混入占比会让份额失去意义。 */
const emissionComposition = computed(() => {
  const rows = emissionValues.value.filter(row => row.key !== 'recycling')
  const gross = rows.reduce((total, row) => total + Math.abs(row.value), 0)
  return rows.map(row => ({
    ...row,
    magnitude: Math.abs(row.value),
    share: gross > 0 ? Math.abs(row.value) / gross * 100 : 0,
  }))
})
const emissionDonut = computed(() => {
  const rows = emissionComposition.value
  if (!rows.some(row => row.share > 0)) return '#edf3fa'
  let offset = 0
  return `conic-gradient(${rows.map(row => {
    const from = offset
    offset += row.share
    return `${row.color} ${from}% ${offset}%`
  }).join(', ')})`
})
const maxEmission = computed(() => Math.max(0, ...emissionValues.value.map(row => Math.abs(row.value))))
const emissionBars = computed(() => emissionValues.value.map((row, index) => ({
  ...row,
  recycle: index === 3,
  percent: maxEmission.value > 0 ? Math.max(Math.abs(row.value) / maxEmission.value * 100, row.value !== 0 ? 1 : 0) : 0,
})))
const positiveEmission = computed(() => emissionValues.value.slice(0, 3).reduce((total, row) => total + row.value, 0))
const buildShare = computed(() => positiveEmission.value > 0 ? emissionValues.value[0].value / positiveEmission.value * 100 : 0)
const reductionShare = computed(() => positiveEmission.value > 0 ? Math.abs(emissionValues.value[3].value) / positiveEmission.value * 100 : 0)

const emissionMetrics = computed(() => {
  const [build, transport, construction, recycling] = emissionValues.value
  const hint = hasData.value
    ? `四阶段核算结果：建材 ${n(build.value, 2)} + 运输 ${n(transport.value, 2)} + 施工 ${n(construction.value, 2)} − 回收减碳 ${n(Math.abs(recycling.value), 2)}`
    : '暂无活动数据，录入后自动生成核算结果'
  return [
    { label: '净排放', value: hasData.value ? n(netEmission.value, 2) : '—', unit: 'tCO₂e', hint, icon: ChartPie },
    {
      label: '单位面积排放',
      value: hasData.value && buildingArea.value > 0 ? n(unitAreaEmission.value, 2) : '—',
      unit: 'kgCO₂e/㎡',
      hint: hasData.value && buildingArea.value > 0
        ? `净排放 ${n(netEmission.value, 2)} tCO₂e ÷ 建筑面积 ${n(buildingArea.value, 0)} ㎡`
        : '暂无活动数据或建筑面积未填写',
      icon: CircleGauge,
    },
  ]
})

const materialRows = computed(() => {
  const details = Array.isArray(summary.value.emission?.buildMaterialDetails) ? summary.value.emission.buildMaterialDetails : []
  const rows = details.map(detail => ({ ...detail, sharePercent: Number(detail.share) || 0 }))
  const maxShare = Math.max(0, ...rows.map(row => row.sharePercent))
  return rows.slice(0, 5).map(row => ({ ...row, percent: maxShare > 0 ? row.sharePercent / maxShare * 100 : 0 }))
})

const costStageValues = computed(() => {
  const list = Array.isArray(summary.value.cost?.costStages) ? summary.value.cost.costStages : []
  const byId = {}
  for (const stage of list) if (stage && stage.id) byId[stage.id] = stage
  const definitions = [
    { id: 'build', name: '建材生产', color: '#4b8fe2', alt: false },
    { id: 'transport', name: '运输配送', color: '#5fb4d4', alt: true },
    { id: 'construction', name: '施工建造', color: '#8ea9e8', alt: false },
    { id: 'recycling', name: '回收利用', color: '#66c9ab', alt: true },
  ]
  return definitions.map(definition => ({
    ...definition,
    name: byId[definition.id]?.name || definition.name,
    value: Number(byId[definition.id]?.costWanYuan) || 0,
  }))
})
const maxCost = computed(() => Math.max(0, ...costStageValues.value.map(row => Math.abs(row.value))))
/* 成本对比图以零线为界：正成本向上，回收残值抵扣（负值）向下。
   正负分段各自取最大值定比例，两段互不挤压。 */
const costStages = computed(() => {
  const values = costStageValues.value
  const maxUp = Math.max(0, ...values.filter(row => row.value > 0).map(row => row.value))
  const maxDown = Math.max(0, ...values.filter(row => row.value < 0).map(row => Math.abs(row.value)))
  const positiveTotal = values.reduce((total, row) => total + Math.max(row.value, 0), 0)
  return values.map(row => ({
    ...row,
    negative: row.value < 0,
    upPercent: row.value > 0 && maxUp > 0 ? row.value / maxUp * 100 : 0,
    downPercent: row.value < 0 && maxDown > 0 ? Math.abs(row.value) / maxDown * 100 : 0,
    share: positiveTotal > 0 && row.value > 0 ? row.value / positiveTotal * 100 : null,
  }))
})
/* 成本构成只列三个建造阶段，回收残值单独一行说明，不参与占比。 */
const costComposition = computed(() => costStages.value.filter(row => row.value > 0))
const recyclingCostStage = computed(() => costStages.value.find(row => row.value < 0) || null)
const topCostStage = computed(() => costStages.value.reduce((best, row) => row.value > best.value ? row : best, costStages.value[0]))
const costNote = computed(() => hasData.value
  ? `净成本 ${n(netCost.value, 2)} 万元，${topCostStage.value?.name || '建材生产'}阶段成本最高；回收残值单独抵扣，不计入成本构成占比。`
  : '当前项目尚无成本数据，录入后自动生成分析结果。')

/* 阶段汇总表：排放量来自 summary 四阶段，成本取 costStages，单位面积按建筑面积换算。 */
/* 阶段汇总表的占比同样只按三个排放阶段计算，回收减碳行不给占比。 */
const stageSummaryRows = computed(() => {
  const area = buildingArea.value
  const costById = Object.fromEntries(costStageValues.value.map(row => [row.id, row.value]))
  const rows = emissionValues.value.map(row => ({
    key: row.key,
    name: row.name,
    emission: row.value,
    unitArea: area > 0 ? row.value * 1000 / area : null,
    cost: costById[row.key] ?? 0,
    reduction: row.key === 'recycling',
  }))
  const gross = rows.filter(row => !row.reduction).reduce((total, row) => total + Math.abs(row.emission), 0)
  return rows.map(row => ({ ...row, share: row.reduction || gross <= 0 ? null : Math.abs(row.emission) / gross * 100 }))
})

const costMetrics = computed(() => {
  const cost = summary.value.cost || {}
  const top = cost.topBuildMaterial
  const area = buildingArea.value
  return [
    {
      label: '净成本',
      value: hasData.value ? n(cost.netCostWanYuan, 2) : '—',
      unit: '万元',
      hint: hasData.value ? '四个阶段成本合计，回收残值已抵扣' : '暂无活动数据',
      icon: Wallet,
    },
    {
      label: '最高成本建材',
      value: top?.materialName || '—',
      unit: '',
      hint: top ? `成本 ${n(top.totalPrice, 2)} 万元，占建材成本的 ${n(top.shareOfBuildCost, 1)}%` : '暂无建材成本记录',
      icon: Coins,
    },
    {
      label: '单位面积成本',
      value: hasData.value && area > 0 ? n(cost.unitAreaNetCostYuanPerM2, 2) : '—',
      unit: '元/㎡',
      hint: hasData.value && area > 0
        ? `净成本 ${n(cost.netCostWanYuan, 2)} 万元 ÷ 建筑面积 ${n(area, 0)} ㎡`
        : '暂无活动数据或建筑面积未填写',
      icon: Building2,
    },
    {
      label: '单位碳排成本',
      value: n(cost.costPerEmissionYuanPerTCO2e, 2),
      unit: '元/tCO₂e',
      hint: !hasData.value
        ? '暂无活动数据'
        : cost.costPerEmissionYuanPerTCO2e == null
          ? '净排放非正，暂不计算单位碳排成本'
          : `净成本 ${n(cost.netCostWanYuan, 2)} 万元 ÷ 净排放 ${n(netEmission.value, 2)} tCO₂e`,
      icon: TrendingUp,
    },
  ]
})

const buildMaterials = computed(() => {
  const list = Array.isArray(props.workspace?.buildMaterials) ? props.workspace.buildMaterials : []
  const buildCost = Number(summary.value.cost?.buildCost)
  const buildTotal = Number.isFinite(buildCost) && buildCost > 0
    ? buildCost
    : list.reduce((total, row) => total + (Number(row.totalPrice) || 0), 0)
  const projectCost = Number(summary.value.cost?.netCostWanYuan)
  const legacyProjectCost = Number(summary.value.cost?.totalCost)
  const projectTotal = Number.isFinite(projectCost) && projectCost > 0
    ? projectCost
    : Number.isFinite(legacyProjectCost) && legacyProjectCost > 0
      ? legacyProjectCost
      : list.reduce((total, row) => total + (Number(row.totalPrice) || 0), 0)
  return [...list]
    .sort((left, right) => (Number(right.totalPrice) || 0) - (Number(left.totalPrice) || 0))
    .map(row => ({
      id: row.id,
      materialName: row.materialName || '—',
      type: row.type || '—',
      quantity: row.quantity,
      unit: row.unit || '—',
      totalPrice: Number(row.totalPrice) || 0,
      shareOfBuildCost: buildTotal > 0 ? (Number(row.totalPrice) || 0) / buildTotal * 100 : 0,
      shareOfProjectCost: projectTotal > 0 ? (Number(row.totalPrice) || 0) / projectTotal * 100 : 0,
    }))
})

async function exportDetail() {
  await download('reports/current/excel', `${projectName.value}-分析明细.xlsx`)
  if (!error.value) toast('分析明细已开始下载')
}
</script>

<template>
<section :class="isCost ? 'cost-page' : 'analysis-page'">
  <template v-if="!isCost">
    <div class="page-title">
      <div>
        <div class="eyebrow">数据分析 · {{ projectName }} · {{ period }}</div>
        <h1>排放分析</h1>
        <p>汇总四个生命周期阶段的排放与回收减碳，用于核对项目碳排放强度与建材构成。</p>
      </div>
      <div class="title-actions">
        <button class="outline-btn" :disabled="busy" @click="exportDetail"><Download :size="16"/>导出分析明细</button>
      </div>
    </div>
    <div class="metric-grid two">
      <article v-for="m in emissionMetrics" :key="m.label" class="metric-card">
        <div class="metric-top"><span class="metric-label">{{ m.label }}</span><span class="metric-icon"><component :is="m.icon" :size="18"/></span></div>
        <div class="metric-value">{{ m.value }} <i>{{ m.unit }}</i></div>
        <p class="metric-hint">{{ m.hint }}</p>
      </article>
    </div>
    <div v-if="!hasData" class="info-note analysis-empty-note"><Info :size="17"/><span>当前项目尚无活动数据，录入后自动生成分析结果。</span></div>
    <div class="analysis-grid">
      <div class="analysis-col">
        <article class="wcard">
          <header class="wcard-head"><div><h2>排放构成</h2><p>建材生产、运输配送、现场施工三阶段占比；回收减碳单独列示。</p></div><span class="wcard-hint">三阶段合计 {{ n(positiveEmission, 2) }} tCO₂e</span></header>
          <div class="wcard-body">
            <div class="chart-line">
              <div class="donut" :style="{background: emissionDonut}"><div class="donut-hole"><b>{{ n(positiveEmission, 2) }}</b><small>tCO₂e 三阶段排放</small></div></div>
              <div class="legend-list">
                <div v-for="c in emissionComposition" :key="c.name">
                  <i :style="{background: c.color}"></i>
                  <span>{{ c.name }}</span>
                  <b>{{ n(c.magnitude, 2) }} <small>tCO₂e</small></b>
                  <small class="legend-share">{{ n(c.share, 1) }}%</small>
                </div>
              </div>
            </div>
            <div class="table-wrap"><table class="wtable">
              <thead><tr><th>阶段</th><th>排放量（tCO₂e）</th><th>占比（%）</th><th>说明</th></tr></thead>
              <tbody>
                <tr v-for="c in emissionComposition" :key="c.name + 'row'">
                  <td><b>{{ c.name }}</b></td>
                  <td class="tabular-nums">{{ n(c.magnitude, 2) }}</td>
                  <td><span class="share-pill tabular-nums">{{ n(c.share, 1) }}%</span></td>
                  <td>{{ c.note }}</td>
                </tr>
              </tbody>
            </table></div>
          </div>
        </article>
        <article class="wcard">
          <header class="wcard-head"><div><h2>建材排放明细排名</h2><p>按核算排放从高到低排列，占比为占建材生产阶段排放。</p></div><span class="wcard-hint">前 5 项</span></header>
          <div class="wcard-body">
            <div class="table-wrap"><table class="wtable">
              <thead><tr><th>排名</th><th>建材名称</th><th>类别</th><th>用量（含计量单位）</th><th>核算排放（tCO₂e）</th><th>占建材排放（%）</th></tr></thead>
              <tbody>
                <tr v-for="r in materialRows" :key="r.id ?? r.rank">
                  <td><span class="rank-index tabular-nums">{{ n(r.rank, 0) }}</span></td>
                  <td><b>{{ r.materialName }}</b></td>
                  <td>{{ r.type || '—' }}</td>
                  <td class="tabular-nums">{{ n(r.quantity) }} {{ r.unit || '—' }}</td>
                  <td class="tabular-nums">{{ n(r.emissionAmount, 2) }}</td>
                  <td><span class="inline-share"><span class="inline-share-track"><i :style="{width: r.percent + '%'}"></i></span><small class="tabular-nums">{{ n(r.sharePercent, 1) }}%</small></span></td>
                </tr>
                <tr v-if="!materialRows.length"><td colspan="6" class="empty">暂无建材记录，新增材料后显示排名。</td></tr>
              </tbody>
            </table></div>
          </div>
        </article>
      </div>
      <div class="analysis-col">
        <article class="wcard">
          <header class="wcard-head"><div><h2>各阶段排放与回收减碳</h2><p>条形长度按阶段排放量对比。</p></div></header>
          <div class="wcard-body">
            <div class="wbar-list">
              <div v-for="s in emissionBars" :key="s.name" class="wbar-row" :class="{recycle: s.recycle}">
                <span>{{ s.name }}</span>
                <span class="wbar-track"><i :style="{width: s.percent + '%'}"></i></span>
                <span class="wbar-value">{{ n(s.value, 2) }} <small>tCO₂e</small></span>
              </div>
            </div>
            <div class="info-note"><Info :size="17"/><span>回收减碳单独列示，条形长度按排放量对比，具体扣减口径以核算标准为准。</span></div>
          </div>
        </article>
        <article class="wcard">
          <header class="wcard-head"><div><h2>碳排放强度</h2><p>项目关键强度指标，用于横向对比与目标跟踪。</p></div></header>
          <div class="wcard-body">
            <div class="stat-list">
              <div><span>单位面积排放</span><b>{{ hasData && buildingArea > 0 ? n(unitAreaEmission, 2) : '—' }} <small>kgCO₂e/㎡</small></b></div>
              <div><span>单位产值排放</span><b>{{ n(outputEmission, 3) }} <small>tCO₂e/万元</small></b></div>
              <div><span>建材排放占比</span><b>{{ hasData ? n(buildShare, 1) + '%' : '—' }}</b></div>
              <div><span>回收减碳比例</span><b class="green-text">{{ hasData ? n(reductionShare, 1) + '%' : '—' }}</b></div>
            </div>
          </div>
        </article>
      </div>
    </div>
    <article class="wcard">
      <header class="wcard-head"><div><h2>阶段汇总</h2><p>四个生命周期阶段的排放量、单位面积排放与成本投入。</p></div><span class="wcard-hint">合计 {{ n(netEmission, 2) }} tCO₂e</span></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable">
          <thead><tr><th>阶段</th><th>排放量（tCO₂e）</th><th>单位面积（kgCO₂e/㎡）</th><th>成本（万元）</th><th>排放占比（%）</th></tr></thead>
          <tbody>
            <template v-if="hasData">
              <tr v-for="s in stageSummaryRows" :key="s.key">
                <td><b>{{ s.name }}</b></td>
                <td class="tabular-nums">{{ n(s.emission, 2) }}</td>
                <td class="tabular-nums">{{ n(s.unitArea, 2) }}</td>
                <td class="tabular-nums">{{ n(s.cost, 2) }}</td>
                <td><span v-if="s.share != null" class="share-pill tabular-nums">{{ n(s.share, 1) }}%</span><span v-else class="share-na">不计入</span></td>
              </tr>
              <tr class="stage-table-sum">
                <td>汇总</td>
                <td class="tabular-nums">{{ n(netEmission, 2) }}</td>
                <td class="tabular-nums">{{ n(buildingArea > 0 ? unitAreaEmission : null, 2) }}</td>
                <td class="tabular-nums">{{ n(netCost, 2) }}</td>
                <td><span class="share-pill tabular-nums">100%</span></td>
              </tr>
            </template>
            <tr v-else><td colspan="5" class="empty">当前项目尚无活动数据，录入后自动生成阶段汇总。</td></tr>
          </tbody>
        </table></div>
      </div>
    </article>
  </template>
  <template v-else>
    <div class="page-title">
      <div>
        <div class="eyebrow">数据分析 · {{ projectName }} · {{ period }}</div>
        <h1>成本分析</h1>
        <p>汇总建造阶段的成本投入，对比各阶段成本与建材成本构成。</p>
      </div>
      <div class="title-actions"><button class="outline-btn" :disabled="busy" @click="exportDetail"><FileDown :size="16"/>导出成本明细</button></div>
    </div>
    <div class="metric-grid">
      <article v-for="m in costMetrics" :key="m.label" class="metric-card">
        <div class="metric-top"><span class="metric-label">{{ m.label }}</span><span class="metric-icon"><component :is="m.icon" :size="18"/></span></div>
        <div class="metric-value">{{ m.value }} <i v-if="m.unit">{{ m.unit }}</i></div>
        <p class="metric-hint">{{ m.hint }}</p>
      </article>
    </div>
    <div v-if="!hasData" class="info-note analysis-empty-note"><Info :size="17"/><span>当前项目尚无活动数据，录入后自动生成分析结果。</span></div>
    <div class="cost-layout">
      <article class="wcard">
        <header class="wcard-head"><div><h2>阶段成本对比</h2><p>各生命周期阶段成本投入对比，回收残值抵扣在零线下方。</p></div><span class="wcard-hint">单位：万元</span></header>
        <div class="wcard-body">
          <div class="cost-chart">
            <div v-for="c in costStages" :key="c.id" class="cost-col" :class="{ negative: c.negative }">
              <div class="cost-plot">
                <div class="cost-plot-up">
                  <i v-if="c.upPercent > 0" class="cost-bar" :class="{ alt: c.alt }" :style="{ height: c.upPercent + '%' }"></i>
                </div>
                <div class="cost-plot-down">
                  <i v-if="c.downPercent > 0" class="cost-bar down" :style="{ height: c.downPercent + '%' }"></i>
                </div>
              </div>
              <b>{{ n(c.value, 2) }}</b>
              <span>{{ c.name }}</span>
            </div>
          </div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>成本构成</h2><p>建材、运输、施工三阶段成本占比，回收残值单独抵扣。</p></div></header>
        <div class="wcard-body">
          <div class="cost-stack"><i v-for="c in costComposition" :key="c.id" :style="{width: c.share + '%', background: c.color}"></i></div>
          <div class="legend-list cost-legend">
            <div v-for="c in costComposition" :key="c.id">
              <i :style="{background: c.color}"></i>
              <span>{{ c.name }}</span>
              <b>{{ n(c.value, 2) }} <small>万元</small></b>
              <small class="legend-share">{{ n(c.share, 1) }}%</small>
            </div>
            <div v-if="recyclingCostStage" class="cost-deduct">
              <i class="sw-deduct"></i>
              <span>{{ recyclingCostStage.name }}</span>
              <b class="green-text">{{ n(recyclingCostStage.value, 2) }} <small>万元</small></b>
              <small class="legend-share">不计入</small>
            </div>
          </div>
          <div class="info-note"><Info :size="17"/><span>{{ costNote }}</span></div>
        </div>
      </article>
    </div>
    <article class="wcard cost-table-card">
      <header class="wcard-head"><div><h2>建材成本明细</h2><p>按建材成本从高到低排列，占比为占建材成本合计。</p></div><span class="wcard-hint">{{ n(buildMaterials.length, 0) }} 项材料</span></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable">
          <thead><tr><th>建材名称</th><th>类别</th><th>用量（含计量单位）</th><th>成本（万元）</th><th>占建材成本（%）</th><th>占项目总成本（%）</th></tr></thead>
          <tbody>
            <tr v-for="r in buildMaterials" :key="r.id">
              <td><b>{{ r.materialName }}</b></td>
              <td>{{ r.type }}</td>
              <td class="tabular-nums">{{ n(r.quantity) }} {{ r.unit }}</td>
              <td class="tabular-nums">{{ n(r.totalPrice, 2) }}</td>
              <td><span class="inline-share"><span class="inline-share-track"><i :style="{width: r.shareOfBuildCost + '%'}"></i></span><small class="tabular-nums">{{ n(r.shareOfBuildCost, 1) }}%</small></span></td>
              <td><span class="share-pill tabular-nums">{{ n(r.shareOfProjectCost, 1) }}%</span></td>
            </tr>
            <tr v-if="!buildMaterials.length"><td colspan="6" class="empty">暂无建材成本记录，新增材料后显示明细。</td></tr>
          </tbody>
        </table></div>
      </div>
    </article>
  </template>
  <Transition name="toast"><div v-if="notice" class="toast-message"><CheckCircle2 :size="19"/>{{ notice }}</div></Transition>
</section>
</template>

<style scoped>
.analysis-empty-note { margin: 0 0 20px; }
</style>
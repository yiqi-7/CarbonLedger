<script setup>
import { computed } from 'vue'
import { number as n, stageNames } from './useWorkspace.js'

/* 项目概览：结构与 proto-App.vue 的“项目概览”section 逐块一致，
   仅把原型里的静态示例数据替换为 workspace 真实接口数据。 */
const props = defineProps({
  project: { type: Object, default: () => ({}) },
  workspace: { type: Object, default: () => ({}) },
  projectImage: { type: String, default: '' },
  refresh: { type: Function, default: null },
})
const emit = defineEmits(['navigate', 'pick-image', 'remove-image'])

const DONUT_COLORS = ['#4D8FE9', '#69C4C7', '#63B36C', '#F19B43', '#B49AFF']
const RECYCLE_COLORS = ['#4a90e2', '#69C4C7', '#63B36C', '#F19B43', '#B49AFF']
const COST_STAGE_IDS = ['build', 'transport', 'construction', 'recycling']
const TOTAL_BAR_COLORS = ['#E89223', '#4E89E7', '#E89223', '#63B36C']

const projectName = computed(() => props.project?.projectName || props.project?.name || '未命名项目')
const buildingArea = computed(() => Number(props.project?.buildingArea) || 0)
const summary = computed(() => props.workspace?.summary || {})
const rowsOf = key => (Array.isArray(props.workspace?.[key]) ? props.workspace[key] : [])

const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value))
const zero = value => num(value) ?? 0
const ticksOf = max => [0, 1, 2, 3, 4].map(index => max * (1 - index / 4))

function barPercent(value, max) {
  if (!(max > 0)) return 0
  return Math.round((Math.max(value, 0) / max) * 1000) / 10
}

function donutOf(values, colors = DONUT_COLORS) {
  const total = values.reduce((sum, value) => sum + Math.abs(Number(value) || 0), 0)
  if (!total) return '#233b56'
  let at = 0
  const stops = values.map((value, index) => {
    const from = at
    at += (Math.abs(Number(value) || 0) / total) * 100
    return `${colors[index % colors.length]} ${from}% ${at}%`
  })
  return `conic-gradient(${stops.join(',')})`
}

/* 数值标签避让（与原型 scLayoutLabels 同一套算法），避免真实数据更长时压字。 */
function layoutLabels(items, approxWidth) {
  const widthOf = text => String(text).length * 7 + 10
  const shown = []
  const sorted = [...items].sort((left, right) => (left.xp - right.xp) || ((left.yp ?? 0) - (right.yp ?? 0)))
  for (const item of sorted) {
    const wPct = (widthOf(item.text) / (approxWidth || 520)) * 100
    // 只有横向挤在一起、且纵向也几乎同高时才舍弃，避免把另一条折线的数据挤掉
    const clash = shown.some(prev => (
      Math.abs(prev.xp - item.xp) < (prev.wPct + wPct) / 2 + 0.6
      && Math.abs((prev.yp ?? 0) - (item.yp ?? 0)) < 9
    ))
    if (clash) continue
    shown.push({ ...item, wPct })
  }
  return shown
}

/* ---------- 顶部阶段值 ---------- */
const stages = computed(() => [
  { name: stageNames[0], short: '建材生产', value: zero(summary.value.build?.totalEmission), color: '#55ADD8', reduction: false },
  { name: stageNames[1], short: '建材运输', value: zero(summary.value.transport?.totalEmission), color: '#62B6D2', reduction: false },
  { name: stageNames[2], short: '建造施工', value: zero(summary.value.construction?.totalEmission) / 1000, color: '#F19B43', reduction: false },
  { name: stageNames[3], short: '回收减碳', value: zero(summary.value.recycling?.totalReduction), color: '#67BD79', reduction: true },
])
const netEmission = computed(() => zero(summary.value.emission?.netEmission))
const hasEmission = computed(() => stages.value.some(stage => stage.value !== 0) || netEmission.value !== 0)

/* ---------- 施工碳排放 ---------- */
/* 机械名称里常带规格（75kW / 15t / 1m³），图例与轴标签只保留名称，规格放进 tooltip。 */
const machineNameOnly = value => {
  const text = String(value || '').trim() || '未命名机械'
  const stripped = text
    .replace(/\s*[（(][^）)]*[）)]\s*$/u, '')
    .replace(/\s+\d+(?:\.\d+)?\s*(?:kW|KW|kw|m³|m3|㎡|t|T|吨|kVA|HP|马力|L|升)\s*$/u, '')
    .trim()
  return stripped || text
}
const constructionRows = computed(() => rowsOf('constructionRecords').map((row, index) => ({
  key: row.id ?? index,
  machine: machineNameOnly(row.machineryName),
  name: [row.machineryName, row.standardSpecification].filter(Boolean).join(' ') || '未命名机械',
  value: zero(row.emissionAmount) / 1000,
  cost: zero(row.totalPrice),
})))
const constructionChart = computed(() => {
  const max = Math.max(...constructionRows.value.map(row => row.value), 0)
  return {
    bars: constructionRows.value.map(row => ({ ...row, h: barPercent(row.value, max) })),
    ticks: ticksOf(max),
  }
})
const constructionCostRows = computed(() => [...constructionRows.value].sort((left, right) => right.cost - left.cost))
const constructionCostTotal = computed(() => constructionCostRows.value.reduce((total, row) => total + row.cost, 0))
const constructionCostDonut = computed(() => donutOf(constructionCostRows.value.map(row => row.cost)))

/* ---------- 建材生产碳排放 + 市场价/成交价 ---------- */
const buildRows = computed(() => rowsOf('buildMaterials')
  .map((row, index) => ({
    key: row.id ?? index,
    name: row.materialName || '未命名材料',
    value: zero(row.emissionAmount),
    market: num(row.marketPrice),
    deal: num(row.unitPrice),
  }))
  .sort((left, right) => right.value - left.value)
  .slice(0, 5))
const buildChart = computed(() => {
  const max = Math.max(...buildRows.value.map(row => row.value), 0)
  return {
    bars: buildRows.value.map(row => ({ ...row, h: barPercent(row.value, max) })),
    ticks: ticksOf(max),
  }
})
const priceChart = computed(() => {
  const rows = buildRows.value
  const values = rows.flatMap(row => [row.market, row.deal]).filter(value => value !== null)
  const min = values.length ? Math.min(...values) : 0
  const max = values.length ? Math.max(...values) : 0
  const span = Math.max(max - min, 1)
  const steps = Math.max(rows.length, 2)
  const X = index => 12 + (index / (steps - 1)) * 296
  const Y = value => 8 + (1 - (value - min) / span) * 76
  const runs = key => {
    const result = []
    let current = []
    rows.forEach((row, index) => {
      if (row[key] === null) {
        if (current.length) result.push(current.join(' '))
        current = []
        return
      }
      current.push(`${X(index).toFixed(1)},${Y(row[key]).toFixed(1)}`)
    })
    if (current.length) result.push(current.join(' '))
    return result
  }
  const dots = key => rows.reduce((list, row, index) => (
    row[key] === null ? list : [...list, { x: X(index).toFixed(1), y: Y(row[key]).toFixed(1) }]
  ), [])
  const numericTags = []
  const missingTags = []
  rows.forEach((row, index) => {
    const xp = (X(index) / 320) * 100
    const push = (value, left, kind) => {
      if (value === null) missingTags.push({ text: '—', xp: left, yp: 100, kind })
      else numericTags.push({ text: n(value), xp: left, yp: (Y(value) / 92) * 100, kind })
    }
    push(row.market, xp, 'm')
    push(row.deal, xp, 'd')
  })
  return {
    rows,
    marketRuns: runs('market'),
    dealRuns: runs('deal'),
    marketDots: dots('market'),
    dealDots: dots('deal'),
    tags: [...layoutLabels(numericTags, 520), ...missingTags],
    hasValues: values.length > 0,
  }
})

/* ---------- 运输碳排放 ---------- */
/* 图表轴标签只保留识别用的车辆与货物，载重、运量、运距放进 tooltip。 */
const shortVehicle = value => {
  const text = String(value || '未命名车辆').trim()
  return text.replace(/运输.*$/, '').trim() || text
}
const transportRows = computed(() => rowsOf('transportRecords').map((row, index) => ({
  key: row.id ?? index,
  name: `${row.vehicleName || '未命名车辆'} · ${row.transportedMaterial || '未填写货物'}`,
  vehicle: shortVehicle(row.vehicleName),
  material: row.transportedMaterial || '未填写货物',
  value: zero(row.emissionAmount),
  /* 库里存的是万元；运输总价只有几十元，直接显示万元会变成 0.002，改成元更直观。 */
  price: zero(row.transportTotalPrice) * 10000,
  quantity: num(row.transportQuantity),
  distance: num(row.transportDistance),
})).sort((a, b) => b.value - a.value))
const transportChart = computed(() => {
  const rows = transportRows.value
  const maxBar = Math.max(...rows.map(row => row.value), 0)
  const maxPrice = Math.max(...rows.map(row => row.price), 0)
  const count = rows.length || 1
  /* 柱与折线共用同一百分比坐标系：柱心取等分带中心，折线点也取同一 x，避免错位。 */
  const xPct = index => ((index + 0.5) / count) * 100
  const yPct = value => (maxPrice > 0 ? 16 + (1 - value / (maxPrice * 1.08)) * 68 : 84)
  const dots = rows.map((row, index) => ({ key: row.key, x: xPct(index), y: yPct(row.price), price: row.price }))
  return {
    hasLine: rows.some(row => row.price > 0),
    bars: rows.map(row => ({ ...row, h: barPercent(row.value, maxBar) })),
    line: dots.map(dot => `${dot.x.toFixed(2)},${dot.y.toFixed(2)}`).join(' '),
    dots,
    ticks: ticksOf(maxBar),
  }
})
/* 运输总价量级很小（几十元），按大小自动给足有效位，避免全部显示成 0。 */
const priceText = value => {
  if (!(value > 0)) return '0'
  if (value < 0.01) return value.toFixed(3)
  if (value < 1) return value.toFixed(2)
  return n(value, 1)
}

/* ---------- 项目碳排放总览 ---------- */
const totalChart = computed(() => {
  const items = stages.value.map((stage, index) => ({
    signed: stage.reduction && stage.value !== 0 ? -Math.abs(stage.value) : stage.value,
    color: TOTAL_BAR_COLORS[index],
  }))
  const maxUp = Math.max(...items.map(item => Math.max(item.signed, 0)), 0)
  const maxDown = Math.max(...items.map(item => Math.abs(Math.min(item.signed, 0))), 0)
  /* 正负柱共用一套比例，负值区预留 46 个单位，避免长负柱顶出绘图区。 */
  const scale = Math.min(
    maxUp > 0 ? 120 / maxUp : Infinity,
    maxDown > 0 ? 46 / maxDown : Infinity,
  )
  const BAR_WIDTH = 30, ZERO_Y = 150, STEP = 80, FIRST_CENTER = 40
  const bars = items.map((item, index) => {
    const center = FIRST_CENTER + index * STEP
    const height = Number.isFinite(scale) ? Math.abs(item.signed) * scale : 0
    const negative = item.signed < 0
    return {
      x: center - BAR_WIDTH / 2,
      y: negative ? ZERO_Y : ZERO_Y - height,
      width: BAR_WIDTH,
      height,
      negative,
      fill: item.color,
      tag: negative ? `-${n(Math.abs(item.signed), 1)}` : n(item.signed, 1),
      /* 柱子与下方四等分的阶段标签共用同一组中心点，标签与坐标系不再错位。 */
      tagLeft: (center / 320) * 100,
      tagTop: negative
        ? ((ZERO_Y - 10) / 200) * 100
        : (Math.max(ZERO_Y - height - 10, 4) / 200) * 100,
    }
  })
  return { bars, ticks: ticksOf(maxUp) }
})

/* ---------- 回收减碳 ---------- */
const recyclingRows = computed(() => rowsOf('recyclingRecords')
  .map((row, index) => ({ key: row.id ?? index, name: row.materialName || '未命名材料', value: Math.abs(zero(row.reductionAmount)) }))
  .sort((left, right) => right.value - left.value))
const recyclingTotal = computed(() => zero(summary.value.recycling?.totalReduction))
const recyclingDonut = computed(() => donutOf(recyclingRows.value.map(row => row.value), RECYCLE_COLORS))

/* ---------- 阶段汇总表 ---------- */
const unitAreaOf = value => (value === null ? null : buildingArea.value > 0 ? (value * 1000) / buildingArea.value : null)
const grossStages = computed(() => stages.value.reduce((total, stage) => total + Math.abs(stage.value), 0))
const shareOf = value => {
  if (!(grossStages.value > 0)) return null
  return value === 0 ? 0 : (value / grossStages.value) * 100
}
const costOf = index => {
  const list = Array.isArray(summary.value.cost?.costStages) ? summary.value.cost.costStages : []
  const found = list.find(item => item?.id === COST_STAGE_IDS[index]) || list[index]
  return found ? num(found.costWanYuan) : null
}
const netUnitArea = computed(() => {
  const value = num(summary.value.emission?.unitAreaNetEmission)
  return value === null ? unitAreaOf(netEmission.value) : value
})
const summaryRows = computed(() => {
  const rows = stages.value.map((stage, index) => {
    const emission = stage.reduction && stage.value !== 0 ? -Math.abs(stage.value) : stage.value
    const cost = costOf(index)
    return {
      name: ['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段'][index],
      emission,
      unitArea: unitAreaOf(emission),
      cost: stage.reduction && cost !== null ? (cost === 0 ? 0 : -Math.abs(cost)) : cost,
      share: shareOf(emission),
    }
  })
  rows.push({
    name: '汇总',
    emission: netEmission.value,
    unitArea: netUnitArea.value,
    cost: num(summary.value.cost?.netCostWanYuan),
    share: grossStages.value > 0 ? 100 : null,
    total: true,
  })
  return rows
})
</script>

<template>
<section class="sc-page">
  <div class="sc-kpis">
    <div class="sc-kpi-list">
      <div v-for="stage in stages" :key="stage.name" class="sc-kpi" :title="stage.name">
        <small class="sc-kpi-label">{{ stage.short }}</small>
        <b :style="{ color: stage.color }">{{ stage.reduction && stage.value !== 0 ? '−' : '' }}{{ n(stage.value) }}</b>
        <small class="sc-kpi-unit">tCO₂e</small>
      </div>
      <div class="sc-kpi" title="项目净碳排放">
        <small class="sc-kpi-label">项目净碳排放</small>
        <b style="color:#F4B64E">{{ n(netEmission) }}</b>
        <small class="sc-kpi-unit">tCO₂e</small>
      </div>
    </div>
  </div>

  <div class="sc-grid">
    <article class="sc-panel">
      <header class="sc-head"><i class="sc-dot"></i><h2>施工碳排放</h2></header>
      <div class="sc-legend"><span><i class="sc-sw" style="background:#69C4C7"></i>碳排放量（tCO₂e）</span></div>
      <div v-if="constructionRows.length" class="sc-plot">
        <div class="sc-yaxis"><span v-for="(tick, i) in constructionChart.ticks" :key="i">{{ n(tick, 1) }}</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i v-for="i in 5" :key="i"></i></div>
          <div class="sc-cols">
            <div v-for="bar in constructionChart.bars" :key="bar.key" class="sc-col">
              <b>{{ n(bar.value, 1) }}</b>
              <div class="sc-bar" :style="{ height: bar.h + '%', background: '#DF795D' }"></div>
              <span :title="bar.name">{{ bar.machine }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="sc-empty">暂无施工记录，新增台班后生成图表。</div>
      <template v-if="constructionRows.length">
        <div class="sc-legend sc-legend-sep"><span><i class="sc-sw" style="background:#f5a623"></i>台班总价（万元）</span></div>
        <div class="sc-donut-row">
          <div class="sc-donut" :style="{ background: constructionCostDonut }"><div><b>{{ n(constructionCostTotal, 1) }}</b><small>万元</small></div></div>
          <ul class="sc-legend-list">
            <li v-for="(row, i) in constructionCostRows.slice(0, 5)" :key="row.key"><i :style="{ background: DONUT_COLORS[i % DONUT_COLORS.length] }"></i><span :title="row.name">{{ row.machine }}</span><b>{{ n(row.cost, 1) }}</b></li>
          </ul>
        </div>
      </template>
    </article>

    <article class="sc-panel sc-center">
      <div class="sc-center-body">
        <img v-if="projectImage" :src="projectImage" alt="项目图片"/>
        <div v-else class="sc-placeholder sc-placeholder-upload" role="button" tabindex="0" title="点击导入项目图片"
             @click="emit('pick-image')" @keydown.enter.prevent="emit('pick-image')" @keydown.space.prevent="emit('pick-image')">
          <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 22 24 8l16 14v18a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z"/></svg>
          <b>{{ projectName }}</b>
          <span class="sc-placeholder-actions">
            <button type="button" class="sc-upload-btn" @click.stop="emit('pick-image')">导入图片</button>
          </span>
        </div>
      </div>
      <div class="sc-center-foot">
        <span class="sc-center-name">{{ projectName }}</span>
        <span v-if="projectImage" class="sc-center-actions">
          <button type="button" @click="emit('pick-image')">更换图片</button>
          <button type="button" @click="emit('remove-image')">移除</button>
        </span>
      </div>
    </article>

    <article class="sc-panel">
      <header class="sc-head">
        <i class="sc-dot"></i><h2>建材生产碳排放</h2>
      </header>
      <div class="sc-legend"><span><i class="sc-sw" style="background:#4E89E7"></i>碳排放量（tCO₂e）</span></div>
      <div v-if="buildRows.length" class="sc-plot">
        <div class="sc-yaxis"><span v-for="(tick, i) in buildChart.ticks" :key="i">{{ n(tick, 1) }}</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i v-for="i in 5" :key="i"></i></div>
          <div class="sc-cols">
            <div v-for="bar in buildChart.bars" :key="bar.key" class="sc-col">
              <b>{{ n(bar.value, 1) }}</b>
              <div class="sc-bar" :style="{ height: bar.h + '%', background: '#449CC5' }"></div>
              <span :title="bar.name">{{ bar.name }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="sc-empty">暂无建材记录，新增材料后生成图表。</div>
      <template v-if="buildRows.length">
        <div class="sc-legend sc-legend-sep">
          <span><i class="sc-sw" style="background:#4E89E7"></i>市场价（元）</span>
          <span><i class="sc-sw" style="background:#4ad6b0"></i>成交价（元）</span>
        </div>
        <div v-if="priceChart.hasValues" class="sc-line-wrap">
          <div class="sc-line-plot">
            <svg viewBox="0 0 320 92" preserveAspectRatio="none" role="img" aria-label="市场价与成交价对比折线图">
              <polyline v-for="(points, i) in priceChart.marketRuns" :key="'m' + i" :points="points" fill="none" stroke="#67b7e8" stroke-width="2" vector-effect="non-scaling-stroke"/>
              <polyline v-for="(points, i) in priceChart.dealRuns" :key="'d' + i" :points="points" fill="none" stroke="#4ad6b0" stroke-width="2" vector-effect="non-scaling-stroke"/>
              <g fill="#67b7e8"><circle v-for="(dot, i) in priceChart.marketDots" :key="'md' + i" :cx="dot.x" :cy="dot.y" r="3"/></g>
              <g fill="#4ad6b0"><circle v-for="(dot, i) in priceChart.dealDots" :key="'dd' + i" :cx="dot.x" :cy="dot.y" r="3"/></g>
            </svg>
            <div class="sc-line-tags">
              <span v-for="(tag, i) in priceChart.tags" :key="i" :class="tag.kind === 'm' ? 't-m' : 't-d'" :style="{ left: tag.xp + '%', top: tag.yp + '%' }">{{ tag.text }}</span>
            </div>
          </div>
          <div class="sc-xlabels"><span v-for="row in priceChart.rows" :key="row.key" :title="row.name">{{ row.name }}</span></div>
        </div>
        <div v-else class="sc-empty">暂无报价数据，补充市场价与成交价后生成图表。</div>
      </template>
    </article>

    <article class="sc-panel sc-transport">
      <header class="sc-head"><i class="sc-dot"></i><h2>运输碳排放</h2></header>
      <div class="sc-legend">
        <span><i class="sc-sw" style="background:#69C4C7"></i>碳排放量（tCO₂e）</span>
        <span v-if="transportChart.hasLine"><i class="sc-sw" style="background:#4ad6b0"></i>运输总价（元）</span>
      </div>
      <div v-if="transportRows.length" class="sc-plot">
        <div class="sc-yaxis"><span v-for="(tick, i) in transportChart.ticks" :key="i">{{ n(tick, 1) }}</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i v-for="i in 5" :key="i"></i></div>
          <div class="sc-cols sc-cols-transport">
            <div v-for="bar in transportChart.bars" :key="bar.key" class="sc-col">
              <div class="sc-bar" :class="{ 'sc-bar-low': bar.h < 20 }" :style="{ height: bar.h + '%', background: '#4E89E7' }"><b>{{ n(bar.value, 2) }}</b></div>
            </div>
          </div>
          <svg v-if="transportChart.hasLine" class="sc-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline :points="transportChart.line" fill="none" stroke="#4ad6b0" stroke-width="2" vector-effect="non-scaling-stroke"/>
          </svg>
          <template v-if="transportChart.hasLine">
            <!-- 标记点用 HTML 正圆：SVG 拉伸会把 circle 压成椭圆，这里与折线共用同一百分比坐标 -->
            <div class="sc-line-points" aria-hidden="true">
              <i v-for="dot in transportChart.dots" :key="'p' + dot.key" :style="{ left: dot.x + '%', top: dot.y + '%' }"></i>
            </div>
            <div class="sc-line-tags sc-tags-transport">
              <span v-for="dot in transportChart.dots" :key="'t' + dot.key" :class="{ 'is-low': dot.y > 78 }" :style="{ left: dot.x + '%', top: dot.y + '%' }">{{ priceText(dot.price) }}</span>
            </div>
          </template>
        </div>
      </div>
      <div v-else class="sc-empty">暂无运输记录，新增运输后生成图表。</div>
      <div v-if="transportRows.length" class="sc-xrow">
        <span v-for="row in transportRows" :key="row.key" :title="`${row.name} · ${n(row.quantity)} t · ${n(row.distance)} km`">{{ row.vehicle }}<i>{{ row.material }}</i></span>
      </div>
    </article>

    <article class="sc-panel">
      <header class="sc-head sc-head-center"><i class="sc-dot"></i><h2>项目碳排放总览</h2></header>
      <template v-if="hasEmission">
        <div class="sc-total-line">碳排放量 <b>{{ n(netEmission, 1) }}</b> <small>tCO₂e</small></div>
        <div class="sc-total-plot">
          <svg viewBox="0 0 320 200" preserveAspectRatio="none" role="img" aria-label="各阶段碳排放正负柱状图">
            <g stroke="#264066" stroke-width="1" vector-effect="non-scaling-stroke">
              <line x1="2" y1="30" x2="318" y2="30"/>
              <line x1="2" y1="60" x2="318" y2="60"/>
              <line x1="2" y1="90" x2="318" y2="90"/>
              <line x1="2" y1="120" x2="318" y2="120"/>
            </g>
            <line x1="2" y1="150" x2="318" y2="150" stroke="#3b6a94" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
            <rect v-for="(bar, i) in totalChart.bars" :key="i" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" :fill="bar.fill"/>
          </svg>
          <div class="sc-total-y"><span v-for="(tick, i) in totalChart.ticks" :key="i">{{ n(tick, 1) }}</span></div>
          <div class="sc-total-tags"><span v-for="(bar, i) in totalChart.bars" :key="i" :class="{ 'is-negative': bar.negative }" :style="{ left: bar.tagLeft + '%', top: bar.tagTop + '%' }">{{ bar.tag }}</span></div>
          <div class="sc-total-x"><span>建材生产</span><span>运输</span><span>施工</span><span>回收</span></div>
        </div>
      </template>
      <div v-else class="sc-empty">暂无碳排放记录，录入数据后生成图表。</div>
    </article>

    <article class="sc-panel">
      <header class="sc-head"><i class="sc-dot"></i><h2>回收减碳</h2></header>
      <div v-if="recyclingRows.length" class="sc-recycle-row">
        <div class="sc-donut sc-donut-lg" :style="{ background: recyclingDonut }"><div><b>{{ n(recyclingTotal) }}</b><small>tCO₂e</small></div></div>
        <ul class="sc-legend-list">
          <li v-for="(row, i) in recyclingRows.slice(0, 5)" :key="row.key"><i :style="{ background: RECYCLE_COLORS[i % RECYCLE_COLORS.length] }"></i>{{ row.name }}<b>{{ n(row.value) }} <small>tCO₂e</small></b></li>
        </ul>
      </div>
      <div v-else class="sc-empty">暂无回收记录，新增回收后生成图表。</div>
    </article>
  </div>

  <article class="sc-panel sc-summary">
    <header class="sc-head"><i class="sc-dot"></i><h2>阶段汇总</h2></header>
    <div class="sc-table-wrap">
      <table class="sc-table">
        <thead><tr><th>阶段</th><th>碳排放总量(tCO₂e)</th><th>单位面积碳排放量(kgCO₂e/㎡)</th><th>成本(万元)</th><th>碳排放占比(%)</th></tr></thead>
        <tbody>
          <tr v-for="row in summaryRows" :key="row.name" :class="{ 'sc-table-total': row.total }">
            <td>{{ row.name }}</td>
            <td class="tabular-nums">{{ n(row.emission) }}</td>
            <td class="tabular-nums">{{ n(row.unitArea, 2) }}</td>
            <td class="tabular-nums">{{ n(row.cost, 2) }}</td>
            <td class="tabular-nums">{{ n(row.share, 1) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </article>
</section>
</template>

<style scoped>
/* 仅补原型未覆盖的两处：空态占位与“阶段汇总”表；配色沿用 sc- 面板色板。
   原型概览是整屏仪表盘，新增的汇总表放在栅格之后，页面随内容增高，
   这样短屏下六块面板仍保持原型行高（320px / 300px），不会被表格压扁。 */
.sc-page { height: auto; min-height: calc(100vh - 76px); }
.sc-grid { min-height: 620px; grid-template-rows: minmax(320px, 1.5fr) minmax(300px, 1fr); }
.sc-summary { flex: 0 0 auto; margin-top: 14px; }
.sc-empty { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; padding: 20px 12px; text-align: center; color: #8fb0cc; font-size: 13px; line-height: 1.7; }
.sc-col > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: visible; }
.sc-panel:not(.sc-transport) .sc-plot-area { overflow: visible; }
.sc-legend-list li { overflow-wrap: anywhere; }
.sc-table-wrap { flex: 1 1 auto; min-height: 0; overflow: auto; }
.sc-table { width: 100%; border-collapse: collapse; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.sc-table th { padding: 5px 10px; text-align: right; color: #9fbcd6; font-size: 12px; font-weight: 500; white-space: nowrap; background: transparent; border: 0; border-bottom: 1px solid #28528d; }
.sc-table td { padding: 5px 10px; text-align: right; color: #dbe9f7; white-space: nowrap; border: 0; border-bottom: 1px solid #1c3d5a; }
.sc-table th:first-child, .sc-table td:first-child { text-align: left; }
.sc-table tbody tr:last-child td { border-bottom: 0; }
.sc-table tbody tr:hover { background: transparent; }
.sc-table tbody tr.sc-table-total td { color: #fff; font-weight: 700; background: #143a6f; }
</style>
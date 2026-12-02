<script setup>
import { computed } from 'vue'
import { Plus, PenLine, Trash2 } from 'lucide-vue-next'
import { number as n } from './useWorkspace.js'
/* 因子配置页：结构照搬原型 factor-page，仅把静态因子表替换为项目实际因子。 */
const props = defineProps({ page: String, project: Object, workspace: Object, refresh: Function })
const projectName = computed(() => props.project?.projectName || props.project?.name || '未命名项目')
const buildFactors = computed(() => props.workspace?.factors?.build || [])
const transportFactors = computed(() => props.workspace?.factors?.transport || [])
/* 因子维护接口尚未开放：按钮保持禁用并说明原因，不做任何假的新增/编辑动作。 */
const maintainReason = '因子维护暂未开放：新增建材 / 运输记录时可在表单中选择标准因子'
</script>
<template>
<section v-if="page==='因子配置'" class="factor-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">配置中心 · {{projectName}}</div>
      <h1>因子配置</h1>
      <p>展示当前项目实际使用的建材与运输默认排放因子；维护功能暂未开放，新增记录时可在表单中选择标准因子。</p>
    </div>
    <div class="title-actions"><button class="primary-btn" type="button" disabled :title="maintainReason"><Plus :size="16"/>新增因子</button></div>
  </div>
  <div class="factor-layout">
    <article class="wcard">
      <header class="wcard-head"><div><h2>建材排放因子</h2><p>建材生产阶段默认因子，单位为 kgCO₂e/单位。</p></div><button class="outline-btn" type="button" disabled :title="maintainReason"><Plus :size="16"/>新增因子</button></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable"><thead><tr><th>材料</th><th>类别</th><th>单位</th><th>排放因子（kgCO₂e/单位）</th><th>操作</th></tr></thead><tbody>
          <tr v-for="f in buildFactors" :key="f.id"><td><b>{{f.name}}</b></td><td>{{f.category}}</td><td>{{f.materialUnit}}</td><td>{{n(f.emissionFactor,6)}} <small>kgCO₂e/{{f.materialUnit}}</small></td><td><span class="admin-actions"><button class="mini-btn" type="button" disabled :title="maintainReason"><PenLine :size="14"/>编辑</button><button class="mini-btn reject" type="button" disabled :title="maintainReason"><Trash2 :size="14"/>删除</button></span></td></tr>
          <tr v-if="!buildFactors.length"><td colspan="5" class="empty">暂无项目建材因子。新增建材记录时可直接选择国家标准因子。</td></tr>
        </tbody></table></div>
      </div>
    </article>
    <article class="wcard">
      <header class="wcard-head"><div><h2>运输车辆因子</h2><p>运输配送阶段默认因子，单位为 kgCO₂e/(t·km)。</p></div><button class="outline-btn" type="button" disabled :title="maintainReason"><Plus :size="16"/>新增因子</button></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable"><thead><tr><th>车辆类型</th><th>类别</th><th>单位</th><th>排放因子（kgCO₂e/(t·km)）</th><th>操作</th></tr></thead><tbody>
          <tr v-for="f in transportFactors" :key="f.id"><td><b>{{f.vehicleName}}</b></td><td>{{f.energyType}}</td><td>t·km</td><td>{{n(f.emissionFactor,6)}} <small>kgCO₂e/(t·km)</small></td><td><span class="admin-actions"><button class="mini-btn" type="button" disabled :title="maintainReason"><PenLine :size="14"/>编辑</button><button class="mini-btn reject" type="button" disabled :title="maintainReason"><Trash2 :size="14"/>删除</button></span></td></tr>
          <tr v-if="!transportFactors.length"><td colspan="5" class="empty">暂无项目运输因子。新增运输记录时可直接选择国家标准运输方式。</td></tr>
        </tbody></table></div>
      </div>
    </article>
  </div>
</section>
</template>
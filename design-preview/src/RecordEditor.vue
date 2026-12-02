<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { X, Save } from 'lucide-vue-next'
import { apiRequest } from './api.js'
import { stageNames } from './useWorkspace.js'
const props = defineProps({ stage: Number, busy: Boolean, error: String, factors: Object })
const emit = defineEmits(['close', 'submit'])
const form = reactive({}), transport = ref([]), machinery = ref([])
const fields = computed(() => [
  [{ key:'materialName',label:'材料名称' },{key:'type',label:'材料类别'},{key:'unit',label:'计量单位'},{key:'quantity',label:'用量',type:'number',min:0.000001},{key:'emissionFactor',label:'碳排放因子 (kgCO₂e/单位)',type:'number',min:0},{key:'marketPrice',label:'市场价 (元/单位)',type:'number',min:0,optional:true},{key:'unitPrice',label:'成交价 (元/单位)',type:'number',min:0.000001},{key:'recyclingFactor',label:'回收因子 (kgCO₂e/单位)',type:'number',min:0},{key:'recyclingCoefficient',label:'回收系数 (0–1)',type:'number',min:0}],
  [{key:'standardNo',label:'标准运输方式',type:'transport'},{key:'transportedMaterial',label:'运输货物'},{key:'transportQuantity',label:'运输量 (t)',type:'number',min:0.000001},{key:'transportDistance',label:'运距 (km)',type:'number',min:0.000001},{key:'transportUnitPrice',label:'运输单价 (元/km)',type:'number',min:0}],
  [{key:'standardMachineryNo',label:'标准机械（选择后自动带入能耗因子）',type:'machinery'},{key:'shiftCount',label:'台班数',type:'number',min:1,step:1},{key:'shiftUnitPrice',label:'台班单价 (元)',type:'number',min:0}],
  [{key:'materialName',label:'回收材料名称'},{key:'materialType',label:'材料类别',options:['金属','保温材料','玻璃','其他']},{key:'unit',label:'计量单位'},{key:'recyclingQuantity',label:'回收量',type:'number',min:0.000001},{key:'recyclingFactor',label:'回收因子 (kgCO₂e/单位)',type:'number',min:0},{key:'recyclingCoefficient',label:'回收系数 (0–1)',type:'number',min:0},{key:'recyclingUnitPrice',label:'回收单价 (元/单位)',type:'number',min:0}]
][props.stage] || [])
const catalogError = ref('')
watch(() => props.stage, async () => { Object.keys(form).forEach(key => delete form[key]); Object.assign(form,{unit:'t',recyclingFactor:0,recyclingCoefficient:0,reviewStatus:'DRAFT'}); catalogError.value=''; try { if(props.stage===1 && !transport.value.length) transport.value=await apiRequest('/standards/transport-factors'); if(props.stage===2 && !machinery.value.length) machinery.value=await apiRequest('/standards/construction-machinery') } catch(e) { catalogError.value=e.message } },{immediate:true})
function chooseFactor(e) { const factor=props.factors?.build?.find(f=>f.id===Number(e.target.value)); if(factor) Object.assign(form,{materialName:factor.name,type:factor.category,unit:factor.materialUnit,emissionFactor:factor.emissionFactor,recyclingFactor:factor.recyclingFactor,recyclingCoefficient:factor.recyclingCoefficient}) }
function submit() { const payload={dataSource:form.dataSource||'',reviewStatus:'DRAFT'}; for(const f of fields.value) if(form[f.key]!=='' && form[f.key]!=null) payload[f.key]=f.type==='number'||f.type==='transport'||f.type==='machinery'?Number(form[f.key]):form[f.key]; emit('submit',payload) }
</script>
<template>
<div class="modal-overlay" @click.self="emit('close')"><section class="modal-card record-editor" role="dialog" aria-modal="true" :aria-label="'新增'+stageNames[stage]+'记录'">
<header class="modal-head"><div><h2>新增{{stageNames[stage]}}记录</h2><p>保存后由服务端计算排放与成本，并同步更新项目图表。</p></div><button class="mini-btn" type="button" aria-label="关闭" @click="emit('close')"><X :size="18"/></button></header>
<form @submit.prevent="submit"><div v-if="error||catalogError" class="workspace-error" role="alert">{{error||catalogError}}</div><div class="info-form">
<label v-if="stage===0 && factors?.build?.length" class="span-2">从项目因子配置带入<select @change="chooseFactor"><option value="">选择已有因子或填写下方字段</option><option v-for="f in factors.build" :key="f.id" :value="f.id">{{f.name}} · {{f.materialUnit}}</option></select></label>
<label v-for="f in fields" :key="f.key" :class="{'span-2':f.type==='machinery'||f.type==='transport'}">{{f.label}}
<select v-if="f.options" v-model="form[f.key]" required><option disabled value="">请选择</option><option v-for="v in f.options" :key="v">{{v}}</option></select>
<select v-else-if="f.type==='transport'" v-model="form[f.key]" required><option disabled value="">请选择标准运输方式</option><option v-for="v in transport" :key="v.standardNo" :value="v.standardNo">{{v.name||v.vehicleName}} · {{v.emissionFactorKgPerTonneKm}} kgCO₂e/(t·km)</option></select>
<select v-else-if="f.type==='machinery'" v-model="form[f.key]" required><option disabled value="">请选择标准机械</option><option v-for="v in machinery" :key="v.standardNo" :value="v.standardNo">{{v.name||v.machineryName}} {{v.specification||v.spec}}</option></select>
<input v-else v-model="form[f.key]" :type="f.type||'text'" :required="!f.optional" :min="f.min" :step="f.type==='number'?(f.step||'any'):undefined"/>
</label><label class="span-2">数据来源<input v-model="form.dataSource" maxlength="500" placeholder="例如材料采购清单、现场台班记录（选填）"/></label>
</div><footer class="modal-actions"><button type="button" class="outline-btn" @click="emit('close')">取消</button><button class="primary-btn" :disabled="busy||!!catalogError"><Save :size="16"/>{{busy?'保存中…':'保存记录'}}</button></footer></form>
</section></div>
</template>
<style scoped>
.record-editor{width:min(760px,calc(100vw - 32px));max-height:90vh;overflow:auto;padding:26px;background:#10243e;color:#e8eff7;border:1px solid #29415f;border-radius:14px}.modal-overlay{position:fixed;inset:0;background:#040c19b8;z-index:100;display:flex;align-items:center;justify-content:center}.modal-head{display:flex;justify-content:space-between;gap:16px;margin-bottom:22px}.modal-head h2{margin:0 0 8px;font-size:21px}.modal-head p{color:#aebed2;margin:0;line-height:1.6}.modal-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:24px}.workspace-error{border:1px solid #af6060;color:#ffd1ca;padding:12px;margin-bottom:16px;border-radius:8px}button:disabled{opacity:.5;cursor:not-allowed}.info-form input,.info-form select{width:100%;box-sizing:border-box;min-height:42px;background:#0a1c32;color:#e7eff9;border:1px solid #35516f;border-radius:7px;padding:9px}
</style>

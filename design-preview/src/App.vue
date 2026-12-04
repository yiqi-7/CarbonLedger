<script setup>
import { machineCatalog, transportVehicles } from './data/referenceData.js'
import { ACCOUNTING_YEARS, PROVINCES, regionOfProvince, regionalFactor, regionalFactorLabel, regionalFactorDetail } from './data/regionGridFactors.js'
import { citiesOfProvince } from './data/provinceCities.js'
import OverviewView from './OverviewView.vue'
import StageView from './StageView.vue'
import AnalysisView from './AnalysisView.vue'
import FactorsView from './FactorsView.vue'
import ReportsView from './ReportsView.vue'
import FlipClock from './FlipClock.vue'
const stagePages=['建材碳排放','运输碳排放','施工碳排放','回收减碳']
import { ref, computed, watch } from 'vue'
import { apiRequest } from './api.js'
import { useAuth } from './useAuth.js'
import { Boxes, ClipboardList, Truck, Factory, Recycle, PackageCheck, ChevronRight, ChevronsLeft, ChevronsRight, Plus, Download, Search, CheckCircle2, ImagePlus, Trash2, ArrowLeft, LogIn, LogOut, User, Lock, UserPlus, ShieldCheck, LayoutGrid, Building2, X, Check, Ban, Users, FileText, Clock, MapPin, Info, ChartPie, ChartColumn, Calculator, SlidersHorizontal, History, FileSpreadsheet, FileDown, Save, TrendingUp, CircleGauge, Coins, Wallet, PenLine, CalendarDays, Ruler, Layers, Tags } from 'lucide-vue-next'
const activePage=ref('项目概览'), notice=ref(''), search=ref(''), projectImage=ref(''), imageInput=ref(null)

/* 视图状态持久化：刷新后回到原来的项目与页面，而不是退回项目目录 */
const VIEW_STATE_KEY='carbonledger-view-state'
const WORKSPACE_PAGES=['项目概览','项目信息','建材碳排放','运输碳排放','施工碳排放','回收减碳','排放分析','成本分析','导出报告']
function readViewState(){try{const raw=localStorage.getItem(VIEW_STATE_KEY);return raw?JSON.parse(raw):null}catch{return null}}
function persistViewState(){try{if(view.value!=='workspace')return;localStorage.setItem(VIEW_STATE_KEY,JSON.stringify({projectId:selectedProjectId.value,page:activePage.value}))}catch{}}
function dropViewState(){try{localStorage.removeItem(VIEW_STATE_KEY)}catch{}}
/* 左侧栏收起/展开：状态持久化，收起后主区域自动占满宽度（参考旧版前端的边缘按钮交互）。 */
const sidebarCollapsed=ref(localStorage.getItem('carbonledger-sidebar-collapsed')==='1')
function toggleSidebar(){sidebarCollapsed.value=!sidebarCollapsed.value;localStorage.setItem('carbonledger-sidebar-collapsed',sidebarCollapsed.value?'1':'0')}
const view=ref('login'), adminTab=ref('pending'), showCreate=ref(false), showDelete=ref(false)
const showPassword=ref(false), passwordForm=ref({ current: '', next: '', confirm: '' }), passwordSaving=ref(false)
const authNotice=ref(''), loginError=ref(''), loginUsername=ref(''), loginPassword=ref('')
const registerForm=ref({username:'',password:'',displayName:'',organization:'',applicationReason:''}), registerConfirm=ref('')
const {sessionUser,sessionToken,loadSession,login:authenticate,clearSession}=useAuth()
const directoryProjects=ref([]), selectedProjectId=ref(null), projectSearch=ref('')
/* 管理端「因子填报」：管理员选择项目后为该项目的因子库填报 */
const factorProjectId=ref(null)
const factorProject=computed(()=>directoryProjects.value.find(p=>p.id===factorProjectId.value)||directoryProjects.value[0]||null)
function openFactorTab(){
  adminTab.value='factors'
  if(!directoryProjects.value.length)loadProjects()
  if(!factorProjectId.value)factorProjectId.value=directoryProjects.value[0]?.id??null
}
const pendingAccounts=ref([]), platformUsers=ref([]), adminLoading=ref(false)
const projectForm=ref({projectName:'',province:'',cityDistrict:'',address:'',buildingArea:'',aboveGroundArea:'',belowGroundArea:'',floorCount:'',buildingType:'公共建筑',structureType:'',designLife:'',startDate:'',plannedCompletionDate:'',projectManager:'',accountingStandard:'GB/T 51366-2019',accountingPeriod:'',primaryEnergySystems:'',gridEmissionFactor:'',gridEmissionFactorYear:''})
/* 新建项目时同样按省份匹配区域电网因子（核算期默认取当前年度），界面不展示匹配结果 */
function applyCreateRegionalFactor(){
  const year=projectForm.value.gridEmissionFactorYear||new Date().getFullYear()
  const matched=regionalFactor(projectForm.value.province,year)
  if(!matched){projectForm.value.gridEmissionFactor='';projectForm.value.gridEmissionFactorYear='';return}
  projectForm.value.gridEmissionFactor=matched.factor.toFixed(4)
  projectForm.value.gridEmissionFactorYear=String(matched.factorYear)
}
const projectSaving=ref(false)
const filteredProjects=computed(()=>directoryProjects.value.filter(p=>`${p.projectName}${p.province}${p.cityDistrict}`.toLowerCase().includes(projectSearch.value.trim().toLowerCase())))
function toast(msg){notice.value=msg;setTimeout(()=>notice.value='',2200)}
function mapProject(project){return {...project,initial:(project.projectName||'项').slice(0,1),name:project.projectName,location:[project.province,project.cityDistrict].filter(Boolean).join(' · ')||'未填写地区',area:Number(project.buildingArea||0).toLocaleString('zh-CN'),records:String(project.recordCount||0),updated:project.updatedAt?new Date(project.updatedAt).toLocaleDateString('zh-CN'):'—'}}
async function loadProjects(){directoryProjects.value=(await apiRequest('/projects')).map(mapProject);if(selectedProjectId.value&&!directoryProjects.value.some(p=>p.id===selectedProjectId.value))selectedProjectId.value=null}
async function doLogin(){if(!loginUsername.value||!loginPassword.value){loginError.value='请输入用户名和密码';return}loginError.value='';authNotice.value='';try{await authenticate(loginUsername.value,loginPassword.value);await loadProjects();loginPassword.value='';await restoreSavedView()}catch(error){loginError.value=error.message}}
async function doRegister(){try{if(registerForm.value.password!==registerConfirm.value)throw new Error('两次输入的密码不一致');await apiRequest('/auth/register',{method:'POST',body:registerForm.value});view.value='login';loginError.value='';authNotice.value='注册申请已提交，请等待管理员审批';registerForm.value={username:'',password:'',displayName:'',organization:'',applicationReason:''}}catch(error){loginError.value=error.message}}
function openPasswordModal(){passwordForm.value={current:'',next:'',confirm:''};showPassword.value=true}
async function submitPasswordChange(){
  const form=passwordForm.value
  if(!form.current){toast('请输入当前密码');return}
  if(String(form.next||'').length<8){toast('新密码至少 8 位');return}
  if(form.next!==form.confirm){toast('两次输入的新密码不一致');return}
  passwordSaving.value=true
  try{
    await apiRequest('/auth/password',{method:'PATCH',body:{currentPassword:form.current,newPassword:form.next}})
    showPassword.value=false
    toast('密码已修改')
  }catch(error){toast(error.message)}
  finally{passwordSaving.value=false}
}
function logout(){dropViewState();clearSession();directoryProjects.value=[];selectedProjectId.value=null;currentProject.value=null;workspace.value=null;view.value='login';loginError.value='';authNotice.value=''}
async function refreshProjects(){try{await loadProjects()}catch(error){toast(error.message)}}
async function createProject(){try{if(!projectForm.value.projectName.trim())throw new Error('请输入项目名称');if(!(Number(projectForm.value.buildingArea)>0))throw new Error('建筑面积必须大于 0');const created=await apiRequest('/projects',{method:'POST',body:{...projectForm.value,buildingArea:Number(projectForm.value.buildingArea),aboveGroundArea:projectForm.value.aboveGroundArea?Number(projectForm.value.aboveGroundArea):undefined,belowGroundArea:projectForm.value.belowGroundArea?Number(projectForm.value.belowGroundArea):undefined,gridEmissionFactor:projectForm.value.gridEmissionFactor?Number(projectForm.value.gridEmissionFactor):undefined,gridEmissionFactorYear:projectForm.value.gridEmissionFactorYear?Number(projectForm.value.gridEmissionFactorYear):undefined}});await loadProjects();selectedProjectId.value=created.id;showCreate.value=false;projectForm.value={projectName:'',province:'',cityDistrict:'',address:'',buildingArea:'',aboveGroundArea:'',belowGroundArea:'',floorCount:'',buildingType:'公共建筑',structureType:'',designLife:'',startDate:'',plannedCompletionDate:'',projectManager:'',accountingStandard:'GB/T 51366-2019',accountingPeriod:'',primaryEnergySystems:'',gridEmissionFactor:'',gridEmissionFactorYear:''};toast('项目已创建')}catch(error){toast(error.message)}}
async function deleteSelectedProject(){if(!selectedProjectId.value)return;try{await apiRequest(`/projects/${selectedProjectId.value}`,{method:'DELETE'});directoryProjects.value=directoryProjects.value.filter(p=>p.id!==selectedProjectId.value);selectedProjectId.value=null;showDelete.value=false;toast('项目已删除')}catch(error){toast(error.message)}}
async function loadAdminData(){adminLoading.value=true;try{[pendingAccounts.value,platformUsers.value]=await Promise.all([apiRequest('/admin/users/pending'),apiRequest('/admin/users')])}catch(error){toast(error.message)}finally{adminLoading.value=false}}
async function reviewAccount(userId,action){try{await apiRequest(`/admin/users/${userId}/${action}`,{method:'POST'});await loadAdminData();toast(action==='approve'?'账号已通过审批':'申请已拒绝')}catch(error){toast(error.message)}}
window.addEventListener('auth:expired',()=>{sessionUser.value=null;sessionToken.value='';view.value='login';loginError.value='登录已失效，请重新登录'})
watch(view,async value=>{if(value==='projects'&&sessionToken.value)await refreshProjects();if(value==='admin'&&sessionUser.value?.role==='ADMIN')await loadAdminData()})

function openImagePicker(){imageInput.value?.click()}
async function loadProjectImage(e){const f=e.target.files?.[0];if(!f)return;try{if(!currentProject.value?.id)throw new Error('请先打开项目');if(f.size>10*1024*1024)throw new Error('图片不能超过 10MB');const form=new FormData();form.append('file',f);currentProject.value=await apiRequest(`/projects/${currentProject.value.id}/model-image`,{method:'POST',body:form});projectImage.value=currentProject.value.modelImage||'';toast('项目图片已上传')}catch(error){toast(error.message)}finally{e.target.value=''}}
async function removeProjectImage(){try{if(!currentProject.value?.id)return;currentProject.value=await apiRequest(`/projects/${currentProject.value.id}/model-image`,{method:'DELETE'});projectImage.value='';if(imageInput.value)imageInput.value.value='';toast('图片已删除')}catch(error){toast(error.message)}}


const scPriceData = [
  { name: '铸造生铁', market: 1000, deal: 900 },
  { name: '水泥P52.5', market: 800, deal: 700 },
  { name: '钢绞板', market: 900, deal: 800 },
  { name: '通用陶瓷砖', market: 700, deal: 600 },
  { name: '页岩石', market: 600, deal: 600 }
];
const scTransportData = [
  { name: '轻型汽油货车', load: '载重 2t', bar: 3.3, line: 5.81 },
  { name: '重型载货汽车', load: '载重 46t', bar: 1.1, line: 5.69 },
  { name: '中型汽油货车', load: '载重 8t', bar: 1, line: 7.8 },
  { name: '重型柴油货车', load: '载重 10t', bar: 0.2, line: 1.26 }
];
/* 通用数值标签避让：按估算文字宽度与相邻间距决定显示/隐藏，
   任何数据（更长名称、更大数值）都不会相互压字。 */
function scLayoutLabels(items, approxWidth) {
  const widthOf = t => String(t).length * 7 + 10;
  const shown = [];
  const sorted = [...items].sort((a, b) => a.xp - b.xp);
  for (const it of sorted) {
    const w = widthOf(it.text);
    const wPct = (w / (approxWidth || 520)) * 100;
    const collides = shown.some(p => Math.abs(p.xp - it.xp) < (p.wPct + wPct) / 2 + 0.6);
    if (collides) continue;
    shown.push({ ...it, wPct });
  }
  return shown;
}
const scPriceTags = computed(() => {
  const n = scPriceData.length;
  const all = scPriceData.flatMap(p => [p.market, p.deal]);
  const min = Math.min(...all), max = Math.max(...all);
  const span = Math.max(max - min, 1);
  const yOf = v => (8 + (1 - (v - min) / span) * 76) / 92 * 100;
  const items = [];
  scPriceData.forEach((p, i) => {
    const xp = ((12 + (i / Math.max(n - 1, 1)) * 296) / 320) * 100;
    items.push({ text: p.market.toLocaleString('zh-CN'), xp, yp: yOf(p.market), kind: 'm' });
    items.push({ text: p.deal.toLocaleString('zh-CN'), xp: xp + 1.2, yp: yOf(p.deal), kind: 'd' });
  });
  return scLayoutLabels(items, 520);
});
const scTransportTags = computed(() => {
  const n = scTransportData.length;
  const max = Math.max(...scTransportData.map(d => d.line), 0.001) * 1.08;
  const items = scTransportData.map((d, i) => {
    const xp = ((40 + (i / Math.max(n - 1, 1)) * 240) / 320) * 100;
    const yp = ((10 + (1 - d.line / max) * 80) / 100) * 100;
    return { text: d.line, xp, yp };
  });
  return scLayoutLabels(items, 500);
});

const scPriceChart = computed(() => {
  const data = scPriceData;
  const n = Math.max(data.length, 2);
  const all = data.flatMap(p => [p.market, p.deal]);
  const min = Math.min(...all), max = Math.max(...all);
  const span = Math.max(max - min, 1);
  const X = i => 12 + (i / (n - 1)) * 296;
  const Y = v => 8 + (1 - (v - min) / span) * 76;
  const pts = key => data.map((p, i) => `${X(i).toFixed(1)},${Y(p[key]).toFixed(1)}`).join(' ');
  const dots = key => data.map((p, i) => ({ x: X(i).toFixed(1), y: Y(p[key]).toFixed(1) }));
  return { marketPoints: pts('market'), dealPoints: pts('deal'), marketDots: dots('market'), dealDots: dots('deal') };
});
const scTransportBars = computed(() => {
  const data = scTransportData;
  const maxBar = Math.max(...data.map(d => d.bar), 0.001);
  const maxLine = Math.max(...data.map(d => d.line), 0.001) * 1.08;
  const n = Math.max(data.length, 2);
  const X = i => 40 + (i / (n - 1)) * 240;
  const Y = v => 10 + (1 - v / maxLine) * 80;
  return {
    bars: data.map(d => ({ h: Math.max((d.bar / maxBar) * 100, 1.5), label: d.bar })),
    points: data.map((d, i) => `${X(i).toFixed(1)},${Y(d.line).toFixed(1)}`).join(' '),
    dots: data.map((d, i) => ({ x: X(i).toFixed(1), y: Y(d.line).toFixed(1) }))
  };
});

const scBarMax = arr => Math.max(...arr.map(v => v.value), 1);

const stageImportTables = {
  '建材碳排放': {
    title: '2.1 建材生产阶段',
    cols: ['材料名称', '类型', '用量', '碳排放因子(tCO₂e/单位)', '碳排放量(tCO₂e)', '市场价（元/单位）', '成交价（元/单位）', '总价（万元）', '回收因子(tCO₂e/单位)', '回收系数(0–1)'],
    rows: [
      ['铸造生铁', '金属材料', '182 吨', '1.240', '225.7', '1,000', '900', '182.0', '0.98', '0.85'],
      ['水泥P52.5', '胶凝材料', '376 吨', '0.471', '177', '900', '700', '70.0', '0.35', '0.60'],
      ['钢绞板', '金属材料', '46 吨', '0.478', '22', '900', '800', '18.0', '0.95', '0.80'],
      ['通用陶瓷砖', '装饰材料', '860 ㎡', '0.021', '18', '700', '600', '8.0', '0.30', '0.50'],
      ['页岩石', '砌体材料', '230 吨', '0.001', '0.3', '600', '600', '1.0', '0.20', '0.40']
    ],
    summary: ['汇总', '—', '—', '—', '443.0', '—', '—', '279.0', '—', '—']
  },
  '运输碳排放': {
    title: '2.2 建材运输阶段',
    cols: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子(kgCO₂e/(t·km))', '碳排放量(tCO₂e)', '运输单价（元/(t·km)）', '运输总价（元）'],
    rows: [
      ['轻型汽油货车运输（载重2t）', '通用陶瓷砖', '86', '40', '汽油', '0.334', '1.15', '0.8', '3,440'],
      ['重型载货汽车运输（载重46t）', '铸造生铁', '182', '120', '柴油', '0.057', '1.24', '0.5', '15,120'],
      ['中型汽油货车运输（载重8t）', '水泥P52.5', '376', '40', '汽油', '0.115', '1.73', '0.6', '9,024'],
      ['重型柴油货车运输（载重10t）', '页岩石', '230', '60', '柴油', '0.162', '1.59', '0.4', '5,520']
    ],
    summary: ['汇总', '—', '874', '—', '—', '—', '5.71', '—', '33,104']
  },
  '施工碳排放': {
    title: '2.3 建造阶段',
    cols: ['机械名称', '台班数', '能源类型', '单位台班能耗(kg/台班)', '能源总耗(kg)', '碳排放因子(kgCO₂e/kg)', '碳排放量(tCO₂e)', '台班单价（元）', '台班总价（万元）'],
    rows: [
      ['履带式推土机 75kW', '12', '柴油', '56.5 kg', '678 kg', '2.63 kgCO₂/kg', '1.78', '1,480', '1.8'],
      ['自卸汽车 15t', '18', '柴油', '42.0 kg', '756 kg', '2.63 kgCO₂/kg', '1.99', '1,120', '2.0'],
      ['履带式单斗液压挖掘机 1m³', '9', '柴油', '63.0 kg', '567 kg', '2.63 kgCO₂/kg', '1.49', '1,180', '1.06']
    ],
    summary: ['汇总', '39', '—', '—', '2,001 kg', '—', '39.76', '—', '4.86']
  },
  '回收减碳': {
    title: '2.4 回收利用',
    cols: ['回收材料', '材料类别', '回收量', '回收因子(tCO₂e/单位)', '回收系数(0–1)', '回收减碳量(tCO₂e)', '回收单价（元/单位）', '回收残值（万元）'],
    rows: [
      ['铸造生铁', '金属材料', '154.7 吨', '1.240', '0.85', '163.0', '2,100', '32.5'],
      ['钢绞板', '金属材料', '36.8 吨', '0.478', '0.80', '14.1', '2,600', '9.6'],
      ['水泥P52.5', '胶凝材料', '225.6 吨', '0.471', '0.60', '63.8', '260', '5.9']
    ],
    summary: ['汇总', '—', '417.1 吨', '—', '—', '101.19', '—', '48.0']
  }
};
const stageSummaryRows = [
  ['建材生产阶段', '443.0', '0.091', '279.0', '6,299', '75.1', '21.7'],
  ['建材运输阶段', '5.71', '0.001', '3.31', '5,797', '1.0', '0.3'],
  ['建造阶段', '39.76', '0.008', '486.0', '122,233', '6.7', '37.8'],
  ['回收阶段', '-101.19', '-0.021', '-48.0', '—', '-17.2', '-3.7'],
  ['汇总', '387.28', '0.080', '1,286.4', '33,216', '100', '100']
];
const machineQuery = ref('');
const pickedMachine = ref(null);
const machineMatches = computed(() => {
  const q = machineQuery.value.trim();
  if (!q) return [];
  return machineCatalog.filter(m => (m.name + m.spec + (m.specType || '')).includes(q)).slice(0, 8);
});
function pickMachine(m) { pickedMachine.value = m; machineQuery.value = m.name + ' ' + m.spec; }
const pickedVehicle = ref(transportVehicles[0]?.name || '');
const vehicleFactor = computed(() => (transportVehicles.find(v => v.name === pickedVehicle.value) || {}).factor ?? '—');
function stageImport() { return stageImportTables[activePage.value] || stageImportTables['建材碳排放']; }

const stages=[{name:'建材碳排放',value:'443',share:'75%',detail:'水泥、钢材、玻璃材料排放排行',color:'#64b5ff'},{name:'运输碳排放',value:'5.71',share:'1%',detail:'车辆运输记录排放对比',color:'#66d8c0'},{name:'施工碳排放',value:'39.76',share:'7%',detail:'电力、柴油、汽油能源构成',color:'#ffbf69'},{name:'回收减碳',value:'101.19',share:'17%',detail:'回收类别减排构成',color:'#b49aff'}]
const materials=[['铸造生铁',225.7],['水泥P52.5',177],['钢绞板',22],['通用陶瓷砖',18],['页岩石',0.3]], energies=[['电力',22.4],['柴油',12.6],['汽油',4.76]], transports=[['轻型汽油货车',1.15],['重型载货汽车',1.24],['中型汽油货车',1.73],['重型柴油货车',1.59]], recycling=[['金属',100]]
const stageRecords=()=>stageRows[activePage.value]||[]
const stageData=()=>stages.find(s=>s.name===activePage.value)
const currentProject=ref(null), workspace=ref(null)
async function refreshWorkspace(){if(!currentProject.value?.id)return;workspace.value=await apiRequest(`/projects/${currentProject.value.id}/analysis/workspace`)}
async function openProject(projectOrId){const id=typeof projectOrId==='object'?projectOrId.id:projectOrId;if(!id){toast('请先选择项目');return}try{const p=await apiRequest(`/projects/${id}`);currentProject.value=p;selectedProjectId.value=id;projectImage.value=p.modelImage||'';projectInfo.value={name:p.projectName||'',province:p.province||'',city:p.cityDistrict||'',area:String(p.buildingArea??''),floors:p.floorCount||'',buildingType:p.buildingType||'公共建筑',structure:p.structureType||'',life:p.designLife||'',start:p.startDate||'',end:p.plannedCompletionDate||'',manager:p.projectManager||'',standard:p.accountingStandard||'GB/T 51366-2019',period:(ACCOUNTING_YEARS.includes(Number((String(p.accountingPeriod||'').match(/\d{4}/)||[])[0]))?String((String(p.accountingPeriod||'').match(/\d{4}/)||[])[0]):(p.accountingPeriod||'')),energy:p.primaryEnergySystems||'',gridFactor:p.gridEmissionFactor==null?'':String(p.gridEmissionFactor),gridYear:p.gridEmissionFactorYear==null?'':String(p.gridEmissionFactorYear)};regionOfProvince(projectInfo.value.province);await refreshWorkspace();activePage.value='项目概览';view.value='workspace'}catch(error){toast(error.message)}}
async function saveProjectInfo(){if(!currentProject.value?.id)return;projectSaving.value=true;try{const f=projectInfo.value;const area=Number(String(f.area).replaceAll(',',''));if(!(area>0))throw new Error('建筑面积必须大于 0');const data={projectName:f.name.trim(),province:f.province,cityDistrict:f.city,address:[f.province,f.city].filter(Boolean).join(' '),buildingType:f.buildingType,buildingArea:area,floorCount:f.floors,structureType:f.structure,designLife:f.life,startDate:f.start,plannedCompletionDate:f.end,projectManager:f.manager,accountingStandard:f.standard,accountingPeriod:f.period,primaryEnergySystems:f.energy,gridEmissionFactor:f.gridFactor===''?null:Number(f.gridFactor),gridEmissionFactorYear:f.gridYear===''?null:Number(f.gridYear)};currentProject.value=await apiRequest(`/projects/${currentProject.value.id}`,{method:'PATCH',body:data});await refreshWorkspace();await loadProjects();toast('项目信息已保存')}catch(error){toast(error.message)}finally{projectSaving.value=false}}
/* 回到项目目录：清空持久化的工作区状态，保证刷新后仍停在目录 */
function goDirectory(){dropViewState();view.value='projects'}
/* 还原上次停留的项目与页面；没有可还原的状态就停在项目目录 */
async function restoreSavedView(){
  const saved=readViewState()
  const target=saved&&saved.projectId&&directoryProjects.value.find(p=>p.id===saved.projectId)
  if(!target){dropViewState();view.value='projects';return}
  await openProject(target.id)
  if(view.value==='workspace'&&saved.page&&WORKSPACE_PAGES.includes(saved.page))activePage.value=saved.page
}
/* 启动：恢复会话后接着还原工作区位置 */
loadSession().then(async ok=>{
  if(!ok)return
  await refreshProjects()
  await restoreSavedView()
})
/* 工作区内的项目或页面变化时立即落盘 */
watch([selectedProjectId,activePage,view],persistViewState)
/* 操作日志：管理端只读视图，用于追溯谁改了什么 */
const auditLogs=ref([]), auditLoading=ref(false)
const auditActionLabels={LOGIN_SUCCESS:'登录成功',LOGIN_FAILED:'登录失败',LOGIN_BLOCKED:'登录被拦截',PASSWORD_CHANGED:'修改密码',PROJECT_CREATED:'创建项目',PROJECT_UPDATED:'更新项目',PROJECT_DELETED:'删除项目',PROJECT_MEMBER_ADDED:'添加成员',PROJECT_MEMBER_UPDATED:'调整成员',PROJECT_MEMBER_REMOVED:'移除成员',RECORD_CREATED:'新增记录',RECORD_UPDATED:'修改记录',RECORD_DELETED:'删除记录',REPORT_EXPORTED:'导出报告',USER_APPROVED:'通过账号',USER_REJECTED:'拒绝账号'}
async function loadAuditLogs(){
  auditLoading.value=true
  try{ auditLogs.value=await apiRequest('/admin/audit-logs?limit=200') }
  catch(error){ toast(error.message) }
  finally{ auditLoading.value=false }
}
function openAuditTab(){ adminTab.value='audit'; loadAuditLogs() }
const auditLogsView=computed(()=>auditLogs.value.map(log=>({
  id:log.id,
  time:log.createdAt?new Date(log.createdAt).toLocaleString('zh-CN',{hour12:false}):'—',
  actor:log.actor?`${log.actor.displayName||log.actor.username}`:(log.userId?`#${log.userId}`:'系统'),
  action:auditActionLabels[log.action]||log.action,
  target:log.targetType?`${log.targetType} ${log.targetId||''}`.trim():'—',
  detail:log.detail||'—',
})))

const platformRoleLabels={ADMIN:'管理员',USER:'普通用户',EDITOR:'编辑者',VIEWER:'查看者'}
const platformUsersView=computed(()=>platformUsers.value.map(user=>({...user,name:user.displayName||user.username,role:platformRoleLabels[user.role]||user.role,roleClass:user.role==='ADMIN'?'role-admin':user.role==='VIEWER'?'role-viewer':'role-editor',project:'—',last:user.lastLoginAt?new Date(user.lastLoginAt).toLocaleString('zh-CN'):'未登录'})))
const pendingAccountsView=computed(()=>pendingAccounts.value.map(user=>({...user,name:user.displayName||user.username,org:user.organization||'—',reason:user.applicationReason||user.remark||'—',time:new Date(user.createdAt).toLocaleString('zh-CN')})))
function enterWorkspace(projectId=selectedProjectId.value){return openProject(typeof projectId==='number'?projectId:selectedProjectId.value||directoryProjects.value[0]?.id)}
/* 工作区扩展页面示例数据：项目信息 / 排放分析 / 成本分析 / 因子配置。 */
const infoImageInput=ref(null)
function openInfoImagePicker(){infoImageInput.value?.click()}
const buildingTypes=['公共建筑','居住建筑','工业建筑','其他']
const projectInfo=ref({name:'',province:'',city:'',area:'',floors:'',buildingType:'公共建筑',structure:'',life:'',start:'',end:'',manager:'',standard:'GB/T 51366-2019',period:'',energy:'',gridFactor:'',gridYear:''})
/* 区域电网因子：仅按省份 + 核算期自动匹配，不提供手动覆盖。 */
const regionalFactorText=computed(()=>{
  const matched=regionalFactor(projectInfo.value.province,projectInfo.value.period)
  if(!matched)return projectInfo.value.province?'未匹配到该省份的区域因子':'请先选择省份'
  return regionalFactorLabel(projectInfo.value.province,projectInfo.value.period)
})
const regionalFactorHint=computed(()=>regionalFactorDetail(projectInfo.value.province,projectInfo.value.period))
/* 省份或核算期变化时，按区域表写入因子值与年份 */
function applyRegionalFactor(){
  const matched=regionalFactor(projectInfo.value.province,projectInfo.value.period)
  if(!matched){projectInfo.value.gridFactor='';projectInfo.value.gridYear='';return}
  projectInfo.value.gridFactor=matched.factor.toFixed(4)
  projectInfo.value.gridYear=String(matched.factorYear)
}
/* 换省份时清空已填城市，避免出现「广东省 杭州市」这类矛盾组合 */
function changeProvince(){
  projectInfo.value.city=''
  applyRegionalFactor()
}
/* 项目信息与新建项目的「市/区」都用省份联动的固定选项 */
const infoCityOptions=computed(()=>citiesOfProvince(projectInfo.value.province))
const createCityOptions=computed(()=>citiesOfProvince(projectForm.value.province))
function changeCreateProvince(){
  projectForm.value.cityDistrict=''
  applyCreateRegionalFactor()
}
const scopeItems=[{title:'建材生产阶段',desc:'水泥、钢材、混凝土、玻璃等主要建材的生产与上游运输排放。'},{title:'运输配送阶段',desc:'建材从供应商到施工现场的公路运输产生的排放。'},{title:'现场施工阶段',desc:'施工用电、柴油、汽油等能源消耗产生的排放。'},{title:'回收处置阶段',desc:'建筑废料回收与再生利用带来的减碳量核算。'}]
const guideSteps=['先完善项目基本信息与核算边界，再进入各阶段页面录入活动数据。','在阶段页新增记录或导入 Excel 清单，保存后即可继续修改。','完成四个阶段数据后，在排放分析与成本分析页核对核算结果。','确认无误后在导出报告页生成报告。']
const emissionMetrics=[{label:'净排放',value:'387.28',unit:'tCO₂e',hint:'四阶段核算结果：建材 443 + 运输 5.71 + 施工 39.76 − 回收减碳 101.19',icon:ChartPie},{label:'单位面积排放',value:'7.97',unit:'kgCO₂e/㎡',hint:'净排放 387.28 tCO₂e ÷ 建筑面积 48,600 ㎡',icon:CircleGauge}]
const emissionComposition=[{name:'建材生产',value:'443',share:75,color:'#4b8fe2',note:'水泥、钢材、玻璃等材料生产排放'},{name:'运输配送',value:'5.71',share:1,color:'#5fb4d4',note:'材料公路运输与车辆记录排放'},{name:'现场施工',value:'39.76',share:7,color:'#8ea9e8',note:'施工用电与化石能源消耗排放'},{name:'回收减碳',value:'101.19',share:17,color:'#66c9ab',note:'建筑废料回收处置带来的减碳量'}]
const emissionDonut=computed(()=>{let acc=0;const stops=emissionComposition.map(c=>{const from=acc;acc+=c.share;return `${c.color} ${from}% ${acc}%`});return `conic-gradient(${stops.join(', ')})`})
const emissionStageBars=[{name:'建材生产',value:443,percent:100,offset:false},{name:'运输配送',value:5.71,percent:1,offset:false},{name:'现场施工',value:39.76,percent:9,offset:false},{name:'回收减碳',value:-101.19,percent:23,offset:true}]
const materialRankRows=[{rank:1,material:'铸造生铁',category:'金属材料',amount:'182 吨',emission:'225.7',share:51.0,percent:100},{rank:2,material:'水泥P52.5',category:'胶凝材料',amount:'376 吨',emission:'177',share:40.0,percent:78},{rank:3,material:'钢绞板',category:'金属材料',amount:'46 吨',emission:'22',share:5.0,percent:10},{rank:4,material:'通用陶瓷砖',category:'装饰材料',amount:'860 ㎡',emission:'18',share:4.0,percent:8},{rank:5,material:'页岩石',category:'砌体材料',amount:'230 吨',emission:'0.3',share:0.1,percent:1}]
const costMetrics=[{label:'总成本',value:'1,286.4',unit:'万元',hint:'四个阶段成本合计，含运输与回收处置',icon:Wallet},{label:'最高成本建材',value:'钢材',unit:'',hint:'成本 384.5 万元，占建材成本的 57.3%',icon:Coins},{label:'单位面积建材成本',value:'138.2',unit:'元/㎡',hint:'建材成本 671.7 万元 ÷ 建筑面积 48,600 ㎡',icon:Building2},{label:'单位碳排成本',value:'33,216',unit:'元/tCO₂e',hint:'总成本 1,286.4 万元 ÷ 净排放 387.28 tCO₂e',icon:TrendingUp}]
const costCompare=[{name:'建材生产',value:671.7,percent:100,alt:false},{name:'运输配送',value:96.5,percent:14,alt:true},{name:'现场施工',value:412.8,percent:61,alt:false},{name:'回收处置',value:105.4,percent:16,alt:true}]
const costComposition=[{name:'建材生产',value:'671.7',share:'52.2%',width:52.2,color:'#4b8fe2'},{name:'运输配送',value:'96.5',share:'7.5%',width:7.5,color:'#5fb4d4'},{name:'现场施工',value:'412.8',share:'32.1%',width:32.1,color:'#8ea9e8'},{name:'回收处置',value:'105.4',share:'8.2%',width:8.2,color:'#66c9ab'}]
const costRows=[{material:'HRB400 螺纹钢',category:'金属材料',cost:'384.5',share:'57.3%',percent:100},{material:'C30 商品混凝土',category:'胶凝材料',cost:'135.2',share:'20.1%',percent:35},{material:'蒸压加气混凝土砌块',category:'墙体材料',cost:'57.0',share:'8.5%',percent:15},{material:'P·O 42.5 水泥',category:'胶凝材料',cost:'43.2',share:'6.4%',percent:11},{material:'其他辅材',category:'辅助材料',cost:'29.4',share:'4.4%',percent:8},{material:'浮法玻璃',category:'围护材料',cost:'22.4',share:'3.3%',percent:6}]
const materialFactors=[{material:'P·O 42.5 水泥',category:'胶凝材料',unit:'吨',factor:'0.748'},{material:'HRB400 螺纹钢',category:'金属材料',unit:'吨',factor:'1.820'},{material:'C30 商品混凝土',category:'胶凝材料',unit:'m³',factor:'0.295'},{material:'浮法玻璃',category:'围护材料',unit:'吨',factor:'3.830'},{material:'蒸压加气混凝土砌块',category:'墙体材料',unit:'m³',factor:'0.170'}]
const transportFactors=[{vehicle:'重型柴油货车（载重 30t）',category:'公路运输',unit:'t·km',factor:'0.00272'},{vehicle:'中型柴油货车（载重 10t）',category:'公路运输',unit:'t·km',factor:'0.00410'},{vehicle:'轻型汽油货车（载重 2t）',category:'公路运输',unit:'t·km',factor:'0.01120'},{vehicle:'电动货车（载重 20t）',category:'公路运输',unit:'t·km',factor:'0.00103'}]
</script>
<template>
<div v-if="view==='login'" class="auth-screen">
  <aside class="auth-aside">
    <div class="auth-brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="auth-aside-body">
      <div class="eyebrow auth-eyebrow">CARBONLEDGER · 建筑碳数据平台</div>
      <h2>让每一栋建筑<br/>的碳账本，算得清、核得可追溯。</h2>
      <p>覆盖建材生产、运输配送、现场施工与回收处置四个生命周期阶段，形成从数据到决策、从决策到证据的管理闭环。</p>
      <div class="auth-points">
        <div><ShieldCheck :size="18"/><span>分阶段核算与台账留痕</span></div>
        <div><LayoutGrid :size="18"/><span>多项目目录统一管理</span></div>
        <div><Calculator :size="18"/><span>成本分析与核算</span></div>
      </div>
    </div>
  </aside>
  <main class="auth-main">
    <div class="auth-card">
      <div class="auth-card-head">
        <span class="auth-badge"><LogIn :size="16"/>账号登录</span>
        <h1>欢迎回到碳建智算平台</h1>
        <p class="auth-sub">使用平台账号登录，进入项目目录继续核算工作。</p>
      </div>
      <div v-if="authNotice" class="auth-banner"><CheckCircle2 :size="17"/>{{authNotice}}</div>
      <form class="auth-form" @submit.prevent="doLogin">
        <label class="auth-field"><span>用户名</span><span class="auth-input"><User :size="17"/><input v-model="loginUsername" placeholder="请输入用户名" autocomplete="username"/></span></label>
        <label class="auth-field"><span>密码</span><span class="auth-input"><Lock :size="17"/><input v-model="loginPassword" type="password" placeholder="请输入密码" autocomplete="current-password"/></span></label>
        <p v-if="loginError" class="auth-error"><X :size="15"/>{{loginError}}</p>
        <button type="submit" class="primary-btn auth-submit"><LogIn :size="18"/>登录</button>
      </form>
      <div class="auth-links"><span>还没有账号？</span><button type="button" @click="view='register'">注册账号<ChevronRight :size="15"/></button></div>
      <div class="auth-demo"><b>账号使用说明</b><span>使用已通过审批的账号登录；首次使用请提交注册申请。</span></div>
    </div>
  </main>
</div>
<div v-else-if="view==='register'" class="auth-screen">
  <aside class="auth-aside">
    <div class="auth-brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="auth-aside-body">
      <div class="eyebrow auth-eyebrow">ACCOUNT · 账号注册</div>
      <h2>加入团队<br/>共建可信碳数据平台。</h2>
      <p>注册后由管理员分配项目权限，按角色参与数据填报、核算复核与项目审阅。</p>
      <div class="auth-points">
        <div><Check :size="18"/><span>提交申请后等待管理员审批</span></div>
        <div><ShieldCheck :size="18"/><span>按角色控制项目访问范围</span></div>
        <div><Clock :size="18"/><span>审批结果通过站内消息通知</span></div>
      </div>
    </div>
  </aside>
  <main class="auth-main">
    <div class="auth-card">
      <div class="auth-card-head">
        <span class="auth-badge"><UserPlus :size="16"/>注册账号</span>
        <h1>创建平台账号</h1>
        <p class="auth-sub">填写账号信息并提交申请，管理员审批通过后即可登录。</p>
      </div>
      <form class="auth-form" @submit.prevent="doRegister">
        <label class="auth-field"><span>用户名</span><span class="auth-input"><User :size="17"/><input v-model="registerForm.username" required minlength="3" maxlength="50" placeholder="请输入用户名（3-50 个字符）" autocomplete="username"/></span></label>
        <label class="auth-field"><span>密码</span><span class="auth-input"><Lock :size="17"/><input v-model="registerForm.password" required minlength="6" type="password" placeholder="请输入密码（至少 6 位）" autocomplete="new-password"/></span></label>
        <label class="auth-field"><span>确认密码</span><span class="auth-input"><Lock :size="17"/><input v-model="registerConfirm" required type="password" placeholder="请再次输入密码" autocomplete="new-password"/></span></label>
        <label class="auth-field"><span>申请理由</span><span class="auth-input"><FileText :size="17"/><input v-model="registerForm.applicationReason" placeholder="请说明项目使用需求（选填）" maxlength="200"/></span></label>
        <p v-if="loginError" class="auth-error"><X :size="15"/>{{loginError}}</p>
        <button type="submit" class="primary-btn auth-submit"><UserPlus :size="18"/>提交申请</button>
      </form>
      <div class="auth-links"><span>已有账号？</span><button type="button" @click="view='login'"><ArrowLeft :size="15"/>返回登录</button></div>
      <div class="auth-demo"><b>注册说明</b><span>提交后返回登录页并提示“已提交，等待管理员审批”。</span></div>
    </div>
  </main>
</div>
<div v-else-if="view==='projects'" class="app-shell" :class="{'sidebar-collapsed':sidebarCollapsed}">
  <aside class="sidebar" :class="{'sidebar-collapsed':sidebarCollapsed}">
    <button type="button" class="sidebar-toggle" :class="{'sidebar-toggle-collapsed':sidebarCollapsed}" :aria-label="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" :title="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" @click="toggleSidebar"><ChevronsLeft v-if="!sidebarCollapsed" :size="14"/><ChevronsRight v-else :size="14"/></button>
    <div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="project-chip platform-user"><span class="project-avatar">{{(sessionUser?.username||'用').slice(0,1)}}</span><span><b>{{sessionUser?.username}}</b><small>{{sessionUser?.role==='ADMIN'?'管理员':'用户'}}</small></span></div>
    <div class="nav-label">平台导航</div>
    <button class="nav-item active"><LayoutGrid :size="19"/>项目目录</button>
    <button v-if="sessionUser?.role==='ADMIN'" class="nav-item" @click="view='admin'"><ShieldCheck :size="19"/>管理端</button>
    <div class="side-rule"></div>
    <div class="nav-label">快捷入口</div>
    <button class="nav-item" @click="enterWorkspace"><Boxes :size="19"/>最近项目</button>
    <div class="side-bottom"><span class="online-dot"></span>项目数据 · 实时同步</div>
  </aside>
  <main class="main-area">
    <header class="topbar">
      <div><span class="crumb">碳建智算平台</span><span class="slash">/</span><b>项目目录</b></div>
      <div class="top-actions">
        <button class="primary-btn" @click="showCreate=true"><Plus :size="17"/>新建项目</button>
        <button class="outline-btn" @click="openPasswordModal"><Lock :size="16"/>修改密码</button>
        <button class="outline-btn" @click="logout"><LogOut :size="16"/>退出登录</button>
      </div>
    </header>
    <section class="directory-page">
      <div class="page-title dir-heading">
        <div><div class="eyebrow">工作台 · 全部项目</div><h1>项目目录 <span class="title-tag dir-count">{{directoryProjects.length}} 个项目</span></h1></div>
      </div>
      <div class="dir-toolbar"><label class="search-field"><Search :size="18"/><input v-model="projectSearch" placeholder="搜索项目名称或省市…"/></label></div>
      <p v-if="!directoryProjects.length" class="modal-note">还没有项目，点击“新建项目”开始核算。</p><p v-else-if="!filteredProjects.length" class="modal-note">没有匹配的项目，请修改搜索条件。</p><div class="project-card-grid">
        <article v-for="(p, pi) in filteredProjects" :key="p.id" class="project-card" @click="enterWorkspace(p.id)">
          <header><div class="pcard-identity"><span class="pcard-avatar" :class="'tone-'+['blue','green','purple'][pi % 3]">{{p.initial}}</span><div><h2>{{p.name}}</h2><p><MapPin :size="13"/>{{p.location}}</p></div></div></header>
          <div class="pcard-stats"><div><small>建筑面积</small><b>{{p.area}} <i>㎡</i></b></div><div><small>记录数</small><b>{{p.records}} <i>条</i></b></div></div>
          <footer><span>更新于 {{p.updated}}</span><div class="pcard-actions"><button class="pcard-enter" @click.stop="enterWorkspace(p.id)">进入工作区<ChevronRight :size="15"/></button><button class="pcard-delete" aria-label="删除项目" v-if="p.accessRole==='OWNER'" @click.stop="selectedProjectId=p.id;showDelete=true"><Trash2 :size="15"/></button></div></footer>
        </article>
      </div>
    </section>
    <div v-if="showCreate" class="modal-backdrop" @click.self="showCreate=false">
      <div class="modal-card">
        <header><div><span class="modal-kicker"><Building2 :size="14"/>新建项目</span><h2>创建碳数据项目</h2></div><button class="modal-close" aria-label="关闭" @click="showCreate=false"><X :size="17"/></button></header>
        <p class="modal-note">填写项目名称与建筑面积，即可创建真实项目。</p>
        <div class="modal-form">
          <label>项目名称<input v-model="projectForm.projectName" maxlength="120" placeholder="请输入项目名称"/></label>
          <label>建筑面积（㎡）<input v-model="projectForm.buildingArea" type="number" min="0.000001" placeholder="例如：48600"/></label>
          <label>省份<select v-model="projectForm.province" @change="changeCreateProvince"><option value="">请选择省份</option><option v-for="p in PROVINCES" :key="p" :value="p">{{p}}</option></select></label><label>市 / 区<select v-model="projectForm.cityDistrict" :disabled="!projectForm.province"><option value="">{{projectForm.province?'请选择城市':'请先选择省份'}}</option><option v-for="c in createCityOptions" :key="c" :value="c">{{c}}</option></select></label>
        </div>
        <footer><button class="outline-btn" @click="showCreate=false">取消</button><button class="primary-btn" @click="createProject"><Plus :size="16"/>创建项目</button></footer>
      </div>
    </div>
    <div v-if="showDelete" class="modal-backdrop" @click.self="showDelete=false">
      <div class="modal-card">
        <header><div><span class="modal-kicker"><Trash2 :size="14"/>删除确认</span><h2>确认删除该项目？</h2></div><button class="modal-close" aria-label="关闭" @click="showDelete=false"><X :size="17"/></button></header>
        <div class="modal-warning"><Ban :size="19"/><div><b>删除后不可恢复</b>该项目及其阶段记录、因子配置将被永久删除。</div></div>
        <footer><button class="outline-btn" @click="showDelete=false">取消</button><button class="pcard-delete modal-delete-confirm" @click="deleteSelectedProject">确认删除</button></footer>
      </div>
    </div>
  </main>
</div>
<div v-else-if="view==='admin'" class="app-shell" :class="{'sidebar-collapsed':sidebarCollapsed}">
  <aside class="sidebar" :class="{'sidebar-collapsed':sidebarCollapsed}">
    <button type="button" class="sidebar-toggle" :class="{'sidebar-toggle-collapsed':sidebarCollapsed}" :aria-label="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" :title="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" @click="toggleSidebar"><ChevronsLeft v-if="!sidebarCollapsed" :size="14"/><ChevronsRight v-else :size="14"/></button>
    <div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="project-chip platform-user"><span class="project-avatar">{{(sessionUser?.username||'用').slice(0,1)}}</span><span><b>{{sessionUser?.username}}</b><small>{{sessionUser?.role==='ADMIN'?'管理员':'用户'}}</small></span></div>
    <div class="nav-label">平台导航</div>
    <button class="nav-item" @click="goDirectory"><LayoutGrid :size="19"/>项目目录</button>
    <button class="nav-item active"><ShieldCheck :size="19"/>管理端</button>
        <div class="side-bottom"><span class="online-dot"></span>管理员视图 · 实时数据</div>
  </aside>
  <main class="main-area">
    <header class="topbar">
      <div><span class="crumb">碳建智算平台</span><span class="slash">/</span><b>管理端</b></div>
      <div class="top-actions"><button class="outline-btn" @click="openPasswordModal"><Lock :size="16"/>修改密码</button><button class="outline-btn" @click="logout"><LogOut :size="16"/>退出登录</button></div>
    </header>
    <section class="admin-page">
      <div class="page-title">
        <div><h1>管理端 <span class="title-tag admin-tag">admin</span></h1></div>
        <div class="title-actions"><button class="outline-btn" @click="goDirectory"><ArrowLeft :size="16"/>返回项目目录</button></div>
      </div>
      <div class="admin-tabs" role="tablist">
        <button type="button" role="tab" :class="{active:adminTab==='pending'}" @click="adminTab='pending'"><Users :size="16"/>待审批账号<span class="tab-count">{{pendingAccounts.length}}</span></button>
        <button type="button" role="tab" :class="{active:adminTab==='users'}" @click="adminTab='users'"><User :size="16"/>用户管理<span class="tab-count">{{platformUsers.length}}</span></button>
        <button type="button" role="tab" :class="{active:adminTab==='factors'}" @click="openFactorTab"><SlidersHorizontal :size="16"/>因子填报</button>
        <button type="button" role="tab" :class="{active:adminTab==='audit'}" @click="openAuditTab"><History :size="16"/>操作日志<span class="tab-count">{{auditLogs.length}}</span></button>
      </div>
      <section v-if="adminTab==='pending'" class="admin-panel">
        <header class="admin-panel-head"><h2>待审批账号</h2></header>
        <div class="table-wrap"><table class="admin-table"><thead><tr><th>账号</th><th>所属单位</th><th>申请用途</th><th>申请时间</th><th>操作</th></tr></thead><tbody><tr v-for="a in pendingAccountsView" :key="a.username"><td><b>{{a.username}}</b><small>{{a.name}}</small></td><td>{{a.org}}</td><td>{{a.reason}}</td><td>{{a.time}}</td><td><span class="admin-actions"><button class="mini-btn approve" @click="reviewAccount(a.id,'approve')"><Check :size="14"/>通过</button><button class="mini-btn reject" @click="reviewAccount(a.id,'reject')"><X :size="14"/>拒绝</button></span></td></tr></tbody></table></div>
      </section>
      <section v-else-if="adminTab==='users'" class="admin-panel">
        <header class="admin-panel-head"><h2>用户管理</h2></header>
        <div class="table-wrap"><table class="admin-table"><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>所属项目</th><th>最近登录</th><th>操作</th></tr></thead><tbody><tr v-for="u in platformUsersView" :key="u.username"><td><b>{{u.username}}</b></td><td>{{u.name}}</td><td><span class="role-badge" :class="u.roleClass">{{u.role}}</span></td><td>{{u.project}}</td><td>{{u.last}}</td><td><span>{{u.status==='APPROVED'?'已通过':u.status==='REJECTED'?'已拒绝':'待审批'}}</span></td></tr></tbody></table></div>
      </section>
      <section v-else-if="adminTab==='audit'" class="admin-panel">
        <header class="admin-panel-head"><h2>操作日志</h2><div class="title-actions"><button class="outline-btn" type="button" :disabled="auditLoading" @click="loadAuditLogs">{{ auditLoading ? '读取中…' : '刷新' }}</button></div></header>
        <p v-if="!auditLogsView.length" class="modal-note">{{ auditLoading ? '正在读取…' : '暂无操作日志' }}</p>
        <div v-else class="table-wrap"><table class="admin-table"><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>说明</th></tr></thead><tbody><tr v-for="log in auditLogsView" :key="log.id"><td class="tabular-nums">{{log.time}}</td><td>{{log.actor}}</td><td>{{log.action}}</td><td class="tabular-nums">{{log.target}}</td><td>{{log.detail}}</td></tr></tbody></table></div>
      </section>
      <section v-else-if="adminTab==='factors'" class="admin-panel admin-factor-panel">
        <header class="admin-panel-head">
          <h2>因子填报</h2>
          <label class="admin-factor-project">项目
            <select v-model="factorProjectId">
              <option v-for="p in directoryProjects" :key="p.id" :value="p.id">{{p.projectName}}</option>
            </select>
          </label>
        </header>
        <FactorsView v-if="factorProject" embedded page="因子配置" :project="factorProject" :refresh="loadProjects"/>
        <div v-else class="admin-empty">暂无可填报因子的项目，请先在项目目录创建项目。</div>
      </section>
    </section>
  </main>
</div>
<div v-else class="app-shell" :class="{'project-view':activePage==='项目概览','sidebar-collapsed':sidebarCollapsed}"><input ref="imageInput" class="image-input" type="file" accept="image/*" @change="loadProjectImage"/><aside class="sidebar workspace-sidebar" :class="{'sidebar-collapsed':sidebarCollapsed}"><button type="button" class="sidebar-toggle" :class="{'sidebar-toggle-collapsed':sidebarCollapsed}" :aria-label="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" :title="sidebarCollapsed?'展开导航栏':'隐藏导航栏'" @click="toggleSidebar"><ChevronsLeft v-if="!sidebarCollapsed" :size="14"/><ChevronsRight v-else :size="14"/></button><div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div><div class="project-chip"><span class="project-avatar">CL</span><span><b>{{currentProject?.projectName}}</b><small>{{currentProject?.accountingPeriod||'建造碳数据'}}</small></span></div><button class="sidebar-back" @click="goDirectory"><ArrowLeft :size="16"/>返回项目目录</button><div class="nav-label">项目导航</div>
    <button class="stage-nav" :class="{active:activePage==='项目概览'}" @click="activePage='项目概览'"><span class="stage-num">01</span><span>项目概览</span></button>
    <button class="stage-nav" :class="{active:activePage==='项目信息'}" @click="activePage='项目信息'"><span class="stage-num">02</span><span>项目信息</span></button>
    <button class="stage-nav" :class="{active:activePage==='建材碳排放'}" @click="activePage='建材碳排放'"><span class="stage-num">03</span><span>建材碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='运输碳排放'}" @click="activePage='运输碳排放'"><span class="stage-num">04</span><span>运输碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='施工碳排放'}" @click="activePage='施工碳排放'"><span class="stage-num">05</span><span>施工碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='回收减碳'}" @click="activePage='回收减碳'"><span class="stage-num">06</span><span>回收减碳</span></button>
    <button class="stage-nav" :class="{active:activePage==='排放分析'}" @click="activePage='排放分析'"><span class="stage-num">07</span><span>排放分析</span></button>
    <button class="stage-nav" :class="{active:activePage==='成本分析'}" @click="activePage='成本分析'"><span class="stage-num">08</span><span>成本分析</span></button>
    <button class="stage-nav" :class="{active:activePage==='导出报告'}" @click="activePage='导出报告'"><span class="stage-num">09</span><span>导出报告</span></button>
    <div class="side-bottom"><span class="online-dot"></span>{{workspace?'项目数据已加载':'正在加载项目数据'}}</div></aside><main class="main-area"><header class="topbar"><div><span class="crumb">碳排放管理</span><span class="slash">/</span><b>{{activePage}}</b></div><div v-if="activePage==='项目概览'" class="top-clock"><FlipClock /></div><div class="top-actions"><span class="period">{{currentProject?.accountingPeriod||'核算周期未填写'}}</span><button class="avatar" type="button" :title="`${sessionUser?.username} · 修改密码`" @click="openPasswordModal">{{sessionUser?.username?.slice(0,1)||'用'}}</button></div></header>
<OverviewView v-if="activePage==='项目概览' && currentProject && workspace" :project="currentProject" :workspace="workspace" :project-image="projectImage" :refresh="refreshWorkspace" @navigate="activePage=$event" @pick-image="openImagePicker" @remove-image="removeProjectImage"/>
<StageView v-else-if="stagePages.includes(activePage) && currentProject && workspace" :page="activePage" :project="currentProject" :workspace="workspace" :refresh="refreshWorkspace" @navigate="activePage=$event"/>

<ReportsView v-else-if="activePage==='导出报告' && currentProject && workspace" :page="activePage" :project="currentProject" :workspace="workspace" :refresh="refreshWorkspace" @navigate="activePage=$event"/>
<AnalysisView v-else-if="activePage==='排放分析' && currentProject && workspace" :page="activePage" mode="emission" :project="currentProject" :workspace="workspace" :refresh="refreshWorkspace" @navigate="activePage=$event"/>
<AnalysisView v-else-if="activePage==='成本分析' && currentProject && workspace" :page="activePage" mode="cost" :project="currentProject" :workspace="workspace" :refresh="refreshWorkspace" @navigate="activePage=$event"/>
  <section v-else-if="activePage==='项目信息'" class="info-page">
    <div class="page-title">
      <div><div class="eyebrow">项目资料 · {{currentProject?.projectName}}</div><h1>项目信息</h1>
        </div>
      <div class="title-actions">
        <button class="outline-btn" @click="activePage='项目概览'"><ArrowLeft :size="16"/>返回项目概览</button>
        <button class="primary-btn" :disabled="projectSaving" @click="saveProjectInfo"><Save :size="16"/>{{projectSaving?'保存中…':'保存信息'}}</button>
      </div>
    </div>
    <div class="info-layout">
      <div class="info-stack">
        <article class="wcard">
          <header class="wcard-head"><h2>基本信息</h2></header>
          <div class="wcard-body">
            <div class="info-form">
              <label class="span-2">项目名称<input v-model="projectInfo.name" placeholder="请输入项目名称"/></label>
              <label>省份<select v-model="projectInfo.province" @change="changeProvince"><option value="">请选择省份</option><option v-for="p in PROVINCES" :key="p" :value="p">{{p}}</option></select></label>
              <label>市 / 区<select v-model="projectInfo.city" :disabled="!projectInfo.province"><option value="">{{projectInfo.province?'请选择城市':'请先选择省份'}}</option><option v-if="projectInfo.city && !infoCityOptions.includes(projectInfo.city)" :value="projectInfo.city">{{projectInfo.city}}（历史填写）</option><option v-for="c in infoCityOptions" :key="c" :value="c">{{c}}</option></select></label>
              <label>建筑类型 / 功能<select v-model="projectInfo.buildingType"><option v-for="t in buildingTypes" :key="t">{{t}}</option></select></label>
              <label>总建筑面积（㎡）<input v-model="projectInfo.area" type="number" min="0.000001" placeholder="例如：48600"/></label>
              <label>楼层数<input v-model="projectInfo.floors" placeholder="例如：地上18层 / 地下2层"/></label>
              <label>结构形式<input v-model="projectInfo.structure" placeholder="如 框架剪力墙结构"/></label>
              <label>设计使用年限<input v-model="projectInfo.life" placeholder="如 50 年"/></label>
              <label>核算期<select v-model="projectInfo.period" @change="applyRegionalFactor"><option value="">请选择核算年度</option><option v-for="y in ACCOUNTING_YEARS" :key="y" :value="String(y)">{{y}} 年度</option><option v-if="projectInfo.period && !ACCOUNTING_YEARS.includes(Number(projectInfo.period))" :value="projectInfo.period">{{projectInfo.period}}（历史填写）</option></select></label>
              <label>主要能源系统<input v-model="projectInfo.energy" placeholder="电力、柴油、汽油"/></label>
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
            <img v-if="projectImage" :src="projectImage" alt="项目图片"/>
            <div v-if="projectImage" class="image-actions">
              <button type="button" @click="openInfoImagePicker"><ImagePlus :size="14"/>替换</button>
              <button type="button" class="danger" @click="removeProjectImage"><Trash2 :size="14"/>删除</button>
            </div>
            <div v-else class="model-placeholder"><div class="building-model"><span></span><span></span><span></span><span></span></div><b>项目图片预览</b><small>上传项目照片作为项目封面与报告封面</small><button @click="openInfoImagePicker">选择图片</button></div>
          </div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><h2>项目周期与负责人</h2></header>
        <div class="wcard-body">
          <div class="info-form">
            <label>开工日期<input v-model="projectInfo.start" type="date"/></label>
            <label>竣工日期<input v-model="projectInfo.end" type="date"/></label>
            <label>项目负责人<input v-model="projectInfo.manager" placeholder="请输入负责人"/></label>
            <label>核算标准<select v-model="projectInfo.standard"><option value="GB/T 51366-2019">《建筑碳排放计算标准》 GB/T 51366-2019</option><option value="GB 55015-2021">《建筑节能与可再生能源利用通用规范》 GB 55015-2021</option><option>省级建筑碳排放核算导则</option><option v-if="projectInfo.standard&&!['GB/T 51366-2019','GB 55015-2021','省级建筑碳排放核算导则'].includes(projectInfo.standard)">{{projectInfo.standard}}</option></select></label>
          </div>
        </div>
      </article>
    </div>
    <div class="info-side">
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
</main></div>
    <div v-if="showPassword" class="modal-backdrop" @click.self="showPassword=false">
      <div class="modal-card">
        <header><div><span class="modal-kicker"><Lock :size="14"/>账号安全</span><h2>修改密码</h2></div><button class="modal-close" aria-label="关闭" @click="showPassword=false"><X :size="17"/></button></header>
        <p class="modal-note">修改后请用新密码重新登录；当前登录状态会在下次登录时生效。</p>
        <div class="modal-form">
          <label>当前密码<input v-model="passwordForm.current" type="password" autocomplete="current-password" placeholder="请输入当前密码"/></label>
          <label>新密码<input v-model="passwordForm.next" type="password" autocomplete="new-password" placeholder="至少 8 位"/></label>
          <label>确认新密码<input v-model="passwordForm.confirm" type="password" autocomplete="new-password" placeholder="再次输入新密码"/></label>
        </div>
        <footer><button class="outline-btn" @click="showPassword=false">取消</button><button class="primary-btn" :disabled="passwordSaving" @click="submitPasswordChange">{{ passwordSaving ? '保存中…' : '保存新密码' }}</button></footer>
      </div>
    </div>
  <Transition name="toast"><div v-if="notice" class="toast-message"><CheckCircle2 :size="19"/>{{notice}}</div></Transition>
</template>
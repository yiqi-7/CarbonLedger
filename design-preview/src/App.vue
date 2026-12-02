<script setup>
import { machineCatalog, transportVehicles } from './data/referenceData.js'
import { ref, computed } from 'vue'
import { Boxes, ClipboardList, Truck, Factory, Recycle, PackageCheck, ChevronRight, Plus, Download, Search, CheckCircle2, ImagePlus, Trash2, ArrowLeft, LogIn, LogOut, User, Lock, UserPlus, ShieldCheck, LayoutGrid, Building2, X, Check, Ban, Users, FileText, Clock, MapPin, Info, ChartPie, ChartColumn, Calculator, SlidersHorizontal, History, FileSpreadsheet, FileDown, Upload, Save, Send, TrendingUp, CircleGauge, Coins, Wallet, PenLine, CalendarDays, Ruler, Layers, Tags } from 'lucide-vue-next'
const activePage=ref('项目概览'), notice=ref(''), search=ref(''), projectImage=ref(''), imageInput=ref(null)
const view=ref('login'), adminTab=ref('pending'), showCreate=ref(false), showDelete=ref(false)
const authNotice=ref(''), loginError=ref(''), loginUsername=ref('admin'), loginPassword=ref('admin')
function toast(msg){notice.value=msg;setTimeout(()=>notice.value='',2200)}
function openImagePicker(){imageInput.value?.click()}
async function loadProjectImage(e){const f=e.target.files?.[0];if(!f)return;try{const source=await createImageBitmap(f);const maxEdge=2200,scale=Math.min(1,maxEdge/Math.max(source.width,source.height));const w=Math.max(1,Math.round(source.width*scale)),h=Math.max(1,Math.round(source.height*scale));const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const context=canvas.getContext('2d');if(!context)throw new Error('浏览器无法处理该图片');context.drawImage(source,0,0,w,h);source.close();projectImage.value=canvas.toDataURL('image/jpeg',0.84);toast('图片已处理并完整适配预览')}catch{toast('图片读取失败，请选择常见的 JPG、PNG 或 WebP 图片')}finally{e.target.value=''}}
function removeProjectImage(){projectImage.value='';if(imageInput.value)imageInput.value.value=''}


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
    cols: ['材料名称', '类型', '用量', '碳排放因子', '碳排放量(tCO₂e)', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数'],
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
    cols: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子(kgCO₂/t·km)', '碳排放量(tCO₂e)', '运输单价（元）', '运输总价（元）'],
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
    cols: ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量(tCO₂e)', '台班单价（元）', '台班总价（万元）'],
    rows: [
      ['履带式推土机 75kW', '12', '柴油', '56.5 kg', '678 kg', '2.63 kgCO₂/kg', '1.78', '1,480', '1.8'],
      ['自卸汽车 15t', '18', '柴油', '42.0 kg', '756 kg', '2.63 kgCO₂/kg', '1.99', '1,120', '2.0'],
      ['履带式单斗液压挖掘机 1m³', '9', '柴油', '63.0 kg', '567 kg', '2.63 kgCO₂/kg', '1.49', '1,180', '1.06']
    ],
    summary: ['汇总', '39', '—', '—', '2,001 kg', '—', '39.76', '—', '4.86']
  },
  '回收减碳': {
    title: '2.4 回收利用',
    cols: ['回收材料', '材料类别', '回收量', '回收因子', '回收系数', '回收减碳量(tCO₂e)', '回收单价（元）', '回收残值（万元）'],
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
const rows=ref([{stage:'建材生产',item:'P·O 42.5 水泥',source:'海川水泥厂',amount:'182.0',unit:'吨',factor:'0.748',emission:'136.1',state:'已核验'},{stage:'建材生产',item:'HRB400 螺纹钢',source:'华东钢材供应',amount:'46.0',unit:'吨',factor:'1.820',emission:'83.7',state:'已核验'},{stage:'运输配送',item:'材料公路运输',source:'项目物流车队',amount:'68,400',unit:'吨·公里',factor:'0.00272',emission:'186.2',state:'待复核'},{stage:'现场施工',item:'施工现场用电',source:'项目临时电表',amount:'96,200',unit:'千瓦时',factor:'0.570',emission:'54.8',state:'已核验'},{stage:'回收处置',item:'建筑废料回收',source:'绿循再生资源',amount:'214.0',unit:'吨',factor:'—',emission:'—',state:'待填报'}])
const filteredRows=()=>rows.value.filter(r=>`${r.stage}${r.item}${r.source}`.includes(search.value))
const materials=[['铸造生铁',225.7],['水泥P52.5',177],['钢绞板',22],['通用陶瓷砖',18],['页岩石',0.3]], energies=[['电力',22.4],['柴油',12.6],['汽油',4.76]], transports=[['轻型汽油货车',1.15],['重型载货汽车',1.24],['中型汽油货车',1.73],['重型柴油货车',1.59]], recycling=[['金属',100]]
const stageRows={建材碳排放:rows.value.filter(r=>r.stage==='建材生产'),运输碳排放:rows.value.filter(r=>r.stage==='运输配送'),施工碳排放:rows.value.filter(r=>r.stage==='现场施工'),回收减碳:rows.value.filter(r=>r.stage==='回收处置')}
const stageRecords=()=>stageRows[activePage.value]||[]
const stageData=()=>stages.find(s=>s.name===activePage.value)
/* 平台层示例数据：仅用于设计预览，不接入真实接口。 */
const directoryProjects=[{initial:'滨',name:'滨江科创中心',location:'浙江省 · 杭州市',area:'48,600',records:'12',version:'v2.3',updated:'2025-11-28',state:'核算中',tone:'blue'},{initial:'云',name:'云栖智造园',location:'浙江省 · 杭州市',area:'126,000',records:'34',version:'v1.8',updated:'2025-11-20',state:'复核中',tone:'green'},{initial:'临',name:'临港科创社区',location:'上海市 · 浦东新区',area:'86,400',records:'27',version:'v3.1',updated:'2025-11-12',state:'已归档',tone:'purple'},{initial:'甬',name:'甬江生态新城',location:'浙江省 · 宁波市',area:'152,300',records:'41',version:'v2.0',updated:'2025-11-05',state:'核算中',tone:'blue'},{initial:'滨',name:'滨江人才公寓',location:'浙江省 · 杭州市',area:'63,800',records:'18',version:'v1.2',updated:'2025-10-29',state:'复核中',tone:'orange'},{initial:'钱',name:'钱塘智慧产业园',location:'浙江省 · 杭州市',area:'98,700',records:'23',version:'v2.6',updated:'2025-10-21',state:'已归档',tone:'green'}]
const pendingAccounts=[{username:'zhangwei',name:'张伟',org:'华东建筑设计院',reason:'项目数据填报',time:'2025-11-28 09:12'},{username:'liuyang',name:'刘洋',org:'绿循再生资源',reason:'供应商数据接入',time:'2025-11-27 16:40'},{username:'chenjing',name:'陈静',org:'滨江建设集团',reason:'项目审计查看',time:'2025-11-27 11:05'}]
const platformUsers=[{username:'admin',name:'林工',role:'管理员',roleClass:'role-admin',project:'全部项目',last:'2025-11-28 09:42'},{username:'zhangwei',name:'张伟',role:'编辑者',roleClass:'role-editor',project:'滨江科创中心',last:'2025-11-28 08:20'},{username:'liuyang',name:'刘洋',role:'编辑者',roleClass:'role-editor',project:'云栖智造园',last:'2025-11-27 18:03'},{username:'wangfang',name:'王芳',role:'查看者',roleClass:'role-viewer',project:'临港科创社区',last:'2025-11-27 14:26'},{username:'chenjing',name:'陈静',role:'查看者',roleClass:'role-viewer',project:'甬江生态新城',last:'2025-11-26 10:11'},{username:'zhaolei',name:'赵磊',role:'编辑者',roleClass:'role-editor',project:'钱塘智慧产业园',last:'2025-11-25 17:48'}]
const auditLogs=[{time:'2025-11-28 09:42',action:'登录平台',operator:'admin',result:'成功',ok:true},{time:'2025-11-28 09:12',action:'提交注册申请',operator:'zhangwei',result:'成功',ok:true},{time:'2025-11-27 16:40',action:'提交注册申请',operator:'liuyang',result:'成功',ok:true},{time:'2025-11-27 15:08',action:'审批通过账号 zhangwei',operator:'admin',result:'成功',ok:true},{time:'2025-11-27 11:05',action:'查看审计日志',operator:'admin',result:'成功',ok:true},{time:'2025-11-26 20:17',action:'修改项目版本 v2.3',operator:'zhangwei',result:'成功',ok:true},{time:'2025-11-26 18:52',action:'导出项目摘要',operator:'wangfang',result:'失败',ok:false},{time:'2025-11-26 10:11',action:'接入供应商数据',operator:'liuyang',result:'成功',ok:true}]
function doLogin(){if(!loginUsername.value||!loginPassword.value){loginError.value='请输入用户名和密码';return}loginError.value='';authNotice.value='';view.value='projects'}
function doRegister(){view.value='login';loginError.value='';authNotice.value='已提交，等待管理员审批'}
function logout(){view.value='login';loginError.value='';authNotice.value=''}
function enterWorkspace(){activePage.value='项目概览';view.value='workspace'}
/* 工作区扩展页面示例数据：项目信息 / 排放分析 / 成本分析 / 因子配置 / 版本与报告。 */
const infoImageInput=ref(null)
function openInfoImagePicker(){infoImageInput.value?.click()}
const buildingTypes=['公共建筑','居住建筑','工业建筑','其他']
const projectInfo=ref({name:'滨江科创中心',region:'浙江省 · 杭州市 · 滨江区',address:'滨盛路 1688 号 科创大厦 A 座',area:'48,600',floors:'地上 18 层 / 地下 2 层',buildingType:'公共建筑',structure:'框架剪力墙结构',life:'50 年',start:'2024-03-18',end:'2025-10-30',manager:'林工',standard:'《建筑碳排放计算标准》 GB/T 51366-2019',period:'2025 全年',energy:'电力、柴油、汽油',gridFactor:'0.5703 kgCO₂e/kWh（2025 年）'})
const scopeItems=[{title:'建材生产阶段',desc:'水泥、钢材、混凝土、玻璃等主要建材的生产与上游运输排放。'},{title:'运输配送阶段',desc:'建材从供应商到施工现场的公路运输产生的排放。'},{title:'现场施工阶段',desc:'施工用电、柴油、汽油等能源消耗产生的排放。'},{title:'回收处置阶段',desc:'建筑废料回收与再生利用带来的减碳量核算。'}]
const guideSteps=['先完善项目基本信息与核算边界，再进入数据填报页面。','在数据填报页导入清单或逐条录入活动数据，保存草稿后可继续修改。','完成四个阶段数据后，在排放分析与成本分析页核对核算结果。','确认无误后保存版本，并导出 Excel 明细或 PDF 报告。']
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
const versions=[{version:'v2.3',name:'施工阶段数据复核',time:'2025-11-28 09:42',operator:'林工',current:true},{version:'v2.2',name:'建材与运输数据更新',time:'2025-11-21 15:26',operator:'张伟',current:false},{version:'v2.1',name:'回收阶段参数调整',time:'2025-11-12 10:08',operator:'张伟',current:false},{version:'v1.0',name:'项目初始建档',time:'2025-10-30 17:35',operator:'林工',current:false}]
</script>
<template>
<div v-if="view==='login'" class="auth-screen">
  <aside class="auth-aside">
    <div class="auth-brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="auth-aside-body">
      <div class="eyebrow auth-eyebrow">CARBONLEDGER · 建筑碳数据平台</div>
      <h2>让每一栋建筑<br/>的碳数据清晰可核。</h2>
      <p>覆盖建材生产、运输配送、现场施工与回收处置四个生命周期阶段，形成可追溯、可复盘的建造碳数据。</p>
      <div class="auth-points">
        <div><ShieldCheck :size="18"/><span>分阶段核算与台账留痕</span></div>
        <div><LayoutGrid :size="18"/><span>多项目目录统一管理</span></div>
        <div><FileText :size="18"/><span>审批流程与审计日志</span></div>
      </div>
    </div>
    <div class="auth-stats">
      <div><b>4</b><span>阶段核算模型</span></div>
      <div><b>387.28</b><span>示例项目净排放 tCO₂e</span></div>
      <div><b>86%</b><span>供应商数据覆盖</span></div>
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
      <div class="auth-demo"><b>示例账号　admin / admin</b><span>仅用于设计预览，不会发起真实登录请求。</span></div>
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
    <div class="auth-stats">
      <div><b>3</b><span>待审批账号</span></div>
      <div><b>6</b><span>平台在册用户</span></div>
      <div><b>3</b><span>角色权限层级</span></div>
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
        <label class="auth-field"><span>用户名</span><span class="auth-input"><User :size="17"/><input placeholder="请输入用户名（3-20 个字符）" autocomplete="username"/></span></label>
        <label class="auth-field"><span>密码</span><span class="auth-input"><Lock :size="17"/><input type="password" placeholder="请输入密码（至少 8 位）" autocomplete="new-password"/></span></label>
        <label class="auth-field"><span>确认密码</span><span class="auth-input"><Lock :size="17"/><input type="password" placeholder="请再次输入密码" autocomplete="new-password"/></span></label>
        <button type="submit" class="primary-btn auth-submit"><UserPlus :size="18"/>提交申请</button>
      </form>
      <div class="auth-links"><span>已有账号？</span><button type="button" @click="view='login'"><ArrowLeft :size="15"/>返回登录</button></div>
      <div class="auth-demo"><b>注册说明</b><span>提交后返回登录页并提示“已提交，等待管理员审批”。</span></div>
    </div>
  </main>
</div>
<div v-else-if="view==='projects'" class="app-shell">
  <aside class="sidebar">
    <div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="project-chip platform-user"><span class="project-avatar">林</span><span><b>林工</b><small>管理员 · admin</small></span></div>
    <div class="nav-label">平台导航</div>
    <button class="nav-item active"><LayoutGrid :size="19"/>项目目录</button>
    <button v-if="loginUsername==='admin'" class="nav-item" @click="view='admin'"><ShieldCheck :size="19"/>管理端</button>
    <div class="side-rule"></div>
    <div class="nav-label">快捷入口</div>
    <button class="nav-item" @click="enterWorkspace"><Boxes :size="19"/>最近项目</button>
    <div class="side-bottom"><span class="online-dot"></span>示例数据 · 设计预览</div>
  </aside>
  <main class="main-area">
    <header class="topbar">
      <div><span class="crumb">碳建智算平台</span><span class="slash">/</span><b>项目目录</b></div>
      <div class="top-actions">
        <button v-if="loginUsername==='admin'" class="outline-btn" @click="view='admin'"><ShieldCheck :size="16"/>管理端</button>
        <button class="primary-btn" @click="showCreate=true"><Plus :size="17"/>新建项目</button>
        <button class="outline-btn" @click="logout"><LogOut :size="16"/>退出登录</button>
      </div>
    </header>
    <section class="directory-page">
      <div class="page-title dir-heading">
        <div><div class="eyebrow">工作台 · 全部项目</div><h1>项目目录 <span class="title-tag dir-count">{{directoryProjects.length}} 个项目</span></h1><p>选择项目进入碳数据工作区，或新建项目开始核算。</p></div>
      </div>
      <div class="dir-toolbar"><label class="search-field"><Search :size="18"/><input placeholder="搜索项目名称或省市…"/></label><span class="dir-toolbar-note">按更新时间排序</span></div>
      <div class="project-card-grid">
        <article v-for="p in directoryProjects" :key="p.name" class="project-card" @click="enterWorkspace">
          <header><div class="pcard-identity"><span class="pcard-avatar" :class="'tone-'+p.tone">{{p.initial}}</span><div><h2>{{p.name}}</h2><p><MapPin :size="13"/>{{p.location}}</p></div></div><span class="pcard-state" :class="'state-'+p.tone">{{p.state}}</span></header>
          <div class="pcard-stats"><div><small>建筑面积</small><b>{{p.area}} <i>㎡</i></b></div><div><small>记录数</small><b>{{p.records}} <i>条</i></b></div><div><small>版本</small><b>{{p.version}}</b></div></div>
          <footer><span>更新于 {{p.updated}}</span><div class="pcard-actions"><button class="pcard-enter" @click.stop="enterWorkspace">进入工作区<ChevronRight :size="15"/></button><button class="pcard-delete" aria-label="删除项目" @click.stop="showDelete=true"><Trash2 :size="15"/></button></div></footer>
        </article>
      </div>
    </section>
    <div v-if="showCreate" class="modal-backdrop" @click.self="showCreate=false">
      <div class="modal-card">
        <header><div><span class="modal-kicker"><Building2 :size="14"/>新建项目</span><h2>创建碳数据项目</h2></div><button class="modal-close" aria-label="关闭" @click="showCreate=false"><X :size="17"/></button></header>
        <p class="modal-note">示例弹窗 · 仅用于展示新建项目表单的排版与留白，不会写入真实数据。</p>
        <div class="modal-form">
          <label>项目名称<input placeholder="例如：滨江科创中心二期"/></label>
          <label>建筑面积（㎡）<input placeholder="例如：48600"/></label>
          <label>所在省市<select><option>浙江省 · 杭州市</option><option>浙江省 · 宁波市</option><option>上海市 · 浦东新区</option></select></label>
        </div>
        <footer><button class="outline-btn" @click="showCreate=false">取消</button><button class="primary-btn" @click="showCreate=false"><Plus :size="16"/>创建项目</button></footer>
      </div>
    </div>
    <div v-if="showDelete" class="modal-backdrop" @click.self="showDelete=false">
      <div class="modal-card">
        <header><div><span class="modal-kicker"><Trash2 :size="14"/>删除确认</span><h2>确认删除该项目？</h2></div><button class="modal-close" aria-label="关闭" @click="showDelete=false"><X :size="17"/></button></header>
        <div class="modal-warning"><Ban :size="19"/><div><b>删除后不可恢复</b>该项目下的阶段记录、版本与审计日志将一并归档，示例数据不会被真正删除。</div></div>
        <footer><button class="outline-btn" @click="showDelete=false">取消</button><button class="pcard-delete modal-delete-confirm" @click="showDelete=false">确认删除</button></footer>
      </div>
    </div>
  </main>
</div>
<div v-else-if="view==='admin'" class="app-shell">
  <aside class="sidebar">
    <div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
    <div class="project-chip platform-user"><span class="project-avatar">林</span><span><b>林工</b><small>管理员 · admin</small></span></div>
    <div class="nav-label">平台导航</div>
    <button class="nav-item" @click="view='projects'"><LayoutGrid :size="19"/>项目目录</button>
    <button class="nav-item active"><ShieldCheck :size="19"/>管理端</button>
    <div class="side-rule"></div>
    <div class="nav-label">管理工具</div>
    <button class="nav-item" @click="adminTab='pending'"><Users :size="19"/>账号审批<span class="nav-count">3</span></button>
    <button class="nav-item" @click="adminTab='logs'"><FileText :size="19"/>审计日志</button>
    <div class="side-bottom"><span class="online-dot"></span>管理员视图 · 设计预览</div>
  </aside>
  <main class="main-area">
    <header class="topbar">
      <div><span class="crumb">碳建智算平台</span><span class="slash">/</span><b>管理端</b></div>
      <div class="top-actions"><span class="period">管理员 · 林工</span><button class="outline-btn" @click="logout"><LogOut :size="16"/>退出登录</button></div>
    </header>
    <section class="admin-page">
      <div class="page-title">
        <div><div class="eyebrow">平台管理 · 仅管理员可见</div><h1>管理端 <span class="title-tag admin-tag">admin</span></h1><p>账号审批、用户角色与审计日志示例数据，用于核对表格、标签与按钮排版。</p></div>
        <div class="title-actions"><button class="outline-btn" @click="view='projects'"><ArrowLeft :size="16"/>返回项目目录</button></div>
      </div>
      <div class="admin-tabs" role="tablist">
        <button type="button" role="tab" :class="{active:adminTab==='pending'}" @click="adminTab='pending'"><Users :size="16"/>待审批账号<span class="tab-count">3</span></button>
        <button type="button" role="tab" :class="{active:adminTab==='users'}" @click="adminTab='users'"><User :size="16"/>用户管理<span class="tab-count">6</span></button>
        <button type="button" role="tab" :class="{active:adminTab==='logs'}" @click="adminTab='logs'"><FileText :size="16"/>审计日志<span class="tab-count">8</span></button>
      </div>
      <section v-if="adminTab==='pending'" class="admin-panel">
        <header class="admin-panel-head"><div><h2>待审批账号</h2><p>新注册账号需管理员审批通过后，方可访问项目数据。</p></div><span class="panel-hint">示例数据</span></header>
        <div class="table-wrap"><table class="admin-table"><thead><tr><th>账号</th><th>所属单位</th><th>申请用途</th><th>申请时间</th><th>操作</th></tr></thead><tbody><tr v-for="a in pendingAccounts" :key="a.username"><td><b>{{a.username}}</b><small>{{a.name}}</small></td><td>{{a.org}}</td><td>{{a.reason}}</td><td>{{a.time}}</td><td><span class="admin-actions"><button class="mini-btn approve"><Check :size="14"/>通过</button><button class="mini-btn reject"><X :size="14"/>拒绝</button></span></td></tr></tbody></table></div>
      </section>
      <section v-else-if="adminTab==='users'" class="admin-panel">
        <header class="admin-panel-head"><div><h2>用户管理</h2><p>按角色控制项目访问与操作范围，管理员账号不可删除。</p></div><span class="panel-hint">示例数据</span></header>
        <div class="table-wrap"><table class="admin-table"><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>所属项目</th><th>最近登录</th><th>操作</th></tr></thead><tbody><tr v-for="u in platformUsers" :key="u.username"><td><b>{{u.username}}</b></td><td>{{u.name}}</td><td><span class="role-badge" :class="u.roleClass">{{u.role}}</span></td><td>{{u.project}}</td><td>{{u.last}}</td><td><button class="mini-btn"><ShieldCheck :size="14"/>调整角色</button></td></tr></tbody></table></div>
      </section>
      <section v-else class="admin-panel">
        <header class="admin-panel-head"><div><h2>审计日志</h2><p>记录账号审批、项目变更与数据导出等关键操作。</p></div><span class="panel-hint">示例数据</span></header>
        <div class="table-wrap"><table class="admin-table"><thead><tr><th>时间</th><th>操作</th><th>操作人</th><th>结果</th></tr></thead><tbody><tr v-for="log in auditLogs" :key="log.time+log.action"><td>{{log.time}}</td><td><b class="audit-action">{{log.action}}</b></td><td>{{log.operator}}</td><td><span class="audit-result" :class="log.ok?'result-success':'result-fail'"><i></i>{{log.result}}</span></td></tr></tbody></table></div>
      </section>
    </section>
  </main>
</div>
<div v-else class="app-shell" :class="{'entry-view':activePage==='数据填报','project-view':activePage==='项目概览'}"><aside class="sidebar workspace-sidebar"><div class="brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div><div class="project-chip"><span class="project-avatar">CL</span><span><b>滨江科创中心</b><small>建造碳数据 · 2025</small></span></div><button class="sidebar-back" @click="view='projects'"><ArrowLeft :size="16"/>返回项目目录</button><div class="nav-label">项目导航</div>
    <button class="stage-nav" :class="{active:activePage==='项目概览'}" @click="activePage='项目概览'"><span class="stage-num">01</span><span>项目概览</span></button>
    <button class="stage-nav" :class="{active:activePage==='项目信息'}" @click="activePage='项目信息'"><span class="stage-num">02</span><span>项目信息</span></button>
    <button class="stage-nav" :class="{active:activePage==='建材碳排放'}" @click="activePage='建材碳排放'"><span class="stage-num">03</span><span>建材碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='运输碳排放'}" @click="activePage='运输碳排放'"><span class="stage-num">04</span><span>运输碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='施工碳排放'}" @click="activePage='施工碳排放'"><span class="stage-num">05</span><span>施工碳排放</span></button>
    <button class="stage-nav" :class="{active:activePage==='回收减碳'}" @click="activePage='回收减碳'"><span class="stage-num">06</span><span>回收减碳</span></button>
    <button class="stage-nav" :class="{active:activePage==='排放分析'}" @click="activePage='排放分析'"><span class="stage-num">07</span><span>排放分析</span></button>
    <button class="stage-nav" :class="{active:activePage==='成本分析'}" @click="activePage='成本分析'"><span class="stage-num">08</span><span>成本分析</span></button>
    <div class="side-rule"></div>
    <div class="nav-label">数据与配置</div>
    <button class="nav-item nav-item-compact" :class="{active:activePage==='数据填报'}" @click="activePage='数据填报'"><ClipboardList :size="18"/>数据填报<span class="nav-count">12</span></button>
    <button class="nav-item nav-item-compact" :class="{active:activePage==='因子配置'}" @click="activePage='因子配置'"><SlidersHorizontal :size="18"/>因子配置</button>
    <button class="nav-item nav-item-compact" :class="{active:activePage==='版本与报告'}" @click="activePage='版本与报告'"><History :size="18"/>版本与报告</button>
    <div class="side-rule"></div>
    <button class="nav-item nav-item-compact" :class="{active:activePage==='导出报告'}" @click="activePage='导出报告'"><FileDown :size="18"/>导出报告</button>
    <div class="side-bottom"><span class="online-dot"></span>项目数据已同步 <small>· 09:42</small></div></aside><main class="main-area"><header class="topbar"><div><span class="crumb">碳排放管理</span><span class="slash">/</span><b>{{activePage}}</b></div><div class="top-actions"><span class="period">核算周期　2025 全年⌄</span><button class="avatar">林</button></div></header>
<section v-if="activePage==='项目概览'" class="sc-page">
  <div class="sc-kpis">
    <div class="sc-kpi"><b style="color:#55ADD8">443</b><small>tCO₂e</small></div>
    <div class="sc-kpi"><b style="color:#62B6D2">5.71</b><small>tCO₂e</small></div>
    <div class="sc-kpi"><b style="color:#F19B43">39.76</b><small>tCO₂e</small></div>
    <div class="sc-kpi"><b style="color:#67BD79">101.19</b><small>tCO₂e</small></div>
    <div class="sc-kpi"><b style="color:#F4B64E">387.28</b><small>tCO₂e</small></div>
  </div>

  <div class="sc-grid">
    <article class="sc-panel">
      <header class="sc-head"><i class="sc-dot"></i><h2>施工碳排放</h2></header>
      <div class="sc-legend"><span><i class="sc-sw" style="background:#69C4C7"></i>碳排放量（tCO₂e）</span></div>
      <div class="sc-plot">
        <div class="sc-yaxis"><span>23.7</span><span>17.8</span><span>11.8</span><span>5.9</span><span>0</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i></i><i></i><i></i><i></i><i></i></div>
          <div class="sc-cols">
            <div class="sc-col"><b>23.7</b><div class="sc-bar" style="height:100%;background:#DF795D"></div><span>推土机</span></div>
            <div class="sc-col"><b>18.1</b><div class="sc-bar" style="height:76.4%;background:#DF795D"></div><span>运输机</span></div>
            <div class="sc-col"><b>8</b><div class="sc-bar" style="height:33.8%;background:#DF795D"></div><span>挖掘机</span></div>
          </div>
        </div>
      </div>
      <div class="sc-legend sc-legend-sep"><span><i class="sc-sw" style="background:#f5a623"></i>台班总价（万元）</span></div>
      <div class="sc-donut-row">
        <div class="sc-donut" style="background:conic-gradient(#4D8FE9 0 51%,#69C4C7 51% 80%,#63B36C 80% 100%)"><div><b>3.5</b><small>万元</small></div></div>
        <ul class="sc-legend-list">
          <li><i style="background:#4D8FE9"></i>推土机<b>1.8</b></li>
          <li><i style="background:#69C4C7"></i>挖掘机<b>1</b></li>
          <li><i style="background:#63B36C"></i>运输机<b>0.7</b></li>
        </ul>
      </div>
    </article>

    <article class="sc-panel sc-center">
      <input ref="imageInput" class="sc-image-input" type="file" accept="image/*" @change="loadProjectImage"/>
      <div class="sc-center-body">
        <img v-if="projectImage" :src="projectImage" alt="项目图片"/>
        <div v-else class="sc-placeholder">
          <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 22 24 8l16 14v18a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z"/></svg>
          <b>中心大厦 A 座建设工程</b>
          <small>请在项目信息中导入项目图片</small>
        </div>
      </div>
      <div class="sc-center-foot">
        <span class="sc-center-name">中心大厦 A 座建设工程</span>
        <span class="sc-img-tools">
          <button type="button" @click="openImagePicker">{{ projectImage ? '替换图片' : '上传图片' }}</button>
          <button v-if="projectImage" type="button" @click="removeProjectImage">删除图片</button>
        </span>
      </div>
      
    </article>

    <article class="sc-panel">
      <header class="sc-head">
        <i class="sc-dot"></i><h2>建材生产碳排放</h2>
        <a class="sc-price-link" href="https://www.zjzj.net/" target="_blank" rel="noopener noreferrer">市场指导价格</a>
      </header>
      <div class="sc-legend"><span><i class="sc-sw" style="background:#4E89E7"></i>碳排放量（tCO₂e）</span></div>
      <div class="sc-plot">
        <div class="sc-yaxis"><span>225.7</span><span>169.3</span><span>112.9</span><span>56.4</span><span>0</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i></i><i></i><i></i><i></i><i></i></div>
          <div class="sc-cols">
            <div class="sc-col"><b>225.7</b><div class="sc-bar" style="height:100%;background:#449CC5"></div><span>铸造生铁</span></div>
            <div class="sc-col"><b>177</b><div class="sc-bar" style="height:78.4%;background:#449CC5"></div><span>水泥P52.5</span></div>
            <div class="sc-col"><b>22</b><div class="sc-bar" style="height:9.7%;background:#449CC5"></div><span>钢绞板</span></div>
            <div class="sc-col"><b>18</b><div class="sc-bar" style="height:8%;background:#449CC5"></div><span class="nowrap">通用陶瓷砖</span></div>
            <div class="sc-col"><b>0.3</b><div class="sc-bar" style="height:1.2%;background:#449CC5"></div><span>页岩石</span></div>
          </div>
        </div>
      </div>
      <div class="sc-legend sc-legend-sep">
        <span><i class="sc-sw" style="background:#4E89E7"></i>市场价（元）</span>
        <span><i class="sc-sw" style="background:#4ad6b0"></i>成交价（元）</span>
      </div>
      <div class="sc-line-wrap">
        <div class="sc-line-plot">
          <svg viewBox="0 0 320 92" preserveAspectRatio="none" role="img" aria-label="市场价与成交价对比折线图">
            <polyline :points="scPriceChart.marketPoints" fill="none" stroke="#67b7e8" stroke-width="2" vector-effect="non-scaling-stroke"/>
            <polyline :points="scPriceChart.dealPoints" fill="none" stroke="#4ad6b0" stroke-width="2" vector-effect="non-scaling-stroke"/>
            <g fill="#67b7e8"><circle v-for="(d,i) in scPriceChart.marketDots" :key="'m'+i" :cx="d.x" :cy="d.y" r="3"/></g>
            <g fill="#4ad6b0"><circle v-for="(d,i) in scPriceChart.dealDots" :key="'d'+i" :cx="d.x" :cy="d.y" r="3"/></g>
          </svg>
          <div class="sc-line-tags">
            <span v-for="t in scPriceTags" :key="t.text + t.kind" :class="t.kind === 'm' ? 't-m' : 't-d'" :style="{ left: t.xp + '%', top: t.yp + '%' }">{{ t.text }}</span>
          </div>
        </div>
        <div class="sc-xlabels"><span>铸造生铁</span><span>水泥P52.5</span><span>钢绞板</span><span class="nowrap">通用陶瓷砖</span><span>页岩石</span></div>
      </div>
    </article>

    <article class="sc-panel sc-transport">
      <header class="sc-head"><i class="sc-dot"></i><h2>运输碳排放</h2></header>
      <div class="sc-legend">
        <span><i class="sc-sw" style="background:#69C4C7"></i>碳排放量（tCO₂e）</span>
        <span><i class="sc-sw" style="background:#4ad6b0"></i>运输总价（万元）</span>
      </div>
      <div class="sc-plot">
        <div class="sc-yaxis"><span>3.3</span><span>2.5</span><span>1.7</span><span>0.8</span><span>0</span></div>
        <div class="sc-plot-area">
          <div class="sc-gridlines"><i></i><i></i><i></i><i></i><i></i></div>
          <div class="sc-cols sc-cols-transport">
            <div class="sc-col" v-for="(bar, i) in scTransportBars.bars" :key="i">
              <div class="sc-bar" :class="{ 'sc-bar-low': bar.h < 20 }" :style="{ height: bar.h + '%', background: '#4E89E7' }"><b>{{ bar.label }}</b></div>
            </div>
          </div>
          <svg class="sc-overlay" viewBox="0 0 320 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline :points="scTransportBars.points" fill="none" stroke="#4ad6b0" stroke-width="2" vector-effect="non-scaling-stroke"/>
            <g fill="#0d2440" stroke="#4ad6b0" stroke-width="2"><circle v-for="(d,i) in scTransportBars.dots" :key="'t'+i" :cx="d.x" :cy="d.y" r="3.2"/></g>
          </svg>
          <div class="sc-line-tags sc-tags-transport">
            <span v-for="t in scTransportTags" :key="t.text" :style="{ left: t.xp + '%', top: t.yp + '%' }">{{ t.text }}</span>
          </div>
        </div>
      </div>
      <div class="sc-xrow">
        <span v-for="d in scTransportData" :key="d.name" :title="d.name + ' ' + d.load">{{ d.name }}<i>{{ d.load }}</i></span>
      </div>
    </article>

    <article class="sc-panel">
      <header class="sc-head sc-head-center"><i class="sc-dot"></i><h2>项目碳排放总览</h2></header>
      <div class="sc-total-line">碳排放量 <b>387.3</b> <small>tCO₂e</small></div>
      <div class="sc-total-plot">
        <svg viewBox="0 0 320 200" preserveAspectRatio="none" role="img" aria-label="各阶段碳排放正负柱状图">
          <g stroke="#264066" stroke-width="1" vector-effect="non-scaling-stroke">
            <line x1="34" y1="30" x2="316" y2="30"/><line x1="34" y1="60" x2="316" y2="60"/>
            <line x1="34" y1="90" x2="316" y2="90"/><line x1="34" y1="120" x2="316" y2="120"/>
          </g>
          <line x1="34" y1="150" x2="316" y2="150" stroke="#3b6a94" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
          <rect x="25" y="30" width="40" height="120" fill="#E89223"/>
          <rect x="105" y="148.5" width="40" height="1.5" fill="#4E89E7"/>
          <rect x="185" y="139.2" width="40" height="10.8" fill="#E89223"/>
          <rect x="265" y="150" width="40" height="27.4" fill="#63B36C"/>
        </svg>
        <div class="sc-total-y"><span>443</span><span>332.3</span><span>221.5</span><span>110.8</span><span>0</span></div>
        <div class="sc-total-tags">
          <span style="left:14.1%;top:12%">443</span>
          <span style="left:39.1%;top:70%">5.7</span>
          <span style="left:64.1%;top:65%">39.8</span>
          <span style="left:89.1%;top:71%">-101.2</span>
        </div>
        <div class="sc-total-x"><span>建材生产</span><span>运输</span><span>施工</span><span>回收</span></div>
      </div>
    </article>

    <article class="sc-panel">
      <header class="sc-head"><i class="sc-dot"></i><h2>回收碳排放</h2></header>
      <div class="sc-recycle-row">
        <div class="sc-donut sc-donut-lg" style="background:conic-gradient(#4a90e2 0 100%)"><div><b>101.19</b><small>tCO₂e</small></div></div>
        <ul class="sc-legend-list">
          <li><i style="background:#4a90e2"></i>金属<b>101.19</b></li>
        </ul>
      </div>
    </article>
  </div>
</section>
<section v-else-if="stages.some(s=>s.name===activePage)" class="stage-page"><div class="page-title"><div><div class="eyebrow">生命周期阶段 · 滨江科创中心</div><h1>{{activePage}}</h1><p>2025 全年核算周期　·　阶段数据与排放结构</p></div><div class="title-actions"><button class="outline-btn" @click="activePage='项目概览'">返回项目概览</button><button class="primary-btn" @click="activePage='数据填报'"><Plus :size="17"/>数据填报</button></div></div><div class="stage-summary"><div><small>阶段汇总排放</small><b>{{stageData()?.value}} <i>tCO₂e</i></b><span>占项目总排放 {{stageData()?.share}}</span></div><div><small>核算说明</small><b class="summary-desc">{{stageData()?.detail}}</b><span>数据来源：项目示例记录</span></div></div><div class="stage-detail-grid"><article class="stage-card"><header><div><small>阶段分析</small><h2>{{activePage==='建材碳排放'?'主要材料排放排行':activePage==='运输碳排放'?'运输记录排放趋势':activePage==='施工碳排放'?'施工能源构成':'回收类别减排构成'}}</h2></div><a v-if="activePage==='建材碳排放'" class="price-guide-link stage-price-link" href="https://www.zjzj.net/" target="_blank" rel="noopener noreferrer">市场指导价格</a><span>示例数据</span></header><div v-if="activePage==='建材碳排放'" class="stage-bars"><div v-for="m in materials" :key="m[0]" class="stage-bar-row"><span>{{m[0]}}</span><div class="bar-track"><i :style="{width:(m[1]/225.7*100)+'%'}"></i></div><b>{{m[1]}} <small>tCO₂e</small></b></div></div><div v-else-if="activePage==='运输碳排放'" class="stage-line-chart">
          <div class="slc-y"><span>2.0</span><span>1.5</span><span>1.0</span><span>0.5</span><span>0</span></div>
          <div class="slc-area">
            <div class="slc-grid"><i></i><i></i><i></i><i></i><i></i></div>
            <svg viewBox="0 0 400 200" preserveAspectRatio="none" aria-label="各运输方式碳排放趋势">
              <polygon points="50,86 150,78 250,34 350,47 350,190 50,190" fill="#4ad6b0" fill-opacity="0.10"/><polyline points="50,86 150,78 250,34 350,47" fill="none" stroke="#4ad6b0" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
              <g fill="#0d2440" stroke="#4ad6b0" stroke-width="2.5">
                <circle cx="50" cy="86" r="4"/><circle cx="150" cy="78" r="4"/><circle cx="250" cy="34" r="4"/><circle cx="350" cy="47" r="4"/>
              </g>
            </svg>
            <div class="slc-tags">
              <span style="left:12.5%;top:43%">1.15</span>
              <span style="left:37.5%;top:39%">1.24</span>
              <span style="left:62.5%;top:17%">1.73</span>
              <span style="left:87.5%;top:23.5%">1.59</span>
            </div>
            <div class="slc-x">
              <span>轻型汽油货车<small>载重 2t</small></span>
              <span>重型载货汽车<small>载重 46t</small></span>
              <span>中型汽油货车<small>载重 8t</small></span>
              <span>重型柴油货车<small>载重 10t</small></span>
            </div>
          </div>
        </div><div v-else-if="activePage==='施工碳排放'"><div class="energy-stack"><i v-for="(m,i) in energies" :key="m[0]" :style="{width:(m[1]/22.4*100)+'%'}" :class="'energy-'+i"></i></div><div class="composition-list"><div v-for="(m,i) in energies" :key="m[0]"><i :class="'dot-'+i"></i><span>{{m[0]}}</span><b>{{m[1]}} tCO₂e</b></div></div></div><div v-else class="recycle-chart"><div class="recycle-donut"><div><b>100%</b><small>类别占比</small></div></div><div class="recycle-legend"><div v-for="(m,i) in recycling" :key="m[0]"><i :class="'recycle-'+i"></i><span>{{m[0]}}</span><b>{{m[1]}}%</b></div></div></div></article><article class="stage-card stage-import">
        <header><div><small>导入清单</small><h2>{{stageImport().title}} · 分项导入清单</h2></div><span>{{stageImport().rows.length}} 条记录</span></header>
        <div class="stage-picker" v-if="activePage==='施工碳排放'">
          <input class="picker-input" v-model="machineQuery" placeholder="输入机械名称，如：起重机、推土机"/>
          <div class="picker-list" v-if="machineMatches.length">
            <button type="button" v-for="m in machineMatches" :key="m.name+m.spec" @click="pickMachine(m)">{{m.name}} {{m.spec}}</button>
          </div>
          <div class="picker-result" v-if="pickedMachine">
            <span>汽油 <b>{{pickedMachine.gasoline ?? '—'}}</b> kg</span>
            <span>柴油 <b>{{pickedMachine.diesel ?? '—'}}</b> kg</span>
            <span>电 <b>{{pickedMachine.electric ?? '—'}}</b> kWh</span>
            <small>已自动匹配《表C.0.1 常用施工机械台班能源用量》</small>
          </div>
        </div>
        <div class="stage-picker" v-if="activePage==='运输碳排放'">
          <select class="picker-input" v-model="pickedVehicle">
            <option v-for="v in transportVehicles" :key="v.name" :value="v.name">{{v.name}}</option>
          </select>
          <div class="picker-result">
            <span>碳排放因子 <b>{{vehicleFactor}}</b> kgCO₂e/(t·km)</span>
            <small>来源：《表E.0.1 各类运输方式的碳排放因子》</small>
          </div>
        </div>
        <div class="table-wrap"><table class="stage-table"><thead><tr><th v-for="h in stageImport().cols" :key="h">{{h}}</th></tr></thead>
          <tbody><tr v-for="(r,ri) in stageImport().rows" :key="ri"><td v-for="(c,ci) in r" :key="ci">{{c}}</td></tr>
          <tr class="stage-table-sum"><td v-for="(c,ci) in stageImport().summary" :key="ci">{{c}}</td></tr></tbody></table></div>
      </article>
      </div>
  </section>

  <section v-else-if="activePage==='数据填报'" class="entry-page">
    <div class="page-title">
      <div><div class="eyebrow">数据录入 · 滨江科创中心 · 2025 全年</div><h1>数据填报</h1>
        <p>按建造生命周期阶段录入活动数据，核算结果自动关联项目碳数据。</p></div>
      <div class="title-actions">
        <button class="outline-btn" @click="toast('清单模板已下载（示例）')"><Download :size="16"/>导出清单</button>
        <button class="primary-btn" @click="toast('导入清单（示例）')"><Upload :size="16"/>导入清单</button>
      </div>
    </div>
    <div class="entry-content">
      <div class="entry-toolbar">
        <div><h2>活动数据台账</h2><p>仅搜索已添加的材料、车辆、机械记录，不匹配内置附录数据。</p></div>
        <label class="search-field"><Search :size="18"/><input v-model="search" placeholder="搜索已添加的材料、供应商或阶段…"/></label>
      </div>
      <div class="entry-actionbar">
        <div><b>当前项目</b><small>滨江科创中心 · 建造碳数据</small></div>
        <div class="entry-btn-group">
          <button class="outline-btn" @click="toast('已保存草稿（示例）')"><Save :size="15"/>保存草稿</button>
          <button class="primary-btn" @click="toast('已提交核算（示例）')"><Send :size="15"/>提交核算</button>
        </div>
      </div>
      <div class="entry-stats">
        <div><small>已录入条目</small><b>{{rows.length}}</b><span>条活动数据</span></div>
        <div><small>待复核</small><b>{{rows.filter(r=>r.state==='待复核').length}}</b><span>条记录</span></div>
        <div><small>核算排放</small><b>387.28</b><span>tCO₂e</span></div>
        <div><small>核算完成度</small><b>86%</b><span>四个阶段</span></div>
      </div>
      <div class="table-wrap">
        <table class="wtable">
          <thead><tr><th>阶段 / 活动项目</th><th>数据来源</th><th>活动数据</th><th>排放因子</th><th>核算排放</th><th>状态</th></tr></thead>
          <tbody><tr v-for="row in rows" :key="row.item">
            <td><small>{{row.stage}}</small><b class="row-item">{{row.item}}</b></td>
            <td>{{row.source}}</td>
            <td><b>{{row.amount}}</b> {{row.unit}}</td>
            <td>{{row.factor}}</td>
            <td><b>{{row.emission}}</b> <small>tCO₂e</small></td>
            <td><span class="status" :class="row.state==='已核验'?'verified':row.state==='待复核'?'review':'todo'"><i></i>{{row.state}}</span></td>
          </tr></tbody>
        </table>
      </div>
    </div>
  </section>

  <section v-else-if="activePage==='项目信息'" class="info-page">
    <div class="page-title">
      <div><div class="eyebrow">项目资料 · 滨江科创中心</div><h1>项目信息 <span class="title-tag">核算中</span></h1>
        <p>维护项目基本信息、核算边界与负责人，作为碳核算与报告生成的基础资料。</p></div>
      <div class="title-actions">
        <button class="outline-btn" @click="activePage='项目概览'"><ArrowLeft :size="16"/>返回项目概览</button>
        <button class="primary-btn" @click="toast('项目信息已保存（示例）')"><Save :size="16"/>保存信息</button>
      </div>
    </div>
    <div class="info-layout">
      <div class="info-stack">
        <article class="wcard">
          <header class="wcard-head"><div><h2>基本信息</h2><p>对应报告模板「项目概况」表字段，将同步至导出报告。</p></div><span class="wcard-hint">9 项</span></header>
          <div class="wcard-body">
            <div class="info-form">
              <label class="span-2">项目名称<input v-model="projectInfo.name" placeholder="请输入项目名称"/></label>
              <label>项目地址<input v-model="projectInfo.address" placeholder="请输入项目地址"/></label>
              <label>建筑类型 / 功能<select v-model="projectInfo.buildingType"><option v-for="t in buildingTypes" :key="t">{{t}}</option></select></label>
              <label>地上 / 地下建筑面积<input v-model="projectInfo.area" placeholder="如 48,600"/></label>
              <label>结构形式<input v-model="projectInfo.structure" placeholder="如 框架剪力墙结构"/></label>
              <label>设计使用年限<input v-model="projectInfo.life" placeholder="如 50 年"/></label>
              <label>核算期<input v-model="projectInfo.period" placeholder="如 2025 全年"/></label>
              <label>主要能源系统<input v-model="projectInfo.energy" placeholder="电力、柴油、汽油"/></label>
              <label class="span-2">电网排放因子及年份<input v-model="projectInfo.gridFactor" placeholder="0.5703 kgCO₂e/kWh（2025 年）"/></label>
            </div>
          </div>
        </article>
        <article class="wcard info-image-card">
        <header class="wcard-head">
          <div><h2>项目图片</h2><p>与项目概览页共用同一张图片，上传后自动压缩并完整显示。</p></div>
          <div class="image-tools"><button @click="openInfoImagePicker"><ImagePlus :size="15"/>{{projectImage?'替换':'上传'}}</button><button v-if="projectImage" @click="removeProjectImage" aria-label="删除图片"><Trash2 :size="15"/></button></div>
          <input ref="infoImageInput" class="image-input" type="file" accept="image/*" @change="loadProjectImage"/>
        </header>
        <div class="wcard-body">
          <div class="project-image-frame info-image-frame">
            <img v-if="projectImage" :src="projectImage" alt="项目图片"/>
            <div v-else class="model-placeholder"><div class="building-model"><span></span><span></span><span></span><span></span></div><b>项目图片预览</b><small>上传项目照片作为项目封面与报告封面</small><button @click="openInfoImagePicker">选择图片</button></div>
          </div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>项目周期与负责人</h2><p>项目周期用于区分核算年度，负责人负责数据复核与版本发布。</p></div></header>
        <div class="wcard-body">
          <div class="info-form">
            <label>开工日期<input v-model="projectInfo.start" type="date"/></label>
            <label>竣工日期<input v-model="projectInfo.end" type="date"/></label>
            <label>项目负责人<input v-model="projectInfo.manager" placeholder="请输入负责人"/></label>
            <label>核算标准<select v-model="projectInfo.standard"><option>《建筑碳排放计算标准》 GB/T 51366-2019</option><option>《建筑节能与可再生能源利用通用规范》 GB 55015-2021</option><option>省级建筑碳排放核算导则</option></select></label>
          </div>
        </div>
      </article>
    </div>
    <div class="info-side">
      <article class="wcard">
        <header class="wcard-head"><div><h2>核算范围</h2><p>当前项目纳入四个生命周期阶段的碳排放核算。</p></div><span class="wcard-hint">4 个阶段</span></header>
        <div class="wcard-body">
          <div class="scope-list"><div v-for="(s,i) in scopeItems" :key="s.title" class="scope-item"><span class="scope-index">0{{i+1}}</span><div><b>{{s.title}}</b><small>{{s.desc}}</small></div></div></div>
          <div class="info-note"><Info :size="17"/><span>核算边界按“建材—运输—施工—回收”全生命周期口径统计，示例数据仅用于版面预览。</span></div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>填写说明</h2><p>按以下顺序完成项目建档与数据准备。</p></div></header>
        <div class="wcard-body"><ol class="guide-steps"><li v-for="step in guideSteps" :key="step">{{step}}</li></ol></div>
      </article>
    </div>
  </div>
</section>
<section v-else-if="activePage==='排放分析'" class="analysis-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">数据分析 · 滨江科创中心 · 2025 全年</div>
      <h1>排放分析</h1>
      <p>汇总四个生命周期阶段的排放与回收减碳，用于核对项目碳排放强度与建材构成。</p>
    </div>
    <div class="title-actions">
      <button class="outline-btn" @click="activePage='成本分析'"><ChartColumn :size="16"/>成本分析</button>
      
    </div>
  </div>
  <div class="metric-grid two">
    <article v-for="m in emissionMetrics" :key="m.label" class="metric-card">
      <div class="metric-top"><span class="metric-label">{{m.label}}</span><span class="metric-icon"><component :is="m.icon" :size="18"/></span></div>
      <div class="metric-value">{{m.value}} <i>{{m.unit}}</i></div>
      <p class="metric-hint">{{m.hint}}</p>
    </article>
  </div>
  <div class="analysis-grid">
    <div class="analysis-col">
      <article class="wcard">
        <header class="wcard-head"><div><h2>排放构成</h2><p>四个生命周期阶段的排放占比与回收减碳构成。</p></div><span class="wcard-hint">合计 387.28 tCO₂e</span></header>
        <div class="wcard-body">
          <div class="chart-line">
            <div class="donut" :style="{background:emissionDonut}"><div class="donut-hole"><b>387.28</b><small>tCO₂e 净排放</small></div></div>
            <div class="legend-list"><div v-for="c in emissionComposition" :key="c.name"><i :style="{background:c.color}"></i><span>{{c.name}}</span><b>{{c.value}} <small>tCO₂e</small></b><small class="legend-share">{{c.share}}%</small></div></div>
          </div>
          <div class="table-wrap"><table class="wtable"><thead><tr><th>阶段</th><th>排放量（tCO₂e）</th><th>占比</th><th>说明</th></tr></thead><tbody><tr v-for="c in emissionComposition" :key="c.name+'row'"><td><b>{{c.name}}</b></td><td>{{c.value}}</td><td><span class="share-pill">{{c.share}}%</span></td><td>{{c.note}}</td></tr></tbody></table></div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>建材排放明细排名</h2><p>按核算排放从高到低排列，占比为占建材生产阶段排放。</p></div><span class="wcard-hint">前 5 项</span></header>
        <div class="wcard-body">
          <div class="table-wrap"><table class="wtable"><thead><tr><th>排名</th><th>建材名称</th><th>类别</th><th>用量</th><th>核算排放（tCO₂e）</th><th>占建材排放</th></tr></thead><tbody><tr v-for="r in materialRankRows" :key="r.material"><td><span class="rank-index">{{r.rank}}</span></td><td><b>{{r.material}}</b></td><td>{{r.category}}</td><td>{{r.amount}}</td><td>{{r.emission}}</td><td><span class="inline-share"><span class="inline-share-track"><i :style="{width:r.percent+'%'}"></i></span><small>{{r.share}}%</small></span></td></tr></tbody></table></div>
        </div>
      </article>
    </div>
    <div class="analysis-col">
      <article class="wcard">
        <header class="wcard-head"><div><h2>各阶段排放与回收减碳</h2><p>条形长度按阶段排放量对比。</p></div></header>
        <div class="wcard-body">
          <div class="wbar-list"><div v-for="s in emissionStageBars" :key="s.name" class="wbar-row" :class="{recycle:s.offset}"><span>{{s.name}}</span><span class="wbar-track"><i :style="{width:s.percent+'%'}"></i></span><span class="wbar-value">{{s.value}} <small>tCO₂e</small></span></div></div>
          <div class="info-note"><Info :size="17"/><span>回收减碳单独列示，条形长度按排放量对比，具体扣减口径以核算标准为准。</span></div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>碳排放强度</h2><p>项目关键强度指标，用于横向对比与目标跟踪。</p></div></header>
        <div class="wcard-body">
          <div class="stat-list">
            <div><span>单位面积排放</span><b>20.90 <small>kgCO₂e/㎡</small></b></div>
            <div><span>单位产值排放</span><b>0.42 <small>tCO₂e/万元</small></b></div>
            <div><span>建材排放占比</span><b>42%</b></div>
            <div><span>回收减碳比例</span><b class="green-text">9.7%</b></div>
          </div>
        </div>
      </article>
    </div>
  </div>
</section>
<section v-else-if="activePage==='成本分析'" class="cost-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">数据分析 · 滨江科创中心 · 2025 全年</div>
      <h1>成本分析</h1>
      <p>汇总建造阶段的成本投入，对比各阶段成本与建材成本构成。</p>
    </div>
    <div class="title-actions"><button class="outline-btn" @click="toast('成本明细已准备导出（示例）')"><FileDown :size="16"/>导出成本明细</button></div>
  </div>
  <div class="metric-grid">
    <article v-for="m in costMetrics" :key="m.label" class="metric-card">
      <div class="metric-top"><span class="metric-label">{{m.label}}</span><span class="metric-icon"><component :is="m.icon" :size="18"/></span></div>
      <div class="metric-value">{{m.value}} <i>{{m.unit}}</i></div>
      <p class="metric-hint">{{m.hint}}</p>
    </article>
  </div>
  <div class="cost-layout">
    <article class="wcard">
      <header class="wcard-head"><div><h2>阶段成本对比</h2><p>各生命周期阶段成本投入对比。</p></div><span class="wcard-hint">单位：万元</span></header>
      <div class="wcard-body">
        <div class="cost-chart"><div v-for="c in costCompare" :key="c.name" class="cost-col"><span class="cost-bar-wrap"><i class="cost-bar" :class="{alt:c.alt}" :style="{height:c.percent+'%'}"></i></span><b>{{c.value}}</b><span>{{c.name}}</span></div></div>
      </div>
    </article>
    <article class="wcard">
      <header class="wcard-head"><div><h2>成本构成</h2><p>各阶段成本占总成本比例。</p></div></header>
      <div class="wcard-body">
        <div class="cost-stack"><i v-for="c in costComposition" :key="c.name" :style="{width:c.width+'%',background:c.color}"></i></div>
        <div class="legend-list cost-legend"><div v-for="c in costComposition" :key="c.name"><i :style="{background:c.color}"></i><span>{{c.name}}</span><b>{{c.value}} <small>万元</small></b><small class="legend-share">{{c.share}}</small></div></div>
        <div class="info-note"><Info :size="17"/><span>总成本 1,286.4 万元，建材生产阶段成本占比最高。</span></div>
      </div>
    </article>
  </div>
  <article class="wcard cost-table-card">
    <header class="wcard-head"><div><h2>建材成本明细</h2><p>按建材成本从高到低排列，占比为占建材成本合计。</p></div><span class="wcard-hint">6 项材料</span></header>
    <div class="wcard-body">
      <div class="table-wrap"><table class="wtable"><thead><tr><th>建材名称</th><th>类别</th><th>成本（万元）</th><th>占建材成本</th><th>占项目总成本</th></tr></thead><tbody><tr v-for="r in costRows" :key="r.material"><td><b>{{r.material}}</b></td><td>{{r.category}}</td><td>{{r.cost}}</td><td><span class="inline-share"><span class="inline-share-track"><i :style="{width:r.percent+'%'}"></i></span><small>{{r.share}}</small></span></td><td><span class="share-pill">{{(parseFloat(r.share)/100*52.2).toFixed(1)}}%</span></td></tr></tbody></table></div>
    </div>
  </article>
</section>
<section v-else-if="activePage==='因子配置'" class="factor-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">配置中心 · 滨江科创中心</div>
      <h1>因子配置</h1>
      <p>维护建材与运输车辆的默认排放因子，填报时可按项目实际情况覆盖。</p>
    </div>
    <div class="title-actions"><button class="primary-btn" @click="toast('新增因子（示例）')"><Plus :size="16"/>新增因子</button></div>
  </div>
  <div class="factor-layout">
    <article class="wcard">
      <header class="wcard-head"><div><h2>建材排放因子</h2><p>建材生产阶段默认因子，单位为 tCO₂e/单位。</p></div><button class="outline-btn" @click="toast('新增建材因子（示例）')"><Plus :size="16"/>新增因子</button></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable"><thead><tr><th>材料</th><th>类别</th><th>单位</th><th>排放因子</th><th>操作</th></tr></thead><tbody><tr v-for="f in materialFactors" :key="f.material"><td><b>{{f.material}}</b></td><td>{{f.category}}</td><td>{{f.unit}}</td><td>{{f.factor}} <small>tCO₂e/{{f.unit}}</small></td><td><span class="admin-actions"><button class="mini-btn" @click="toast('编辑因子（示例）')"><PenLine :size="14"/>编辑</button><button class="mini-btn reject" @click="toast('删除因子（示例）')"><Trash2 :size="14"/>删除</button></span></td></tr></tbody></table></div>
      </div>
    </article>
    <article class="wcard">
      <header class="wcard-head"><div><h2>运输车辆因子</h2><p>运输配送阶段默认因子，单位为 tCO₂e/(t·km)。</p></div><button class="outline-btn" @click="toast('新增运输车辆因子（示例）')"><Plus :size="16"/>新增因子</button></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable"><thead><tr><th>车辆类型</th><th>类别</th><th>单位</th><th>排放因子</th><th>操作</th></tr></thead><tbody><tr v-for="f in transportFactors" :key="f.vehicle"><td><b>{{f.vehicle}}</b></td><td>{{f.category}}</td><td>{{f.unit}}</td><td>{{f.factor}} <small>tCO₂e/(t·km)</small></td><td><span class="admin-actions"><button class="mini-btn" @click="toast('编辑因子（示例）')"><PenLine :size="14"/>编辑</button><button class="mini-btn reject" @click="toast('删除因子（示例）')"><Trash2 :size="14"/>删除</button></span></td></tr></tbody></table></div>
      </div>
    </article>
  </div>
</section>
<section v-else-if="activePage==='版本与报告'" class="version-page">
  <div class="page-title">
    <div>
      <div class="eyebrow">版本管理 · 滨江科创中心 · 2025 全年</div>
      <h1>版本与报告</h1>
      <p>保存核算数据快照、查看历史版本，并导出 Excel 明细或 PDF 报告。</p>
    </div>
    <div class="title-actions"><button class="primary-btn" @click="toast('当前数据已保存为新版本（示例）')"><Save :size="16"/>保存版本</button></div>
  </div>
  <div class="version-layout">
    <div class="version-main">
    <article class="wcard">
      <header class="wcard-head"><div><h2>版本列表</h2><p>每次保存版本将记录当前核算数据快照。</p></div><span class="wcard-hint">4 个版本</span></header>
      <div class="wcard-body">
        <div class="table-wrap"><table class="wtable"><thead><tr><th>版本号</th><th>版本名称</th><th>保存时间</th><th>操作</th></tr></thead><tbody><tr v-for="v in versions" :key="v.version"><td><b>{{v.version}}</b></td><td><b>{{v.name}}</b><span v-if="v.current" class="current-tag">当前版本</span></td><td>{{v.time}}<small>{{v.operator}} 保存</small></td><td><span class="admin-actions"><button class="mini-btn" @click="toast('查看版本详情（示例）')"><FileText :size="14"/>查看</button><button class="mini-btn" @click="toast('重命名版本（示例）')"><PenLine :size="14"/>重命名</button><button class="mini-btn reject" @click="toast('删除版本（示例）')"><Trash2 :size="14"/>删除</button></span></td></tr></tbody></table></div>
      </div>
    </article>

      <article class="wcard version-logs">
        <header class="wcard-head"><div><h2>版本变更记录</h2><p>最近四次保存的关键变更说明。</p></div><span class="wcard-hint">按时间倒序</span></header>
        <div class="wcard-body">
          <ul class="version-timeline">
            <li><b>v2.3</b><span>补录施工阶段能源数据，修正台班单价与总价</span><small>2025-11-28 09:42 · 林工</small></li>
            <li><b>v2.2</b><span>更新建材与运输清单，替换三处排放因子</span><small>2025-11-21 15:26 · 张伟</small></li>
            <li><b>v2.1</b><span>调整回收阶段参数与残值比例</span><small>2025-11-12 10:08 · 张伟</small></li>
            <li><b>v1.0</b><span>项目初始建档，导入材料清单</span><small>2025-10-30 17:35 · 林工</small></li>
          </ul>
        </div>
      </article>
    </div>
    <div class="version-side">
      <article class="wcard">
        <header class="wcard-head"><div><h2>报告导出</h2><p>导出内容基于当前版本的项目信息、排放与成本数据。</p></div></header>
        <div class="wcard-body">
          <div class="report-options">
            <div class="report-option"><span class="report-icon"><FileSpreadsheet :size="20"/></span><div><b>Excel 明细工作簿</b><small>包含活动数据、排放因子与建材成本明细</small></div><button class="outline-btn" @click="toast('Excel 报告已准备导出（示例）')"><Download :size="15"/>导出</button></div>
            <div class="report-option"><span class="report-icon"><FileText :size="20"/></span><div><b>PDF 核算报告</b><small>包含项目概况、排放构成与阶段汇总</small></div><button class="primary-btn" @click="toast('PDF 报告已准备导出（示例）')"><Download :size="15"/>导出</button></div>
          </div>
          <div class="info-note"><Info :size="17"/><span>报告导出为示例按钮，不会生成真实文件。</span></div>
        </div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>版本概况</h2><p>当前项目的版本与导出状态。</p></div></header>
        <div class="wcard-body">
          <div class="stat-list">
            <div><span>当前版本</span><b>v2.3</b></div>
            <div><span>版本数量</span><b>4</b></div>
            <div><span>最近保存</span><b>2025-11-28</b></div>
            <div><span>最近导出</span><b>2025-11-27</b></div>
          </div>
        </div>
      </article>
    </div>
  </div>
</section>

  <section v-else-if="activePage==='导出报告'" class="report-page">
    <div class="page-title">
      <div><div class="eyebrow">报告中心 · 滨江科创中心 · 2025 全年</div><h1>导出报告</h1>
        <p>汇总项目概况、四个阶段分项数据与数据汇总，点击右上角按报告模板生成 Word 报告书。</p></div>
      <div class="title-actions"><button class="primary-btn" @click="toast('已按报告模板生成 Word 报告书（示例）')"><FileDown :size="16"/>导出报告</button></div>
    </div>
    <div class="report-main">
      <article class="wcard">
        <header class="wcard-head"><div><h2>报告封面信息</h2><p>报告编号、编制与委托单位、核算基准期与签发日期。</p></div><span class="wcard-hint">示例</span></header>
        <div class="wcard-body"><div class="report-cover">
          <label>报告编号<input value="GB/T51366-2019-滨江科创中心"/></label>
          <label>编制单位<input value="示例编制单位"/></label>
          <label>委托单位<input value="示例委托单位"/></label>
          <label>核算基准期<input value="2025-01-01 — 2025-12-31"/></label>
          <label>签发日期<input value="2025-12-31"/></label>
        </div></div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>项目概况</h2><p>项目基本信息与核算边界。</p></div></header>
        <div class="wcard-body"><div class="table-wrap"><table class="wtable report-kv"><tbody>
          <tr><th>项目名称</th><td>{{projectInfo.name}}</td><th>项目地址</th><td>{{projectInfo.address}}</td></tr>
          <tr><th>建筑类型 / 功能</th><td>{{projectInfo.buildingType}}</td><th>地上 / 地下建筑面积</th><td>{{projectInfo.area}} ㎡</td></tr>
          <tr><th>结构形式</th><td>{{projectInfo.structure}}</td><th>设计使用年限</th><td>{{projectInfo.life}}</td></tr>
          <tr><th>核算期</th><td>{{projectInfo.period}}</td><th>主要能源系统</th><td>{{projectInfo.energy}}</td></tr>
          <tr><th>电网排放因子及年份</th><td colspan="3">{{projectInfo.gridFactor}}</td></tr>
        </tbody></table></div></div>
      </article>
      <article class="wcard" v-for="(tbl,key) in stageImportTables" :key="key">
        <header class="wcard-head"><div><h2>{{tbl.title}}</h2><p>分项明细数据，与阶段导入清单一致。</p></div><span class="wcard-hint">{{tbl.rows.length}} 行明细</span></header>
        <div class="wcard-body"><div class="table-wrap"><table class="wtable report-table">
          <thead><tr><th v-for="h in tbl.cols" :key="h">{{h}}</th></tr></thead>
          <tbody><tr v-for="(r,ri) in tbl.rows" :key="ri"><td v-for="(c,ci) in r" :key="ci">{{c}}</td></tr>
          <tr class="stage-table-sum"><td v-for="(c,ci) in tbl.summary" :key="ci">{{c}}</td></tr></tbody>
        </table></div></div>
      </article>
      <article class="wcard">
        <header class="wcard-head"><div><h2>数据汇总</h2><p>各阶段碳排放、成本与占比汇总。</p></div></header>
        <div class="wcard-body"><div class="table-wrap"><table class="wtable report-table">
          <thead><tr><th>阶段</th><th>碳排放总量(tCO₂e)</th><th>单位面积碳排放量(tCO₂e/㎡)</th><th>成本(万元)</th><th>单位碳排放成本(元/tCO₂e)</th><th>碳排放占比(%)</th><th>成本占比(%)</th></tr></thead>
          <tbody><tr v-for="(r,ri) in stageSummaryRows" :key="ri"><td v-for="(c,ci) in r" :key="ci">{{c}}</td></tr></tbody>
        </table></div></div>
      </article>
    </div>
  </section>
  </main><Transition name="toast"><div v-if="notice" class="toast-message"><CheckCircle2 :size="19"/>{{notice}}</div></Transition></div></template>
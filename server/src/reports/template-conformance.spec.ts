import { describe, expect, it } from 'vitest'
import AdmZip from 'adm-zip'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReportSnapshot } from '@carbonledger/shared'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer } from './word-report.renderer'
import { CHART_HEIGHT, CHART_WIDTH } from './chart-svg'

/**
 * 模板一致性契约测试。
 *
 * 期望值逐字转录自用户提供的正式模板
 * 「使用版 成本-施工阶段全过程生命周期碳管理平台」(docx) 的正文解析结果：
 * 封面 5 个字段、声明与签署、1./2./3. 三个章节、2.1~2.4 四张阶段表列名、
 * 3. 数据汇总表列名与汇总行。三种导出格式都必须按这套结构输出。
 */

/* 模板表头（逐字，含半角括号与 kgCO₂ 的下标 2）。 */
const TEMPLATE_HEADERS = {
  overview: ['字段', '内容'],
  build: ['材料名称', '类型', '用量', '碳排放因子', '碳排放量', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数', '占比（%）'],
  transport: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子 (kgCO₂/t·km)', '碳排放量', '运输单价(元/t·km)', '运输总价（元）', '占比（%）'],
  construction: ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量', '台班单价（元）', '台班总价（万元）', '占比（%）'],
  recycling: ['回收材料', '材料类别', '回收量', '回收因子', '回收系数', '回收减碳量', '回收单价（元）', '回收残值（万元）'],
} as const

/*
 * 模板 3. 数据汇总 的列名是「碳排放总量(tCO2e)」「单位面积碳排放量(tCO2e/㎡)」
 * 「单位碳排放成本(tCO2e/万元)」。列名沿用模板，但两个单位括号保留本平台口径
 * （kgCO₂e/㎡、元/tCO₂e）：模板写法会让数值缩小 1000 倍或量纲反转。
 */
const TEMPLATE_SUMMARY_HEADERS = [
  '阶段', '碳排放总量(tCO2e)', '成本（万元）', '碳排放占比（%）', '成本占比（%）',
]

/** 模板 12.10 版新增的第 4 节：碳排放总量及强度指标（一行 6 列）。 */
const TEMPLATE_INDICATOR_HEADERS = [
  '项目净碳排放总量(tCO2e）',
  '单位面积碳排放强度(kgCO2e/m²）',
  '单位建筑面积建材碳排放强度(kgCO2e/m²）',
  '单位建筑面积运输碳排放强度(kgCO2e/m²）',
  '单位建筑面积施工碳排放强度(kgCO2e/m²）',
  '单位产值碳排放强度（tCO2e/万元）',
]

/** 模板章节标题（逐字，注意「2.」「3.」后不带空格、2.1/2.2 标题带冒号）。 */
const TEMPLATE_HEADINGS = [
  '声明与签署',
  '1. 项目概况',
  '2.建筑碳排放与成本计算',
  '2.1 建材生产阶段：',
  '2.2 建材运输阶段：',
  '2.3 建造阶段',
  '2.4 回收利用',
  '3.碳排放及成本计算分阶段汇总',
  /* 4~6 章在模板里是 Word 自动编号（1,2,3… 起始 4），正文文字不含手写序号。 */
  '碳排放总量及强度指标',
  '碳排放分析图',
  '成本分析图',
]

/** 模板声明的三条正文（第 1 条前另有编制依据条目）。 */
const TEMPLATE_DECLARATION = [
  '核算声明：本报告为施工开工前的成本和碳计算。是依据设计文件和施工方案开展的碳排放预测、成本平衡、方案比选和目标制定。',
  '活动数据来源于项目原始记录与资料凭证，报告数据、参数、假设、排除项已如实披露，数据来源可追溯。',
  '围绕建材生产、建材运输、建筑建造与拆除、回收与再利用四个阶段，归集能源、建材、机械、运输及废弃物数据，形成“计算—分析—比选—优化—评价”的管理闭环。',
]

const ACCOUNTING_BASIS =
  '编制依据：《建筑碳排放计算标准》GB/T 51366-2019、《建筑节能与可再生能源利用通用规范》GB 55015-2021。'

/** 模板之外的禁用字样：通用规范、省级核算导则等标准清单不得出现在报告里。 */
const FORBIDDEN = /核算导则|核算规则|省级建筑碳排放核算/

/* 样例报告的元数据：与「声明与签署」的编制人/审核人/批准人一起填全，便于人工比对。 */
const METADATA = {
  reportNumber: '',
  compilingOrganization: '上海碳建智算科技有限公司',
  commissioningOrganization: '临港新片区建设发展有限公司',
  baselineStart: '2024-03-01',
  baselineEnd: '2026-12-31',
  issueDate: '2024-02-20',
  compiler: '张工',
  reviewer: '李工',
  approver: '王总',
  exportedAt: '2026/1/12 10:30:00',
  dataFingerprint: 'a1b2c3d4e5f6',
}

type Block = { kind: 'p'; text: string } | { kind: 'tbl'; rows: string[][] }

function decode(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

/** 把 document.xml 拆成按文档顺序排列的段落与表格（模板比对按顺序进行）。 */
function wordBlocks(xml: string): Block[] {
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml
  const blocks: Block[] = []
  let cursor = 0
  for (;;) {
    const candidates = [
      { index: body.indexOf('<w:p ', cursor), kind: 'p' as const },
      { index: body.indexOf('<w:p>', cursor), kind: 'p' as const },
      { index: body.indexOf('<w:tbl>', cursor), kind: 'tbl' as const },
    ].filter(item => item.index >= 0).sort((a, b) => a.index - b.index)
    const next = candidates[0]
    if (!next) break
    if (next.kind === 'tbl') {
      const close = body.indexOf('</w:tbl>', next.index)
      const table = body.slice(next.index, close)
      blocks.push({
        kind: 'tbl',
        rows: [...table.matchAll(/<w:tr>([\s\S]*?)<\/w:tr>/g)].map(([, row]) =>
          [...row.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) =>
            [...cell.matchAll(/<w:t xml:space="preserve">([\s\S]*?)<\/w:t>/g)]
              .map(([, text]) => decode(text)).join(''))),
      })
      cursor = close
    } else {
      const open = body.indexOf('>', next.index)
      const close = body.indexOf('</w:p>', next.index)
      const paragraph = body.slice(next.index, close)
      blocks.push({
        kind: 'p',
        text: [...paragraph.matchAll(/<w:t xml:space="preserve">([\s\S]*?)<\/w:t>/g)]
          .map(([, text]) => decode(text)).join('').trim(),
      })
      cursor = close > open ? close : open
    }
  }
  return blocks
}

function snapshot(modelImage: string | null = null): ReportSnapshot {
  return {
    versionNumber: 3,
    savedAt: '2026-01-12T02:30:00.000Z',
    savedByUserId: 1,
    project: {
      projectName: '临港新片区低碳示范办公楼',
      province: '上海市',
      cityDistrict: '浦东新区',
      address: '环湖西二路 888 号',
      buildingArea: 28650,
      floorCount: '地上 12 层 / 地下 2 层',
      buildingType: '办公建筑',
      structureType: '钢筋混凝土框架-剪力墙',
      designLife: '50年',
      modelImage,
      modelImageName: modelImage ? 'model.png' : '',
      startDate: '2024-03-01',
      plannedCompletionDate: '2026-12-31',
      projectManager: '陈工',
      accountingStandard: 'GB/T 51366-2019',
      accountingStages: ['建材生产', '建材运输', '建造', '回收'],
      aboveGroundArea: 22300,
      belowGroundArea: 6350,
      accountingPeriod: '50年',
      primaryEnergySystems: '电力、天然气',
      gridEmissionFactor: 0.5703,
      gridEmissionFactorYear: 2022,
      reportCompiler: '张工',
      reportReviewer: '李工',
      reportApprover: '王总',
    },
    factors: { build: [], transport: [] },
    buildMaterials: [
      {
        id: 1, materialName: '热轧带肋钢筋 HRB400', type: '金属', quantity: 1520000, unit: 'kg',
        emissionFactor: 2.34, marketPrice: 4200, unitPrice: 4050, recyclingFactor: 2.05,
        recyclingCoefficient: 0.9, isCustomMaterial: false, emissionAmount: 3556.8,
        totalPrice: 615.6, isParticipatingInRecyclingCalculation: true,
      },
      {
        id: 2, materialName: '预拌混凝土 C30', type: '其他', quantity: 8600000, unit: 'kg',
        emissionFactor: 0.295, marketPrice: 470, unitPrice: 455, recyclingFactor: 0,
        recyclingCoefficient: 0, isCustomMaterial: false, emissionAmount: 2537,
        totalPrice: 391.3, isParticipatingInRecyclingCalculation: false,
      },
      {
        id: 3, materialName: '蒸压加气混凝土砌块', type: '其他', quantity: 980000, unit: 'kg',
        emissionFactor: 0.323, marketPrice: 320, unitPrice: 305, recyclingFactor: 0,
        recyclingCoefficient: 0, isCustomMaterial: false, emissionAmount: 316.54,
        totalPrice: 29.89, isParticipatingInRecyclingCalculation: false,
      },
      {
        id: 4, materialName: '铝合金门窗型材', type: '金属', quantity: 86000, unit: 'kg',
        emissionFactor: 13.2, marketPrice: 21000, unitPrice: 19800, recyclingFactor: 9.8,
        recyclingCoefficient: 0.85, isCustomMaterial: false, emissionAmount: 1135.2,
        totalPrice: 170.28, isParticipatingInRecyclingCalculation: true,
      },
    ],
    transportRecords: [
      {
        id: 1, vehicleName: '重型柴油货车运输（载重 30t）', transportedMaterial: '热轧带肋钢筋 HRB400',
        transportQuantity: 1520, transportDistance: 210, energyType: '柴油', emissionFactor: 0.078,
        emissionAmount: 24.8976, transportUnitPrice: 0.45, transportTotalPrice: 14.364, isCustomMaterial: false,
      },
      {
        id: 2, vehicleName: '重型柴油货车运输（载重 30t）', transportedMaterial: '预拌混凝土 C30',
        transportQuantity: 8600, transportDistance: 35, energyType: '柴油', emissionFactor: 0.078,
        emissionAmount: 23.478, transportUnitPrice: 0.32, transportTotalPrice: 9.632, isCustomMaterial: false,
      },
      {
        id: 3, vehicleName: '轻型汽油货车运输（载重 2t）', transportedMaterial: '铝合金门窗型材',
        transportQuantity: 86, transportDistance: 480, energyType: '汽油', emissionFactor: 0.334,
        emissionAmount: 13.7875, transportUnitPrice: 0.68, transportTotalPrice: 2.8066, isCustomMaterial: false,
      },
    ],
    constructionRecords: [
      {
        id: 1, machineryName: '履带式起重机 50t', shiftCount: 96, energyType: '柴油',
        energyPerShift: 62.5, emissionFactor: 2.63, shiftUnitPrice: 4200, isCustomMaterial: false,
        energyUnit: 'kg', totalEnergy: 6000, emissionAmount: 15780, totalPrice: 40.32,
      },
      {
        id: 2, machineryName: '混凝土输送泵', shiftCount: 120, energyType: '电力',
        energyPerShift: 380, emissionFactor: 0.5703, shiftUnitPrice: 1600, isCustomMaterial: false,
        energyUnit: 'kWh', totalEnergy: 45600, emissionAmount: 26005.68, totalPrice: 19.2,
      },
      {
        id: 3, machineryName: '自卸汽车 15t', shiftCount: 210, energyType: '柴油',
        energyPerShift: 52.93, emissionFactor: 2.63, shiftUnitPrice: 1120, isCustomMaterial: false,
        energyUnit: 'kg', totalEnergy: 11115.3, emissionAmount: 29233.24, totalPrice: 23.52,
      },
    ],
    recyclingRecords: [
      {
        id: 1, materialName: '热轧带肋钢筋 HRB400', materialType: '金属', recyclingQuantity: 1368000,
        unit: 'kg', recyclingFactor: 2.05, recyclingCoefficient: 0.9, recyclingUnitPrice: 2.6,
        sourceBuildMaterialId: 1, isCustomMaterial: false, reductionAmount: 2523.96, residualValue: 355.68,
      },
      {
        id: 2, materialName: '铝合金门窗型材', materialType: '金属', recyclingQuantity: 73100,
        unit: 'kg', recyclingFactor: 9.8, recyclingCoefficient: 0.85, recyclingUnitPrice: 13.5,
        sourceBuildMaterialId: 4, isCustomMaterial: false, reductionAmount: 608.92, residualValue: 98.69,
      },
    ],
    summary: {
      build: { totalEmission: 7545.54, totalMaterialCost: 1207.07, emissionPerArea: 263.37 },
      transport: { totalEmission: 62.1631, energyTotals: {} },
      construction: { totalEmission: 71018.92, totalShiftCount: 426, energyTotals: {} },
      recycling: {
        totalReduction: 3132.88, totalRecyclingQuantity: 1441100, recyclingUtilizationRate: 0.9,
        estimatedResidualValue: 454.37,
      },
      emission: {
        stages: [
          { name: '建材生产', emission: 7545.54 },
          { name: '建材运输', emission: 62.1631 },
          { name: '建造', emission: 71.01892 },
          { name: '回收', emission: 3132.88 },
        ],
        netEmission: 4546.741,
        unitAreaNetEmission: 158.7,
        buildMaterialDetails: [],
      },
      cost: {
        costStages: [
          { id: 'build', name: '建材生产', costWanYuan: 1207.07 },
          { id: 'transport', name: '建材运输', costWanYuan: 26.8 },
          { id: 'construction', name: '建造', costWanYuan: 83.04 },
          { id: 'recycling', name: '回收', costWanYuan: -454.37 },
        ],
        netCostWanYuan: 862.54,
        unitAreaNetCostYuanPerM2: 301.06,
        unitAreaBuildCostYuanPerM2: 421.32,
        costPerEmissionYuanPerTCO2e: 1897,
        totalCost: 1316.91,
        buildCost: 1207.07,
        topBuildMaterial: null,
        unitAreaBuildCost: 0.0421,
        unitCostEmission: 3.45,
        buildDetails: [],
      },
    },
  }
}

/** 样例封面图：渐变 PNG，仅用于生成本地样例文件（不影响断言）。 */
async function gradientModelImage(): Promise<string> {
  const width = 640
  const height = 400
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3
      pixels[i] = 40 + Math.round(120 * (x / width))
      pixels[i + 1] = 80 + Math.round(100 * (y / height))
      pixels[i + 2] = 120 + Math.round(90 * (1 - y / height))
    }
  }
  const png = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer()
  return `data:image/png;base64,${png.toString('base64')}`
}

describe('report follows the official template', () => {
  it('emits Word chapters, headings, table headers and the summary row in template order', async () => {
    const zip = new AdmZip(await new WordReportRenderer().render(snapshot(), METADATA))
    const document = zip.readAsText('word/document.xml')
    const blocks = wordBlocks(document)
    const paragraphs = blocks.filter(block => block.kind === 'p').map(block => block.text).filter(Boolean)
    const tables = blocks
      .filter((block): block is { kind: 'tbl'; rows: string[][] } => block.kind === 'tbl')
      .map(block => block.rows)
    const table = (firstCell: string) => tables.find(rows => rows[0]?.[0] === firstCell)

    /* 封面：标题 + 模板的 5 个字段，顺序一致，无多余字段。 */
    expect(paragraphs.slice(0, 6)).toEqual([
      '临港新片区低碳示范办公楼项目建筑碳排放及成本计算分析报告',
      '报告编号：GB/T51366-2019-临港新片区低碳示范办公楼',
      '编制单位：上海碳建智算科技有限公司',
      '委托单位：临港新片区建设发展有限公司',
      '核算基准期：2024年3月1日—2026年12月31日',
      '签发日期：2024年2月20日',
    ])

    /* 声明与签署：编制依据一条 + 模板三条，全部为项目符号条目。 */
    const bullets = paragraphs.filter(text => text.startsWith('• '))
    expect(bullets).toEqual([`• ${ACCOUNTING_BASIS}`, ...TEMPLATE_DECLARATION.map(line => `• ${line}`)])

    /* 章节标题按模板顺序出现，文案逐字一致。 */
    const positions = TEMPLATE_HEADINGS.map(heading => paragraphs.indexOf(heading))
    expect(positions.every(index => index >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(paragraphs).toContain('声明与签署')

    /* 四张阶段表列名逐字匹配模板，且都有「汇总」行。 */
    expect(table('材料名称')![0]).toEqual([...TEMPLATE_HEADERS.build])
    expect(table('车辆')![0]).toEqual([...TEMPLATE_HEADERS.transport])
    expect(table('机械名称')![0]).toEqual([...TEMPLATE_HEADERS.construction])
    expect(table('回收材料')![0]).toEqual([...TEMPLATE_HEADERS.recycling])
    expect(table('字段')![0]).toEqual([...TEMPLATE_HEADERS.overview])
    for (const first of ['材料名称', '车辆', '机械名称', '回收材料']) {
      expect(table(first)!.at(-1)![0]).toBe('汇总')
    }

    /* 3. 数据汇总：列名、阶段行顺序与汇总行（占比两列显示「-」）。 */
    const summary = table('阶段')!
    expect(summary[0]).toEqual(TEMPLATE_SUMMARY_HEADERS)
    expect(summary.slice(1).map(row => row[0])).toEqual(['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段', '汇总'])
    expect(summary.at(-1)!.slice(3)).toEqual(['-', '-'])
    /* 回收阶段两项占比写「不计入」。 */
    const recyclingRow = summary.find(row => row[0] === '回收阶段')!
    expect(recyclingRow.slice(3)).toEqual(['不计入', '不计入'])

    /* 4. 碳排放总量及强度指标：6 个指标 + 一行数值。 */
    const indicators = tables.find(rows => rows[0]?.[0] === TEMPLATE_INDICATOR_HEADERS[0])!
    expect(indicators[0]).toEqual(TEMPLATE_INDICATOR_HEADERS)
    expect(indicators).toHaveLength(2)
    expect(indicators[1]).toHaveLength(6)

    /* 图表标题紧随数据汇总之后。 */
    expect(paragraphs.indexOf('碳排放分析图')).toBeGreaterThan(paragraphs.indexOf('碳排放总量及强度指标'))
    expect(paragraphs.indexOf('成本分析图')).toBeGreaterThan(paragraphs.indexOf('碳排放分析图'))
    /* 4~6 章使用 Word 编号列表（1,2,3… 起始 4）：numbering.xml + numPr 必须存在。 */
    const numbering = zip.readAsText('word/numbering.xml')
    expect(numbering).toContain('<w:start w:val="4"/>')
    expect(numbering).toContain('<w:numFmt w:val="decimal"/>')
    const numberedHeadings = [...document.matchAll(/<w:p><w:pPr><w:pStyle w:val="Heading1"\/><w:numPr><w:ilvl w:val="0"\/><w:numId w:val="1"\/><\/w:numPr>/g)]
    expect(numberedHeadings).toHaveLength(3)

    /*
     * 分析页四张图全部进入报告：碳排放分析图下 2 张（环形 + 条形），成本分析图下 2 张（柱状 + 环形）。
     * 图本身以 SVG→PNG 位图（word/media/chart1~4.png）嵌入：Word/WPS 原生图表标签会重叠、
     * 坐标轴会随默认布局歪斜，改成位图后各阅读器显示一致。图注（图 3-1~3-4）仍按顺序输出。
     */
    const chartImages = [1, 2, 3, 4, 5, 6].map(number => zip.readFile(`word/media/chart${number}.png`))
    expect(chartImages.every(image => image !== null)).toBe(true)
    for (const image of chartImages) {
      const metadata = await sharp(image!).metadata()
      expect(metadata).toMatchObject({ format: 'png', width: CHART_WIDTH, height: CHART_HEIGHT })
      expect(metadata.width!).toBeGreaterThan(800)
    }
    const imageRefs = [...document.matchAll(/<a:blip[^>]*r:embed="(chartImage\d+)"/g)].map(([, id]) => id)
    expect(imageRefs).toEqual(['chartImage1', 'chartImage2', 'chartImage3', 'chartImage4', 'chartImage5', 'chartImage6'])
    /* 六张图各占一个内联图片段落（本用例没有项目图片），不再有 Word 原生图表部件。 */
    expect(document.match(/<w:drawing>/g)).toHaveLength(6)
    expect(document).not.toContain('<c:chart')
    const captions = [
      '图 5-1 项目碳排放总览', '图 5-2 建材生产碳排放', '图 5-3 运输碳排放',
      '图 5-4 施工碳排放', '图 5-5 回收减碳', '图 6-1 阶段成本对比',
    ]
    const captionPositions = captions.map(caption => paragraphs.indexOf(caption))
    expect(captionPositions.every(index => index >= 0)).toBe(true)
    expect([...captionPositions].sort((a, b) => a - b)).toEqual(captionPositions)
    expect(captionPositions[0]).toBeGreaterThan(paragraphs.indexOf('碳排放分析图'))
    expect(captionPositions[5]).toBeGreaterThan(paragraphs.indexOf('成本分析图'))
    /* 图注下的注释说明回收项口径：回收减碳按负值抵扣，不计入构成占比。 */
    expect(paragraphs).toContain('注：回收阶段为减碳量（负值），已从净排放中抵扣。')
    expect(paragraphs).toContain('注：回收残值为负值，用于抵扣前三阶段成本。')
    const relationships = zip.readAsText('word/_rels/document.xml.rels')
    for (const number of [1, 2, 3, 4]) expect(relationships).toContain(`media/chart${number}.png`)
    expect(relationships).not.toContain('charts/chart')
    const contentTypes = zip.readAsText('[Content_Types].xml')
    expect(contentTypes).toContain('<Default Extension="png" ContentType="image/png"/>')
    expect(contentTypes).not.toContain('drawingml.chart+xml')

    /* 模板之外的说明性段落（踏勘、导出时间、表注等）不再出现。 */
    expect(paragraphs.some(text => text.includes('项目现场踏勘日期'))).toBe(false)
    expect(paragraphs.some(text => text.includes('导出时间'))).toBe(false)
    expect(paragraphs.some(text => text.includes('注：占比'))).toBe(false)
    /* 编制依据必须同时写明两个国家标准。 */
    expect(document).toContain('《建筑碳排放计算标准》GB/T 51366-2019')
    expect(document).toContain('《建筑节能与可再生能源利用通用规范》GB 55015-2021')
    expect(document).not.toMatch(FORBIDDEN)
  })

  it('emits Excel sheets named and headed like the template, without standard lists', async () => {
    const bytes = await new ExcelReportRenderer().render(snapshot(), METADATA)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)

    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([
      '封面', '声明与签署', '1. 项目概况', '2.1 建材生产阶段', '2.2 建材运输阶段',
      '2.3 建造阶段', '2.4 回收利用', '3.碳排放及成本计算分阶段汇总', '4. 碳排放总量及强度指标',
      /* 分析页图表数据表：ExcelJS 不支持原生图表部件，用独立数据表 + 图注代替。 */
      '5.1 项目碳排放总览', '5.2 建材生产碳排放', '5.3 运输碳排放',
      '5.4 施工碳排放', '5.5 回收减碳', '6.1 阶段成本对比',
    ])

    /* 图表数据表的图注说明与数据口径：回收项标注「不计入」，不进入构成占比。 */
    const chartNames = [
      '5.1 项目碳排放总览', '5.2 建材生产碳排放', '5.3 运输碳排放',
      '5.4 施工碳排放', '5.5 回收减碳', '6.1 阶段成本对比',
    ]
    const chartSheets = chartNames.map(name => workbook.getWorksheet(name)!)
    expect(chartSheets.map(sheet => String(sheet.getCell('A1').value))).toEqual(chartNames)
    /* 图表数据表首列表头统一为「分类」；折线图（5.3）为两个系列各一列。 */
    expect(chartSheets[0].getCell('A2').value).toBe('分类')
    /* 5.2 建材：柱状值 + 市场价 / 成交价两列折线系列。 */
    expect(String(chartSheets[1].getCell('B2').value)).toContain('数值')
    expect(String(chartSheets[1].getCell('C2').value)).toContain('市场价')
    expect(String(chartSheets[1].getCell('D2').value)).toContain('成交价')
    /* 5.3 运输：柱状值 + 运输总价折线。 */
    expect(String(chartSheets[2].getCell('C2').value)).toContain('运输总价')

    const headers = (name: string): string[] => {
      const sheet = workbook.getWorksheet(name)!
      const row = sheet.getRow(2)
      return Array.from({ length: sheet.columnCount }, (_, index) => String(row.getCell(index + 1).value ?? ''))
    }
    expect(headers('1. 项目概况')).toEqual([...TEMPLATE_HEADERS.overview])
    expect(headers('2.1 建材生产阶段')).toEqual([...TEMPLATE_HEADERS.build])
    expect(headers('2.2 建材运输阶段')).toEqual([...TEMPLATE_HEADERS.transport])
    expect(headers('2.3 建造阶段')).toEqual([...TEMPLATE_HEADERS.construction])
    expect(headers('2.4 回收利用')).toEqual([...TEMPLATE_HEADERS.recycling])
    expect(headers('3.碳排放及成本计算分阶段汇总')).toEqual(TEMPLATE_SUMMARY_HEADERS)
    expect(headers('4. 碳排放总量及强度指标')).toEqual(TEMPLATE_INDICATOR_HEADERS)

    const titles = ['1. 项目概况', '2.1 建材生产阶段', '2.2 建材运输阶段', '2.3 建造阶段', '2.4 回收利用', '3.碳排放及成本计算分阶段汇总', '4. 碳排放总量及强度指标']
      .map(name => String(workbook.getWorksheet(name)!.getCell('A1').value))
    expect(titles).toEqual(['1. 项目概况', '2.1 建材生产阶段', '2.2 建材运输阶段', '2.3 建造阶段', '2.4 回收利用', '3.碳排放及成本计算分阶段汇总', '4. 碳排放总量及强度指标'])

    /* 编制依据同时写明两个国家标准，且不含省级核算导则。 */
    const shared = new AdmZip(bytes).readAsText('xl/sharedStrings.xml')
    expect(shared).toContain('《建筑碳排放计算标准》GB/T 51366-2019')
    expect(shared).not.toMatch(FORBIDDEN)
    /* 声明正文含「数据来源可追溯」，模板外的「数据来源：」注记行不应出现。 */
    expect(shared).not.toContain('数据来源：')
  })

  it('emits a multi-page PDF with extractable CJK text handled by an embedded font', async () => {
    const bytes = await new PdfReportRenderer().render(snapshot(), METADATA)
    const raw = bytes.toString('latin1')

    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
    const pages = (raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length
    /* 中文字形只能来自内嵌字体 + ToUnicode 映射，两者缺一都无法提取文字。
       CI 运行器未安装中文字体时会退回 Helvetica（无 ToUnicode），此时排版更紧，页数断言放宽。 */
    const hasEmbeddedFont = /\/FontFile2|\/FontFile3/.test(raw)
    /* 分析页四张图各占约 1/3 页：页数从基线 4 页增加到 5 页起（无中文字体时排版会变化，仅要求 ≥3）。 */
    if (hasEmbeddedFont) expect(pages).toBeGreaterThanOrEqual(5)
    else expect(pages).toBeGreaterThanOrEqual(3)
    if (hasEmbeddedFont) expect(raw).toContain('/ToUnicode')
    /* CI 上没有中文字体时 PDFKit 会退回 Helvetica（不嵌字体），此时跳过嵌入断言。 */
    if (hasEmbeddedFont) expect(raw).toMatch(/\/FontFile[23]?\s/)
    expect(raw).toContain('%%EOF')
  })

  /*
   * 生成本地样例文件供人工比对模板（默认跳过，不污染常规测试）：
   *   $env:REPORT_SAMPLE_DIR="F:\VibeCoding指导\demo-verification"
   *   npx vitest run src/reports/template-conformance.spec.ts
   */
  it.runIf(Boolean(process.env.REPORT_SAMPLE_DIR))('writes Word/PDF/Excel samples for manual review', async () => {
    const dir = process.env.REPORT_SAMPLE_DIR as string
    mkdirSync(dir, { recursive: true })
    const sample = snapshot(await gradientModelImage())
    writeFileSync(join(dir, 'template-word.docx'), await new WordReportRenderer().render(sample, METADATA))
    writeFileSync(join(dir, 'template-pdf.pdf'), await new PdfReportRenderer().render(sample, METADATA))
    writeFileSync(join(dir, 'template-excel.xlsx'), await new ExcelReportRenderer().render(sample, METADATA))
  }, 60_000)

  /*
   * 分析页四图样例（同一样例数据），供人工检查 Word/PDF 图形与 Excel 图表数据表：
   *   $env:REPORT_CHART_SAMPLE_DIR="F:\VibeCoding指导\demo-verification"
   */
  it.runIf(Boolean(process.env.REPORT_CHART_SAMPLE_DIR))('writes four-chart samples for manual review', async () => {
    const dir = process.env.REPORT_CHART_SAMPLE_DIR as string
    mkdirSync(dir, { recursive: true })
    const sample = snapshot(await gradientModelImage())
    writeFileSync(join(dir, 'charts-word.docx'), await new WordReportRenderer().render(sample, METADATA))
    writeFileSync(join(dir, 'charts-pdf.pdf'), await new PdfReportRenderer().render(sample, METADATA))
    writeFileSync(join(dir, 'charts-excel.xlsx'), await new ExcelReportRenderer().render(sample, METADATA))
  }, 60_000)
})
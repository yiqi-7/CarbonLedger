import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import type { ReportSnapshot } from '@carbonledger/shared'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer } from './word-report.renderer'
import { CHART_HEIGHT, CHART_WIDTH, chartSvg } from './chart-svg'
import { buildReportData } from './report-data'
import AdmZip from 'adm-zip'

async function modelImage(): Promise<string> {
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#287a54' } }).png().toBuffer()
  return `data:image/png;base64,${bytes.toString('base64')}`
}

/** Word 表格转成纯文本矩阵（按行、按单元格），用于断言列对齐。 */
function wordTables(document: string): string[][][] {
  return [...document.matchAll(/<w:tbl>.*?<\/w:tbl>/g)].map(([table]) =>
    [...table.matchAll(/<w:tr>(.*?)<\/w:tr>/g)].map(([, row]) =>
      [...row.matchAll(/<w:t xml:space="preserve">(.*?)<\/w:t>/g)].map(([, text]) => text)))
}

function snapshot(image: string | null = null): ReportSnapshot {
  return {
    versionNumber: 7,
    savedAt: '2025-01-02T03:04:05.000Z',
    savedByUserId: 3,
    project: {
      projectName: 'Renderer contract project',
      province: '测试省',
      cityDistrict: '测试市',
      address: '测试路 1 号',
      buildingArea: 100,
      floorCount: '5',
      buildingType: '办公建筑',
      structureType: '框架',
      designLife: '50年',
      modelImage: image,
      modelImageName: 'model.png',
      startDate: '',
      plannedCompletionDate: '',
      projectManager: '',
      accountingStandard: '测试标准',
      accountingStages: [],
      aboveGroundArea: 80,
      belowGroundArea: 20,
      accountingPeriod: '50年',
      primaryEnergySystems: '电力',
      gridEmissionFactor: 0.581,
      gridEmissionFactorYear: 2023,
      compilingOrganization: '报告编制单位',
      commissioningOrganization: '委托单位',
      reportNumber: 'R-001',
      reportBaselineStart: '2025-01-01',
      reportBaselineEnd: '2025-12-31',
      reportIssueDate: '2026-01-01',
    },
    factors: { build: [], transport: [] },
    buildMaterials: [],
    transportRecords: [],
    constructionRecords: [],
    recyclingRecords: [],
    summary: {
      build: { totalEmission: 1.25, totalMaterialCost: 0, emissionPerArea: 0 },
      transport: { totalEmission: 0.25, energyTotals: {} },
      construction: { totalEmission: 0.5, totalShiftCount: 0, energyTotals: {} },
      recycling: { totalReduction: 0.1, totalRecyclingQuantity: 0, recyclingUtilizationRate: 0, estimatedResidualValue: 0 },
      emission: {
        stages: [{ name: '建材生产', emission: 1.25 }],
        netEmission: 1.9,
        unitAreaNetEmission: 19,
        buildMaterialDetails: [],
      },
      cost: {
        totalCost: 2.5,
        buildCost: 2.5,
        topBuildMaterial: null,
        unitAreaBuildCost: 0.025,
        unitCostEmission: 0.76,
        buildDetails: [],
      },
    },
  }
}

const wordMetadata = {
  reportNumber: 'R-001', compilingOrganization: '编制单位', commissioningOrganization: '委托单位',
  baselineStart: '2025-01-01', baselineEnd: '2025-12-31', issueDate: '2026-01-01',
}

function rowPairs(sheet: ExcelJS.Worksheet): Map<string, string> {
  const pairs = new Map<string, string>()
  sheet.eachRow(row => {
    const key = String(row.getCell(1).value ?? '')
    const value = String(row.getCell(2).value ?? '')
    if (key) pairs.set(key, value)
  })
  return pairs
}

describe('report renderer output contracts', () => {
  it('renders an Excel workbook structured like the Word/PDF report', async () => {
    const bytes = await new ExcelReportRenderer().render(snapshot(await modelImage()), wordMetadata)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)

    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    /* 工作表名沿用模板小节标题（去掉结尾冒号），章节编号一并保留；分析页图表数据表排在其后。 */
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([
      '封面', '声明与签署', '1. 项目概况', '2.1 建材生产阶段', '2.2 建材运输阶段', '2.3 建造阶段', '2.4 回收利用',
      '3.碳排放及成本计算分阶段汇总', '4. 碳排放总量及强度指标',
      '5.1 项目碳排放总览', '5.2 建材生产碳排放', '5.3 运输碳排放',
      '5.4 施工碳排放', '5.5 回收减碳', '6.1 阶段成本对比',
    ])

    const cover = workbook.getWorksheet('封面')!
    expect(String(cover.getCell('A1').value)).toContain('项目建筑碳排放及成本计算分析报告')
    expect(cover.getCell('B3').value).toBe('R-001')
    /* 项目图片在「声明与签署」页的方框里，不再放封面。 */
    expect(cover.getImages()).toHaveLength(0)
    expect(workbook.getWorksheet('声明与签署')!.getImages()).toHaveLength(1)

    const overview = workbook.getWorksheet('1. 项目概况')!
    const overviewRows = rowPairs(overview)
    expect(overviewRows.get('项目名称')).toBe('Renderer contract project')

    const build = workbook.getWorksheet('2.1 建材生产阶段')!
    expect(String(build.getCell('A1').value)).toBe('2.1 建材生产阶段')
    expect(build.getCell('A2').value).toBe('材料名称')
    expect(build.getCell('A3').value).toBe('汇总')

    const summary = workbook.getWorksheet('3.碳排放及成本计算分阶段汇总')!
    expect(summary.getCell('D2').value).toBe('碳排放占比（%）')
    const summaryRows = new Map<string, ExcelJS.Row>()
    summary.eachRow(row => {
      const key = String(row.getCell(1).value ?? '')
      if (key) summaryRows.set(key, row)
    })
    expect(summaryRows.get('建材生产阶段')!.getCell(2).value).toBe(1.25)
    expect(summaryRows.get('回收阶段')!.getCell(4).value).toBe('不计入')
    expect(summaryRows.get('汇总')!.getCell(4).value).toBe('-')
  })

  it('renders a PDF document buffer with the report header and snapshot details', async () => {
    const bytes = await new PdfReportRenderer().render(snapshot(await modelImage()), wordMetadata)

    expect(bytes.subarray(0, 8).toString()).toBe('%PDF-1.3')
    expect(bytes.length).toBeGreaterThan(5000)
    expect(bytes.toString('latin1')).toContain('%%EOF')
    const pageCount = (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
    expect(pageCount).toBeGreaterThanOrEqual(3)
  })

  it('renders a PDF document buffer with the report header and snapshot details', async () => {
    const bytes = await new PdfReportRenderer().render(snapshot(await modelImage()))

    expect(bytes.subarray(0, 8).toString()).toBe('%PDF-1.3')
    expect(bytes.length).toBeGreaterThan(500)
    expect(bytes.toString('latin1')).toContain('%%EOF')
  })

  it('renders a DOCX package with report metadata and structured Word tables', async () => {
    const bytes = await new WordReportRenderer().render(snapshot(), {
      reportNumber: 'R-001',
      compilingOrganization: '编制单位',
      commissioningOrganization: '委托单位',
      baselineStart: '2025-01-01',
      baselineEnd: '2025-12-31',
      issueDate: '2026-01-01',
      compiler: '张编制',
      reviewer: '李审核',
      approver: '王批准',
    })
    const zip = new AdmZip(bytes)
    const document = zip.readAsText('word/document.xml')
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    expect(document).toContain('<w:tbl>')
    expect(document).toContain('R-001')
    expect(document).toContain('编制单位')
    expect(document).toContain('建材生产')
    expect(document).toContain('成本分析图')
    expect(document).toContain('碳排放及成本计算分阶段汇总')
    expect(document).toContain('碳排放总量及强度指标')
    expect(document).toContain('张编制')
    expect(document).toContain('李审核')
    expect(document).toContain('王批准')
    expect(document).not.toContain('NaN')
    expect(document).not.toContain('undefined')
    expect(document.match(/<w:tbl>/g)?.length).toBeGreaterThanOrEqual(6)
    /* 分析页四张图以 SVG→PNG 位图嵌入：口径仍是 2 张环形 + 2 张柱状/条形，图注按 图 3-1~3-4 依次出现。 */
    const imageRefs = [...document.matchAll(/<a:blip[^>]*r:embed="(chartImage\d+)"/g)].map(([, id]) => id)
    expect(imageRefs).toEqual(['chartImage1', 'chartImage2', 'chartImage3', 'chartImage4', 'chartImage5', 'chartImage6'])
    expect(document.match(/<w:drawing>/g)).toHaveLength(6)
    expect(document).not.toContain('<c:chart')
    for (const number of [1, 2, 3, 4]) {
      const image = zip.readFile(`word/media/chart${number}.png`)
      expect(image).not.toBeNull()
      expect(await sharp(image!).metadata()).toMatchObject({ format: 'png', width: CHART_WIDTH, height: CHART_HEIGHT })
    }
    for (const caption of ['图 5-1 项目碳排放总览', '图 5-2 建材生产碳排放', '图 5-3 运输碳排放', '图 5-4 施工碳排放', '图 5-5 回收减碳', '图 6-1 阶段成本对比']) {
      expect(document).toContain(caption)
    }
    /* 图注之下补注释：回收项不计入构成占比（位图里的图例另有灰显说明）。 */
    expect(document).toContain('注：回收阶段为减碳量（负值），已从净排放中抵扣。')
    expect(document).toContain('注：回收残值为负值，用于抵扣前三阶段成本。')
    expect(zip.readAsText('word/_rels/document.xml.rels')).toContain('media/chart4.png')
    expect(zip.readAsText('word/_rels/document.xml.rels')).not.toContain('charts/chart')
    expect(zip.readAsText('[Content_Types].xml')).toContain('<Default Extension="png" ContentType="image/png"/>')
  })

  it('embeds the snapshot model image in a bordered box after the declaration', async () => {
    const image = await modelImage()
    const zip = new AdmZip(await new WordReportRenderer().render(snapshot(image), wordMetadata))
    const document = zip.readAsText('word/document.xml')
    const embedded = zip.readFile('word/media/model.png')!

    expect(embedded).toEqual(Buffer.from(image.split(',')[1], 'base64'))
    expect(await sharp(embedded).metadata()).toMatchObject({ format: 'png', width: 2, height: 2 })
    expect(document).toContain('r:embed="coverImage"')
    /* 模板 12.10 版：项目图片在「声明与签署」之后，不是封面。 */
    expect(document.indexOf('r:embed="coverImage"')).toBeGreaterThan(document.indexOf('声明与签署'))
    expect(document.indexOf('r:embed="coverImage"')).toBeLessThan(document.indexOf('1. 项目概况'))
    /* 图片放在隐框单格表格里（不再显示可见边框）。 */
    expect(document).toContain('<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tblBorders>')
    expect(zip.readAsText('word/_rels/document.xml.rels')).toContain('Id="coverImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/model.png"')
    expect(zip.readAsText('[Content_Types].xml')).toContain('<Default Extension="png" ContentType="image/png"/>')
  })

  it.each([null, 'data:image/png;base64,bm90LWltYWdl'])('omits invalid or absent Word cover images (%s)', async image => {
    const zip = new AdmZip(await new WordReportRenderer().render(snapshot(image), wordMetadata))
    expect(zip.getEntry('word/media/model.png')).toBeNull()
    expect(zip.readAsText('word/document.xml')).not.toContain('r:embed="coverImage"')
    expect(zip.readAsText('word/_rels/document.xml.rels')).not.toContain('Id="coverImage"')
  })

  it('uses tonnes for Word construction details and ten-thousand yuan for lifecycle costs and charts', async () => {
    const data = snapshot()
    data.constructionRecords = [{
      id: 1, machineryName: '测试机械', shiftCount: 2, energyType: '电力', energyPerShift: 10,
      energyUnit: 'kWh', totalEnergy: 20, emissionFactor: 125, emissionAmount: 2500,
      shiftUnitPrice: 15000, totalPrice: 3, isCustomMaterial: true,
    }]
    data.transportRecords = [{
      id: 1, vehicleName: '测试车辆', transportedMaterial: '钢材', transportQuantity: 1,
      transportDistance: 10, energyType: '柴油', emissionFactor: 1, emissionAmount: 0.25,
      transportUnitPrice: 20000, transportTotalPrice: 2, isCustomMaterial: true,
    }]
    data.summary.build.totalMaterialCost = 5
    data.summary.construction.totalEmission = 2500
    data.summary.construction.totalShiftCount = 2
    data.summary.recycling.estimatedResidualValue = 1
    data.summary.emission.netEmission = 3.9
    const zip = new AdmZip(await new WordReportRenderer().render(data, wordMetadata))
    const document = zip.readAsText('word/document.xml')
    const tables = wordTables(document)
    const construction = tables.find(rows => rows[0][0] === '机械名称')!
    expect(construction[0][6]).toBe('碳排放量')
    expect(construction[1][6]).toBe('2.500')
    expect(construction[2][6]).toBe('2.500')
    const lifecycle = tables.find(rows => rows[0][0] === '阶段')!
    /* 模板 12.10 版：5 列；单位面积/单位碳排放成本移到第 4 节指标表。 */
    expect(lifecycle[0][1]).toBe('碳排放总量(tCO2e)')
    expect(lifecycle[0][2]).toBe('成本（万元）')
    expect(lifecycle[0][3]).toBe('碳排放占比（%）')
    expect(lifecycle[0][4]).toBe('成本占比（%）')
    expect(lifecycle.slice(1).map(row => row[1])).toEqual(['1.250', '0.250', '2.500', '-0.100', '3.900'])
    expect(lifecycle.slice(1).map(row => row[2])).toEqual(['5.00', '2.00', '3.00', '-1.00', '9.00'])
    // 占比分母为正排放/正成本之和；回收与再利用为减碳抵扣，不参与占比
    expect(lifecycle.slice(1).map(row => row[3])).toEqual(['31.3', '6.3', '62.5', '不计入', '-'])
    expect(lifecycle.slice(1).map(row => row[4])).toEqual(['50.0', '20.0', '30.0', '不计入', '-'])
    const build = tables.find(rows => rows[0][0] === '材料名称')!
    expect(build.at(-1)!.slice(0, 1)).toEqual(['汇总'])
    expect(build.at(-1)![4]).toBe('1.250')
    expect(build.at(-1)![7]).toBe('5.00')
    const transport = tables.find(rows => rows[0][0] === '车辆')!
    expect(transport.at(-1)!.slice(0, 3)).toEqual(['汇总', '', '1'])
    expect(transport.at(-1)![6]).toBe('0.250')
    expect(transport.at(-1)![8]).toBe('20000.00')
    expect(construction.at(-1)!.slice(0, 2)).toEqual(['汇总', '2'])
    expect(construction.at(-1)![6]).toBe('2.500')
    expect(construction.at(-1)![8]).toBe('3.00')
    const recycling = tables.find(rows => rows[0][0] === '回收材料')!
    expect(recycling.at(-1)!.slice(0, 3)).toEqual(['汇总', '', '0'])
    expect(recycling.at(-1)![5]).toBe('0.100')
    expect(recycling.at(-1)![7]).toBe('1.00')
    /* 阶段成本对比仍按万元口径生成柱状图：正成本在零线以上，回收残值（-1）向下。 */
    const costSvg = chartSvg(buildReportData(data).charts.cost[0])
    expect(costSvg).toContain('阶段成本对比')
    expect(costSvg).toContain('单位：万元')
    for (const value of ['5.00', '2.00', '3.00', '-1.00']) expect(costSvg).toContain(`>${value}</text>`)
    expect(document).not.toContain('碳排放量（kgCO₂e）')
  })

  it('shows a dash for Word intensity indicators when the building area is missing', async () => {
    const data = snapshot()
    data.project.buildingArea = 0
    data.project.outputValueWanYuan = null
    data.summary.emission.netEmission = 12.5
    const zip = new AdmZip(await new WordReportRenderer().render(data, wordMetadata))
    const document = zip.readAsText('word/document.xml')
    const indicators = wordTables(document).find(rows => rows[0][0] === '项目净碳排放总量(tCO2e）')!
    /* 总面积缺失时：面积类强度与产值类强度显示「—」，净碳排放总量照常输出。 */
    expect(indicators[1].slice(1)).toEqual(['—', '—', '—', '—', '—'])
    expect(indicators[1][0]).toBe('12.500')
    expect(document).not.toMatch(/NaN|Infinity/)
  })

  it('dedupes province and city repeated inside the address field', () => {
    const data = snapshot()
    data.project.province = '浙江省'
    data.project.cityDistrict = '宁波市'
    data.project.address = '浙江省 宁波市'
    data.project.floorCount = '地上30层/地下5层'
    data.project.buildingHeight = ''
    const report = buildReportData(data)
    expect(report.projectRows.find(row => row[0] === '项目地址')?.[1]).toBe('浙江省 宁波市')
    expect(report.projectRows.find(row => row[0] === '层数/高度')?.[1]).toBe('地上30层/地下5层，建筑高度【填写】米')
  })

  it('formats Word numbers with fixed decimals, no float tails and no exponent notation', async () => {
    const data = snapshot()
    data.project.buildingArea = 86400
    data.buildMaterials = [{
      id: 1, materialName: '铸造生铁', type: '金属', quantity: 324, unit: 't', emissionFactor: 1240,
      marketPrice: null, unitPrice: 900, recyclingFactor: 0, recyclingCoefficient: 0,
      isCustomMaterial: false, emissionAmount: 401.76, totalPrice: 29.16, isParticipatingInRecyclingCalculation: false,
    }]
    data.transportRecords = [{
      id: 1, vehicleName: '轻型汽油货车运输（载重 2t）', transportedMaterial: '通用陶瓷砖', transportQuantity: 153,
      transportDistance: 40, energyType: '汽油', emissionFactor: 0.334, emissionAmount: 2.04408,
      transportUnitPrice: 0.8, transportTotalPrice: 0.0024, isCustomMaterial: true,
    }]
    data.constructionRecords = [{
      id: 1, machineryName: '自卸汽车 15t', shiftCount: 32, energyType: '柴油', energyPerShift: 52.93,
      energyUnit: 'kg', totalEnergy: 1693.76, emissionFactor: 2.632, emissionAmount: 4457.976319999999,
      shiftUnitPrice: 1120, totalPrice: 3.584, isCustomMaterial: true,
    }]
    data.recyclingRecords = [{
      id: 1, materialName: '钢绞板', materialType: '金属', recyclingQuantity: 65.4, unit: 't',
      recyclingFactor: 478, recyclingCoefficient: 0.8, recyclingUnitPrice: 2600,
      sourceBuildMaterialId: null, isCustomMaterial: true, reductionAmount: 25.00896000000001,
      residualValue: 17.004,
    }]
    data.summary.build.totalEmission = 788.102
    data.summary.build.totalMaterialCost = 198.76
    data.summary.transport.totalEmission = 15.50356
    data.summary.construction.totalEmission = 10233.90032
    data.summary.recycling.totalReduction = 314.85896
    data.summary.recycling.estimatedResidualValue = 74.754
    data.summary.emission.netEmission = 498.9805003199999
    const zip = new AdmZip(await new WordReportRenderer().render(data, wordMetadata))
    const document = zip.readAsText('word/document.xml')
    const runs = [...document.matchAll(/<w:t xml:space="preserve">(.*?)<\/w:t>/g)].map(([, value]) => value)
    const tables = wordTables(document)

    expect(runs.filter(run => /NaN|Infinity|undefined|[eE][+-]\d/.test(run))).toEqual([])
    /* 单元格内数字最多 4 位小数：电网排放因子按 0.5703 这类项目因子保留 4 位，
       其余列仍最多 3 位，超过 4 位即视为浮点长尾。 */
    expect(runs.filter(run => /\d\.\d{5,}/.test(run))).toEqual([])

    const build = tables.find(rows => rows[0][0] === '材料名称')!
    expect(build[1].slice(2)).toEqual(['324 t', '1240.000', '401.760', '—', '900.00', '29.16', '0.000', '0.000', '51.0'])
    const transport = tables.find(rows => rows[0][0] === '车辆')!
    expect(transport[1].slice(5)).toEqual(['0.334', '2.044', '0.80', '24.00', '13.2'])
    const construction = tables.find(rows => rows[0][0] === '机械名称')!
    expect(construction[1].slice(3)).toEqual(['52.93 kg', '1693.76 kg', '2.632', '4.458', '1120.00', '3.58', '43.6'])
    const recycling = tables.find(rows => rows[0][0] === '回收材料')!
    expect(recycling[1].slice(2)).toEqual(['65.4 t', '478.000', '0.800', '25.009', '2600.00', '17.00'])
    const lifecycle = tables.find(rows => rows[0][0] === '阶段')!
    expect(lifecycle.slice(1).map(row => row[1])).toEqual(['788.102', '15.504', '10.234', '-314.859', '498.981'])
    expect(lifecycle[1][2]).toBe('198.76') // 建材成本（万元）
    expect(lifecycle.slice(1).map(row => row[2])).toEqual(['198.76', '0.00', '3.58', '-74.75', '127.59'])
    expect(lifecycle.at(-1)!.slice(1)).toEqual(['498.981', '127.59', '-', '-'])
    // 分母分别为正排放 813.839…、正成本 202.344；回收与再利用不参与占比，显示“不计入”
    expect(lifecycle.slice(1).map(row => row[3])).toEqual(['96.8', '1.9', '1.3', '不计入', '-'])
    expect(lifecycle.slice(1).map(row => row[4])).toEqual(['98.2', '0.0', '1.8', '不计入', '-'])
    /* 单位面积强度移到第 4 节指标表：788.102 t ÷ 86400 ㎡ × 1000 = 9.12 kgCO₂e/㎡。 */
    const indicators = tables.find(rows => rows[0][0] === '项目净碳排放总量(tCO2e）')!
    expect(indicators[1][0]).toBe('498.981')
    expect(indicators[1][1]).toBe('5.78')
    expect(document).toContain('建材生产阶段')
    expect(document).toContain('2.4 回收利用')
    expect(document).not.toContain('碳排放量（kgCO₂e）')
  })

  it('falls back for area splits and fills the cover organizations', async () => {
    const data = snapshot()
    data.project.aboveGroundArea = null
    data.project.belowGroundArea = null
    data.project.buildingArea = 1234.5
    const withTotal = new AdmZip(await new WordReportRenderer().render(data, { ...wordMetadata, compilingOrganization: '某某咨询有限公司' }))
    const document = withTotal.readAsText('word/document.xml')
    const overview = wordTables(document).find(rows => rows[0][0] === '字段')!
    expect(overview.find(row => row[0] === '地上/地下建筑面积')?.[1]).toBe('总建筑面积 1234.5 m²（未填写地上/地下分区）')
    expect(document).toContain('编制单位：某某咨询有限公司')
    /* 工程地点并入「1. 项目概况」的项目地址行，模板封面外不再有踏勘说明。 */
    expect(overview.find(row => row[0] === '项目地址')?.[1]).toBe('测试省 测试市 测试路 1 号')
    expect(document).not.toContain('项目现场踏勘日期')

    data.project.buildingArea = 0
    data.project.province = ''
    data.project.cityDistrict = ''
    data.project.address = ''
    const zip = new AdmZip(await new WordReportRenderer().render(data, { ...wordMetadata, compilingOrganization: '' }))
    const empty = zip.readAsText('word/document.xml')
    const missing = wordTables(empty).find(rows => rows[0][0] === '字段')!
    expect(missing.find(row => row[0] === '地上/地下建筑面积')?.[1]).toBe('未填写')
    expect(missing.find(row => row[0] === '项目地址')?.[1]).toBe('—')
    expect(empty).toContain('编制单位：【填写】')
  })

  it('renders Excel without a broken image and leaves the cover image empty', async () => {
    const withInvalidImage = snapshot('data:image/png;base64,bm90LWltYWdl')
    const bytes = await new ExcelReportRenderer().render(withInvalidImage, wordMetadata)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)
    const cover = workbook.getWorksheet('封面')!

    expect(cover.getImages()).toHaveLength(0)
    expect(JSON.stringify(workbook.worksheets.map(sheet => sheet.name))).toContain('封面')
  })

  /* 图表数据契约：数值口径与前端分析页一致（构成不计回收、阶段对比含负值）。 */
  it('builds five emission charts: overview + three combo charts + recycling doughnut', () => {
    const data = snapshot()
    data.project.buildingArea = 100
    const report = buildReportData(data)
    const charts = report.charts.emission
    expect(charts.map(chart => chart.caption)).toEqual([
      '图 5-1 项目碳排放总览',
      '图 5-2 建材生产碳排放',
      '图 5-3 运输碳排放',
      '图 5-4 施工碳排放',
      '图 5-5 回收减碳',
    ])
    /* 5-1 阶段绝对量（含回收负值） */
    expect(charts[0].kind).toBe('bar')
    expect(charts[0].direction).toBe('vertical')
    expect(charts[0].values).toEqual([1.25, 0.25, 0.0005, -0.1])
    /* 5-2 建材：柱状 + 市场价/成交价双折线 */
    expect(charts[1].kind).toBe('combo')
    expect(charts[1].combo).toBe('bar-line')
    expect(charts[1].series?.map(series => series.label)).toEqual(['市场价', '成交价'])
    /* 5-3 运输：柱状 + 运输总价折线 */
    expect(charts[2].kind).toBe('combo')
    expect(charts[2].combo).toBe('bar-line')
    expect(charts[2].series?.map(series => series.label)).toEqual(['运输总价'])
    /* 5-4 施工：柱状 + 台班总价环形 */
    expect(charts[3].kind).toBe('combo')
    expect(charts[3].combo).toBe('bar-doughnut')
    expect(charts[3].doughnut?.title).toBe('台班总价')
    /* 5-5 回收：环形，有明细时占比合计 100 */
    expect(charts[4].kind).toBe('doughnut')
    const shareTotal = charts[4].shares!.reduce((sum, share) => sum + share, 0)
    expect(shareTotal === 0 || Math.abs(shareTotal - 100) < 0.01).toBe(true)
  })

  it('builds one cost chart: stage cost columns', () => {
    const data = snapshot()
    data.summary.cost.costStages = [
      { id: 'build', name: '建材生产', costWanYuan: 5 },
      { id: 'transport', name: '建材运输', costWanYuan: 2 },
      { id: 'construction', name: '建造', costWanYuan: 3 },
      { id: 'recycling', name: '回收', costWanYuan: -1 },
    ]
    const report = buildReportData(data)
    const [stages] = report.charts.cost
    expect(report.charts.cost).toHaveLength(1)
    expect(stages.kind).toBe('bar')
    expect(stages.direction).toBe('vertical')
    expect(stages.caption).toBe('图 6-1 阶段成本对比')
    expect(stages.values).toEqual([5, 2, 3, -1])
  })

  it('falls back for area splits and fills the cover organizations', async () => {
    const data = snapshot()
    data.project.aboveGroundArea = null
    data.project.belowGroundArea = null
    data.project.buildingArea = 1234.5
    const withTotal = new AdmZip(await new WordReportRenderer().render(data, { ...wordMetadata, compilingOrganization: '某某咨询有限公司' }))
    const document = withTotal.readAsText('word/document.xml')
    const overview = wordTables(document).find(rows => rows[0][0] === '字段')!
    expect(overview.find(row => row[0] === '地上/地下建筑面积')?.[1]).toBe('总建筑面积 1234.5 m²（未填写地上/地下分区）')
    expect(document).toContain('编制单位：某某咨询有限公司')
    /* 工程地点并入「1. 项目概况」的项目地址行，模板封面外不再有踏勘说明。 */
    expect(overview.find(row => row[0] === '项目地址')?.[1]).toBe('测试省 测试市 测试路 1 号')
    expect(document).not.toContain('项目现场踏勘日期')

    data.project.buildingArea = 0
    data.project.province = ''
    data.project.cityDistrict = ''
    data.project.address = ''
    const zip = new AdmZip(await new WordReportRenderer().render(data, { ...wordMetadata, compilingOrganization: '' }))
    const empty = zip.readAsText('word/document.xml')
    const missing = wordTables(empty).find(rows => rows[0][0] === '字段')!
    expect(missing.find(row => row[0] === '地上/地下建筑面积')?.[1]).toBe('未填写')
    expect(missing.find(row => row[0] === '项目地址')?.[1]).toBe('—')
    expect(empty).toContain('编制单位：【填写】')
  })

  it('renders Excel without a broken image and leaves the cover image empty', async () => {
    const withInvalidImage = snapshot('data:image/png;base64,bm90LWltYWdl')
    const bytes = await new ExcelReportRenderer().render(withInvalidImage, wordMetadata)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)
    const cover = workbook.getWorksheet('封面')!

    expect(cover.getImages()).toHaveLength(0)
    expect(JSON.stringify(workbook.worksheets.map(sheet => sheet.name))).toContain('封面')
  })
})

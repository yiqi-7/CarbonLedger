import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import type { ReportSnapshot } from '@carbonledger/shared'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer } from './word-report.renderer'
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
      '封面', '1. 项目概况', '2.1 建材生产阶段', '2.2 建材运输阶段', '2.3 建造阶段', '2.4 回收利用', '3.数据汇总',
      '3.1 排放构成', '3.2 各阶段排放与回收减碳', '3.3 阶段成本对比', '3.4 成本构成',
    ])

    const cover = workbook.getWorksheet('封面')!
    expect(String(cover.getCell('A1').value)).toContain('项目建筑碳排放及成本计算分析报告')
    expect(cover.getCell('B3').value).toBe('R-001')
    expect(cover.getImages()).toHaveLength(1)

    const overview = workbook.getWorksheet('1. 项目概况')!
    const overviewRows = rowPairs(overview)
    expect(overviewRows.get('项目名称')).toBe('Renderer contract project')

    const build = workbook.getWorksheet('2.1 建材生产阶段')!
    expect(String(build.getCell('A1').value)).toBe('2.1 建材生产阶段')
    expect(build.getCell('A2').value).toBe('材料名称')
    expect(build.getCell('A3').value).toBe('汇总')

    const summary = workbook.getWorksheet('3.数据汇总')!
    expect(summary.getCell('F2').value).toBe('碳排放占比（%）')
    const summaryRows = new Map<string, ExcelJS.Row>()
    summary.eachRow(row => {
      const key = String(row.getCell(1).value ?? '')
      if (key) summaryRows.set(key, row)
    })
    expect(summaryRows.get('建材生产阶段')!.getCell(2).value).toBe(1.25)
    expect(summaryRows.get('回收阶段')!.getCell(6).value).toBe('不计入')
    expect(summaryRows.get('汇总')!.getCell(6).value).toBe('-')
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
    expect(document).toContain('数据汇总')
    expect(document).toContain('张编制')
    expect(document).toContain('李审核')
    expect(document).toContain('王批准')
    expect(document).not.toContain('NaN')
    expect(document).not.toContain('undefined')
    expect(document.match(/<w:tbl>/g)?.length).toBeGreaterThanOrEqual(6)
    /* 分析页四张图：2 张环形图 + 2 张柱状/条形图，图注按 图 3-1~3-4 依次出现。 */
    const chartRefs = [...document.matchAll(/<c:chart[^>]*r:id="(chart\d+)"/g)].map(([, id]) => id)
    expect(chartRefs).toEqual(['chart1', 'chart2', 'chart3', 'chart4'])
    const chartParts = chartRefs.map(id => zip.readAsText(`word/charts/${id}.xml`))
    expect(chartParts[0]).toContain('<c:doughnutChart>')
    expect(chartParts[1]).toContain('<c:barChart>')
    expect(chartParts[1]).toContain('<c:barDir val="bar"/>')
    expect(chartParts[1]).toContain('<c:ptCount val="4"/>')
    expect(chartParts[1]).toContain('<c:v>0.0005</c:v>')
    expect(chartParts[1]).toContain('<c:v>-0.1</c:v>')
    expect(chartParts[2]).toContain('<c:barChart>')
    expect(chartParts[2]).toContain('<c:barDir val="col"/>')
    expect(chartParts[3]).toContain('<c:doughnutChart>')
    for (const caption of ['图 3-1 排放构成', '图 3-2 各阶段排放与回收减碳', '图 3-3 阶段成本对比', '图 3-4 成本构成']) {
      expect(document).toContain(caption)
    }
    /* 图注之下补注释：回收项不计入构成占比（Word 图表本身无图例说明）。 */
    expect(document).toContain('注：回收减碳为负值，不计入排放构成占比。')
    expect(document).toContain('不计入成本构成占比。')
    /* 环形图逐扇区上色、柱状图回收负值逐点改绿。 */
    expect(chartParts[0]).toContain('srgbClr val="4A90D9"')
    expect(chartParts[1]).toContain('srgbClr val="2F9B80"')
    expect(zip.readAsText('word/_rels/document.xml.rels')).toContain('charts/chart4.xml')
    expect(zip.readAsText('[Content_Types].xml')).toContain('drawingml.chart+xml')
  })

  it('embeds the snapshot model image on the Word cover with a valid image relationship', async () => {
    const image = await modelImage()
    const zip = new AdmZip(await new WordReportRenderer().render(snapshot(image), wordMetadata))
    const document = zip.readAsText('word/document.xml')
    const embedded = zip.readFile('word/media/model.png')!

    expect(embedded).toEqual(Buffer.from(image.split(',')[1], 'base64'))
    expect(await sharp(embedded).metadata()).toMatchObject({ format: 'png', width: 2, height: 2 })
    expect(document).toContain('r:embed="coverImage"')
    expect(document.indexOf('r:embed="coverImage"')).toBeLessThan(document.indexOf('声明与签署'))
    expect(document.indexOf('w:type="page"')).toBeGreaterThan(document.indexOf('r:embed="coverImage"'))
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
    /* 列名沿用模板 3. 数据汇总 表；两个「单位」括号里保留本平台实际口径。 */
    expect(lifecycle[0][1]).toBe('碳排放总量(tCO2e)')
    expect(lifecycle[0][2]).toBe('单位面积碳排放量(kgCO2e/㎡)')
    expect(lifecycle[0][3]).toBe('成本（万元）')
    expect(lifecycle[0][4]).toBe('单位碳排放成本(元/tCO2e)')
    expect(lifecycle.slice(1).map(row => row[1])).toEqual(['1.250', '0.250', '2.500', '-0.100', '3.900'])
    expect(lifecycle.slice(1).map(row => row[2])).toEqual(['12.50', '2.50', '25.00', '-1.00', '39.00'])
    expect(lifecycle.slice(1).map(row => row[3])).toEqual(['5.00', '2.00', '3.00', '-1.00', '9.00'])
    expect(lifecycle.slice(1).map(row => row[4])).toEqual(['40000', '80000', '12000', '—', '23077'])
    // 占比分母为正排放/正成本之和；回收与再利用为减碳抵扣，不参与占比
    expect(lifecycle.slice(1).map(row => row[5])).toEqual(['31.3', '6.3', '62.5', '不计入', '-'])
    expect(lifecycle.slice(1).map(row => row[6])).toEqual(['50.0', '20.0', '30.0', '不计入', '-'])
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
    const costChart = zip.readAsText('word/charts/chart3.xml')
    expect(costChart).toContain('<c:barChart>')
    expect(costChart).toContain('<c:barDir val="col"/>')
    expect([...costChart.matchAll(/<c:pt idx="\d+"><c:v>(-?[\d.]+)<\/c:v><\/c:pt>/g)].map(([, value]) => value)).toEqual(['5', '2', '3', '-1'])
    expect(document).not.toContain('碳排放量（kgCO₂e）')
  })

  it.each([0, -2])('shows a dash for Word cost per tonne on non-positive emissions (%s)', async emission => {
    const data = snapshot()
    data.summary.build.totalEmission = emission
    data.summary.build.totalMaterialCost = 5
    data.summary.transport.totalEmission = 1
    data.summary.emission.netEmission = emission
    const zip = new AdmZip(await new WordReportRenderer().render(data, wordMetadata))
    const table = [...zip.readAsText('word/document.xml').matchAll(/<w:tbl>.*?<\/w:tbl>/g)]
      .map(([value]) => value).find(value => value.includes('单位碳排放成本(元/tCO2e)'))!
    const rows = [...table.matchAll(/<w:tr>(.*?)<\/w:tr>/g)].map(([, row]) =>
      [...row.matchAll(/<w:t xml:space="preserve">(.*?)<\/w:t>/g)].map(([, value]) => value))
    expect(rows[1][4]).toBe('—')
    expect(rows[2][4]).toBe('0') // Positive emissions with zero cost still have a valid zero ratio.
    expect(rows.at(-1)![4]).toBe('—')
    expect(table).not.toMatch(/NaN|Infinity/)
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
    expect(build[1].slice(2)).toEqual(['324 t', '1240.000', '401.760', '—', '900.00', '29.16', '0.000', '0.000'])
    const transport = tables.find(rows => rows[0][0] === '车辆')!
    expect(transport[1].slice(5)).toEqual(['0.334', '2.044', '0.80', '24.00'])
    const construction = tables.find(rows => rows[0][0] === '机械名称')!
    expect(construction[1].slice(3)).toEqual(['52.93 kg', '1693.76 kg', '2.632', '4.458', '1120.00', '3.58'])
    const recycling = tables.find(rows => rows[0][0] === '回收材料')!
    expect(recycling[1].slice(2)).toEqual(['65.4 t', '478.000', '0.800', '25.009', '2600.00', '17.00'])
    const lifecycle = tables.find(rows => rows[0][0] === '阶段')!
    expect(lifecycle.slice(1).map(row => row[1])).toEqual(['788.102', '15.504', '10.234', '-314.859', '498.981'])
    expect(lifecycle[1][2]).toBe('9.12') // 788.102 t ÷ 86400 ㎡ × 1000 = 9.1215… kgCO₂e/㎡
    expect(lifecycle[1][4]).toBe('2522') // 198.76 万元 × 10000 ÷ 788.102 t = 2522.0085…
    expect(lifecycle.at(-1)!.slice(1, 6)).toEqual(['498.981', '5.78', '127.59', '2557', '-'])
    // 分母分别为正排放 813.839…、正成本 202.3464；回收与再利用不参与占比，显示“不计入”
    expect(lifecycle.slice(1).map(row => row[5])).toEqual(['96.8', '1.9', '1.3', '不计入', '-'])
    expect(lifecycle.slice(1).map(row => row[6])).toEqual(['98.2', '0.0', '1.8', '不计入', '-'])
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
  it('builds emission charts like the analysis page: three-stage doughnut + signed stage bars', () => {
    const data = buildReportData(snapshot())
    const [composition, stages] = data.charts.emission

    expect(composition.kind).toBe('doughnut')
    expect(composition.caption).toBe('图 3-1 排放构成')
    expect(composition.labels).toEqual(['建材生产阶段', '建材运输阶段', '建造阶段'])
    expect(composition.values).toEqual([1.25, 0.25, 0.0005])
    /* 回收减碳是负值，不参与构成占比，仅作为灰显说明项。 */
    expect(composition.excluded?.value).toBeCloseTo(-0.1)
    expect(composition.shares!.reduce((sum, share) => sum + share, 0)).toBeCloseTo(100)

    expect(stages.kind).toBe('bar')
    expect(stages.direction).toBe('horizontal')
    expect(stages.caption).toBe('图 3-2 各阶段排放与回收减碳')
    expect(stages.values).toEqual([1.25, 0.25, 0.0005, -0.1])
  })

  it('builds cost charts like the analysis page: signed stage columns + three-stage doughnut', () => {
    const data = snapshot()
    data.summary.cost.costStages = [
      { id: 'build', name: '建材生产', costWanYuan: 5 },
      { id: 'transport', name: '建材运输', costWanYuan: 2 },
      { id: 'construction', name: '建造', costWanYuan: 3 },
      { id: 'recycling', name: '回收', costWanYuan: -1 },
    ]
    const report = buildReportData(data)
    const [stages, composition] = report.charts.cost

    expect(stages.kind).toBe('bar')
    expect(stages.direction).toBe('vertical')
    expect(stages.caption).toBe('图 3-3 阶段成本对比')
    expect(stages.values).toEqual([5, 2, 3, -1])

    expect(composition.kind).toBe('doughnut')
    expect(composition.caption).toBe('图 3-4 成本构成')
    expect(composition.labels).toEqual(['建材生产阶段', '建材运输阶段', '建造阶段'])
    expect(composition.values).toEqual([5, 2, 3])
    /* 回收残值单独列示、标注「不计入」，不进入成本构成占比。 */
    expect(composition.excluded?.value).toBe(-1)
    expect(composition.excluded?.note).toBe('不计入')
    expect(composition.shares!.map(share => Number(share.toFixed(1)))).toEqual([50, 20, 30])
  })
})

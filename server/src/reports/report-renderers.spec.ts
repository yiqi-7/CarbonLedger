import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import type { CalcVersionSnapshot } from '@carbonledger/shared'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer } from './word-report.renderer'
import AdmZip from 'adm-zip'

async function modelImage(): Promise<string> {
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#287a54' } }).png().toBuffer()
  return `data:image/png;base64,${bytes.toString('base64')}`
}

function snapshot(image: string | null = null): CalcVersionSnapshot {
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

describe('report renderer output contracts', () => {
  it('renders a readable Excel workbook with report values and a model image', async () => {
    const bytes = await new ExcelReportRenderer().render(snapshot(await modelImage()))
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)

    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([
      '项目总览', '建材生产碳排放量', '运输碳排放量', '施工碳排放量', '回收碳排放量',
    ])
    const overview = workbook.getWorksheet('项目总览')!
    expect(overview.getCell('B2').value).toBe('Renderer contract project')
    expect(overview.getCell('A10').value).toBe(1.9)
    expect(overview.getCell('E10').value).toBe(-0.1)
    expect(overview.getImages()).toHaveLength(1)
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
    expect(document).toContain('成本构成')
    expect(document).toContain('优化建议')
    expect(document).toContain('张编制')
    expect(document).toContain('李审核')
    expect(document).toContain('王批准')
    expect(document).not.toContain('NaN')
    expect(document).not.toContain('undefined')
    expect(document.match(/<w:tbl>/g)?.length).toBeGreaterThanOrEqual(6)
    const emissionChart = zip.readAsText('word/charts/chart1.xml')
    const costChart = zip.readAsText('word/charts/chart2.xml')
    expect(emissionChart).toContain('碳排放分析图')
    expect(emissionChart).toContain('<c:ptCount val="4"/>')
    expect(emissionChart).toContain('<c:v>0.0005</c:v>')
    expect(emissionChart).toContain('<c:v>-0.1</c:v>')
    expect(costChart).toContain('成本分析图')
    expect(zip.readAsText('word/_rels/document.xml.rels')).toContain('charts/chart2.xml')
    expect(zip.readAsText('[Content_Types].xml')).toContain('drawingml.chart+xml')
  })

  it('renders Excel without a broken image and marks the unavailable image in the overview', async () => {
    const withInvalidImage = snapshot('data:image/png;base64,bm90LWltYWdl')
    const bytes = await new ExcelReportRenderer().render(withInvalidImage)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes as never)
    const overview = workbook.getWorksheet('项目总览')!

    expect(overview.getCell('B6').value).toBe('图片无法读取')
    expect(overview.getImages()).toHaveLength(0)
  })
})

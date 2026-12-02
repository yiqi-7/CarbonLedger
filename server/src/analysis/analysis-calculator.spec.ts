import { describe, expect, it } from 'vitest'
import type { AnalysisData } from './analysis-data.loader'
import { AnalysisCalculator } from './analysis-calculator'

const data: AnalysisData = {
  projectInfo: {
    projectName: '项目',
    province: '',
    cityDistrict: '',
    address: '',
    buildingArea: 100,
    floorCount: '',
    buildingType: '',
    structureType: '',
    designLife: '',
    modelImage: null,
    modelImageName: '',
    startDate: '',
    plannedCompletionDate: '',
    projectManager: '',
    accountingStandard: 'GB/T 51366-2019',
    accountingStages: [],
  },
  factors: { build: [], transport: [] },
  buildMaterials: [
    {
      id: 1,
      materialName: '钢材',
      type: '金属',
      quantity: 1000,
      unit: 'kg',
      emissionFactor: 2,
      marketPrice: null,
      unitPrice: 10,
      recyclingFactor: 0,
      recyclingCoefficient: 0,
      isCustomMaterial: false,
      emissionAmount: 2,
      totalPrice: 1,
      isParticipatingInRecyclingCalculation: false,
    },
  ],
  transportRecords: [],
  constructionRecords: [],
  recyclingRecords: [],
  buildingArea: 100,
}

describe('AnalysisCalculator', () => {
  it('calculates emissions per output value only for a positive declared value', () => {
    const calculator = new AnalysisCalculator()
    expect(calculator.calculate(data).emission.emissionPerOutputValue).toBeNull()
    expect(calculator.calculate({ ...data, projectInfo: { ...data.projectInfo, outputValueWanYuan: 0 } }).emission.emissionPerOutputValue).toBeNull()
    expect(calculator.calculate({ ...data, projectInfo: { ...data.projectInfo, outputValueWanYuan: 100 } }).emission.emissionPerOutputValue).toBeCloseTo(0.02)
  })
  it('preserves the shared summary formulas and DTO shapes', () => {
    const summary = new AnalysisCalculator().calculate(data)

    expect(summary.build).toEqual({ totalEmission: 2, totalMaterialCost: 1, emissionPerArea: 20 })
    expect(summary.transport.totalEmission).toBe(0)
    expect(summary.construction.totalEmission).toBe(0)
    expect(summary.recycling).toEqual({
      totalReduction: 0,
      totalRecyclingQuantity: 0,
      recyclingUtilizationRate: 0,
      estimatedResidualValue: 0,
    })
    expect(summary.emission.netEmission).toBe(2)
    expect(summary.emission.unitAreaNetEmission).toBe(20)
    expect(summary.emission.buildMaterialDetails).toEqual([
      {
        id: 1,
        rank: 1,
        materialName: '钢材',
        type: '金属',
        emissionAmount: 2,
        quantity: 1000,
        unit: 'kg',
        emissionFactor: 2,
        share: 100,
      },
    ])
    expect(summary.cost).toMatchObject({
      totalCost: 1,
      buildCost: 1,
      topBuildMaterial: { id: 1, materialName: '钢材', totalPrice: 1, shareOfBuildCost: 100 },
      unitAreaBuildCost: 0.01,
      unitCostEmission: 2,
      netCostWanYuan: 1,
      unitAreaNetCostYuanPerM2: 100,
      costPerEmissionYuanPerTCO2e: 5000,
      buildDetails: [{ type: '金属', shareOfBuildCost: 100, totalPriceWanYuan: 1 }],
    })
  })

  it('passes recycling residual values into net costs while preserving legacy cost values', () => {
    const summary = new AnalysisCalculator().calculate({
      ...data,
      recyclingRecords: [{
        id: 1, materialName: '钢材', materialType: '金属', recyclingQuantity: 100,
        unit: 'kg', recyclingFactor: 5, recyclingCoefficient: 1, recyclingUnitPrice: 25,
        sourceBuildMaterialId: 1, isCustomMaterial: false, reductionAmount: 0.5, residualValue: 0.25,
      }],
    })
    expect(summary.emission.netEmission).toBe(1.5)
    expect(summary.cost.totalCost).toBe(1)
    expect(summary.cost.unitCostEmission).toBe(1.5)
    expect(summary.cost.netCostWanYuan).toBe(0.75)
    expect(summary.cost.unitAreaNetCostYuanPerM2).toBe(75)
    expect(summary.cost.costPerEmissionYuanPerTCO2e).toBe(5000)
    expect(summary.cost.costStages[3]).toEqual({
      id: 'recycling', name: '回收利用', costWanYuan: -0.25,
    })
  })

  it.each([2, 3])('returns null cost per emission when recycling reduction is %s tCO2e', reduction => {
    const summary = new AnalysisCalculator().calculate({
      ...data,
      recyclingRecords: [{
        id: 1, materialName: '钢材', materialType: '金属', recyclingQuantity: 1000,
        unit: 'kg', recyclingFactor: reduction, recyclingCoefficient: 1, recyclingUnitPrice: 5,
        sourceBuildMaterialId: 1, isCustomMaterial: false, reductionAmount: reduction, residualValue: 0.5,
      }],
    })
    expect(summary.emission.netEmission).toBe(2 - reduction)
    expect(summary.cost.netCostWanYuan).toBe(0.5)
    expect(summary.cost.costPerEmissionYuanPerTCO2e).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { StandardsService } from './standards.service'

describe('StandardsService', () => {
  const service = new StandardsService()

  it('loads all 165 GB/T 51366-2019 machinery rows with original sequence numbers', () => {
    const items = service.listMachinery()
    expect(items).toHaveLength(165)
    expect(items[0]).toMatchObject({ standardNo: 1, name: '履带式推土机', spec: '75kW', energyConsumption: { 柴油: 56.5 } })
    expect(items.at(-1)?.standardNo).toBe(165)
  })

  it('searches only the standard machinery catalog with keyword/spec matching', () => {
    const items = service.searchMachinery('起重机')
    expect(items.length).toBeGreaterThan(1)
    expect(items.every(item => item.name.includes('起重机'))).toBe(true)
    expect(service.searchMachinery('')).toEqual([])
  })

  it('preserves energy unavailable markers by returning only numeric fuel choices', () => {
    const electric = service.listMachinery().find(item => item.name === '电动夯实机')
    expect(electric?.availableEnergyTypes).toEqual(['电力'])
    expect(electric?.energyConsumption).toEqual({ 电力: 16.6 })
  })

  it('loads all 16 Appendix E transport factors and material distance defaults', () => {
    const items = service.listTransportFactors()
    expect(items).toHaveLength(16)
    expect(items[0]).toMatchObject({ name: '轻型汽油货车运输（载重 2t）', emissionFactorKgPerTonneKm: 0.334 })
    expect(service.getDefaultTransportDistance('C30 混凝土')).toBe(40)
    expect(service.getDefaultTransportDistance('螺纹钢')).toBe(500)
  })
})

import { BadRequestException, Injectable } from '@nestjs/common'
import { defaultTransportDistance } from '@carbonledger/shared'
import machineryCatalog from './machinery-catalog.json'
import transportCatalog from './transport-factor-catalog.json'

export type MachineryEnergyType = '汽油' | '柴油' | '电力'

export interface MachineryCatalogItem {
  standardNo: number
  name: string
  specType: string
  spec: string
  availableEnergyTypes: MachineryEnergyType[]
  energyConsumption: Partial<Record<MachineryEnergyType, number>>
}

@Injectable()
export class StandardsService {
  private readonly machinery = machineryCatalog as MachineryCatalogItem[]
  private readonly transport = transportCatalog as Array<{
    standardNo: number
    name: string
    energyType: string
    emissionFactorKgPerTonneKm: number
    source: string
  }>

  searchMachinery(query: string, limit = 20) {
    const q = query.trim().toLocaleLowerCase()
    if (!q) return []
    return this.machinery
      .filter(item => `${item.name} ${item.specType} ${item.spec} ${item.standardNo}`.toLocaleLowerCase().includes(q))
      .slice(0, Math.max(1, Math.min(limit, 50)))
  }

  listMachinery() {
    return this.machinery
  }

  getMachinery(standardNo: number) {
    const item = this.machinery.find(candidate => candidate.standardNo === standardNo)
    if (!item) throw new BadRequestException('未找到对应的 GB/T 51366-2019 施工机械条目')
    return item
  }

  listTransportFactors(query = '') {
    const q = query.trim().toLocaleLowerCase()
    return this.transport.filter(item => !q || item.name.toLocaleLowerCase().includes(q))
  }

  getTransportFactor(standardNo: number) {
    const item = this.transport.find(candidate => candidate.standardNo === standardNo)
    if (!item) throw new BadRequestException('未找到对应的 GB/T 51366-2019 运输方式')
    return item
  }

  getDefaultTransportDistance(materialName: string): number {
    return defaultTransportDistance(materialName)
  }

  getDefaultMachineryEnergy(standardNo: number, energyType?: MachineryEnergyType) {
    const machinery = this.getMachinery(standardNo)
    const selectedEnergy = energyType ?? machinery.availableEnergyTypes[0]
    if (!selectedEnergy || !machinery.availableEnergyTypes.includes(selectedEnergy)) {
      throw new BadRequestException('所选施工机械不适用该能源类型或标准数据标记为不可用')
    }
    const energyPerShift = machinery.energyConsumption[selectedEnergy]
    if (energyPerShift == null || !Number.isFinite(energyPerShift)) {
      throw new BadRequestException('标准施工机械能耗数据不可用')
    }
    return {
      machinery,
      energyType: selectedEnergy,
      energyPerShift,
      energyUnit: selectedEnergy === '电力' ? 'kWh' : 'kg',
    }
  }
}

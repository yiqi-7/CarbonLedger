import { describe, expect, it, vi } from 'vitest'
import { ProjectFactorsService } from './project-factors.service'
import { ProjectsService } from './projects.service'
import { StandardsService } from '../standards/standards.service'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import type { LegacyConfigService } from './legacy-config.service'

describe('project transport factor selection', () => {
  it('resolves standard identity, factor and source; custom updates clear provenance', async () => {
    const create = vi.fn().mockImplementation(({ data }) => data)
    const update = vi.fn().mockImplementation(({ data }) => data)
    const prisma = { project: { findUnique: vi.fn().mockResolvedValue({ ownerId: 2 }) }, transportFactorConfig: { create, update, findFirst: vi.fn().mockResolvedValue({ id: 3 }) } } as unknown as PrismaService
    const projects = { assertOwner: vi.fn().mockResolvedValue(undefined), assertCanRead: vi.fn().mockResolvedValue(undefined) } as unknown as ProjectsService
    const service = new ProjectFactorsService(prisma, projects, {} as LegacyConfigService)
    const standard = new StandardsService().getTransportFactor(1)
    await expect(service.createTransportFactor(1, 2, { standardNo: 1, vehicleName: 'wrong', energyType: '柴油', emissionFactor: 999 })).resolves.toMatchObject({ vehicleName: standard.name, emissionFactor: 0.334, source: standard.source, standardNo: 1 })
    await expect(service.createTransportFactor(1, 2, { standardNo: 99999 })).rejects.toThrow()
    await expect(service.updateTransportFactor(1, 2, 3, { vehicleName: '自定义', energyType: '柴油', emissionFactor: 2 })).resolves.toMatchObject({ standardNo: null, source: 'CUSTOM', emissionFactor: 2 })
    await expect(service.createTransportFactor(1, 2, {})).rejects.toThrow()
  })
})

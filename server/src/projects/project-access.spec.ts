import { describe, expect, it, vi } from 'vitest'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { ProjectsService } from './projects.service'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import type { LegacyConfigService } from './legacy-config.service'

function setup(role: string | null, status = 'APPROVED', ownerId = 1) {
  const prisma = {
    project: { findUnique: vi.fn().mockResolvedValue({ ownerId }), delete: vi.fn() },
    projectMember: { findUnique: vi.fn().mockResolvedValue(role ? { role, user: { status } } : null) },
  }
  return { prisma, service: new ProjectsService(prisma as unknown as PrismaService, {} as AuditService, {} as LegacyConfigService) }
}

describe('Project access matrix', () => {
  it('owner can read/write/manage without any membership lookup', async () => {
    const { prisma, service } = setup(null)
    await service.assertCanRead(10, 1)
    await service.assertOwner(10, 1)
    await service.assertProjectOwner(10, 1)
    expect(prisma.projectMember.findUnique).not.toHaveBeenCalled()
  })

  it.each(['EDITOR', 'VIEWER'])('%s can read, but only EDITOR can write and neither can manage', async role => {
    const { service } = setup(role)
    await expect(service.assertCanRead(10, 2)).resolves.toBeUndefined()
    if (role === 'EDITOR') await expect(service.assertOwner(10, 2)).resolves.toBeUndefined()
    else await expect(service.assertOwner(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(service.assertProjectOwner(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it.each([null, 'ADMIN', 'OWNER', 'editor'])('unknown or absent member role %s cannot access', async role => {
    const { service } = setup(role)
    await expect(service.assertCanRead(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(service.assertOwner(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it.each(['PENDING', 'REJECTED'])('membership never bypasses user approval: %s', async status => {
    const { service } = setup('EDITOR', status)
    await expect(service.assertCanRead(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(service.assertOwner(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('editor cannot delete the project, even though ordinary writes are permitted', async () => {
    const { service, prisma } = setup('EDITOR')
    await expect(service.remove(10, 2)).rejects.toBeInstanceOf(ForbiddenException)
    expect(prisma.project.delete).not.toHaveBeenCalled()
  })

  it('missing project returns 404 before membership lookup', async () => {
    const { service, prisma } = setup('VIEWER')
    prisma.project.findUnique.mockResolvedValue(null as never)
    await expect(service.assertCanRead(999, 2)).rejects.toBeInstanceOf(NotFoundException)
    expect(prisma.projectMember.findUnique).not.toHaveBeenCalled()
  })
})

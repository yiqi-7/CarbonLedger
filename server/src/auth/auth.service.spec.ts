import { describe, expect, it, vi } from 'vitest'
import { BadRequestException, UnauthorizedException } from '@nestjs/common'
import * as bcrypt from 'bcryptjs'
import { AuthService } from './auth.service'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import type { JwtService } from '@nestjs/jwt'

async function setup(current: string, status = 'APPROVED') {
  const passwordHash = await bcrypt.hash(current, 10)
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue({ id: 7, username: 'tester', status, role: 'USER', passwordHash }),
      update: vi.fn().mockResolvedValue({ id: 7 }),
    },
  }
  const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService
  const service = new AuthService(prisma as unknown as PrismaService, {} as JwtService, audit)
  return { prisma, audit, service, passwordHash }
}

describe('AuthService.changePassword', () => {
  it('rejects a wrong current password and does not touch the hash', async () => {
    const { prisma, service } = await setup('old-secret')
    await expect(service.changePassword(7, { currentPassword: 'wrong', newPassword: 'brand-new-1' }))
      .rejects.toBeInstanceOf(BadRequestException)
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('rejects reusing the same password', async () => {
    const { service } = await setup('same-secret')
    await expect(service.changePassword(7, { currentPassword: 'same-secret', newPassword: 'same-secret' }))
      .rejects.toBeInstanceOf(BadRequestException)
  })

  it('stores a new bcrypt hash and records an audit entry', async () => {
    const { prisma, audit, service } = await setup('old-secret')
    await expect(service.changePassword(7, { currentPassword: 'old-secret', newPassword: 'brand-new-1' }))
      .resolves.toEqual({ changed: true })
    const saved = prisma.user.update.mock.calls[0][0].data.passwordHash as string
    expect(saved).not.toBe('old-secret')
    await expect(bcrypt.compare('brand-new-1', saved)).resolves.toBe(true)
    expect(audit.record).toHaveBeenCalledWith(7, 'PASSWORD_CHANGED', 'USER', '7', '')
  })

  it('rejects unknown users', async () => {
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() } }
    const service = new AuthService(prisma as unknown as PrismaService, {} as JwtService, { record: vi.fn() } as unknown as AuditService)
    await expect(service.changePassword(9, { currentPassword: 'a', newPassword: 'bbbbbbbb' }))
      .rejects.toBeInstanceOf(UnauthorizedException)
  })
})
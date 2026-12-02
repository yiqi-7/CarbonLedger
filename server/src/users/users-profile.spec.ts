import 'reflect-metadata'
import { ConflictException, NotFoundException, UnauthorizedException, ValidationPipe } from '@nestjs/common'
import type { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import { describe, expect, it, vi } from 'vitest'
import { AuthService } from '../auth/auth.service'
import { RegisterDto } from '../auth/dto'
import type { AuditService } from '../audit/audit.service'
import type { PrismaService } from '../prisma/prisma.service'
import { UsersService } from './users.service'

const password = 'correct-password'
const passwordHash = bcrypt.hashSync(password, 4)
const profile = {
  id: 7,
  username: 'applicant',
  remark: '旧备注',
  displayName: '张工',
  organization: '绿色建筑研究院',
  applicationReason: '建筑碳排放核算',
  lastLoginAt: null,
  role: 'USER',
  status: 'PENDING',
  createdAt: new Date('2026-01-01T00:00:00Z'),
}

function setup(user: Record<string, unknown> | null = { ...profile, passwordHash }) {
  // Honor the actual select clause so a missing profile field or password leak fails assertions.
  const selectUser = ({ select, data }: { select?: Record<string, boolean>; data?: Record<string, unknown> }) => {
    const result = { ...user, ...data }
    return select ? Object.fromEntries(Object.keys(select).filter(key => select[key]).map(key => [key, result[key]])) : result
  }
  let decision: Record<string, unknown> = {}
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 7, ...data })),
      findMany: vi.fn().mockImplementation(args => Promise.resolve([selectUser(args)])),
      update: vi.fn().mockImplementation(args => Promise.resolve(selectUser(args))),
      updateMany: vi.fn().mockImplementation(({ data }) => { decision = data; return Promise.resolve({ count: 1 }) }),
      findUniqueOrThrow: vi.fn().mockImplementation(args => Promise.resolve(selectUser({ ...args, data: decision }))),
    },
    notification: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(callback => callback(prisma))
  const audit = { record: vi.fn().mockResolvedValue(undefined) }
  const jwt = { signAsync: vi.fn().mockResolvedValue('access-token') }
  return {
    prisma, audit, jwt,
    users: new UsersService(prisma as unknown as PrismaService, audit as unknown as AuditService),
    auth: new AuthService(prisma as unknown as PrismaService, jwt as unknown as JwtService, audit as unknown as AuditService),
  }
}

const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })
const validate = (body: Record<string, unknown>): Promise<RegisterDto> => pipe.transform(body, { type: 'body', metatype: RegisterDto })

describe('registration profile compatibility and validation', () => {
  it('accepts legacy registration and persists empty profile fields without changing remark or response', async () => {
    const dto = await validate({ username: 'legacy', password, remark: '保留备注' })
    const { users, prisma } = setup(null)
    await expect(users.register(dto)).resolves.toEqual({ id: 7, username: 'legacy', status: 'PENDING' })
    const data = prisma.user.create.mock.calls[0][0].data
    expect(data).toMatchObject({ remark: '保留备注', displayName: '', organization: '', applicationReason: '', role: 'USER', status: 'PENDING' })
    expect(await bcrypt.compare(password, data.passwordHash)).toBe(true)
  })

  it('accepts and saves each new profile field independently of legacy remark', async () => {
    const dto = await validate({ username: profile.username, password, remark: profile.remark, displayName: profile.displayName, organization: profile.organization, applicationReason: profile.applicationReason })
    const { users, prisma, audit } = setup(null)
    await users.register(dto)
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({ remark: profile.remark, displayName: profile.displayName, organization: profile.organization, applicationReason: profile.applicationReason })
    expect(audit.record).toHaveBeenCalledWith(7, 'REGISTER_SUBMITTED', 'USER', '7', '提交注册申请')
  })

  it.each([
    ['displayName', 51], ['organization', 201], ['applicationReason', 201], ['remark', 201],
  ])('rejects oversized %s', async (field, length) => {
    await expect(validate({ username: 'applicant', password, [field]: '字'.repeat(length) })).rejects.toThrow()
  })

  it.each(['displayName', 'organization', 'applicationReason'])('rejects non-string %s', async field => {
    await expect(validate({ username: 'applicant', password, [field]: 123 })).rejects.toThrow()
  })

  it('continues rejecting role escalation and duplicate usernames', async () => {
    await expect(validate({ username: 'applicant', password, role: 'ADMIN' })).rejects.toThrow()
    const { users, prisma } = setup()
    await expect(users.register(Object.assign(new RegisterDto(), { username: profile.username, password }))).rejects.toBeInstanceOf(ConflictException)
    expect(prisma.user.create).not.toHaveBeenCalled()
  })
})

describe('administrator user profile responses', () => {
  it.each(['listPending', 'listAll'] as const)('%s returns profile and nullable last login without password hashes', async method => {
    const lastLoginAt = new Date('2026-02-01T10:00:00Z')
    const { users, prisma } = setup({ ...profile, lastLoginAt, passwordHash })
    await expect(users[method]()).resolves.toEqual([{ ...profile, lastLoginAt }])
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: { createdAt: method === 'listPending' ? 'asc' : 'desc' },
      ...(method === 'listPending' ? { where: { status: 'PENDING' } } : {}),
    }))
  })

  it.each([['approve', 'APPROVED', 'REGISTER_APPROVED'], ['reject', 'REJECTED', 'REGISTER_REJECTED']] as const)('%s returns all profile fields and preserves the existing audit', async (method, status, action) => {
    const { users, prisma, audit } = setup()
    await expect(users[method](1, 7)).resolves.toEqual({ ...profile, status })
    expect(prisma.$transaction).toHaveBeenCalledOnce()
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 7, status: 'PENDING' }, data: { status } })
    expect(prisma.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 7, type: action, title: expect.any(String), content: expect.any(String) }) })
    expect(audit.record).toHaveBeenCalledWith(1, action, 'USER', '7', profile.username)
  })

  it.each(['approve', 'reject'] as const)('%s preserves missing-user and non-pending checks', async method => {
    const missing = setup(null)
    await expect(missing.users[method](1, 7)).rejects.toBeInstanceOf(NotFoundException)
    expect(missing.prisma.user.updateMany).not.toHaveBeenCalled()
    expect(missing.prisma.notification.create).not.toHaveBeenCalled()
    const approved = setup({ ...profile, status: 'APPROVED', passwordHash })
    await expect(approved.users[method](1, 7)).rejects.toBeInstanceOf(ConflictException)
    expect(approved.prisma.user.updateMany).not.toHaveBeenCalled()
    expect(approved.prisma.notification.create).not.toHaveBeenCalled()
  })

  it.each(['approve', 'reject'] as const)('%s suppresses notifications and audit when a concurrent decision won', async method => {
    const { users, prisma, audit } = setup()
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 })
    await expect(users[method](1, 7)).rejects.toBeInstanceOf(ConflictException)
    expect(prisma.notification.create).not.toHaveBeenCalled()
    expect(audit.record).not.toHaveBeenCalled()
  })

  it.each(['approve', 'reject'] as const)('%s does not audit success if notification creation fails', async method => {
    const { users, prisma, audit } = setup()
    prisma.notification.create.mockRejectedValueOnce(new Error('database failure'))
    await expect(users[method](1, 7)).rejects.toThrow('database failure')
    expect(prisma.$transaction).toHaveBeenCalledOnce()
    expect(audit.record).not.toHaveBeenCalled()
  })
})

describe('last successful login tracking', () => {
  it('updates lastLoginAt for an approved login and preserves the token and user response', async () => {
    const { auth, prisma, audit } = setup({ ...profile, passwordHash, status: 'APPROVED' })
    const before = Date.now()
    await expect(auth.login({ username: profile.username, password })).resolves.toEqual({ accessToken: 'access-token', user: { id: 7, username: profile.username, role: 'USER' } })
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { lastLoginAt: expect.any(Date) } })
    const loggedInAt = prisma.user.update.mock.calls[0][0].data.lastLoginAt.getTime()
    expect(loggedInAt).toBeGreaterThanOrEqual(before)
    expect(loggedInAt).toBeLessThanOrEqual(Date.now())
    expect(audit.record).toHaveBeenCalledWith(7, 'LOGIN_SUCCESS', 'USER', '7', '')
  })

  it.each(['missing', 'wrong-password', 'PENDING', 'REJECTED'])('does not update lastLoginAt on %s login', async scenario => {
    const user = scenario === 'missing' ? null : { ...profile, passwordHash, status: scenario === 'wrong-password' ? 'APPROVED' : scenario }
    const { auth, prisma, jwt } = setup(user)
    await expect(auth.login({ username: profile.username, password: scenario === 'wrong-password' ? 'wrong-password' : password })).rejects.toBeInstanceOf(UnauthorizedException)
    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(jwt.signAsync).not.toHaveBeenCalled()
  })
})

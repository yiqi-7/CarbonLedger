import { NotFoundException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import { requireScoped } from './record-scope'

describe('requireScoped', () => {
  it('returns the scoped record when the finder finds one', async () => {
    const record = { id: 17, projectId: 42, materialName: '废钢' }
    const finder = vi.fn().mockResolvedValue(record)

    await expect(requireScoped(finder, '回收记录不存在')).resolves.toBe(record)
    expect(finder).toHaveBeenCalledTimes(1)
  })

  it('throws a NotFoundException carrying the given message when nothing matches', async () => {
    const finder = vi.fn().mockResolvedValue(null)

    const error = await requireScoped(finder, '建材记录不存在').catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(NotFoundException)
    expect((error as NotFoundException).getStatus()).toBe(404)
    expect((error as NotFoundException).message).toBe('建材记录不存在')
    expect(finder).toHaveBeenCalledTimes(1)
    await expect(requireScoped(finder, '建材记录不存在')).rejects.toThrow('建材记录不存在')
  })

  it('propagates finder failures unchanged instead of turning them into a 404', async () => {
    const failure = new Error('database unavailable')
    const finder = vi.fn().mockRejectedValue(failure)

    await expect(requireScoped(finder, '运输记录不存在')).rejects.toBe(failure)
    expect(finder).toHaveBeenCalledTimes(1)
  })
})
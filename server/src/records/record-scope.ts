import { NotFoundException } from '@nestjs/common'

/**
 * 项目范围内的单条记录读取。
 *
 * 四个记录服务（建材/运输/施工/回收）的 update/remove 都需要「在项目范围内
 * 查一条记录，查不到就 404」。这里把该样板收敛成一个函数：调用方必须先完成
 * 权限断言，再把查询包装成惰性 `finder` 传进来，因此断言顺序与查询条件都
 * 留在原处，语义不变。
 *
 * @param finder 已完成项目范围限定的查询，例如
 *   `() => this.prisma.buildMaterial.findFirst({ where: { id, projectId } })`
 * @param message 未命中时 `NotFoundException` 的消息，沿用各记录原有的中文文案
 */
export async function requireScoped<T extends { id: number }>(
  finder: () => Promise<T | null>,
  message: string,
): Promise<T> {
  const found = await finder()
  if (!found) throw new NotFoundException(message)
  return found
}
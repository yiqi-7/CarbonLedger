import { Type } from 'class-transformer'
import { IsInt, IsOptional, Max, Min } from 'class-validator'

export class AuditQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '页码必须是整数' })
  @Min(1, { message: '页码至少为 1' })
  page = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '每页条数必须是整数' })
  @Min(1, { message: '每页条数至少为 1' })
  @Max(200, { message: '每页条数不能超过 200' })
  pageSize = 20

  /** 兼容旧参数：传 limit 时等价于 pageSize。 */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '日志条数必须是整数' })
  @Min(1, { message: '日志条数至少为 1' })
  @Max(200, { message: '日志条数不能超过 200' })
  limit?: number
}
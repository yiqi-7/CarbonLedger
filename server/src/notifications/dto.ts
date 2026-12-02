import { Type } from 'class-transformer'
import { IsInt, Max, Min } from 'class-validator'

export class ListNotificationsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50
}

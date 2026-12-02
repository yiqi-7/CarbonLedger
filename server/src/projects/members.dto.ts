import { IsIn, IsInt, Min } from 'class-validator'

export class UpdateProjectMemberDto {
  @IsIn(['EDITOR', 'VIEWER'])
  role!: 'EDITOR' | 'VIEWER'
}

export class CreateProjectMemberDto extends UpdateProjectMemberDto {
  @IsInt()
  @Min(1)
  userId!: number
}

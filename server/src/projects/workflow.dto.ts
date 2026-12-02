import { IsIn } from 'class-validator'

export const PROJECT_WORKFLOW_STATUSES = ['ACCOUNTING', 'IN_REVIEW', 'ARCHIVED'] as const
export type ProjectWorkflowStatus = (typeof PROJECT_WORKFLOW_STATUSES)[number]

export class UpdateProjectWorkflowDto {
  @IsIn(PROJECT_WORKFLOW_STATUSES, { message: '无效的项目状态' })
  status!: ProjectWorkflowStatus
}

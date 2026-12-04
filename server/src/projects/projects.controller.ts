import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common'
import { ProjectsService } from './projects.service'
import { ProjectFactorsService } from './project-factors.service'
import { BuildFactorDto, CreateProjectDto, SeedFactorsDto, UpdateProjectDto, TransportFactorDto } from './project.dto'
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator'
import { FileInterceptor } from '@nestjs/platform-express'
import { UploadedFile, UseInterceptors } from '@nestjs/common'

@Controller('projects')
export class ProjectsController {
  private readonly logger = new Logger(ProjectsController.name)

  constructor(
    private readonly projectsService: ProjectsService,
    private readonly factors: ProjectFactorsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.projectsService.list(user.userId)
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateProjectDto) {
    const project = await this.projectsService.create(user.userId, dto)
    // 新建项目时按内置旧版因子初始化：失败只记日志，不阻断建项目
    await this.factors.seedFactors(project.id, user.userId).catch(error => {
      this.logger.warn(`项目 ${project.id} 装载内置因子失败：${error instanceof Error ? error.message : error}`)
    })
    return project
  }

  @Get('dashboard')
  async dashboard(@CurrentUser() user: AuthUser) {
    const projects = await this.projectsService.list(user.userId)
    return {
      projectCount: projects.length,
      totalBuildingArea: projects.reduce((sum, project) => sum + project.buildingArea, 0),
      recordCount: projects.reduce((sum, project) => sum + project.recordCount, 0),
      recentProjects: projects.slice(0, 6),
    }
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.detail(id, user.userId)
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(id, user.userId, dto)
  }

  @Post(':id/model-image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadModelImage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file?.buffer) throw new BadRequestException('请上传模型图片')
    return this.projectsService.updateModelImage(id, user.userId, file.buffer, file.originalname, file.mimetype)
  }

  @Delete(':id/model-image')
  removeModelImage(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.removeModelImage(id, user.userId)
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.remove(id, user.userId)
  }

  // ---------- 建材因子配置 ----------

  @Get(':id/build-factors')
  listBuildFactors(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.factors.listBuildFactors(id, user.userId)
  }

  @Post(':id/build-factors')
  createBuildFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BuildFactorDto,
  ) {
    return this.factors.createBuildFactor(id, user.userId, dto)
  }

  @Patch(':id/build-factors/:factorId')
  updateBuildFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('factorId', ParseIntPipe) factorId: number,
    @Body() dto: BuildFactorDto,
  ) {
    return this.factors.updateBuildFactor(id, user.userId, factorId, dto)
  }

  @Delete(':id/build-factors/:factorId')
  removeBuildFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('factorId', ParseIntPipe) factorId: number,
  ) {
    return this.factors.removeBuildFactor(id, user.userId, factorId)
  }

  // ---------- 运输因子配置 ----------

  @Get(':id/transport-factors')
  listTransportFactors(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.factors.listTransportFactors(id, user.userId)
  }

  @Post(':id/transport-factors')
  createTransportFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TransportFactorDto,
  ) {
    return this.factors.createTransportFactor(id, user.userId, dto)
  }

  @Patch(':id/transport-factors/:factorId')
  updateTransportFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('factorId', ParseIntPipe) factorId: number,
    @Body() dto: TransportFactorDto,
  ) {
    return this.factors.updateTransportFactor(id, user.userId, factorId, dto)
  }

  @Delete(':id/transport-factors/:factorId')
  removeTransportFactor(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('factorId', ParseIntPipe) factorId: number,
  ) {
    return this.factors.removeTransportFactor(id, user.userId, factorId)
  }

  // ---------- 旧版因子装载 ----------

  @Post(':id/factors/seed')
  seedFactors(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: SeedFactorsDto,
  ) {
    return this.factors.seedFactors(id, user.userId, query.overwrite)
  }
}
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { DocumentCategory } from '../common/types/domain.enums';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { DocumentsService } from './documents.service';

class UploadDocumentDto {
  @IsString() @IsNotEmpty() title!: string;
  @IsEnum(DocumentCategory) category!: DocumentCategory;
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() notes?: string;
}

@ApiTags('Documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get()
  @RequirePermissions('documents.read')
  findAll(
    @Query('category') category?: string,
    @Query('clientId') clientId?: string,
    @Query('projectId') projectId?: string,
    @Query('search') search?: string,
  ) {
    return this.documentsService.findAll({
      category,
      clientId: clientId ? Number(clientId) : undefined,
      projectId: projectId ? Number(projectId) : undefined,
      search,
    });
  }

  @Post()
  @RequirePermissions('documents.write')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadDocumentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.documentsService.upload(
      file,
      {
        title: dto.title,
        category: dto.category,
        clientId: dto.clientId ? Number(dto.clientId) : undefined,
        projectId: dto.projectId ? Number(dto.projectId) : undefined,
        notes: dto.notes,
      },
      user,
      req.ip,
    );
  }

  @Get(':id/download')
  @RequirePermissions('documents.read')
  async download(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { doc, stream } = await this.documentsService.getDownloadStream(id, user, req.ip);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(doc.originalName)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stream.pipe(res);
  }
}

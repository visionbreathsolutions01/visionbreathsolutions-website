import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AiMomService } from './ai-mom.service';
import { ChatService } from './chat.service';
import {
  CancelMeetingDto,
  CreateConversationDto,
  CreateMeetingDto,
  EditMessageDto,
  GenerateMomDto,
  RecordingConsentDto,
  ReviewMomDto,
  SaveTranscriptDto,
  SendMessageDto,
  UpdateActionItemDto,
  UpdateConversationDto,
  UpdateMeetingDto,
} from './dto/communication.dto';
import { MeetingsService } from './meetings.service';

@ApiTags('Communication & Meetings')
@RequirePermissions('communication.use')
@Controller('communication')
export class CommunicationController {
  constructor(
    private readonly chatService: ChatService,
    private readonly meetingsService: MeetingsService,
    private readonly aiMomService: AiMomService,
  ) {}

  @Get('directory')
  directory(@CurrentUser() user: AuthUser) {
    return this.chatService.getDirectory(user);
  }

  // ==================== INTERNAL CHAT & DOCUMENT SHARING ====================

  @Get('conversations')
  listConversations(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
  ) {
    return this.chatService.listConversations(user, search);
  }

  @Post('conversations')
  createConversation(
    @Body() dto: CreateConversationDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.createConversation(dto, user, req.ip);
  }

  @Patch('conversations/:id')
  updateConversation(
    @Param('id') id: string,
    @Body() dto: UpdateConversationDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.updateConversation(id, dto, user, req.ip);
  }

  @Get('conversations/:id/messages')
  getMessages(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatService.getMessages(
      id,
      user,
      cursor,
      limit ? Number(limit) : 30,
    );
  }

  @Post('conversations/:id/messages')
  sendMessage(
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.sendMessage(id, dto, user, req.ip);
  }

  @Patch('conversations/:id/read')
  markRead(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.chatService.markConversationRead(id, user);
  }

  @Patch('conversations/:id/messages/:msgId')
  editMessage(
    @Param('id') id: string,
    @Param('msgId') msgId: string,
    @Body() dto: EditMessageDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.editMessage(id, msgId, dto, user, req.ip);
  }

  @Delete('conversations/:id/messages/:msgId')
  deleteMessage(
    @Param('id') id: string,
    @Param('msgId') msgId: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.deleteMessage(id, msgId, user, req.ip);
  }

  @Get('conversations/:id/documents')
  listConversationDocuments(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.chatService.listConversationDocuments(id, user);
  }

  @Post('conversations/:id/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  uploadConversationAttachment(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.uploadAttachment('CONVERSATION', id, file, user, req.ip);
  }

  @Get('attachments/:attachmentId/download')
  async downloadAttachment(
    @Param('attachmentId') attachmentId: string,
    @Query('inline') inline: string | undefined,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { meta, stream } = await this.chatService.getAttachmentDownload(
      attachmentId,
      user,
      req.ip,
    );
    const disp = inline === 'true' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${disp}; filename="${encodeURIComponent(meta.originalName)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(res);
  }

  // ==================== MEETINGS & VIDEO/AUDIO ROOMS ====================

  @Get('meetings')
  listMeetings(
    @CurrentUser() user: AuthUser,
    @Query('tab') tab?: string,
    @Query('search') search?: string,
  ) {
    return this.meetingsService.listMeetings(user, { tab, search });
  }

  @Post('meetings')
  createMeeting(
    @Body() dto: CreateMeetingDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.createMeeting(dto, user, req.ip);
  }

  @Get('meetings/:id')
  getMeeting(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.meetingsService.getMeeting(id, user);
  }

  @Patch('meetings/:id')
  updateMeeting(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateMeetingDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.updateMeeting(id, dto, user, req.ip);
  }

  @Post('meetings/:id/cancel')
  cancelMeeting(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelMeetingDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.cancelMeeting(id, dto, user, req.ip);
  }

  @Post('meetings/:id/start')
  startMeeting(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.startMeeting(id, user, req.ip);
  }

  @Post('meetings/:id/end')
  endMeeting(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.endMeeting(id, user, req.ip);
  }

  @Post('meetings/:id/join-token')
  issueJoinToken(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.issueJoinToken(id, user, req.ip);
  }

  @Post('meetings/:id/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  uploadMeetingAttachment(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.chatService.uploadAttachment('MEETING', String(id), file, user, req.ip);
  }

  // ==================== RECORDING & CONSENT ====================

  @Post('meetings/:id/consent')
  submitConsent(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RecordingConsentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.submitConsent(id, dto.consented, user, req.ip);
  }

  @Post('meetings/:id/recording/start')
  startRecording(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.startRecording(id, user, req.ip);
  }

  @Post('meetings/:id/recording/stop')
  stopRecording(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.stopRecording(id, user, req.ip);
  }

  @Post('meetings/:id/recordings')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 100 * 1024 * 1024 },
    }),
  )
  uploadRecording(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @Body('durationSeconds') durationSeconds: string | undefined,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.saveRecordingUpload(
      id,
      file,
      durationSeconds ? Number(durationSeconds) : undefined,
      user,
      req.ip,
    );
  }

  @Get('meetings/:id/recordings/:recordingId/stream')
  async streamRecording(
    @Param('id', ParseIntPipe) id: number,
    @Param('recordingId') recordingId: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { meta, stream } = await this.meetingsService.getRecordingStream(
      id,
      recordingId,
      user,
      req.ip,
    );
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(meta.originalName)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(res);
  }

  @Delete('meetings/:id/recordings/:recordingId')
  deleteRecording(
    @Param('id', ParseIntPipe) id: number,
    @Param('recordingId') recordingId: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.meetingsService.deleteRecording(id, recordingId, user, req.ip);
  }

  // ==================== TRANSCRIPTION & AI MOM ====================

  @Get('meetings/:id/transcripts')
  listTranscripts(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.aiMomService.listTranscripts(id, user);
  }

  @Post('meetings/:id/transcripts')
  saveTranscript(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveTranscriptDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.aiMomService.saveTranscript(id, dto, user, req.ip);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('meetings/:id/recordings/:recordingId/transcribe')
  transcribeRecording(
    @Param('id', ParseIntPipe) id: number,
    @Param('recordingId') recordingId: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.aiMomService.transcribeRecording(id, recordingId, user, req.ip);
  }

  @Get('meetings/:id/mom')
  listMoms(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.aiMomService.listMoms(id, user);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('meetings/:id/mom/generate')
  generateMom(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GenerateMomDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.aiMomService.generateMom(id, dto, user, req.ip);
  }

  @Patch('meetings/:id/mom/:momId')
  reviewMom(
    @Param('id', ParseIntPipe) id: number,
    @Param('momId') momId: string,
    @Body() dto: ReviewMomDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.aiMomService.reviewMom(id, momId, dto, user, req.ip);
  }

  @Get('meetings/:id/mom/:momId/pdf')
  async exportMomPdf(
    @Param('id', ParseIntPipe) id: number,
    @Param('momId') momId: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.aiMomService.exportMomPdf(id, momId, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }

  // ==================== ACTION ITEM TRACKER ====================

  @Get('action-items')
  listActionItems(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('meetingId') meetingId?: string,
    @Query('assignedToId') assignedToId?: string,
  ) {
    return this.aiMomService.listActionItems(user, {
      status,
      meetingId: meetingId ? Number(meetingId) : undefined,
      assignedToId: assignedToId ? Number(assignedToId) : undefined,
    });
  }

  @Patch('action-items/:id')
  updateActionItem(
    @Param('id') id: string,
    @Body() dto: UpdateActionItemDto,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.aiMomService.updateActionItem(id, dto, user, req.ip);
  }
}

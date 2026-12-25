import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ConversationType,
  MeetingPrivacy,
  MeetingRecurrence,
  MomApprovalStatus,
  RecordingPreference,
  TaskPriority,
} from '../../common/types/domain.enums';

export class CreateConversationDto {
  @IsEnum(ConversationType)
  type!: ConversationType;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  participantIds!: number[];
}

export class UpdateConversationDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  addParticipantIds?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  removeParticipantIds?: number[];
}

export class SendMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  body?: string;

  @IsOptional()
  @IsString()
  replyToId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  attachmentIds?: string[];
}

export class EditMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  body!: string;
}

export class MeetingRecurrenceDto {
  @IsEnum(MeetingRecurrence)
  frequency!: MeetingRecurrence;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  interval?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  count?: number;
}

export class CreateMeetingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  agenda?: string;

  @IsDateString()
  scheduledStart!: string;

  @IsDateString()
  scheduledEnd!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timeZone?: string;

  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  participantIds!: number[];

  @IsOptional()
  @IsEnum(MeetingPrivacy)
  privacy?: MeetingPrivacy;

  @IsOptional()
  @IsEnum(RecordingPreference)
  recordingPreference?: RecordingPreference;

  @IsOptional()
  @IsBoolean()
  transcriptionEnabled?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => MeetingRecurrenceDto)
  recurrence?: MeetingRecurrenceDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  attachmentIds?: string[];
}

export class UpdateMeetingDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  agenda?: string;

  @IsOptional()
  @IsDateString()
  scheduledStart?: string;

  @IsOptional()
  @IsDateString()
  scheduledEnd?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timeZone?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  participantIds?: number[];

  @IsOptional()
  @IsEnum(MeetingPrivacy)
  privacy?: MeetingPrivacy;

  @IsOptional()
  @IsEnum(RecordingPreference)
  recordingPreference?: RecordingPreference;

  @IsOptional()
  @IsBoolean()
  transcriptionEnabled?: boolean;
}

export class CancelMeetingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RecordingConsentDto {
  @IsBoolean()
  consented!: boolean;
}

export class TranscriptSegmentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  speakerName!: string;

  @IsOptional()
  @IsInt()
  speakerId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  timestampLabel?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  text!: string;
}

export class SaveTranscriptDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  language?: string;

  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => TranscriptSegmentDto)
  segments!: TranscriptSegmentDto[];
}

export class GenerateMomDto {
  @IsOptional()
  @IsString()
  transcriptId?: string;
}

export class MomDecisionDto {
  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsEnum(['DECIDED', 'PROPOSED', 'UNCERTAIN'])
  status!: 'DECIDED' | 'PROPOSED' | 'UNCERTAIN';
}

export class MomActionItemDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @IsNotEmpty()
  description!: string;

  @IsOptional()
  @IsInt()
  assignedToId?: number | null;

  @IsString()
  assignedToName!: string;

  @IsString()
  deadline!: string;

  @IsEnum(TaskPriority)
  priority!: TaskPriority;

  @IsEnum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'])
  status!: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';
}

export class ReviewMomDto {
  @IsOptional()
  @IsString()
  summary?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  discussionPoints?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MomDecisionDto)
  decisions?: MomDecisionDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MomActionItemDto)
  actionItems?: MomActionItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  unresolvedIssues?: string[];

  @IsOptional()
  @IsString()
  nextMeetingDate?: string;

  @IsOptional()
  @IsString()
  nextMeetingAgenda?: string;

  @IsOptional()
  @IsEnum(MomApprovalStatus)
  approvalStatus?: MomApprovalStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reviewNotes?: string;
}

export class UpdateActionItemDto {
  @IsOptional()
  @IsEnum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'])
  status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';

  @IsOptional()
  @IsInt()
  assignedToId?: number | null;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;
}

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as PDFDocument from 'pdfkit';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import {
  MomApprovalStatus,
  NotificationType,
  TaskPriority,
  TaskStatus,
} from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { formatCode } from '../common/utils/money.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CommunicationGateway } from './communication.gateway';
import {
  assertMeetingAccess,
  isAdminUser,
  loadUserDirectoryMap,
} from './communication.helpers';
import {
  GenerateMomDto,
  ReviewMomDto,
  SaveTranscriptDto,
  UpdateActionItemDto,
} from './dto/communication.dto';
import { MeetingsService } from './meetings.service';

interface ParsedMomPayload {
  summary: string;
  discussionPoints: string[];
  decisions: Array<{ text: string; status: 'DECIDED' | 'PROPOSED' | 'UNCERTAIN' }>;
  actionItems: Array<{
    description: string;
    assignedToName: string;
    deadline: string;
    priority: TaskPriority;
    status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';
  }>;
  unresolvedIssues: string[];
  nextMeeting: {
    suggestedDate: string;
    followUpAgenda: string;
  };
  aiWarnings: string[];
}

@Injectable()
export class AiMomService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly gateway: CommunicationGateway,
    private readonly meetingsService: MeetingsService,
  ) {}

  private getGeminiClient(): { ai: GoogleGenAI; model: string } {
    const apiKey = this.config.get<string>('GEMINI_API_KEY')?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableException(
        'GEMINI_API_KEY is not configured on the backend server. Configure it in backend/.env to enable AI transcription and MOM generation.',
      );
    }
    const model = this.config.get<string>('GEMINI_MODEL')?.trim() || 'gemini-2.5-flash';
    return { ai: new GoogleGenAI({ apiKey }), model };
  }

  private assertTranscriptionConsent(meeting: Record<string, any>, actorId: number) {
    if (!meeting.transcriptionEnabled) {
      throw new BadRequestException('Transcription is disabled for this meeting');
    }
    const consents = (meeting.consentRecords || {}) as Record<string, { consented: boolean }>;
    if (!consents[String(actorId)]?.consented) {
      throw new ForbiddenException(
        'Explicit participant consent is required before creating or processing meeting transcripts',
      );
    }
  }

  async listTranscripts(meetingId: number, actor: AuthUser) {
    await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });
    const snap = await this.firebase.db
      .collection('meeting_transcripts')
      .where('meetingId', '==', meetingId)
      .limit(20)
      .get();

    return snap.docs
      .map((d) => serializeDoc(d.data()))
      .sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());
  }

  async saveTranscript(
    meetingId: number,
    dto: SaveTranscriptDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const { meeting } = await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });
    this.assertTranscriptionConsent(meeting, actor.id);

    if (!dto.segments || dto.segments.length === 0) {
      throw new BadRequestException('At least one transcript segment is required');
    }

    const now = new Date();
    const id = randomUUID();
    const segments = dto.segments.map((s, idx) => ({
      speakerName: s.speakerName.trim(),
      speakerId: s.speakerId ?? null,
      timestampLabel: s.timestampLabel?.trim() || `#${idx + 1}`,
      text: s.text.trim(),
    }));

    const fullText = segments
      .map((s) => `[${s.timestampLabel}] ${s.speakerName}: ${s.text}`)
      .join('\n');

    const record = {
      id,
      meetingId,
      status: 'READY',
      source: 'LIVE_OR_UPLOADED',
      language: dto.language?.trim() || 'en',
      segments,
      fullText,
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: now,
      updatedAt: now,
    };

    await this.firebase.db.collection('meeting_transcripts').doc(id).set(record);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_TRANSCRIPT_SAVED',
      entityType: 'meeting',
      entityId: meetingId,
      summary: `Saved transcript (${segments.length} segments) for ${meeting.meetingCode}`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(meetingId, 'meeting:transcript-ready', { meetingId, transcriptId: id });
    return record;
  }

  async transcribeRecording(
    meetingId: number,
    recordingId: string,
    actor: AuthUser,
    ip?: string,
  ) {
    const { meeting } = await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });
    this.assertTranscriptionConsent(meeting, actor.id);

    const recSnap = await this.firebase.db.collection('meeting_recordings').doc(recordingId).get();
    if (!recSnap.exists) throw new NotFoundException('Recording not found');
    const rec = serializeDoc(recSnap.data()!);
    if (Number(rec.meetingId) !== meetingId || rec.deletedAt) {
      throw new NotFoundException('Recording not found for this meeting');
    }

    const fullPath = path.join(
      this.meetingsService.getRecordingsDir(),
      path.basename(String(rec.storageKey)),
    );
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Recording file missing from private storage');
    }

    const { ai, model } = this.getGeminiClient();
    const userMap = await loadUserDirectoryMap(this.firebase);
    const participantNames = (Array.isArray(meeting.participantIds) ? meeting.participantIds : [])
      .map((pid: number) => userMap.get(Number(pid))?.name)
      .filter(Boolean);

    const fileStats = await fs.promises.stat(fullPath);
    const mimeType = String(rec.mimeType || 'audio/webm');

    const prompt = [
      'Transcribe the provided confidential business meeting audio accurately.',
      'Rules:',
      '- Only transcribe words actually spoken in the recording. Never invent or extrapolate speech.',
      '- Identify speakers using names only if clearly distinguishable, otherwise use "Speaker 1", "Speaker 2", etc.',
      `- Known meeting participants: ${participantNames.join(', ') || 'Not Specified'}.`,
      '- Return strict JSON with schema: { "language": "string", "segments": [{ "speakerName": "string", "timestampLabel": "MM:SS", "text": "string" }] }.',
    ].join('\n');

    let mediaPart: Record<string, unknown>;
    if (fileStats.size <= 18 * 1024 * 1024) {
      const buffer = await fs.promises.readFile(fullPath);
      mediaPart = {
        inlineData: {
          mimeType,
          data: buffer.toString('base64'),
        },
      };
    } else {
      const uploaded = await ai.files.upload({
        file: fullPath,
        config: { mimeType },
      });
      mediaPart = {
        fileData: {
          fileUri: uploaded.uri,
          mimeType: uploaded.mimeType || mimeType,
        },
      };
    }

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [mediaPart as any, { text: prompt }] }],
      config: { responseMimeType: 'application/json', temperature: 0.1 },
    });

    const rawText = response.text || '{}';
    let parsed: { language?: string; segments?: Array<{ speakerName?: string; timestampLabel?: string; text?: string }> };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new BadRequestException('Transcription provider returned invalid structured output');
    }

    const segments = (Array.isArray(parsed.segments) ? parsed.segments : [])
      .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0)
      .map((s, idx) => ({
        speakerName: String(s.speakerName || `Speaker ${idx + 1}`).trim(),
        speakerId: null,
        timestampLabel: String(s.timestampLabel || '00:00').trim(),
        text: String(s.text).trim(),
      }));

    if (segments.length === 0) {
      throw new BadRequestException('No audible speech segments were detected in the recording');
    }

    const now = new Date();
    const id = randomUUID();
    const record = {
      id,
      meetingId,
      recordingId,
      status: 'READY',
      source: 'GEMINI_AUDIO',
      language: String(parsed.language || 'en'),
      segments,
      fullText: segments.map((s) => `[${s.timestampLabel}] ${s.speakerName}: ${s.text}`).join('\n'),
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: now,
      updatedAt: now,
    };

    await this.firebase.db.collection('meeting_transcripts').doc(id).set(record);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_TRANSCRIPTION_COMPLETED',
      entityType: 'meeting',
      entityId: meetingId,
      summary: `Generated AI transcript for ${meeting.meetingCode} (${segments.length} segments)`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(meetingId, 'meeting:transcript-ready', { meetingId, transcriptId: id });
    return record;
  }

  private sanitizeParsedMom(raw: Record<string, any>): ParsedMomPayload {
    const normalizeStrList = (val: unknown): string[] =>
      Array.isArray(val)
        ? val.map((x) => String(x || '').trim()).filter(Boolean)
        : [];

    const decisions = Array.isArray(raw.decisions)
      ? raw.decisions
          .filter((d) => d && typeof d.text === 'string' && d.text.trim())
          .map((d) => ({
            text: String(d.text).trim(),
            status: (['DECIDED', 'PROPOSED', 'UNCERTAIN'].includes(String(d.status))
              ? String(d.status)
              : 'UNCERTAIN') as 'DECIDED' | 'PROPOSED' | 'UNCERTAIN',
          }))
      : [];

    const actionItems = Array.isArray(raw.actionItems)
      ? raw.actionItems
          .filter((a) => a && typeof a.description === 'string' && a.description.trim())
          .map((a) => ({
            description: String(a.description).trim(),
            assignedToName: String(a.assignedToName || 'Not Specified').trim() || 'Not Specified',
            deadline: String(a.deadline || 'Not Specified').trim() || 'Not Specified',
            priority: (Object.values(TaskPriority).includes(a.priority)
              ? a.priority
              : TaskPriority.MEDIUM) as TaskPriority,
            status: 'PENDING' as const,
          }))
      : [];

    const nm = (raw.nextMeeting || {}) as Record<string, unknown>;
    return {
      summary: String(raw.summary || 'Not Specified').trim() || 'Not Specified',
      discussionPoints: normalizeStrList(raw.discussionPoints),
      decisions,
      actionItems,
      unresolvedIssues: normalizeStrList(raw.unresolvedIssues),
      nextMeeting: {
        suggestedDate: String(nm.suggestedDate || 'Not Specified').trim() || 'Not Specified',
        followUpAgenda: String(nm.followUpAgenda || 'Not Specified').trim() || 'Not Specified',
      },
      aiWarnings: normalizeStrList(raw.aiWarnings),
    };
  }

  async generateMom(
    meetingId: number,
    dto: GenerateMomDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const { meeting } = await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });

    const transcripts = await this.listTranscripts(meetingId, actor);
    const transcript = dto.transcriptId
      ? transcripts.find((t) => t.id === dto.transcriptId)
      : transcripts[0];

    if (!transcript || !transcript.fullText) {
      throw new BadRequestException(
        'No meeting transcript is available yet. Save or generate a transcript before generating MOM.',
      );
    }

    const { ai, model } = this.getGeminiClient();
    const userMap = await loadUserDirectoryMap(this.firebase);
    const participantIds = Array.isArray(meeting.participantIds) ? meeting.participantIds.map(Number) : [];
    const participantList = participantIds
      .map((pid) => userMap.get(pid))
      .filter(Boolean)
      .map((u) => `${u!.name} (${u!.designation})`);

    const organizer = userMap.get(Number(meeting.organizerId))?.name || meeting.organizerName;

    const systemInstruction = [
      'You are an executive corporate secretary generating accurate Minutes of Meeting (MOM) for Vision Breath Solutions Pvt. Ltd.',
      'STRICT ACCURACY RULES:',
      '1. NEVER invent statements, participants, decisions, or deadlines that are not explicitly evidenced in the transcript.',
      '2. NEVER assign an action item to a person unless the transcript explicitly supports that assignment; otherwise set assignedToName to "Not Specified".',
      '3. NEVER invent deadlines; if no deadline was agreed in the transcript, set deadline to "Not Specified".',
      '4. Clearly distinguish firm decisions ("DECIDED") from suggestions/proposals ("PROPOSED") and ambiguous points ("UNCERTAIN").',
      '5. Mark any missing section details as "Not Specified" and note uncertainties in aiWarnings.',
      '6. Return ONLY valid JSON matching the exact schema requested.',
    ].join('\n');

    const userPrompt = JSON.stringify({
      meetingMetadata: {
        meetingCode: meeting.meetingCode,
        title: meeting.title,
        agenda: meeting.agenda || 'Not Specified',
        organizer,
        participants: participantList,
        timeZone: meeting.timeZone || 'Asia/Kolkata',
      },
      transcript: transcript.fullText,
      requiredOutputSchema: {
        summary: 'string (concise factual overview)',
        discussionPoints: ['string'],
        decisions: [{ text: 'string', status: 'DECIDED | PROPOSED | UNCERTAIN' }],
        actionItems: [
          {
            description: 'string',
            assignedToName: 'string or Not Specified',
            deadline: 'YYYY-MM-DD or Not Specified',
            priority: 'LOW | MEDIUM | HIGH | URGENT',
          },
        ],
        unresolvedIssues: ['string'],
        nextMeeting: {
          suggestedDate: 'string or Not Specified',
          followUpAgenda: 'string or Not Specified',
        },
        aiWarnings: ['string (ambiguities or missing confirmations)'],
      },
    });

    const response = await ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });

    let rawJson: Record<string, any>;
    try {
      rawJson = JSON.parse(response.text || '{}');
    } catch {
      throw new BadRequestException('Gemini returned malformed JSON for MOM generation');
    }

    const parsed = this.sanitizeParsedMom(rawJson);

    // Match action item assignee names to real directory users only on exact/unambiguous match
    const activeUsers = Array.from(userMap.values()).filter((u) => u.isActive);
    const enrichedActionItems = parsed.actionItems.map((item) => {
      const targetLower = item.assignedToName.toLowerCase();
      const matched =
        targetLower !== 'not specified'
          ? activeUsers.find((u) => u.name.toLowerCase() === targetLower)
          : undefined;
      return {
        id: randomUUID(),
        description: item.description,
        assignedToId: matched ? matched.id : null,
        assignedToName: matched ? matched.name : item.assignedToName,
        deadline: item.deadline,
        priority: item.priority,
        status: item.status,
        linkedTaskId: null,
      };
    });

    const existingMomsSnap = await this.firebase.db
      .collection('meeting_minutes')
      .where('meetingId', '==', meetingId)
      .limit(50)
      .get();
    const nextVersion = existingMomsSnap.size + 1;
    const id = randomUUID();
    const now = new Date();

    const tz = String(meeting.timeZone || 'Asia/Kolkata');
    const startDt = toDate(meeting.startedAt || meeting.scheduledStart);
    const endDt = toDate(meeting.endedAt || meeting.scheduledEnd);

    const momRecord = {
      id,
      meetingId,
      transcriptId: transcript.id,
      version: nextVersion,
      approvalStatus: MomApprovalStatus.PENDING_REVIEW,
      meetingInfo: {
        title: String(meeting.title),
        meetingCode: String(meeting.meetingCode),
        date: new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(startDt),
        startTime: new Intl.DateTimeFormat('en-IN', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
        }).format(startDt),
        endTime: new Intl.DateTimeFormat('en-IN', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
        }).format(endDt),
        participants: participantList,
        organizer,
        timeZone: tz,
      },
      summary: parsed.summary,
      discussionPoints: parsed.discussionPoints,
      decisions: parsed.decisions,
      actionItems: enrichedActionItems,
      unresolvedIssues: parsed.unresolvedIssues,
      nextMeeting: parsed.nextMeeting,
      aiModel: model,
      aiWarnings: parsed.aiWarnings,
      generatedById: actor.id,
      generatedByName: actor.name,
      generatedAt: now,
      reviewedById: null,
      reviewedAt: null,
      reviewNotes: null,
      approvedById: null,
      approvedByName: null,
      approvedAt: null,
      publishedAt: null,
      updatedAt: now,
    };

    await this.firebase.db.collection('meeting_minutes').doc(id).set(momRecord);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MOM_GENERATED',
      entityType: 'meeting_mom',
      entityId: id,
      summary: `Generated AI MOM v${nextVersion} for ${meeting.meetingCode} (pending Admin review)`,
      ipAddress: ip,
    });

    await this.notifications.notifyUsersWithPermission('mom.approve', {
      type: NotificationType.MOM_GENERATED,
      title: `MOM ready for review: ${meeting.title}`,
      message: `${actor.name} generated AI Minutes of Meeting v${nextVersion} for ${meeting.meetingCode}. Admin approval required before publishing.`,
      entityType: 'meeting',
      entityId: meetingId,
    });

    this.gateway.emitToMeeting(meetingId, 'meeting:mom-updated', { meetingId, momId: id });
    return momRecord;
  }

  async listMoms(meetingId: number, actor: AuthUser) {
    await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });
    const admin = isAdminUser(actor);

    const snap = await this.firebase.db
      .collection('meeting_minutes')
      .where('meetingId', '==', meetingId)
      .limit(50)
      .get();

    return snap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((m) =>
        admin
          ? true
          : m.approvalStatus === MomApprovalStatus.APPROVED ||
            m.approvalStatus === MomApprovalStatus.PUBLISHED,
      )
      .sort((a, b) => Number(b.version || 0) - Number(a.version || 0));
  }

  async reviewMom(
    meetingId: number,
    momId: string,
    dto: ReviewMomDto,
    actor: AuthUser,
    ip?: string,
  ) {
    if (!isAdminUser(actor)) {
      throw new ForbiddenException('Only Super Admin can review, edit, approve, or publish official MOM');
    }

    const { meeting } = await assertMeetingAccess(this.firebase, meetingId, actor);
    const ref = this.firebase.db.collection('meeting_minutes').doc(momId);
    const snap = await ref.get();
    if (!snap.exists || Number(snap.data()?.meetingId) !== meetingId) {
      throw new NotFoundException('MOM not found for this meeting');
    }

    const existing = serializeDoc(snap.data()!);
    const now = new Date();
    const nextStatus = dto.approvalStatus || existing.approvalStatus;
    const updates: Record<string, unknown> = {
      updatedAt: now,
      reviewedById: actor.id,
      reviewedAt: now,
    };

    if (dto.summary !== undefined) updates.summary = dto.summary.trim();
    if (dto.discussionPoints !== undefined) updates.discussionPoints = dto.discussionPoints;
    if (dto.decisions !== undefined) updates.decisions = dto.decisions;
    if (dto.unresolvedIssues !== undefined) updates.unresolvedIssues = dto.unresolvedIssues;
    if (dto.reviewNotes !== undefined) updates.reviewNotes = dto.reviewNotes.trim() || null;
    if (dto.nextMeetingDate !== undefined || dto.nextMeetingAgenda !== undefined) {
      updates.nextMeeting = {
        suggestedDate:
          dto.nextMeetingDate !== undefined
            ? dto.nextMeetingDate.trim() || 'Not Specified'
            : existing.nextMeeting?.suggestedDate || 'Not Specified',
        followUpAgenda:
          dto.nextMeetingAgenda !== undefined
            ? dto.nextMeetingAgenda.trim() || 'Not Specified'
            : existing.nextMeeting?.followUpAgenda || 'Not Specified',
      };
    }

    let finalActionItems = Array.isArray(existing.actionItems) ? existing.actionItems : [];
    if (dto.actionItems !== undefined) {
      finalActionItems = dto.actionItems.map((item) => ({
        ...item,
        id: item.id || randomUUID(),
        linkedTaskId:
          finalActionItems.find((x: { id?: string }) => x.id === item.id)?.linkedTaskId || null,
      }));
    }

    if (
      nextStatus === MomApprovalStatus.APPROVED ||
      nextStatus === MomApprovalStatus.PUBLISHED
    ) {
      updates.approvedById = existing.approvedById || actor.id;
      updates.approvedByName = existing.approvedByName || actor.name;
      updates.approvedAt = existing.approvedAt || now;
      if (nextStatus === MomApprovalStatus.PUBLISHED) {
        updates.publishedAt = now;
      }

      // Sync action items into existing `tasks` + `meeting_action_items` without duplicating task tracking
      const syncedItems: Array<Record<string, any>> = [];
      for (const item of finalActionItems) {
        let linkedTaskId = item.linkedTaskId ? Number(item.linkedTaskId) : null;
        const parsedDue =
          item.deadline && item.deadline !== 'Not Specified' && !Number.isNaN(Date.parse(item.deadline))
            ? new Date(item.deadline)
            : null;

        if (!linkedTaskId) {
          const taskId = await this.firebase.runTransaction(async (tx) => {
            const nextId = await this.firebase.nextSequence('tasks', tx);
            const taskCode = formatCode('VBS-TSK', nextId);
            tx.set(this.firebase.db.collection('tasks').doc(String(nextId)), {
              id: nextId,
              taskCode,
              title: String(item.description).slice(0, 180),
              description: `MOM Action Item from ${meeting.meetingCode} (${meeting.title})`,
              projectId: null,
              assignedToId: item.assignedToId ? Number(item.assignedToId) : null,
              createdById: actor.id,
              meetingId,
              momId,
              priority: item.priority || TaskPriority.MEDIUM,
              startDate: null,
              dueDate: parsedDue,
              status:
                item.status === 'COMPLETED'
                  ? TaskStatus.COMPLETED
                  : item.status === 'IN_PROGRESS'
                  ? TaskStatus.IN_PROGRESS
                  : TaskStatus.TODO,
              completionDate: item.status === 'COMPLETED' ? now : null,
              createdAt: now,
              updatedAt: now,
            });
            return nextId;
          });
          linkedTaskId = taskId;
        }

        const actionRecord = {
          id: item.id,
          meetingId,
          meetingCode: String(meeting.meetingCode),
          meetingTitle: String(meeting.title),
          momId,
          linkedTaskId,
          description: item.description,
          assignedToId: item.assignedToId ? Number(item.assignedToId) : null,
          assignedToName: item.assignedToName || 'Not Specified',
          deadline: item.deadline || 'Not Specified',
          dueDate: parsedDue,
          priority: item.priority || TaskPriority.MEDIUM,
          status: item.status || 'PENDING',
          createdAt: now,
          updatedAt: now,
        };
        await this.firebase.db
          .collection('meeting_action_items')
          .doc(item.id)
          .set(actionRecord, { merge: true });

        if (item.assignedToId && Number(item.assignedToId) !== actor.id) {
          await this.notifications.notifyUser({
            userId: Number(item.assignedToId),
            type: NotificationType.ACTION_ITEM_ASSIGNED,
            title: `Action item assigned (${meeting.meetingCode})`,
            message: item.description,
            entityType: 'meeting',
            entityId: meetingId,
            dedupeKey: `mom-act:${momId}:${item.id}:u${item.assignedToId}`,
          });
        }

        syncedItems.push({ ...item, linkedTaskId });
      }
      finalActionItems = syncedItems;
    }

    updates.actionItems = finalActionItems;
    updates.approvalStatus = nextStatus;

    await ref.update(updates);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: `MOM_${nextStatus}`,
      entityType: 'meeting_mom',
      entityId: momId,
      summary: `Marked MOM v${existing.version} for ${meeting.meetingCode} as ${nextStatus}`,
      ipAddress: ip,
    });

    if (nextStatus === MomApprovalStatus.PUBLISHED) {
      const pids = Array.isArray(meeting.participantIds) ? meeting.participantIds.map(Number) : [];
      await Promise.all(
        pids
          .filter((pid) => pid !== actor.id)
          .map((uid) =>
            this.notifications.notifyUser({
              userId: uid,
              type: NotificationType.MOM_APPROVED,
              title: `Official MOM published: ${meeting.title}`,
              message: `Approved Minutes of Meeting for ${meeting.meetingCode} are now available.`,
              entityType: 'meeting',
              entityId: meetingId,
            }),
          ),
      );
    }

    const updated = serializeDoc((await ref.get()).data()!);
    this.gateway.emitToMeeting(meetingId, 'meeting:mom-updated', { meetingId, momId });
    return updated;
  }

  async exportMomPdf(meetingId: number, momId: string, actor: AuthUser) {
    await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });
    const admin = isAdminUser(actor);

    const snap = await this.firebase.db.collection('meeting_minutes').doc(momId).get();
    if (!snap.exists || Number(snap.data()?.meetingId) !== meetingId) {
      throw new NotFoundException('MOM not found');
    }
    const mom = serializeDoc(snap.data()!);

    if (
      !admin &&
      mom.approvalStatus !== MomApprovalStatus.APPROVED &&
      mom.approvalStatus !== MomApprovalStatus.PUBLISHED
    ) {
      throw new ForbiddenException('Only approved/published MOM documents can be exported by participants');
    }

    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    const info = (mom.meetingInfo || {}) as Record<string, any>;
    doc
      .fillColor('#0A0A0B')
      .fontSize(17)
      .font('Helvetica-Bold')
      .text('Vision Breath Solutions Pvt. Ltd.');
    doc
      .fontSize(10)
      .font('Helvetica-Bold')
      .fillColor('#4F46E5')
      .text(`MINUTES OF MEETING · ${info.meetingCode || ''} (v${mom.version || 1})`);
    doc
      .fontSize(9)
      .font('Helvetica')
      .fillColor('#52525B')
      .text(`Approval Status: ${mom.approvalStatus}${mom.approvedByName ? ` · Approved by ${mom.approvedByName}` : ''}`);

    doc.moveDown(0.8);
    doc.strokeColor('#E4E4E7').lineWidth(1).moveTo(48, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(0.8);

    const sectionHeader = (title: string) => {
      doc.moveDown(0.6);
      doc.fontSize(11).font('Helvetica-Bold').fillColor('#18181B').text(title);
      doc.moveDown(0.2);
    };

    sectionHeader('1. Meeting Information');
    doc.fontSize(9.5).font('Helvetica').fillColor('#27272A');
    doc.text(`Title: ${info.title || 'Not Specified'}`);
    doc.text(`Meeting ID: ${info.meetingCode || 'Not Specified'}`);
    doc.text(`Date: ${info.date || 'Not Specified'}  |  Time: ${info.startTime || '—'} – ${info.endTime || '—'} (${info.timeZone || 'Asia/Kolkata'})`);
    doc.text(`Organizer: ${info.organizer || 'Not Specified'}`);
    doc.text(`Participants: ${Array.isArray(info.participants) ? info.participants.join(', ') : 'Not Specified'}`);

    sectionHeader('2. Meeting Summary');
    doc.fontSize(9.5).font('Helvetica').fillColor('#27272A').text(String(mom.summary || 'Not Specified'));

    sectionHeader('3. Discussion Points');
    const points = Array.isArray(mom.discussionPoints) ? mom.discussionPoints : [];
    if (points.length === 0) {
      doc.fontSize(9.5).font('Helvetica').text('Not Specified');
    } else {
      for (const p of points) {
        doc.fontSize(9.5).font('Helvetica').text(`• ${p}`);
      }
    }

    sectionHeader('4. Decisions Taken');
    const decisions = Array.isArray(mom.decisions) ? mom.decisions : [];
    if (decisions.length === 0) {
      doc.fontSize(9.5).font('Helvetica').text('Not Specified');
    } else {
      for (const d of decisions) {
        doc.fontSize(9.5).font('Helvetica').text(`• [${d.status}] ${d.text}`);
      }
    }

    sectionHeader('5. Action Items');
    const items = Array.isArray(mom.actionItems) ? mom.actionItems : [];
    if (items.length === 0) {
      doc.fontSize(9.5).font('Helvetica').text('Not Specified');
    } else {
      for (const a of items) {
        doc
          .fontSize(9.5)
          .font('Helvetica')
          .text(
            `• ${a.description} — Assignee: ${a.assignedToName || 'Not Specified'} | Deadline: ${a.deadline || 'Not Specified'} | Priority: ${a.priority} | Status: ${a.status}`,
          );
      }
    }

    sectionHeader('6. Pending Issues');
    const issues = Array.isArray(mom.unresolvedIssues) ? mom.unresolvedIssues : [];
    if (issues.length === 0) {
      doc.fontSize(9.5).font('Helvetica').text('Not Specified');
    } else {
      for (const iss of issues) {
        doc.fontSize(9.5).font('Helvetica').text(`• ${iss}`);
      }
    }

    sectionHeader('7. Next Meeting');
    const nm = (mom.nextMeeting || {}) as Record<string, string>;
    doc.fontSize(9.5).font('Helvetica').text(`Suggested Date: ${nm.suggestedDate || 'Not Specified'}`);
    doc.text(`Follow-up Agenda: ${nm.followUpAgenda || 'Not Specified'}`);

    doc.end();
    const buffer = await done;
    const filename = `${info.meetingCode || `MEETING-${meetingId}`}-MOM-v${mom.version || 1}.pdf`;
    return { filename, buffer };
  }

  async listActionItems(
    actor: AuthUser,
    query: { status?: string; meetingId?: number; assignedToId?: number } = {},
  ) {
    const db = this.firebase.db;
    const admin = isAdminUser(actor);

    const [itemsSnap, meetingsSnap] = await Promise.all([
      db.collection('meeting_action_items').orderBy('createdAt', 'desc').limit(300).get(),
      db.collection('meetings').limit(300).get(),
    ]);

    const allowedMeetingIds = new Set<number>();
    for (const m of meetingsSnap.docs) {
      const md = m.data();
      const pids = Array.isArray(md.participantIds) ? md.participantIds.map(Number) : [];
      if (admin || Number(md.organizerId) === actor.id || pids.includes(actor.id)) {
        allowedMeetingIds.add(Number(md.id));
      }
    }

    const now = new Date();
    let items: Array<Record<string, any>> = itemsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((a) => allowedMeetingIds.has(Number(a.meetingId)))
      .map((a): Record<string, any> => {
        const due = a.dueDate ? toDate(a.dueDate) : null;
        const computedStatus =
          a.status !== 'COMPLETED' && due && due < now ? 'OVERDUE' : a.status;
        return { ...a, computedStatus };
      });

    if (query.meetingId) {
      items = items.filter((a) => Number(a.meetingId) === Number(query.meetingId));
    }
    if (query.assignedToId) {
      items = items.filter((a) => Number(a.assignedToId) === Number(query.assignedToId));
    }
    if (query.status && query.status !== 'ALL') {
      items = items.filter((a) => a.computedStatus === query.status || a.status === query.status);
    }

    return items;
  }

  async updateActionItem(
    actionItemId: string,
    dto: UpdateActionItemDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const ref = this.firebase.db.collection('meeting_action_items').doc(actionItemId);
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Action item not found');

    const existing = serializeDoc(snap.data()!);
    await assertMeetingAccess(this.firebase, Number(existing.meetingId), actor, {
      requireParticipantForPrivate: true,
    });

    const now = new Date();
    const updates: Record<string, unknown> = { updatedAt: now };
    if (dto.status !== undefined) updates.status = dto.status;
    if (dto.assignedToId !== undefined) updates.assignedToId = dto.assignedToId;
    if (dto.priority !== undefined) updates.priority = dto.priority;
    if (dto.dueDate !== undefined) {
      updates.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
      updates.deadline = dto.dueDate ? dto.dueDate.slice(0, 10) : 'Not Specified';
    }

    await ref.update(updates);

    // Keep linked task in sync
    if (existing.linkedTaskId) {
      const taskRef = this.firebase.db.collection('tasks').doc(String(existing.linkedTaskId));
      const taskUpdates: Record<string, unknown> = { updatedAt: now };
      if (dto.status !== undefined) {
        taskUpdates.status =
          dto.status === 'COMPLETED'
            ? TaskStatus.COMPLETED
            : dto.status === 'IN_PROGRESS'
            ? TaskStatus.IN_PROGRESS
            : TaskStatus.TODO;
        taskUpdates.completionDate = dto.status === 'COMPLETED' ? now : null;
      }
      if (dto.assignedToId !== undefined) taskUpdates.assignedToId = dto.assignedToId;
      if (dto.priority !== undefined) taskUpdates.priority = dto.priority;
      if (dto.dueDate !== undefined) taskUpdates.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
      await taskRef.update(taskUpdates).catch(() => undefined);
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_ACTION_ITEM_UPDATED',
      entityType: 'meeting_action_item',
      entityId: actionItemId,
      summary: `Updated action item "${String(existing.description).slice(0, 60)}"`,
      ipAddress: ip,
    });

    return serializeDoc((await ref.get()).data()!);
  }
}

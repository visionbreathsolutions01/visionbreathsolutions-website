import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { AccessToken } from 'livekit-server-sdk';
import * as path from 'path';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import {
  MeetingPrivacy,
  MeetingRecurrence,
  MeetingStatus,
  NotificationType,
  RecordingPreference,
} from '../common/types/domain.enums';
import { getIstNowParts } from '../common/utils/date.util';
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
  CancelMeetingDto,
  CreateMeetingDto,
  UpdateMeetingDto,
} from './dto/communication.dto';

const ALLOWED_RECORDING_MIME_TYPES = new Set([
  'video/webm',
  'audio/webm',
  'video/mp4',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
]);

@Injectable()
export class MeetingsService {
  private readonly logger = new Logger(MeetingsService.name);
  private readonly recordingsDir: string;
  private readonly maxRecordingBytes: number;

  constructor(
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly gateway: CommunicationGateway,
  ) {
    const baseDir = path.resolve(
      this.config.get<string>('UPLOAD_DIR') || './storage/documents',
    );
    this.recordingsDir = path.join(baseDir, 'recordings');
    this.maxRecordingBytes = Number(
      this.config.get('MAX_RECORDING_UPLOAD_BYTES') || 100 * 1024 * 1024,
    );
    fs.mkdirSync(this.recordingsDir, { recursive: true });
  }

  private hydrateMeeting(
    raw: Record<string, any>,
    userMap: Map<number, any>,
  ): Record<string, any> {
    const participantIds = Array.isArray(raw.participantIds)
      ? raw.participantIds.map(Number)
      : [];
    const participants = participantIds
      .map((pid) => userMap.get(pid))
      .filter(Boolean)
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        designation: u.designation,
      }));
    const organizer = userMap.get(Number(raw.organizerId)) || {
      id: Number(raw.organizerId),
      name: String(raw.organizerName || 'Organizer'),
      email: '',
      designation: '',
    };

    return {
      ...raw,
      id: Number(raw.id),
      organizer,
      participants,
      activeParticipants: this.gateway.getActiveMeetingParticipants(Number(raw.id)),
    };
  }

  async listMeetings(
    actor: AuthUser,
    query: { tab?: string; search?: string } = {},
  ) {
    const db = this.firebase.db;
    const [meetingsSnap, userMap] = await Promise.all([
      db.collection('meetings').orderBy('scheduledStart', 'desc').limit(300).get(),
      loadUserDirectoryMap(this.firebase),
    ]);

    const admin = isAdminUser(actor);
    const now = new Date();
    const { year, month, day } = getIstNowParts(now);
    const todayKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const istDateKey = (dt: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt);

    let items = meetingsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((m) => {
        if (admin) return true;
        if (m.privacy === MeetingPrivacy.TEAM_INTERNAL) return true;
        const pids = Array.isArray(m.participantIds) ? m.participantIds.map(Number) : [];
        return Number(m.organizerId) === actor.id || pids.includes(actor.id);
      })
      .map((m) => this.hydrateMeeting(m, userMap));

    const tab = (query.tab || 'all').toLowerCase();
    if (tab === 'upcoming') {
      items = items.filter(
        (m) =>
          m.meetingStatus === MeetingStatus.SCHEDULED &&
          toDate(m.scheduledEnd) >= now,
      );
    } else if (tab === 'today') {
      items = items.filter(
        (m) =>
          m.meetingStatus !== MeetingStatus.CANCELLED &&
          istDateKey(toDate(m.scheduledStart)) === todayKey,
      );
    } else if (tab === 'ongoing') {
      items = items.filter((m) => m.meetingStatus === MeetingStatus.ONGOING);
    } else if (tab === 'past') {
      items = items.filter(
        (m) =>
          m.meetingStatus === MeetingStatus.COMPLETED ||
          (m.meetingStatus === MeetingStatus.SCHEDULED && toDate(m.scheduledEnd) < now),
      );
    } else if (tab === 'mine') {
      items = items.filter((m) => Number(m.organizerId) === actor.id);
    } else if (tab === 'invited') {
      items = items.filter((m) => {
        const pids = Array.isArray(m.participantIds) ? m.participantIds.map(Number) : [];
        return pids.includes(actor.id) && Number(m.organizerId) !== actor.id;
      });
    } else if (tab === 'cancelled') {
      items = items.filter((m) => m.meetingStatus === MeetingStatus.CANCELLED);
    }

    if (query.search) {
      const needle = query.search.trim().toLowerCase();
      items = items.filter(
        (m) =>
          String(m.title || '').toLowerCase().includes(needle) ||
          String(m.meetingCode || '').toLowerCase().includes(needle) ||
          String(m.agenda || '').toLowerCase().includes(needle) ||
          String(m.organizer?.name || '').toLowerCase().includes(needle),
      );
    }

    return items;
  }

  async getMeeting(id: number, actor: AuthUser) {
    const { meeting } = await assertMeetingAccess(this.firebase, id, actor);
    const [userMap, attachmentsSnap, recordingsSnap] = await Promise.all([
      loadUserDirectoryMap(this.firebase),
      this.firebase.db
        .collection('communication_attachments')
        .where('meetingId', '==', id)
        .limit(100)
        .get(),
      this.firebase.db
        .collection('meeting_recordings')
        .where('meetingId', '==', id)
        .limit(50)
        .get(),
    ]);

    const hydrated = this.hydrateMeeting(meeting, userMap);
    const attachments = attachmentsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());
    const recordings = recordingsSnap.docs
      .map((d) => serializeDoc(d.data()))
      .filter((r) => !r.deletedAt)
      .sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());

    return { ...hydrated, attachments, recordings };
  }

  private addRecurrenceOffset(
    baseDate: Date,
    frequency: MeetingRecurrence,
    step: number,
    interval: number,
  ): Date {
    const next = new Date(baseDate.getTime());
    const delta = step * interval;
    if (frequency === MeetingRecurrence.DAILY) {
      next.setUTCDate(next.getUTCDate() + delta);
    } else if (frequency === MeetingRecurrence.WEEKLY) {
      next.setUTCDate(next.getUTCDate() + delta * 7);
    } else if (frequency === MeetingRecurrence.MONTHLY) {
      next.setUTCMonth(next.getUTCMonth() + delta);
    }
    return next;
  }

  async createMeeting(dto: CreateMeetingDto, actor: AuthUser, ip?: string) {
    const start = new Date(dto.scheduledStart);
    const end = new Date(dto.scheduledEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid meeting start or end timestamp');
    }
    if (end <= start) {
      throw new BadRequestException('Meeting end time must be after start time');
    }

    const userMap = await loadUserDirectoryMap(this.firebase);
    const participantIds = Array.from(
      new Set([actor.id, ...(dto.participantIds || []).map(Number)].filter((id) => id > 0)),
    );
    for (const pid of participantIds) {
      const u = userMap.get(pid);
      if (!u || !u.isActive) {
        throw new BadRequestException(`Participant user #${pid} is invalid or inactive`);
      }
    }

    const freq = dto.recurrence?.frequency || MeetingRecurrence.NONE;
    const interval = Math.max(1, Number(dto.recurrence?.interval || 1));
    const count = freq === MeetingRecurrence.NONE ? 1 : Math.min(12, Math.max(1, Number(dto.recurrence?.count || 4)));
    const seriesId = count > 1 ? randomUUID() : null;
    const durationMinutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
    const privacy = dto.privacy || MeetingPrivacy.PRIVATE;
    const recordingPreference = dto.recordingPreference || RecordingPreference.OPTIONAL_WITH_CONSENT;
    const recordingEnabled = recordingPreference !== RecordingPreference.DISABLED;
    const transcriptionEnabled = dto.transcriptionEnabled ?? recordingEnabled;
    const timeZone = dto.timeZone?.trim() || this.config.get<string>('APP_TIMEZONE') || 'Asia/Kolkata';

    const db = this.firebase.db;
    const createdMeetings: Array<Record<string, any>> = [];

    for (let i = 0; i < count; i++) {
      const occStart = i === 0 ? start : this.addRecurrenceOffset(start, freq, i, interval);
      const occEnd = i === 0 ? end : this.addRecurrenceOffset(end, freq, i, interval);

      const record = await this.firebase.runTransaction(async (tx) => {
        const id = await this.firebase.nextSequence('meetings', tx);
        const meetingCode = formatCode('VBS-MTG', id);
        const now = new Date();
        const meetingDoc = {
          id,
          meetingCode,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          agenda: dto.agenda?.trim() || null,
          organizerId: actor.id,
          organizerName: actor.name,
          participantIds,
          scheduledStart: occStart,
          scheduledEnd: occEnd,
          durationMinutes,
          timeZone,
          meetingStatus: MeetingStatus.SCHEDULED,
          privacy,
          roomId: `vbs-mtg-${id}-${randomUUID().slice(0, 8)}`,
          recurrence: {
            frequency: freq,
            interval,
            count,
            occurrenceIndex: i + 1,
            seriesId,
          },
          recordingPreference,
          recordingEnabled,
          transcriptionEnabled,
          recordingActive: false,
          recordingStartedAt: null,
          recordingStartedById: null,
          recordingStartedByName: null,
          consentRecords: {},
          attachmentIds: dto.attachmentIds || [],
          reminded15mAt: null,
          startedAt: null,
          endedAt: null,
          cancelledAt: null,
          cancelledById: null,
          cancelReason: null,
          createdAt: now,
          updatedAt: now,
        };

        tx.set(db.collection('meetings').doc(String(id)), meetingDoc);
        await this.audit.log(
          {
            userId: actor.id,
            userName: actor.name,
            action: 'MEETING_SCHEDULED',
            entityType: 'meeting',
            entityId: id,
            summary: `Scheduled meeting ${meetingCode} — ${meetingDoc.title}`,
            ipAddress: ip,
          },
          tx,
        );
        return meetingDoc;
      });

      createdMeetings.push(this.hydrateMeeting(record, userMap));
    }

    const primary = createdMeetings[0];
    const invitees = participantIds.filter((pid) => pid !== actor.id);
    const startFormatted = new Intl.DateTimeFormat('en-IN', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(start);

    await Promise.all(
      invitees.map((uid) =>
        this.notifications.notifyUser({
          userId: uid,
          type: NotificationType.MEETING_INVITE,
          title: `Meeting Invitation: ${primary.title}`,
          message: `${actor.name} invited you to ${primary.meetingCode} on ${startFormatted} (${timeZone})${count > 1 ? ` (${count} occurrences)` : ''}.`,
          entityType: 'meeting',
          entityId: primary.id,
        }),
      ),
    );

    this.gateway.emitToUsers(participantIds, 'meeting:list-updated', { meetingId: primary.id });
    return count === 1 ? primary : { primary, occurrences: createdMeetings };
  }

  async updateMeeting(id: number, dto: UpdateMeetingDto, actor: AuthUser, ip?: string) {
    const { ref, meeting } = await assertMeetingAccess(this.firebase, id, actor, {
      requireHostOrAdmin: true,
    });

    if (meeting.meetingStatus === MeetingStatus.CANCELLED) {
      throw new BadRequestException('Cancelled meetings cannot be edited');
    }

    const nextStart = dto.scheduledStart ? new Date(dto.scheduledStart) : toDate(meeting.scheduledStart);
    const nextEnd = dto.scheduledEnd ? new Date(dto.scheduledEnd) : toDate(meeting.scheduledEnd);
    if (nextEnd <= nextStart) {
      throw new BadRequestException('Meeting end time must be after start time');
    }

    const userMap = await loadUserDirectoryMap(this.firebase);
    let nextParticipants = Array.isArray(meeting.participantIds)
      ? meeting.participantIds.map(Number)
      : [];

    if (dto.participantIds) {
      nextParticipants = Array.from(
        new Set([Number(meeting.organizerId), ...dto.participantIds.map(Number)].filter((x) => x > 0)),
      );
      for (const pid of nextParticipants) {
        const u = userMap.get(pid);
        if (!u || !u.isActive) {
          throw new BadRequestException(`Participant user #${pid} is invalid or inactive`);
        }
      }
    }

    const updates: Record<string, unknown> = {
      scheduledStart: nextStart,
      scheduledEnd: nextEnd,
      durationMinutes: Math.max(1, Math.round((nextEnd.getTime() - nextStart.getTime()) / 60000)),
      participantIds: nextParticipants,
      updatedAt: new Date(),
    };

    if (dto.title !== undefined) updates.title = dto.title.trim();
    if (dto.description !== undefined) updates.description = dto.description.trim() || null;
    if (dto.agenda !== undefined) updates.agenda = dto.agenda.trim() || null;
    if (dto.timeZone !== undefined) updates.timeZone = dto.timeZone.trim();
    if (dto.privacy !== undefined) updates.privacy = dto.privacy;
    if (dto.recordingPreference !== undefined) {
      updates.recordingPreference = dto.recordingPreference;
      updates.recordingEnabled = dto.recordingPreference !== RecordingPreference.DISABLED;
    }
    if (dto.transcriptionEnabled !== undefined) {
      updates.transcriptionEnabled = dto.transcriptionEnabled;
    }

    await ref.update(updates);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_UPDATED',
      entityType: 'meeting',
      entityId: id,
      summary: `Updated meeting ${meeting.meetingCode} — ${updates.title || meeting.title}`,
      ipAddress: ip,
    });

    const notifyIds = nextParticipants.filter((pid) => pid !== actor.id);
    await Promise.all(
      notifyIds.map((uid) =>
        this.notifications.notifyUser({
          userId: uid,
          type: NotificationType.MEETING_UPDATED,
          title: `Meeting updated: ${String(updates.title || meeting.title)}`,
          message: `${actor.name} updated details for ${meeting.meetingCode}.`,
          entityType: 'meeting',
          entityId: id,
        }),
      ),
    );

    const updatedSnap = await ref.get();
    const hydrated = this.hydrateMeeting(serializeDoc(updatedSnap.data()!), userMap);
    this.gateway.emitToMeeting(id, 'meeting:updated', hydrated);
    this.gateway.emitToUsers(nextParticipants, 'meeting:list-updated', { meetingId: id });
    return hydrated;
  }

  async cancelMeeting(id: number, dto: CancelMeetingDto, actor: AuthUser, ip?: string) {
    const { ref, meeting, participantIds } = await assertMeetingAccess(
      this.firebase,
      id,
      actor,
      { requireHostOrAdmin: true },
    );

    if (meeting.meetingStatus === MeetingStatus.CANCELLED) {
      throw new BadRequestException('Meeting is already cancelled');
    }
    if (meeting.meetingStatus === MeetingStatus.COMPLETED) {
      throw new BadRequestException('Completed meetings cannot be cancelled');
    }

    const now = new Date();
    await ref.update({
      meetingStatus: MeetingStatus.CANCELLED,
      recordingActive: false,
      cancelledAt: now,
      cancelledById: actor.id,
      cancelReason: dto.reason?.trim() || null,
      updatedAt: now,
    });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_CANCELLED',
      entityType: 'meeting',
      entityId: id,
      summary: `Cancelled meeting ${meeting.meetingCode} — ${meeting.title}`,
      ipAddress: ip,
    });

    await Promise.all(
      participantIds
        .filter((pid) => pid !== actor.id)
        .map((uid) =>
          this.notifications.notifyUser({
            userId: uid,
            type: NotificationType.MEETING_CANCELLED,
            title: `Meeting cancelled: ${meeting.title}`,
            message: `${meeting.meetingCode} was cancelled by ${actor.name}${dto.reason ? ` (${dto.reason.trim()})` : ''}.`,
            entityType: 'meeting',
            entityId: id,
          }),
        ),
    );

    this.gateway.emitToMeeting(id, 'meeting:status', {
      meetingId: id,
      meetingStatus: MeetingStatus.CANCELLED,
    });
    this.gateway.emitToUsers(participantIds, 'meeting:list-updated', { meetingId: id });
    return { success: true };
  }

  async startMeeting(id: number, actor: AuthUser, ip?: string) {
    const { ref, meeting, participantIds } = await assertMeetingAccess(
      this.firebase,
      id,
      actor,
      { requireHostOrAdmin: true },
    );

    if (meeting.meetingStatus === MeetingStatus.CANCELLED) {
      throw new BadRequestException('Cancelled meetings cannot be started');
    }

    const now = new Date();
    if (meeting.meetingStatus !== MeetingStatus.ONGOING) {
      await ref.update({
        meetingStatus: MeetingStatus.ONGOING,
        startedAt: meeting.startedAt || now,
        updatedAt: now,
      });

      await this.audit.log({
        userId: actor.id,
        userName: actor.name,
        action: 'MEETING_STARTED',
        entityType: 'meeting',
        entityId: id,
        summary: `Started meeting ${meeting.meetingCode} — ${meeting.title}`,
        ipAddress: ip,
      });

      await Promise.all(
        participantIds
          .filter((pid) => pid !== actor.id)
          .map((uid) =>
            this.notifications.notifyUser({
              userId: uid,
              type: NotificationType.MEETING_STARTED,
              title: `Meeting started: ${meeting.title}`,
              message: `${actor.name} started ${meeting.meetingCode}. Click to join.`,
              entityType: 'meeting',
              entityId: id,
              dedupeKey: `mtg:started:${id}:u${uid}`,
            }),
          ),
      );

      this.gateway.emitToMeeting(id, 'meeting:status', {
        meetingId: id,
        meetingStatus: MeetingStatus.ONGOING,
      });
      this.gateway.emitToUsers(participantIds, 'meeting:list-updated', { meetingId: id });
    }

    return this.getMeeting(id, actor);
  }

  async endMeeting(id: number, actor: AuthUser, ip?: string) {
    const { ref, meeting, participantIds } = await assertMeetingAccess(
      this.firebase,
      id,
      actor,
      { requireHostOrAdmin: true },
    );

    const now = new Date();
    await ref.update({
      meetingStatus: MeetingStatus.COMPLETED,
      recordingActive: false,
      endedAt: now,
      updatedAt: now,
    });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_ENDED',
      entityType: 'meeting',
      entityId: id,
      summary: `Completed meeting ${meeting.meetingCode} — ${meeting.title}`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(id, 'meeting:status', {
      meetingId: id,
      meetingStatus: MeetingStatus.COMPLETED,
      recordingActive: false,
    });
    this.gateway.emitToUsers(participantIds, 'meeting:list-updated', { meetingId: id });
    return this.getMeeting(id, actor);
  }

  async issueJoinToken(id: number, actor: AuthUser, ip?: string) {
    const { ref, meeting } = await assertMeetingAccess(this.firebase, id, actor, {
      requireParticipantForPrivate: true,
    });

    if (meeting.meetingStatus === MeetingStatus.CANCELLED) {
      throw new BadRequestException('Cannot join a cancelled meeting');
    }

    const isHost = Number(meeting.organizerId) === actor.id || isAdminUser(actor);

    // Auto-transition SCHEDULED -> ONGOING when organizer starts/joins near meeting start
    if (meeting.meetingStatus === MeetingStatus.SCHEDULED && Number(meeting.organizerId) === actor.id) {
      await ref.update({
        meetingStatus: MeetingStatus.ONGOING,
        startedAt: meeting.startedAt || new Date(),
        updatedAt: new Date(),
      });
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_JOINED',
      entityType: 'meeting',
      entityId: id,
      summary: `${actor.name} requested room access for ${meeting.meetingCode}`,
      ipAddress: ip,
    });

    const lkUrl = this.config.get<string>('LIVEKIT_URL')?.trim();
    const lkKey = this.config.get<string>('LIVEKIT_API_KEY')?.trim();
    const lkSecret = this.config.get<string>('LIVEKIT_API_SECRET')?.trim();
    const hydratedMeeting = await this.getMeeting(id, actor);

    if (lkUrl && lkKey && lkSecret) {
      const ttlSeconds = 15 * 60;
      const at = new AccessToken(lkKey, lkSecret, {
        identity: `vbs-user-${actor.id}`,
        name: actor.name,
        ttl: ttlSeconds,
        metadata: JSON.stringify({
          userId: actor.id,
          designation: actor.designation,
          roleCode: actor.roleCode,
        }),
      });
      at.addGrant({
        roomJoin: true,
        room: String(meeting.roomId),
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        roomAdmin: isHost,
      });
      const token = await at.toJwt();
      return {
        mode: 'livekit' as const,
        livekitUrl: lkUrl,
        token,
        expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
        roomId: String(meeting.roomId),
        meeting: hydratedMeeting,
      };
    }

    return {
      mode: 'webrtc_mesh' as const,
      livekitUrl: null,
      token: null,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      roomId: String(meeting.roomId),
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      meeting: hydratedMeeting,
    };
  }

  async submitConsent(id: number, consented: boolean, actor: AuthUser, ip?: string) {
    const { ref, meeting } = await assertMeetingAccess(this.firebase, id, actor, {
      requireParticipantForPrivate: true,
    });

    const consentRecords = {
      ...(meeting.consentRecords || {}),
      [String(actor.id)]: {
        userId: actor.id,
        userName: actor.name,
        consented,
        updatedAt: new Date().toISOString(),
      },
    };

    const updates: Record<string, unknown> = {
      consentRecords,
      updatedAt: new Date(),
    };
    // If someone revokes consent while recording is active, pause/stop active recording immediately
    if (!consented && meeting.recordingActive) {
      updates.recordingActive = false;
    }

    await ref.update(updates);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: consented ? 'MEETING_RECORDING_CONSENT_GRANTED' : 'MEETING_RECORDING_CONSENT_DECLINED',
      entityType: 'meeting',
      entityId: id,
      summary: `${actor.name} ${consented ? 'granted' : 'declined'} recording/transcription consent for ${meeting.meetingCode}`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(id, 'meeting:consent-updated', {
      meetingId: id,
      consentRecords,
      recordingActive: !consented && meeting.recordingActive ? false : Boolean(meeting.recordingActive),
    });

    return { consentRecords, recordingActive: !consented && meeting.recordingActive ? false : Boolean(meeting.recordingActive) };
  }

  async startRecording(id: number, actor: AuthUser, ip?: string) {
    const { ref, meeting } = await assertMeetingAccess(this.firebase, id, actor, {
      requireHostOrAdmin: true,
    });

    if (meeting.recordingPreference === RecordingPreference.DISABLED) {
      throw new BadRequestException('Recording is disabled for this meeting');
    }

    const consents = (meeting.consentRecords || {}) as Record<
      string,
      { consented: boolean; userName: string }
    >;

    if (!consents[String(actor.id)]?.consented) {
      throw new BadRequestException('You must grant recording consent before starting recording');
    }

    const activeParticipants = this.gateway.getActiveMeetingParticipants(id);
    for (const ap of activeParticipants) {
      const rec = consents[String(ap.userId)];
      if (rec && rec.consented === false) {
        throw new BadRequestException(
          `${ap.name} declined recording consent. Recording cannot start without consent.`,
        );
      }
      if (!rec) {
        throw new BadRequestException(
          `Waiting for recording consent from ${ap.name} before starting recording.`,
        );
      }
    }

    const now = new Date();
    await ref.update({
      recordingActive: true,
      recordingStartedAt: now,
      recordingStartedById: actor.id,
      recordingStartedByName: actor.name,
      updatedAt: now,
    });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_RECORDING_STARTED',
      entityType: 'meeting',
      entityId: id,
      summary: `Started recording for ${meeting.meetingCode} with participant consent`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(id, 'meeting:recording', {
      meetingId: id,
      recordingActive: true,
      recordingStartedAt: now.toISOString(),
      recordingStartedByName: actor.name,
    });

    return { recordingActive: true, recordingStartedAt: now };
  }

  async stopRecording(id: number, actor: AuthUser, ip?: string) {
    const { ref, meeting } = await assertMeetingAccess(this.firebase, id, actor, {
      requireParticipantForPrivate: true,
    });

    const isHost = Number(meeting.organizerId) === actor.id || isAdminUser(actor);
    if (!isHost && Number(meeting.recordingStartedById) !== actor.id) {
      throw new ForbiddenException('Only the host, Super Admin, or recording initiator can stop recording');
    }

    await ref.update({
      recordingActive: false,
      updatedAt: new Date(),
    });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_RECORDING_STOPPED',
      entityType: 'meeting',
      entityId: id,
      summary: `Stopped recording for ${meeting.meetingCode}`,
      ipAddress: ip,
    });

    this.gateway.emitToMeeting(id, 'meeting:recording', {
      meetingId: id,
      recordingActive: false,
    });

    return { recordingActive: false };
  }

  async saveRecordingUpload(
    meetingId: number,
    file: Express.Multer.File,
    durationSeconds: number | undefined,
    actor: AuthUser,
    ip?: string,
  ) {
    if (!file) throw new BadRequestException('Recording media file is required');
    if (file.size > this.maxRecordingBytes) {
      throw new BadRequestException(
        `Recording exceeds maximum allowed size (${Math.round(this.maxRecordingBytes / (1024 * 1024))}MB)`,
      );
    }

    const cleanMime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_RECORDING_MIME_TYPES.has(cleanMime)) {
      throw new BadRequestException(`Unsupported recording media type: ${file.mimetype}`);
    }

    const { meeting } = await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });

    if (meeting.recordingPreference === RecordingPreference.DISABLED) {
      throw new BadRequestException('Recording is disabled for this meeting');
    }
    const consents = (meeting.consentRecords || {}) as Record<string, { consented: boolean }>;
    if (!consents[String(actor.id)]?.consented) {
      throw new ForbiddenException('Explicit participant consent is required to archive meeting recordings');
    }

    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.webm';
    const storageKey = `rec-${meetingId}-${randomUUID()}${ext}`;
    const fullPath = path.join(this.recordingsDir, storageKey);
    await fs.promises.writeFile(fullPath, file.buffer);

    const id = randomUUID();
    const now = new Date();
    const retentionDays = 90;
    const expiresAt = new Date(now.getTime() + retentionDays * 86400000);

    const record = {
      id,
      meetingId,
      originalName: file.originalname.slice(0, 250),
      storageKey,
      mimeType: cleanMime,
      sizeBytes: file.size,
      durationSeconds: durationSeconds ? Number(durationSeconds) : null,
      uploadedById: actor.id,
      uploadedByName: actor.name,
      consentSnapshot: consents,
      retentionDays,
      expiresAt,
      deletedAt: null,
      createdAt: now,
    };

    try {
      await this.firebase.db.collection('meeting_recordings').doc(id).set(record);
      await this.audit.log({
        userId: actor.id,
        userName: actor.name,
        action: 'MEETING_RECORDING_ARCHIVED',
        entityType: 'meeting',
        entityId: meetingId,
        summary: `Archived encrypted/private recording for ${meeting.meetingCode}`,
        ipAddress: ip,
      });
      return record;
    } catch (err) {
      await fs.promises.unlink(fullPath).catch(() => undefined);
      throw err;
    }
  }

  async getRecordingStream(
    meetingId: number,
    recordingId: string,
    actor: AuthUser,
    ip?: string,
  ) {
    await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireParticipantForPrivate: true,
    });

    const snap = await this.firebase.db.collection('meeting_recordings').doc(recordingId).get();
    if (!snap.exists) throw new NotFoundException('Recording not found');

    const rec = serializeDoc(snap.data()!);
    if (Number(rec.meetingId) !== meetingId || rec.deletedAt) {
      throw new NotFoundException('Recording not found for this meeting');
    }

    const fullPath = path.join(this.recordingsDir, path.basename(String(rec.storageKey)));
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Recording file missing from storage');
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_RECORDING_ACCESSED',
      entityType: 'recording',
      entityId: recordingId,
      summary: `Accessed recording for meeting #${meetingId}`,
      ipAddress: ip,
    });

    return {
      meta: {
        originalName: String(rec.originalName),
        mimeType: String(rec.mimeType),
      },
      stream: fs.createReadStream(fullPath),
    };
  }

  async deleteRecording(
    meetingId: number,
    recordingId: string,
    actor: AuthUser,
    ip?: string,
  ) {
    await assertMeetingAccess(this.firebase, meetingId, actor, {
      requireHostOrAdmin: true,
    });

    const ref = this.firebase.db.collection('meeting_recordings').doc(recordingId);
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Recording not found');

    const rec = snap.data()!;
    if (Number(rec.meetingId) !== meetingId) {
      throw new NotFoundException('Recording not found for this meeting');
    }

    const fullPath = path.join(this.recordingsDir, path.basename(String(rec.storageKey)));
    await fs.promises.unlink(fullPath).catch(() => undefined);
    await ref.update({ deletedAt: new Date(), deletedById: actor.id });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'MEETING_RECORDING_DELETED',
      entityType: 'recording',
      entityId: recordingId,
      summary: `Deleted recording ${recordingId} for meeting #${meetingId}`,
      ipAddress: ip,
    });

    return { success: true };
  }

  getRecordingsDir(): string {
    return this.recordingsDir;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async sendUpcomingMeetingReminders() {
    try {
      const db = this.firebase.db;
      const now = new Date();
      const windowEnd = new Date(now.getTime() + 15 * 60 * 1000);

      const snap = await db
        .collection('meetings')
        .where('meetingStatus', '==', MeetingStatus.SCHEDULED)
        .limit(100)
        .get();

      for (const doc of snap.docs) {
        const m = serializeDoc(doc.data());
        if (m.reminded15mAt) continue;
        const start = toDate(m.scheduledStart);
        if (start >= now && start <= windowEnd) {
          await doc.ref.update({ reminded15mAt: now });
          const pids = Array.isArray(m.participantIds) ? m.participantIds.map(Number) : [];
          await Promise.all(
            pids.map((uid) =>
              this.notifications.notifyUser({
                userId: uid,
                type: NotificationType.MEETING_REMINDER,
                title: `Meeting starting soon: ${m.title}`,
                message: `${m.meetingCode} starts within 15 minutes.`,
                entityType: 'meeting',
                entityId: Number(m.id),
                dedupeKey: `mtg:15m:${m.id}:u${uid}`,
              }),
            ),
          );
        }
      }
    } catch (err) {
      this.logger.warn(`Meeting reminder check skipped: ${(err as Error).message}`);
    }
  }
}

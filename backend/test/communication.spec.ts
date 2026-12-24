jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(() => ({})),
  cert: jest.fn(),
  applicationDefault: jest.fn(),
}));
jest.mock('firebase-admin/auth', () => ({
  getAuth: jest.fn(() => ({})),
}));
jest.mock('firebase-admin/firestore', () => ({
  getFirestore: jest.fn(() => ({})),
  Timestamp: class MockTimestamp {},
  FieldValue: { arrayUnion: jest.fn((v) => v) },
}));

const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
    files: { upload: jest.fn() },
  })),
}));

import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditLogsService } from '../src/audit-logs/audit-logs.service';
import { AuthUser } from '../src/common/decorators/current-user.decorator';
import { FirebaseService } from '../src/common/firebase/firebase.service';
import {
  ConversationType,
  MeetingPrivacy,
  MeetingStatus,
  MomApprovalStatus,
  RecordingPreference,
  TaskPriority,
} from '../src/common/types/domain.enums';
import { AiMomService } from '../src/communication/ai-mom.service';
import { ChatService } from '../src/communication/chat.service';
import { CommunicationGateway } from '../src/communication/communication.gateway';
import { MeetingsService } from '../src/communication/meetings.service';
import { NotificationsService } from '../src/notifications/notifications.service';

const actorAdmin: AuthUser = {
  id: 1,
  firebaseUid: 'uid-admin',
  name: 'Mangalapudi Joy Nicholas',
  email: 'joynicholas@visionbreathsolutions.com',
  designation: 'Managing Director',
  roleId: 1,
  roleCode: 'SUPER_ADMIN',
  roleName: 'Super Admin',
  permissions: ['communication.use', 'meetings.schedule', 'meetings.manage_all', 'mom.approve'],
  sessionId: 'uid-admin:1',
};

const actorManagerA: AuthUser = {
  id: 2,
  firebaseUid: 'uid-mgr-a',
  name: 'Delivery Partner',
  email: 'partner@visionbreathsolutions.com',
  designation: 'Business Partner — Delivery',
  roleId: 2,
  roleCode: 'PARTNER_DELIVERY',
  roleName: 'Business Partner — Delivery',
  permissions: ['communication.use', 'meetings.schedule'],
  sessionId: 'uid-mgr-a:1',
};

const actorManagerB: AuthUser = {
  id: 3,
  firebaseUid: 'uid-mgr-b',
  name: 'Finance Partner',
  email: 'partner.finance@visionbreathsolutions.com',
  designation: 'Business Partner — Finance',
  roleId: 3,
  roleCode: 'PARTNER_FINANCE',
  roleName: 'Business Partner — Finance',
  permissions: ['communication.use', 'meetings.schedule'],
  sessionId: 'uid-mgr-b:1',
};

function makeSnap(exists: boolean, data: Record<string, any> = {}, id = '1') {
  return {
    exists,
    id: String(data.id ?? id),
    data: () => data,
  };
}

describe('VBS Internal Communication, Meetings, Consent & AI MOM', () => {
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'UPLOAD_DIR') return './storage/test-comm-uploads';
      if (key === 'APP_TIMEZONE') return 'Asia/Kolkata';
      if (key === 'GEMINI_API_KEY') return 'test-gemini-key';
      if (key === 'GEMINI_MODEL') return 'gemini-2.5-flash';
      return undefined;
    }),
  } as unknown as ConfigService;

  const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
  const notifications = {
    notifyUser: jest.fn().mockResolvedValue({}),
    notifyUsersWithPermission: jest.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;
  const gateway = {
    emitToUser: jest.fn(),
    emitToUsers: jest.fn(),
    emitToConversation: jest.fn(),
    emitToMeeting: jest.fn(),
    getActiveMeetingParticipants: jest.fn(() => []),
  } as unknown as CommunicationGateway;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('ChatService — Membership, Messaging & Attachment Controls', () => {
    it('blocks non-participants from reading conversation messages', async () => {
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                makeSnap(true, {
                  id: 'conv-1',
                  type: ConversationType.DIRECT,
                  participantIds: [1, 2],
                }),
              ),
            })),
          })),
        },
      } as unknown as FirebaseService;

      const chat = new ChatService(firebase, config, audit, notifications, gateway);
      await expect(chat.getMessages('conv-1', actorManagerB)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('creates group conversation and notifies invited members', async () => {
      const setMock = jest.fn().mockResolvedValue(undefined);
      const userDocs = [
        makeSnap(true, { id: 1, name: actorAdmin.name, email: actorAdmin.email, designation: 'MD', roleId: 1, roleCode: 'SUPER_ADMIN', isActive: true }, '1'),
        makeSnap(true, { id: 2, name: actorManagerA.name, email: actorManagerA.email, designation: 'Delivery', roleId: 2, roleCode: 'PARTNER_DELIVERY', isActive: true }, '2'),
        makeSnap(true, { id: 3, name: actorManagerB.name, email: actorManagerB.email, designation: 'Finance', roleId: 3, roleCode: 'PARTNER_FINANCE', isActive: true }, '3'),
      ];

      const firebase = {
        db: {
          collection: jest.fn((name: string) => {
            if (name === 'users') {
              return { limit: jest.fn(() => ({ get: jest.fn().mockResolvedValue({ docs: userDocs }) })) };
            }
            return { doc: jest.fn(() => ({ set: setMock })) };
          }),
        },
      } as unknown as FirebaseService;

      const chat = new ChatService(firebase, config, audit, notifications, gateway);
      const conv = await chat.createConversation(
        { type: ConversationType.GROUP, name: 'Leadership Sync', participantIds: [2, 3] },
        actorAdmin,
      );

      expect(conv.type).toBe(ConversationType.GROUP);
      expect(conv.participantIds).toEqual([1, 2, 3]);
      expect(setMock).toHaveBeenCalled();
      expect(notifications.notifyUser).toHaveBeenCalledTimes(2);
      expect(gateway.emitToUsers).toHaveBeenCalledWith([1, 2, 3], 'chat:conversation', expect.any(Object));
    });

    it('rejects unsupported file extensions and oversized uploads', async () => {
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                makeSnap(true, { id: 'conv-1', participantIds: [1, 2] }),
              ),
            })),
          })),
        },
      } as unknown as FirebaseService;

      const chat = new ChatService(firebase, config, audit, notifications, gateway);
      await expect(
        chat.uploadAttachment(
          'CONVERSATION',
          'conv-1',
          {
            originalname: 'payload.exe',
            mimetype: 'application/x-msdownload',
            size: 1024,
            buffer: Buffer.from('MZ'),
          } as Express.Multer.File,
          actorManagerA,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('MeetingsService — Scheduling Permissions, Privacy & Recording Consent', () => {
    it('allows Manager (non-Admin) to schedule a meeting and notifies invitees', async () => {
      const userDocs = [
        makeSnap(true, { id: 1, name: actorAdmin.name, email: actorAdmin.email, designation: 'MD', roleId: 1, roleCode: 'SUPER_ADMIN', isActive: true }, '1'),
        makeSnap(true, { id: 2, name: actorManagerA.name, email: actorManagerA.email, designation: 'Delivery', roleId: 2, roleCode: 'PARTNER_DELIVERY', isActive: true }, '2'),
      ];
      const txSets: Array<Record<string, unknown>> = [];
      const tx = {
        set: jest.fn((_ref: unknown, data: Record<string, unknown>) => txSets.push(data)),
      };

      const firebase = {
        db: {
          collection: jest.fn((name: string) => {
            if (name === 'users') {
              return { limit: jest.fn(() => ({ get: jest.fn().mockResolvedValue({ docs: userDocs }) })) };
            }
            return { doc: jest.fn(() => ({})) };
          }),
        },
        nextSequence: jest.fn().mockResolvedValue(10),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;

      const meetings = new MeetingsService(firebase, config, audit, notifications, gateway);
      const res = await meetings.createMeeting(
        {
          title: 'Sprint Planning',
          agenda: 'Q4 roadmap',
          scheduledStart: '2026-12-20T10:00:00.000Z',
          scheduledEnd: '2026-12-20T11:00:00.000Z',
          participantIds: [1, 2],
          privacy: MeetingPrivacy.PRIVATE,
        },
        actorManagerA,
      );

      expect(res.meetingCode).toBe('VBS-MTG-010');
      expect(res.organizer.id).toBe(actorManagerA.id);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
    });

    it('blocks unauthorized users from joining a private meeting', async () => {
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                makeSnap(true, {
                  id: 10,
                  meetingCode: 'VBS-MTG-010',
                  organizerId: 2,
                  participantIds: [1, 2],
                  privacy: MeetingPrivacy.PRIVATE,
                  meetingStatus: MeetingStatus.SCHEDULED,
                }),
              ),
            })),
          })),
        },
      } as unknown as FirebaseService;

      const meetings = new MeetingsService(firebase, config, audit, notifications, gateway);
      await expect(meetings.issueJoinToken(10, actorManagerB)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks recording start when an active participant has not consented', async () => {
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                makeSnap(true, {
                  id: 10,
                  meetingCode: 'VBS-MTG-010',
                  organizerId: 2,
                  participantIds: [2, 3],
                  privacy: MeetingPrivacy.PRIVATE,
                  recordingPreference: RecordingPreference.OPTIONAL_WITH_CONSENT,
                  consentRecords: { '2': { userId: 2, consented: true } },
                }),
              ),
            })),
          })),
        },
      } as unknown as FirebaseService;

      (gateway.getActiveMeetingParticipants as jest.Mock).mockReturnValueOnce([
        { userId: 2, name: actorManagerA.name, designation: 'Delivery', joinedAt: '' },
        { userId: 3, name: actorManagerB.name, designation: 'Finance', joinedAt: '' },
      ]);

      const meetings = new MeetingsService(firebase, config, audit, notifications, gateway);
      await expect(meetings.startRecording(10, actorManagerA)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('prevents Manager from cancelling another organizer meeting while Admin can', async () => {
      const meetingDoc = makeSnap(true, {
        id: 11,
        meetingCode: 'VBS-MTG-011',
        organizerId: 2,
        participantIds: [2, 3],
        meetingStatus: MeetingStatus.SCHEDULED,
      });
      const updateMock = jest.fn().mockResolvedValue(undefined);
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(meetingDoc),
              update: updateMock,
            })),
          })),
        },
      } as unknown as FirebaseService;

      const meetings = new MeetingsService(firebase, config, audit, notifications, gateway);
      await expect(meetings.cancelMeeting(11, {}, actorManagerB)).rejects.toThrow(
        ForbiddenException,
      );
      const adminCancel = await meetings.cancelMeeting(11, { reason: 'Rescheduled' }, actorAdmin);
      expect(adminCancel.success).toBe(true);
      expect(updateMock).toHaveBeenCalled();
    });
  });

  describe('AiMomService — Gemini MOM Generation, Admin Approval & PDF Export', () => {
    it('generates structured MOM draft in PENDING_REVIEW and enforces Admin-only approval', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          summary: 'Team reviewed Q4 deliverables.',
          discussionPoints: ['API hardening timeline'],
          decisions: [{ text: 'Launch portal module on Monday', status: 'DECIDED' }],
          actionItems: [
            {
              description: 'Finalize deployment checklist',
              assignedToName: 'Delivery Partner',
              deadline: '2026-12-22',
              priority: TaskPriority.HIGH,
            },
          ],
          unresolvedIssues: ['Pending DNS confirmation'],
          nextMeeting: { suggestedDate: 'Not Specified', followUpAgenda: 'Post-launch check' },
          aiWarnings: [],
        }),
      });

      const momStore = new Map<string, Record<string, any>>();
      const userDocs = [
        makeSnap(true, { id: 1, name: actorAdmin.name, email: actorAdmin.email, designation: 'MD', roleId: 1, roleCode: 'SUPER_ADMIN', isActive: true }, '1'),
        makeSnap(true, { id: 2, name: actorManagerA.name, email: actorManagerA.email, designation: 'Delivery', roleId: 2, roleCode: 'PARTNER_DELIVERY', isActive: true }, '2'),
      ];
      const meetingSnap = makeSnap(true, {
        id: 12,
        meetingCode: 'VBS-MTG-012',
        title: 'Q4 Review',
        organizerId: 2,
        organizerName: actorManagerA.name,
        participantIds: [1, 2],
        privacy: MeetingPrivacy.PRIVATE,
        transcriptionEnabled: true,
        scheduledStart: new Date('2026-12-18T10:00:00Z'),
        scheduledEnd: new Date('2026-12-18T11:00:00Z'),
        timeZone: 'Asia/Kolkata',
      });
      const transcriptSnap = makeSnap(true, {
        id: 'tr-1',
        meetingId: 12,
        fullText: '[00:05] Delivery Partner: We will launch portal module on Monday.',
        createdAt: new Date(),
      }, 'tr-1');

      const firebase = {
        db: {
          collection: jest.fn((name: string) => {
            if (name === 'users') {
              return { limit: jest.fn(() => ({ get: jest.fn().mockResolvedValue({ docs: userDocs }) })) };
            }
            if (name === 'meetings') {
              return { doc: jest.fn(() => ({ get: jest.fn().mockResolvedValue(meetingSnap) })) };
            }
            if (name === 'meeting_transcripts') {
              return {
                where: jest.fn(() => ({
                  limit: jest.fn(() => ({ get: jest.fn().mockResolvedValue({ docs: [transcriptSnap] }) })),
                })),
              };
            }
            if (name === 'meeting_minutes') {
              return {
                where: jest.fn(() => ({
                  limit: jest.fn(() => ({ get: jest.fn().mockResolvedValue({ size: momStore.size, docs: [] }) })),
                })),
                doc: jest.fn((id: string) => ({
                  set: jest.fn(async (data: Record<string, any>) => {
                    momStore.set(id, data);
                  }),
                  get: jest.fn(async () =>
                    momStore.has(id) ? makeSnap(true, momStore.get(id)!, id) : makeSnap(false),
                  ),
                  update: jest.fn(async (upd: Record<string, any>) => {
                    momStore.set(id, { ...(momStore.get(id) || {}), ...upd });
                  }),
                })),
              };
            }
            if (name === 'tasks' || name === 'meeting_action_items') {
              return {
                doc: jest.fn(() => ({
                  set: jest.fn().mockResolvedValue(undefined),
                })),
              };
            }
            return { doc: jest.fn(() => ({ set: jest.fn() })) };
          }),
        },
        nextSequence: jest.fn().mockResolvedValue(55),
        runTransaction: jest.fn(async (fn: (tx: { set: jest.Mock }) => unknown) =>
          fn({ set: jest.fn() }),
        ),
      } as unknown as FirebaseService;

      const meetingsSvc = new MeetingsService(firebase, config, audit, notifications, gateway);
      const aiMom = new AiMomService(firebase, config, audit, notifications, gateway, meetingsSvc);

      const generated = await aiMom.generateMom(12, {}, actorManagerA);
      expect(generated.approvalStatus).toBe(MomApprovalStatus.PENDING_REVIEW);
      expect(generated.actionItems[0].assignedToId).toBe(2);

      // Manager cannot approve or publish MOM
      await expect(
        aiMom.reviewMom(12, generated.id, { approvalStatus: MomApprovalStatus.APPROVED }, actorManagerA),
      ).rejects.toThrow(ForbiddenException);

      // Manager cannot export unapproved MOM PDF
      await expect(aiMom.exportMomPdf(12, generated.id, actorManagerA)).rejects.toThrow(
        ForbiddenException,
      );

      // Admin approves & publishes MOM
      const published = await aiMom.reviewMom(
        12,
        generated.id,
        { approvalStatus: MomApprovalStatus.PUBLISHED },
        actorAdmin,
      );
      expect(published.approvalStatus).toBe(MomApprovalStatus.PUBLISHED);
      expect(published.actionItems[0].linkedTaskId).toBe(55);

      // Participant can now export official PDF
      const pdf = await aiMom.exportMomPdf(12, generated.id, actorManagerA);
      expect(pdf.filename).toBe('VBS-MTG-012-MOM-v1.pdf');
      expect(pdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    });
  });
});

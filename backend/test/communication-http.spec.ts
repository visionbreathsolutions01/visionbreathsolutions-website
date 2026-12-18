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
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: {
      generateContent: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          summary: 'Verified sprint goals.',
          discussionPoints: ['Reviewed mobile UI'],
          decisions: [{ text: 'Proceed with rollout', status: 'DECIDED' }],
          actionItems: [
            {
              description: 'Publish release notes',
              assignedToName: 'Delivery Partner',
              deadline: '2026-12-25',
              priority: 'HIGH',
            },
          ],
          unresolvedIssues: [],
          nextMeeting: { suggestedDate: 'Not Specified', followUpAgenda: 'Not Specified' },
          aiWarnings: [],
        }),
      }),
    },
    files: { upload: jest.fn() },
  })),
}));

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as http from 'http';
import { TokenVerifier } from 'livekit-server-sdk';
import { Duplex } from 'stream';
import { AuditLogsService } from '../src/audit-logs/audit-logs.service';
import { FirebaseService } from '../src/common/firebase/firebase.service';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { SESSION_COOKIE_NAME, SessionAuthGuard } from '../src/common/guards/session-auth.guard';
import { AiMomService } from '../src/communication/ai-mom.service';
import { ChatService } from '../src/communication/chat.service';
import { CommunicationController } from '../src/communication/communication.controller';
import { CommunicationGateway } from '../src/communication/communication.gateway';
import { MeetingsService } from '../src/communication/meetings.service';
import { NotificationsService } from '../src/notifications/notifications.service';

function createInMemoryFirestore() {
  const tables = new Map<string, Map<string, Record<string, any>>>();
  const counters = new Map<string, number>();

  const ensureTable = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name)!;
  };

  // Seed 3 users + roles + permissions
  const users = ensureTable('users');
  users.set('1', {
    id: 1,
    firebaseUid: 'uid-admin',
    name: 'Mangalapudi Joy Nicholas',
    email: 'joynicholas@visionbreathsolutions.com',
    designation: 'Managing Director',
    roleId: 1,
    roleCode: 'SUPER_ADMIN',
    isActive: true,
  });
  users.set('2', {
    id: 2,
    firebaseUid: 'uid-mgr',
    name: 'Delivery Partner',
    email: 'partner@visionbreathsolutions.com',
    designation: 'Business Partner — Delivery',
    roleId: 2,
    roleCode: 'PARTNER_DELIVERY',
    isActive: true,
  });
  users.set('3', {
    id: 3,
    firebaseUid: 'uid-fin',
    name: 'Finance Partner',
    email: 'partner.finance@visionbreathsolutions.com',
    designation: 'Business Partner — Finance',
    roleId: 3,
    roleCode: 'PARTNER_FINANCE',
    isActive: true,
  });

  const userUids = ensureTable('user_uids');
  userUids.set('uid-admin', { userId: 1 });
  userUids.set('uid-mgr', { userId: 2 });
  userUids.set('uid-fin', { userId: 3 });

  const roles = ensureTable('roles');
  roles.set('1', {
    id: 1,
    code: 'SUPER_ADMIN',
    name: 'Super Admin',
    permissionCodes: ['communication.use', 'meetings.schedule', 'meetings.manage_all', 'mom.approve'],
  });
  roles.set('2', {
    id: 2,
    code: 'PARTNER_DELIVERY',
    name: 'Delivery Partner',
    permissionCodes: ['communication.use', 'meetings.schedule'],
  });
  roles.set('3', {
    id: 3,
    code: 'PARTNER_FINANCE',
    name: 'Finance Partner',
    permissionCodes: ['communication.use', 'meetings.schedule'],
  });

  const makeDocRef = (colName: string, docId: string) => {
    const col = ensureTable(colName);
    return {
      id: docId,
      get: async () => ({
        exists: col.has(docId),
        id: docId,
        data: () => col.get(docId),
      }),
      set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
        const prev = opts?.merge ? col.get(docId) || {} : {};
        col.set(docId, { ...prev, ...data });
      },
      update: async (updates: Record<string, any>) => {
        const prev = col.get(docId) || {};
        col.set(docId, { ...prev, ...updates });
      },
      collection: (sub: string) => makeCollection(`${colName}/${docId}/${sub}`),
    };
  };

  const makeQuery = (colName: string, filters: Array<(d: Record<string, any>) => boolean> = [], max = 500) => {
    const api = {
      where: (field: string, op: string, val: unknown) => {
        const nextFilters = [
          ...filters,
          (doc: Record<string, any>) => {
            if (op === '==') return doc[field] === val;
            if (op === 'array-contains') return Array.isArray(doc[field]) && doc[field].includes(val);
            return true;
          },
        ];
        return makeQuery(colName, nextFilters, max);
      },
      orderBy: () => makeQuery(colName, filters, max),
      limit: (n: number) => makeQuery(colName, filters, n),
      startAfter: () => makeQuery(colName, filters, max),
      get: async () => {
        const col = ensureTable(colName);
        const docs = Array.from(col.entries())
          .filter(([, data]) => filters.every((f) => f(data)))
          .slice(0, max)
          .map(([id, data]) => ({ id, exists: true, data: () => data, ref: makeDocRef(colName, id) }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
    return api;
  };

  const makeCollection = (colName: string) => {
    const q = makeQuery(colName);
    return {
      ...q,
      doc: (id?: string) => makeDocRef(colName, id || `auto-${Math.random().toString(36).slice(2)}`),
    };
  };

  const db = {
    collection: (name: string) => makeCollection(name),
    batch: () => {
      const ops: Array<() => Promise<void>> = [];
      return {
        set: (ref: { set: (d: any) => Promise<void> }, data: any) => ops.push(() => ref.set(data)),
        update: (ref: { update: (d: any) => Promise<void> }, data: any) => ops.push(() => ref.update(data)),
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
  };

  return {
    db,
    auth: {
      verifySessionCookie: jest.fn(async (cookie: string) => {
        if (cookie === 'cookie-admin') return { uid: 'uid-admin', auth_time: 1 };
        if (cookie === 'cookie-mgr') return { uid: 'uid-mgr', auth_time: 1 };
        if (cookie === 'cookie-fin') return { uid: 'uid-fin', auth_time: 1 };
        throw new Error('Invalid cookie');
      }),
    },
    nextSequence: jest.fn(async (key: string) => {
      const next = (counters.get(key) || 0) + 1;
      counters.set(key, next);
      return next;
    }),
    runTransaction: jest.fn(async (fn: (tx: any) => unknown) => {
      const tx = {
        get: (ref: { get: () => Promise<any> }) => ref.get(),
        set: (ref: { set: (d: any) => Promise<void> }, d: any) => ref.set(d),
        update: (ref: { update: (d: any) => Promise<void> }, d: any) => ref.update(d),
      };
      return fn(tx);
    }),
  } as unknown as FirebaseService;
}

class MockSocket extends Duplex {
  public remoteAddress = '127.0.0.1';
  _read() {}
  _write(_chunk: unknown, _encoding: BufferEncoding, cb: () => void) {
    cb();
  }
}

async function invokeHttp(
  app: INestApplication,
  opts: {
    method: string;
    url: string;
    cookie?: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<{ status: number; headers: Record<string, string>; body: any; rawBody: Buffer }> {
  const expressApp = app.getHttpAdapter().getInstance();
  const payload = opts.body !== undefined ? Buffer.from(JSON.stringify(opts.body)) : null;
  const socket = new MockSocket();
  const req = new http.IncomingMessage(socket as any);
  req.method = opts.method.toUpperCase();
  req.url = opts.url;
  req.headers = {
    host: 'localhost:4000',
    ...(opts.cookie ? { cookie: opts.cookie } : {}),
    ...(payload
      ? {
          'content-type': 'application/json',
          'content-length': String(payload.length),
        }
      : {}),
    ...(opts.headers || {}),
  };

  if (payload) {
    req.push(payload);
  }
  req.push(null);

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const res = new http.ServerResponse(req);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: any, ...args: any[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return origWrite(chunk, ...args);
    }) as any;

    res.end = ((chunk?: any, ...args: any[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const rawBody = Buffer.concat(chunks);
      const outHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
      }
      let parsedBody: any = rawBody;
      if ((outHeaders['content-type'] || '').includes('application/json')) {
        try {
          parsedBody = JSON.parse(rawBody.toString('utf8'));
        } catch {
          parsedBody = rawBody.toString('utf8');
        }
      }
      resolve({
        status: res.statusCode,
        headers: outHeaders,
        body: parsedBody,
        rawBody,
      });
      return origEnd(chunk, ...args);
    }) as any;

    res.on('error', reject);
    expressApp(req, res);
  });
}

describe('Communication & Meetings HTTP + Security + LiveKit Token Integration', () => {
  let app: INestApplication;
  let gateway: CommunicationGateway;

  beforeAll(async () => {
    const firebaseMock = createInMemoryFirestore();
    const configMock = {
      get: jest.fn((key: string) => {
        const map: Record<string, string> = {
          CORS_ORIGINS: 'http://localhost:3000',
          APP_TIMEZONE: 'Asia/Kolkata',
          UPLOAD_DIR: './storage/test-http-uploads',
          LIVEKIT_URL: 'wss://livekit.visionbreathsolutions.test',
          LIVEKIT_API_KEY: 'devkey-vbs-test-123456',
          LIVEKIT_API_SECRET: 'devsecret-vbs-test-1234567890abcdef',
          GEMINI_API_KEY: 'test-gemini-key',
          GEMINI_MODEL: 'gemini-2.5-flash',
        };
        return map[key];
      }),
    } as unknown as ConfigService;

    const moduleRef = await Test.createTestingModule({
      controllers: [CommunicationController],
      providers: [
        Reflector,
        { provide: FirebaseService, useValue: firebaseMock },
        { provide: ConfigService, useValue: configMock },
        AuditLogsService,
        NotificationsService,
        SessionAuthGuard,
        CommunicationGateway,
        ChatService,
        MeetingsService,
        AiMomService,
        { provide: APP_GUARD, useClass: SessionAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    gateway = moduleRef.get(CommunicationGateway);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests with 401 and missing CSRF header with 403', async () => {
    const unauth = await invokeHttp(app, {
      method: 'GET',
      url: '/api/v1/communication/conversations',
    });
    expect(unauth.status).toBe(401);

    const noCsrf = await invokeHttp(app, {
      method: 'POST',
      url: '/api/v1/communication/meetings',
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      body: {
        title: 'No CSRF Header',
        scheduledStart: '2026-12-20T10:00:00.000Z',
        scheduledEnd: '2026-12-20T11:00:00.000Z',
        participantIds: [2],
      },
    });
    expect(noCsrf.status).toBe(403);
  });

  it('allows Manager to schedule a meeting, enforces private room access, and verifies short-lived LiveKit JWT', async () => {
    const createRes = await invokeHttp(app, {
      method: 'POST',
      url: '/api/v1/communication/meetings',
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: {
        title: 'Architecture Sync',
        agenda: 'Security review',
        scheduledStart: '2026-12-20T10:00:00.000Z',
        scheduledEnd: '2026-12-20T11:00:00.000Z',
        participantIds: [1, 2],
        privacy: 'PRIVATE',
      },
    });
    expect(createRes.status).toBe(201);

    const meetingId = createRes.body.id;
    expect(createRes.body.meetingCode).toBe('VBS-MTG-001');

    // Finance Partner (not invited) cannot join private meeting
    const deniedJoin = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/meetings/${meetingId}/join-token`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-fin`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
    });
    expect(deniedJoin.status).toBe(403);

    // Invited Manager obtains valid short-lived LiveKit JWT
    const tokenRes = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/meetings/${meetingId}/join-token`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
    });
    expect(tokenRes.status).toBe(201);

    expect(tokenRes.body.mode).toBe('livekit');
    expect(tokenRes.body.livekitUrl).toBe('wss://livekit.visionbreathsolutions.test');
    const verifier = new TokenVerifier(
      'devkey-vbs-test-123456',
      'devsecret-vbs-test-1234567890abcdef',
    );
    const claims = await verifier.verify(tokenRes.body.token);
    expect(claims.sub).toBe('vbs-user-2');
    expect(claims.video?.room).toBe(createRes.body.roomId);
    expect(claims.video?.roomJoin).toBe(true);
  });

  it('enforces chat membership across HTTP and WebSocket gateway', async () => {
    const convRes = await invokeHttp(app, {
      method: 'POST',
      url: '/api/v1/communication/conversations',
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { type: 'DIRECT', participantIds: [1] },
    });
    expect(convRes.status).toBe(201);

    const convId = convRes.body.id;

    // Member sends message
    const msgRes = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/conversations/${convId}/messages`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { body: 'Hello Admin from Delivery Manager' },
    });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.senderId).toBe(2);

    // Non-member blocked from reading or sending
    const deniedMsgs = await invokeHttp(app, {
      method: 'GET',
      url: `/api/v1/communication/conversations/${convId}/messages`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-fin`,
    });
    expect(deniedMsgs.status).toBe(403);

    // Gateway rejects unauthenticated socket handshake
    const unauthSocket = {
      handshake: { headers: {} },
      data: {},
      join: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as any;
    await gateway.handleConnection(unauthSocket);
    expect(unauthSocket.disconnect).toHaveBeenCalledWith(true);

    // Gateway rejects non-member trying to join conversation room
    const nonMemberSocket = {
      data: { user: { id: 3, name: 'Finance Partner' } },
      join: jest.fn(),
    } as any;
    const joinDenied = await gateway.handleJoinConversation(nonMemberSocket, {
      conversationId: convId,
    });
    expect(joinDenied.ok).toBe(false);
    expect(nonMemberSocket.join).not.toHaveBeenCalled();

    // Gateway admits authorized member
    const memberSocket = {
      data: { user: { id: 1, name: 'Admin' } },
      join: jest.fn(),
    } as any;
    const joinAllowed = await gateway.handleJoinConversation(memberSocket, {
      conversationId: convId,
    });
    expect(joinAllowed.ok).toBe(true);
    expect(memberSocket.join).toHaveBeenCalledWith(`conv:${convId}`);
  });

  it('enforces AI MOM approval boundary over HTTP and streams PDF for approved MOM', async () => {
    const mRes = await invokeHttp(app, {
      method: 'POST',
      url: '/api/v1/communication/meetings',
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: {
        title: 'Release Sync',
        scheduledStart: '2026-12-21T10:00:00.000Z',
        scheduledEnd: '2026-12-21T11:00:00.000Z',
        participantIds: [1, 2],
        transcriptionEnabled: true,
      },
    });
    expect(mRes.status).toBe(201);

    const meetingId = mRes.body.id;

    // Grant consent before transcript
    const consentRes = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/meetings/${meetingId}/consent`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { consented: true },
    });
    expect(consentRes.status).toBe(201);

    const trRes = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/meetings/${meetingId}/transcripts`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: {
        language: 'en',
        segments: [{ speakerName: 'Delivery Partner', timestampLabel: '00:10', text: 'Proceed with rollout.' }],
      },
    });
    expect(trRes.status).toBe(201);

    const momRes = await invokeHttp(app, {
      method: 'POST',
      url: `/api/v1/communication/meetings/${meetingId}/mom/generate`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: {},
    });
    expect(momRes.status).toBe(201);

    const momId = momRes.body.id;
    expect(momRes.body.approvalStatus).toBe('PENDING_REVIEW');

    // Manager cannot approve MOM
    const mgrApprove = await invokeHttp(app, {
      method: 'PATCH',
      url: `/api/v1/communication/meetings/${meetingId}/mom/${momId}`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { approvalStatus: 'PUBLISHED' },
    });
    expect(mgrApprove.status).toBe(403);

    // Admin approves & publishes MOM
    const adminApprove = await invokeHttp(app, {
      method: 'PATCH',
      url: `/api/v1/communication/meetings/${meetingId}/mom/${momId}`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-admin`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { approvalStatus: 'PUBLISHED' },
    });
    expect(adminApprove.status).toBe(200);

    // Manager can now export official MOM PDF
    const pdfRes = await invokeHttp(app, {
      method: 'GET',
      url: `/api/v1/communication/meetings/${meetingId}/mom/${momId}/pdf`,
      cookie: `${SESSION_COOKIE_NAME}=cookie-mgr`,
    });
    expect(pdfRes.status).toBe(200);

    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.rawBody.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});

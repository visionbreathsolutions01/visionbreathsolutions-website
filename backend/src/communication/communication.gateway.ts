import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { SESSION_COOKIE_NAME, SessionAuthGuard } from '../common/guards/session-auth.guard';
import {
  assertConversationMember,
  assertMeetingAccess,
  parseCookieHeader,
} from './communication.helpers';

@WebSocketGateway({
  namespace: '/comm',
  cors: {
    origin: true,
    credentials: true,
  },
})
export class CommunicationGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(CommunicationGateway.name);
  private readonly meetingPresence = new Map<number, Map<number, { userId: number; name: string; designation: string; joinedAt: string }>>();

  constructor(
    private readonly sessionGuard: SessionAuthGuard,
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
  ) {}

  private isAllowedOrigin(origin?: string): boolean {
    if (!origin) return true;
    const allowed = String(
      this.config.get('CORS_ORIGINS') || this.config.get('CORS_ORIGIN') || 'http://localhost:3000',
    )
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    return allowed.includes(origin);
  }

  async handleConnection(client: Socket) {
    try {
      const origin = client.handshake.headers.origin;
      if (!this.isAllowedOrigin(origin)) {
        client.disconnect(true);
        return;
      }

      const cookies = parseCookieHeader(client.handshake.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME];
      if (!rawToken) {
        client.disconnect(true);
        return;
      }

      const user = await this.sessionGuard.verifySessionToken(rawToken);
      client.data.user = user;
      await client.join(`user:${user.id}`);
      client.emit('comm:connected', { userId: user.id });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    const user: AuthUser | undefined = client.data?.user;
    if (!user) return;

    for (const [meetingId, participants] of this.meetingPresence.entries()) {
      if (participants.has(user.id)) {
        participants.delete(user.id);
        this.server?.to(`mtg:${meetingId}`).emit('meeting:presence', {
          meetingId,
          participants: Array.from(participants.values()),
          leftUserId: user.id,
        });
        if (participants.size === 0) {
          this.meetingPresence.delete(meetingId);
        }
      }
    }
  }

  emitToUser(userId: number, event: string, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  emitToUsers(userIds: number[], event: string, payload: unknown) {
    for (const uid of userIds) {
      this.server?.to(`user:${uid}`).emit(event, payload);
    }
  }

  emitToConversation(conversationId: string, event: string, payload: unknown) {
    this.server?.to(`conv:${conversationId}`).emit(event, payload);
  }

  emitToMeeting(meetingId: number, event: string, payload: unknown) {
    this.server?.to(`mtg:${meetingId}`).emit(event, payload);
  }

  getActiveMeetingParticipants(meetingId: number) {
    return Array.from(this.meetingPresence.get(meetingId)?.values() || []);
  }

  @SubscribeMessage('conversation:join')
  async handleJoinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId?: string },
  ) {
    const user: AuthUser | undefined = client.data?.user;
    if (!user || !payload?.conversationId) return { ok: false };
    try {
      await assertConversationMember(this.firebase, String(payload.conversationId), user.id);
      await client.join(`conv:${payload.conversationId}`);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  @SubscribeMessage('conversation:typing')
  async handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId?: string; isTyping?: boolean },
  ) {
    const user: AuthUser | undefined = client.data?.user;
    if (!user || !payload?.conversationId) return;
    if (!client.rooms.has(`conv:${payload.conversationId}`)) return;
    client.to(`conv:${payload.conversationId}`).emit('chat:typing', {
      conversationId: payload.conversationId,
      userId: user.id,
      userName: user.name,
      isTyping: Boolean(payload.isTyping),
    });
  }

  @SubscribeMessage('meeting:join')
  async handleJoinMeeting(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { meetingId?: number },
  ) {
    const user: AuthUser | undefined = client.data?.user;
    const meetingId = Number(payload?.meetingId);
    if (!user || !meetingId) return { ok: false };
    try {
      await assertMeetingAccess(this.firebase, meetingId, user, {
        requireParticipantForPrivate: true,
      });
      await client.join(`mtg:${meetingId}`);
      if (!this.meetingPresence.has(meetingId)) {
        this.meetingPresence.set(meetingId, new Map());
      }
      const roomMap = this.meetingPresence.get(meetingId)!;
      roomMap.set(user.id, {
        userId: user.id,
        name: user.name,
        designation: user.designation,
        joinedAt: new Date().toISOString(),
      });
      const participants = Array.from(roomMap.values());
      this.server?.to(`mtg:${meetingId}`).emit('meeting:presence', {
        meetingId,
        participants,
        joinedUserId: user.id,
      });
      return { ok: true, participants };
    } catch (err) {
      this.logger.warn(`Rejected meeting socket join for user ${user.id} on meeting ${meetingId}`);
      return { ok: false, error: (err as Error).message };
    }
  }

  @SubscribeMessage('meeting:leave')
  async handleLeaveMeeting(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { meetingId?: number },
  ) {
    const user: AuthUser | undefined = client.data?.user;
    const meetingId = Number(payload?.meetingId);
    if (!user || !meetingId) return;
    await client.leave(`mtg:${meetingId}`);
    const roomMap = this.meetingPresence.get(meetingId);
    if (roomMap) {
      roomMap.delete(user.id);
      this.server?.to(`mtg:${meetingId}`).emit('meeting:presence', {
        meetingId,
        participants: Array.from(roomMap.values()),
        leftUserId: user.id,
      });
    }
  }

  @SubscribeMessage('rtc:signal')
  async handleRtcSignal(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: {
      meetingId?: number;
      targetUserId?: number;
      type?: 'offer' | 'answer' | 'ice-candidate';
      data?: unknown;
    },
  ) {
    const user: AuthUser | undefined = client.data?.user;
    const meetingId = Number(payload?.meetingId);
    const targetUserId = Number(payload?.targetUserId);
    if (!user || !meetingId || !targetUserId || !payload?.type) return;
    if (!client.rooms.has(`mtg:${meetingId}`)) return;

    this.server?.to(`user:${targetUserId}`).emit('rtc:signal', {
      meetingId,
      fromUserId: user.id,
      fromUserName: user.name,
      fromDesignation: user.designation,
      type: payload.type,
      data: payload.data,
    });
  }
}

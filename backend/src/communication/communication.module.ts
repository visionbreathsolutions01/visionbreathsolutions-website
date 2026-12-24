import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { FirebaseService } from '../common/firebase/firebase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AiMomService } from './ai-mom.service';
import { ChatService } from './chat.service';
import { CommunicationController } from './communication.controller';
import { CommunicationGateway } from './communication.gateway';
import { MeetingsService } from './meetings.service';

const COMM_PERMISSIONS = [
  {
    code: 'communication.use',
    module: 'communication',
    description: 'Use internal chat, document sharing, and meetings',
  },
  {
    code: 'meetings.schedule',
    module: 'communication',
    description: 'Schedule and host internal meetings',
  },
  {
    code: 'meetings.manage_all',
    module: 'communication',
    description: 'Organization-wide meeting oversight and recording management',
  },
  {
    code: 'mom.approve',
    module: 'communication',
    description: 'Review, edit, approve, and publish official Minutes of Meeting',
  },
];

@Module({
  controllers: [CommunicationController],
  providers: [CommunicationGateway, ChatService, MeetingsService, AiMomService],
  exports: [CommunicationGateway, ChatService, MeetingsService, AiMomService],
})
export class CommunicationModule implements OnModuleInit {
  private readonly logger = new Logger(CommunicationModule.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly gateway: CommunicationGateway,
    private readonly firebase: FirebaseService,
  ) {}

  async onModuleInit() {
    this.notifications.registerRealtimeEmitter((userId, payload) => {
      this.gateway.emitToUser(userId, 'notification:new', payload);
    });
    await this.ensureCommunicationPermissionsSeeded();
  }

  private async ensureCommunicationPermissionsSeeded() {
    try {
      const db = this.firebase?.db;
      if (!db) return;

      const markerSnap = await db.collection('permissions').doc('communication.use').get();
      if (markerSnap.exists) return;

      const now = new Date();
      for (const perm of COMM_PERMISSIONS) {
        await db
          .collection('permissions')
          .doc(perm.code)
          .set({ ...perm, createdAt: now }, { merge: true });
      }

      const rolesSnap = await db.collection('roles').limit(20).get();
      for (const roleDoc of rolesSnap.docs) {
        const data = roleDoc.data();
        const existing = Array.isArray(data.permissionCodes)
          ? (data.permissionCodes as string[])
          : [];
        const extras =
          data.code === 'SUPER_ADMIN'
            ? COMM_PERMISSIONS.map((p) => p.code)
            : ['communication.use', 'meetings.schedule'];
        const merged = Array.from(new Set([...existing, ...extras]));
        await roleDoc.ref.update({ permissionCodes: merged, updatedAt: now });
      }
      this.logger.log('Bootstrapped Communication & Meetings permissions in Firestore');
    } catch (err) {
      this.logger.warn(`Skipped communication permission bootstrap: ${(err as Error).message}`);
    }
  }
}

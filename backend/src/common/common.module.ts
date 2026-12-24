import { Global, Module } from '@nestjs/common';
import { FirebaseService } from './firebase/firebase.service';
import { SessionAuthGuard } from './guards/session-auth.guard';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';

@Global()
@Module({
  providers: [FirebaseService, AuditLogsService, NotificationsService, SessionAuthGuard],
  exports: [FirebaseService, AuditLogsService, NotificationsService, SessionAuthGuard],
})
export class CommonModule {}

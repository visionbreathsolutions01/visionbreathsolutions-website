import { Global, Module } from '@nestjs/common';
import { FirebaseService } from './firebase/firebase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';

@Global()
@Module({
  providers: [FirebaseService, AuditLogsService, NotificationsService],
  exports: [FirebaseService, AuditLogsService, NotificationsService],
})
export class CommonModule {}

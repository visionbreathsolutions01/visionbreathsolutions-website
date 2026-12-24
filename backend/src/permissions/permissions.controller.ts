import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';

@ApiTags('Permissions')
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly firebase: FirebaseService) {}

  @Get()
  @RequirePermissions('roles.manage')
  async findAll() {
    const snap = await this.firebase.db.collection('permissions').limit(100).get();
    return snap.docs
      .map((d) => serializeDoc(d.data()))
      .sort((a, b) =>
        String(a.module || '').localeCompare(String(b.module || '')) ||
        String(a.code || '').localeCompare(String(b.code || '')),
      );
  }
}

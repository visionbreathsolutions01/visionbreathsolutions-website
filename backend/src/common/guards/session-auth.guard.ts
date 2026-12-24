import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { FirebaseService } from '../firebase/firebase.service';

export const SESSION_COOKIE_NAME = 'vbs_session';
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly roleCache = new Map<number, { code: string; name: string; perms: string[]; exp: number }>();

  constructor(
    private readonly reflector: Reflector,
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
  ) {}

  private assertCsrf(req: {
    method: string;
    headers: Record<string, string | string[] | undefined>;
  }) {
    if (SAFE_HTTP_METHODS.has(req.method.toUpperCase())) return;

    const xrw = req.headers['x-requested-with'];
    if (xrw !== 'XMLHttpRequest') {
      throw new ForbiddenException('Missing CSRF protection header');
    }

    const origin = req.headers['origin'];
    if (typeof origin === 'string' && origin.length > 0) {
      const allowed = String(this.config.get('CORS_ORIGINS') || this.config.get('CORS_ORIGIN') || 'http://localhost:3000')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (!allowed.includes(origin)) {
        throw new ForbiddenException('Origin not permitted');
      }
    }
  }

  private async getRoleMeta(roleId: number) {
    const cached = this.roleCache.get(roleId);
    if (cached && cached.exp > Date.now()) {
      return cached;
    }
    const snap = await this.firebase.db.collection('roles').doc(String(roleId)).get();
    if (!snap.exists) {
      return { code: 'UNKNOWN', name: 'Unknown', perms: [], exp: Date.now() + 5_000 };
    }
    const data = snap.data()!;
    const meta = {
      code: String(data.code),
      name: String(data.name),
      perms: Array.isArray(data.permissionCodes) ? (data.permissionCodes as string[]) : [],
      exp: Date.now() + 15_000,
    };
    this.roleCache.set(roleId, meta);
    return meta;
  }

  async verifySessionToken(rawToken: string) {
    let decoded: { uid: string; auth_time?: number };
    try {
      decoded = await this.firebase.auth.verifySessionCookie(rawToken, true);
    } catch {
      throw new UnauthorizedException('Session expired or revoked');
    }

    const uidMapSnap = await this.firebase.db.collection('user_uids').doc(decoded.uid).get();
    if (!uidMapSnap.exists) {
      throw new UnauthorizedException('User profile not provisioned');
    }

    const userId = Number(uidMapSnap.data()!.userId);
    const userSnap = await this.firebase.db.collection('users').doc(String(userId)).get();
    if (!userSnap.exists) {
      throw new UnauthorizedException('User account not found');
    }

    const user = userSnap.data()!;
    if (!user.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    const roleId = Number(user.roleId);
    const roleMeta = await this.getRoleMeta(roleId);

    return {
      id: userId,
      firebaseUid: decoded.uid,
      name: String(user.name),
      email: String(user.email),
      designation: String(user.designation),
      roleId,
      roleCode: roleMeta.code,
      roleName: roleMeta.name,
      permissions: roleMeta.perms,
      sessionId: `${decoded.uid}:${decoded.auth_time ?? 0}`,
    };
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    this.assertCsrf(req);

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const rawToken: string | undefined = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required');
    }

    req.user = await this.verifySessionToken(rawToken);
    return true;
  }
}

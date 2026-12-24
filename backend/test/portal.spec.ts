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
}));

import {
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../src/auth/auth.service';
import { AuditLogsService } from '../src/audit-logs/audit-logs.service';
import { AuthUser } from '../src/common/decorators/current-user.decorator';
import { FirebaseService } from '../src/common/firebase/firebase.service';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { SESSION_COOKIE_NAME, SessionAuthGuard } from '../src/common/guards/session-auth.guard';
import { PaymentEntryType, PaymentMethod, PaymentStatus, ProvisioningStatus } from '../src/common/types/domain.enums';
import { getIndianFyLabel, resolveDateRange } from '../src/common/utils/date.util';
import { paiseToRupees, rupeesToPaise, toMoney } from '../src/common/utils/money.util';
import { InvoicesService } from '../src/invoices/invoices.service';
import { PaymentsService } from '../src/payments/payments.service';
import { PortfolioService } from '../src/portfolio/portfolio.service';
import { UsersService } from '../src/users/users.service';

const actorAdmin: AuthUser = {
  id: 1,
  firebaseUid: 'uid-admin',
  name: 'Mangalapudi Joy Nicholas',
  email: 'joynicholas@visionbreathsolutions.com',
  designation: 'Managing Director',
  roleId: 1,
  roleCode: 'SUPER_ADMIN',
  roleName: 'Super Admin',
  permissions: [],
  sessionId: 'uid-admin:1',
};

function makeDocSnap(exists: boolean, data: Record<string, unknown> = {}) {
  return {
    exists,
    id: String(data.id ?? '1'),
    data: () => data,
  };
}

describe('VBS Portal — Firebase Auth, RBAC, Payments, Invoices & Provisioning', () => {
  describe('Authentication, CSRF & Session Revocation', () => {
    const config = { get: jest.fn().mockReturnValue('http://localhost:3000') } as unknown as ConfigService;

    it('rejects mutating POST request missing X-Requested-With CSRF header', async () => {
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) } as unknown as Reflector;
      const firebase = {} as FirebaseService;
      const guard = new SessionAuthGuard(reflector, firebase, config);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({ method: 'POST', headers: {}, cookies: {} }),
        }),
      } as unknown as ExecutionContext;
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('rejects unauthenticated requests without vbs_session cookie', async () => {
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
      const firebase = {} as FirebaseService;
      const guard = new SessionAuthGuard(reflector, firebase, config);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({ method: 'GET', headers: {}, cookies: {} }),
        }),
      } as unknown as ExecutionContext;
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('rejects revoked Firebase session cookies', async () => {
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
      const firebase = {
        auth: {
          verifySessionCookie: jest.fn().mockRejectedValue(new Error('auth/session-cookie-revoked')),
        },
      } as unknown as FirebaseService;
      const guard = new SessionAuthGuard(reflector, firebase, config);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'GET',
            headers: {},
            cookies: { [SESSION_COOKIE_NAME]: 'revoked-cookie' },
          }),
        }),
      } as unknown as ExecutionContext;
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('rejects deactivated user accounts even with a valid Firebase session cookie', async () => {
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
      const firebase = {
        auth: {
          verifySessionCookie: jest.fn().mockResolvedValue({ uid: 'uid-2', auth_time: 100 }),
        },
        db: {
          collection: jest.fn((name: string) => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                name === 'user_uids'
                  ? makeDocSnap(true, { userId: 2 })
                  : makeDocSnap(true, { id: 2, isActive: false, roleId: 2 }),
              ),
            })),
          })),
        },
      } as unknown as FirebaseService;

      const guard = new SessionAuthGuard(reflector, firebase, config);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'GET',
            headers: {},
            cookies: { [SESSION_COOKIE_NAME]: 'valid-cookie' },
          }),
        }),
      } as unknown as ExecutionContext;
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('revokes Firebase refresh tokens on logout', async () => {
      const revokeRefreshTokens = jest.fn().mockResolvedValue(undefined);
      const firebase = { auth: { revokeRefreshTokens } } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const authService = new AuthService(firebase, config, audit);

      const res = await authService.logout(actorAdmin, '127.0.0.1');
      expect(res.success).toBe(true);
      expect(revokeRefreshTokens).toHaveBeenCalledWith('uid-admin');
      expect(audit.log).toHaveBeenCalled();
    });
  });

  describe('RBAC PermissionsGuard', () => {
    it('allows SUPER_ADMIN even if specific permission is not listed', () => {
      const reflector = {
        getAllAndOverride: jest.fn()
          .mockReturnValueOnce(false)
          .mockReturnValueOnce(['payments.write']),
      } as unknown as Reflector;
      const guard = new PermissionsGuard(reflector);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({ user: { roleCode: 'SUPER_ADMIN', permissions: [] } }),
        }),
      } as unknown as ExecutionContext;
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('denies partner missing required permission', () => {
      const reflector = {
        getAllAndOverride: jest.fn()
          .mockReturnValueOnce(false)
          .mockReturnValueOnce(['payments.write']),
      } as unknown as Reflector;
      const guard = new PermissionsGuard(reflector);
      const ctx = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({
          getRequest: () => ({ user: { roleCode: 'PARTNER_DELIVERY', permissions: ['projects.read'] } }),
        }),
      } as unknown as ExecutionContext;
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });
  });

  describe('PaymentsService — Paise, Idempotency, Duplicate Prevention & Reversals', () => {
    it('rejects duplicate idempotencyKey transactionally', async () => {
      const tx = {
        get: jest.fn().mockResolvedValueOnce(makeDocSnap(true, { paymentCode: 'VBS-PAY-001' })),
        set: jest.fn(),
      };
      const firebase = {
        db: { collection: jest.fn(() => ({ doc: jest.fn(() => ({})) })) },
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn() } as unknown as AuditLogsService;
      const service = new PaymentsService(firebase, audit);

      await expect(
        service.create(
          {
            clientId: 1,
            amount: 50000,
            paymentDate: '2026-04-10',
            paymentMethod: PaymentMethod.UPI,
            idempotencyKey: 'idem-123',
          },
          actorAdmin,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects duplicate active transactionRef for same client and method', async () => {
      const tx = {
        get: jest.fn().mockResolvedValueOnce(makeDocSnap(true, { paymentCode: 'VBS-PAY-001', active: true })),
        set: jest.fn(),
      };
      const firebase = {
        db: { collection: jest.fn(() => ({ doc: jest.fn(() => ({})) })) },
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn() } as unknown as AuditLogsService;
      const service = new PaymentsService(firebase, audit);

      await expect(
        service.create(
          {
            clientId: 1,
            amount: 50000,
            paymentDate: '2026-04-10',
            paymentMethod: PaymentMethod.UPI,
            transactionRef: 'UTR123456',
          },
          actorAdmin,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('records payment in integer paise and sets idempotency + ref locks', async () => {
      const writes: Array<{ data: Record<string, unknown> }> = [];
      const tx = {
        get: jest.fn()
          .mockResolvedValueOnce(makeDocSnap(false)) // idem
          .mockResolvedValueOnce(makeDocSnap(false)) // ref lock
          .mockResolvedValueOnce(makeDocSnap(true, { id: 1, name: 'Acme', clientCode: 'VBS-CL-001' })),
        set: jest.fn((_ref: unknown, data: Record<string, unknown>) => writes.push({ data })),
      };
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn((id?: string) => ({ id: id || 'auto' })),
          })),
        },
        nextSequence: jest.fn().mockResolvedValue(1),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const service = new PaymentsService(firebase, audit);

      const res = await service.create(
        {
          clientId: 1,
          amount: 10000.5,
          paymentDate: '2026-04-10',
          paymentMethod: PaymentMethod.BANK_TRANSFER,
          transactionRef: 'NEFT-99',
          idempotencyKey: 'idem-99',
        },
        actorAdmin,
      );

      expect(res.amount).toBe(10000.5);
      expect(res.amountPaise).toBe(1000050);
      expect(writes.some((w) => w.data.paymentCode === 'VBS-PAY-001')).toBe(true);
    });

    it('creates linked REVERSAL entry and marks original REVERSED atomically', async () => {
      const updates: Array<Record<string, unknown>> = [];
      const sets: Array<Record<string, unknown>> = [];
      const tx = {
        get: jest.fn()
          .mockResolvedValueOnce(
            makeDocSnap(true, {
              id: 1,
              paymentCode: 'VBS-PAY-001',
              clientId: 1,
              projectId: null,
              invoiceId: null,
              entryType: PaymentEntryType.PAYMENT,
              status: PaymentStatus.COMPLETED,
              amountPaise: 1000000,
              paymentMethod: PaymentMethod.UPI,
              transactionRef: 'UTR1',
            }),
          )
          .mockResolvedValueOnce({ empty: true, docs: [] }),
        update: jest.fn((_ref: unknown, data: Record<string, unknown>) => updates.push(data)),
        set: jest.fn((_ref: unknown, data: Record<string, unknown>) => sets.push(data)),
      };
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({})),
            where: jest.fn(() => ({ limit: jest.fn(() => ({})) })),
          })),
        },
        nextSequence: jest.fn().mockResolvedValue(2),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const service = new PaymentsService(firebase, audit);

      const res = await service.reverse(1, { reason: 'Duplicate cheque' }, actorAdmin);
      expect(updates[0].status).toBe(PaymentStatus.REVERSED);
      expect(res.reversal.entryType).toBe(PaymentEntryType.REVERSAL);
      expect(res.reversal.reversedPaymentId).toBe(1);
      expect(res.reversal.amount).toBe(10000);
      expect(sets.some((s) => s.active === false)).toBe(true);
    });
  });

  describe('InvoicesService — Transactional Counter & Optional GST', () => {
    it('uses transactional counter and omits GST when gstRegistered is false', async () => {
      const tx = {
        get: jest.fn()
          .mockResolvedValueOnce(makeDocSnap(true, { gstRegistered: false, invoicePrefix: 'VBS-INV', defaultTaxRateBps: 1800 }))
          .mockResolvedValueOnce(makeDocSnap(true, { id: 1, name: 'Acme', clientCode: 'VBS-CL-001' })),
        set: jest.fn(),
      };
      const firebase = {
        db: { collection: jest.fn(() => ({ doc: jest.fn(() => ({})) })) },
        nextSequence: jest.fn().mockResolvedValue(7),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const service = new InvoicesService(firebase, audit);

      const inv = await service.create(
        {
          clientId: 1,
          invoiceDate: '2026-04-15',
          dueDate: '2026-04-30',
          applyTax: true,
          items: [{ description: 'Phase 1 Build', quantity: 1, unitPrice: 50000 }],
        },
        actorAdmin,
      );

      expect(inv.invoiceNumber).toMatch(/^VBS-INV-\d{4}-0007$/);
      expect(inv.taxEnabled).toBe(false);
      expect(inv.taxAmount).toBe(0);
      expect(inv.totalAmount).toBe(50000);
    });

    it('applies GST in paise when company is GST-registered', async () => {
      const tx = {
        get: jest.fn()
          .mockResolvedValueOnce(makeDocSnap(true, { gstRegistered: true, invoicePrefix: 'VBS-INV', defaultTaxRateBps: 1800, defaultTaxLabel: 'GST' }))
          .mockResolvedValueOnce(makeDocSnap(true, { id: 1, name: 'Acme', clientCode: 'VBS-CL-001' })),
        set: jest.fn(),
      };
      const firebase = {
        db: { collection: jest.fn(() => ({ doc: jest.fn(() => ({})) })) },
        nextSequence: jest.fn().mockResolvedValue(8),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const service = new InvoicesService(firebase, audit);

      const inv = await service.create(
        {
          clientId: 1,
          invoiceDate: '2026-04-15',
          dueDate: '2026-04-30',
          applyTax: true,
          items: [{ description: 'Retainer', quantity: 2, unitPrice: 10000 }],
        },
        actorAdmin,
      );

      expect(inv.taxEnabled).toBe(true);
      expect(inv.subtotal).toBe(20000);
      expect(inv.taxAmount).toBe(3600);
      expect(inv.totalAmount).toBe(23600);
    });
  });

  describe('UsersService — Recoverable Account Provisioning', () => {
    it('compensates Firestore reservation if Firebase Auth createUser fails', async () => {
      const deleted: string[] = [];
      const tx = {
        get: jest.fn().mockResolvedValue(makeDocSnap(false)),
        set: jest.fn(),
        delete: jest.fn((ref: { path: string }) => deleted.push(ref.path)),
      };
      const firebase = {
        db: {
          collection: jest.fn((col: string) => ({
            doc: jest.fn((id: string) => ({
              path: `${col}/${id}`,
              get: jest.fn().mockResolvedValue(makeDocSnap(true, { id: 2, code: 'PARTNER_DELIVERY', name: 'Partner' })),
            })),
          })),
        },
        auth: {
          createUser: jest.fn().mockRejectedValue({ code: 'auth/email-already-exists' }),
        },
        nextSequence: jest.fn().mockResolvedValue(4),
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn() } as unknown as AuditLogsService;
      const service = new UsersService(firebase, audit);

      await expect(
        service.create(
          {
            name: 'New Partner',
            email: 'dup@visionbreathsolutions.com',
            designation: 'Partner',
            password: 'StrongPassword#2026',
            roleId: 2,
          },
          actorAdmin,
        ),
      ).rejects.toThrow(ConflictException);

      expect(deleted).toContain('users/4');
      expect(deleted.some((p) => p.startsWith('user_emails/'))).toBe(true);
    });

    it('reconciles a PROVISIONING user with Firebase Auth UID', async () => {
      const updated: Array<Record<string, unknown>> = [];
      const tx = {
        update: jest.fn((_ref: unknown, data: Record<string, unknown>) => updated.push(data)),
        set: jest.fn(),
      };
      const firebase = {
        db: {
          collection: jest.fn(() => ({
            doc: jest.fn(() => ({
              get: jest.fn().mockResolvedValue(
                makeDocSnap(true, {
                  id: 4,
                  email: 'recover@visionbreathsolutions.com',
                  provisioningStatus: ProvisioningStatus.SYNC_FAILED,
                }),
              ),
            })),
          })),
        },
        auth: {
          getUserByEmail: jest.fn().mockResolvedValue({ uid: 'uid-recovered' }),
        },
        runTransaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as unknown as FirebaseService;
      const audit = { log: jest.fn().mockResolvedValue({}) } as unknown as AuditLogsService;
      const service = new UsersService(firebase, audit);

      const res = await service.reconcileProvisioning(4, actorAdmin);
      expect(res.firebaseUid).toBe('uid-recovered');
      expect(res.provisioningStatus).toBe(ProvisioningStatus.ACTIVE);
      expect(updated[0].provisioningStatus).toBe(ProvisioningStatus.ACTIVE);
    });
  });

  describe('PortfolioService public visibility filter', () => {
    it('queries only showOnPublicWebsite == true without private fields', async () => {
      const get = jest.fn().mockResolvedValue({ docs: [] });
      const limit = jest.fn(() => ({ get }));
      const where = jest.fn(() => ({ limit }));
      const firebase = {
        db: { collection: jest.fn(() => ({ where })) },
      } as unknown as FirebaseService;
      const audit = { log: jest.fn() } as unknown as AuditLogsService;

      const svc = new PortfolioService(firebase, audit);
      await svc.findPublicApproved();
      expect(where).toHaveBeenCalledWith('showOnPublicWebsite', '==', true);
      expect(limit).toHaveBeenCalledWith(50);
    });
  });

  describe('Paise & Indian Financial Year Helpers', () => {
    it('converts rupees to integer paise and back accurately', () => {
      const contracted = rupeesToPaise(130000);
      const advance = rupeesToPaise(10000);
      const second = rupeesToPaise(50000);
      expect(Number.isInteger(contracted)).toBe(true);
      expect(paiseToRupees(contracted - advance - second)).toBe(70000);
      expect(toMoney(0.1 + 0.2)).toBe(0.3);
    });

    it('computes FY label across March/April boundary', () => {
      expect(getIndianFyLabel(new Date('2026-03-31T10:00:00Z'))).toBe('FY 2025-26');
      expect(getIndianFyLabel(new Date('2026-04-01T10:00:00Z'))).toBe('FY 2026-27');
      const fy = resolveDateRange('this_fy');
      expect(fy.start!.getUTCMonth()).toBe(3);
      expect(fy.end!.getUTCMonth()).toBe(2);
    });
  });
});

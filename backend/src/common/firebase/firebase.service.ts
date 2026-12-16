import { Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  App,
  applicationDefault,
  cert,
  Credential,
  getApps,
  initializeApp,
  ServiceAccount,
} from 'firebase-admin/app';
import { Auth, getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore, Transaction } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class FirebaseService implements OnModuleInit {
  private readonly logger = new Logger(FirebaseService.name);
  private app!: App;
  private authClient!: Auth;
  private firestoreDb!: Firestore;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    if (this.app) return;

    const existingApps = getApps();
    if (existingApps.length > 0) {
      this.app = existingApps[0];
    } else {
      const isProd = this.config.get<string>('NODE_ENV') === 'production';
      const projectId = this.config.get<string>('FIREBASE_PROJECT_ID') || undefined;
      const saPath = this.config.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH');

      let credential: Credential;
      if (!isProd && saPath) {
        const resolved = path.resolve(process.cwd(), saPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`FIREBASE_SERVICE_ACCOUNT_PATH does not exist: ${resolved}`);
        }
        const saJson = JSON.parse(fs.readFileSync(resolved, 'utf8')) as ServiceAccount;
        credential = cert(saJson);
        this.logger.log('Initialized Firebase Admin SDK using local service-account file');
      } else {
        // Production uses Application Default Credentials (ADC)
        credential = applicationDefault();
        this.logger.log('Initialized Firebase Admin SDK using Application Default Credentials');
      }

      this.app = initializeApp({
        credential,
        ...(projectId ? { projectId } : {}),
      });
    }

    this.authClient = getAuth(this.app);
    this.firestoreDb = getFirestore(this.app);
    try {
      this.firestoreDb.settings({ ignoreUndefinedProperties: true });
    } catch {
      // settings() may already be locked on reused test instances
    }
  }

  get auth(): Auth {
    return this.authClient;
  }

  get db(): Firestore {
    return this.firestoreDb;
  }

  runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.firestoreDb.runTransaction(fn);
  }

  /**
   * Allocates a monotonic integer sequence inside Firestore (`counters/{key}`).
   */
  async nextSequence(counterKey: string, tx?: Transaction): Promise<number> {
    const ref = this.firestoreDb.collection('counters').doc(counterKey);
    if (tx) {
      const snap = await tx.get(ref);
      const next = (snap.exists ? Number(snap.data()?.value || 0) : 0) + 1;
      tx.set(ref, { value: next, updatedAt: new Date() }, { merge: true });
      return next;
    }

    return this.firestoreDb.runTransaction(async (innerTx) => {
      const snap = await innerTx.get(ref);
      const next = (snap.exists ? Number(snap.data()?.value || 0) : 0) + 1;
      innerTx.set(ref, { value: next, updatedAt: new Date() }, { merge: true });
      return next;
    });
  }

  /**
   * Verifies email + password against Firebase Auth REST API (Spark plan compatible)
   * without storing password hashes in Firestore or adding Firebase SDK to the frontend.
   */
  async verifyPassword(
    email: string,
    password: string,
  ): Promise<{ uid: string; idToken: string; email: string }> {
    const apiKey = this.config.get<string>('FIREBASE_WEB_API_KEY');
    if (!apiKey) {
      throw new Error('FIREBASE_WEB_API_KEY is not configured');
    }

    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );

    const data = (await res.json()) as {
      localId?: string;
      idToken?: string;
      email?: string;
      error?: { message?: string };
    };

    if (!res.ok || !data.idToken || !data.localId) {
      const code = data.error?.message || 'INVALID_LOGIN_CREDENTIALS';
      throw new UnauthorizedException(
        code === 'USER_DISABLED' ? 'Account is disabled' : 'Invalid email or password',
      );
    }

    return {
      uid: data.localId,
      idToken: data.idToken,
      email: data.email || email,
    };
  }
}

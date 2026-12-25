import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { DocumentCategory } from '../common/types/domain.enums';
import { serializeDoc } from '../common/utils/firestore.util';
import { formatCode } from '../common/utils/money.util';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
]);

@Injectable()
export class DocumentsService {
  private readonly uploadDir: string;
  private readonly maxBytes: number;

  constructor(
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
  ) {
    this.uploadDir = path.resolve(
      this.config.get<string>('UPLOAD_DIR') || './storage/documents',
    );
    this.maxBytes = Number(this.config.get('MAX_UPLOAD_BYTES') || 10 * 1024 * 1024);
    fs.mkdirSync(this.uploadDir, { recursive: true });
  }

  async findAll(query: {
    category?: string;
    clientId?: number;
    projectId?: number;
    search?: string;
  }) {
    const db = this.firebase.db;

    const [docsSnap, clientsSnap, projectsSnap, usersSnap] = await Promise.all([
      db.collection('documents').orderBy('createdAt', 'desc').limit(300).get(),
      db.collection('clients').limit(300).get(),
      db.collection('projects').limit(500).get(),
      db.collection('users').limit(50).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), { id: Number(d.id), clientCode: String(d.clientCode), name: String(d.name) });
    }
    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    for (const p of projectsSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), { id: Number(d.id), projectCode: String(d.projectCode), title: String(d.title) });
    }
    const userMap = new Map<number, { id: number; name: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name) });
    }

    let items = docsSnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((d) => (!query.category || query.category === 'ALL' ? true : d.category === query.category))
      .filter((d) => (!query.clientId ? true : Number(d.clientId) === Number(query.clientId)))
      .filter((d) => (!query.projectId ? true : Number(d.projectId) === Number(query.projectId)))
      .map((d) => {
      return {
        ...d,
        id: Number(d.id),
        client: d.clientId ? clientMap.get(Number(d.clientId)) || null : null,
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        uploadedBy: userMap.get(Number(d.uploadedById)) || null,
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      items = items.filter(
        (d: Record<string, unknown>) =>
          String(d.documentCode || '').toLowerCase().includes(s) ||
          String(d.title || '').toLowerCase().includes(s) ||
          String(d.originalName || '').toLowerCase().includes(s),
      );
    }

    return items;
  }

  async upload(
    file: Express.Multer.File,
    dto: {
      title: string;
      category: DocumentCategory;
      clientId?: number;
      projectId?: number;
      notes?: string;
    },
    actor: AuthUser,
    ip?: string,
  ) {
    if (!file) throw new BadRequestException('File is required');
    if (file.size > this.maxBytes) {
      throw new BadRequestException(
        `File exceeds maximum size of ${Math.round(this.maxBytes / (1024 * 1024))}MB`,
      );
    }
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException(`Unsupported file type: ${file.mimetype}`);
    }

    const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const storageKey = `${randomUUID()}${safeExt}`;
    const fullPath = path.join(this.uploadDir, storageKey);
    await fs.promises.writeFile(fullPath, file.buffer);

    try {
      const db = this.firebase.db;
      return await this.firebase.runTransaction(async (tx) => {
        const id = await this.firebase.nextSequence('documents', tx);
        const documentCode = formatCode('VBS-DOC', id);
        const now = new Date();
        const docRecord = {
          id,
          documentCode,
          title: dto.title.trim(),
          category: dto.category,
          clientId: dto.clientId ? Number(dto.clientId) : null,
          projectId: dto.projectId ? Number(dto.projectId) : null,
          originalName: file.originalname.slice(0, 250),
          storageKey,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          notes: dto.notes?.trim() || null,
          uploadedById: actor.id,
          createdAt: now,
          updatedAt: now,
        };

        tx.set(db.collection('documents').doc(String(id)), docRecord);
        await this.audit.log(
          {
            userId: actor.id,
            userName: actor.name,
            action: 'DOCUMENT_UPLOADED',
            entityType: 'document',
            entityId: id,
            summary: `Uploaded private document ${documentCode} — ${docRecord.title}`,
            afterData: {
              id,
              category: docRecord.category,
              originalName: docRecord.originalName,
              sizeBytes: docRecord.sizeBytes,
            },
            ipAddress: ip,
          },
          tx,
        );
        return docRecord;
      });
    } catch (err) {
      await fs.promises.unlink(fullPath).catch(() => undefined);
      throw err;
    }
  }

  async getDownloadStream(id: number, actor: AuthUser, ip?: string) {
    const snap = await this.firebase.db.collection('documents').doc(String(id)).get();
    if (!snap.exists) throw new NotFoundException('Document not found');

    const doc = serializeDoc(snap.data()!);
    const fullPath = path.join(this.uploadDir, path.basename(String(doc.storageKey)));
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Stored file not found on disk');
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'DOCUMENT_DOWNLOADED',
      entityType: 'document',
      entityId: id,
      summary: `Accessed private document ${doc.documentCode} — ${doc.title}`,
      ipAddress: ip,
    });

    return {
      doc: {
        originalName: String(doc.originalName),
        mimeType: String(doc.mimeType),
      },
      stream: fs.createReadStream(fullPath),
    };
  }
}

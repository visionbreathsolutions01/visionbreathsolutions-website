import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { NotificationType, TaskPriority, TaskStatus } from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { formatCode } from '../common/utils/money.util';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class TasksService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  async findAll(query: {
    status?: string;
    assignedToId?: number;
    projectId?: number;
    search?: string;
  }) {
    const db = this.firebase.db;
    let q: FirebaseFirestore.Query = db.collection('tasks');

    if (query.status && query.status !== 'ALL') {
      q = q.where('status', '==', query.status as TaskStatus);
    }
    if (query.assignedToId) q = q.where('assignedToId', '==', Number(query.assignedToId));
    if (query.projectId) q = q.where('projectId', '==', Number(query.projectId));

    const [tasksSnap, projectsSnap, usersSnap] = await Promise.all([
      q.limit(300).get(),
      db.collection('projects').limit(500).get(),
      db.collection('users').limit(50).get(),
    ]);

    const projMap = new Map<number, { id: number; projectCode: string; title: string }>();
    for (const p of projectsSnap.docs) {
      const d = p.data();
      projMap.set(Number(d.id), { id: Number(d.id), projectCode: String(d.projectCode), title: String(d.title) });
    }
    const userMap = new Map<number, { id: number; name: string; designation: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name), designation: String(d.designation) });
    }

    let items = tasksSnap.docs.map((doc) => {
      const d = serializeDoc(doc.data());
      return {
        ...d,
        id: Number(d.id),
        project: d.projectId ? projMap.get(Number(d.projectId)) || null : null,
        assignedTo: d.assignedToId ? userMap.get(Number(d.assignedToId)) || null : null,
        createdBy: d.createdById ? userMap.get(Number(d.createdById)) || null : null,
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      items = items.filter(
        (t: Record<string, unknown>) =>
          String(t.taskCode || '').toLowerCase().includes(s) ||
          String(t.title || '').toLowerCase().includes(s),
      );
    }

    items.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
      const ad = a.dueDate ? toDate(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bd = b.dueDate ? toDate(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      return ad - bd || Number(b.id) - Number(a.id);
    });

    return items;
  }

  async create(
    dto: {
      title: string;
      description?: string;
      projectId?: number;
      assignedToId?: number;
      priority?: TaskPriority;
      startDate?: string;
      dueDate?: string;
      status?: TaskStatus;
    },
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const task = await this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('tasks', tx);
      const taskCode = formatCode('VBS-TSK', id);
      const status = dto.status ?? TaskStatus.TODO;
      const now = new Date();
      const record = {
        id,
        taskCode,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        projectId: dto.projectId ?? null,
        assignedToId: dto.assignedToId ?? null,
        createdById: actor.id,
        priority: dto.priority ?? TaskPriority.MEDIUM,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        status,
        completionDate: status === TaskStatus.COMPLETED ? now : null,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('tasks').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'TASK_CREATED',
          entityType: 'task',
          entityId: id,
          summary: `Created task ${taskCode} — ${record.title}`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );
      return record;
    });

    if (task.assignedToId && task.assignedToId !== actor.id) {
      await this.notifications.notifyUser({
        userId: task.assignedToId,
        type: NotificationType.TASK_ASSIGNED,
        title: `New task assigned: ${task.title}`,
        message: `${task.taskCode} assigned to you by ${actor.name}.`,
        entityType: 'task',
        entityId: task.id,
      });
    }

    return task;
  }

  async update(
    id: number,
    dto: Partial<{
      title: string;
      description: string;
      projectId: number | null;
      assignedToId: number | null;
      priority: TaskPriority;
      startDate: string | null;
      dueDate: string | null;
      status: TaskStatus;
    }>,
    actor: AuthUser,
    ip?: string,
  ) {
    const ref = this.firebase.db.collection('tasks').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Task not found');

    const existing = serializeDoc(snap.data()!);
    const now = new Date();
    const updates: Record<string, unknown> = { updatedAt: now };

    if (dto.title !== undefined) updates.title = dto.title.trim();
    if (dto.description !== undefined) updates.description = dto.description?.trim() || null;
    if (dto.projectId !== undefined) updates.projectId = dto.projectId;
    if (dto.assignedToId !== undefined) updates.assignedToId = dto.assignedToId;
    if (dto.priority !== undefined) updates.priority = dto.priority;
    if (dto.startDate !== undefined) updates.startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (dto.dueDate !== undefined) updates.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (dto.status !== undefined) {
      updates.status = dto.status;
      updates.completionDate =
        dto.status === TaskStatus.COMPLETED ? existing.completionDate ?? now : null;
    }

    await ref.update(updates);
    const updated = { ...existing, ...updates };

    // Keep linked meeting action item in sync if this task originated from an approved MOM
    if (existing.meetingId) {
      const actionSnap = await this.firebase.db
        .collection('meeting_action_items')
        .where('linkedTaskId', '==', id)
        .limit(5)
        .get()
        .catch(() => null);
      if (actionSnap && !actionSnap.empty) {
        const mappedStatus =
          updated.status === TaskStatus.COMPLETED
            ? 'COMPLETED'
            : updated.status === TaskStatus.IN_PROGRESS || updated.status === TaskStatus.REVIEW
            ? 'IN_PROGRESS'
            : 'PENDING';
        await Promise.all(
          actionSnap.docs.map((d) =>
            d.ref.update({
              status: mappedStatus,
              ...(dto.assignedToId !== undefined ? { assignedToId: dto.assignedToId } : {}),
              ...(dto.dueDate !== undefined
                ? {
                    dueDate: updates.dueDate,
                    deadline: dto.dueDate ? dto.dueDate.slice(0, 10) : 'Not Specified',
                  }
                : {}),
              updatedAt: now,
            }),
          ),
        );
      }
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'TASK_UPDATED',
      entityType: 'task',
      entityId: id,
      summary: `Updated task ${existing.taskCode} (${updated.status})`,
      beforeData: existing,
      afterData: updated,
      ipAddress: ip,
    });

    if (dto.assignedToId && dto.assignedToId !== existing.assignedToId && dto.assignedToId !== actor.id) {
      await this.notifications.notifyUser({
        userId: dto.assignedToId,
        type: NotificationType.TASK_ASSIGNED,
        title: `Task assigned: ${updated.title}`,
        message: `${existing.taskCode} assigned to you by ${actor.name}.`,
        entityType: 'task',
        entityId: id,
      });
    }

    return updated;
  }
}

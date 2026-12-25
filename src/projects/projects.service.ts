import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { MilestoneStatus, NotificationType, ProjectStatus } from '../common/types/domain.enums';
import { serializeDoc } from '../common/utils/firestore.util';
import { formatCode, paiseToRupees, rupeesToPaise } from '../common/utils/money.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateProjectDto, UpdateProjectDto, UpsertMilestoneDto } from './dto/project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  private canReadAll(user: AuthUser): boolean {
    return user.roleCode === 'SUPER_ADMIN' || user.permissions.includes('projects.read_all');
  }

  private computeCollectedPaise(payments: Array<{ amountPaise?: number; entryType?: string; status?: string }>) {
    return payments
      .filter((p) => p.status === 'COMPLETED' || p.status === 'REVERSED')
      .reduce((acc, p) => {
        const amt = Number(p.amountPaise || 0);
        return p.entryType === 'REVERSAL' ? acc - amt : acc + amt;
      }, 0);
  }

  async findAll(
    user: AuthUser,
    query: {
      search?: string;
      status?: string;
      serviceId?: number;
      clientId?: number;
      partnerId?: number;
    },
  ) {
    const db = this.firebase.db;
    const q: FirebaseFirestore.Query = this.canReadAll(user)
      ? db.collection('projects').orderBy('updatedAt', 'desc').limit(300)
      : db.collection('projects').where('memberIds', 'array-contains', user.id).limit(300);

    const [projSnap, clientsSnap, servicesSnap, usersSnap, paymentsSnap] = await Promise.all([
      q.get(),
      db.collection('clients').limit(300).get(),
      db.collection('services').limit(50).get(),
      db.collection('users').limit(50).get(),
      db.collection('payments').limit(500).get(),
    ]);

    const clientMap = new Map<number, { id: number; clientCode: string; name: string }>();
    for (const c of clientsSnap.docs) {
      const d = c.data();
      clientMap.set(Number(d.id), { id: Number(d.id), clientCode: String(d.clientCode), name: String(d.name) });
    }
    const serviceMap = new Map<number, { id: number; code: string; name: string }>();
    for (const s of servicesSnap.docs) {
      const d = s.data();
      serviceMap.set(Number(d.id), { id: Number(d.id), code: String(d.code), name: String(d.name) });
    }
    const userMap = new Map<number, { id: number; name: string; designation: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), { id: Number(d.id), name: String(d.name), designation: String(d.designation) });
    }

    const paymentsByProject = new Map<number, Array<Record<string, unknown>>>();
    for (const p of paymentsSnap.docs) {
      const d = p.data();
      const pid = Number(d.projectId);
      if (!pid) continue;
      const list = paymentsByProject.get(pid) || [];
      list.push(d);
      paymentsByProject.set(pid, list);
    }

    let projects = projSnap.docs
      .map((doc) => serializeDoc(doc.data()))
      .filter((p) => !p.isArchived)
      .filter((p) => (!query.status || query.status === 'ALL' ? true : p.status === query.status))
      .filter((p) => (!query.serviceId ? true : Number(p.serviceId) === Number(query.serviceId)))
      .filter((p) => (!query.clientId ? true : Number(p.clientId) === Number(query.clientId)))
      .filter((p) => (!query.partnerId ? true : Number(p.assignedPartnerId) === Number(query.partnerId)))
      .map((p) => {
      const pid = Number(p.id);
      const valuePaise = Number(p.projectValuePaise || 0);
      const collectedPaise = this.computeCollectedPaise(paymentsByProject.get(pid) || []);
      return {
        ...p,
        id: pid,
        client: clientMap.get(Number(p.clientId)) || null,
        service: serviceMap.get(Number(p.serviceId)) || null,
        assignedPartner: p.assignedPartnerId ? userMap.get(Number(p.assignedPartnerId)) || null : null,
        projectValue: paiseToRupees(valuePaise),
        amountCollected: paiseToRupees(collectedPaise),
        outstandingBalance: paiseToRupees(Math.max(0, valuePaise - collectedPaise)),
        milestoneSummary: {
          total: Number(p.milestoneTotal || 0),
          completed: Number(p.milestoneCompleted || 0),
        },
      };
    });

    if (query.search) {
      const s = query.search.toLowerCase();
      projects = projects.filter(
        (p: Record<string, unknown>) =>
          String(p.projectCode || '').toLowerCase().includes(s) ||
          String(p.title || '').toLowerCase().includes(s) ||
          String((p.client as { name?: string })?.name || '').toLowerCase().includes(s),
      );
    }

    return projects;
  }

  async findOne(id: number, user: AuthUser) {
    const db = this.firebase.db;
    const projRef = db.collection('projects').doc(String(id));
    const snap = await projRef.get();
    if (!snap.exists) throw new NotFoundException('Project not found');

    const project = serializeDoc(snap.data()!);
    const memberIds = Array.isArray(project.memberIds) ? (project.memberIds as number[]) : [];

    if (!this.canReadAll(user)) {
      const isAssigned = project.assignedPartnerId === user.id || memberIds.includes(user.id);
      if (!isAssigned) {
        throw new ForbiddenException('You are not assigned to this project');
      }
    }

    const [
      clientSnap,
      serviceSnap,
      usersSnap,
      milestonesSnap,
      paymentsSnap,
      invoicesSnap,
      tasksSnap,
      docsSnap,
      amcSnap,
    ] = await Promise.all([
      db.collection('clients').doc(String(project.clientId)).get(),
      db.collection('services').doc(String(project.serviceId)).get(),
      db.collection('users').limit(50).get(),
      projRef.collection('milestones').orderBy('sortOrder', 'asc').limit(100).get(),
      db.collection('payments').where('projectId', '==', id).limit(200).get(),
      db.collection('invoices').where('projectId', '==', id).limit(100).get(),
      db.collection('tasks').where('projectId', '==', id).limit(200).get(),
      db.collection('documents').where('projectId', '==', id).limit(200).get(),
      db.collection('amc_contracts').where('projectId', '==', id).limit(50).get(),
    ]);

    const userMap = new Map<number, { id: number; name: string; email: string; designation: string }>();
    for (const u of usersSnap.docs) {
      const d = u.data();
      userMap.set(Number(d.id), {
        id: Number(d.id),
        name: String(d.name),
        email: String(d.email),
        designation: String(d.designation),
      });
    }

    const invMap = new Map<number, { id: number; invoiceNumber: string }>();
    const invoices = invoicesSnap.docs.map((inv) => {
      const d = serializeDoc(inv.data());
      const iid = Number(d.id);
      invMap.set(iid, { id: iid, invoiceNumber: String(d.invoiceNumber) });
      return {
        ...d,
        id: iid,
        totalAmount: paiseToRupees(d.totalAmountPaise),
        amountPaid: paiseToRupees(d.amountPaidPaise),
        balanceDue: paiseToRupees(d.balanceDuePaise),
      };
    });

    const payments: Array<Record<string, any>> = paymentsSnap.docs.map((p): Record<string, any> => {
      const d = serializeDoc(p.data());
      return {
        ...d,
        id: Number(d.id),
        amount: paiseToRupees(d.amountPaise),
        recordedBy: userMap.get(Number(d.recordedById)) || null,
        invoice: d.invoiceId ? invMap.get(Number(d.invoiceId)) || null : null,
      };
    });

    const valuePaise = Number(project.projectValuePaise || 0);
    const collectedPaise = this.computeCollectedPaise(payments);

    return {
      ...project,
      id,
      projectValue: paiseToRupees(valuePaise),
      amountCollected: paiseToRupees(collectedPaise),
      outstandingBalance: paiseToRupees(Math.max(0, valuePaise - collectedPaise)),
      client: clientSnap.exists ? serializeDoc(clientSnap.data()!) : null,
      service: serviceSnap.exists ? serializeDoc(serviceSnap.data()!) : null,
      assignedPartner: project.assignedPartnerId
        ? userMap.get(Number(project.assignedPartnerId)) || null
        : null,
      members: memberIds.map((uid) => ({ userId: uid, user: userMap.get(uid) || null })),
      milestones: milestonesSnap.docs.map((m) => {
        const md = serializeDoc(m.data());
        return {
          ...md,
          id: Number(md.id),
          amount: md.amountPaise !== null && md.amountPaise !== undefined ? paiseToRupees(md.amountPaise) : null,
        };
      }),
      payments,
      invoices,
      tasks: tasksSnap.docs.map((t) => {
        const td = serializeDoc(t.data());
        return { ...td, assignedTo: td.assignedToId ? userMap.get(Number(td.assignedToId)) || null : null };
      }),
      documents: docsSnap.docs.map((doc) => {
        const dd = serializeDoc(doc.data());
        return { ...dd, uploadedBy: userMap.get(Number(dd.uploadedById)) || null };
      }),
      amcContracts: amcSnap.docs.map((a) => {
        const ad = serializeDoc(a.data());
        return { ...ad, amount: paiseToRupees(ad.amountPaise) };
      }),
    };
  }

  async create(dto: CreateProjectDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const [clientSnap, serviceSnap] = await Promise.all([
      db.collection('clients').doc(String(dto.clientId)).get(),
      db.collection('services').doc(String(dto.serviceId)).get(),
    ]);
    if (!clientSnap.exists) throw new NotFoundException('Client not found');
    if (!serviceSnap.exists) throw new NotFoundException('Service not found');

    const clientData = serializeDoc(clientSnap.data()!);
    const serviceData = serializeDoc(serviceSnap.data()!);

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence('projects', tx);
      const projectCode = formatCode('VBS-PRJ', id);
      const assignedPartnerId = dto.assignedPartnerId ?? actor.id;
      const memberSet = new Set<number>(dto.memberIds || []);
      if (assignedPartnerId) memberSet.add(assignedPartnerId);

      const now = new Date();
      const projectValuePaise = rupeesToPaise(dto.projectValue);

      const record = {
        id,
        projectCode,
        title: dto.title.trim(),
        clientId: dto.clientId,
        serviceId: dto.serviceId,
        description: dto.description?.trim() || null,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        expectedDeliveryDate: dto.expectedDeliveryDate ? new Date(dto.expectedDeliveryDate) : null,
        actualCompletionDate: dto.actualCompletionDate ? new Date(dto.actualCompletionDate) : null,
        projectValuePaise,
        assignedPartnerId,
        memberIds: Array.from(memberSet),
        status: dto.status ?? ProjectStatus.ENQUIRY,
        deliverables: dto.deliverables?.trim() || null,
        paymentSchedule: dto.paymentSchedule?.trim() || null,
        internalNotes: dto.internalNotes?.trim() || null,
        isArchived: false,
        milestoneTotal: 0,
        milestoneCompleted: 0,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(db.collection('projects').doc(String(id)), record);
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'PROJECT_CREATED',
          entityType: 'project',
          entityId: id,
          summary: `Created project ${projectCode} — ${record.title} (${clientData.name})`,
          afterData: record,
          ipAddress: ip,
        },
        tx,
      );

      return {
        ...record,
        projectValue: paiseToRupees(projectValuePaise),
        client: clientData,
        service: serviceData,
      };
    });
  }

  async update(id: number, dto: UpdateProjectDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const ref = db.collection('projects').doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw new NotFoundException('Project not found');

    const existing = serializeDoc(snap.data()!);
    const updated = await this.firebase.runTransaction(async (tx) => {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (dto.title !== undefined) updates.title = dto.title.trim();
      if (dto.clientId !== undefined) updates.clientId = dto.clientId;
      if (dto.serviceId !== undefined) updates.serviceId = dto.serviceId;
      if (dto.description !== undefined) updates.description = dto.description?.trim() || null;
      if (dto.startDate !== undefined) updates.startDate = dto.startDate ? new Date(dto.startDate) : null;
      if (dto.expectedDeliveryDate !== undefined) {
        updates.expectedDeliveryDate = dto.expectedDeliveryDate ? new Date(dto.expectedDeliveryDate) : null;
      }
      if (dto.actualCompletionDate !== undefined) {
        updates.actualCompletionDate = dto.actualCompletionDate ? new Date(dto.actualCompletionDate) : null;
      }
      if (dto.projectValue !== undefined) {
        updates.projectValuePaise = rupeesToPaise(dto.projectValue);
      }
      if (dto.assignedPartnerId !== undefined) updates.assignedPartnerId = dto.assignedPartnerId;
      if (dto.status !== undefined) updates.status = dto.status;
      if (dto.deliverables !== undefined) updates.deliverables = dto.deliverables?.trim() || null;
      if (dto.paymentSchedule !== undefined) updates.paymentSchedule = dto.paymentSchedule?.trim() || null;
      if (dto.internalNotes !== undefined) updates.internalNotes = dto.internalNotes?.trim() || null;

      if (dto.memberIds !== undefined || dto.assignedPartnerId !== undefined) {
        const baseMembers = dto.memberIds ?? (Array.isArray(existing.memberIds) ? (existing.memberIds as number[]) : []);
        const memberSet = new Set<number>(baseMembers);
        const partnerId = dto.assignedPartnerId !== undefined ? dto.assignedPartnerId : existing.assignedPartnerId;
        if (partnerId) memberSet.add(Number(partnerId));
        updates.memberIds = Array.from(memberSet);
      }

      tx.update(ref, updates);
      const merged = { ...existing, ...updates };
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'PROJECT_UPDATED',
          entityType: 'project',
          entityId: id,
          summary: `Updated project ${existing.projectCode} — ${merged.title}`,
          beforeData: existing,
          afterData: merged,
          ipAddress: ip,
        },
        tx,
      );
      return merged;
    });

    if (existing.status !== 'COMPLETED' && updated.status === 'COMPLETED') {
      await this.notifications.notifyUsersWithPermission('projects.read', {
        type: NotificationType.PROJECT_COMPLETED,
        title: `Project completed: ${updated.title}`,
        message: `${existing.projectCode} marked Completed by ${actor.name}.`,
        entityType: 'project',
        entityId: id,
        dedupeKeyPrefix: `project-completed:${id}`,
      });
    }

    return {
      ...updated,
      projectValue: paiseToRupees(updated.projectValuePaise),
    };
  }

  async addMilestone(projectId: number, dto: UpsertMilestoneDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const projRef = db.collection('projects').doc(String(projectId));
    const projSnap = await projRef.get();
    if (!projSnap.exists) throw new NotFoundException('Project not found');
    const project = projSnap.data()!;

    return this.firebase.runTransaction(async (tx) => {
      const id = await this.firebase.nextSequence(`project_milestones_${projectId}`, tx);
      const status = dto.status ?? MilestoneStatus.PENDING;
      const now = new Date();
      const amountPaise = dto.amount !== undefined && dto.amount !== null ? rupeesToPaise(dto.amount) : null;
      const milestone = {
        id,
        projectId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        completedAt: status === MilestoneStatus.COMPLETED ? now : null,
        amountPaise,
        status,
        sortOrder: id,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(projRef.collection('milestones').doc(String(id)), milestone);
      tx.update(projRef, {
        milestoneTotal: Number(project.milestoneTotal || 0) + 1,
        milestoneCompleted:
          Number(project.milestoneCompleted || 0) + (status === MilestoneStatus.COMPLETED ? 1 : 0),
        updatedAt: now,
      });

      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'MILESTONE_CREATED',
          entityType: 'project',
          entityId: projectId,
          summary: `Added milestone "${milestone.title}" to ${project.projectCode}`,
          afterData: milestone,
          ipAddress: ip,
        },
        tx,
      );

      return {
        ...milestone,
        amount: amountPaise !== null ? paiseToRupees(amountPaise) : null,
      };
    });
  }

  async updateMilestone(
    projectId: number,
    milestoneId: number,
    dto: Partial<UpsertMilestoneDto>,
    actor: AuthUser,
    ip?: string,
  ) {
    const db = this.firebase.db;
    const projRef = db.collection('projects').doc(String(projectId));
    const msRef = projRef.collection('milestones').doc(String(milestoneId));

    return this.firebase.runTransaction(async (tx) => {
      const [projSnap, msSnap] = await Promise.all([tx.get(projRef), tx.get(msRef)]);
      if (!projSnap.exists) throw new NotFoundException('Project not found');
      if (!msSnap.exists) throw new NotFoundException('Milestone not found');

      const existing = serializeDoc(msSnap.data()!);
      const proj = projSnap.data()!;
      const now = new Date();

      const updates: Record<string, unknown> = { updatedAt: now };
      if (dto.title !== undefined) updates.title = dto.title.trim();
      if (dto.description !== undefined) updates.description = dto.description?.trim() || null;
      if (dto.dueDate !== undefined) updates.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
      if (dto.amount !== undefined) {
        updates.amountPaise = dto.amount !== null ? rupeesToPaise(dto.amount) : null;
      }
      if (dto.status !== undefined) {
        updates.status = dto.status;
        updates.completedAt =
          dto.status === MilestoneStatus.COMPLETED ? existing.completedAt ?? now : null;
      }

      tx.update(msRef, updates);

      if (dto.status !== undefined && dto.status !== existing.status) {
        let completedDelta = 0;
        if (existing.status !== MilestoneStatus.COMPLETED && dto.status === MilestoneStatus.COMPLETED) {
          completedDelta = 1;
        } else if (existing.status === MilestoneStatus.COMPLETED && dto.status !== MilestoneStatus.COMPLETED) {
          completedDelta = -1;
        }
        if (completedDelta !== 0) {
          tx.update(projRef, {
            milestoneCompleted: Math.max(0, Number(proj.milestoneCompleted || 0) + completedDelta),
            updatedAt: now,
          });
        }
      }

      const merged = { ...existing, ...updates };
      await this.audit.log(
        {
          userId: actor.id,
          userName: actor.name,
          action: 'MILESTONE_UPDATED',
          entityType: 'project',
          entityId: projectId,
          summary: `Updated milestone "${merged.title}"`,
          beforeData: existing,
          afterData: merged,
          ipAddress: ip,
        },
        tx,
      );

      return {
        ...merged,
        amount:
          merged.amountPaise !== null && merged.amountPaise !== undefined
            ? paiseToRupees(merged.amountPaise)
            : null,
      };
    });
  }
}

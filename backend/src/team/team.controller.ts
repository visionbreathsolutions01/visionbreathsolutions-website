import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { serializeDoc } from '../common/utils/firestore.util';

@ApiTags('Team')
@Controller('team')
export class TeamController {
  constructor(private readonly firebase: FirebaseService) {}

  @Get()
  @RequirePermissions('team.read')
  async getTeamOverview() {
    const db = this.firebase.db;
    const [usersSnap, rolesSnap, projectsSnap, tasksSnap, logsSnap] = await Promise.all([
      db.collection('users').orderBy('id', 'asc').limit(50).get(),
      db.collection('roles').limit(20).get(),
      db.collection('projects').where('isArchived', '==', false).limit(500).get(),
      db.collection('tasks').limit(500).get(),
      db.collection('activity_logs').orderBy('createdAt', 'desc').limit(100).get(),
    ]);

    const roleMap = new Map<number, { id: number; code: string; name: string }>();
    for (const r of rolesSnap.docs) {
      const d = r.data();
      roleMap.set(Number(d.id), { id: Number(d.id), code: String(d.code), name: String(d.name) });
    }

    const projectsByPartner = new Map<number, Array<Record<string, unknown>>>();
    for (const p of projectsSnap.docs) {
      const d = p.data();
      const pid = Number(d.assignedPartnerId);
      if (!pid) continue;
      const list = projectsByPartner.get(pid) || [];
      list.push({ id: Number(d.id), projectCode: d.projectCode, title: d.title, status: d.status });
      projectsByPartner.set(pid, list);
    }

    const tasksByUser = new Map<number, Array<Record<string, unknown>>>();
    for (const t of tasksSnap.docs) {
      const d = serializeDoc(t.data());
      const uid = Number(d.assignedToId);
      if (!uid) continue;
      const list = tasksByUser.get(uid) || [];
      list.push({
        id: Number(d.id),
        taskCode: d.taskCode,
        title: d.title,
        status: d.status,
        priority: d.priority,
        dueDate: d.dueDate ?? null,
      });
      tasksByUser.set(uid, list);
    }

    const logsByUser = new Map<number, Array<Record<string, unknown>>>();
    for (const l of logsSnap.docs) {
      const d = serializeDoc(l.data());
      const uid = Number(d.userId);
      if (!uid) continue;
      const list = logsByUser.get(uid) || [];
      if (list.length < 10) {
        list.push({ id: l.id, ...d });
        logsByUser.set(uid, list);
      }
    }

    return usersSnap.docs.map((doc) => {
      const u = serializeDoc(doc.data());
      const uid = Number(u.id);
      const assignedProjects = projectsByPartner.get(uid) || [];
      const assignedTasks = tasksByUser.get(uid) || [];
      return {
        id: uid,
        name: u.name,
        email: u.email,
        designation: u.designation,
        isActive: Boolean(u.isActive),
        lastLoginAt: u.lastLoginAt ?? null,
        role: roleMap.get(Number(u.roleId)) || null,
        assignedProjects,
        assignedTasks,
        taskStats: {
          total: assignedTasks.length,
          completed: assignedTasks.filter((t) => t.status === 'COMPLETED').length,
          pending: assignedTasks.filter((t) =>
            ['TODO', 'IN_PROGRESS', 'REVIEW'].includes(String(t.status)),
          ).length,
        },
        recentActivity: logsByUser.get(uid) || [],
      };
    });
  }
}

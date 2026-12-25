import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { MeetingPrivacy } from '../common/types/domain.enums';
import { serializeDoc } from '../common/utils/firestore.util';

export interface DirectoryUser {
  id: number;
  name: string;
  email: string;
  designation: string;
  roleId: number;
  roleCode: string;
  isActive: boolean;
}

export function isAdminUser(user: AuthUser): boolean {
  return (
    user.roleCode === 'SUPER_ADMIN' ||
    user.permissions.includes('meetings.manage_all') ||
    user.permissions.includes('mom.approve')
  );
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export async function loadUserDirectoryMap(
  firebase: FirebaseService,
): Promise<Map<number, DirectoryUser>> {
  const snap = await firebase.db.collection('users').limit(200).get();
  const map = new Map<number, DirectoryUser>();
  for (const doc of snap.docs) {
    const d = doc.data();
    const id = Number(d.id);
    if (!id) continue;
    map.set(id, {
      id,
      name: String(d.name || ''),
      email: String(d.email || ''),
      designation: String(d.designation || ''),
      roleId: Number(d.roleId || 0),
      roleCode: String(d.roleCode || ''),
      isActive: Boolean(d.isActive),
    });
  }
  return map;
}

export async function assertConversationMember(
  firebase: FirebaseService,
  conversationId: string,
  userId: number,
) {
  const ref = firebase.db.collection('conversations').doc(conversationId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new NotFoundException('Conversation not found');
  }
  const conv = serializeDoc(snap.data()!);
  const participantIds = Array.isArray(conv.participantIds)
    ? conv.participantIds.map(Number)
    : [];
  if (!participantIds.includes(userId)) {
    throw new ForbiddenException('You are not a participant of this conversation');
  }
  return { ref, conv, participantIds };
}

export async function assertMeetingAccess(
  firebase: FirebaseService,
  meetingId: number,
  user: AuthUser,
  options: { requireParticipantForPrivate?: boolean; requireHostOrAdmin?: boolean } = {},
) {
  const ref = firebase.db.collection('meetings').doc(String(meetingId));
  const snap = await ref.get();
  if (!snap.exists) {
    throw new NotFoundException('Meeting not found');
  }
  const meeting = serializeDoc(snap.data()!);
  const participantIds = Array.isArray(meeting.participantIds)
    ? meeting.participantIds.map(Number)
    : [];
  const organizerId = Number(meeting.organizerId);
  const isMember = organizerId === user.id || participantIds.includes(user.id);
  const admin = isAdminUser(user);

  if (options.requireHostOrAdmin) {
    if (organizerId !== user.id && !admin) {
      throw new ForbiddenException('Only the meeting organizer or Super Admin can perform this action');
    }
    return { ref, meeting, participantIds, isMember, admin };
  }

  if (meeting.privacy === MeetingPrivacy.PRIVATE) {
    if (options.requireParticipantForPrivate ? !isMember : !isMember && !admin) {
      throw new ForbiddenException('You are not authorized to access this private meeting');
    }
  }

  return { ref, meeting, participantIds, isMember, admin };
}

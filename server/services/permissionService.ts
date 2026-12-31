import { prisma } from '../lib/prisma.ts';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_DEFINITIONS,
  resolveEffectivePermissions,
  sanitizePermissionPatch,
  type PermissionKey,
  type PermissionMap,
} from '../lib/permissions.ts';
import { auditService } from './auditService.ts';
import type { PublicUserDTO } from './authService.ts';

export const permissionService = {
  async getEffectivePermissions(user: { id: string; role: string }): Promise<PermissionMap> {
    if (user.role === 'super_admin') {
      return resolveEffectivePermissions('super_admin');
    }
    const row = await prisma.userPermission.findUnique({
      where: { userId: user.id },
      select: { permissionsJson: true },
    });
    return resolveEffectivePermissions(user.role, row?.permissionsJson);
  },

  async hasPermission(user: { id: string; role: string }, key: PermissionKey): Promise<boolean> {
    if (user.role === 'super_admin') return true;
    const perms = await this.getEffectivePermissions(user);
    return Boolean(perms[key]);
  },

  async getUserPermissionProfile(userId: string) {
    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, userCode: true, name: true, email: true, role: true, status: true },
    });
    if (!target) throw Object.assign(new Error('User not found.'), { status: 404 });

    const row = await prisma.userPermission.findUnique({
      where: { userId: target.id },
    });

    const effective = resolveEffectivePermissions(target.role, row?.permissionsJson);
    let overrides: Record<string, boolean> = {};
    if (row?.permissionsJson) {
      try {
        const parsed = JSON.parse(row.permissionsJson) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          overrides = sanitizePermissionPatch(parsed) as Record<string, boolean>;
        }
      } catch {
        overrides = {};
      }
    }

    return {
      user: target,
      permissions: effective,
      overrides,
      updatedByName: row?.updatedByName || '',
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
      definitions: PERMISSION_DEFINITIONS,
    };
  },

  async updateUserPermissions(params: {
    userId: string;
    patch: Record<string, unknown>;
    actor: PublicUserDTO;
    ipAddress: string;
  }) {
    if (params.actor.role !== 'super_admin') {
      throw Object.assign(new Error('Only Super Admin can modify permissions.'), { status: 403 });
    }

    const target = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { id: true, email: true, name: true, role: true, status: true },
    });
    if (!target) throw Object.assign(new Error('User not found.'), { status: 404 });
    if (target.role === 'super_admin') {
      throw Object.assign(new Error('Super Admin permissions cannot be restricted.'), { status: 400 });
    }

    const cleanPatch = sanitizePermissionPatch(params.patch);
    const existing = await prisma.userPermission.findUnique({ where: { userId: target.id } });

    const prevEffective = resolveEffectivePermissions(target.role, existing?.permissionsJson);
    let prevOverrides: Partial<PermissionMap> = {};
    if (existing?.permissionsJson) {
      try {
        prevOverrides = sanitizePermissionPatch(JSON.parse(existing.permissionsJson));
      } catch {
        prevOverrides = {};
      }
    }

    const mergedOverrides: Partial<PermissionMap> = { ...prevOverrides };
    for (const key of ALL_PERMISSION_KEYS) {
      if (typeof cleanPatch[key] === 'boolean') {
        // Non-director users can only customize communication permissions (never Director monitoring views)
        const def = PERMISSION_DEFINITIONS.find((d) => d.key === key);
        if (def?.directorOnly && target.role !== 'director') continue;
        mergedOverrides[key] = cleanPatch[key];
      }
    }

    const nextEffective = resolveEffectivePermissions(target.role, JSON.stringify(mergedOverrides));

    const changedKeys = ALL_PERMISSION_KEYS.filter((k) => prevEffective[k] !== nextEffective[k]);
    const hasDirectorChange = changedKeys.some(
      (k) => PERMISSION_DEFINITIONS.find((d) => d.key === k)?.group === 'director_monitoring',
    );
    const hasCommChange = changedKeys.some(
      (k) => PERMISSION_DEFINITIONS.find((d) => d.key === k)?.group === 'communication',
    );

    const saved = await prisma.userPermission.upsert({
      where: { userId: target.id },
      create: {
        userId: target.id,
        permissionsJson: JSON.stringify(mergedOverrides),
        updatedById: params.actor.id,
        updatedByName: params.actor.name,
      },
      update: {
        permissionsJson: JSON.stringify(mergedOverrides),
        updatedById: params.actor.id,
        updatedByName: params.actor.name,
      },
    });

    if (changedKeys.length > 0) {
      const prevDiff: Record<string, boolean> = {};
      const nextDiff: Record<string, boolean> = {};
      for (const k of changedKeys) {
        prevDiff[k] = prevEffective[k];
        nextDiff[k] = nextEffective[k];
      }

      if (hasDirectorChange) {
        await auditService.log({
          event: 'director_permission_updated',
          module: 'permissions',
          recordId: target.id,
          actorUserId: params.actor.id,
          targetUserId: target.id,
          actorEmail: params.actor.email,
          targetEmail: target.email,
          previousValue: prevDiff,
          newValue: nextDiff,
          details: { role: target.role, changedKeys },
          ipAddress: params.ipAddress,
        });
      }

      if (hasCommChange) {
        await auditService.log({
          event: 'comm_permission_updated',
          module: 'permissions',
          recordId: target.id,
          actorUserId: params.actor.id,
          targetUserId: target.id,
          actorEmail: params.actor.email,
          targetEmail: target.email,
          previousValue: prevDiff,
          newValue: nextDiff,
          details: { role: target.role, changedKeys },
          ipAddress: params.ipAddress,
        });
      }
    }

    return {
      user: target,
      permissions: nextEffective,
      overrides: mergedOverrides,
      updatedByName: saved.updatedByName,
      updatedAt: saved.updatedAt.toISOString(),
      definitions: PERMISSION_DEFINITIONS,
    };
  },
};

import { Router } from 'express';
import { z } from 'zod';
import { getClientIp } from '../lib/security.ts';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.ts';
import { permissionService } from '../services/permissionService.ts';

export const permissionsRouter = Router();

permissionsRouter.use(requireAuth);

// Current authenticated user's effective permissions (fresh from DB on every call)
permissionsRouter.get('/me', async (req: AuthenticatedRequest, res) => {
  try {
    const permissions = await permissionService.getEffectivePermissions(req.authUser!);
    res.json({ permissions, role: req.authUser!.role });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Super Admin: read any user's permission profile
permissionsRouter.get('/users/:id', requireRole('super_admin'), async (req, res) => {
  try {
    const profile = await permissionService.getUserPermissionProfile(req.params.id);
    res.json(profile);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

const patchSchema = z.object({
  permissions: z.record(z.string(), z.boolean()),
});

// Super Admin: update granular Director / Communication permissions for a user
permissionsRouter.put('/users/:id', requireRole('super_admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid permissions payload.' });
    }
    const profile = await permissionService.updateUserPermissions({
      userId: req.params.id,
      patch: parsed.data.permissions,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.json(profile);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

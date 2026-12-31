import { Router } from 'express';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.ts';
import { directorService } from '../services/directorService.ts';

export const directorRouter = Router();

// Strictly read-only monitoring endpoints for Director (with Super Admin permissions) and Super Admin
directorRouter.use(requireAuth, requireRole('super_admin', 'director'));

directorRouter.get('/dashboard', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await directorService.getDashboardSummary(req.authUser!, {
      period: typeof req.query.period === 'string' ? req.query.period : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      employee: typeof req.query.employee === 'string' ? req.query.employee : undefined,
      product: typeof req.query.product === 'string' ? req.query.product : undefined,
      campaign: typeof req.query.campaign === 'string' ? req.query.campaign : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
    });
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

directorRouter.get('/employees', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await directorService.getEmployeeOverview(req.authUser!, {
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

directorRouter.get('/employees/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await directorService.getEmployeeDetail(req.authUser!, req.params.id);
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

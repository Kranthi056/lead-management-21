import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { stateAnalysisService } from '../services/stateAnalysisService.ts';

export const stateAnalysisRouter = Router();

stateAnalysisRouter.use(requireAuth);

stateAnalysisRouter.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    const dim = req.query.dimension === 'institution' ? 'institution' : 'lead';
    const data = await stateAnalysisService.analyze(req.authUser!, {
      dimension: dim,
      leadState: typeof req.query.leadState === 'string' ? req.query.leadState : undefined,
      institutionState: typeof req.query.institutionState === 'string' ? req.query.institutionState : undefined,
      city: typeof req.query.city === 'string' ? req.query.city : undefined,
      district: typeof req.query.district === 'string' ? req.query.district : undefined,
      product: typeof req.query.product === 'string' ? req.query.product : undefined,
      campaign: typeof req.query.campaign === 'string' ? req.query.campaign : undefined,
      source: typeof req.query.source === 'string' ? req.query.source : undefined,
      employee: typeof req.query.employee === 'string' ? req.query.employee : undefined,
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      period: typeof req.query.period === 'string' ? req.query.period : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    });
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

import { Router } from 'express';
import { z } from 'zod';
import { getClientIp } from '../lib/security.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { communicationService } from '../services/communicationService.ts';

export const communicationRouter = Router();

communicationRouter.use(requireAuth);

const attachmentSchema = z
  .object({
    name: z.string().max(150),
    mime: z.string().max(120),
    dataBase64: z.string(),
  })
  .optional();

const createSchema = z.object({
  subject: z.string().trim().min(2, 'Message title is required').max(200),
  body: z.string().trim().min(1, 'Message content is required').max(8000),
  recipientMode: z.enum(['everyone', 'role', 'selected', 'individual']),
  targetRoles: z.array(z.string()).optional(),
  recipientIds: z.array(z.string()).optional(),
  priority: z.enum(['normal', 'high', 'urgent']).optional().default('normal'),
  acknowledgementRequired: z.boolean().optional().default(false),
  attachment: attachmentSchema,
});

const replySchema = z.object({
  body: z.string().trim().min(1, 'Reply content is required').max(8000),
  attachment: attachmentSchema,
});

communicationRouter.get('/recipients', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await communicationService.listRecipients(req.authUser!);
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

communicationRouter.get('/conversations', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await communicationService.listConversations(req.authUser!, {
      box: typeof req.query.box === 'string' ? req.query.box : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      sender: typeof req.query.sender === 'string' ? req.query.sender : undefined,
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      readStatus: typeof req.query.readStatus === 'string' ? req.query.readStatus : undefined,
      ackStatus: typeof req.query.ackStatus === 'string' ? req.query.ackStatus : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    });
    res.json(data);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

communicationRouter.post('/conversations', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message payload.' });
    }
    const conv = await communicationService.createConversation(req.authUser!, parsed.data, getClientIp(req));
    res.status(201).json({ conversation: conv });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.get('/conversations/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const conversation = await communicationService.getConversation(req.authUser!, req.params.id);
    res.json({ conversation });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 404).json({ error: e.message });
  }
});

communicationRouter.post('/conversations/:id/replies', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reply payload.' });
    }
    const conversation = await communicationService.replyToConversation(
      req.authUser!,
      req.params.id,
      parsed.data,
      getClientIp(req),
    );
    res.status(201).json({ conversation });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.post('/conversations/:id/read', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await communicationService.markRead(req.authUser!, req.params.id, getClientIp(req));
    res.json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.post('/conversations/:id/acknowledge', async (req: AuthenticatedRequest, res) => {
  try {
    const conversation = await communicationService.acknowledge(req.authUser!, req.params.id, getClientIp(req));
    res.json({ conversation });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.post('/conversations/:id/remind', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await communicationService.sendAckReminder(req.authUser!, req.params.id, getClientIp(req));
    res.json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.get('/messages/:id/attachment', async (req: AuthenticatedRequest, res) => {
  try {
    const file = await communicationService.getMessageAttachment(req.authUser!, req.params.id);
    const safeFilename = file.name.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 404).json({ error: e.message });
  }
});

// Notifications endpoints
communicationRouter.get('/notifications', async (req: AuthenticatedRequest, res) => {
  try {
    const data = await communicationService.listNotifications(req.authUser!);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

communicationRouter.post('/notifications/:id/read', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await communicationService.markNotificationRead(req.authUser!, req.params.id);
    res.json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 400).json({ error: e.message });
  }
});

communicationRouter.post('/notifications/read-all', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await communicationService.markAllNotificationsRead(req.authUser!);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

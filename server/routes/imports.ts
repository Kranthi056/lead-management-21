import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { getClientIp } from '../lib/security.ts';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  ALLOWED_EXTENSIONS,
  MAX_FILE_BYTES,
  ensureUploadDir,
  importBatchService,
  resolveSafeUploadPath,
} from '../services/importBatchService.ts';
import { allocationService } from '../services/allocationService.ts';

export const importsRouter = Router();

// Strictly Super Admin & Marketing Manager ONLY.
importsRouter.use(requireAuth, requireRole('super_admin', 'marketing_manager'));

const uploadSchema = z.object({
  productId: z.string().trim().optional().default(''),
  sheetName: z.string().trim().min(2, 'Sheet Name is required.').max(160),
  description: z.string().trim().max(500).optional(),
  templateId: z.string().trim().optional(),
  templateVersionId: z.string().trim().optional(),
  filename: z.string().trim().min(1, 'Original filename is required.').max(240),
  mimeType: z.string().trim().max(120).optional(),
  base64Content: z.string().min(1, 'File content is required.'),
});

const mappingSchema = z.object({
  headerRowIndex: z.number().int().min(0).max(50).optional(),
  mapping: z.record(z.string(), z.number().int().min(0).max(200).nullable().optional()),
});

const confirmSchema = z.object({
  existingAction: z.enum(['merge_empty', 'skip_existing']).default('merge_empty'),
  includePossibleDuplicates: z.boolean().default(false),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const allocateSchema = z.object({
  mode: z.enum(['single', 'round_robin', 'custom_counts', 'manual']),
  leadIds: z.array(z.string().min(1)).default([]),
  employeeIds: z.array(z.string().min(1)).optional(),
  customCounts: z
    .array(
      z.object({
        employeeId: z.string().min(1),
        count: z.number().int().min(0).max(10000),
      }),
    )
    .optional(),
  manualAssignments: z
    .array(
      z.object({
        leadId: z.string().min(1),
        employeeId: z.string().min(1),
      }),
    )
    .optional(),
  allowReassign: z.boolean().optional().default(false),
  note: z.string().trim().max(400).optional(),
});

function safeDecodeHeader(raw: string | string[] | undefined): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val).trim();
  } catch {
    return String(val).trim();
  }
}

importsRouter.get('/employees', async (_req, res) => {
  try {
    const employees = await allocationService.getEligibleEmployees();
    res.json({ employees });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

importsRouter.get('/batches', async (req: AuthenticatedRequest, res) => {
  try {
    const batches = await importBatchService.listBatches(req.authUser!);
    res.json({ batches });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/**
 * Streaming raw-binary upload endpoint supporting up to 100 MB directly to disk.
 * Returns HTTP 202 immediately while analysis & duplicate checking run in background.
 */
importsRouter.post('/batches/upload-stream', async (req: AuthenticatedRequest, res) => {
  const originalFilename = path.basename(safeDecodeHeader(req.headers['x-filename']));
  const sheetName = safeDecodeHeader(req.headers['x-sheet-name']);
  const productId = safeDecodeHeader(req.headers['x-product-id']);
  const description = safeDecodeHeader(req.headers['x-description']);
  const templateId = safeDecodeHeader(req.headers['x-template-id']);
  const templateVersionId = safeDecodeHeader(req.headers['x-template-version-id']);
  const mimeType = safeDecodeHeader(req.headers['x-mime-type']) || String(req.headers['content-type'] || 'application/octet-stream');

  if (!originalFilename) {
    return res.status(400).json({ error: 'Original filename header (x-filename) is required.' });
  }
  const ext = path.extname(originalFilename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return res.status(400).json({ error: `Unsupported file type "${ext || 'unknown'}". Upload .xlsx, .xlsm, .xls, or .csv.` });
  }
  if (sheetName.length < 2) {
    return res.status(400).json({ error: 'Sheet Name is required (at least 2 characters).' });
  }

  ensureUploadDir();
  const storageFilename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
  let targetPath = '';
  try {
    targetPath = resolveSafeUploadPath(storageFilename);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status || 400).json({ error: e.message });
  }

  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > MAX_FILE_BYTES) {
    return res.status(413).json({ error: 'File exceeds the 100 MB maximum upload size.' });
  }

  let receivedBytes = 0;
  let aborted = false;
  const writeStream = fs.createWriteStream(targetPath);

  const cleanupFile = () => {
    try {
      if (targetPath && fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    } catch {
      // ignore
    }
  };

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_FILE_BYTES) {
      aborted = true;
      writeStream.destroy();
      cleanupFile();
      res.status(413).json({ error: 'File exceeds the 100 MB maximum upload size.' });
      req.destroy();
    }
  });

  req.on('error', (err) => {
    if (aborted) return;
    aborted = true;
    writeStream.destroy();
    cleanupFile();
    if (!res.headersSent) {
      res.status(500).json({ error: `Upload stream error: ${err.message}` });
    }
  });

  writeStream.on('error', (err) => {
    if (aborted) return;
    aborted = true;
    cleanupFile();
    if (!res.headersSent) {
      res.status(500).json({ error: `Could not store uploaded file: ${err.message}` });
    }
  });

  writeStream.on('finish', async () => {
    if (aborted) return;
    try {
      const batch = await importBatchService.createBatchFromStreamedFile({
        productId: productId || undefined,
        sheetName,
        description: description || undefined,
        templateId: templateId || undefined,
        templateVersionId: templateVersionId || undefined,
        originalFilename,
        storageFilename,
        mimeType,
        fileSizeBytes: receivedBytes,
        actor: req.authUser!,
        ipAddress: getClientIp(req),
      });
      res.status(202).json({ batch });
    } catch (err) {
      cleanupFile();
      const e = err as Error & { status?: number };
      if (!res.headersSent) {
        res.status(e.status || 500).json({ error: e.message });
      }
    }
  });

  req.pipe(writeStream);
});

importsRouter.post('/batches/upload', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload payload.' });
    }
    const batch = await importBatchService.uploadAndProcess({
      ...parsed.data,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.status(202).json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.get('/batches/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const batch = await importBatchService.getBatchDetail(req.params.id, req.authUser!);
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.get('/batches/:id/rows', async (req: AuthenticatedRequest, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const pageSize = Number(req.query.pageSize) || 50;
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const worksheetId = typeof req.query.worksheetId === 'string' && req.query.worksheetId.trim()
      ? req.query.worksheetId.trim()
      : undefined;
    const result = await importBatchService.getBatchRows({
      batchId: req.params.id,
      worksheetId,
      actor: req.authUser!,
      page,
      pageSize,
      filter,
      search,
    });
    res.json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.patch('/batches/:id/worksheets/select-all', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = z.object({ mode: z.enum(['eligible', 'all_non_empty', 'none']) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid select-all mode.' });
    }
    const batch = await importBatchService.selectAllWorksheets({
      batchId: req.params.id,
      mode: parsed.data.mode,
      actor: req.authUser!,
    });
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.patch('/batches/:id/worksheets/:wsId/mapping', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = mappingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid worksheet mapping update.' });
    }
    const batch = await importBatchService.updateWorksheetMapping({
      batchId: req.params.id,
      worksheetId: req.params.wsId,
      headerRowIndex: parsed.data.headerRowIndex,
      mapping: parsed.data.mapping,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.patch('/batches/:id/worksheets/:wsId/selection', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = z.object({ selected: z.boolean() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Boolean "selected" field is required.' });
    }
    const batch = await importBatchService.updateWorksheetSelection({
      batchId: req.params.id,
      worksheetId: req.params.wsId,
      selected: parsed.data.selected,
      actor: req.authUser!,
    });
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.post('/batches/:id/worksheets/:wsId/retry', async (req: AuthenticatedRequest, res) => {
  try {
    const batch = await importBatchService.retryWorksheet({
      batchId: req.params.id,
      worksheetId: req.params.wsId,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.status(202).json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.patch('/batches/:id/mapping', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = mappingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid mapping update.' });
    }
    const batch = await importBatchService.updateMappingAndReprocess({
      batchId: req.params.id,
      headerRowIndex: parsed.data.headerRowIndex,
      mapping: parsed.data.mapping,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.status(202).json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.post('/batches/:id/confirm', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = confirmSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid confirmation request.' });
    }
    const batch = await importBatchService.confirmImport({
      batchId: req.params.id,
      existingAction: parsed.data.existingAction,
      includePossibleDuplicates: parsed.data.includePossibleDuplicates,
      idempotencyKey: parsed.data.idempotencyKey,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.status(202).json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.post('/batches/:id/cancel', async (req: AuthenticatedRequest, res) => {
  try {
    const batch = await importBatchService.cancelBatch(req.params.id, req.authUser!);
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.post('/batches/:id/retry', async (req: AuthenticatedRequest, res) => {
  try {
    const batch = await importBatchService.retryBatch(req.params.id, req.authUser!, getClientIp(req));
    res.status(202).json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

importsRouter.post('/batches/:id/allocate', async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = allocateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid allocation request.' });
    }
    const batch = await importBatchService.allocateLeads({
      batchId: req.params.id,
      ...parsed.data,
      actor: req.authUser!,
      ipAddress: getClientIp(req),
    });
    res.json({ batch });
  } catch (err) {
    const e = err as Error & { status?: number; code?: string; alreadyAssignedLeads?: unknown };
    res.status(e.status || 500).json({
      error: e.message,
      ...(e.code ? { code: e.code } : {}),
      ...(e.alreadyAssignedLeads ? { alreadyAssignedLeads: e.alreadyAssignedLeads } : {}),
    });
  }
});

importsRouter.get('/batches/:id/file', async (req: AuthenticatedRequest, res) => {
  try {
    const file = await importBatchService.getOriginalFileForDownload(req.params.id, req.authUser!);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(file.path);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

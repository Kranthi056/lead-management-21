import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import type { Product } from '@/src/lib/types';
import type { UserRole } from '@/src/lib/roles';
import {
  IMPORT_FIELD_DEFS,
  importsApi,
  type ActiveEmployeeOption,
  type ImportBatchDTO,
  type PreviewRow,
  type WorksheetDTO,
} from '@/src/services/importsApi';
import { templatesApi, type SheetTemplate } from '@/src/services/templatesApi';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { FieldLabel, Input, SelectNative, Textarea } from '@/src/components/ui/input';

interface ManagedImportWorkflowProps {
  role: UserRole;
  products: Product[];
  fileInputTriggerRef?: React.MutableRefObject<(() => void) | null>;
  onDataChanged: () => Promise<void> | void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_BADGES: Record<string, { label: string; className: string }> = {
  processing: {
    label: 'Processing',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  importing: {
    label: 'Importing',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  awaiting_confirmation: {
    label: 'Awaiting Confirmation',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  confirmed: {
    label: 'Confirmed',
    className: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  allocation_pending: {
    label: 'Allocation Pending',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  allocation_completed: {
    label: 'Allocation Completed',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  import_failed: {
    label: 'Import Failed',
    className: 'bg-red-50 text-red-700 border-red-200',
  },
  allocation_failed: {
    label: 'Allocation Failed',
    className: 'bg-red-50 text-red-700 border-red-200',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

const STAGE_LABELS: Record<string, string> = {
  uploaded: 'Uploaded — queued',
  analysing: 'Analysing columns & structure',
  mapping_required: 'Mapping review recommended',
  validating: 'Validating rows & fields',
  duplicate_checking: 'Checking duplicates against database',
  ready_for_confirmation: 'Ready for Confirmation',
  validation_failed: 'Validation Failed',
  importing: 'Importing',
  completed: 'Completed',
  completed_with_errors: 'Completed with Errors',
  failed: 'Import Failed',
  cancelled: 'Cancelled',
};

const SOURCE_LABELS: Record<string, { label: string; className: string }> = {
  ai: { label: 'AI', className: 'bg-violet-50 text-violet-700 border-violet-200' },
  learned: { label: 'Learned', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  template: { label: 'Template', className: 'bg-sky-50 text-sky-700 border-sky-200' },
  rule: { label: 'Rule', className: 'bg-slate-100 text-slate-700 border-slate-200' },
  content: { label: 'Content', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  manual: { label: 'Manual', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  unmapped: { label: 'Custom', className: 'bg-slate-50 text-slate-500 border-slate-200' },
};

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

const ROW_BADGES: Record<PreviewRow['classification'], { label: string; className: string }> = {
  new: { label: 'New', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  existing_match: { label: 'Existing Match', className: 'bg-sky-50 text-sky-700 border-sky-200' },
  possible_duplicate: { label: 'Possible Dup', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  in_file_duplicate: { label: 'In-File Dup', className: 'bg-slate-100 text-slate-700 border-slate-300' },
  invalid: { label: 'Invalid', className: 'bg-red-50 text-red-700 border-red-200' },
};

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const PREVIEW_PAGE_SIZE = 50;

export function ManagedImportWorkflow({
  role,
  products,
  fileInputTriggerRef,
  onDataChanged,
  onNotify,
}: ManagedImportWorkflowProps) {
  const fileRef = React.useRef<HTMLInputElement>(null);

  const activeProducts = React.useMemo(
    () => products.filter((p) => p.active !== false),
    [products],
  );

  // Batch list + active batch state
  const [batches, setBatches] = React.useState<ImportBatchDTO[]>([]);
  const [loadingBatches, setLoadingBatches] = React.useState(true);
  const [activeBatch, setActiveBatch] = React.useState<ImportBatchDTO | null>(null);
  const [loadingBatchDetail, setLoadingBatchDetail] = React.useState(false);

  // Employees (active only) for Phase 2D allocation
  const [employees, setEmployees] = React.useState<ActiveEmployeeOption[]>([]);

  // Step 1: Upload form state
  const [productId, setProductId] = React.useState('');
  const [approvedTemplates, setApprovedTemplates] = React.useState<SheetTemplate[]>([]);
  const [templateId, setTemplateId] = React.useState('');
  const [sheetName, setSheetName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadPercent, setUploadPercent] = React.useState(0);
  const [uploadError, setUploadError] = React.useState('');

  // Quick product creation (Super Admin only)
  const [showNewProduct, setShowNewProduct] = React.useState(false);
  const [newProductName, setNewProductName] = React.useState('');
  const [creatingProduct, setCreatingProduct] = React.useState(false);

  // Step 2: Verification & Mapping state
  const [showMapping, setShowMapping] = React.useState(false);
  const [showCleaningLog, setShowCleaningLog] = React.useState(false);
  const [mappingDraft, setMappingDraft] = React.useState<Record<string, number | null | undefined>>({});
  const [headerRowDraft, setHeaderRowDraft] = React.useState<number>(0);
  const [remapping, setRemapping] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  const [selectedWorksheetId, setSelectedWorksheetId] = React.useState<string>('');
  const [savingSelection, setSavingSelection] = React.useState(false);
  const [retryingWsId, setRetryingWsId] = React.useState<string | null>(null);

  const [rowFilter, setRowFilter] = React.useState<
    'all' | PreviewRow['classification'] | 'cleaned'
  >('all');
  const [rowSearch, setRowSearch] = React.useState('');
  const [rowPage, setRowPage] = React.useState(1);
  const [serverRows, setServerRows] = React.useState<PreviewRow[]>([]);
  const [serverRowsTotal, setServerRowsTotal] = React.useState(0);
  const [serverTotalPages, setServerTotalPages] = React.useState(1);
  const [loadingRows, setLoadingRows] = React.useState(false);

  // Step 3: Confirmation state
  const [existingAction, setExistingAction] = React.useState<'merge_empty' | 'skip_existing'>('merge_empty');
  const [includePossibleDup, setIncludePossibleDup] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const confirmKeyRef = React.useRef<Record<string, string>>({});

  // Step 4: Allocation state
  const [allocMode, setAllocMode] = React.useState<'round_robin' | 'single' | 'custom_counts' | 'manual'>('round_robin');
  const [selectedLeadIds, setSelectedLeadIds] = React.useState<Set<string>>(new Set());
  const [leadSearch, setLeadSearch] = React.useState('');
  const [selectedEmpIds, setSelectedEmpIds] = React.useState<string[]>([]);
  const [singleEmpId, setSingleEmpId] = React.useState('');
  const [customCounts, setCustomCounts] = React.useState<Record<string, string>>({});
  const [manualMap, setManualMap] = React.useState<Record<string, string>>({});
  const [allocNote, setAllocNote] = React.useState('');
  const [allocating, setAllocating] = React.useState(false);
  const [allowReassign, setAllowReassign] = React.useState(false);
  const [allocConfirmOpen, setAllocConfirmOpen] = React.useState(false);
  const [refreshingEmployees, setRefreshingEmployees] = React.useState(false);

  React.useEffect(() => {
    if (fileInputTriggerRef) {
      fileInputTriggerRef.current = () => fileRef.current?.click();
    }
  }, [fileInputTriggerRef]);

  const loadInitial = React.useCallback(async () => {
    setLoadingBatches(true);
    try {
      const [fetchedBatches, fetchedEmps] = await Promise.all([
        importsApi.listBatches(),
        importsApi.getActiveEmployees(),
      ]);
      setBatches(fetchedBatches);
      setEmployees(fetchedEmps);
    } catch (err) {
      onNotify((err as Error).message || 'Could not load import batches.', 'error');
    } finally {
      setLoadingBatches(false);
    }
  }, [onNotify]);

  React.useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  React.useEffect(() => {
    let active = true;
    templatesApi
      .listApproved(productId || undefined)
      .then((list) => {
        if (!active) return;
        setApprovedTemplates(list);
        setTemplateId((prev) => (prev && list.some((t) => t.id === prev) ? prev : ''));
      })
      .catch(() => {
        if (active) setApprovedTemplates([]);
      });
    return () => {
      active = false;
    };
  }, [productId]);

  const hydrateBatchState = React.useCallback((batch: ImportBatchDTO, resetPage = true, preserveWsId?: string) => {
    setActiveBatch(batch);
    const wsList = batch.worksheets || [];
    const targetWs =
      (preserveWsId && wsList.find((w) => w.id === preserveWsId)) ||
      wsList.find((w) => w.contentKind === 'data') ||
      wsList[0] ||
      null;
    if (targetWs) {
      setSelectedWorksheetId(targetWs.id);
    } else {
      setSelectedWorksheetId('');
    }
    const sourceMap = targetWs ? targetWs.columnMapping : batch.columnMapping;
    const nextMap: Record<string, number | null | undefined> = {};
    for (const def of IMPORT_FIELD_DEFS) {
      nextMap[def.key] = sourceMap[def.key];
    }
    setMappingDraft(nextMap);
    setHeaderRowDraft(targetWs ? targetWs.headerRowIndex : batch.headerRowIndex);
    if (resetPage) {
      setRowFilter('all');
      setRowSearch('');
      setRowPage(1);
      setServerRows(batch.previewRows || []);
      const targetTotal = targetWs ? targetWs.totalRows : (batch.previewRowsTotal ?? batch.totalRows);
      setServerRowsTotal(targetTotal);
      setServerTotalPages(Math.max(1, Math.ceil(targetTotal / PREVIEW_PAGE_SIZE)));
    }

    // Pre-select unassigned eligible leads for convenience
    const unassigned = batch.eligibleLeads.filter((l) => !l.owner).map((l) => l.id);
    const defaultIds = unassigned.length > 0 ? unassigned : batch.eligibleLeads.map((l) => l.id);
    setSelectedLeadIds(new Set(defaultIds));
    setManualMap({});
  }, []);

  // Poll active batch automatically while background analysis or bulk confirmation is running
  const activeBatchId = activeBatch?.id;
  const activeBatchStatus = activeBatch?.status;
  React.useEffect(() => {
    if (!activeBatchId || !activeBatchStatus || !['processing', 'importing'].includes(activeBatchStatus)) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const latest = await importsApi.getBatch(activeBatchId);
        if (cancelled) return;
        setActiveBatch(latest);
        setBatches((prev) => prev.map((b) => (b.id === latest.id ? latest : b)));
        if (!['processing', 'importing'].includes(latest.status)) {
          hydrateBatchState(latest, true);
          const hasIssues =
            latest.progressStage === 'mapping_required' ||
            latest.detectedColumns.some((c) => c.status === 'conflict' || c.status === 'needs_confirmation');
          if (latest.status === 'awaiting_confirmation' && hasIssues) {
            setShowMapping(true);
          }
          await onDataChanged();
          if (latest.status === 'awaiting_confirmation') {
            onNotify(`Processed ${latest.totalRows.toLocaleString()} row(s) for "${latest.sheetName}". Review preview before confirming.`);
          } else if (['allocation_pending', 'confirmed'].includes(latest.status)) {
            const r = latest.confirmResult || {};
            onNotify(`Import completed: ${r.added ?? 0} new, ${r.matchedExisting ?? 0} matched existing, ${r.skipped ?? 0} skipped.`);
          } else if (latest.status === 'import_failed') {
            onNotify(latest.errorMessage || 'Import job failed.', 'error');
          } else if (latest.status === 'cancelled') {
            onNotify('Import job cancelled.');
          }
        }
      } catch {
        // transient poll error ignored
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeBatchId, activeBatchStatus, hydrateBatchState, onDataChanged, onNotify]);

  const activeBatchWorksheets = React.useMemo(() => activeBatch?.worksheets || [], [activeBatch]);
  const hasWorksheets = activeBatchWorksheets.length > 0;
  const activeWorksheet: WorksheetDTO | null = React.useMemo(() => {
    if (!activeBatchWorksheets.length) return null;
    return (
      activeBatchWorksheets.find((w) => w.id === selectedWorksheetId) ||
      activeBatchWorksheets.find((w) => w.contentKind === 'data') ||
      activeBatchWorksheets[0]
    );
  }, [activeBatchWorksheets, selectedWorksheetId]);
  const activeWorksheetId = activeWorksheet?.id;

  // Keep mapping draft synchronized to the active worksheet tab
  const selectWorksheetTab = (ws: WorksheetDTO) => {
    setSelectedWorksheetId(ws.id);
    const nextMap: Record<string, number | null | undefined> = {};
    for (const def of IMPORT_FIELD_DEFS) {
      nextMap[def.key] = ws.columnMapping[def.key];
    }
    setMappingDraft(nextMap);
    setHeaderRowDraft(ws.headerRowIndex);
    setRowFilter('all');
    setRowSearch('');
    setRowPage(1);
  };

  // Fetch paginated preview rows from the server whenever page/filter/search/worksheet tab changes
  React.useEffect(() => {
    if (!activeBatchId || activeBatchStatus === 'processing') return;
    let active = true;
    const t = window.setTimeout(async () => {
      setLoadingRows(true);
      try {
        const res = await importsApi.getBatchRows(activeBatchId, {
          worksheetId: activeWorksheetId,
          page: rowPage,
          pageSize: PREVIEW_PAGE_SIZE,
          filter: rowFilter,
          search: rowSearch,
        });
        if (!active) return;
        setServerRows(res.rows);
        setServerRowsTotal(res.total);
        setServerTotalPages(res.totalPages);
      } catch {
        // keep current rows on transient error
      } finally {
        if (active) setLoadingRows(false);
      }
    }, rowSearch ? 220 : 0);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [activeBatchId, activeBatchStatus, activeWorksheetId, rowPage, rowFilter, rowSearch]);

  const openBatch = async (batchId: string) => {
    setLoadingBatchDetail(true);
    try {
      const full = await importsApi.getBatch(batchId);
      hydrateBatchState(full, true);
      const needsReview =
        full.progressStage === 'mapping_required' ||
        full.detectedColumns.some((c) => c.status === 'conflict' || c.status === 'needs_confirmation') ||
        (full.columnMapping.phone === undefined && full.columnMapping.email === undefined);
      setShowMapping(full.status === 'awaiting_confirmation' && needsReview);
      setShowCleaningLog(false);
    } catch (err) {
      onNotify((err as Error).message || 'Failed to open import batch.', 'error');
    } finally {
      setLoadingBatchDetail(false);
    }
  };

  const handleCreateProduct = async () => {
    const trimmed = newProductName.trim();
    if (trimmed.length < 2) {
      onNotify('Enter a product name (at least 2 characters).', 'error');
      return;
    }
    setCreatingProduct(true);
    try {
      const created = await importsApi.createProduct({ name: trimmed });
      setNewProductName('');
      setShowNewProduct(false);
      await onDataChanged();
      setProductId(created.id);
      onNotify(`Product "${created.name}" created.`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCreatingProduct(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    if (sheetName.trim().length < 2) {
      setUploadError('Please enter a Sheet Name (at least 2 characters).');
      return;
    }
    if (!selectedFile) {
      setUploadError('Please choose an Excel or CSV file (.xlsx, .xlsm, .xls, .csv).');
      return;
    }
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setUploadError('Selected file exceeds the 100 MB maximum upload size.');
      return;
    }

    setUploading(true);
    setUploadPercent(0);
    try {
      const chosenTpl = approvedTemplates.find((t) => t.id === templateId);
      const batch = await importsApi.uploadBatchStream(
        {
          ...(productId ? { productId } : {}),
          sheetName: sheetName.trim(),
          description: description.trim(),
          ...(chosenTpl?.activeVersion
            ? {
                templateId: chosenTpl.id,
                templateVersionId: chosenTpl.activeVersion.id,
              }
            : {}),
          file: selectedFile,
        },
        (pct) => setUploadPercent(pct),
      );
      hydrateBatchState(batch, true);
      setBatches((prev) => [batch, ...prev.filter((b) => b.id !== batch.id)]);
      setSheetName('');
      setDescription('');
      setSelectedFile(null);
      if (fileRef.current) fileRef.current.value = '';
      setShowMapping(false);
      setShowCleaningLog(false);
      onNotify(`Uploaded "${batch.originalFilename}". Background analysis & duplicate check started.`);
    } catch (err) {
      const msg = (err as Error).message || 'Upload processing failed.';
      setUploadError(msg);
      onNotify(msg, 'error');
    } finally {
      setUploading(false);
      setUploadPercent(0);
    }
  };

  const handleReprocessMapping = async () => {
    if (!activeBatch) return;
    setRemapping(true);
    try {
      if (activeWorksheet) {
        const updated = await importsApi.updateWorksheetMapping(activeBatch.id, activeWorksheet.id, {
          headerRowIndex: headerRowDraft,
          mapping: mappingDraft,
        });
        hydrateBatchState(updated, true, activeWorksheet.id);
        setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        onNotify(`Updated column mapping for worksheet "${activeWorksheet.worksheetName}".`);
      } else {
        const updated = await importsApi.updateMapping(activeBatch.id, {
          headerRowIndex: headerRowDraft,
          mapping: mappingDraft,
        });
        hydrateBatchState(updated, true);
        setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        onNotify('Re-processing file in background with your confirmed column mappings…');
      }
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRemapping(false);
    }
  };

  const handleToggleWorksheetSelection = async (ws: WorksheetDTO, nextSelected: boolean) => {
    if (!activeBatch) return;
    setSavingSelection(true);
    try {
      const updated = await importsApi.updateWorksheetSelection(activeBatch.id, ws.id, nextSelected);
      hydrateBatchState(updated, false, ws.id);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      onNotify(`${nextSelected ? 'Included' : 'Excluded'} worksheet "${ws.worksheetName}".`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingSelection(false);
    }
  };

  const handleBulkWorksheetSelection = async (mode: 'eligible' | 'all_non_empty' | 'none') => {
    if (!activeBatch) return;
    setSavingSelection(true);
    try {
      const updated = await importsApi.selectAllWorksheets(activeBatch.id, mode);
      hydrateBatchState(updated, false, activeWorksheetId);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      onNotify(
        mode === 'none'
          ? 'Cleared worksheet selection.'
          : mode === 'eligible'
            ? 'Selected all eligible data worksheets.'
            : 'Selected all non-empty worksheets.',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingSelection(false);
    }
  };

  const handleRetryWorksheet = async (ws: WorksheetDTO) => {
    if (!activeBatch) return;
    setRetryingWsId(ws.id);
    try {
      const updated = await importsApi.retryWorksheet(activeBatch.id, ws.id);
      setActiveBatch(updated);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      onNotify(`Retrying worksheet "${ws.worksheetName}" safely…`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRetryingWsId(null);
    }
  };

  const handleCancelBatch = async () => {
    if (!activeBatch) return;
    setCancelling(true);
    try {
      const updated = await importsApi.cancelBatch(activeBatch.id);
      setActiveBatch(updated);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      onNotify('Cancellation requested. Stopping safely after the current chunk…');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCancelling(false);
    }
  };

  const handleRetryBatch = async () => {
    if (!activeBatch) return;
    setRetrying(true);
    try {
      const updated = await importsApi.retryBatch(activeBatch.id);
      setActiveBatch(updated);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      onNotify('Retrying import job in background…');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRetrying(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!activeBatch) return;
    setConfirming(true);
    try {
      if (!confirmKeyRef.current[activeBatch.id]) {
        confirmKeyRef.current[activeBatch.id] = `${activeBatch.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      }
      const updated = await importsApi.confirmBatch(activeBatch.id, {
        existingAction,
        includePossibleDuplicates: includePossibleDup,
        idempotencyKey: confirmKeyRef.current[activeBatch.id],
      });
      hydrateBatchState(updated, false);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      if (updated.status === 'importing') {
        onNotify('Bulk import started in background. Progress will update automatically.');
      } else {
        await onDataChanged();
        const r = updated.confirmResult || {};
        onNotify(`Import confirmed: ${r.added ?? 0} new, ${r.matchedExisting ?? 0} matched existing, ${r.skipped ?? 0} skipped.`);
      }
    } catch (err) {
      try {
        const latest = await importsApi.getBatch(activeBatch.id);
        hydrateBatchState(latest, false);
        setBatches((prev) => prev.map((b) => (b.id === latest.id ? latest : b)));
      } catch {
        // ignore reload failure
      }
      onNotify((err as Error).message, 'error');
    } finally {
      setConfirming(false);
    }
  };

  const handleDownloadOriginal = async (batch: ImportBatchDTO) => {
    try {
      await importsApi.downloadOriginalFile(batch.id, batch.originalFilename);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  // Server-paginated preview rows
  const totalPreviewPages = serverTotalPages;
  const safeRowPage = Math.min(rowPage, totalPreviewPages);
  const pagedPreviewRows = serverRows;

  // Eligible leads filtered for allocation
  const filteredEligibleLeads = React.useMemo(() => {
    if (!activeBatch) return [];
    const q = leadSearch.trim().toLowerCase();
    if (!q) return activeBatch.eligibleLeads;
    return activeBatch.eligibleLeads.filter((l) =>
      `${l.token} ${l.name} ${l.phone} ${l.email} ${l.institute} ${l.owner}`.toLowerCase().includes(q),
    );
  }, [activeBatch, leadSearch]);

  const toggleLeadSelection = (id: string) => {
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleEmpSelection = (id: string) => {
    setSelectedEmpIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // Live allocation preview summary
  const allocationPreview = React.useMemo(() => {
    const leadIds = Array.from(selectedLeadIds);
    const counts = new Map<string, number>();
    const empById = new Map(employees.map((e) => [e.id, e]));
    let totalAssigned = 0;

    if (allocMode === 'single') {
      if (singleEmpId && empById.has(singleEmpId) && leadIds.length > 0) {
        counts.set(singleEmpId, leadIds.length);
        totalAssigned = leadIds.length;
      }
    } else if (allocMode === 'round_robin') {
      const emps = selectedEmpIds.filter((id) => empById.has(id));
      if (emps.length > 0) {
        leadIds.forEach((_, idx) => {
          const id = emps[idx % emps.length];
          counts.set(id, (counts.get(id) || 0) + 1);
          totalAssigned++;
        });
      }
    } else if (allocMode === 'custom_counts') {
      let remaining = leadIds.length;
      for (const emp of employees) {
        const raw = parseInt(customCounts[emp.id] || '0', 10);
        const take = Math.max(0, Math.min(isNaN(raw) ? 0 : raw, remaining));
        if (take > 0) {
          counts.set(emp.id, take);
          remaining -= take;
          totalAssigned += take;
        }
      }
    } else if (allocMode === 'manual') {
      for (const lid of leadIds) {
        const eid = manualMap[lid];
        if (eid && empById.has(eid)) {
          counts.set(eid, (counts.get(eid) || 0) + 1);
          totalAssigned++;
        }
      }
    }

    const leadById = new Map((activeBatch?.eligibleLeads || []).map((l) => [l.id, l]));
    let alreadyAssignedCount = 0;
    const assignedLeadRoleKeys: Array<{ leadId: string; role: string }> = [];

    if (allocMode === 'single' && singleEmpId && empById.has(singleEmpId)) {
      const emp = empById.get(singleEmpId)!;
      leadIds.forEach((lid) => assignedLeadRoleKeys.push({ leadId: lid, role: emp.role }));
    } else if (allocMode === 'round_robin') {
      const emps = selectedEmpIds.filter((id) => empById.has(id)).map((id) => empById.get(id)!);
      if (emps.length > 0) {
        leadIds.forEach((lid, idx) =>
          assignedLeadRoleKeys.push({ leadId: lid, role: emps[idx % emps.length].role }),
        );
      }
    } else if (allocMode === 'custom_counts') {
      let cursor = 0;
      for (const emp of employees) {
        const raw = parseInt(customCounts[emp.id] || '0', 10);
        const take = Math.max(0, Math.min(isNaN(raw) ? 0 : raw, Math.max(0, leadIds.length - cursor)));
        for (let k = 0; k < take; k++, cursor++) {
          assignedLeadRoleKeys.push({ leadId: leadIds[cursor], role: emp.role });
        }
      }
    } else if (allocMode === 'manual') {
      for (const lid of leadIds) {
        const eid = manualMap[lid];
        if (eid && empById.has(eid)) {
          assignedLeadRoleKeys.push({ leadId: lid, role: empById.get(eid)!.role });
        }
      }
    }

    for (const pair of assignedLeadRoleKeys) {
      const l = leadById.get(pair.leadId);
      if (l && pair.role === 'executive' && l.owner) alreadyAssignedCount += 1;
    }

    return {
      totalSelected: leadIds.length,
      totalAssigned,
      alreadyAssignedCount,
      newAssignments: Math.max(0, totalAssigned - alreadyAssignedCount),
      breakdown: Array.from(counts.entries()).map(([id, count]) => ({
        id,
        name: empById.get(id)?.name || id,
        role: (empById.get(id)?.role || '').replace(/_/g, ' '),
        count,
      })),
    };
  }, [allocMode, selectedLeadIds, selectedEmpIds, singleEmpId, customCounts, manualMap, employees, activeBatch]);

  const refreshEmployeesList = async () => {
    setRefreshingEmployees(true);
    try {
      const fetched = await importsApi.getActiveEmployees();
      setEmployees(fetched);
      onNotify(`Loaded ${fetched.length} active eligible employee(s) from User Management.`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRefreshingEmployees(false);
    }
  };

  const handleAllocate = async (confirmed = false) => {
    if (!activeBatch) return;
    const leadIds = Array.from(selectedLeadIds);
    if (leadIds.length === 0) {
      onNotify('Select at least one lead to allocate.', 'error');
      return;
    }

    if (allocationPreview.totalAssigned === 0) {
      onNotify('Select at least one active employee to allocate leads.', 'error');
      return;
    }

    if (!confirmed) {
      if (allocationPreview.alreadyAssignedCount > 0 && !allowReassign) {
        onNotify(
          `${allocationPreview.alreadyAssignedCount} selected lead(s) already have an owner. Tick "Allow authorised reassignment" or select unassigned leads only.`,
          'error',
        );
        return;
      }
      setAllocConfirmOpen(true);
      return;
    }

    const payload: Parameters<typeof importsApi.allocateBatch>[1] = {
      mode: allocMode,
      leadIds,
      allowReassign,
      note: allocNote.trim() || undefined,
    };

    if (allocMode === 'single') {
      if (!singleEmpId) {
        onNotify('Select an active employee.', 'error');
        return;
      }
      payload.employeeIds = [singleEmpId];
    } else if (allocMode === 'round_robin') {
      if (selectedEmpIds.length === 0) {
        onNotify('Select at least one active employee for round-robin allocation.', 'error');
        return;
      }
      payload.employeeIds = selectedEmpIds;
    } else if (allocMode === 'custom_counts') {
      const list = employees
        .map((e) => ({ employeeId: e.id, count: Math.max(0, parseInt(customCounts[e.id] || '0', 10) || 0) }))
        .filter((x) => x.count > 0);
      if (list.length === 0) {
        onNotify('Enter at least one custom lead count.', 'error');
        return;
      }
      payload.customCounts = list;
    } else if (allocMode === 'manual') {
      const assignments = leadIds
        .filter((lid) => Boolean(manualMap[lid]))
        .map((lid) => ({ leadId: lid, employeeId: manualMap[lid] }));
      if (assignments.length === 0) {
        onNotify('Assign at least one selected lead to an active employee.', 'error');
        return;
      }
      payload.manualAssignments = assignments;
    }

    setAllocating(true);
    try {
      const updated = await importsApi.allocateBatch(activeBatch.id, payload);
      hydrateBatchState(updated);
      setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setAllocNote('');
      setAllocConfirmOpen(false);
      setAllowReassign(false);
      await onDataChanged();
      onNotify(`Allocation completed (${allocationPreview.totalAssigned} lead(s) processed).`);
    } catch (err) {
      try {
        const latest = await importsApi.getBatch(activeBatch.id);
        hydrateBatchState(latest);
        setBatches((prev) => prev.map((b) => (b.id === latest.id ? latest : b)));
      } catch {
        // ignore reload failure
      }
      onNotify((err as Error).message, 'error');
    } finally {
      setAllocating(false);
    }
  };

  const canConfirm =
    activeBatch &&
    (activeBatch.status === 'awaiting_confirmation' ||
      activeBatch.status === 'import_failed' ||
      activeBatch.status === 'cancelled');
  const canEditMapping = canConfirm;
  const isJobRunning =
    activeBatch && ['processing', 'importing'].includes(activeBatch.status);
  const showAllocationSection =
    activeBatch &&
    ['confirmed', 'allocation_pending', 'allocation_completed', 'allocation_failed'].includes(
      activeBatch.status,
    );

  const viewTotalRows = activeWorksheet ? activeWorksheet.totalRows : (activeBatch?.totalRows ?? 0);
  const viewValidRows = activeWorksheet ? activeWorksheet.validRows : (activeBatch?.validRows ?? 0);
  const viewInvalidRows = activeWorksheet ? activeWorksheet.invalidRows : (activeBatch?.invalidRows ?? 0);
  const viewNewCount = activeWorksheet ? activeWorksheet.newCount : (activeBatch?.newCount ?? 0);
  const viewExistingCount = activeWorksheet ? activeWorksheet.existingCount : (activeBatch?.existingCount ?? 0);
  const viewPossibleDupCount = activeWorksheet ? activeWorksheet.possibleDupCount : (activeBatch?.possibleDupCount ?? 0);
  const viewInFileDupCount = activeWorksheet ? activeWorksheet.inFileDupCount : (activeBatch?.inFileDupCount ?? 0);
  const viewCleanedCellsCount = activeWorksheet ? activeWorksheet.cleanedCellsCount : (activeBatch?.cleanedCellsCount ?? 0);
  const viewDetectedColumns = activeWorksheet ? activeWorksheet.detectedColumns : (activeBatch?.detectedColumns || []);
  const viewUnknownColumns = activeWorksheet ? activeWorksheet.unknownColumns : (activeBatch?.unknownColumns || []);
  const viewWarnings = activeWorksheet ? activeWorksheet.warnings : (activeBatch?.warnings || []);
  const viewCleaningSummary = activeWorksheet ? activeWorksheet.cleaningSummary : (activeBatch?.cleaningSummary || []);
  const viewAiStatus = activeWorksheet ? activeWorksheet.aiStatus : activeBatch?.aiStatus;
  const viewAiMessage = activeWorksheet ? activeWorksheet.aiMessage : activeBatch?.aiMessage;

  const selectedWorksheets = activeBatchWorksheets.filter((w) => w.selected && w.contentKind !== 'empty');
  const importableCount = activeBatch
    ? hasWorksheets
      ? selectedWorksheets.reduce(
          (sum, w) => sum + w.newCount + w.existingCount + (includePossibleDup ? w.possibleDupCount : 0),
          0,
        )
      : activeBatch.newCount +
        activeBatch.existingCount +
        (includePossibleDup ? activeBatch.possibleDupCount : 0)
    : 0;

  return (
    <div className="space-y-5">
      {/* Step 1: Product Selection, Sheet Name & File Upload */}
      <Card>
        <CardHeader>
          <CardTitle>Upload &amp; Process Sheet</CardTitle>
          <CardDescription>
            Optionally select a category / product (or leave blank to upload as a normal file), name this sheet, and upload an Excel or CSV file. Uploaded files are preserved safely and processed for review before any central lead records are created.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleUpload} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <FieldLabel>
                  <span>Category / Product <span className="text-slate-400 font-normal">(optional)</span></span>
                  <div className="flex gap-2">
                    <SelectNative
                      value={productId}
                      onChange={(e) => {
                        setProductId(e.target.value);
                        setUploadError('');
                      }}
                    >
                      <option value="">No category (normal file upload)</option>
                      {activeProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.productCode})
                        </option>
                      ))}
                    </SelectNative>
                    {role === 'super_admin' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowNewProduct((v) => !v)}
                        title="Add new product"
                        className="shrink-0"
                      >
                        + New
                      </Button>
                    )}
                  </div>
                </FieldLabel>
                {showNewProduct && role === 'super_admin' && (
                  <div className="flex gap-2 pt-1">
                    <Input
                      value={newProductName}
                      onChange={(e) => setNewProductName(e.target.value)}
                      placeholder="Product name (e.g. NBA)"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleCreateProduct}
                      disabled={creatingProduct}
                    >
                      {creatingProduct ? 'Saving…' : 'Add'}
                    </Button>
                  </div>
                )}
              </div>

              <FieldLabel>
                <span>Sheet Name <span className="text-red-500">*</span></span>
                <Input
                  value={sheetName}
                  onChange={(e) => {
                    setSheetName(e.target.value);
                    setUploadError('');
                  }}
                  placeholder="e.g. NBA January Campaign"
                  maxLength={160}
                  required
                />
              </FieldLabel>

              <FieldLabel>
                <span>Notes / Description (optional)</span>
                <Input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Campaign context or source note"
                  maxLength={400}
                />
              </FieldLabel>
            </div>

            {approvedTemplates.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-end gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60">
                <FieldLabel className="flex-1 max-w-md">
                  <span>Approved Upload Template (optional)</span>
                  <SelectNative
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                  >
                    <option value="">Auto-detect columns (no template)</option>
                    {approvedTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                        {t.activeVersion ? ` – ${t.activeVersion.versionLabel}` : ''}
                        {t.productName ? ` (${t.productName})` : ' (Global)'}
                      </option>
                    ))}
                  </SelectNative>
                </FieldLabel>
                {templateId && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const tpl = approvedTemplates.find((t) => t.id === templateId);
                      if (tpl) {
                        templatesApi
                          .downloadCsv(tpl.id, tpl.activeVersion?.id, `${tpl.templateCode}.csv`)
                          .catch((err) => onNotify((err as Error).message, 'error'));
                      }
                    }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Template CSV
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
              <FieldLabel className="flex-1 max-w-lg">
                <span>Excel or CSV File (.xlsx, .xlsm, .xls, .csv — max 100 MB) <span className="text-red-500">*</span></span>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xlsm,.xls,.csv"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    setUploadError('');
                  }}
                  className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
                />
                {selectedFile && (
                  <span className="text-[11px] text-slate-500">
                    Selected: <b className="text-slate-700">{selectedFile.name}</b> ({fmtBytes(selectedFile.size)})
                  </span>
                )}
              </FieldLabel>

              <Button type="submit" disabled={uploading}>
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Uploading {uploadPercent}%…
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    Upload &amp; Process Preview
                  </>
                )}
              </Button>
            </div>

            {uploading && (
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[var(--color-brand)] transition-all duration-150"
                    style={{ width: `${Math.max(4, uploadPercent)}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Streaming file to server ({uploadPercent}%)…
                </p>
              </div>
            )}

            {uploadError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Recent Import Batches (Resume any preview / allocation) */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <div>
            <CardTitle>Recent Upload Batches</CardTitle>
            <CardDescription>
              Reopen any uploaded sheet to resume preview verification, confirm import, or allocate leads.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={loadInitial} disabled={loadingBatches}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingBatches ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {loadingBatches && batches.length === 0 ? (
            <div className="px-5 py-6 text-sm text-slate-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading uploaded batches…
            </div>
          ) : batches.length === 0 ? (
            <div className="px-5 py-6 text-sm text-slate-500">
              No managed upload batches yet. Enter a sheet name, optionally choose a category, and upload a file above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-y border-slate-200 text-slate-500">
                    <th className="text-left px-4 py-2.5 font-semibold">Sheet</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Category / Product</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Original File</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Rows (Detected / Valid / Invalid / Dup / Imported / Rem)</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Uploaded</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => {
                    const st =
                      b.status === 'processing' && b.progressStage === 'uploaded'
                        ? { label: 'Uploaded', className: 'bg-slate-100 text-slate-700 border-slate-200' }
                        : b.status === 'processing' && b.progressStage === 'analysing'
                          ? { label: 'Analysing', className: 'bg-indigo-50 text-indigo-800 border-indigo-200' }
                          : b.status === 'awaiting_confirmation' && b.progressStage === 'validation_failed'
                            ? { label: 'Validation Failed', className: 'bg-red-50 text-red-700 border-red-200' }
                            : b.status === 'awaiting_confirmation' && b.progressStage === 'mapping_required'
                              ? { label: 'Mapping Required', className: 'bg-amber-50 text-amber-800 border-amber-200' }
                              : b.status === 'awaiting_confirmation' && b.progressStage === 'ready_for_confirmation'
                                ? { label: 'Ready for Confirmation', className: 'bg-sky-50 text-sky-800 border-sky-200' }
                                : b.progressStage === 'completed_with_errors'
                                  ? { label: 'Completed with Errors', className: 'bg-amber-50 text-amber-800 border-amber-200' }
                                  : b.status === 'allocation_completed'
                                    ? { label: 'Completed', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
                                    : STATUS_BADGES[b.status] || {
                                        label: b.status,
                                        className: 'bg-slate-100 text-slate-700 border-slate-200',
                                      };
                    const dupCount = (b.existingCount || 0) + (b.possibleDupCount || 0) + (b.inFileDupCount || 0);
                    const importedCount = b.confirmResult?.added ?? 0;
                    const isActive = activeBatch?.id === b.id;
                    return (
                      <tr
                        key={b.id}
                        className={isActive ? 'bg-indigo-50/50' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{b.sheetName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {b.sheetCode} · {b.batchCode}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {b.productName || <span className="text-slate-400">General (no category)</span>}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 max-w-[200px]" title={b.originalFilename}>
                          <div className="truncate">{b.originalFilename}</div>
                          {b.worksheetSummary && b.worksheetSummary.totalWorksheets > 0 && (
                            <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                              {b.worksheetSummary.totalWorksheets} tab{b.worksheetSummary.totalWorksheets === 1 ? '' : 's'}
                              {' · '}
                              {b.worksheetSummary.selectedWorksheets} selected
                              {b.worksheetSummary.completedWorksheets > 0 && (
                                <span className="text-emerald-700"> · {b.worksheetSummary.completedWorksheets} done</span>
                              )}
                              {b.worksheetSummary.failedWorksheets > 0 && (
                                <span className="text-red-600 font-semibold"> · {b.worksheetSummary.failedWorksheets} failed</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-[11px] text-slate-700 whitespace-nowrap">
                          <span className="font-semibold text-slate-900" title="Total detected rows">{b.totalRows}</span>
                          {' / '}
                          <span className="text-emerald-700" title="Valid rows">{b.validRows}</span>
                          {' / '}
                          <span className={b.invalidRows > 0 ? 'text-red-600 font-semibold' : 'text-slate-400'} title="Invalid rows">{b.invalidRows}</span>
                          {' / '}
                          <span className={dupCount > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'} title="Duplicate/matching rows">{dupCount}</span>
                          {' / '}
                          <span className={importedCount > 0 ? 'text-sky-700 font-semibold' : 'text-slate-400'} title="Successfully imported leads">{importedCount}</span>
                          {' / '}
                          <span className={(b.remainingRows || 0) > 0 ? 'text-indigo-700 font-semibold' : 'text-slate-400'} title="Remaining rows">{b.remainingRows || 0}</span>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${st.className}`}>
                            {st.label}
                          </span>
                          {b.errorMessage && (
                            <div
                              className="text-[10px] text-red-600 mt-0.5 max-w-[210px] truncate"
                              title={b.errorMessage}
                            >
                              {b.errorMessage}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          <div>{fmtDateTime(b.createdAt)}</div>
                          <div className="text-[11px] text-slate-400">{b.uploadedByName}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {(b.status === 'import_failed' || b.status === 'cancelled' || b.progressStage === 'completed_with_errors') && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={async () => {
                                  try {
                                    const retried = await importsApi.retryBatch(b.id);
                                    setActiveBatch(retried);
                                    setBatches((prev) => prev.map((x) => (x.id === retried.id ? retried : x)));
                                    onNotify(`Retrying batch ${b.batchCode} safely…`);
                                  } catch (err) {
                                    onNotify((err as Error).message || 'Could not retry batch.', 'error');
                                  }
                                }}
                                title="Retry this batch safely"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                Retry
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleDownloadOriginal(b)}
                              title="Download preserved original file"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant={isActive ? 'default' : 'outline'}
                              onClick={() => openBatch(b.id)}
                              disabled={loadingBatchDetail}
                            >
                              {isActive ? 'Viewing' : 'Open'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {loadingBatchDetail && (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading processed batch preview…
        </div>
      )}

      {/* Active Batch Detail: Step 2 (Preview & Verification) + Step 3 (Confirm) + Step 4 (Allocate) */}
      {activeBatch && !loadingBatchDetail && (
        <div className="space-y-5">
          {/* Metadata & KPI Summary */}
          <Card>
            <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-3 space-y-0">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[var(--color-brand)]" />
                    {activeBatch.sheetName}
                  </CardTitle>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                      (STATUS_BADGES[activeBatch.status] || {
                        label: activeBatch.status,
                        className: 'bg-slate-100 text-slate-700 border-slate-200',
                      }).className
                    }`}
                  >
                    {(STATUS_BADGES[activeBatch.status] || { label: activeBatch.status }).label}
                  </span>
                </div>
                <CardDescription>
                  Category / Product: <b className="text-slate-800">{activeBatch.productName || 'General (no category)'}</b>
                  {activeBatch.templateName && (
                    <>
                      {' '}· Template:{' '}
                      <b className="text-slate-800">
                        {activeBatch.templateName}
                        {activeBatch.templateVersion ? ` (${activeBatch.templateVersion})` : ''}
                      </b>
                    </>
                  )}{' '}
                  · Sheet ID:{' '}
                  <span className="font-mono text-slate-700">{activeBatch.sheetCode}</span> · Batch:{' '}
                  <span className="font-mono text-slate-700">{activeBatch.batchCode}</span> · File:{' '}
                  <span className="text-slate-700">{activeBatch.originalFilename}</span> ({fmtBytes(activeBatch.fileSizeBytes)}) · Uploaded by{' '}
                  <span className="text-slate-700">{activeBatch.uploadedByName}</span> ({activeBatch.uploadedByRole.replace(/_/g, ' ')}) on{' '}
                  {fmtDateTime(activeBatch.createdAt)}
                </CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={() => handleDownloadOriginal(activeBatch)}>
                <Download className="w-3.5 h-3.5" />
                Original File
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Workbook Summary & Worksheet Selection Strip (multi-worksheet aware) */}
              {hasWorksheets && activeBatch.worksheetSummary && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      Workbook: {activeBatch.worksheetSummary.totalWorksheets} worksheet{activeBatch.worksheetSummary.totalWorksheets === 1 ? '' : 's'}
                    </span>
                    <span><b className="text-emerald-700">{activeBatch.worksheetSummary.dataWorksheets}</b> data</span>
                    <span><b className="text-slate-600">{activeBatch.worksheetSummary.emptyWorksheets}</b> empty</span>
                    <span><b className="text-amber-700">{activeBatch.worksheetSummary.informationalWorksheets}</b> info</span>
                    <span><b className="text-indigo-700">{activeBatch.worksheetSummary.selectedWorksheets}</b> selected</span>
                    <span className="text-slate-400">|</span>
                    <span>Workbook total: <b className="text-slate-900">{activeBatch.worksheetSummary.totalRows.toLocaleString()}</b> rows</span>
                    <span><b className="text-emerald-700">{activeBatch.worksheetSummary.totalValidRows.toLocaleString()}</b> valid</span>
                    <span><b className="text-red-600">{activeBatch.worksheetSummary.totalInvalidRows.toLocaleString()}</b> invalid</span>
                    <span><b className="text-amber-700">{activeBatch.worksheetSummary.totalDuplicateRows.toLocaleString()}</b> dup</span>
                  </div>
                  {canConfirm && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px] bg-white"
                        disabled={savingSelection}
                        onClick={() => handleBulkWorksheetSelection('eligible')}
                      >
                        Select Data Sheets
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px] bg-white"
                        disabled={savingSelection}
                        onClick={() => handleBulkWorksheetSelection('all_non_empty')}
                      >
                        All Non-Empty
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px] bg-white"
                        disabled={savingSelection}
                        onClick={() => handleBulkWorksheetSelection('none')}
                      >
                        Clear
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Active Worksheet Toggle Bar */}
              {activeWorksheet && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/40 px-3.5 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-slate-900 truncate max-w-[320px]" title={activeWorksheet.worksheetName}>
                      Sheet {activeWorksheet.sheetOrder + 1}: {activeWorksheet.worksheetName}
                    </span>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                        activeWorksheet.contentKind === 'data'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : activeWorksheet.contentKind === 'informational'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {activeWorksheet.contentKind === 'data'
                        ? 'Data'
                        : activeWorksheet.contentKind === 'informational'
                          ? 'Informational'
                          : 'Empty'}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Header row #{activeWorksheet.headerRowIndex + 1} · {activeWorksheet.totalColumns} col{activeWorksheet.totalColumns === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {activeWorksheet.errorMessage && (
                      <span className="text-[11px] text-red-600 font-medium truncate max-w-[260px]" title={activeWorksheet.errorMessage}>
                        {activeWorksheet.errorMessage}
                      </span>
                    )}
                    {canConfirm ? (
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={savingSelection || activeWorksheet.contentKind === 'empty'}
                          checked={activeWorksheet.selected}
                          onChange={(e) => handleToggleWorksheetSelection(activeWorksheet, e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Include in import
                      </label>
                    ) : (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${
                          activeWorksheet.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : activeWorksheet.status === 'failed'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : activeWorksheet.status === 'skipped'
                                ? 'bg-slate-100 text-slate-600 border-slate-300'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {activeWorksheet.status.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Active Worksheet / Batch Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                {[
                  { label: 'Total Rows', value: viewTotalRows, cls: 'text-slate-900' },
                  { label: 'Valid', value: viewValidRows, cls: 'text-emerald-700' },
                  { label: 'Invalid', value: viewInvalidRows, cls: 'text-red-600' },
                  { label: 'New Leads', value: viewNewCount, cls: 'text-emerald-700' },
                  { label: 'Existing Match', value: viewExistingCount, cls: 'text-sky-700' },
                  { label: 'Possible Dup', value: viewPossibleDupCount, cls: 'text-amber-700' },
                  { label: 'In-File Dup', value: viewInFileDupCount, cls: 'text-slate-600' },
                  { label: 'Cleaned Cells', value: viewCleanedCellsCount, cls: 'text-indigo-700' },
                ].map((stat) => (
                  <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {stat.label}
                    </div>
                    <div className={`text-lg font-bold tabular-nums mt-0.5 ${stat.cls}`}>
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Live Background Progress Bar */}
              {isJobRunning && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-indigo-900">
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                      <span>
                        {STAGE_LABELS[activeBatch.progressStage || ''] || activeBatch.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-indigo-800 tabular-nums">
                      <span>
                        Processed: <b>{(activeBatch.processedRows ?? 0).toLocaleString()}</b>
                        {activeBatch.totalRows > 0 ? ` / ${activeBatch.totalRows.toLocaleString()}` : ''}
                      </span>
                      {(activeBatch.remainingRows ?? 0) > 0 && (
                        <span>Remaining: <b>{activeBatch.remainingRows!.toLocaleString()}</b></span>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleCancelBatch}
                        disabled={cancelling || activeBatch.cancelRequested}
                        className="h-7 text-[11px] bg-white"
                      >
                        {activeBatch.cancelRequested ? 'Cancelling…' : 'Cancel Job'}
                      </Button>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-indigo-100 overflow-hidden">
                    <div
                      className={`h-full bg-indigo-600 transition-all duration-300 ${activeBatch.totalRows === 0 ? 'animate-pulse w-1/3' : ''}`}
                      style={
                        activeBatch.totalRows > 0
                          ? { width: `${Math.min(100, Math.round(((activeBatch.processedRows ?? 0) / activeBatch.totalRows) * 100))}%` }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}

              {/* AI Mapping Status Banner */}
              {viewAiStatus && viewAiStatus !== 'not_run' && viewAiMessage && (
                <div
                  className={`rounded-lg border px-3.5 py-2 text-xs flex items-start gap-2 ${
                    viewAiStatus === 'used'
                      ? 'border-violet-200 bg-violet-50 text-violet-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">
                      {viewAiStatus === 'used'
                        ? 'AI-Assisted Mapping:'
                        : viewAiStatus === 'fallback'
                          ? 'Rule Fallback Active:'
                          : 'Mapping Engine:'}
                    </span>{' '}
                    {viewAiMessage}
                  </div>
                </div>
              )}

              {/* Warnings */}
              {viewWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                  {viewWarnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Failure / Cancelled banner with Retry */}
              {(activeBatch.errorMessage || ['import_failed', 'cancelled'].includes(activeBatch.status)) && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">
                        {activeBatch.status === 'cancelled' ? 'Cancelled:' : 'Last error:'}
                      </span>{' '}
                      {activeBatch.errorMessage || 'Import job did not finish.'}
                    </div>
                  </div>
                  {(['import_failed', 'cancelled'].includes(activeBatch.status) || activeBatch.progressStage === 'completed_with_errors') && (
                    <Button size="sm" variant="outline" onClick={handleRetryBatch} disabled={retrying} className="bg-white h-7 text-[11px]">
                      <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                      Retry Safely
                    </Button>
                  )}
                </div>
              )}

              {/* Expandable Controls: Mapping Review & Cleaning Log */}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMapping((v) => !v)}
                >
                  {showMapping ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  Column Mapping ({viewDetectedColumns.length} cols, {viewUnknownColumns.length} extra preserved)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCleaningLog((v) => !v)}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Data Cleaning Log ({viewCleanedCellsCount} cleaned)
                </Button>
              </div>

              {/* Mapping Review Panel */}
              {showMapping && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                        Detected Columns &amp; Field Mapping
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Unmapped columns are preserved automatically as additional notes on confirmed leads.
                      </p>
                    </div>
                    {canEditMapping && (
                      <div className="flex items-end gap-2">
                        <FieldLabel className="w-28">
                          <span>Header Row (0-idx)</span>
                          <Input
                            type="number"
                            min={0}
                            max={50}
                            value={String(headerRowDraft)}
                            onChange={(e) => setHeaderRowDraft(Math.max(0, Number(e.target.value) || 0))}
                            className="tabular-nums bg-white"
                          />
                        </FieldLabel>
                        <Button
                          size="sm"
                          onClick={handleReprocessMapping}
                          disabled={remapping}
                        >
                          {remapping ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          Re-run Processing
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                    {IMPORT_FIELD_DEFS.map((def) => (
                      <FieldLabel key={def.key}>
                        <span>{def.label}</span>
                        <SelectNative
                          disabled={!canEditMapping}
                          value={
                            mappingDraft[def.key] !== undefined && mappingDraft[def.key] !== null
                              ? String(mappingDraft[def.key])
                              : ''
                          }
                          onChange={(e) =>
                            setMappingDraft((prev) => ({
                              ...prev,
                              [def.key]: e.target.value === '' ? null : Number(e.target.value),
                            }))
                          }
                          className="bg-white"
                        >
                          <option value="">— not mapped —</option>
                          {viewDetectedColumns.map((col) => (
                            <option key={col.index} value={String(col.index)}>
                              {col.header}
                            </option>
                          ))}
                        </SelectNative>
                      </FieldLabel>
                    ))}
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                    <table className="w-full text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <th className="text-left px-3 py-1.5">Original Heading</th>
                          <th className="text-left px-3 py-1.5">Type</th>
                          <th className="text-left px-3 py-1.5">Sample Values</th>
                          <th className="text-left px-3 py-1.5">CRM Field</th>
                          <th className="text-left px-3 py-1.5">Source</th>
                          <th className="text-left px-3 py-1.5">Confidence</th>
                          <th className="text-left px-3 py-1.5">Status / Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {viewDetectedColumns.map((col) => {
                          const srcBadge = SOURCE_LABELS[col.source || 'unmapped'] || SOURCE_LABELS.unmapped;
                          const isConflict = col.status === 'conflict';
                          const needsConfirm = col.status === 'needs_confirmation';
                          return (
                            <tr
                              key={col.index}
                              className={isConflict ? 'bg-red-50/40' : needsConfirm ? 'bg-amber-50/40' : undefined}
                            >
                              <td className="px-3 py-1.5 font-medium text-slate-800 whitespace-nowrap">{col.header}</td>
                              <td className="px-3 py-1.5 text-slate-500 capitalize whitespace-nowrap">{col.dataType || 'text'}</td>
                              <td className="px-3 py-1.5 text-slate-500 max-w-[200px] truncate" title={(col.samples || [col.sample]).filter(Boolean).join(' · ')}>
                                {(col.samples?.length ? col.samples.slice(0, 3).join(', ') : col.sample) || '—'}
                              </td>
                              <td className="px-3 py-1.5 text-slate-700 whitespace-nowrap">
                                {col.mappedTo ? (
                                  IMPORT_FIELD_DEFS.find((d) => d.key === col.mappedTo)?.label || col.mappedTo
                                ) : (
                                  <span className="text-slate-400">Custom / preserved</span>
                                )}
                              </td>
                              <td className="px-3 py-1.5 whitespace-nowrap">
                                <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium ${srcBadge.className}`}>
                                  {srcBadge.label}
                                </span>
                              </td>
                              <td className="px-3 py-1.5 tabular-nums whitespace-nowrap text-slate-700">
                                {col.confidenceScore !== undefined && col.confidenceScore > 0
                                  ? `${col.confidenceScore}% (${col.confidence})`
                                  : col.confidence}
                              </td>
                              <td className="px-3 py-1.5 min-w-[180px]">
                                {col.warning ? (
                                  <span className={isConflict ? 'text-red-700 font-medium' : 'text-amber-800'}>
                                    {col.warning}
                                  </span>
                                ) : (
                                  <span className="text-slate-500">{col.reason || '—'}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Data Cleaning Log Panel */}
              {showCleaningLog && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-700">
                      <span className="font-semibold">Active prefix rules:</span>{' '}
                      {activeBatch.cleaningConfig.map((rule) => (
                        <code
                          key={rule}
                          className="inline-block bg-white border border-slate-200 rounded px-1.5 py-0.5 mr-1 text-[11px]"
                        >
                          {rule}
                        </code>
                      ))}
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Showing {viewCleaningSummary.length} of {viewCleanedCellsCount} logged cleaning operation(s)
                    </span>
                  </div>
                  {viewCleaningSummary.length === 0 ? (
                    <p className="text-xs text-slate-500">No prefix artifacts required cleaning in this worksheet.</p>
                  ) : (
                    <div className="overflow-x-auto max-h-60 rounded-lg border border-slate-200 bg-white">
                      <table className="w-full text-[11px] border-collapse">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="text-left px-3 py-1.5">Row</th>
                            <th className="text-left px-3 py-1.5">Column</th>
                            <th className="text-left px-3 py-1.5">Rule</th>
                            <th className="text-left px-3 py-1.5">Raw Value</th>
                            <th className="text-left px-3 py-1.5">Cleaned Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {viewCleaningSummary.map((op, i) => (
                            <tr key={i}>
                              <td className="px-3 py-1.5 tabular-nums text-slate-600">{op.rowNumber}</td>
                              <td className="px-3 py-1.5 font-medium text-slate-800">{op.column}</td>
                              <td className="px-3 py-1.5 font-mono text-indigo-700">{op.rule}</td>
                              <td className="px-3 py-1.5 text-slate-500 line-through">{op.rawValue}</td>
                              <td className="px-3 py-1.5 text-emerald-700 font-medium">{op.cleanedValue}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Preview Table Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['all', `All (${viewTotalRows.toLocaleString()})`],
                      ['new', `New (${viewNewCount.toLocaleString()})`],
                      ['existing_match', `Existing (${viewExistingCount.toLocaleString()})`],
                      ['possible_duplicate', `Possible Dup (${viewPossibleDupCount})`],
                      ['in_file_duplicate', `In-File Dup (${viewInFileDupCount})`],
                      ['invalid', `Invalid (${viewInvalidRows})`],
                      ['cleaned', `Cleaned`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setRowFilter(key);
                        setRowPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                        rowFilter === key
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={rowSearch}
                    onChange={(e) => {
                      setRowSearch(e.target.value);
                      setRowPage(1);
                    }}
                    placeholder="Search preview rows…"
                    className="pl-8 h-8 text-xs"
                  />
                </div>
              </div>

              {/* Paginated Preview Table + Excel-Style Bottom Worksheet Tabs */}
              <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <th className="text-left px-3 py-2 font-semibold">Row</th>
                        <th className="text-left px-3 py-2 font-semibold">Status</th>
                        <th className="text-left px-3 py-2 font-semibold">Contact</th>
                        <th className="text-left px-3 py-2 font-semibold">Institute / Location</th>
                        <th className="text-left px-3 py-2 font-semibold">Duplicates, Conflicts &amp; Validation</th>
                        <th className="text-left px-3 py-2 font-semibold">Extra Columns</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingRows ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                            Loading page {safeRowPage}…
                          </td>
                        </tr>
                      ) : pagedPreviewRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            {activeWorksheet?.contentKind === 'empty'
                              ? `Worksheet "${activeWorksheet.worksheetName}" is empty (0 usable rows).`
                              : 'No preview rows match this filter.'}
                          </td>
                        </tr>
                      ) : (
                        pagedPreviewRows.map((row) => {
                          const rb = ROW_BADGES[row.classification];
                          const extraEntries = Object.entries(row.extraFields || {});
                          return (
                            <tr key={row.rowNumber} className="align-top hover:bg-slate-50/60">
                              <td className="px-3 py-2 tabular-nums text-slate-500 whitespace-nowrap">
                                <div>#{row.rowNumber}</div>
                                {row.cleaned && (
                                  <span className="inline-block mt-0.5 text-[10px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-1">
                                    Cleaned
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${rb.className}`}>
                                  {rb.label}
                                </span>
                              </td>
                              <td className="px-3 py-2 min-w-[180px]">
                                <div className="font-semibold text-slate-900">{row.data.name || '—'}</div>
                                {row.data.phone && (
                                  <div className="tabular-nums text-slate-700">
                                    {row.data.phone}
                                    {row.data.rawPhone && row.data.rawPhone !== row.data.phone && (
                                      <span className="text-[10px] text-slate-400 ml-1" title={`Raw: ${row.data.rawPhone}`}>
                                        (from {row.data.rawPhone})
                                      </span>
                                    )}
                                  </div>
                                )}
                                {row.data.institutionPhone && (
                                  <div className="text-[11px] text-slate-500 tabular-nums">Inst: {row.data.institutionPhone}</div>
                                )}
                                {row.data.email && <div className="text-slate-600">{row.data.email}</div>}
                                {row.data.workEmail && <div className="text-[11px] text-slate-500">Work: {row.data.workEmail}</div>}
                              </td>
                              <td className="px-3 py-2 min-w-[160px] text-slate-700">
                                <div className="font-medium">{row.data.institute || '—'}</div>
                                <div className="text-[11px] text-slate-500">
                                  {[row.data.city, row.data.state].filter(Boolean).join(', ') || ''}
                                </div>
                                {row.data.institutionState && (
                                  <div className="text-[11px] text-slate-500">Inst state: {row.data.institutionState}</div>
                                )}
                                {(row.data.source || row.data.campaign) && (
                                  <div className="text-[11px] text-slate-400">
                                    {[row.data.source, row.data.campaign].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 min-w-[240px] space-y-1">
                                {row.errors.map((err, i) => (
                                  <div key={i} className="text-[11px] text-red-700 font-medium">
                                    Error: {err}
                                  </div>
                                ))}
                                {row.matchReason && (
                                  <div className="text-[11px] text-slate-700">
                                    {row.matchReason}
                                    {row.matchedLeadToken && (
                                      <span className="font-mono font-semibold text-sky-700 ml-1">
                                        ({row.matchedLeadToken})
                                      </span>
                                    )}
                                    {row.matchedLeadOwner && (
                                      <span className="text-slate-500 ml-1">· Owner: {row.matchedLeadOwner}</span>
                                    )}
                                  </div>
                                )}
                                {row.matchedSheets.length > 0 && (
                                  <div className="text-[11px] text-slate-500">
                                    Previous sheets: {row.matchedSheets.join(', ')}
                                  </div>
                                )}
                                {row.conflicts.length > 0 && (
                                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 space-y-0.5">
                                    {row.conflicts.map((c, i) => (
                                      <div key={i}>
                                        <b>{c.field}:</b> &ldquo;{c.existingValue}&rdquo; vs file &ldquo;{c.importedValue}&rdquo;
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {row.warnings.map((w, i) => (
                                  <div key={i} className="text-[11px] text-amber-700">
                                    {w}
                                  </div>
                                ))}
                                {!row.errors.length && !row.warnings.length && !row.matchReason && (
                                  <span className="text-[11px] text-slate-400">Ready to import</span>
                                )}
                              </td>
                              <td className="px-3 py-2 min-w-[140px] max-w-[220px]">
                                {extraEntries.length === 0 ? (
                                  <span className="text-[11px] text-slate-300">—</span>
                                ) : (
                                  <div className="space-y-0.5 text-[11px] text-slate-600">
                                    {extraEntries.slice(0, 4).map(([k, v]) => (
                                      <div key={k} className="truncate" title={`${k}: ${v}`}>
                                        <span className="font-medium text-slate-700">{k}:</span> {v}
                                      </div>
                                    ))}
                                    {extraEntries.length > 4 && (
                                      <div className="text-slate-400">+{extraEntries.length - 4} more</div>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Microsoft Excel-style Clickable Worksheet Tab Bar (bottom of preview) */}
                {hasWorksheets && (
                  <div
                    className="flex items-stretch gap-1 overflow-x-auto border-t border-slate-300 bg-slate-100/90 px-2 pt-1.5 pb-1"
                    role="tablist"
                    aria-label="Workbook worksheets"
                  >
                    {activeBatchWorksheets.map((ws) => {
                      const isActiveTab = ws.id === activeWorksheet?.id;
                      const dotClass =
                        ws.status === 'failed'
                          ? 'bg-red-500'
                          : ws.status === 'completed'
                            ? 'bg-emerald-500'
                            : ws.contentKind === 'empty'
                              ? 'bg-slate-300'
                              : ws.contentKind === 'informational'
                                ? 'bg-amber-400'
                                : ws.selected
                                  ? 'bg-[var(--color-brand)]'
                                  : 'bg-slate-400';
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          role="tab"
                          aria-selected={isActiveTab}
                          onClick={() => selectWorksheetTab(ws)}
                          title={`${ws.worksheetName} (${ws.totalRows.toLocaleString()} rows · ${ws.contentKind}${!ws.selected ? ' · excluded' : ''})`}
                          className={`group shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-b-md border transition-colors cursor-pointer max-w-[200px] ${
                            isActiveTab
                              ? 'bg-white text-slate-900 font-semibold border-slate-300 border-t-2 border-t-[var(--color-brand)] -mt-[5px] pt-[7px] shadow-xs'
                              : 'bg-slate-200/70 text-slate-600 font-medium border-transparent hover:bg-white/80 hover:text-slate-900'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                          <span className="truncate">{ws.worksheetName}</span>
                          {ws.contentKind === 'empty' ? (
                            <span className="text-[9px] uppercase tracking-wide text-slate-400 shrink-0">Empty</span>
                          ) : ws.contentKind === 'informational' ? (
                            <span className="text-[9px] uppercase tracking-wide text-amber-700 shrink-0">Info</span>
                          ) : ws.status === 'failed' ? (
                            <span className="text-[9px] uppercase tracking-wide text-red-600 shrink-0">Fail</span>
                          ) : ws.status === 'completed' ? (
                            <span className="text-[9px] uppercase tracking-wide text-emerald-700 shrink-0">Done</span>
                          ) : !ws.selected ? (
                            <span className="text-[9px] uppercase tracking-wide text-slate-400 shrink-0">Skip</span>
                          ) : (
                            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                              {ws.totalRows.toLocaleString()}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pagination */}
              {totalPreviewPages > 1 && (
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Page {safeRowPage} of {totalPreviewPages} ({serverRowsTotal.toLocaleString()} rows)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safeRowPage <= 1}
                      onClick={() => setRowPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safeRowPage >= totalPreviewPages}
                      onClick={() => setRowPage((p) => Math.min(totalPreviewPages, p + 1))}
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Step 3: Explicit Confirmation Card */}
          {canConfirm && (
            <Card className="border-indigo-200">
              <CardHeader>
                <CardTitle>Confirm Import to Central Lead Database</CardTitle>
                <CardDescription>
                  No central Lead IDs or sheet links have been created yet. Review your duplicate handling choices and explicitly confirm to save this sheet.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 flex flex-wrap gap-x-5 gap-y-1">
                  {hasWorksheets && (
                    <span>
                      <b className="text-indigo-700">{selectedWorksheets.length}</b> / {activeBatchWorksheets.length} worksheet(s) selected
                    </span>
                  )}
                  <span><b className="text-emerald-700">{hasWorksheets ? selectedWorksheets.reduce((s, w) => s + w.newCount, 0) : activeBatch.newCount}</b> new leads will be created</span>
                  <span><b className="text-sky-700">{hasWorksheets ? selectedWorksheets.reduce((s, w) => s + w.existingCount, 0) : activeBatch.existingCount}</b> existing central leads will be linked</span>
                  <span><b className="text-amber-700">{hasWorksheets ? selectedWorksheets.reduce((s, w) => s + w.possibleDupCount, 0) : activeBatch.possibleDupCount}</b> possible duplicates</span>
                  <span><b className="text-slate-600">{hasWorksheets ? selectedWorksheets.reduce((s, w) => s + w.inFileDupCount, 0) : activeBatch.inFileDupCount}</b> in-file duplicates skipped</span>
                  <span><b className="text-red-600">{hasWorksheets ? selectedWorksheets.reduce((s, w) => s + w.invalidRows, 0) : activeBatch.invalidRows}</b> invalid rows skipped</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FieldLabel>
                    <span>For existing central lead matches</span>
                    <SelectNative
                      value={existingAction}
                      onChange={(e) => setExistingAction(e.target.value as 'merge_empty' | 'skip_existing')}
                    >
                      <option value="merge_empty">Fill empty fields only &amp; add sheet notes (never overwrite existing values)</option>
                      <option value="skip_existing">Skip field updates (link sheet reference only)</option>
                    </SelectNative>
                  </FieldLabel>

                  <div className="flex items-end pb-1.5">
                    <label className="inline-flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includePossibleDup}
                        onChange={(e) => setIncludePossibleDup(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>
                        Create new leads for <b>{activeBatch.possibleDupCount} possible duplicate(s)</b> (same name &amp; institution with different phone/email). Leave unchecked to skip them safely.
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <span className="text-xs text-slate-500">
                    Total eligible records to process: <b className="text-slate-900">{importableCount}</b>
                  </span>
                  <Button onClick={handleConfirmImport} disabled={confirming || importableCount === 0}>
                    {confirming ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Confirming…
                      </>
                    ) : activeBatch.status === 'import_failed' ? (
                      <>
                        <RefreshCw className="w-4 h-4" />
                        Retry Confirmation
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Confirm &amp; Import Leads
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Post-confirmation Summary Banner & Per-Worksheet Results */}
          {showAllocationSection && activeBatch.confirmedAt && (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Confirmed on {fmtDateTime(activeBatch.confirmedAt)} by <b>{activeBatch.confirmedByName}</b>:{' '}
                    <b>{activeBatch.confirmResult.added ?? 0}</b> new lead(s) created,{' '}
                    <b>{activeBatch.confirmResult.matchedExisting ?? 0}</b> existing matched/linked,{' '}
                    <b>{activeBatch.confirmResult.updatedExisting ?? 0}</b> enriched,{' '}
                    <b>{activeBatch.confirmResult.skipped ?? 0}</b> skipped.
                  </span>
                </div>
              </div>

              {hasWorksheets && (
                <Card>
                  <CardHeader className="py-3">
                    <CardTitle className="text-sm">Per-Worksheet Import Results</CardTitle>
                    <CardDescription className="text-xs">
                      Each worksheet inside &ldquo;{activeBatch.originalFilename}&rdquo; is tracked independently.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-y border-slate-200 text-slate-500">
                            <th className="text-left px-3 py-2">#</th>
                            <th className="text-left px-3 py-2">Worksheet</th>
                            <th className="text-left px-3 py-2">Content</th>
                            <th className="text-right px-3 py-2">Detected</th>
                            <th className="text-right px-3 py-2">Imported</th>
                            <th className="text-right px-3 py-2">Matched</th>
                            <th className="text-right px-3 py-2">Skipped</th>
                            <th className="text-right px-3 py-2">Invalid</th>
                            <th className="text-left px-3 py-2">Status</th>
                            <th className="text-right px-3 py-2">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeBatchWorksheets.map((ws) => (
                            <tr key={ws.id} className={ws.id === activeWorksheet?.id ? 'bg-indigo-50/40' : 'hover:bg-slate-50/60'}>
                              <td className="px-3 py-2 tabular-nums text-slate-500">{ws.sheetOrder + 1}</td>
                              <td className="px-3 py-2 font-medium text-slate-900 max-w-[220px] truncate" title={ws.worksheetName}>
                                {ws.worksheetName}
                              </td>
                              <td className="px-3 py-2 capitalize text-slate-600">{ws.contentKind}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{ws.totalRows.toLocaleString()}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-emerald-700 font-semibold">{ws.importedCount.toLocaleString()}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-sky-700">{ws.matchedCount.toLocaleString()}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-slate-600">{ws.skippedCount.toLocaleString()}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-red-600">{ws.invalidRows.toLocaleString()}</td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium capitalize ${
                                    ws.status === 'completed'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : ws.status === 'failed'
                                        ? 'bg-red-50 text-red-700 border-red-200'
                                        : ws.status === 'completed_with_errors'
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {ws.status.replace(/_/g, ' ')}
                                </span>
                                {ws.errorMessage && (
                                  <div className="text-[10px] text-red-600 max-w-[200px] truncate mt-0.5" title={ws.errorMessage}>
                                    {ws.errorMessage}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px]"
                                    onClick={() => selectWorksheetTab(ws)}
                                  >
                                    View
                                  </Button>
                                  {['failed', 'completed_with_errors', 'skipped'].includes(ws.status) && ws.contentKind !== 'empty' && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-6 px-2 text-[10px]"
                                      disabled={retryingWsId === ws.id}
                                      onClick={() => handleRetryWorksheet(ws)}
                                    >
                                      {retryingWsId === ws.id ? 'Retrying…' : 'Retry'}
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          {/* Step 4: Lead Allocation Card (Phase 2D) */}
          {showAllocationSection && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[var(--color-brand)]" />
                  Allocate Sheet Leads to Active Employees
                </CardTitle>
                <CardDescription>
                  Only active employees can receive lead allocations. Reallocating preserves full assignment history.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {activeBatch.eligibleLeads.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No eligible central leads are linked to this sheet yet.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      {/* Left: Eligible leads picker */}
                      <div className="lg:col-span-6 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-700">
                            Select Leads ({selectedLeadIds.size} / {activeBatch.eligibleLeads.length}
                            {(activeBatch.eligibleLeadsTotal ?? 0) > activeBatch.eligibleLeads.length
                              ? ` of ${activeBatch.eligibleLeadsTotal!.toLocaleString()}`
                              : ''})
                          </span>
                          <div className="flex items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              className="text-[var(--color-brand)] font-semibold hover:underline cursor-pointer"
                              onClick={() =>
                                setSelectedLeadIds(
                                  new Set(activeBatch.eligibleLeads.filter((l) => !l.owner).map((l) => l.id)),
                                )
                              }
                            >
                              Unassigned only
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              className="text-[var(--color-brand)] font-semibold hover:underline cursor-pointer"
                              onClick={() =>
                                setSelectedLeadIds(new Set(activeBatch.eligibleLeads.map((l) => l.id)))
                              }
                            >
                              All
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              className="text-slate-500 hover:underline cursor-pointer"
                              onClick={() => setSelectedLeadIds(new Set())}
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <Input
                            value={leadSearch}
                            onChange={(e) => setLeadSearch(e.target.value)}
                            placeholder="Filter leads by name, ID, phone, owner…"
                            className="pl-8 h-8 text-xs"
                          />
                        </div>

                        <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                          {filteredEligibleLeads.map((lead) => {
                            const checked = selectedLeadIds.has(lead.id);
                            return (
                              <div
                                key={lead.id}
                                className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                                  checked ? 'bg-indigo-50/40' : 'bg-white'
                                }`}
                              >
                                <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleLeadSelection(lead.id)}
                                    className="mt-0.5 rounded border-slate-300"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 truncate">
                                      {lead.name}{' '}
                                      <span className="font-mono text-[10px] text-slate-500">
                                        {lead.token}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {lead.institute || lead.phone || lead.email || '—'} ·{' '}
                                      {lead.owner ? (
                                        <span className="text-slate-700 font-medium">Owner: {lead.owner}</span>
                                      ) : (
                                        <span className="text-amber-700 font-medium">Unassigned</span>
                                      )}
                                    </div>
                                  </div>
                                </label>
                                {allocMode === 'manual' && checked && (
                                  <SelectNative
                                    value={manualMap[lead.id] || ''}
                                    onChange={(e) =>
                                      setManualMap((prev) => ({ ...prev, [lead.id]: e.target.value }))
                                    }
                                    className="w-40 h-7 text-[11px]"
                                  >
                                    <option value="">Pick employee…</option>
                                    {employees.map((emp) => (
                                      <option key={emp.id} value={emp.id}>
                                        {emp.name}
                                      </option>
                                    ))}
                                  </SelectNative>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Right: Allocation mode & active employee controls */}
                      <div className="lg:col-span-6 space-y-3">
                        <FieldLabel>
                          <span>Allocation Mode</span>
                          <SelectNative
                            value={allocMode}
                            onChange={(e) =>
                              setAllocMode(
                                e.target.value as 'round_robin' | 'single' | 'custom_counts' | 'manual',
                              )
                            }
                          >
                            <option value="round_robin">Round-Robin (even distribution)</option>
                            <option value="single">Single Employee (assign all selected)</option>
                            <option value="custom_counts">Custom Counts per Employee</option>
                            <option value="manual">Manual Lead-by-Lead Assignment</option>
                          </SelectNative>
                        </FieldLabel>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500">
                            Active verified employees from <b>User Management</b> ({employees.length})
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void refreshEmployeesList()}
                            disabled={refreshingEmployees}
                            className="h-7 text-[11px]"
                          >
                            <RefreshCw className={`w-3 h-3 ${refreshingEmployees ? 'animate-spin' : ''}`} />
                            Refresh
                          </Button>
                        </div>

                        {employees.length === 0 ? (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                            No active, email-verified Executive, Marketing Manager, or SEO Manager accounts found in <b>User Management / Account Control</b>. Activate an employee account there before allocating leads.
                          </div>
                        ) : allocMode === 'single' ? (
                          <FieldLabel>
                            <span>Active Employee</span>
                            <SelectNative
                              value={singleEmpId}
                              onChange={(e) => setSingleEmpId(e.target.value)}
                            >
                              <option value="">Select active employee…</option>
                              {employees.map((emp) => (
                                <option key={emp.id} value={emp.id}>
                                  {emp.name} — {emp.email} ({emp.role.replace(/_/g, ' ')}, {emp.status || 'active'})
                                </option>
                              ))}
                            </SelectNative>
                          </FieldLabel>
                        ) : allocMode === 'round_robin' ? (
                          <div className="space-y-1.5">
                            <span className="text-xs font-medium text-slate-700 block">
                              Select Active Employees ({selectedEmpIds.length} selected)
                            </span>
                            <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                              {employees.map((emp) => (
                                <label
                                  key={emp.id}
                                  className="px-3 py-2 flex items-start justify-between gap-2 text-xs cursor-pointer hover:bg-slate-50"
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={selectedEmpIds.includes(emp.id)}
                                      onChange={() => toggleEmpSelection(emp.id)}
                                      className="mt-0.5 rounded border-slate-300"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-medium text-slate-800 truncate">{emp.name}</div>
                                      <div className="text-[11px] text-slate-500 truncate">{emp.email}</div>
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="text-[10px] font-medium text-indigo-700 capitalize">
                                      {emp.role.replace(/_/g, ' ')}
                                    </div>
                                    <div className="text-[10px] text-emerald-700 capitalize">
                                      {emp.status || 'active'}
                                    </div>
                                  </div>
                                </label>
                              ))}
                            </div>
                          </div>
                        ) : allocMode === 'custom_counts' ? (
                          <div className="space-y-1.5">
                            <span className="text-xs font-medium text-slate-700 block">
                              Leads per Active Employee
                            </span>
                            <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                              {employees.map((emp) => (
                                <div key={emp.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-800 truncate">{emp.name}</div>
                                    <div className="text-[10px] text-slate-500 truncate">
                                      {emp.email} · {emp.role.replace(/_/g, ' ')}
                                    </div>
                                  </div>
                                  <Input
                                    type="number"
                                    min={0}
                                    value={customCounts[emp.id] || ''}
                                    onChange={(e) =>
                                      setCustomCounts((prev) => ({ ...prev, [emp.id]: e.target.value }))
                                    }
                                    placeholder="0"
                                    className="w-20 h-7 text-xs tabular-nums"
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                            Use the dropdown beside each checked lead on the left to assign it individually to an active employee.
                          </p>
                        )}

                        <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowReassign}
                            onChange={(e) => setAllowReassign(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300"
                          />
                          <span>
                            <b className="text-slate-800">Allow authorised reassignment</b> of already-assigned leads (preserves previous owner history and audit log).
                          </span>
                        </label>

                        <FieldLabel>
                          <span>Allocation Note (optional)</span>
                          <Textarea
                            value={allocNote}
                            onChange={(e) => setAllocNote(e.target.value)}
                            placeholder="Optional handover or priority instruction…"
                            className="min-h-[60px] text-xs"
                            maxLength={400}
                          />
                        </FieldLabel>

                        {/* Live Preview */}
                        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1.5">
                          <div className="font-semibold text-slate-800">
                            Allocation Preview: {allocationPreview.totalAssigned} of {allocationPreview.totalSelected} selected lead(s) ({allocationPreview.newAssignments} new
                            {allocationPreview.alreadyAssignedCount > 0 ? `, ${allocationPreview.alreadyAssignedCount} already assigned` : ''})
                          </div>
                          {allocationPreview.breakdown.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {allocationPreview.breakdown.map((b) => (
                                <span
                                  key={b.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] text-slate-700"
                                >
                                  {b.name} ({b.role}): <b className="ml-1 tabular-nums">{b.count}</b>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="text-slate-400">Select leads and active employees to preview distribution.</div>
                          )}
                        </div>

                        {allocConfirmOpen && (
                          <div className="rounded-lg border-2 border-[var(--color-brand)] bg-indigo-50/40 p-3 text-xs space-y-2">
                            <div className="font-bold text-slate-900">Confirm Allocation Before Saving</div>
                            <div className="text-slate-700">
                              Sheet: <b>{activeBatch.sheetName}</b> · Category / Product: <b>{activeBatch.productName || 'General (no category)'}</b> · Total: <b>{allocationPreview.totalAssigned}</b> ({allocationPreview.newAssignments} new, {allocationPreview.alreadyAssignedCount} reassigned)
                            </div>
                            <div className="text-slate-600">
                              Targets: {allocationPreview.breakdown.map((b) => `${b.name} (${b.role}: ${b.count})`).join(', ')}
                            </div>
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setAllocConfirmOpen(false)}
                                disabled={allocating}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => void handleAllocate(true)}
                                disabled={allocating}
                              >
                                {allocating ? 'Saving…' : 'Confirm & Save Allocation'}
                              </Button>
                            </div>
                          </div>
                        )}

                        <div className="flex justify-end">
                          <Button
                            onClick={() => void handleAllocate(false)}
                            disabled={allocating || allocationPreview.totalAssigned === 0}
                          >
                            {allocating ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                Allocating…
                              </>
                            ) : activeBatch.status === 'allocation_failed' ? (
                              <>
                                <RefreshCw className="w-4 h-4" />
                                Retry Allocation
                              </>
                            ) : (
                              <>
                                <Users className="w-4 h-4" />
                                Review & Allocate
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Allocation History Table */}
                    {activeBatch.allocations.length > 0 && (
                      <div className="space-y-2 pt-3 border-t border-slate-100">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                          Allocation History ({activeBatch.allocations.length})
                        </h4>
                        <div className="overflow-x-auto rounded-lg border border-slate-200">
                          <table className="w-full text-xs border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                                <th className="text-left px-3 py-2 font-semibold">Lead</th>
                                <th className="text-left px-3 py-2 font-semibold">Assigned To</th>
                                <th className="text-left px-3 py-2 font-semibold">Role</th>
                                <th className="text-left px-3 py-2 font-semibold">Previous Owner</th>
                                <th className="text-left px-3 py-2 font-semibold">Assigned By</th>
                                <th className="text-left px-3 py-2 font-semibold">Mode</th>
                                <th className="text-left px-3 py-2 font-semibold">Status</th>
                                <th className="text-left px-3 py-2 font-semibold">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {activeBatch.allocations.map((a) => (
                                <tr key={a.id}>
                                  <td className="px-3 py-2">
                                    <div className="font-medium text-slate-900">{a.leadName}</div>
                                    <div className="font-mono text-[10px] text-slate-500">{a.leadToken}</div>
                                  </td>
                                  <td className="px-3 py-2 font-medium text-slate-800">{a.assignedToName}</td>
                                  <td className="px-3 py-2 text-slate-600 capitalize">
                                    {(a.assignedToRole || 'executive').replace(/_/g, ' ')}
                                  </td>
                                  <td className="px-3 py-2 text-slate-600">{a.previousOwner || 'Unassigned'}</td>
                                  <td className="px-3 py-2 text-slate-600">
                                    {a.assignedByName}{' '}
                                    <span className="text-[10px] text-slate-400">
                                      ({a.assignedByRole.replace(/_/g, ' ')})
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 capitalize text-slate-600">
                                    {a.allocationMode.replace(/_/g, ' ')}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium capitalize ${
                                        a.status === 'active'
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : 'bg-slate-100 text-slate-600 border-slate-200'
                                      }`}
                                    >
                                      {a.status}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                                    {fmtDateTime(a.assignedAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

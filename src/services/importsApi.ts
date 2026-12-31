import type { Product, UploadedSheetOption } from '@/src/lib/types';

export const IMPORT_FIELD_DEFS = [
  { key: 'name', label: 'Name', required: false },
  { key: 'phone', label: 'Phone', required: false },
  { key: 'email', label: 'Email', required: false },
  { key: 'workEmail', label: 'Work Email', required: false },
  { key: 'institute', label: 'Institution', required: false },
  { key: 'institutionPhone', label: 'Institution Phone', required: false },
  { key: 'designation', label: 'Designation', required: false },
  { key: 'city', label: 'City / District', required: false },
  { key: 'state', label: 'Lead State', required: false },
  { key: 'institutionState', label: 'Institution State', required: false },
  { key: 'source', label: 'Source', required: false },
  { key: 'campaign', label: 'Campaign', required: false },
  { key: 'product', label: 'Product', required: false },
  { key: 'enquiryDate', label: 'Enquiry Date', required: false },
  { key: 'value', label: 'Estimated Value', required: false },
  { key: 'notes', label: 'Notes / Remarks', required: false },
] as const;

export interface CleaningOperation {
  rowNumber: number;
  column: string;
  field: string;
  rawValue: string;
  cleanedValue: string;
  rule: string;
}

export interface RowConflict {
  field: string;
  existingValue: string;
  importedValue: string;
}

export interface PreviewRow {
  rowNumber: number;
  classification: 'new' | 'existing_match' | 'possible_duplicate' | 'in_file_duplicate' | 'invalid';
  valid: boolean;
  errors: string[];
  warnings: string[];
  matchedLeadId: string | null;
  matchedLeadToken: string | null;
  matchedLeadName: string | null;
  matchedLeadOwner: string | null;
  matchedSheets: string[];
  matchReason: string;
  conflicts: RowConflict[];
  duplicateOfRow: number | null;
  cleaned: boolean;
  data: {
    name: string;
    phone: string;
    rawPhone: string;
    institutionPhone?: string;
    email: string;
    workEmail: string;
    institute: string;
    designation: string;
    city: string;
    state: string;
    institutionState?: string;
    source: string;
    campaign: string;
    product: string;
    enquiryDate: string;
    value: string;
    notes: string;
  };
  extraFields: Record<string, string>;
}

export interface DetectedColumnDTO {
  index: number;
  header: string;
  sample: string;
  samples?: string[];
  dataType?: string;
  mappedTo: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none' | 'unmapped';
  confidenceScore?: number;
  source?: string;
  status?: string;
  reason?: string;
  conflictWith?: string[];
  warning?: string;
}

export interface WorksheetDTO {
  id: string;
  batchId: string;
  sheetOrder: number;
  worksheetName: string;
  contentKind: 'data' | 'empty' | 'informational';
  selected: boolean;
  headerRowIndex: number;
  totalRows: number;
  totalColumns: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  processedRows: number;
  remainingRows: number;
  importedCount: number;
  matchedCount: number;
  skippedCount: number;
  failedCount: number;
  status: string;
  aiStatus: string;
  aiMessage: string;
  errorMessage: string;
  detectedColumns: DetectedColumnDTO[];
  columnMapping: Record<string, number>;
  unknownColumns: string[];
  warnings: string[];
  cleaningSummary: CleaningOperation[];
}

export interface WorkbookSummaryDTO {
  totalWorksheets: number;
  dataWorksheets: number;
  emptyWorksheets: number;
  informationalWorksheets: number;
  selectedWorksheets: number;
  completedWorksheets: number;
  failedWorksheets: number;
  skippedWorksheets: number;
  totalRows: number;
  totalValidRows: number;
  totalInvalidRows: number;
  totalDuplicateRows: number;
  totalImportedRows: number;
  totalMatchedRows: number;
}

export interface ImportBatchDTO {
  id: string;
  batchCode: string;
  sheetId: string;
  sheetCode: string;
  sheetName: string;
  productId: string | null;
  productName: string;
  templateId?: string | null;
  templateVersionId?: string | null;
  templateName?: string;
  templateVersion?: string;
  originalFilename: string;
  fileMimeType: string;
  fileSizeBytes: number;
  headerRowIndex: number;
  sheetTabName: string;
  status: string;
  progressStage?: string;
  processedRows?: number;
  remainingRows?: number;
  aiStatus?: string;
  aiMessage?: string;
  cancelRequested?: boolean;
  jobStartedAt?: string | null;
  jobFinishedAt?: string | null;
  uploadedById: string;
  uploadedByName: string;
  uploadedByRole: string;
  confirmedById: string | null;
  confirmedByName: string;
  confirmedAt: string | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  errorMessage: string;
  detectedColumns: DetectedColumnDTO[];
  columnMapping: Record<string, number | undefined>;
  unknownColumns: string[];
  cleaningConfig: string[];
  cleaningSummary: CleaningOperation[];
  warnings: string[];
  previewRows: PreviewRow[];
  previewRowsTotal?: number;
  eligibleLeadsTotal?: number;
  confirmResult: {
    added?: number;
    matchedExisting?: number;
    updatedExisting?: number;
    skipped?: number;
    failed?: number;
    totalEligible?: number;
    existingAction?: string;
    includePossibleDuplicates?: boolean;
    errorDetails?: string[];
    confirmedAt?: string;
  };
  eligibleLeads: Array<{
    id: string;
    token: string;
    name: string;
    phone: string;
    email: string;
    institute: string;
    owner: string;
    status: string;
    approvalStatus: string;
    product: string;
  }>;
  allocations: Array<{
    id: string;
    leadId: string;
    leadToken: string;
    leadName: string;
    assignedToId?: string | null;
    assignedToName: string;
    assignedToRole?: string;
    assignedByName: string;
    assignedByRole: string;
    previousOwner: string;
    allocationMode: string;
    status: string;
    note: string;
    assignedAt: string;
  }>;
  worksheets?: WorksheetDTO[];
  worksheetSummary?: WorkbookSummaryDTO;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveEmployeeOption {
  id: string;
  userCode?: string;
  name: string;
  role: string;
  products?: string;
  email: string;
  phone?: string;
  status?: string;
  emailVerified?: boolean;
  active: boolean;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(init?.headers || {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const importsApi = {
  async getProducts(includeInactive = false): Promise<Product[]> {
    const qs = includeInactive ? '?includeInactive=true' : '';
    const data = await req<{ products: Product[] }>(`/api/products${qs}`);
    return data.products;
  },

  async createProduct(payload: { name: string; description?: string }): Promise<Product> {
    const data = await req<{ product: Product }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.product;
  },

  async updateProduct(
    id: string,
    payload: { name?: string; description?: string; active?: boolean },
  ): Promise<Product> {
    const data = await req<{ product: Product }>(`/api/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return data.product;
  },

  async deleteProduct(id: string): Promise<{
    deleted: boolean;
    id: string;
    name: string;
    preservedCounts: { leads: number; sheets: number; batches: number; templates: number };
  }> {
    return req(`/api/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getUploadSheets(productId?: string): Promise<{
    sheets: UploadedSheetOption[];
    latestSheet: UploadedSheetOption | null;
  }> {
    const qs = productId ? `?productId=${encodeURIComponent(productId)}` : '';
    return req<{ sheets: UploadedSheetOption[]; latestSheet: UploadedSheetOption | null }>(
      `/api/upload-sheets${qs}`,
    );
  },

  async getActiveEmployees(): Promise<ActiveEmployeeOption[]> {
    const data = await req<{ employees: ActiveEmployeeOption[] }>('/api/imports/employees');
    return data.employees;
  },

  async listBatches(): Promise<ImportBatchDTO[]> {
    const data = await req<{ batches: ImportBatchDTO[] }>('/api/imports/batches');
    return data.batches;
  },

  async getBatch(id: string): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(`/api/imports/batches/${encodeURIComponent(id)}`);
    return data.batch;
  },

  async getBatchRows(
    id: string,
    params: { worksheetId?: string; page?: number; pageSize?: number; filter?: string; search?: string } = {},
  ): Promise<{ rows: PreviewRow[]; total: number; page: number; pageSize: number; totalPages: number }> {
    const sp = new URLSearchParams();
    if (params.worksheetId) sp.set('worksheetId', params.worksheetId);
    if (params.page) sp.set('page', String(params.page));
    if (params.pageSize) sp.set('pageSize', String(params.pageSize));
    if (params.filter && params.filter !== 'all') sp.set('filter', params.filter);
    if (params.search?.trim()) sp.set('search', params.search.trim());
    const qs = sp.toString();
    return req(`/api/imports/batches/${encodeURIComponent(id)}/rows${qs ? `?${qs}` : ''}`);
  },

  async updateWorksheetMapping(
    batchId: string,
    worksheetId: string,
    payload: {
      headerRowIndex?: number;
      mapping: Record<string, number | null | undefined>;
    },
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/worksheets/${encodeURIComponent(worksheetId)}/mapping`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    return data.batch;
  },

  async updateWorksheetSelection(
    batchId: string,
    worksheetId: string,
    selected: boolean,
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/worksheets/${encodeURIComponent(worksheetId)}/selection`,
      {
        method: 'PATCH',
        body: JSON.stringify({ selected }),
      },
    );
    return data.batch;
  },

  async selectAllWorksheets(
    batchId: string,
    mode: 'eligible' | 'all_non_empty' | 'none',
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/worksheets/select-all`,
      {
        method: 'PATCH',
        body: JSON.stringify({ mode }),
      },
    );
    return data.batch;
  },

  async retryWorksheet(batchId: string, worksheetId: string): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(batchId)}/worksheets/${encodeURIComponent(worksheetId)}/retry`,
      { method: 'POST' },
    );
    return data.batch;
  },

  uploadBatchStream(
    payload: {
      productId?: string;
      sheetName: string;
      description?: string;
      templateId?: string;
      templateVersionId?: string;
      file: File;
    },
    onProgress?: (percent: number, loaded: number, total: number) => void,
  ): Promise<ImportBatchDTO> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/imports/batches/upload-stream', true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Filename', encodeURIComponent(payload.file.name));
      xhr.setRequestHeader('X-Sheet-Name', encodeURIComponent(payload.sheetName));
      xhr.setRequestHeader('X-Mime-Type', encodeURIComponent(payload.file.type || 'application/octet-stream'));
      if (payload.productId) xhr.setRequestHeader('X-Product-Id', encodeURIComponent(payload.productId));
      if (payload.description) xhr.setRequestHeader('X-Description', encodeURIComponent(payload.description));
      if (payload.templateId) xhr.setRequestHeader('X-Template-Id', encodeURIComponent(payload.templateId));
      if (payload.templateVersionId) xhr.setRequestHeader('X-Template-Version-Id', encodeURIComponent(payload.templateVersionId));

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, ev.total);
        }
      };

      xhr.onload = () => {
        let data: { batch?: ImportBatchDTO; error?: string } = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && data.batch) {
          resolve(data.batch);
        } else {
          reject(new Error(data.error || `Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading file.'));
      xhr.onabort = () => reject(new Error('Upload was cancelled.'));
      xhr.send(payload.file);
    });
  },

  async cancelBatch(id: string): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' },
    );
    return data.batch;
  },

  async retryBatch(id: string): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(id)}/retry`,
      { method: 'POST' },
    );
    return data.batch;
  },

  async uploadBatch(payload: {
    productId?: string;
    sheetName: string;
    description?: string;
    templateId?: string;
    templateVersionId?: string;
    filename: string;
    mimeType?: string;
    base64Content: string;
  }): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>('/api/imports/batches/upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.batch;
  },

  async updateMapping(
    id: string,
    payload: {
      headerRowIndex?: number;
      mapping: Record<string, number | null | undefined>;
    },
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(id)}/mapping`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    return data.batch;
  },

  async confirmBatch(
    id: string,
    payload: {
      existingAction: 'merge_empty' | 'skip_existing';
      includePossibleDuplicates: boolean;
      idempotencyKey?: string;
    },
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(id)}/confirm`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return data.batch;
  },

  async allocateBatch(
    id: string,
    payload: {
      mode: 'single' | 'round_robin' | 'custom_counts' | 'manual';
      leadIds: string[];
      employeeIds?: string[];
      customCounts?: Array<{ employeeId: string; count: number }>;
      manualAssignments?: Array<{ leadId: string; employeeId: string }>;
      allowReassign?: boolean;
      note?: string;
    },
  ): Promise<ImportBatchDTO> {
    const data = await req<{ batch: ImportBatchDTO }>(
      `/api/imports/batches/${encodeURIComponent(id)}/allocate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return data.batch;
  },

  async downloadOriginalFile(id: string, filename: string): Promise<void> {
    const res = await fetch(`/api/imports/batches/${encodeURIComponent(id)}/file`, {
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'original-upload';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

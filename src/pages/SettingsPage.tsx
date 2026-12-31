import * as React from 'react';
import { AlertTriangle, Ban, CheckCircle2, Hash, Lock, Plus, Trash2, X } from 'lucide-react';
import { STATUS_DEFS, type PageId } from '@/src/lib/config';
import type { AppSettings, Product } from '@/src/lib/types';
import { ROLES, type UserRole } from '@/src/lib/roles';
import { importsApi } from '@/src/services/importsApi';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { FieldLabel, Input } from '@/src/components/ui/input';
import { StatusBadge } from '@/src/components/ui/crm-badges';
import { ColumnManagementSection } from '@/src/components/settings/ColumnManagementSection';

interface SettingsPageProps {
  settings: AppSettings;
  role: UserRole;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onAssignTokens: () => Promise<number>;
  onColumnsChanged?: () => void;
  onCategoriesChanged?: () => Promise<void> | void;
  onNavigate: (page: PageId) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function SettingsPage({
  settings,
  role,
  onSaveSettings,
  onAssignTokens,
  onColumnsChanged,
  onCategoriesChanged,
  onNavigate,
  onNotify,
}: SettingsPageProps) {
  const isAdmin = ROLES[role].permissions.canManageSettings;
  const [gap, setGap] = React.useState(String(settings.followUpGapDays));
  const [drafts, setDrafts] = React.useState<Record<'sources' | 'products' | 'campaigns', string>>({
    sources: '',
    products: '',
    campaigns: '',
  });
  const [prefixDraft, setPrefixDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [categories, setCategories] = React.useState<Product[]>([]);
  const [loadingCategories, setLoadingCategories] = React.useState(false);
  const [categoryBusyId, setCategoryBusyId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Product | null>(null);

  const loadCategories = React.useCallback(async () => {
    setLoadingCategories(true);
    try {
      const list = await importsApi.getProducts(isAdmin);
      setCategories(list);
    } catch {
      setCategories([]);
    } finally {
      setLoadingCategories(false);
    }
  }, [isAdmin]);

  React.useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  React.useEffect(() => {
    setGap(String(settings.followUpGapDays));
  }, [settings.followUpGapDays]);

  const handleSaveGap = async () => {
    const val = parseInt(gap, 10);
    if (!(val >= 0 && val <= 365)) {
      onNotify('Enter a number of days from 0 to 365.', 'error');
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, followUpGapDays: val });
      onNotify('Suggested reminder gap saved.');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addListItem = async (key: 'sources' | 'products' | 'campaigns') => {
    const val = drafts[key].trim();
    if (!val) return;
    if (settings[key].some((item) => item.trim().toLowerCase() === val.toLowerCase())) {
      onNotify('Already in the list.', 'error');
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, [key]: [...settings[key], val] });
      setDrafts((d) => ({ ...d, [key]: '' }));
      onNotify('Saved for the whole team.');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeListItem = async (key: 'sources' | 'products' | 'campaigns', index: number) => {
    const nextList = settings[key].filter((_, i) => i !== index);
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, [key]: nextList });
      onNotify('List updated.');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cleaningRules = settings.cleaningRules?.length
    ? settings.cleaningRules
    : ['p:', 'f:', 'tel:', 'mob:', 'ph:'];

  const addPrefixRule = async () => {
    let val = prefixDraft.trim().toLowerCase();
    if (!val) return;
    if (!val.endsWith(':')) val = `${val}:`;
    if (!/^[a-z0-9_]{1,12}:$/.test(val)) {
      onNotify('Enter a short prefix such as p:, f:, or tel: (letters, numbers, underscore).', 'error');
      return;
    }
    if (cleaningRules.includes(val)) {
      onNotify('Prefix rule already exists.', 'error');
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, cleaningRules: [...cleaningRules, val] });
      setPrefixDraft('');
      onNotify(`Added cleaning prefix "${val}".`);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removePrefixRule = async (index: number) => {
    if (cleaningRules.length <= 1) {
      onNotify('Keep at least one recognized cleaning prefix rule.', 'error');
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings({
        ...settings,
        cleaningRules: cleaningRules.filter((_, i) => i !== index),
      });
      onNotify('Cleaning rules updated.');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBackfillTokens = async () => {
    setBusy(true);
    try {
      const n = await onAssignTokens();
      onNotify(n > 0 ? `${n} leads numbered.` : 'Every lead already has a token number.');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async () => {
    const val = drafts.products.trim();
    if (val.length < 2) {
      onNotify('Enter a category name (at least 2 characters).', 'error');
      return;
    }
    setBusy(true);
    try {
      const created = await importsApi.createProduct({ name: val });
      setDrafts((d) => ({ ...d, products: '' }));
      await loadCategories();
      if (onCategoriesChanged) await onCategoriesChanged();
      onNotify(`Category "${created.name}" added and synced across Import & Export.`);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCategory = async (cat: Product) => {
    const nextActive = !cat.active;
    setCategoryBusyId(cat.id);
    try {
      await importsApi.updateProduct(cat.id, { active: nextActive });
      await loadCategories();
      if (onCategoriesChanged) await onCategoriesChanged();
      onNotify(
        nextActive
          ? `Category "${cat.name}" re-enabled.`
          : `Category "${cat.name}" disabled. Hidden from new selections; historical records preserved.`,
      );
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteTarget) return;
    setCategoryBusyId(deleteTarget.id);
    try {
      const res = await importsApi.deleteProduct(deleteTarget.id);
      setDeleteTarget(null);
      await loadCategories();
      if (onCategoriesChanged) await onCategoriesChanged();
      const kept = res.preservedCounts.leads + res.preservedCounts.sheets + res.preservedCounts.batches;
      onNotify(
        kept > 0
          ? `Category "${res.name}" deleted. ${res.preservedCounts.leads} lead(s), ${res.preservedCounts.sheets} sheet(s), and ${res.preservedCounts.batches} batch(es) safely preserved.`
          : `Category "${res.name}" deleted.`,
      );
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const listBlocks: Array<{ key: 'sources' | 'campaigns'; title: string }> = [
    { key: 'sources', title: 'Lead sources' },
    { key: 'campaigns', title: 'Campaigns' },
  ];

  const activeCategories = categories.filter((c) => c.active);
  const disabledCategories = categories.filter((c) => !c.active);

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <p>
          These lists feed the drop-downs across the app. Executives are managed on the{' '}
          <button
            type="button"
            onClick={() => onNavigate('team')}
            className="text-[var(--color-brand)] font-semibold hover:underline cursor-pointer"
          >
            Team
          </button>{' '}
          page.
        </p>
        {!isAdmin && (
          <span className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
            <Lock className="w-3.5 h-3.5" />
            Only the super admin can change these settings.
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Suggested Reminder Gap (Optional)</CardTitle>
            <CardDescription>
              Controls the optional calculated <b>Suggested Reminder (Auto)</b> date (latest enquiry or contact date plus this many days). It never sets or overwrites the scheduled <b>Next Follow-up</b> date, and is never created during import.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-end gap-2.5 flex-wrap">
              <FieldLabel className="w-[160px]">
                <span>Days after contact</span>
                <Input
                  type="number"
                  min={0}
                  max={365}
                  value={gap}
                  onChange={(e) => setGap(e.target.value)}
                  disabled={!isAdmin}
                  className="tabular-nums"
                />
              </FieldLabel>
              {isAdmin && (
                <Button onClick={handleSaveGap} disabled={busy}>
                  Save
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Token numbers</CardTitle>
            <CardDescription>
              Every lead receives a permanent token number (e.g. IAE-00001) when created. Use this to backfill any unnumbered leads, oldest enquiry first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              onClick={handleBackfillTokens}
              disabled={!isAdmin || busy}
            >
              <Hash className="w-4 h-4" />
              Give token numbers to leads without one
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {listBlocks.map(({ key, title }) => (
          <Card key={key}>
            <CardHeader>
              <CardTitle>{title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {settings[key].map((item, i) => (
                  <span
                    key={`${item}-${i}`}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 pl-2.5 pr-1.5 py-1 text-xs font-medium text-slate-800"
                  >
                    {item}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => removeListItem(key, i)}
                        aria-label={`Remove ${item}`}
                        className="text-slate-400 hover:text-red-600 cursor-pointer p-0.5 rounded"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {isAdmin && (
                <div className="flex gap-2 pt-1">
                  <Input
                    value={drafts[key]}
                    onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addListItem(key);
                    }}
                    placeholder={`Add to ${title.toLowerCase()}…`}
                  />
                  <Button variant="outline" size="icon" onClick={() => addListItem(key)} disabled={busy}>
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Category / Product Management Card (Add, Disable/Enable, Delete with confirmation) */}
      <Card>
        <CardHeader>
          <CardTitle>Products / applications (Categories)</CardTitle>
          <CardDescription>
            Active categories appear across Import, Export, and Lead drop-downs. Disabling a category hides it from new selections while keeping all historical records intact. Deleting requires confirmation and safely preserves linked leads and sheets.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && (
            <div className="flex gap-2 max-w-md">
              <Input
                value={drafts.products}
                onChange={(e) => setDrafts((d) => ({ ...d, products: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAddCategory();
                }}
                placeholder="Add category (e.g. NBA, NAAC)…"
                disabled={busy}
              />
              <Button variant="outline" onClick={() => void handleAddCategory()} disabled={busy}>
                <Plus className="w-4 h-4" />
                Add
              </Button>
            </div>
          )}

          {loadingCategories && categories.length === 0 ? (
            <p className="text-xs text-slate-500">Loading categories…</p>
          ) : categories.length === 0 ? (
            <p className="text-xs text-slate-500">No categories configured yet.</p>
          ) : (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="text-left px-3 py-2 font-semibold">Category / Product</th>
                      <th className="text-left px-3 py-2 font-semibold">Code</th>
                      <th className="text-left px-3 py-2 font-semibold">Status</th>
                      <th className="text-left px-3 py-2 font-semibold">Linked Records</th>
                      {isAdmin && <th className="text-right px-3 py-2 font-semibold">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...activeCategories, ...disabledCategories].map((cat) => {
                      const rowBusy = categoryBusyId === cat.id;
                      return (
                        <tr key={cat.id} className={cat.active ? 'bg-white' : 'bg-slate-50/70'}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            <span className={cat.active ? '' : 'text-slate-500'}>{cat.name}</span>
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-500">{cat.productCode}</td>
                          <td className="px-3 py-2">
                            {cat.active ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                                Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-medium">
                                Disabled
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 tabular-nums">
                            {cat.leadCount} lead(s) · {cat.sheetCount} sheet(s)
                            {(cat.batchCount ?? 0) > 0 ? ` · ${cat.batchCount} batch(es)` : ''}
                          </td>
                          {isAdmin && (
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={rowBusy}
                                  onClick={() => void handleToggleCategory(cat)}
                                >
                                  {cat.active ? (
                                    <>
                                      <Ban className="w-3.5 h-3.5" />
                                      Disable
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Enable
                                    </>
                                  )}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={rowBusy}
                                  onClick={() => setDeleteTarget(cat)}
                                  className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </Button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {disabledCategories.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  {disabledCategories.length} disabled categor{disabledCategories.length === 1 ? 'y is' : 'ies are'} hidden from new Import and Lead drop-downs. Historical leads remain accessible and exportable.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Import data cleaning prefixes</CardTitle>
          <CardDescription>
            Recognized leading prefixes stripped automatically during Excel/CSV import processing (for example, <code>p: +91 9876543210</code> → <code>+91 9876543210</code>). Original uploaded files are always preserved untouched.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {cleaningRules.map((rule, i) => (
              <span
                key={`${rule}-${i}`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 pl-2.5 pr-1.5 py-1 text-xs font-mono font-medium text-slate-800"
              >
                {rule}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => removePrefixRule(i)}
                    aria-label={`Remove ${rule}`}
                    className="text-slate-400 hover:text-red-600 cursor-pointer p-0.5 rounded"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
          {isAdmin && (
            <div className="flex gap-2 max-w-xs pt-1">
              <Input
                value={prefixDraft}
                onChange={(e) => setPrefixDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addPrefixRule();
                }}
                placeholder="e.g. wa:"
                className="font-mono"
              />
              <Button variant="outline" size="icon" onClick={addPrefixRule} disabled={busy}>
                <Plus className="w-4 h-4" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <ColumnManagementSection
        isAdmin={isAdmin}
        onColumnsChanged={onColumnsChanged}
        onNotify={onNotify}
      />

      <Card>
        <CardHeader>
          <CardTitle>Status meanings</CardTitle>
          <CardDescription>Reference guide for pipeline stages and outcomes.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <tbody className="divide-y divide-slate-100">
                {STATUS_DEFS.map((s) => (
                  <tr key={s.name}>
                    <td className="px-5 py-2.5 w-[180px]">
                      <StatusBadge status={s.name} />
                    </td>
                    <td className="px-5 py-2.5 text-slate-600">{s.hint}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cat-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-red-50 border border-red-200 p-2 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 id="delete-cat-title" className="text-base font-semibold text-slate-900">
                  Delete category &ldquo;{deleteTarget.name}&rdquo;?
                </h3>
                <p className="text-xs text-slate-600">
                  Code: <span className="font-mono font-medium">{deleteTarget.productCode}</span>
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 space-y-1.5">
              <div>
                Associated records found:{' '}
                <b>{deleteTarget.leadCount} lead(s)</b>,{' '}
                <b>{deleteTarget.sheetCount} sheet(s)</b>
                {(deleteTarget.batchCount ?? 0) > 0 ? (
                  <>, <b>{deleteTarget.batchCount} upload batch(es)</b></>
                ) : null}
                .
              </div>
              <p className="text-slate-600">
                No lead records, sheets, or import history will be deleted. Their links to this category entry will be safely detached, and existing lead category text will remain preserved for reporting and export.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={categoryBusyId === deleteTarget.id}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => void handleConfirmDeleteCategory()}
                disabled={categoryBusyId === deleteTarget.id}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                {categoryBusyId === deleteTarget.id ? 'Deleting…' : 'Confirm Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

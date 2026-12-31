import * as React from 'react';
import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  type PermissionDefinition,
  type PermissionKey,
  type PermissionMap,
} from '@/src/lib/permissions';
import { cn, fmtD } from '@/src/lib/utils';
import { permissionsApi, type UserPermissionProfile } from '@/src/services/permissionsApi';
import { Button } from '@/src/components/ui/button';

interface UserPermissionsEditorProps {
  userId: string;
  userRole: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onSaved?: () => void;
}

function fmtDateTime(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return `${fmtD(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function UserPermissionsEditor({
  userId,
  userRole,
  onNotify,
  onSaved,
}: UserPermissionsEditorProps) {
  const [profile, setProfile] = React.useState<UserPermissionProfile | null>(null);
  const [draft, setDraft] = React.useState<PermissionMap | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  const load = React.useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await permissionsApi.getUser(userId);
      setProfile(data);
      setDraft({ ...data.permissions });
    } catch (err) {
      setError((err as Error).message || 'Could not load permissions.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const toggle = (key: PermissionKey) => {
    if (!draft) return;
    setDraft({ ...draft, [key]: !draft[key] });
  };

  const setGroupValues = (defs: PermissionDefinition[], value: boolean) => {
    if (!draft) return;
    const next = { ...draft };
    for (const d of defs) {
      next[d.key] = value;
    }
    setDraft(next);
  };

  const hasChanges = React.useMemo(() => {
    if (!profile || !draft) return false;
    return Object.keys(draft).some(
      (k) => draft[k as PermissionKey] !== profile.permissions[k as PermissionKey],
    );
  }, [profile, draft]);

  const handleSave = async () => {
    if (!profile || !draft) return;
    const patch: Partial<PermissionMap> = {};
    for (const def of profile.definitions) {
      if (def.directorOnly && profile.user.role !== 'director') continue;
      if (draft[def.key] !== profile.permissions[def.key]) {
        patch[def.key] = draft[def.key];
      }
    }
    if (Object.keys(patch).length === 0) return;
    setSaving(true);
    try {
      const updated = await permissionsApi.updateUser(userId, patch);
      setProfile(updated);
      setDraft({ ...updated.permissions });
      onNotify('Permissions updated and enforced immediately.');
      onSaved?.();
    } catch (err) {
      onNotify((err as Error).message || 'Failed to save permissions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (userRole === 'super_admin') {
    return (
      <div className="pt-4 border-t border-slate-200 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[var(--color-brand)]" />
          Access &amp; Communication Permissions
        </h3>
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-xs text-slate-700 flex items-start gap-2">
          <Lock className="w-3.5 h-3.5 text-[#1240e0] shrink-0 mt-0.5" />
          <span>
            Super Admin always retains full organisation-wide monitoring and communication permissions.
          </span>
        </div>
      </div>
    );
  }

  const directorDefs = (profile?.definitions || []).filter((d) => d.group === 'director_monitoring');
  const commDefs = (profile?.definitions || []).filter((d) => d.group === 'communication');
  const isDirector = userRole === 'director';

  return (
    <div className="pt-4 border-t border-slate-200 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[var(--color-brand)]" />
            {isDirector ? 'Director & Communication Permissions' : 'Communication Permissions'}
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Changes apply immediately on both server APIs and navigation.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={load}
          disabled={loading || saving}
          className="h-7 px-2"
          aria-label="Reload permissions"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading && !draft ? (
        <p className="py-4 text-center text-xs text-slate-400">Loading permissions…</p>
      ) : draft && profile ? (
        <div className="space-y-4">
          {isDirector && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Director Monitoring (Read-only)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setGroupValues(directorDefs, true)}
                    className="text-[10px] font-semibold text-[var(--color-brand)] hover:underline cursor-pointer"
                  >
                    Allow all
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => setGroupValues(directorDefs, false)}
                    className="text-[10px] font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                  >
                    Revoke all
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                {directorDefs.map((def) => (
                  <label
                    key={def.key}
                    className="flex items-start justify-between gap-3 rounded-lg bg-white border border-slate-200/80 px-2.5 py-2 cursor-pointer hover:border-blue-200 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900">{def.label}</div>
                      <div className="text-[10px] text-slate-500 leading-snug">{def.description}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(draft[def.key])}
                      onChange={() => toggle(def.key)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--color-brand)] focus:ring-[var(--color-brand)] shrink-0 cursor-pointer"
                    />
                  </label>
                ))}
              </div>
              <p className="text-[10px] text-slate-500 leading-snug">
                Operational editing (leads, allocations, sheets, employees, campaigns, templates, settings, meetings, visits, follow-ups) remains strictly disabled for Director.
              </p>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Communication &amp; Messaging
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupValues(commDefs, true)}
                  className="text-[10px] font-semibold text-[var(--color-brand)] hover:underline cursor-pointer"
                >
                  Allow all
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setGroupValues(commDefs, false)}
                  className="text-[10px] font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                >
                  Revoke all
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              {commDefs.map((def) => (
                <label
                  key={def.key}
                  className="flex items-start justify-between gap-3 rounded-lg bg-white border border-slate-200/80 px-2.5 py-2 cursor-pointer hover:border-blue-200 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900">{def.label}</div>
                    <div className="text-[10px] text-slate-500 leading-snug">{def.description}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(draft[def.key])}
                    onChange={() => toggle(def.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--color-brand)] focus:ring-[var(--color-brand)] shrink-0 cursor-pointer"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] text-slate-500">
              {profile.updatedAt
                ? `Last updated ${fmtDateTime(profile.updatedAt)}${profile.updatedByName ? ` by ${profile.updatedByName}` : ''}`
                : 'Using role defaults'}
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={!hasChanges || saving}
            >
              {saving ? 'Saving…' : 'Save permissions'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

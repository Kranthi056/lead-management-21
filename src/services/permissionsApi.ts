import type { PermissionDefinition, PermissionMap } from '../lib/permissions';

async function req<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options?.headers ?? {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export interface UserPermissionProfile {
  user: {
    id: string;
    userCode: string;
    name: string;
    email: string;
    role: string;
    status: string;
  };
  permissions: PermissionMap;
  overrides: Partial<PermissionMap>;
  updatedByName: string;
  updatedAt: string | null;
  definitions: PermissionDefinition[];
}

export const permissionsApi = {
  getMine() {
    return req<{ permissions: PermissionMap; role: string }>('/api/permissions/me');
  },
  getUser(userId: string) {
    return req<UserPermissionProfile>(`/api/permissions/users/${encodeURIComponent(userId)}`);
  },
  updateUser(userId: string, permissions: Partial<PermissionMap>) {
    return req<UserPermissionProfile>(`/api/permissions/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ permissions }),
    });
  },
};

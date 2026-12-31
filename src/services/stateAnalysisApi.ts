async function req<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export interface StateRowMetric {
  state: string;
  leads: number;
  seoLeads: number;
  institutions: number;
  newCount: number;
  interested: number;
  won: number;
  lost: number;
  followUpsPending: number;
  followUpsCompleted: number;
  meetings: number;
  visits: number;
  conversionRate: number;
  byProduct: Record<string, number>;
  byCampaign: Record<string, number>;
  byStatus: Record<string, number>;
  byEmployee: Record<string, number>;
}

export interface StateAnalysisData {
  today: string;
  dimension: 'lead' | 'institution';
  roleScope: string;
  range: { from: string; to: string; label: string };
  seoExternalAvailable: boolean;
  seoDataNote?: string;
  totals: {
    uniqueLeads: number;
    seoLeads: number;
    statesWithLeads: number;
    missingStateLeads: number;
    institutions: number;
    wonLeads: number;
    conversionRate: number;
    followUpsPending: number;
    meetings: number;
    visits: number;
  };
  states: StateRowMetric[];
  distributions: {
    products: Array<{ name: string; count: number }>;
    campaigns: Array<{ name: string; count: number }>;
    employees: Array<{ name: string; count: number }>;
    statuses: Array<{ name: string; count: number }>;
  };
  trends: {
    daily: Array<{ date: string; count: number }>;
    weekly: Array<{ week: string; count: number }>;
    monthly: Array<{ month: string; count: number }>;
  };
  sampleCrossStateMismatch: Array<{
    id: string;
    token: string;
    name: string;
    leadState: string;
    institutionState: string;
  }>;
  filterOptions: {
    leadStates: string[];
    institutionStates: string[];
    cities: string[];
    districts: string[];
    products: string[];
    campaigns: string[];
    sources: string[];
    employees: string[];
  };
}

export const stateAnalysisApi = {
  get(params: Record<string, string | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    return req<StateAnalysisData>(`/api/state-analysis?${qs.toString()}`);
  },
};

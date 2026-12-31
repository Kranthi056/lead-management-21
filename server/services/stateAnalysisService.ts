import { prisma } from '../lib/prisma.ts';
import { dateRangeForPeriod, todayInTimezone } from '../lib/businessRules.ts';
import { executiveLeadWhere } from '../lib/leadScope.ts';
import { settingsService } from './settingsService.ts';
import { permissionService } from './permissionService.ts';
import type { PublicUserDTO } from './authService.ts';

export const STATE_NOT_AVAILABLE = 'State Not Available';

const SEO_SOURCE_KEYWORDS = ['seo', 'organic', 'website', 'google', 'search', 'blog'];
const LOST_STATUSES = new Set(['Not interested', 'Invalid']);

// Canonical India states & UTs normalization (only exact / unambiguous names — never guesses)
const CANONICAL_STATES: Record<string, string> = {
  'andhra pradesh': 'Andhra Pradesh',
  'arunachal pradesh': 'Arunachal Pradesh',
  assam: 'Assam',
  bihar: 'Bihar',
  chhattisgarh: 'Chhattisgarh',
  goa: 'Goa',
  gujarat: 'Gujarat',
  haryana: 'Haryana',
  'himachal pradesh': 'Himachal Pradesh',
  jharkhand: 'Jharkhand',
  karnataka: 'Karnataka',
  kerala: 'Kerala',
  'madhya pradesh': 'Madhya Pradesh',
  maharashtra: 'Maharashtra',
  manipur: 'Manipur',
  meghalaya: 'Meghalaya',
  mizoram: 'Mizoram',
  nagaland: 'Nagaland',
  odisha: 'Odisha',
  orissa: 'Odisha',
  punjab: 'Punjab',
  rajasthan: 'Rajasthan',
  sikkim: 'Sikkim',
  'tamil nadu': 'Tamil Nadu',
  telangana: 'Telangana',
  tripura: 'Tripura',
  'uttar pradesh': 'Uttar Pradesh',
  uttarakhand: 'Uttarakhand',
  'west bengal': 'West Bengal',
  'andaman and nicobar islands': 'Andaman and Nicobar Islands',
  chandigarh: 'Chandigarh',
  'dadra and nagar haveli and daman and diu': 'Dadra and Nagar Haveli and Daman and Diu',
  delhi: 'Delhi',
  'nct of delhi': 'Delhi',
  'new delhi': 'Delhi',
  'jammu and kashmir': 'Jammu and Kashmir',
  ladakh: 'Ladakh',
  lakshadweep: 'Lakshadweep',
  puducherry: 'Puducherry',
  pondicherry: 'Puducherry',
};

export function normalizeIndianState(raw?: string | null): string {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return STATE_NOT_AVAILABLE;
  const canonical = CANONICAL_STATES[cleaned.toLowerCase()];
  if (canonical) return canonical;
  // Preserve exact non-empty value rather than guessing a different state
  return cleaned;
}

function isSeoSource(source: string, campaign: string): boolean {
  const src = String(source || '').toLowerCase();
  const hay = `${source} ${campaign}`.toLowerCase();
  if (src.includes('google ads') || src.includes('facebook') || src.includes('instagram') || hay.includes('paid ads') || hay.includes('ppc')) {
    return false;
  }
  return SEO_SOURCE_KEYWORDS.some((kw) => hay.includes(kw));
}

function getIsoWeekKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (isNaN(d.getTime())) return '';
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export interface StateAnalysisFilters {
  dimension?: 'lead' | 'institution';
  leadState?: string;
  institutionState?: string;
  city?: string;
  district?: string;
  product?: string;
  campaign?: string;
  source?: string;
  employee?: string;
  role?: string;
  status?: string;
  period?: string;
  from?: string;
  to?: string;
}

export const stateAnalysisService = {
  async analyze(actor: PublicUserDTO, filters: StateAnalysisFilters) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && actor.role === 'director' && !perms.viewStateAnalysis) {
      throw Object.assign(new Error('You do not have permission to view state-wise analysis.'), { status: 403 });
    }
    if (actor.role !== 'super_admin' && actor.role !== 'director' && !perms.viewStateAnalysis) {
      throw Object.assign(new Error('You do not have permission to view state-wise analysis.'), { status: 403 });
    }

    const tz = await settingsService.getTimezone();
    const today = todayInTimezone(tz);
    const hasDateFilter = Boolean(filters.from || filters.to || (filters.period && filters.period !== 'all'));
    const range = hasDateFilter
      ? dateRangeForPeriod(filters.period || 'month', tz, filters.from, filters.to)
      : { from: '2000-01-01', to: '2099-12-31', label: 'All Time' };

    const activeDimension: 'lead' | 'institution' =
      filters.dimension === 'institution' ? 'institution' : 'lead';

    // Strict role-based lead scope (one central Lead register!)
    const leadWhere: Record<string, unknown> = { isArchived: false };
    if (actor.role === 'executive') {
      leadWhere.AND = [executiveLeadWhere(actor)];
    }

    const [leads, institutions, users, meetings, visits, followUps] = await Promise.all([
      prisma.lead.findMany({
        where: leadWhere,
        select: {
          id: true,
          token: true,
          name: true,
          owner: true,
          status: true,
          city: true,
          district: true,
          state: true,
          institutionState: true,
          source: true,
          campaign: true,
          product: true,
          enquiryDate: true,
          createdAt: true,
          institutionId: true,
          institutionRef: {
            select: { id: true, name: true, state: true, district: true, city: true },
          },
          allocations: {
            where: { status: 'active' },
            select: { assignedToId: true, assignedToName: true, assignedToRole: true },
          },
        },
      }),
      prisma.institution.findMany({
        select: { id: true, name: true, state: true, district: true, city: true, status: true },
      }),
      prisma.user.findMany({
        where: { role: { not: 'super_admin' } },
        select: { id: true, name: true, role: true },
      }),
      prisma.meeting.findMany({
        select: { id: true, leadId: true, meetingDate: true, status: true, ownerUserId: true, ownerName: true },
      }),
      prisma.visit.findMany({
        select: { id: true, leadId: true, visitDate: true, status: true, ownerUserId: true, ownerName: true },
      }),
      prisma.followUp.findMany({
        select: { id: true, leadId: true, followUpDate: true, status: true, executiveUserId: true, executiveName: true },
      }),
    ]);

    // Resolve INDEPENDENT Lead State and Institution State (never substitute one for the other!)
    const enriched = leads.map((l) => {
      const leadState = normalizeIndianState(l.state);
      // Institution State comes strictly from Lead.institutionState or linked Institution.state — NEVER Lead.state!
      const rawInstState = (l.institutionState || '').trim() || (l.institutionRef?.state || '').trim();
      const institutionState = normalizeIndianState(rawInstState);
      const city = (l.city || l.institutionRef?.city || '').trim();
      const district = (l.district || l.institutionRef?.district || '').trim();
      const refDate = l.enquiryDate || l.createdAt.toISOString().slice(0, 10);
      return {
        ...l,
        leadState,
        institutionState,
        resolvedCity: city,
        resolvedDistrict: district,
        refDate,
      };
    });

    // Role lookup for filtering
    const userById = new Map(users.map((u) => [u.id, u]));
    const userByName = new Map(users.map((u) => [u.name.toLowerCase(), u]));

    // SEO Manager scoping: strictly show real SEO-tagged CRM leads; never fabricate external metrics
    const applySeoFilter = actor.role === 'seo_manager';

    const filtered = enriched.filter((l) => {
      if (applySeoFilter && !isSeoSource(l.source, l.campaign)) return false;
      if (hasDateFilter && (l.refDate < range.from || l.refDate > range.to)) return false;
      if (filters.leadState && filters.leadState !== 'all' && l.leadState !== filters.leadState) return false;
      if (
        filters.institutionState &&
        filters.institutionState !== 'all' &&
        l.institutionState !== filters.institutionState
      ) {
        return false;
      }
      if (filters.city && filters.city !== 'all' && l.resolvedCity.toLowerCase() !== filters.city.toLowerCase()) {
        return false;
      }
      if (
        filters.district &&
        filters.district !== 'all' &&
        l.resolvedDistrict.toLowerCase() !== filters.district.toLowerCase()
      ) {
        return false;
      }
      if (filters.product && filters.product !== 'all' && l.product !== filters.product) return false;
      if (filters.campaign && filters.campaign !== 'all' && l.campaign !== filters.campaign) return false;
      if (filters.source && filters.source !== 'all' && l.source !== filters.source) return false;
      if (filters.status && filters.status !== 'all' && l.status !== filters.status) return false;
      if (filters.employee && filters.employee !== 'all') {
        const emp = filters.employee.toLowerCase();
        const matchOwner = (l.owner || '').toLowerCase() === emp;
        const matchAlloc = l.allocations.some(
          (a) => (a.assignedToId || '').toLowerCase() === emp || (a.assignedToName || '').toLowerCase() === emp,
        );
        if (!matchOwner && !matchAlloc) return false;
      }
      if (filters.role && filters.role !== 'all') {
        const matchAllocRole = l.allocations.some((a) => {
          if (a.assignedToRole === filters.role) return true;
          const u = a.assignedToId ? userById.get(a.assignedToId) : undefined;
          return u?.role === filters.role;
        });
        const ownerUser = l.owner ? userByName.get(l.owner.toLowerCase()) : undefined;
        if (!matchAllocRole && ownerUser?.role !== filters.role) return false;
      }
      return true;
    });

    // If SEO manager, compute real SEO-tagged subset alongside total permitted leads
    const seoLeadsCount = filtered.filter((l) => isSeoSource(l.source, l.campaign)).length;

    const leadById = new Map(filtered.map((l) => [l.id, l]));
    const getDimState = (l: (typeof filtered)[number]) =>
      activeDimension === 'institution' ? l.institutionState : l.leadState;

    // Aggregate per-state metrics (unique central Lead ID counted once)
    type StateBucket = {
      state: string;
      leads: number;
      seoLeads: number;
      institutions: number;
      institutionIds: Set<string>;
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
    };

    const stateMap = new Map<string, StateBucket>();
    const ensureBucket = (st: string): StateBucket => {
      let b = stateMap.get(st);
      if (!b) {
        b = {
          state: st,
          leads: 0,
          seoLeads: 0,
          institutions: 0,
          institutionIds: new Set<string>(),
          newCount: 0,
          interested: 0,
          won: 0,
          lost: 0,
          followUpsPending: 0,
          followUpsCompleted: 0,
          meetings: 0,
          visits: 0,
          conversionRate: 0,
          byProduct: {},
          byCampaign: {},
          byStatus: {},
          byEmployee: {},
        };
        stateMap.set(st, b);
      }
      return b;
    };

    // For Institution dimension, also include registered institutions (so institution totals reflect real master data)
    if (activeDimension === 'institution' && actor.role !== 'executive') {
      for (const inst of institutions) {
        const st = normalizeIndianState(inst.state);
        if (filters.institutionState && filters.institutionState !== 'all' && st !== filters.institutionState) continue;
        if (filters.city && filters.city !== 'all' && inst.city.toLowerCase() !== filters.city.toLowerCase()) continue;
        if (filters.district && filters.district !== 'all' && inst.district.toLowerCase() !== filters.district.toLowerCase()) continue;
        ensureBucket(st).institutionIds.add(inst.id);
      }
    }

    const dailyMap = new Map<string, number>();
    const weeklyMap = new Map<string, number>();
    const monthlyMap = new Map<string, number>();
    const productMap = new Map<string, number>();
    const campaignMap = new Map<string, number>();
    const employeeMap = new Map<string, number>();
    const statusMap = new Map<string, number>();

    for (const l of filtered) {
      const st = getDimState(l);
      const b = ensureBucket(st);
      b.leads++;
      if (isSeoSource(l.source, l.campaign)) b.seoLeads++;
      if (l.institutionId) b.institutionIds.add(l.institutionId);
      if (l.status === 'New') b.newCount++;
      if (l.status === 'Interested') b.interested++;
      if (l.status === 'Won') b.won++;
      if (LOST_STATUSES.has(l.status)) b.lost++;

      const prod = l.product || 'Unspecified';
      const camp = l.campaign || 'Unspecified';
      const emp = l.owner || 'Unassigned';
      b.byProduct[prod] = (b.byProduct[prod] || 0) + 1;
      b.byCampaign[camp] = (b.byCampaign[camp] || 0) + 1;
      b.byStatus[l.status] = (b.byStatus[l.status] || 0) + 1;
      b.byEmployee[emp] = (b.byEmployee[emp] || 0) + 1;

      productMap.set(prod, (productMap.get(prod) || 0) + 1);
      campaignMap.set(camp, (campaignMap.get(camp) || 0) + 1);
      employeeMap.set(emp, (employeeMap.get(emp) || 0) + 1);
      statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1);

      if (l.refDate) {
        dailyMap.set(l.refDate, (dailyMap.get(l.refDate) || 0) + 1);
        const wk = getIsoWeekKey(l.refDate);
        if (wk) weeklyMap.set(wk, (weeklyMap.get(wk) || 0) + 1);
        const ym = l.refDate.slice(0, 7);
        monthlyMap.set(ym, (monthlyMap.get(ym) || 0) + 1);
      }
    }

    for (const f of followUps) {
      const lead = leadById.get(f.leadId);
      if (!lead) continue;
      const b = ensureBucket(getDimState(lead));
      if (f.status === 'scheduled') b.followUpsPending++;
      if (f.status === 'completed') b.followUpsCompleted++;
    }
    for (const m of meetings) {
      if (!m.leadId) continue;
      const lead = leadById.get(m.leadId);
      if (!lead) continue;
      ensureBucket(getDimState(lead)).meetings++;
    }
    for (const v of visits) {
      if (!v.leadId) continue;
      const lead = leadById.get(v.leadId);
      if (!lead) continue;
      ensureBucket(getDimState(lead)).visits++;
    }

    const states = [...stateMap.values()]
      .map((b) => ({
        state: b.state,
        leads: b.leads,
        seoLeads: b.seoLeads,
        institutions: b.institutionIds.size,
        newCount: b.newCount,
        interested: b.interested,
        won: b.won,
        lost: b.lost,
        followUpsPending: b.followUpsPending,
        followUpsCompleted: b.followUpsCompleted,
        meetings: b.meetings,
        visits: b.visits,
        conversionRate: b.leads > 0 ? Math.round((b.won / b.leads) * 1000) / 10 : 0,
        byProduct: b.byProduct,
        byCampaign: b.byCampaign,
        byStatus: b.byStatus,
        byEmployee: b.byEmployee,
      }))
      .sort((a, b) => b.leads - a.leads || b.institutions - a.institutions || a.state.localeCompare(b.state));

    // Separate filter option lists (never mix Lead State & Institution State options!)
    const leadStateOptions = [...new Set(enriched.map((l) => l.leadState))].sort();
    const institutionStateOptions = [
      ...new Set([
        ...enriched.map((l) => l.institutionState),
        ...institutions.map((i) => normalizeIndianState(i.state)),
      ]),
    ].sort();
    const cityOptions = [...new Set(enriched.map((l) => l.resolvedCity).filter(Boolean))].sort();
    const districtOptions = [...new Set(enriched.map((l) => l.resolvedDistrict).filter(Boolean))].sort();
    const productOptions = [...new Set(enriched.map((l) => l.product).filter(Boolean))].sort();
    const campaignOptions = [...new Set(enriched.map((l) => l.campaign).filter(Boolean))].sort();
    const sourceOptions = [...new Set(enriched.map((l) => l.source).filter(Boolean))].sort();
    const employeeOptions =
      actor.role === 'executive'
        ? [actor.name]
        : [...new Set(enriched.map((l) => l.owner).filter(Boolean))].sort();

    const uniqueInstitutionIds = new Set(filtered.map((l) => l.institutionId).filter(Boolean));
    const wonTotal = filtered.filter((l) => l.status === 'Won').length;

    return {
      today,
      dimension: activeDimension,
      roleScope: actor.role,
      range,
      seoExternalAvailable: false,
      seoDataNote: applySeoFilter
        ? 'SEO metrics reflect real CRM leads tagged with organic/SEO/website/Google sources. External GA4 / Search Console traffic is not connected.'
        : undefined,
      totals: {
        uniqueLeads: filtered.length,
        seoLeads: seoLeadsCount,
        statesWithLeads: states.filter((s) => s.leads > 0 && s.state !== STATE_NOT_AVAILABLE).length,
        missingStateLeads: filtered.filter((l) => getDimState(l) === STATE_NOT_AVAILABLE).length,
        institutions: activeDimension === 'institution' && actor.role !== 'executive' ? institutions.length : uniqueInstitutionIds.size,
        wonLeads: wonTotal,
        conversionRate: filtered.length > 0 ? Math.round((wonTotal / filtered.length) * 1000) / 10 : 0,
        followUpsPending: states.reduce((acc, s) => acc + s.followUpsPending, 0),
        meetings: states.reduce((acc, s) => acc + s.meetings, 0),
        visits: states.reduce((acc, s) => acc + s.visits, 0),
      },
      states,
      distributions: {
        products: [...productMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 12),
        campaigns: [...campaignMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 12),
        employees: [...employeeMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 15),
        statuses: [...statusMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      },
      trends: {
        daily: [...dailyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([date, count]) => ({ date, count })),
        weekly: [...weeklyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-16).map(([week, count]) => ({ week, count })),
        monthly: [...monthlyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([month, count]) => ({ month, count })),
      },
      sampleCrossStateMismatch: enriched
        .filter(
          (l) =>
            l.leadState !== STATE_NOT_AVAILABLE &&
            l.institutionState !== STATE_NOT_AVAILABLE &&
            l.leadState !== l.institutionState,
        )
        .slice(0, 10)
        .map((l) => ({
          id: l.id,
          token: l.token || '',
          name: l.name,
          leadState: l.leadState,
          institutionState: l.institutionState,
        })),
      filterOptions: {
        leadStates: leadStateOptions,
        institutionStates: institutionStateOptions,
        cities: cityOptions,
        districts: districtOptions,
        products: productOptions,
        campaigns: campaignOptions,
        sources: sourceOptions,
        employees: employeeOptions,
      },
    };
  },
};

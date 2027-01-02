import { prisma } from '../database/prisma.js';
import { env } from '../config/env.js';
import { LocationFilterService } from './locationFilter.service.js';
import { chennaiAreaTerm } from '../utils/chennaiArea.js';

/**
 * Public display gate (Salman decision, 2 Jan 2027).
 *
 * Pilot Mama publicly shows ONLY companies that currently have at least
 * one active Chennai-area job. For those companies, ALL their India jobs
 * show (incl. Remote-India). Non-India jobs never show publicly — this
 * supersedes the 24 Dec 2026 "keep the other world jobs" rule for public
 * display. Companies with no Chennai opening are hidden (and their
 * sources paused reversibly — see sourcePause.service.ts); nothing is
 * hard-deleted. Employer/staff postings follow the same public gate:
 * an employer company qualifies through its own Chennai posting, and a
 * non-Chennai employer posting of a non-qualifying company is hidden
 * from the public but stays visible in the employer/admin workspaces
 * (those use their own scoped endpoints, never this gate).
 *
 * Implementation: computed snapshot, no migration. One slim query over
 * candidate-visible jobs (id/company/location fields only) is evaluated
 * with the exact Chennai-area + India predicates in JS and cached in
 * process for PUBLIC_GATE_CACHE_MS (default 60s). Public queries then
 * filter by companyId IN (gated set, ~100 ids) plus the smaller of
 * (non-India ids of gated companies) NOT IN / (public ids) IN, so
 * pagination totals stay exact without N+1 or a per-request full scan.
 * A stored isChennaiArea boolean + index is the P1 optimisation if the
 * snapshot query ever shows up in latency.
 */

export interface GateJobRow {
  id: string;
  companyId: string;
  location?: string | null;
  city?: string | null;
  stateProvince?: string | null;
  country?: string | null;
  remoteType?: string | null;
}

export interface PublicGateSnapshot {
  /** Companies with >= 1 active Chennai-area job. */
  gatedCompanyIds: Set<string>;
  /** Active Chennai-area job ids (of gated companies, by construction). */
  chennaiJobIds: Set<string>;
  /** Publicly visible job ids: India jobs of gated companies. */
  publicJobIds: Set<string>;
  /** Non-India active jobs of gated companies (excluded publicly). */
  nonIndiaJobIds: Set<string>;
  chennaiCountByCompany: Map<string, number>;
  publicCountByCompany: Map<string, number>;
  /** Chennai-area term -> active Chennai job count. */
  areaCounts: Map<string, number>;
  computedAt: Date;
}

/** Pure snapshot builder (unit-testable without a database). */
export function buildGateSnapshot(rows: GateJobRow[], now = new Date()): PublicGateSnapshot {
  const chennaiJobIds = new Set<string>();
  const gatedCompanyIds = new Set<string>();
  const chennaiCountByCompany = new Map<string, number>();
  const areaCounts = new Map<string, number>();

  for (const row of rows) {
    const term = chennaiAreaTerm(row);
    if (term) {
      chennaiJobIds.add(row.id);
      gatedCompanyIds.add(row.companyId);
      chennaiCountByCompany.set(row.companyId, (chennaiCountByCompany.get(row.companyId) || 0) + 1);
      areaCounts.set(term, (areaCounts.get(term) || 0) + 1);
    }
  }

  const publicJobIds = new Set<string>();
  const nonIndiaJobIds = new Set<string>();
  const publicCountByCompany = new Map<string, number>();
  for (const row of rows) {
    if (!gatedCompanyIds.has(row.companyId)) continue;
    // India predicate incl. Remote-India; drops non-India (incl. old
    // grandfathered world jobs) and no-location postings.
    if (LocationFilterService.evaluate(row, 'india').keep) {
      publicJobIds.add(row.id);
      publicCountByCompany.set(row.companyId, (publicCountByCompany.get(row.companyId) || 0) + 1);
    } else {
      nonIndiaJobIds.add(row.id);
    }
  }

  return {
    gatedCompanyIds,
    chennaiJobIds,
    publicJobIds,
    nonIndiaJobIds,
    chennaiCountByCompany,
    publicCountByCompany,
    areaCounts,
    computedAt: now
  };
}

/**
 * Prisma id filter for public jobs, choosing the shorter id list.
 * Combine with candidateVisibleJobWhere + companyId gate as needed.
 */
export function publicJobIdFilter(snapshot: PublicGateSnapshot): { id: { in: string[] } | { notIn: string[] } } {
  if (snapshot.publicJobIds.size === 0) return { id: { in: [] } };
  if (snapshot.nonIndiaJobIds.size <= snapshot.publicJobIds.size) {
    return { id: { notIn: [...snapshot.nonIndiaJobIds] } };
  }
  return { id: { in: [...snapshot.publicJobIds] } };
}

/** Prisma where fragment restricting a job query to the public gate. */
export function publicGateJobWhere(snapshot: PublicGateSnapshot): Record<string, unknown> {
  return {
    companyId: { in: [...snapshot.gatedCompanyIds] },
    ...publicJobIdFilter(snapshot)
  };
}

export function isPublicJob(
  snapshot: PublicGateSnapshot,
  job: { id: string; companyId: string }
): boolean {
  return snapshot.publicJobIds.has(job.id) && snapshot.gatedCompanyIds.has(job.companyId);
}

let cached: PublicGateSnapshot | null = null;
let inFlight: Promise<PublicGateSnapshot> | null = null;

export class PublicGateService {
  public static async getSnapshot(): Promise<PublicGateSnapshot> {
    const ttlMs = env.PUBLIC_GATE_CACHE_MS;
    if (cached && Date.now() - cached.computedAt.getTime() < ttlMs) return cached;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const rows = await prisma.job.findMany({
        where: {
          status: 'ACTIVE',
          OR: [
            { organizationJobStatus: null },
            { organizationJobStatus: 'PUBLISHED' }
          ]
        },
        select: {
          id: true, companyId: true, location: true, city: true,
          stateProvince: true, country: true, remoteType: true
        }
      });
      cached = buildGateSnapshot(rows as GateJobRow[]);
      return cached;
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  }

  /** Drop the cached snapshot (after pause/unpause or in tests). */
  public static invalidate(): void {
    cached = null;
  }
}

/**
 * Audit fix A: invalidate the public-gate snapshot (which also feeds the
 * sitemap and landing data — they have no separate cache) after any
 * employer/staff job publish/pause/close/create/update/delete, so a
 * published job is public immediately and a closed job leaves the
 * sitemap on the next request instead of after the TTL.
 */
export function invalidatePublicGateCache(): void {
  PublicGateService.invalidate();
}

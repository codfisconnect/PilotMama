import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';
import { JobRepositoryV1 } from '../repositories/job.repository.js';
import { PublicGateService } from './publicGate.service.js';
import { isChennaiAreaJob } from '../utils/chennaiArea.js';

/**
 * Reversible pausing of sources whose company has no Chennai opening
 * (Salman, 2 Jan 2027). Pausing = enabled=false +
 * discoveryMetadata.pausedReason/pausedAt + expire (not delete) the
 * source's ingested jobs via the existing mechanism. Rollback =
 * re-enable + resync (script --rollback, or the probe below does it
 * automatically when a Chennai opening appears).
 *
 * Employer/staff postings are never touched by pausing.
 */
export const PAUSED_NO_CHENNAI_REASON = 'no-chennai-openings-2027-01';
export const PROBE_MIN_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PausePlanEntry {
  sourceId: string;
  companyId: string;
  companyName: string;
  activeJobs: number;
  chennaiJobs: number;
}

export interface PausePlan {
  /** Enabled sources of companies with active jobs but zero Chennai jobs. */
  toPause: PausePlanEntry[];
  /** Enabled sources of companies with zero active jobs (not paused by default:
   *  may be a broken/new Chennai board that has not synced successfully yet). */
  zeroJobSources: PausePlanEntry[];
  gatedCompanies: number;
  totalEnabledSources: number;
}

export async function planPauseNoChennaiSources(): Promise<PausePlan> {
  const gate = await PublicGateService.getSnapshot();
  const [sources, activeCounts] = await Promise.all([
    prisma.jobSourceConfiguration.findMany({
      where: { enabled: true },
      select: { id: true, companyId: true, company: { select: { name: true } } }
    }),
    prisma.job.groupBy({
      by: ['companyId'],
      where: {
        status: 'ACTIVE',
        OR: [{ organizationJobStatus: null }, { organizationJobStatus: 'PUBLISHED' }]
      },
      _count: { _all: true }
    })
  ]);
  const activeByCompany = new Map(activeCounts.map(r => [r.companyId, r._count._all]));
  const toPause: PausePlanEntry[] = [];
  const zeroJobSources: PausePlanEntry[] = [];
  for (const source of sources) {
    if (gate.gatedCompanyIds.has(source.companyId)) continue;
    const entry: PausePlanEntry = {
      sourceId: source.id,
      companyId: source.companyId,
      companyName: source.company.name,
      activeJobs: activeByCompany.get(source.companyId) || 0,
      chennaiJobs: 0
    };
    if (entry.activeJobs > 0) toPause.push(entry);
    else zeroJobSources.push(entry);
  }
  const byName = (a: PausePlanEntry, b: PausePlanEntry) => a.companyName.localeCompare(b.companyName);
  return {
    toPause: toPause.sort(byName),
    zeroJobSources: zeroJobSources.sort(byName),
    gatedCompanies: gate.gatedCompanyIds.size,
    totalEnabledSources: sources.length
  };
}

/** Pause one source reversibly and expire its ingested jobs. */
export async function pauseSourceNoChennai(sourceId: string): Promise<{ expiredJobs: number }> {
  const config = await prisma.jobSourceConfiguration.findUnique({
    where: { id: sourceId },
    select: { discoveryMetadata: true }
  });
  if (!config) return { expiredJobs: 0 };
  await prisma.jobSourceConfiguration.update({
    where: { id: sourceId },
    data: {
      enabled: false,
      discoveryMetadata: {
        ...((config.discoveryMetadata as any) || {}),
        pausedReason: PAUSED_NO_CHENNAI_REASON,
        pausedAt: new Date().toISOString()
      }
    }
  });
  const expiredJobs = await JobRepositoryV1.expireJobsForSource(sourceId);
  PublicGateService.invalidate();
  return { expiredJobs };
}

export async function applyPausePlan(
  plan: PausePlan,
  includeZeroJobSources = false
): Promise<{ pausedSources: number; expiredJobs: number }> {
  const entries = includeZeroJobSources ? [...plan.toPause, ...plan.zeroJobSources] : plan.toPause;
  let expiredJobs = 0;
  for (const entry of entries) {
    const result = await pauseSourceNoChennai(entry.sourceId);
    expiredJobs += result.expiredJobs;
    logger.info(
      `[SourcePause] Paused ${entry.companyName} (${entry.sourceId}): ` +
      `${entry.activeJobs} active jobs, 0 Chennai, expired ${result.expiredJobs}.`
    );
  }
  return { pausedSources: entries.length, expiredJobs };
}

/** Rollback: re-enable every source paused for no-Chennai. Caller resyncs. */
export async function rollbackPausedSources(): Promise<{ reEnabled: number }> {
  const paused = await prisma.jobSourceConfiguration.findMany({
    where: { enabled: false },
    select: { id: true, discoveryMetadata: true }
  });
  let reEnabled = 0;
  for (const config of paused) {
    const meta = (config.discoveryMetadata as any) || {};
    if (meta.pausedReason !== PAUSED_NO_CHENNAI_REASON) continue;
    const { pausedReason, pausedAt, ...rest } = meta;
    await prisma.jobSourceConfiguration.update({
      where: { id: config.id },
      data: {
        enabled: true,
        discoveryMetadata: { ...rest, unpausedAt: new Date().toISOString(), previouslyPausedReason: pausedReason }
      }
    });
    reEnabled++;
  }
  PublicGateService.invalidate();
  return { reEnabled };
}

/** Extract location-ish fields from a discovered raw job record. */
export function rawJobLocationInput(raw: any): {
  location?: string; city?: string; stateProvince?: string;
} {
  const item = raw?.rawPayload || raw || {};
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = item[key] ?? raw?.[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    return undefined;
  };
  return {
    location: pick('location', 'displayLocation', 'jobLocation', 'locationsText', 'locationName'),
    city: pick('city', 'cityName'),
    stateProvince: pick('stateProvince', 'state', 'stateName')
  };
}

export function discoveredJobsHaveChennai(jobs: any[]): boolean {
  return (jobs || []).some(job => isChennaiAreaJob(rawJobLocationInput(job)));
}

export interface ProbeResult {
  probed: number;
  reEnabled: number;
  stillPaused: number;
  errors: number;
}

/**
 * Bounded probe of paused no-Chennai sources, run at the end of
 * sync-all: stalest-probed first, at most `cap` sources, each source at
 * most once per 7 days. Discovery-only evaluation — nothing is
 * persisted unless a Chennai-area job is found, in which case the
 * source is re-enabled and fully synced through the normal path (India
 * filter applies). A failed/partial probe simply stays paused; paused
 * sources are never part of the normal sync queue.
 */
export async function probePausedSources(
  cap: number,
  syncSource: (configId: string) => Promise<unknown>,
  discover: (url: string) => Promise<{ allDiscoveredJobs?: any[]; sampleJobs?: any[] }>
): Promise<ProbeResult> {
  const result: ProbeResult = { probed: 0, reEnabled: 0, stillPaused: 0, errors: 0 };
  if (cap <= 0) return result;
  const paused = await prisma.jobSourceConfiguration.findMany({
    where: { enabled: false },
    select: { id: true, sourceUrl: true, discoveryMetadata: true, company: { select: { name: true } } }
  });
  const now = Date.now();
  const due = paused
    .filter(c => ((c.discoveryMetadata as any) || {}).pausedReason === PAUSED_NO_CHENNAI_REASON)
    .map(c => {
      const meta = (c.discoveryMetadata as any) || {};
      const last = meta.pausedProbeLastCheckedAt ? new Date(meta.pausedProbeLastCheckedAt).getTime() : 0;
      return { config: c, lastChecked: Number.isNaN(last) ? 0 : last };
    })
    .filter(entry => now - entry.lastChecked >= PROBE_MIN_INTERVAL_MS)
    .sort((a, b) => a.lastChecked - b.lastChecked)
    .slice(0, cap);

  for (const { config } of due) {
    result.probed++;
    const meta = (config.discoveryMetadata as any) || {};
    try {
      const discovery = await discover(config.sourceUrl);
      const jobs = [...(discovery.allDiscoveredJobs || []), ...(discovery.sampleJobs || [])];
      const hasChennai = discoveredJobsHaveChennai(jobs);
      if (hasChennai) {
        const { pausedReason, pausedAt, ...rest } = meta;
        await prisma.jobSourceConfiguration.update({
          where: { id: config.id },
          data: {
            enabled: true,
            discoveryMetadata: {
              ...rest,
              pausedProbeLastCheckedAt: new Date().toISOString(),
              unpausedAt: new Date().toISOString(),
              previouslyPausedReason: pausedReason,
              unpauseReason: 'chennai-opening-found-by-probe'
            }
          }
        });
        PublicGateService.invalidate();
        logger.info(`[SourcePause] Probe found Chennai opening at ${config.company.name}; re-enabled and syncing.`);
        await syncSource(config.id);
        result.reEnabled++;
      } else {
        await prisma.jobSourceConfiguration.update({
          where: { id: config.id },
          data: {
            discoveryMetadata: {
              ...meta,
              pausedProbeLastCheckedAt: new Date().toISOString(),
              pausedProbeJobsSeen: jobs.length
            }
          }
        });
        result.stillPaused++;
      }
    } catch (err: any) {
      result.errors++;
      logger.warn(`[SourcePause] Probe failed for ${config.company.name}: ${err.message}`);
      await prisma.jobSourceConfiguration.update({
        where: { id: config.id },
        data: {
          discoveryMetadata: {
            ...meta,
            pausedProbeLastCheckedAt: new Date().toISOString(),
            pausedProbeError: String(err.message || err).slice(0, 300)
          }
        }
      }).catch(() => {});
    }
  }
  return result;
}

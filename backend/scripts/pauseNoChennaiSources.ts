/**
 * Pause (reversibly) sources whose company has no Chennai opening.
 *
 * Dry-run by default — prints counts and names, changes nothing:
 *   npx tsx scripts/pauseNoChennaiSources.ts
 * Apply:
 *   npx tsx scripts/pauseNoChennaiSources.ts --apply
 * Also pause enabled sources of companies with zero active jobs
 * (default: listed only, they may be broken Chennai boards):
 *   npx tsx scripts/pauseNoChennaiSources.ts --apply --include-zero-job-sources
 * Rollback (re-enable everything paused for no-Chennai; then resync):
 *   npx tsx scripts/pauseNoChennaiSources.ts --rollback
 *
 * Pausing sets enabled=false + discoveryMetadata.pausedReason and
 * expires (never deletes) the source's ingested jobs. Employer/staff
 * postings are untouched. The weekly probe in sync-all re-enables a
 * paused source automatically when a Chennai opening appears.
 */
import { prisma } from '../src/database/prisma.js';
import {
  planPauseNoChennaiSources,
  applyPausePlan,
  rollbackPausedSources,
  PAUSED_NO_CHENNAI_REASON
} from '../src/services/sourcePause.service.js';

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--rollback')) {
    const { reEnabled } = await rollbackPausedSources();
    console.log(`Re-enabled ${reEnabled} source(s) paused for ${PAUSED_NO_CHENNAI_REASON}. Resync to restore their jobs.`);
    return;
  }

  const plan = await planPauseNoChennaiSources();
  const includeZero = args.has('--include-zero-job-sources');
  console.log(`Companies with a Chennai opening (kept public): ${plan.gatedCompanies}`);
  console.log(`Enabled sources total: ${plan.totalEnabledSources}`);
  console.log(`\nSources to pause (company has active jobs, zero Chennai): ${plan.toPause.length}`);
  for (const entry of plan.toPause) {
    console.log(`  - ${entry.companyName}: ${entry.activeJobs} active jobs, 0 Chennai (source ${entry.sourceId})`);
  }
  console.log(`\nEnabled sources with zero active jobs (listed only${includeZero ? ', will pause' : ''}): ${plan.zeroJobSources.length}`);
  for (const entry of plan.zeroJobSources) {
    console.log(`  - ${entry.companyName} (source ${entry.sourceId})`);
  }

  if (!args.has('--apply')) {
    console.log('\nDry-run only. Re-run with --apply to pause.');
    return;
  }
  const result = await applyPausePlan(plan, includeZero);
  console.log(`\nPaused ${result.pausedSources} source(s); expired ${result.expiredJobs} ingested job(s) (rows kept).`);
}

main()
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

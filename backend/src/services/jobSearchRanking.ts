/**
 * Public job-search ranking/filter helpers (audit fix B, 2 Jan 2027).
 *
 * Problems fixed (live audit): default "All Jobs" opened with
 * Bhiwadi/Muzaffarnagar/Dehradun for a Chennai product; keyword search
 * was substring ILIKE so HR matched Kotak sales codes (899 mostly
 * false), React matched "Reactive", intern matched "International"
 * (1,555 results); exact duplicates repeated; fresher=4 and the
 * internship filter returned 0 though intern titles exist.
 *
 * Approach: JobRepositoryV1.searchJobs builds one raw-SQL query that
 * (a) matches query tokens on word boundaries (Postgres regex `\y`),
 * (b) scores title > skill > company > location > description with a
 * Chennai-area boost, (c) dedupes exact duplicates (normalised
 * title + company + location) with DISTINCT ON, keeping the
 * best-ranked copy, and (d) returns the deduped total via
 * count(*) OVER () so pagination totals are exact. Default ordering
 * (no keyword) is Chennai-area first, then latest posted.
 *
 * The pure functions here mirror the SQL rules so they are unit
 * testable without a database.
 */

/** Escape a literal for use inside a Postgres/JS regex. */
export function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Postgres word-boundary pattern for one token, e.g. HR -> `\yHR\y`
 * (does not match HRR or ..._HR_ codes glued to digits... note `_` is
 * a word char, so `_HR_` does NOT match, which is what we want for
 * Kotak-style codes). React -> `\yReact(s)?\y` does not match
 * Reactive. Tokens of length >= 4 allow a plural trailing "s"
 * (intern -> interns, developer -> developers); short tokens (HR, QA)
 * stay exact so "hrs" never matches HR. Boundary is only asserted on
 * sides that start/end with a word character, so "c++" / ".net" /
 * "react.js" still work.
 */
export function wordBoundaryPattern(token: string): string {
  const t = token.trim();
  if (!t) return '';
  const plural = t.length >= 4 && /[a-z]$/i.test(t) && !/s$/i.test(t) ? 's?' : '';
  const lead = /^\w/.test(t) ? '\\y' : '';
  const trail = /\w$/.test(t) ? '\\y' : '';
  return `${lead}${escapeRegexLiteral(t)}${plural}${trail}`;
}

/** JS equivalent of wordBoundaryPattern (for tests / in-memory use). */
export function wordBoundaryRegExp(token: string): RegExp {
  return new RegExp(wordBoundaryPattern(token).replace(/\\y/g, '\\b'), 'i');
}

export function matchesWordBoundary(text: string | null | undefined, token: string): boolean {
  if (!text || !token.trim()) return false;
  return wordBoundaryRegExp(token).test(text);
}

/**
 * Split a free-text query into search tokens. Punctuation that is part
 * of a skill name (c++, c#, .net, node.js) is kept; other punctuation
 * separates. Capped so a pasted paragraph cannot build a huge query.
 */
export function tokenizeQuery(query?: string | null): string[] {
  if (!query) return [];
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map(t => t.replace(/^\.+|\.+$/g, ''))
    .filter(t => t.length > 0);
  return [...new Set(tokens)].slice(0, 6);
}

/** Tokens long enough to be worth scanning description text for. */
export function tokenSearchesDescription(token: string): boolean {
  // Short tokens (HR, QA, BA) in descriptions are noise ("contact HR")
  // and description is the one unindexed field; title/company/skill
  // still match them exactly.
  return token.length >= 4;
}

export interface RankableJob {
  title?: string | null;
  companyName?: string | null;
  location?: string | null;
  city?: string | null;
  description?: string | null;
  skills?: string[];
  isChennaiArea?: boolean;
  postedAt?: Date | string | null;
  createdAt?: Date | string | null;
  id?: string;
}

export const SCORE_WEIGHTS = {
  title: 10,
  skill: 6,
  company: 5,
  location: 3,
  description: 1,
  phraseInTitle: 15,
  chennaiBoost: 4
} as const;

/**
 * Relevance score mirroring the SQL in searchJobs: per token, title
 * match beats skill beats company beats location beats description;
 * Chennai-area jobs get a boost smaller than a title match, so a
 * Chennai title match beats a non-Chennai title match, but a
 * non-Chennai title match still beats a Chennai description mention.
 */
export function scoreJobForQuery(job: RankableJob, query?: string | null): number {
  const tokens = tokenizeQuery(query);
  let score = job.isChennaiArea ? SCORE_WEIGHTS.chennaiBoost : 0;
  if (tokens.length === 0) return score;
  const phrase = (query || '').trim();
  if (phrase && tokens.length > 1 && matchesWordBoundary(job.title, phrase)) {
    score += SCORE_WEIGHTS.phraseInTitle;
  }
  for (const token of tokens) {
    if (matchesWordBoundary(job.title, token)) score += SCORE_WEIGHTS.title;
    if ((job.skills || []).some(s => matchesWordBoundary(s, token))) score += SCORE_WEIGHTS.skill;
    if (matchesWordBoundary(job.companyName, token)) score += SCORE_WEIGHTS.company;
    if (
      matchesWordBoundary(job.location, token) ||
      matchesWordBoundary(job.city, token)
    ) {
      score += SCORE_WEIGHTS.location;
    }
    if (tokenSearchesDescription(token) && matchesWordBoundary(job.description, token)) {
      score += SCORE_WEIGHTS.description;
    }
  }
  return score;
}

/** True when every query token matches somewhere (AND across tokens). */
export function jobMatchesQuery(job: RankableJob, query?: string | null): boolean {
  const tokens = tokenizeQuery(query);
  return tokens.every(token =>
    matchesWordBoundary(job.title, token) ||
    (job.skills || []).some(s => matchesWordBoundary(s, token)) ||
    matchesWordBoundary(job.companyName, token) ||
    matchesWordBoundary(job.location, token) ||
    matchesWordBoundary(job.city, token) ||
    (tokenSearchesDescription(token) && matchesWordBoundary(job.description, token))
  );
}

function timeOf(value?: Date | string | null): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * Default public ordering: relevance score (incl. Chennai boost) desc,
 * then Chennai-area, then latest posted (nulls last). With no keyword
 * the score is just the Chennai boost, giving Chennai-first + latest.
 */
export function compareRankedJobs(query?: string | null) {
  return (a: RankableJob, b: RankableJob): number => {
    const byScore = scoreJobForQuery(b, query) - scoreJobForQuery(a, query);
    if (byScore !== 0) return byScore;
    if (!!a.isChennaiArea !== !!b.isChennaiArea) return a.isChennaiArea ? -1 : 1;
    const postedA = timeOf(a.postedAt);
    const postedB = timeOf(b.postedAt);
    if (postedA !== postedB) {
      if (postedA === null) return 1;
      if (postedB === null) return -1;
      return postedB - postedA;
    }
    const createdA = timeOf(a.createdAt) ?? 0;
    const createdB = timeOf(b.createdAt) ?? 0;
    if (createdA !== createdB) return createdB - createdA;
    return (b.id || '').localeCompare(a.id || '');
  };
}

/** Normalised exact-duplicate key: title + company + location. */
export function dedupeKey(input: {
  title?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  location?: string | null;
  city?: string | null;
}): string {
  const norm = (v?: string | null) =>
    (v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [
    norm(input.title),
    input.companyId || norm(input.companyName),
    norm(input.location || input.city)
  ].join('|');
}

/** Keep the first (best-ranked) copy of each exact duplicate. */
export function dedupeJobs<T extends RankableJob & { companyId?: string | null }>(jobs: T[]): T[] {
  const seen = new Set<string>();
  return jobs.filter(job => {
    const key = dedupeKey(job);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Fresher derivation. Experience fields are mostly null in ingested
 * data, so derive from title/description text as well as
 * experienceMin <= 1 and internship type.
 */
export const FRESHER_TITLE_PATTERN =
  '\\y(freshers?|entry[ -]?level|interns?|internships?|trainees?|graduate (engineer|trainee)|management trainee|apprentices?|fresh graduates?)\\y';
export const FRESHER_DESCRIPTION_PATTERN =
  '\\y(freshers?|entry[ -]?level|fresh graduates?|no (prior )?experience (required|needed|necessary))\\y|\\y0\\s*[-\\u2013]\\s*1\\s*(years?|yrs?)\\y';

const fresherTitleRe = new RegExp(FRESHER_TITLE_PATTERN.replace(/\\y/g, '\\b'), 'i');
const fresherDescRe = new RegExp(FRESHER_DESCRIPTION_PATTERN.replace(/\\y/g, '\\b'), 'i');

export function isFresherJob(job: {
  title?: string | null;
  description?: string | null;
  experienceMin?: number | null;
  employmentType?: string | null;
}): boolean {
  if (job.experienceMin != null && job.experienceMin <= 1) return true;
  if ((job.employmentType || '').toUpperCase() === 'INTERNSHIP') return true;
  if (job.title && fresherTitleRe.test(job.title)) return true;
  if (job.description && fresherDescRe.test(job.description)) return true;
  return false;
}

/** Internship derivation: stored type OR intern word in the title. */
export const INTERNSHIP_TITLE_PATTERN = '\\y(interns?|internships?)\\y';
const internshipTitleRe = new RegExp(INTERNSHIP_TITLE_PATTERN.replace(/\\y/g, '\\b'), 'i');

export function isInternshipJob(job: {
  title?: string | null;
  employmentType?: string | null;
}): boolean {
  if ((job.employmentType || '').toUpperCase() === 'INTERNSHIP') return true;
  return !!job.title && internshipTitleRe.test(job.title);
}

/**
 * A description is "thin" when it carries no real detail: empty,
 * just the title repeated, or under 200 chars (audit: 14/15 sampled
 * Chennai jobs were title-only, 15-64 chars). The API flags this so
 * the UI can honestly say full details are on the company page
 * instead of presenting an empty job page as complete.
 */
export const THIN_DESCRIPTION_MAX_CHARS = 200;

export function descriptionIsThin(
  title?: string | null,
  description?: string | null
): boolean {
  const desc = (description || '').replace(/\s+/g, ' ').trim();
  if (!desc) return true;
  if (title && desc.toLowerCase() === title.replace(/\s+/g, ' ').trim().toLowerCase()) return true;
  return desc.length < THIN_DESCRIPTION_MAX_CHARS;
}

const SIMILAR_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'senior', 'junior', 'lead', 'principal',
  'associate', 'assistant', 'executive', 'manager', 'specialist',
  'officer', 'india', 'chennai', 'hybrid', 'remote', 'full', 'time',
  'part', 'contract', 'level', 'grade', 'role', 'job', 'opening'
]);

/** Significant title keywords for "similar jobs" matching. */
export function titleKeywords(title?: string | null): string[] {
  return tokenizeQuery(title)
    .filter(t => t.length >= 3 && !SIMILAR_STOPWORDS.has(t) && !/^\d+$/.test(t))
    .slice(0, 5);
}

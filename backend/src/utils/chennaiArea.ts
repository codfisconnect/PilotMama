/**
 * Chennai-area predicate (Salman decision, 2 Jan 2027; audit
 * 2027-01-02-chennai-seo-audit.md §3).
 *
 * A job is a "Chennai-area job" when its location/city/state text matches
 * one of these terms on a term boundary. Multi-location postings that
 * include a Chennai-area term count (e.g. "Bengaluru; Chennai").
 * Other Tamil Nadu cities, generic "Tamil Nadu" alone, generic "India"
 * alone and Remote-India are NOT Chennai-area.
 *
 * This predicate decides which COMPANIES are public (a company needs
 * >= 1 active Chennai-area job); the company's India jobs then all show.
 * See services/publicGate.service.ts.
 */
export const CHENNAI_AREA_TERMS = [
  // City
  'chennai', 'madras',
  // OMR corridor
  'sholinganallur', 'perungudi', 'thoraipakkam', 'navalur', 'siruseri',
  'kelambakkam', 'taramani', 'old mahabalipuram road', 'omr',
  // City localities
  'guindy', 'ambattur', 'avadi', 'tambaram', 'porur', 'velachery',
  'adyar', 'nungambakkam', 'teynampet', 'anna nagar', 'mylapore',
  'egmore', 'perambur', 'madhavaram', 'koyambedu', 'royapettah',
  'madipakkam', 'pallikaranai', 'medavakkam', 'chromepet', 'padi',
  // Industrial belt (Chennai labour market)
  'sriperumbudur', 'irungattukottai', 'oragadam', 'sunguvarchatram',
  'vallam', 'chengalpattu', 'maraimalai nagar', 'mahindra world city',
  'perungalathur', 'vandalur', 'potheri', 'guduvanchery',
  'tiruvallur', 'thiruvallur', 'ennore', 'manali', 'poonamallee',
  'thirumazhisai', 'red hills', 'gummidipoondi', 'vallancheri'
] as const;

export interface ChennaiAreaInput {
  location?: string | null;
  city?: string | null;
  stateProvince?: string | null;
}

export function normalizeLocationText(value?: string | null): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsTerm(haystack: string, term: string): boolean {
  return ` ${haystack} `.includes(` ${term} `);
}

/**
 * Returns the matched Chennai-area term, or null. Term-boundary matching
 * keeps "Padi" from matching inside other words and "Madras" inside
 * unrelated strings. "GST Road" counts only with Chennai/Tamil Nadu
 * context (audit §3) — a bare GST Road exists in other cities too.
 */
export function chennaiAreaTerm(input: ChennaiAreaInput): string | null {
  const combined = [input.location, input.city, input.stateProvince]
    .map(normalizeLocationText)
    .filter(Boolean)
    .join(' ');
  if (!combined) return null;
  for (const term of CHENNAI_AREA_TERMS) {
    if (containsTerm(combined, term)) return term;
  }
  if (
    containsTerm(combined, 'gst road') &&
    (containsTerm(combined, 'chennai') ||
      containsTerm(combined, 'madras') ||
      containsTerm(combined, 'tamil nadu') ||
      containsTerm(combined, 'tamilnadu'))
  ) {
    return 'gst road';
  }
  return null;
}

export function isChennaiAreaJob(input: ChennaiAreaInput): boolean {
  return chennaiAreaTerm(input) !== null;
}

/** Display label for an area term, e.g. 'sholinganallur' -> 'Sholinganallur'. */
export function chennaiAreaLabel(term: string): string {
  if (term === 'omr') return 'OMR';
  if (term === 'gst road') return 'GST Road';
  return term.replace(/\b[a-z]/g, c => c.toUpperCase());
}

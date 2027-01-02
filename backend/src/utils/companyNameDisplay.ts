/**
 * Display-layer company-name cleanup (SEO/trust P0, audit 2 Jan 2027).
 *
 * Some connected sources stored page-title junk as the company name
 * ("VirtusaSearch results", "EXL Talent Acquisition Team", ...). Those
 * names appear in page titles, JobPosting schema and search results, so
 * public surfaces map them to the real brand. The stored row is NOT
 * changed: admin keeps seeing the raw name, and removing a mapping here
 * instantly reverts the display. Exact matches first, then conservative
 * suffix/brand rules that cannot rename an unrelated company.
 *
 * Audit fix B: one top-company was literally a job title,
 * "Component Specialist - Converter Control Job Details" (61 Chennai
 * jobs). We cannot derive the real brand from that string without
 * guessing, so cleanCompanyName strips the page-title suffix for job
 * cards, and isJunkCompanyName flags it so top-companies/suggestions
 * exclude it until the source company row is renamed in admin.
 */
const EXACT_DISPLAY_NAMES: Record<string, string> = {
  'virtusasearch results': 'Virtusa',
  'exl talent acquisition team': 'EXL',
  'kotak additional career site': 'Kotak',
  'ihcltata': 'IHCL'
};

export function cleanCompanyName(name?: string | null): string {
  const raw = (name || '').trim().replace(/\s+/g, ' ');
  if (!raw) return raw;
  const exact = EXACT_DISPLAY_NAMES[raw.toLowerCase()];
  if (exact) return exact;

  // Brand rules for stored title-style names (audit: Marriott / IDFC).
  // Only fire when the stored name is clearly a page title, not the
  // plain brand itself.
  if (/marriott/i.test(raw) && raw.toLowerCase() !== 'marriott international') {
    if (/(careers|jobs|search|talent|vacanc|opportunit|hiring|apply)/i.test(raw) || raw.length > 24) {
      return 'Marriott International';
    }
  }
  if (/idfc/i.test(raw) && raw.toLowerCase() !== 'idfc first bank') {
    if (/(careers|jobs|search|talent|vacanc|opportunit|hiring|apply|site)/i.test(raw) || raw.length > 24) {
      return 'IDFC FIRST Bank';
    }
  }

  // Generic page-title suffixes, e.g. "AcmeSearch results",
  // "Acme Talent Acquisition Team", "Acme Additional Career Site",
  // "Component Specialist - Converter Control Job Details",
  // "Acme | Careers", "Acme - Job Description".
  const suffixStripped = raw
    .replace(/search results$/i, '')
    .replace(
      /[\s|–—-]+(talent acquisition team|additional career site|career site|careers site|job details|job description|job openings?|current openings?|careers page|careers|jobs|hiring|apply now|vacanc(?:y|ies))$/i,
      ''
    )
    .replace(/[\s|–—-]+$/, '')
    .trim();
  if (suffixStripped && suffixStripped !== raw && suffixStripped.length >= 2) {
    return suffixStripped;
  }
  return raw;
}

const ROLE_WORDS =
  /\b(specialist|engineer|manager|executive|analyst|developer|consultant|officer|supervisor|technician|associate|representative|coordinator|administrator|architect|designer|recruiter)\b/i;

/**
 * True when a stored company name is page-title / job-title junk rather
 * than a brand, e.g. "Component Specialist - Converter Control Job
 * Details". Such companies stay searchable by their jobs but are kept
 * out of top-companies and company suggestions. Conservative: a real
 * brand with a role word ("Manager" alone is not a brand) needs the
 * title-like shape (dash-separated parts or many words) to be flagged.
 */
export function isJunkCompanyName(name?: string | null): boolean {
  const raw = (name || '').trim().replace(/\s+/g, ' ');
  if (!raw) return true;
  if (/^(search results|job search|careers?|jobs?|job details|current openings?|open positions?)$/i.test(raw)) {
    return true;
  }
  if (/\b(job details|job description|apply now|job openings?|current openings?)\b/i.test(raw)) {
    return true;
  }
  const cleaned = cleanCompanyName(raw);
  const words = cleaned.split(' ').filter(Boolean);
  // Title-like: "Component Specialist - Converter Control" — a
  // dash-separated phrase containing a role word is a job title, not
  // a company. Brands with dashes ("Hewlett-Packard") have no spaces
  // around the dash and no role word.
  if (/\s[-–—]\s/.test(cleaned) && ROLE_WORDS.test(cleaned)) return true;
  if (words.length >= 5 && ROLE_WORDS.test(cleaned)) return true;
  if (cleaned.length > 60) return true;
  return false;
}

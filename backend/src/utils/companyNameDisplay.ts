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
  // "Acme Talent Acquisition Team", "Acme Additional Career Site".
  const suffixStripped = raw
    .replace(/search results$/i, '')
    .replace(/\s+(talent acquisition team|additional career site|career site|careers site)$/i, '')
    .trim();
  if (suffixStripped && suffixStripped !== raw && suffixStripped.length >= 2) {
    return suffixStripped;
  }
  return raw;
}

/**
 * Description extraction from already-fetched source payloads
 * (audit fix B, 2 Jan 2027).
 *
 * Live audit: 14/15 sampled Chennai job pages were title-only.
 * Sample by sourceType: ORACLE_RECRUITING 26/35 thin, TURBOHIRE 7/7,
 * SMARTRECRUITERS 6/6, while ASHBY/ATS_JOB_BOARD were rich. Causes:
 * list endpoints that carry no description at all (Workday CXS,
 * SmartRecruiters postings list, Oracle requisitionList short
 * description often empty, TurboHire filteredjobs) and mappings that
 * picked a teaser/short field over the full text already present in
 * the payload (Phenom descriptionTeaser, Oracle ShortDescriptionStr,
 * Lever lists/additional dropped, fieldMapper missing plain
 * `description`/`jobDescription` keys).
 *
 * There is no rawData column on Job (only sourceUrl/applicationUrl),
 * so thin stored descriptions cannot be backfilled from the DB; they
 * heal on re-sync once extraction picks the richest field the source
 * already sends. Nothing here fabricates text: candidates are only
 * fields present in the fetched payload, combined when a source
 * splits description/responsibilities/qualifications into sections.
 */

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Longest candidate that is not just the title repeated. */
export function pickRichestDescription(
  title: string,
  candidates: Array<string | null | undefined>
): string {
  const titleNorm = (title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  let best = '';
  for (const candidate of candidates) {
    const text = asText(candidate);
    if (!text) continue;
    if (text.replace(/\s+/g, ' ').trim().toLowerCase() === titleNorm) continue;
    if (text.length > best.length) best = text;
  }
  return best;
}

/**
 * All description-bearing fields known across ATS payloads, including
 * sectioned variants combined into one text. Order does not matter;
 * pickRichestDescription chooses by length.
 */
export function descriptionCandidatesFromPayload(payload: any): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const candidates: string[] = [
    payload.descriptionHtml,
    payload.descriptionPlain,
    payload.descriptionText,
    payload.jobDescriptionHtml,
    payload.jobDescription,
    payload.JobDescription,
    payload.description,
    payload.Description,
    payload.jobDesc,
    payload.content,
    payload.details,
    payload.body,
    payload.ExternalDescriptionStr,
    payload.externalDescriptionStr,
    payload.externalDescription,
    payload.ShortDescriptionStr,
    payload.shortDescriptionStr,
    payload.descriptionTeaser,
    payload.ml_job_parser?.descriptionTeaser,
    payload.summary,
    payload.shortDescription,
    payload.excerpt,
    payload.additionalPlain,
    payload.additional
  ].map(asText).filter(Boolean);

  // Oracle Recruiting splits the posting into sections; the list
  // payload may carry responsibilities/qualifications even when the
  // short description is empty.
  const oracleSections = [
    payload.ExternalDescriptionStr,
    payload.ExternalResponsibilitiesStr,
    payload.ExternalQualificationsStr
  ].map(asText).filter(Boolean);
  if (oracleSections.length > 1) candidates.push(oracleSections.join('\n\n'));

  // SmartRecruiters jobAd sections (present on detail payloads; the
  // postings list usually omits jobAd entirely).
  const sections = payload.jobAd?.sections;
  if (sections && typeof sections === 'object') {
    const parts = [
      sections.jobDescription?.text,
      sections.qualifications?.text,
      sections.additionalInformation?.text
    ].map(asText).filter(Boolean);
    if (parts.length > 0) candidates.push(parts.join('\n\n'));
  }

  // Lever: description + lists[] (requirements/responsibilities) +
  // additional. The adapter previously kept only descriptionPlain.
  if (Array.isArray(payload.lists) && payload.lists.length > 0) {
    const listText = payload.lists
      .map((list: any) => [asText(list?.text), asText(list?.content)].filter(Boolean).join('\n'))
      .filter(Boolean)
      .join('\n\n');
    const leverFull = [
      asText(payload.descriptionPlain) || asText(payload.description),
      listText,
      asText(payload.additionalPlain) || asText(payload.additional)
    ].filter(Boolean).join('\n\n');
    if (leverFull) candidates.push(leverFull);
  }

  return candidates;
}

export function richestDescriptionFromPayload(title: string, payload: any): string {
  return pickRichestDescription(title, descriptionCandidatesFromPayload(payload));
}

/**
 * Conservative experience-range parse from posting text, used only
 * when the source gave no structured experience fields. Matches
 * explicit patterns ("2-5 years of experience", "minimum 3 years",
 * "5+ years experience"); returns undefined rather than guessing.
 */
export function parseExperienceFromText(
  text?: string | null
): { experienceMin: number; experienceMax?: number } | undefined {
  if (!text) return undefined;
  const clean = text.replace(/\s+/g, ' ');
  const range = clean.match(
    /\b(\d{1,2})\s*(?:[-–]|to)\s*(\d{1,2})\s*(?:\+)?\s*(?:years?|yrs?)\b[^.]{0,40}?\bexperience\b/i
  ) || clean.match(
    /\bexperience\b[^.]{0,40}?\b(\d{1,2})\s*(?:[-–]|to)\s*(\d{1,2})\s*(?:years?|yrs?)\b/i
  );
  if (range) {
    const min = parseInt(range[1], 10);
    const max = parseInt(range[2], 10);
    if (min >= 0 && max >= min && max <= 40) return { experienceMin: min, experienceMax: max };
  }
  const minimum = clean.match(
    /\b(?:minimum|min\.?|at least)\s*(?:of\s*)?(\d{1,2})\s*(?:\+)?\s*(?:years?|yrs?)\b/i
  ) || clean.match(/\b(\d{1,2})\+\s*(?:years?|yrs?)\b[^.]{0,40}?\bexperience\b/i);
  if (minimum) {
    const min = parseInt(minimum[1], 10);
    if (min >= 0 && min <= 40) return { experienceMin: min };
  }
  if (/\b0\s*[-–]\s*1\s*(?:years?|yrs?)\b/i.test(clean)) {
    return { experienceMin: 0, experienceMax: 1 };
  }
  return undefined;
}

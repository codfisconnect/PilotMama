import { test } from 'node:test';
import assert from 'node:assert';
import {
  tokenizeQuery, matchesWordBoundary, scoreJobForQuery, jobMatchesQuery,
  compareRankedJobs, dedupeJobs, dedupeKey, isFresherJob, isInternshipJob,
  descriptionIsThin, titleKeywords
} from '../services/jobSearchRanking.js';
import { cleanCompanyName, isJunkCompanyName } from '../utils/companyNameDisplay.js';
import {
  pickRichestDescription, richestDescriptionFromPayload, parseExperienceFromText
} from '../utils/descriptionExtraction.js';
import { JobNormalizationService } from '../services/jobNormalization.service.js';

test('word-boundary matching: HR != HRR/codes, React != Reactive, intern != International', () => {
  assert.strictEqual(matchesWordBoundary('HR Executive', 'hr'), true);
  assert.strictEqual(matchesWordBoundary('Human Resources (HR)', 'hr'), true);
  assert.strictEqual(matchesWordBoundary('Acquisition Manager_Sales_0412__1009203_HRR', 'hr'), false);
  assert.strictEqual(matchesWordBoundary('Legal Manager_CREDIT CARD_0233_HR_1099259', 'hr'), false);
  assert.strictEqual(matchesWordBoundary('React Developer', 'react'), true);
  assert.strictEqual(matchesWordBoundary('React.js Developer', 'react'), true);
  assert.strictEqual(matchesWordBoundary('Associate Director of Sales: Reactive', 'react'), false);
  assert.strictEqual(matchesWordBoundary('Software Intern', 'intern'), true);
  assert.strictEqual(matchesWordBoundary('Interns - Summer 2027', 'intern'), true);
  assert.strictEqual(matchesWordBoundary('Marriott International', 'intern'), false);
  assert.strictEqual(matchesWordBoundary('Java Developer', 'java'), true);
  assert.strictEqual(matchesWordBoundary('JavaScript Developer', 'java'), false);
});

test('tokenizeQuery keeps skill punctuation, caps tokens', () => {
  assert.deepStrictEqual(tokenizeQuery('Java  Spring Boot'), ['java', 'spring', 'boot']);
  assert.deepStrictEqual(tokenizeQuery('node.js'), ['node.js']);
  assert.deepStrictEqual(tokenizeQuery(''), []);
});

test('default ordering: Chennai first, then latest posted', () => {
  const jobs = [
    { id: 'bhiwadi', title: 'Team Member', location: 'Bhiwadi', isChennaiArea: false, postedAt: '2027-01-02' },
    { id: 'chennai-old', title: 'Analyst', location: 'Chennai', isChennaiArea: true, postedAt: '2026-12-20' },
    { id: 'chennai-new', title: 'Analyst', location: 'Sholinganallur', isChennaiArea: true, postedAt: '2027-01-01' },
    { id: 'mumbai', title: 'Manager', location: 'Mumbai', isChennaiArea: false, postedAt: '2027-01-02' }
  ];
  const sorted = [...jobs].sort(compareRankedJobs()).map(j => j.id);
  assert.deepStrictEqual(sorted, ['chennai-new', 'chennai-old', 'mumbai', 'bhiwadi']);
});

test('keyword relevance: title > company > description, Chennai boost', () => {
  const chennaiTitle = { title: 'Java Developer', companyName: 'Acme', location: 'Chennai', isChennaiArea: true };
  const hydTitle = { title: 'Java Developer', companyName: 'Acme', location: 'Hyderabad', isChennaiArea: false };
  const chennaiCompany = { title: 'Developer', companyName: 'Java Works', location: 'Chennai', isChennaiArea: true };
  const chennaiDesc = {
    title: 'Developer', companyName: 'Acme', location: 'Chennai',
    isChennaiArea: true, description: 'We use Java daily in this role with a large team.'
  };
  assert.ok(scoreJobForQuery(chennaiTitle, 'java') > scoreJobForQuery(hydTitle, 'java'));
  assert.ok(scoreJobForQuery(hydTitle, 'java') > scoreJobForQuery(chennaiCompany, 'java'));
  assert.ok(scoreJobForQuery(chennaiCompany, 'java') > scoreJobForQuery(chennaiDesc, 'java'));
  const sorted = [chennaiDesc, hydTitle, chennaiCompany, chennaiTitle]
    .sort(compareRankedJobs('java'));
  assert.strictEqual(sorted[0], chennaiTitle);
});

test('jobMatchesQuery requires every token, short tokens skip description', () => {
  assert.strictEqual(
    jobMatchesQuery({ title: 'Java Developer', location: 'Chennai' }, 'java chennai'), true);
  assert.strictEqual(
    jobMatchesQuery({ title: 'Java Developer', location: 'Pune' }, 'java chennai'), false);
  assert.strictEqual(
    jobMatchesQuery({ title: 'Sales Manager', description: 'Report to HR daily' }, 'hr'), false);
  assert.strictEqual(
    jobMatchesQuery({ title: 'Sales Manager', description: 'We build React apps' }, 'react'), true);
});

test('dedupe exact duplicates by normalised title+company+location', () => {
  const jobs = [
    { id: '1', title: 'Production Support (Java) + AWS', companyId: 'infosys', location: 'HYDERABAD' },
    { id: '2', title: 'Production Support (Java) + AWS', companyId: 'infosys', location: 'Hyderabad' },
    { id: '3', title: 'Production Support (Java) + AWS', companyId: 'infosys', location: 'Pune' },
    { id: '4', title: 'Production Support (Java) + AWS', companyId: 'wipro', location: 'Hyderabad' }
  ];
  assert.deepStrictEqual(dedupeJobs(jobs).map(j => j.id), ['1', '3', '4']);
  assert.strictEqual(
    dedupeKey({ title: 'CA Fresher', companyId: 'i', location: 'BANGALORE' }),
    dedupeKey({ title: 'ca  fresher', companyId: 'i', location: 'Bangalore' })
  );
});

test('fresher derivation from title/description/experience/type', () => {
  assert.strictEqual(isFresherJob({ title: 'CA Fresher' }), true);
  assert.strictEqual(isFresherJob({ title: 'Graduate Engineer Trainee' }), true);
  assert.strictEqual(isFresherJob({ title: 'Software Intern' }), true);
  assert.strictEqual(isFresherJob({ title: 'Entry Level Analyst' }), true);
  assert.strictEqual(isFresherJob({ title: 'Analyst', experienceMin: 0 }), true);
  assert.strictEqual(isFresherJob({ title: 'Analyst', experienceMin: 1 }), true);
  assert.strictEqual(isFresherJob({ title: 'Analyst', employmentType: 'INTERNSHIP' }), true);
  assert.strictEqual(
    isFresherJob({ title: 'Analyst', description: 'Open to freshers with 0-1 years of experience.' }), true);
  assert.strictEqual(isFresherJob({ title: 'Senior Manager', experienceMin: 8 }), false);
  assert.strictEqual(
    isFresherJob({ title: 'Manager', description: 'You will mentor freshers on the team.' }), true);
});

test('internship derivation matches intern titles, not International', () => {
  assert.strictEqual(isInternshipJob({ title: 'Data Science Intern' }), true);
  assert.strictEqual(isInternshipJob({ title: 'Summer Internship 2027' }), true);
  assert.strictEqual(isInternshipJob({ title: 'Analyst', employmentType: 'INTERNSHIP' }), true);
  assert.strictEqual(isInternshipJob({ title: 'Manager, International Sales' }), false);
});

test('descriptionIsThin flags title-only and short descriptions', () => {
  assert.strictEqual(descriptionIsThin('Front Office Executive', 'Front Office Executive'), true);
  assert.strictEqual(descriptionIsThin('WCM FACILITATOR', 'WCM FACILITATOR'), true);
  assert.strictEqual(descriptionIsThin('Analyst', ''), true);
  assert.strictEqual(descriptionIsThin('Analyst', null), true);
  assert.strictEqual(
    descriptionIsThin('Analyst', 'x'.repeat(250)), false);
});

test('company junk cleanup: job-title company flagged and suffix stripped', () => {
  const junk = 'Component Specialist - Converter Control Job Details';
  assert.strictEqual(isJunkCompanyName(junk), true);
  assert.strictEqual(cleanCompanyName(junk), 'Component Specialist - Converter Control');
  assert.strictEqual(isJunkCompanyName(cleanCompanyName(junk)), true);
  assert.strictEqual(isJunkCompanyName('HCLTech'), false);
  assert.strictEqual(isJunkCompanyName('Marriott International'), false);
  assert.strictEqual(isJunkCompanyName('Bahwan CyberTek'), false);
  assert.strictEqual(isJunkCompanyName('Search results'), true);
  assert.strictEqual(cleanCompanyName('Acme | Careers'), 'Acme');
  assert.strictEqual(cleanCompanyName('VirtusaSearch results'), 'Virtusa');
});

test('richest description wins over teaser/short fields and title', () => {
  const full = 'Full description. '.repeat(30);
  assert.strictEqual(
    pickRichestDescription('Analyst', ['Analyst', 'Short teaser.', full]), full.trim());
  assert.strictEqual(
    richestDescriptionFromPayload('Analyst', {
      descriptionTeaser: 'Teaser only.',
      description: full
    }),
    full.trim()
  );
  // Oracle sections combined
  const oracle = richestDescriptionFromPayload('Executive', {
    ShortDescriptionStr: '',
    ExternalResponsibilitiesStr: 'Responsibilities text here.',
    ExternalQualificationsStr: 'Qualifications text here.'
  });
  assert.ok(oracle.includes('Responsibilities') && oracle.includes('Qualifications'));
  // Lever lists combined
  const lever = richestDescriptionFromPayload('Developer', {
    descriptionPlain: 'About the role.',
    lists: [{ text: 'Requirements', content: 'Java and Spring.' }],
    additionalPlain: 'Equal opportunity employer.'
  });
  assert.ok(lever.includes('Requirements') && lever.includes('Java and Spring'));
  // SmartRecruiters sections combined
  const sr = richestDescriptionFromPayload('Product Analyst', {
    jobAd: {
      sections: {
        jobDescription: { text: 'Analyse products.' },
        qualifications: { text: 'SQL required.' }
      }
    }
  });
  assert.ok(sr.includes('Analyse') && sr.includes('SQL'));
});

test('parseExperienceFromText only matches explicit patterns', () => {
  assert.deepStrictEqual(
    parseExperienceFromText('Requires 2-5 years of experience in Java.'),
    { experienceMin: 2, experienceMax: 5 });
  assert.deepStrictEqual(
    parseExperienceFromText('Minimum 3 years experience required.'),
    { experienceMin: 3 });
  assert.deepStrictEqual(
    parseExperienceFromText('Open to candidates with 0-1 years.'),
    { experienceMin: 0, experienceMax: 1 });
  assert.strictEqual(parseExperienceFromText('Great team, founded 10 years ago.'), undefined);
});

test('normalization: intern title -> INTERNSHIP, experience parsed, richest description', () => {
  const normalized = JobNormalizationService.normalize({
    externalJobId: 'x1',
    sourceType: 'TEST',
    sourceName: 'Test',
    sourceUrl: 'https://example.com/job/1',
    title: 'Software Engineering Intern',
    companyName: 'Acme',
    descriptionText: 'Software Engineering Intern',
    rawPayload: {
      descriptionTeaser: 'Teaser.',
      description: `Build real features with mentors. ${'Detail. '.repeat(40)} Requires 0-1 years of experience.`
    }
  } as any);
  assert.strictEqual(normalized.employmentType, 'INTERNSHIP');
  assert.ok(normalized.description.includes('Build real features'));
  assert.strictEqual(normalized.experienceMin, 0);
  assert.strictEqual(normalized.experienceMax, 1);
});

test('titleKeywords drops stopwords and seniority words', () => {
  assert.deepStrictEqual(
    titleKeywords('Senior Java Developer - Chennai'),
    ['java', 'developer']);
  assert.deepStrictEqual(titleKeywords('Manager'), []);
});

import React, { useEffect, useRef, useState } from 'react';
import { PilotMamaLogo } from '../components/branding/PilotMamaLogo';
import { Search, MapPin, Building2, Briefcase } from 'lucide-react';
import { API_V1_BASE } from '../api/config';
import { jobPath } from '../utils/jobSlug';
import './PublicLandingPage.css';

interface LandingJob {
  id: string;
  title: string;
  location?: string | null;
  city?: string | null;
  url?: string;
  postedAt?: string | null;
  sourcePublishedAt?: string | null;
  company?: { id: string; name: string; logoUrl?: string | null } | null;
}

interface LandingData {
  chennaiJobCount: number;
  totalPublicJobs: number;
  companyCount: number;
  latestChennaiJobs: LandingJob[];
  topCompanies: Array<{
    id: string; name: string; logoUrl?: string | null;
    chennaiJobCount: number; activeJobCount: number;
  }>;
  areas: Array<{ term: string; label: string; count: number }>;
}

interface Props {
  onNavigate: (tab: string, id?: string) => void;
  isAuthenticated?: boolean;
}

function formatCount(n?: number): string {
  return typeof n === 'number' ? n.toLocaleString('en-IN') : '—';
}

function useCountUp(target?: number, durationMs = 1200): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (typeof target !== 'number') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return value;
}

function postedLabel(job: LandingJob): string {
  const raw = job.sourcePublishedAt || job.postedAt;
  if (!raw) return '';
  const days = Math.floor((Date.now() - new Date(raw).getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 30) return `${days} days ago`;
  return new Date(raw).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Public logged-out landing (SEO P0): "Jobs in Chennai" with live count,
 * search, latest Chennai jobs and top hiring companies. Browsing needs
 * no login; apply/save prompt for login on the job page.
 */
export const PublicLandingPage: React.FC<Props> = ({ onNavigate, isAuthenticated }) => {
  const [data, setData] = useState<LandingData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const mainRef = useRef<HTMLElement | null>(null);
  const chennaiCount = useCountUp(data?.chennaiJobCount);
  const companyCount = useCountUp(data?.companyCount);
  const indiaCount = useCountUp(data?.totalPublicJobs);

  useEffect(() => {
    const root = mainRef.current;
    if (!root) return;
    const els = root.querySelectorAll('.landing-reveal:not(.is-visible)');
    if (!('IntersectionObserver' in window)) {
      els.forEach(el => el.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      entries => entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('is-visible');
          io.unobserve(e.target);
        }
      }),
      { threshold: 0.12 }
    );
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [data]);

  useEffect(() => {
    let mounted = true;
    fetch(`${API_V1_BASE}/public/landing`)
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('landing failed'))))
      .then(json => {
        if (mounted) setData(json.data || json);
      })
      .catch(() => {
        if (mounted) setError('Jobs are loading slowly. You can still search all jobs.');
      });
    return () => {
      mounted = false;
    };
  }, []);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    window.history.pushState({}, '', q ? `/jobs?q=${encodeURIComponent(q)}` : '/jobs');
    onNavigate('jobs');
  };

  const openJob = (job: LandingJob) => {
    window.history.pushState({}, '', jobPath(job));
    onNavigate('job-detail', job.id);
  };

  const openEmployer = () => {
    if (isAuthenticated) {
      onNavigate('employer');
      return;
    }
    window.history.pushState({}, '', '/register?role=employer');
    onNavigate('auth');
  };

  const openArea = (label: string) => {
    window.history.pushState({}, '', `/jobs?location=${encodeURIComponent(label)}`);
    onNavigate('jobs');
  };

  return (
    <div className="landing">
      <header className="landing-header">
        <a
          href="/"
          className="landing-brand"
          onClick={e => {
            e.preventDefault();
            window.history.pushState({}, '', '/');
            onNavigate('landing');
          }}
        >
          <PilotMamaLogo variant="icon" size="sm" />
          <span>Pilot Mama</span>
        </a>
        <nav className="landing-nav">
          <button type="button" onClick={() => onNavigate('jobs')}>Jobs</button>
          <button type="button" onClick={() => onNavigate('companies')}>Companies</button>
          <button type="button" className="landing-employers" onClick={openEmployer}>
            For Employers
          </button>
          <button
            type="button"
            className="landing-login"
            onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'auth')}
          >
            {isAuthenticated ? 'Dashboard' : 'Login'}
          </button>
        </nav>
      </header>

      <main className="landing-main" ref={mainRef}>
        <section className="landing-hero landing-reveal">
          <div className="landing-hero-decor" aria-hidden="true">
            <svg className="landing-plane-path" viewBox="0 0 600 120" preserveAspectRatio="none">
              <path d="M-10 95 C 140 20, 320 130, 470 45 S 590 25, 615 18" />
            </svg>
            <svg className="landing-plane" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg>
            <span className="landing-dot d1" /><span className="landing-dot d2" />
            <span className="landing-dot d3" /><span className="landing-dot d4" />
          </div>
          <h1>Jobs in Chennai</h1>
          <p className="landing-sub">
            {data
              ? `${formatCount(data.chennaiJobCount)} Chennai openings from ${formatCount(data.companyCount)} companies hiring now — plus all their India jobs. Latest first.`
              : 'Latest openings from companies hiring in Chennai now. Latest first.'}
          </p>
          <form className="landing-search" onSubmit={submitSearch}>
            <Search size={20} aria-hidden />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search job title, company or skill"
              aria-label="Search jobs"
            />
            <button type="submit">Search jobs</button>
          </form>
          {data && (
            <div className="landing-stats" aria-label="Pilot Mama numbers">
              <div className="landing-stat"><strong>{formatCount(chennaiCount)}</strong><span>Chennai openings</span></div>
              <div className="landing-stat"><strong>{formatCount(companyCount)}</strong><span>Companies hiring</span></div>
              <div className="landing-stat"><strong>{formatCount(indiaCount)}</strong><span>India jobs</span></div>
            </div>
          )}
          {data && data.areas.length > 0 && (
            <div className="landing-areas" aria-label="Jobs by area">
              {data.areas.map(area => (
                <button key={area.term} type="button" onClick={() => openArea(area.label)}>
                  <MapPin size={14} aria-hidden /> {area.label} · {formatCount(area.count)}
                </button>
              ))}
            </div>
          )}
          <p className="landing-employer-cta">
            Hiring in Chennai?{' '}
            <button type="button" onClick={openEmployer}>Post a job — it is free to start</button>
          </p>
          {error && <p className="landing-error">{error}</p>}
        </section>

        <section className="landing-section landing-reveal">
          <div className="landing-section-head">
            <h2>Latest Chennai jobs</h2>
            <button type="button" onClick={() => onNavigate('jobs')}>View all jobs</button>
          </div>
          {!data && !error && <p className="landing-muted">Loading latest jobs…</p>}
          <ul className="landing-jobs">
            {(data?.latestChennaiJobs || []).map((job, i) => (
              <li key={job.id} style={{ animationDelay: `${Math.min(i, 10) * 70}ms` }}>
                <a
                  href={jobPath(job)}
                  onClick={e => {
                    e.preventDefault();
                    openJob(job);
                  }}
                >
                  <span className="landing-job-title">{job.title}</span>
                  <span className="landing-job-meta">
                    {job.company?.name}
                    {job.location || job.city ? ` · ${job.location || job.city}` : ''}
                    {postedLabel(job) ? ` · ${postedLabel(job)}` : ''}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        {data && data.topCompanies.length > 0 && (
          <section className="landing-section landing-reveal">
            <div className="landing-section-head">
              <h2>Top companies hiring in Chennai</h2>
              <button type="button" onClick={() => onNavigate('companies')}>All companies</button>
            </div>
            <ul className="landing-companies">
              {data.topCompanies.map((company, i) => (
                <li key={company.id} style={{ animationDelay: `${Math.min(i, 10) * 70}ms` }}>
                  <button type="button" onClick={() => onNavigate('companies', company.id)}>
                    {company.logoUrl ? (
                      <img src={company.logoUrl} alt="" width={32} height={32} loading="lazy" />
                    ) : (
                      <span className="landing-company-initial" aria-hidden>
                        {company.name.charAt(0)}
                      </span>
                    )}
                    <span className="landing-company-name">
                      <Building2 size={14} aria-hidden /> {company.name}
                    </span>
                    <span className="landing-company-count">
                      <Briefcase size={14} aria-hidden /> {formatCount(company.chennaiJobCount)} Chennai jobs
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="landing-footer">
          <p>
            Pilot Mama lists jobs only from companies with a current Chennai opening.
            Browse free — login only to apply or save a job.
          </p>
          <p className="landing-footer-employer">
            <button type="button" onClick={openEmployer}>For Employers — Post a job</button>
          </p>
        </footer>
      </main>
    </div>
  );
};

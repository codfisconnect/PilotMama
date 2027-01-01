import { Router, Request, Response, NextFunction } from 'express';
import { SeoService, buildRobotsTxt } from '../services/seo.service.js';
import { jobIdFromSlugParam } from '../utils/jobSlug.js';

/**
 * Public SEO routes, mounted at the backend root. In production the
 * frontend domain (pilotmama.in, Vercel) rewrites /robots.txt,
 * /sitemap.xml and bot requests for /jobs/<uuid>-<slug> to these
 * endpoints (see frontend/vercel.json); canonical URLs always point at
 * pilotmama.in. /api/v1/public/landing feeds the logged-out home page.
 */
export const seoRouter = Router();

seoRouter.get('/robots.txt', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).send(buildRobotsTxt());
});

seoRouter.get('/sitemap.xml', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const xml = await SeoService.getSitemapXml();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    res.status(200).send(xml);
  } catch (err) {
    next(err);
  }
});

seoRouter.get('/seo/jobs/:idSlug', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const jobId = jobIdFromSlugParam(String(req.params.idSlug || ''));
    if (!jobId) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(404).send('<!doctype html><title>Not found | Pilot Mama</title><h1>Job not found</h1>');
      return;
    }
    const { status, html } = await SeoService.getJobHtml(jobId);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Cache-Control',
      status === 200 ? 'public, max-age=300, s-maxage=300' : 'public, max-age=60'
    );
    res.status(status).send(html);
  } catch (err) {
    next(err);
  }
});

seoRouter.get('/api/v1/public/landing', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await SeoService.getLandingData();
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

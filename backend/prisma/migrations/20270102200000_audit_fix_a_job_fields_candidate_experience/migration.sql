-- Audit fix A (2 Jan 2027): employer job form fields that were collected
-- but never saved (department/category/openings), plus the candidate's
-- self-declared total experience from registration.
ALTER TABLE "jobs" ADD COLUMN "department" TEXT;
ALTER TABLE "jobs" ADD COLUMN "category" TEXT;
ALTER TABLE "jobs" ADD COLUMN "openings" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "candidate_profiles" ADD COLUMN "total_experience_years" DOUBLE PRECISION;

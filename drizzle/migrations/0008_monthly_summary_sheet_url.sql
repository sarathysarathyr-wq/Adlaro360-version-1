-- Additive migration for attaching an embedded Google Sheet link per month in Monthly Summary.
-- Safe to run if 0007_monthly_summary.sql was already applied previously.

ALTER TABLE public.monthly_summaries
  ADD COLUMN IF NOT EXISTS sheet_url text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'monthly_summaries_sheet_url_length'
      AND conrelid = 'public.monthly_summaries'::regclass
  ) THEN
    ALTER TABLE public.monthly_summaries
      ADD CONSTRAINT monthly_summaries_sheet_url_length CHECK (char_length(sheet_url) <= 1000);
  END IF;
END $$;

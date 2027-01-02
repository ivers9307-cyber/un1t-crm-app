-- 951 — TPLLOCK.1: the approved email templates Claude fills in.
-- (docs/superpowers/specs/2027-01-02-claude-email-template-lock-design.md)
--
-- NOT APPLIED when this file was written. Apply it, on the owner's go-ahead,
-- BEFORE the code that reads it deploys.
--
-- WHAT
--   * agent_email_modes: what Claude may write emails from at one studio.
--     'off' as before; 'try' the approved templates as well; 'locked' the
--     approved templates only. NO ROW MEANS OFF. This file sets no studio.
--   * agent_email_template_settings: per organisation, whether one of the
--     templates (src/lib/brand-emails/templates) may be used, and the
--     organisation's own starter wording. No row means on, as built.
--   * campaigns.brand_template: the mark on an email made from a template:
--     { v: 1, id, version, fields, html_sha256, ends_at, event_on }. NULL on
--     every other email.
--
-- GRANTS. service_role only; no policy, so no client session reads or writes.
-- column-grant: campaigns is closed to every client session since mig 684.
-- column-grant: withheld campaigns.brand_template

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.agent_email_modes (
  location_id uuid PRIMARY KEY REFERENCES public.locations(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('off', 'try', 'locked')),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_email_modes_updated_by ON public.agent_email_modes (updated_by);

CREATE TABLE IF NOT EXISTS public.agent_email_template_settings (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  template_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  starter jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(starter) = 'object'),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, template_id)
);
CREATE INDEX IF NOT EXISTS agent_email_template_settings_updated_by ON public.agent_email_template_settings (updated_by);

ALTER TABLE public.agent_email_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_email_template_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_email_modes FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.agent_email_template_settings FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.agent_email_modes TO service_role;
GRANT ALL ON public.agent_email_template_settings TO service_role;

ALTER TABLE public.campaigns ADD COLUMN IF NOT EXISTS brand_template jsonb;

COMMENT ON TABLE public.agent_email_modes IS
  'TPLLOCK.1 (mig 951): what Claude may write emails from at a studio: off, try or locked. No row means off. Read and written only by src/lib/brand-emails/mode.js. Service role only.';
COMMENT ON TABLE public.agent_email_template_settings IS
  'TPLLOCK.1 (mig 951): per organisation, whether an approved email template may be used and its starter wording. No row means on, as built. Service role only.';
COMMENT ON COLUMN public.campaigns.brand_template IS
  'TPLLOCK.1 (mig 951): the mark on an email made from an approved template: { v, id, version, fields, html_sha256, ends_at, event_on }. A different sha256 of html_content means a person edited it since. NULL on any other email.';

COMMIT;

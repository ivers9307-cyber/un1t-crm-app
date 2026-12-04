-- 881 — MCPWRITES.2: email_templates.agent_blocks.
--
-- A template written by an agent (create_email_template / update_email_template,
-- src/lib/email-templates-for-agents.js) is rendered from blocks. This column
-- keeps those blocks and the sha256 of the HTML they rendered to, the same
-- shape as campaigns.agent_blocks (mig 830): { v, blocks, html_sha256 }. It is
-- how "someone changed this template in the CRM since" is detected, so an
-- agent never edits a body it did not write except by replacing it whole.
-- NULL for every template made in the CRM, which is every existing row.
--
-- (880 is taken by the studio-agents branch; this is 881.)
--
-- No grant: public.email_templates is closed to client sessions (mig 683,
-- MEMBERWRITESWEEP.1d; checked live before applying: anon and authenticated
-- hold no table or column privilege on it), and nothing a browser or phone
-- reads needs this column.
-- column-grant: withheld email_templates.agent_blocks
--
-- Applied 30 Nov 2026 to iyvtbjjxdggiadzwwvdj on Richard's go-ahead, before
-- the code that reads it deploys.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.email_templates
  ADD COLUMN IF NOT EXISTS agent_blocks jsonb;

COMMENT ON COLUMN public.email_templates.agent_blocks IS
  'MCPWRITES.2: { v, blocks, html_sha256 } when an agent wrote the body; NULL otherwise.';

COMMIT;

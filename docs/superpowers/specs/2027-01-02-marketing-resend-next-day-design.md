# Marketing emails resend to non-openers the next day (RESENDDAY.1)

**Asked for (owner, 2 Jan 2027).** Two kinds of email. Marketing resends to people who did not open it at 11:00 the
next day, on by default; when that falls inside the 24-hour gap between two marketing messages it waits until it can
be sent. Utility never resends.

**Decided**
- Every new marketing campaign, from the editor, the API, a copy or an agent's draft. A person can switch it off or
  pick a wait in hours. Campaigns already sent are not changed; unsent marketing drafts get the default.
- 11:00 is the studio's own clock, on the day after the send started.
- Nobody gets a resend within 24 hours of their last marketing message, at every studio, even where the studio's own
  limit is off; where that limit is longer, the longer one. Someone held for 7 days is skipped, as for any campaign.
- Someone who opens the first email while their resend waits is dropped.
- Agents make marketing drafts only; a person changes one to utility. The approve page says when the resend goes.
- Not included: event hosts' own emails, automated sequences.

**Approaches**
1. *Default in the database, `resend_wait_hours` NULL = 11:00 the next day (chosen).* Covers every place that makes
   a campaign, with no new column.
2. Default in the editor only: most campaigns are agents' drafts and would miss it.
3. Turn "11:00 tomorrow" into hours at send time: a slow or held send would move the time.

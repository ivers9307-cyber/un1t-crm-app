# Changelog entries (one file per PR)

From CHANGELOG-FILES.1 (30 Sep 2026) each PR adds **one new file** here instead of
inserting a row into `docs/CHANGELOG.md`. Two PRs never touch the same file, so a merge
never makes another open PR conflict (GitHub ignores the `merge=union` driver).

- **Name:** `<PR number>.md`, e.g. `12.md`. Add it after `gh pr create`, when the number exists.
- **Content:** exactly one table row, in the same shape as the rows in `docs/CHANGELOG.md`:
  `| #12 | KEY.1 — one-line title | YYYY-MM-DD. What changed and why. |`
  The `#<n>` must match the file name.
- **Never edit another PR's entry.** A correction is a new PR with its own entry.
- **Read the whole log:** `npm run changelog` prints these entries (newest first), then
  the archive in `docs/changelog/archive/`, then the historical table in
  `docs/CHANGELOG.md`, which is frozen as of #1883.

**PR numbers restarted on 4 Dec 2026 (REPOMOVE.1).** This repository began that day as
one commit of the old repository, `ivers9307-cyber/un1t-crm`, which is private and kept as
the archive. A number in this folder is a PR in this repository. The entries for the old
repository's PRs (#1774 to #2675) are in `docs/changelog/archive/`; a PR number in the docs,
the archive or `docs/CHANGELOG.md` that is older than 4 Dec 2026 is a PR there.

`tests/changelog-entries.test.js` enforces the name, the single row and the matching number,
here and in the archive.

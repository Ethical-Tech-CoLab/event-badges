# Event badges

A local-first, reusable badge framework for Ethical Tech CoLab and The Uncommon
Room. It generates offline HTML proofs, source-backed badge JSON, and separate
front/back print sheets after content and stock approval.

**Public demo:** https://ethical-tech-colab.github.io/event-badges/

The public repository and website use **fictional examples only**. No real guest
list, attendee research, contact CSV, approval records or attendee badge proofs
are committed or published. The Git allowlist excludes event data by default.
Real-event work remains local.

## Finalize research in the private review workspace

```powershell
npm run review:local
```

Open the full local URL printed by the command. It contains a session token in
the URL fragment: keep it private. The server binds only to `127.0.0.1`, never
uploads guest data, and does not store it in browser local storage.
`npm run review` opens the fictional example manifest instead. For another event:

```powershell
node .\review-server.mjs '.\my-event.json'
```

The review page provides:

- **Add guest** for one-at-a-time entry: supply just a name to investigate, or
  expand professional details to enter a title, organization, qualifications,
  three tags, profile URL and evidence. These are professional credentials, not
  passwords or login secrets. New profiles are unapproved until reviewed.
- **Import CSV** to append to the current event without replacing anyone.
  Choose a local file or paste rows, preview all additions/skips, then explicitly
  add the previewed guests. Existing profiles, shared evidence and approvals
  are preserved exactly, including registrations previously merged into a
  single approved profile.
- A searchable, filterable queue: unresolved identities and possible duplicates,
  organizational representatives, missing information and candidate matches first;
  permission/graphic decisions next; then unreviewed or stale content approvals.
- Forms for preferred names, title, organization, exactly three short tags, summary,
  identity status, notes, profile URLs and supporting evidence. Blank optional fields
  become `null`. Public-source links open only when clicked.
- Evidence labels, URLs and access levels, including direct guest confirmation.
  Shared sources show their usage count; edits can invalidate other approvals.
- Explicit graphic approval/removal, permission requirements, and a reviewer
  acknowledgement before **Save & approve**. Content approval remains separate
  from brand, font and label-stock approval.
- Confirmed duplicate reconciliation: choose the keeper, explicitly confirm the
  identity, combine registration IDs and retain the keeper's biography. The removed
  profile remains recoverable from the backup; nothing is silently merged.
- Advanced full-JSON editing and downloading an edited JSON copy.

**Save changes** (or Ctrl/Cmd+S) writes to the selected manifest on disk only after
schema and exact CSV-coverage validation. Each changed save first keeps an exact
copy in the ignored `.badge-review-backups` directory and atomically replaces the
manifest. Unsaved navigation prompts before discarding edits. If another tab or
editor changed the file, the save is rejected rather than overwriting it: download
the unsaved JSON, reload from disk, and reconcile.

Do not fabricate an identity just to clear the queue. An unresolved record can be
saved partially; production approval still requires the existing gates to pass.
Approvals cannot be forged through raw JSON: the server manages them.
**Saves do not rebuild the static output**. Run `npm run build:local` after reviewing,
or the equivalent build command for your event, to refresh proofs and flattened JSON.

### Append more guests safely

The review editor's **Import CSV** is additive. The CLI `import` command below is
for creating a **new event manifest**, not appending to an existing one.

An append CSV needs `name`, or `first_name` with optional `last_name`.
Supported optional columns:

```csv
guest_id,first_name,last_name,title,organization,tag1,tag2,tag3,background_summary,profile_url,source_label,source_url,source_access
new-001,Example,Guest,Research Fellow,Example Studio,Policy,Research,Education,"Professional background",https://example.org/profile,"Organizer confirmation",,guest_confirmed
```

Header case, spaces and hyphens are normalized (for example `First Name` becomes
`first_name`). Alternatively use a single `tags` column with exactly three
pipe-separated values; do not combine it with `tag1` / `tag2` / `tag3`.
Evidence requires both a label and an access level: `guest_confirmed`,
`page_read` or `search_excerpt`. Do not claim a page was read if it was not.
Contacts, approval columns and all other unsupported columns are ignored;
the preview lists their names without copying their values.

- A registration ID already in the manifest is **always skipped**, regardless of
  its incoming name, details or approval flag. Neither approved nor pending
  profiles are overwritten. Reimporting an ID does not update its fields.
- Same-name rows with different IDs are skipped by default, not merged. After
  confirming they are genuinely different people, explicitly allow separate
  same-name profiles. They are still flagged as possible duplicates for review.
- Without `guest_id`, the importer derives a stable key from name and organization.
  Repeating that row is skipped. Use stable IDs across exports: changing a name
  or organization changes its key. A same-name person in the same organization
  needs a distinct ID to be added separately.
- New guests enter the identity/review queue, never inherit an approval, and can
  later use the usual **Save & approve** flow.
- Manual additions and imported rows are recorded under `additional_registrations`
  with their origin and timestamp. The original source CSV and its
  `source_registration_count` remain unchanged; total coverage includes both the
  original rows and these supplementary registration IDs.
- Invalid new rows reject the entire batch before any save. Preview itself never
  writes to disk. A changed file or edited preview requires a fresh preview.
  Committed additions use the same validated, backed-up atomic save path.

Imports support up to 2,000 rows per batch and a 1 MB file-picker limit. Review
each preview before adding. Existing guest data is not sent to any research API;
the public-search links let you investigate new people explicitly.

The editor is a local Node application, not a writable GitHub Pages page. Its code
and fictional tests can be committed; real manifests, backups and generated attendee
pages remain ignored. Stop the review server with Ctrl+C when finished.

## Design

**[Uncommon Room style guide](docs/brand/STYLE-GUIDE.md)** documents the brand
palette, typography, mark, layout, voice, and current badge-specific decisions.
It includes both supplied visual identity boards and links to all nine original
reference files, preserved with their [source manifest](docs/brand/references.json).

Three front/back options: Ivory Invitation, Wine Salon and Editorial Split.

- Bold **THE UNCOMMON ROOM** with the invitation-derived open-room mark.
- **ETHICAL / TECH / COLAB** stacked upper right in embedded JetBrains Mono.
- No colored ETC image on either printed face.
- Shared back: a large centered room mark and **THE / UNCOMMON / ROOM**.
- Website URL right-aligned **below** the back's rule.
- Three concise tags, a title, optional organization and an evidence-backed
  personal graphic with visible attribution.

The examples are illustrative, not claims about real people or approved print
artwork. Badge dimensions are deliberately unset until the actual stock is known.

## Run

Requires Node.js 20+; no package installation or server is required.

```powershell
npm test
npm run validate
npm run build
```

Open the generated `site\index.html` in a browser. The public builder always uses
the bundled fictional manifest, never a private event manifest. Each generated
public page includes a fictional-demo notice. GitHub Pages deploys the same build.

## Use for a real event locally

1. Put the registration CSV in the project directory. Required columns:
   `guest_id,name,first_name,last_name`. Other columns are accepted but not copied.
2. Import to a new manifest:

   ```powershell
   node .\badge-tools.mjs import '.\my-event.csv' '.\my-event.json'
   ```

3. Set event metadata and branding. Research guests through public professional
   sources, recording URLs and whether the full page or only search excerpt was
   inspected. Never search using private contact information.
4. Propose a title, summary and exactly three tags of one to three words. Keep
   unknown slots `null`. Flag uncertain identities instead of guessing. Confirm
   preferred names, duplicate registrations and organizational representatives.
5. Build a local review:

   ```powershell
   node .\badge-tools.mjs validate '.\my-event.json'
   node .\badge-tools.mjs build '.\my-event.json' '.\my-event-output'
   ```

   The output includes `samples.html`, `guest-review.html`, `proofs.html` and
   `badge-data.draft.json`. It includes private working material: do not publish it.
6. After actual guest/organizer review, resolve identities and record approval:

   ```powershell
   node .\badge-tools.mjs approve '.\my-event.json' 'guest-id' 'Reviewer name'
   ```

   Graphic assignments need explicit approval or removal. Records requiring
   additional permission review also need `--special-review-completed` after
   that review is genuinely completed. Any content or evidence change invalidates
   the approval hash.

Names and aliases are not automatically merged. Every registration ID must be
accounted for exactly once. Source `approval_status` means event registration
approval, not consent to print a researched biography.

### Existing local working event

The original real-event files, if present in your working copy, remain excluded
from Git:

```powershell
npm run validate:local
npm run build:local
```

The event-specific research notes are retained in the ignored local guide. These
commands are not expected to work in a fresh clone without your private files.

## Printing later

Complete `event.print_layout` using the actual manufacturer's stock reference,
sheet size, badge dimensions, rows/columns, top/left offsets, horizontal/vertical
gaps and safe inset, all in millimeters. The incomplete
[layout template](print-layout.example.json) is a handoff checklist, not a selected
label format.

Approve brand artwork and the actual serif/sans font on the print computer using
`brand_approved` and `font_approved`. JetBrains Mono is embedded offline.

```powershell
node .\badge-tools.mjs print '.\my-event.json' '.\fronts.html'
node .\badge-tools.mjs print-back '.\my-event.json' '.\backs.html'
```

An optional comma-separated guest ID argument selects an explicit subset. There
is no silent skip-unresolved mode. Production export refuses missing stock,
unreviewed or stale approvals, unresolved identities and incomplete data. It
does not overwrite an existing production filename.

Front and back sheets are separate. The renderer does not pick duplex flip
direction, interleave sheets, account for bleed or infer a printer's unprintable
area. Inspect all text for fit, then print a plain-paper alignment test at 100% /
actual size, without browser headers or footers and with backgrounds enabled.

## Branding and attribution

The [style guide](docs/brand/STYLE-GUIDE.md) distinguishes the identity boards'
Instrument Serif / Inter direction from the archived invitation's system font
fallbacks and the badge-specific JetBrains Mono host wordmark. Existing badge
rendering is unchanged by archiving the references.

Current badge colors and serif/sans stacks follow the
[official invitation](https://ethical-tech-colab.github.io/land/uncommon-room.html):
paper `#f3efe6`, light paper `#faf7f0`, ink `#191918`, wine `#642e39`.
The serif stack is `"Iowan Old Style", Baskerville, "Times New Roman", serif`;
the sans stack is `Inter, "Helvetica Neue", Arial, sans-serif`.

The room SVG is adapted from the invitation's CSS mark, not a supplied master logo.
Ethical Tech CoLab retains its brand ownership; no open-license grant for the
organization's marks is asserted. The original ETC PNG is kept for provenance
but is not loaded or rendered by badge output.

The requested JetBrains Mono Regular comes from
[JetBrains](https://github.com/JetBrains/JetBrainsMono) under the
[SIL Open Font License](assets/JetBrainsMono-OFL.txt). The complete notice is
embedded in the generated HTML.

The example palette is from [Lucide](https://lucide.dev/) under the
[ISC license](assets/LUCIDE-LICENSE.txt), with visible credit. In a real event,
assign a personal graphic only when supported by a public source or guest
confirmation and obtain approval before printing.

## Publishing

The Pages workflow tests and validates the fictional manifest, then deploys only
the generated `site` directory. It does not publish the repository root.

Keep the `.gitignore` allowlist intact. Never force-add real guest manifests,
registration CSVs, research notes, local output, or approvals. The public examples
and README may be shared; real-event data needs a separate, explicitly authorized
distribution plan.

---
name: living-artifacts
description: Author a report or design document as an editable living artifact — the reader edits text in place, reorders and deletes blocks, tags sections with intents (expand, summarize, seed-next, for:sales), pins notes to specific blocks, and sets document-wide tone directives; every change lands in a structured journal Claude reads back as intent instead of guessing from prose comments. Use whenever a document will go through review rounds with a human, instead of publishing a plain static artifact and waiting for comments — and use it to READ BACK a living artifact the human has edited ("check my edits", "apply my feedback", "what did I change").
---

# Living artifacts

A plain artifact is read-only to its reader, so their only channel back is a
prose comment pinned to a passage — the narrowest possible signal, and half
its meaning lives in what it is pinned to. A living artifact gives the reader
the document itself: they edit the text, move the blocks, delete what is
noise, tag what should become the next thing, and say once how the whole page
should sound. Every one of those gestures is recorded as a typed operation, so
the next round starts from *what they meant*, not from a diff of the prose.

## Finding the tooling from any repo

This skill is normally used from *another* project, so its commands are never
relative. Resolve the tool repo once, from the skill's own symlink:

```sh
LA="$(dirname "$(dirname "$(readlink ~/.claude/skills/living-artifacts)")")"
node "$LA/runtime/build.mjs" build <doc>.json <out>.html
```

Every `runtime/...` path below means `$LA/runtime/...`. If `readlink` returns
nothing the skill was copied rather than symlinked — ask for the repo path
rather than guessing. If the tooling is genuinely absent, fall back to a plain
artifact and say so; the rules here are otherwise self-contained.

**The document's own files stay in the project you are working in**, not in the
tool repo: one folder per document, `<project>/docs/<name>/`, holding the seed
`<name>.doc.json` and a `shell/` folder with the built `index.html` and
`model.js`, rebuilt on every round so the reader can open it locally. Documents
from before 23 September 2026 also carry `<name>.editable.html` and the shared
copy `<name>.html`.
The artefact record lives in `<project>/tray/`. One folder per document is what
keeps the editable seed and the publishable copy visibly paired.
Only the runtime and the skill live in `$LA`.

## When to use

A document that will go through review rounds with a human reader: an analysis
component, a design proposal, a PRD, a findings report. Skip it for a
throwaway one-shot answer, and skip it for anything shared with people outside
the organization — see the sharing constraint below.

## Authoring

1. **Propose the sections and figures in chat first.** A living document does
   not exempt you from this — it makes it cheaper to act on, not unnecessary.
2. **Write the model, not the HTML.** A `*.doc.json` file per document: stable
   `docId`, a stable noun `title`, and `blocks[]` with stable ids. `docs/model.md`
   is the schema. Block ids are the addressing scheme for every later round —
   never renumber them, never reuse a dead one.
   **The exception is the `raw` block**, whose `html` is rendered verbatim, for a
   document that has to carry an artefact that *is* markup — an email's
   Outlook-safe table layout, a rendered mock. The reader cannot edit a raw
   block, only tag, note, move or delete it, so pair it with ordinary blocks
   holding the strings it was generated from: they edit those, you regenerate
   the markup. A document whose only block is `raw` is a static artifact with
   extra steps.
   **Diagrams are `mermaid` blocks and pictures are `figure` blocks** — never a
   `raw` block and never an image dropped into prose. See *Diagrams and
   pictures* below; the short version is that the model stores the source and
   the words, never the rendering.
3. **Build and publish** by *Publishing a document: the fused form* below.
   One artifact is both the editor and the published page; the shell form
   (`build.mjs shell`) is the only one to use. Do not use `build.mjs build` for
   a new document — it inlines the runtime into a single file, which was the
   pre-fusion form and is kept only for the legacy documents and the tests.
4. **Put the URL in your reply to the human**, on every publish and on every
   later republish. They cannot open what they cannot see, and a round that
   moves three surfaces needs three lines.
5. **Record the URL** in the doc JSON's `url` field, and open an artefact record
   in the project's `tray/` from `tray/artefact-record-template.md`
   (`type: artefact`, with `url`, `doc_id`, `source`, `status`). That record is
   what the cross-repo Obsidian dashboard reads — it is how the reader finds
   this document again from another repo next week. Every later round
   republishes to the recorded URL; a bare publish forks a second link.
6. **Watch it.** Publishing subscribes this session to the artifact. When the
   reader saves, the republish notification arrives here — that is the signal
   to read back, not a reason to act unasked.

## Publishing a document: the fused form

One artifact is both the editor and the published page. There is no separate
shared copy any more and no exporter to run.

1. Build the shell: `node runtime/build.mjs shell <doc.json> <outdir>` writes
   `index.html`, `model.js`, and local copies of `runtime.js` and `style.css`
   so the folder opens from disk exactly as it will publish.
2. Publish with the Artifact tool: `file_path` the shell's `index.html`, `files`
   mapping `model.js` to the local file and `runtime.js` and `style.css` to
   `{artifact: <design-system url>, path: ...}`, so they are copied server side
   and never uploaded or read back. Declare `capabilities: {artifact: {},
   db: {}, downloads: true}` on the first publish.
   The design system is https://claude.ai/code/artifact/1e1428f7-4fab-494a-98f5-58eaec6b2a6d.
   After a runtime change: `node runtime/build.mjs ds <outdir>`, republish the
   design system from that folder, then republish each document's two shared
   files from it.
3. Read back: `Artifact read` on the document, then `build.mjs extract` on the
   saved `model.js` (the tool lists a multi-file artifact's files with
   `scope: "files"` and saves one with `path`). The model file is the only file
   that changes between the reader's saves, and the only one to read. Keep a
   copy of it: it is the "what the reader saw" side of the next diff.
4. Edit the model, then mark what changed by diff, never by hand:
   `node runtime/mark-changes.mjs <last-seen.doc.json> <doc.json> --rev <next>`
   writes word-level `touched.spans` per surface (a table cell as
   `{cell, quote}`), clears stale claude marks and the reader's own amber
   marks (their edits were read in this round). The `last-seen` file is the
   copy the reader last *reviewed*, not necessarily the one they last saved
   from: a save that only records control trials leaves the unread marks due.
5. Republish: rebuild the shell, publish `index.html` with
   `files: {"model.js": ...}` only. The two shared files are carried over. A
   refusal means the reader saved in between: read the live `model.js`, merge
   their ops (`layout`, `variant`, edits, notes, journal entries past your rev)
   into the model, set `rev` above theirs, and publish again.

The writer edits in the published layout itself: hover a block for its chrome
(`tag`, `note`, delete), click to edit in place, drag to move, add at the end
of a section. `Edit | Preview` in the bar is one toggle; switching keeps the
scroll position. A reader
with the link gets the page and nothing else. Give the reader the same URL as
the writer: there is one.

Notes are granular: a block, a table cell, a flow step, a scope item, a metric
card, or a selected passage (`+ note` on the selection, stored as
`marks[].note`). Moving a level-3 or level-4 heading takes its blocks with it;
a level-2 heading, a tab, moves alone; a drop lands before or after the target
by the side the pointer is on, previewed live with a translucent copy under
the pointer, the origin left as a hole until the drop; a card's middle means
inside it, its edges beside it, where a plain block becomes a new card with a
heading of its own. Width (`layout.w`) is set by dragging a block's or a
card's right edge, snapped to quarter, third, half, two thirds or full, the
block growing downward to keep its content;
look (`variant`) is not on the chrome, the reader asks in a note and Claude
sets it in the model. `+ Add` in the bar names a type, then a click places it
anywhere; Escape on a block just added and left empty removes it again.

## Where the document lives, and when

- **While it is being worked on, the published artifact is the only truth.**
  Every save mints an immutable version with a version picker, so an uncommitted
  document is not an unbacked one. Do not try to keep the repo in step round by
  round; it will drift and the drift is invisible.
- **The repo holds the `.doc.json` as the seed, plus the built `shell/`** at
  `docs/<name>/shell/`, rebuilt on every round so the pair is visible next to
  the seed and the folder opens from disk exactly as it publishes. It is
  derivable, never edited by hand, and never the truth while the published page
  is under review. `dist/` stays gitignored.
- **When the reader says the document is done**: read the live artifact, pull
  its model down over the `.doc.json`
  (`node "$LA/runtime/build.mjs" extract <saved model.js> <doc>.json`), rebuild
  the shell, commit the seed and the shell, and set the artefact record to
  `done`. There is no separate static copy to export.
- **The reader can always take a full copy themselves** — the `⤓` button saves
  the whole living document, editor and model included, to their disk. Say so
  if they ask about lock-in; it is the honest answer.

## The shareable copy is gone

There is no separate shared copy to build and no exporter to run. The
document's read mode *is* the published page, and a reader with the link gets
it. Two SSO artifacts published before 23 September 2026 still carry the old
two-surface form; everything else follows *Publishing a document* above. That
procedure is in git history if a legacy document ever needs it.

**One thing from it survives: a review copy with the changes highlighted.**
When a reviewer holds an older copy and asks what is new, do not rebuild the
copy they already hold. Build a new one from the source of that copy plus only
the confirmed changes, mark it with `mark-changes.mjs` against that source, set
`publicMarks: true` and a one-line `publicMarksNote` on the model, give it its
own `docId`, and publish it as its own artifact with `capabilities: {}`. The
reader sees the purple words and rails and nothing else of the working state —
no notes, no tags, none of their own marks. Record it in the artefact record's
*Shared versions* table: date, labels, URL, who it went to.

**Outside the organization is still a hard stop.** Declaring `db` makes an
artifact organization-internal, so a copy for a customer is published with no
capabilities at all and carries no editor.

## Reading back — the whole point

On a republish notification, or on "check my edits" / "apply my feedback":

1. **Read the journal, not the page.** `read_db` on `docs/<docId>` gives the
   current `rev`, tag counts, open notes and active style directives.
   Then `db_op: "list"` the `docs/<docId>/journal` collection and take every
   entry with `rev` greater than the `lastReadRev` in `docs/<docId>/claude/state`.
   That document is yours — the page never writes it, so your bookmark
   survives the reader's saves. Write it back when you're done.
2. **Translate ops into a read-back, and wait.** Same gate as any review round:
   one row per operation, the block it names, and the concrete edit you believe
   it asks for. Then stop. Specifically:
   - An `edit` op carries `before` and `after`. The reader rewrote that block
     themselves — it is now theirs. Do not restyle it back toward your own
     voice; treat their wording as the target the rest of the document should
     match.
   - A `delete` op carries the text that left. Say what was deleted; if it was
     a load-bearing caveat, say so and ask where it should go instead of
     letting it vanish.
   - An `undo` / `redo` op means they reversed an edit from an earlier
     revision. The original op stays in its own revision — read the pair, and
     do not act on the edit that was undone.
   - A `decide` op is the reader answering a decision by clicking its chip.
     `option` is the letter they chose, or `null` if they cleared it. Treat it
     as the answer and stop arguing the case: if it went against your
     recommendation, carry the choice into the document and say once, in the
     reply, what it costs. A note on the same decision is a separate op and
     says something the chip could not.
   - A `note` op is a request pinned to a block, a cell or a passage — the
     structured replacement for a comment. Several can sit on one element and
     the op's `noteId` says which; empty `text` is the reader deleting that
     one. It is not document content; act on it, then answer it in place.
   - A `move` op is an argument about order. Ask what the new order is meant to
     foreground before rewriting around it.
   - A `highlight` op with no tag is still signal: they singled that passage out
     and chose not to name why. Ask what it is about rather than ignoring it.
   - A `tag` op carrying `withBlocks` was applied to several blocks in one
     gesture; read them as one instruction, not N.
   - A `tag` op carrying a `quote` scopes the intent to that passage, not the
     block. Act on the passage; quote it back in the read-back so they can see
     you attached it to the right sentence. If the quote no longer appears in
     the block, say so rather than guessing at what replaced it.
3. **Pull the live model down first, every round.** `read` the artifact, then
   `extract` its model over the `.doc.json`, and build from that. The repo seed
   goes stale the moment the reader saves, and rebuilding from it silently
   reverts their work. This also carries `rev` forward, which matters: publishing
   an older `rev` makes the reader's next save reuse a journal entry number that
   already exists.
4. **Then edit the model** — the `*.doc.json`, never the built HTML — rebuild,
   and republish to the recorded URL. Expect the first publish after a reader's
   save to be refused until the saved version has been read in full; that is the
   guard working. It is also expensive on a long document, so it is worth asking
   the reader to finish a batch of edits rather than interleaving them with
   rounds.

**Agree the edit boundary before each round, and hold it.** Prepare everything
first, then ask the reader how far they have edited, capture that, and apply
while they stop editing. The alternative — reading the whole saved page again
because a save landed mid-round — costs several full reads of a long document
and buys nothing. Two rules make it work: the answer is a revision or a section,
not "I'm done"; and the round is published before they resume, so the next
boundary starts from a version both sides have seen.

**Where an op and the document disagree about a fact, check the source before
editing.** Follow the instruction either way, but report the discrepancy: a
reader correcting a number is often right for a reason they haven't stated.

## Sections, folding, and what a section is for

Headings are structure, not decoration. A heading owns every block until the
next heading of the same or higher level, and the runtime uses that three ways.

**There is one view of the document.** `Edit` and `Preview` are two states of
the published page, and that is all. The flat block list — the Outline — was
removed on 9 October 2026: editing happens in the page, so a second rendering
of the same model was a place for things to diverge. Folding went with it.

**The writing rules are on the bar.** `Writing rules` opens the standing
instructions panel above the document, with a count of the active ones. They
used to live in the outline's header, which is the only reason that view
outlived the move to editing in the page.

**Give every heading an `info`.** It is what the section is *for*, shown as an ⓘ
beside the title. When the document follows a template — a Jira spec, a PRD
format, a report house style — **use that template's own description, verbatim**,
rather than writing your own gloss: the person filling the section should read
the brief they would have read in the template. Where the template leaves a
section undescribed, leave the ⓘ off and say so, rather than inventing guidance
that will be mistaken for the template's.

**Badge the sections a template requires.** `badge` on a heading is a short
provenance label beside the title — `jira template` — so a reader can see at a
glance which sections the format demands and which ones this document added.
Badge the template's, leave yours bare; the contrast is the information.

**Keep the empty sections.** When a document follows a template, carry every
section the template names, even the ones this document has nothing for. They
render as a `<>` the reader can click to start writing. A missing section is
invisible and gets forgotten; an empty one is a visible decision, and the reader
is the one who should make it.

## Icons name what a section is about

`icon` on a **heading** or a **callout** draws one of the Verbolia icons beside
its title. The set is a domain set — `sitemap`, `robot`, `bounce`,
`broken-link`, `conversion-funnel`, `keyword`, `server`, `speedometer`,
`workflow` and the rest — so an icon says what the section is *about*, never
what a control does. `node "$LA/runtime/build.mjs" brand` lists them, and a
name that is not in the set fails the build and prints the whole set.

Every icon is `currentColor`, so it takes the colour and size of the heading it
sits in and there is no light and dark variant to keep in step.

**Only the icons a document names travel with it.** They are collected from the
model at build time and emitted beside it. The runtime carries one icon, `info`,
which is the only one that is chrome. Do not put an icon on every heading: the
set earns its keep where a reader scans for a subject, and a page where
everything is iconed is a page where nothing is.

## Diagrams and pictures

A document that cannot hold a picture quietly becomes a document that argues
without one. Two block types carry them, and both keep the same bargain as
every other block: the reader edits *text*, never a rendering.

**`mermaid` — a diagram that is a view of its own source.** `text` holds the
mermaid; clicking the drawn diagram opens that text; editing it redraws. The
model never stores the SVG. Use it for anything a flowchart or a sequence
actually explains — a decision path, a handshake, a state machine — and write
the source as if it will be read, because on a page with no network it is what
shows. It degrades to the source rather than to a blank, with a line saying
why. A static export emits `<pre class="mermaid">` and lets the artifact viewer
draw it; do not load a library into an export.

The reader's route for a structural change is to mark up the diagram by hand
and send the photo back — redrawing from a sketch is your job. A wording change
they will simply make in the source, which is faster than describing it.

**`figure` — a picture whose words stay editable.** `src` is a picture you drew
outside the page and the reader cannot edit. `caption` sits under it. `labels`
is a map of *where on the picture* to *what it reads* — title, axes, legend,
an annotation. Those are what the reader owns: editing one is an ordinary
`edit` op and marks the block `touched`, which is a redraw request. Act on it
by regenerating the image and replacing `src`, never by arguing that the label
was fine.

Upload a real plot as an artifact asset and put the returned URL in `src`. A
data URI is fine for something small, but the model rides inside the page on
every save, so a heavy image is paid for on every write. A figure with a
caption and no `src` is a legitimate thing for either of you to add: it is how
a chart gets asked for.

**`prototype` — a working screen whose strings the reader owns.** For a
screen the reader drives rather than a picture of one. `html` is the whole
screen, run sandboxed in a frame so its own script and style stay inside it.
Every string it shows is marked `data-la-text="key"` and listed in `labels`
under the same key; the build refuses a label with no element. The reader edits
a string and **the screen shows it as they type** — no round, which is what
makes a prototype's copy theirs rather than a request to you. They tag or note
a string and it comes back in the journal pointing at that word on the screen:
`test` on a button, `verify` on a claim, a note on a label that could not be
drawn. A structural change is a note on the block; you regenerate `html` next
round, exactly as you redraw a figure. Write the screen so its strings are
elements, not fragments of a sentence, or they cannot be marked.

**Neither is a `code` block.** A mermaid fence inside `code` renders as source
text, which is the failure this replaced.

## Answering a note, and marking what you changed

A note is a request, and the round is only legible if the answer is visible next
to it. When you act on one:

1. **Make the change.**
2. **Mark the words you changed**, not the block:
   `"touched": { "rev": <next>, "by": "claude", "spans": ["the new words"] }`.
   Let `runtime/mark-changes.mjs` write these from a diff against the copy the
   reader last reviewed (step 4 of the fused publishing procedure); set them by
   hand only for a single block. Omit `spans` only where you wrote or rewrote
   the whole block. This replaces
   the reader's own `touched` on that block, which is the point: their highlight
   giving way to yours is how they see the request was handled.
3. **Answer the note in place**: `"done": "<one line on what you did>"` on
   that note's entry in `notes[]`, found by its `id`. The note keeps its text
   and renders as handled. Never delete the reader's note, and never answer a
   different entry than the one the op named: a block can carry several.
4. **Where you did not do what was asked**, say so in that note's `done` and put the
   reason on the page — a contradiction goes in the open decisions, not in a
   silent choice.
5. **The reply is the conversation. The document is not.** A note's `done` is the only
   place that addresses the reader: *you are right*, *I did not do this because*,
   *pick one and I will write it in*. The block itself is published, so it never
   argues with the reader, never says "the question you are asking", and never
   narrates the round. A caption is a caption. Where the round turned up a real
   contradiction, the document gets a neutral sentence and a pointer to the open
   decision that holds the options — the case for each option lives in that
   decision row, and the recommendation lives in the reply.

Cell notes work the same way: an entry in `cellNotes[cell]`. So do passage
notes, an entry in `notes` on the mark in `marks[]` that carries the quote; the
mark keeps its quote and renders as handled.

**In a table, scope the span to the cell**: `{ "cell": "r2c1", "quote": "…" }`
instead of a bare quote. Two rows often end up saying the same short thing, and
a bare quote marks all of them when one was rewritten.

## Clearing marks: what the reader has already read

Your marks survive the reader's saves, so they accumulate until you clear them.
Clear them the way the reader actually reads.

When the reader asks a question or reports finishing a part of the document,
take everything from the start of the document up to that point as read, and
drop your marks there on the next round. A note they inserted **before** that
point is the exception: it is the thing they stopped at, so it and its marks
stay until it is answered. Keep every mark after that point untouched.

An answered note in a stretch they have read comes off with the marks, note and
answer together. The record of what changed lives in the changelog, not in a
growing pile of handled notes.

Clear your own marks from the previous round before setting new ones, or the
document accumulates purple until nothing reads as new. The reader's saves do
not clear them; only you do.

## Tags are intents, not labels

A tag says what to *do* with a block, or who it is *for*:

| Tag | Means |
|---|---|
| `expand` | this is too thin — go deeper here next round |
| `summarize` | compress this; it is more detail than the argument needs |
| `seed-next` | this becomes the starting point of the next document |
| `rewrite` | the content is right, the wording is not |
| `cut` | drop this, but ask before deleting |
| `verify` | re-derive this against the source; it looks wrong |
| `for:<audience>` | audience scoping — hand off to `audience-views` |

The list is open: a tag the reader invents just works. A tag applies to a whole
block, or — when the reader highlighted text first — to that passage alone,
carried as an anchored quote. Read tag counts from the registry document to find
what has accumulated across a document, and `seed-next` blocks and passages to
build the next one.

## The reader drives it directly

Hovering a block reveals its affordances; clicking it edits it and clicking away
keeps the edit; dragging its handle reorders. A **table** opens as a grid of
cells rather than as tab-separated text — enter walks down a column and makes a
new row at the bottom, `×` drops a row or a column, and `as text` still hands
back the TSV for pasting a table in from elsewhere. A **figure** opens as a
form over its caption and the words printed on the picture. Both make the same
bargain as the textarea: a click outside keeps the work, escape discards it.
A row left entirely empty is not kept. There is no select-then-act step
and no Apply step — v1 had both, and the first reader never saved a single edit,
filing five comments about the UI instead. If you extend the editor, keep that
bar: an affordance that must be discovered before it can be used will not be used.

Selecting text needs no mode: a click that ended a selection never opens the
editor, so a drag marks text and a `+ tag` chip appears at the end of it. (v1.3
shipped a highlighter toggle for this and it was redundant — the guard already
existed. Removed.) Naming a highlight is optional by design. Tags carry
per-document colours; the tag picker offers what the document already uses; the
bottom-bar filter is a view and never reaches the model; and **Build this
version** turns a filtered view into a plain shareable copy with no editor and
no `db` — which is the only form that can leave the organization.

## The style contract is standing instruction

`style.directives` — shown to the reader as **"How this document should be
written"**, because "style contract" meant nothing to the first one — is
document-level and *persistent*: "less hedging", "lead
with the number", "no summary paragraph at the end". Apply every active
directive on every regeneration, not just the round it was added. A muted
directive stays visible but stops applying — the reader muted it rather than
deleting it because they may want it back. When a directive conflicts with
something you would otherwise write, the directive wins; say so once rather
than quietly ignoring it.

## Publishing a read-only copy

A read-only page whose model has `publicMarks: true` gives its readers the
desk-research change rails as well: the description on hover, and a click to
mark a block as read, kept in that reader's browser and never in the model.

`Publish` in the bar cuts a copy of the current revision: the read-mode page
with no editor, the change marks turned on for its readers, and a changelog at
the top listing every changed block as a link to it. It saves to the reader's
disk and records a `publish` op carrying the revision and the block ids.

**The changelog is derived, never stored.** It is read off the same `touched`
marks the page already paints, at the moment the copy is built. A stored
changelog is a second source of truth that has to be cleared every round, and
a stale changelog is worse than none.

**The copy is a file, not an artefact.** A page can only republish itself, so
it cannot mint the companion artefact that holds the copy. When the reader
wants that copy published, rebuild it from the model with the same revision and
publish it as its own artefact with `capabilities: {}` — it is deterministic,
so nothing has to be carried across from the page. Record it in the artefact
record's *Shared versions* table.

**`Publish` never replaces `⤓`.** The download hands back the whole editable
document, which is the answer to "what if I lose access". Publish hands over a
copy that cannot be edited back. Two different promises.

## A heading states content, never the round

**Never write the round into a heading, an eyebrow or a section note.** Not
"Four calls, three carried from v2 unreviewed", not "Added in v3", not "new in
this round". The change marks already show what is new, and they clear
themselves; a heading that says it is new is still saying so three rounds
later, to a reader who was not there for any of them.

The same goes for provenance inside the reading flow. "v3 narrows it to
three" breaks the sentence it sits in for every reader who did not see v2.
Where that history matters, it goes in the ⓘ — `info` on a heading, `headInfo`
on a table column — or in an expandable section, never in the body text.

This applies to the desk-research template's eyebrows and section notes as
much as to the house layout's, and it holds for a document you are writing for
the first time: there is no round to describe yet, and there will not be one
worth describing later.

What a heading does instead is state something the reader could disagree with.
The eyebrow says where they are, the heading makes the claim, and what changed
is carried by the amber and purple marks beside it.

## Marking what changed

The runtime handles this: an edited block carries `touched`, rendered as an
amber gutter that stays until your next rebuild (`mark-changes.mjs` clears it;
saves do not). Set `touched`
yourself on blocks *you* change in a regeneration, so the reader can find your
edits the same way you find theirs. Never accumulate marks across rounds — the
question is always "what changed since I last looked."

**Say what changed, in one sentence per block.** `touched.what` is shown when
the reader hovers the change rail, and the side navigation lists the sentences
of a section. Write what moved and why it matters to the reader ("Split the
limit into a soft and a hard one"), not that something moved. A diff cannot
write it, so pass the sentences to the script:

```sh
node "$LA/runtime/mark-changes.mjs" <last-seen>.json <doc>.json --rev <n> --what what.json
# what.json: { "<block id>": "one short sentence", … }
```

A `what` already on a block is kept when the block is re-marked, and the file
wins where both exist. The script names any id in the file that got no mark.

**The reader's mark clears itself.** A block the reader edits and then puts
back, by undo or by typing the old text, drops its amber mark, and gets back
the purple one if it had yours. Do not read an unmarked block as untouched by
the round: read the journal.

## This runtime is the template

There is no per-document HTML template to copy, and that is deliberate. A
template is forked every time a document is written, so an improvement never
reaches the documents already out there, and two documents written a month apart
stop looking alike. Here the look and the components live in the runtime, so a
change lands in every document on its next build.

The consequence for you: **when a document needs something the runtime does not
have, add it to the runtime.** A block type, a heading field, a component. Never
style a page. If you find yourself writing CSS into a document, the runtime is
missing something and the next document will need it too.

## Sections carry a label over a claim

`eyebrow` on a heading is the label, and `text` is what the section actually
argues: `PROBLEM DESCRIPTION` over "A customer switching a person off changes
nothing at Verbolia". The label says where the reader is, the heading says
something they could disagree with, and a reader who scans only the headings
gets the case rather than the filing system.

Use it where the section carries an argument. Leave the plain name on a
reference section: forcing a claim onto "Validation" or "Roles" produces noise,
and the mixed document reads better than the uniform one.

It edits as three lines in one box: the label, the heading, then a blank line
and the guidance.

The label earns its keep twice. In the shared copy each tab opens with a row of
jump links, one per section, and the label is what names them: a claim is a
sentence and makes a poor pill. So a section with a label gets a short, scannable
link and a heading that argues something, from one field each.

## The look is Verbolia's, and it comes from the brand repo

The runtime ships the Verbolia design system as its default theme: Lexend,
black and white dominant, orange for what changed, red for danger, fully round
controls. Nothing to opt into — publish and it is on brand, in light and dark.

**The brand is vendored, not written.** `runtime/brand/tokens.css` is a copy of
`claude-design/tokens.css` from the Verbolia design system repo, carrying the
version it came from. Refresh it with

```sh
node "$LA/runtime/build.mjs" brand          # resolves the repo from its skill symlink
node "$LA/runtime/build.mjs" brand <path>   # or point at it
```

**Never edit `runtime/brand/` by hand**: edit the brand repo
and run the command again. The runtime inlines its stylesheet into every
document, so it cannot link to the brand at render time — the copy is
unavoidable, which is exactly why it is generated and stamped rather than
pasted.

**The logo and the company name are not in the runtime.** They come from the
document: `model.brand = { name, wordmark }`, where `wordmark` is the markup of
one SVG. Build with the brand file to get them:

```sh
node "$LA/runtime/build.mjs" shell <doc>.json <outdir> --brand <path>/brand.json
node "$LA/runtime/build.mjs" build <doc>.json <out>.html --brand <path>/brand.json
```

`--brand` puts the object into the built model and never writes the source
`.doc.json`. Without it a page has no logo, no company name, and a top bar that
holds the kind of document alone. The colours, the type and the icons are still
the theme in both cases. The brand file is kept outside this repo.

Everything downstream reads those tokens. `la-style.css` maps the runtime's
roles onto them; `desk.css` consumes the semantic layer. If a document needs a
colour, it is a token or it is a question for the brand, never a hex in a
stylesheet.

**Two values are deliberately not brand.** `--changed` and `--changed-tint`,
the purple that marks what moved in a round. They mark the STATE of a document
rather than a meaning in it, and all four brand accents are spoken for: orange
highlights, red warns, green is opportunity, yellow is data quality.

**The brand tokens are light-only.** The dark mapping is the runtime's own
extension and is marked as such in `la-style.css`.

Charts drawn into a `figure` should use the brand accents on the marks and
`currentColor` for every word, so they follow the page's theme instead of being
a picture of one. Run the `dataviz` validator on any categorical palette first —
no pair of Verbolia accents passes colourblind separation as a two-series
palette, so single-series charts with direct labels are usually the honest
answer.

## Constraints worth knowing once

- **A `db` artifact cannot be shared publicly.** Declaring `db` makes the
  artifact organization-internal — every reader must be a signed-in member of
  the org. Anything going to a customer must be a **separate static export**
  published without `db` and without the editor, which is what `audience-views`
  already requires for a different reason.
- **Saving is automatic, through the files form.** The page publishes the whole
  `index.html` via `publish({'index.html': …})`, which does NOT reload the
  publishing view — that is what makes a debounced autosave usable. The model
  stays embedded in the page, so reading the document back is unaffected. Where
  the files form is not served the page falls back to `publish(html)`, which
  does reload every view.
- **A conflict is routine, and autosave makes it likelier.** If you republish
  while the reader has unsaved edits, their save rejects with `conflict` and
  their view reloads to yours.
  The runtime stashes their work in `sessionStorage` and shows it back to them,
  but the work is theirs to re-apply — so don't republish mid-review round
  without saying so.
- **Modal dialogs are dead** in a sandboxed artifact frame — `prompt()`,
  `alert()` and `confirm()` silently do nothing. Every input in the runtime is
  inline for this reason; keep it that way.
- **Drive it headlessly before publishing.** `node "$LA/runtime/preflight.mjs"
  <built>.html` drives the document you are about to publish;
  `node "$LA/runtime/smoke.mjs"` runs the full suite after any runtime change. A
  published page cannot be debugged after the fact.
- **Do not build a round while the reader is in the document.** Their save is
  refused rather than clobbered, which is the guard working — but then the
  live version has to be read in full and merged by hand. It has happened
  twice. Ask before starting a rework if they may be reading.
- **One store per artifact.** `db` is scoped to a single artifact and erased
  when it is deleted; no page can read another artifact's store. A view across
  documents therefore cannot be a page that queries them — it is the `tray/`
  records, or something Claude assembles.

## Composing with other skills

- `decompose-problem-artifacts` supplies the decomposition and the read-back
  gate; this skill supplies the mechanism the read-back reads from. One living
  artifact per component, corrected in place, exactly as that skill requires.
- `audience-views` owns `for:<audience>` tags and the static export. Tag as you
  write; export when sharing.
- Reading back a round is Reflection work in the `four-modes-of-ai-collaboration`
  sense; regenerating from the ops is Execution. Don't collapse them into one
  step — the read-back gate is where the round is won or lost.

## Republishing the shared design system

Every shell-form document copies `runtime.js` and `style.css` from one shared
artefact at publish time, and `dist/` is gitignored — so **the published
artefact is the only copy of what every living document is actually running.**
More than one session republishes it.

**Before republishing it, be able to say which commit you are publishing.**
Build from a clean tree at `origin/main` with the suite green:

```sh
git status --short && npm test && node runtime/build.mjs ds dist/design-system
head -1 dist/design-system/runtime.js      # living-artifacts <sha> · built <date>
```

Both generated files carry that line. If the build says
`+uncommitted-changes`, the SHA does not describe what you are about to
publish — commit first, or know exactly what you are shipping and say so in
the publish `label`.

**If the publish is refused**, the live artefact was built by another session.
Read its `runtime.js`, take the SHA off its first line, and `git diff <that
sha> HEAD -- runtime/` to see what the two builds differ by. That is the whole
reason the stamp exists: without it the reconciliation is a 240 KB text
compare.

## The house layout IS the Verbolia PRD template

`house` is not a look inspired by the PRD template — it is that template's own
stylesheet, scoped. It came from `assets/prd-artifact-template.html` in
`bitbucket.org/bpfsteam/product-team-processes` (`skills/verbolia-prd/`),
cloned at `~/Documents/Code/product-team-processes`.

Checked on 16 October 2026: of the 62 components that template's markup uses,
this runtime draws 61 from a model. The one gap was the permissions table,
now `variant: "roles"`. **So a PRD published through this runtime already is
the house PRD page** — there is nothing to export it into, and a second
renderer over the same model would only drift from this one.

To carry an upstream change over: pull that repo, diff its
`assets/prd-artifact-template.html` against `runtime/house.css` and the
`r*` render functions, and port by hand. There is no command that regenerates
it, whatever an older comment claimed.

## Two things are called "template"

A **layout** is how the page is drawn: `house`, `desk-research`, `brief`, `spec`. This
runtime owns them, and the next section is how to choose one.

A **document template** is which sections a document has, what each is for, and
which ones a format demands. That is content structure and it belongs to the
skill that owns the format — `verbolia-prd`, `prd-two-stage`, a Jira spec. This
repo owns none of them; `templates/` holds files vendored from skills that
cannot yet carry their own.

**Start a document from its format, not from a blank model:**

```sh
node "$LA/runtime/build.mjs" new <docId> --template <file> --title "..."
```

Every section the format names is present and empty, carrying the format's own
`info` and a `badge` on the ones it demands. Fill them one at a time; a section
left empty stays a visible decision rather than something forgotten.

**Where a format already exists, the format wins and this runtime carries it.**
Do not invent a structure for a document whose format is already written down,
and do not let a format ship its own HTML: the sections are the format's, the
page is this runtime's. A format that brings its own page is a template forked
per document, which is the failure this repo exists to prevent.

## Choosing the template

The look is always Verbolia and is not a decision. The **template** is the
decision, and the document's purpose makes it. Set it with `"template"` on the
model; leaving it out means `house`.

| Purpose | `template` | What the reader gets |
|---|---|---|
| a PRD, a spec, a proposal | `house` (default) | tabs, one subject at a time, a hero with the thesis and the open questions |
| research, analysis, an audit, a findings report | `desk-research` | one long page, sticky nav with a scroll-spy, stat tiles, bars, tiers, donuts, a grouped inventory table |
| a PRD or a spec read as one long page | `spec` | the desk-research page and its side navigation, with components told apart by shape, an icon per section and one accent per part |
| a one-pager, a memo, a short recommendation | `brief` | the house look with the tabs unfolded into one continuous page, read top to bottom |

Three rules around it:

- **When no template fits, say so and use `house`.** Do not invent a layout
  inside a document. A document that styles itself is the failure this repo
  exists to prevent, and the next document will need the same thing anyway.
- **The template is a view, not content.** Changing it never touches a block,
  so a brief that grows into a spec becomes one by changing one field and
  republishing. Offer that rather than rewriting the document.
- **`build.mjs` rejects an unknown template** and names the known ones. The
  list comes from the runtime's own `TEMPLATES` registry, so there is one list
  and not two.

There is no presentation or deck template. A deck is not a living document —
it has no blocks a reader edits as prose — so a request for one is a request
for a different tool, and saying so is the honest answer.

## The brief template

The one-pager. Every level-2 heading becomes a labelled band on a single page
instead of a tab, the sub-nav becomes a quiet row of jump links, and the
measure narrows to 820px. Everything else is inherited from the house look on
purpose.

Two differences worth knowing:

- **A level-2 heading is editable in place here**, as it is in
  `desk-research` and is not in the tabbed layout, where it renders as a tab
  button. `preflight.mjs` reports that gap on a house document rather than
  failing it.
- **It prints as one piece.** Bands do not break across a page, and the top bar
  is dropped, because a one-pager is pasted and printed more often than a spec.

## The spec template

A PRD or a spec read as one long page. It is the desk-research page with the
same behaviour (side navigation that follows the scroll, change rails, read
marks, editing in place) and a different look: a black side navigation, a black
band per part, an icon per section, and each component with its own shape.
Select it with `"template": "spec"`. Added 23 December 2026. It renders through
the `dk*` functions, and what differs lives in the `sp*` functions and in
`runtime/spec.css`.

Everything in *The desk-research template* below applies. What this layout adds:

- **A level-2 heading is a part.** It opens with a black band: its `icon` in a
  square of the part's accent, or its number when it has no icon, then its name
  and what it holds (sections, sections changed, open decisions). `accent` on
  the heading is `orange`, `green`, `yellow`, `red` or `grey`. With none set,
  parts take orange, green, yellow, red in turn. An accent is a brand name and
  never a colour: `build.mjs` rejects anything else.
- **A level-3 heading is a section.** It opens with its `icon` in a square of
  the part's accent, then the `eyebrow` over the `text`. A section with no
  `icon` shows the first letter of its name. Each section is a white card on
  a light grey ground, with a thin bar of its accent on top. A section may set
  its own `accent` (same five values), which wins over the part's for its
  square, its bar and its dot in the side navigation. On a page with one part,
  which is every page still in discovery, give the sections accents, otherwise
  the whole page is one colour. Here an icon on every section is
  the point, so the rule in *Icons name what a section is about* against
  iconing every heading does not apply to this layout.
- **A list item that starts with a bold id** (`**U-01**`, `**P-12**`: one to
  three capitals, a hyphen, digits) shows the id as a pill, and a short
  parenthesis right after it, such as `(priority 1)`, as a tag beside it. Two
  to four such items, each longer than about 120 characters, are cards side by
  side. Anything else is rows.
- **Pills are fills.** `ok` is green, `part` yellow, `no` red, `tier` and any
  unmapped value light grey. `pillTones` takes one more tone here, `strong`,
  for the value that has to stand out without being a judgement: a black pill.
- **A decision is the only outlined card.** The filled option is the choice.
  Before there is one, the recommended option has the heavier outline and says
  "recommended". Other callouts are grey panels: `warning` with a red bar on
  top, `ok` with a green one.
- **A label that repeats the name is not drawn.** When `eyebrow` and `text`
  are the same words, whatever the case and punctuation, the section shows
  the name alone. The model keeps both.
- **What changed is a dot, never the word.** A purple dot on a changed
  section and on its entry in the side navigation, with what changed on
  hover. A dot and a number on the band and under the title. The reader's own
  edits are an amber dot in the navigation.
- **The side navigation can be put away.** A control in its top row hides it
  and leaves a slim rail. Hidden, it comes back over the page when the pointer
  reaches the left edge, when focus enters it or when the rail is tapped, and
  leaves about 300ms after the pointer does. Escape puts it away. The choice
  is the reader's, kept in localStorage and never in the model.
- **The page states its own condition under the title:** how many parts, how
  many sections changed (a dot and the number), how many decisions are open. The last two appear only
  when there are any, and both follow the reader as changes are marked read and
  decisions are taken.

## The desk-research template

A second read-mode layout, for research and analysis pages rather than
specifications: one long page, no tabs, a sticky nav with a scroll-spy
underline, the wordmark of `model.brand` in the header when the document has
one, stat tiles, charts and a
grouped inventory table. Select it with `"template": "desk-research"` on the
model. The house (PRD) layout stays the default. Added 24 September 2026 from
the vpage-triage desk-research pages; lives in `runtime/desk.css` and the
`dk*` functions in `runtime/la-runtime.js`.

How the model maps onto it:

- **Hero:** the first `para` is the lede; a table headed `Owner` is the meta
  row; a callout titled "The needs …" is the open-items box.
- **Level-2 headings** are groups: a labelled rule on the page and one nav
  entry. **Level-3 headings** are sections, `eyebrow` over the claim, `info`
  as the section note. Neither the eyebrow nor the note ever describes the
  round — see *A heading states content, never the round*. A run of two or more **level-4 headings** in a section
  becomes a card grid.
- **Table variants** (still edited as a grid): `stats` → tiles from
  `[value, label, tone]`; `bars` → bar rows from `[label, value, note, tone]`;
  `tiers` → a numbered ladder from `[n, title, text, cost, note, tone, bar%]`;
  `donut` → a donut from `[label, value, tone]`. Tone is `ok`, `part`, `no`,
  `hot` or `mute`. A plain table gets a frozen header; a row with text only in
  its first cell is a group row; pills are read off the column name
  (`Detectable`, `Actually`, `Reversibility`, `Tier`, `Surface`, `Answers`,
  `Effort`, `In skill / code`).
- **Tag columns:** `pillCols` on a table names the columns whose cells are
  tags. Each value, split on ` · `, becomes a pill: `pillTones` maps a value
  to a status tone (`ok`, `part`, `no`, `tier`), `pillHues` maps a value to a
  hue for identity only. A value in neither is a neutral pill. Give the same
  maps to every table that shows the same tags, so a word keeps its colour.
- **Callouts:** `decision` parses `"D-1 · question. Open|Decided."` as its
  title, an `**Options:** (a) … (b) …` paragraph into chips and a
  `**Recommendation:** (a) …` paragraph into the filled chip; `warning` is the
  red-edged card; a title starting `Round` or containing `not part of` is the
  dashed round note.
- An ordered list in a section whose eyebrow starts `Recommendation` is the
  recommendation box; a list under an eyebrow starting `Source` is the footer.

Everything degrades to plain text when the reader edits a block into another
shape, so nothing here is a constraint on editing.


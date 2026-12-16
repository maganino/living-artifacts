---
type: thread
status: open
area: living-artifacts-factory
topic: runtime-reader-feedback
created: 2026-12-16
title: Reader feedback from the evaluation prep page, 16 December 2026
---

# Reader feedback from the evaluation prep page, 16 December 2026

Given by Mina on a private desk-research document, recorded as given.

**State on 16 December 2026:** items 1 and 4 are built in `dkEnhance` (`runtime/la-runtime.js`) with their styles at the end of `runtime/desk.css`, desk-research layout only. Not committed, no test added to `smoke.mjs` (driven once by hand with jsdom on the evaluation page: 17 point links, 1 folded register, expand, read rails, row removal, no script error). The side navigation these build on was already uncommitted in the working tree. Items 2 and 3 are open.

## 1. Remove a table row without opening the grid

Note on a table cell: "not needed --> drop row .. and make it always possible to drop rowas in the table (add to artefacting live)". Today a row is removed with the × in the grid editor. Asked: a remove control on the row itself, on hover, in the page. To settle when built: what happens to the cell notes of the removed row, and the journal op (an `edit` with before and after, as the grid does).

## 2. Look: some styling of a hand-written static page preferred

Mina preferred "some of the styling" of a plain static page (fonts, colours) over the desk-research look and chose to bring it into the runtime. A trial is appended to that document's own `style.css` (system font in place of Lexend, denser tables, normal-case table headers, larger status pills in green, amber, red, grey). Port it into `runtime/desk.css` once he confirms the look. The font change departs from the brand tokens: confirm with him before porting.

## 3. Shape without editing

The same shape (side panel, change marks) is wanted for artefacts that are not editable. Editable only when asked. Needs a decision on how a read-only document is built from this runtime (shell with no `db` and no editor, or `export`).

## 4. Reading aids from the in-context initiative page, as runtime features

Mina asked for the rules he gave on the in-context keywords page to hold on every artefact. Built for the desk-research layout:

- A point id in a sentence (C-11, D-3) links to the table row, decision or callout that defines it, with its title on hover. A row defines an id when its first cell is the id alone.
- A part whose title holds Decisions, Questions or Register opens folded, with a count. A link into it opens it.
- Removed the same day: three lines and a "more" control on long table cells. Mina chose full text always, no folding in tables.
- The change rail of a block is a button: clicked, it fades and the side navigation stops counting that section. Kept per reader in `localStorage` under `la-read:<docId>`, by block id and revision, so a new round brings it back.
- Still missing from his list: one rail per changed sub-block rather than per block, and the orange dot variant of the side panel.

## 5. A note box disappeared while being typed

Reported by Mina: "when adding a note when starting to write the box disappear sometimes and i have to restart". Cause found in `doSave`: a successful save called `render()`, a few seconds after the edit that caused it, and redrew the page under the next note being typed. Built: the redraw is skipped while a text field has the focus or an editor is open. Not committed. A second cause exists and is not a bug: a publish by Claude while the reader edits makes the reader's next save reload the page.

## 6. The table editor changed the table's size and place

Reported by Mina: the grid had other dimensions than the table and he had to search for where he was. Built: the click records the rendered column widths, the clicked cell and its place on screen. The grid opens with those column widths, the focus in that cell, and the page scrolled so the cell is where it was. Not committed. Checked headlessly for the kept columns and the focus, not for the scroll, which needs a real browser.

## 7. Marks on Claude's changes must show every change

Mina does not need full word marks on his own edits. He needs them on Claude's edits of the next round. Open: `mark-changes.mjs` marks nothing on a block that only lost rows or items, and the page has no list of changes with jump links at the top.

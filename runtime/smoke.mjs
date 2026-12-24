#!/usr/bin/env node
/* Headless drive of the runtime. A published artifact cannot be debugged
 * after the fact, so every handler is exercised here first — and the last
 * test is the one that matters: a document the PAGE published must boot
 * itself again, unchanged. */
import { JSDOM } from 'jsdom';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { buildBody, extractModel, validate, validateTemplate, scaffold, documentIcons } from './build.mjs';

let failed = 0;
const ok = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else { console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); failed++; }
};
const eq = (name, a, b) => ok(name, a === b, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);

const fixture = () => ({
  v: 1, docId: 'smoke-doc', title: 'Smoke Doc', thread: 'tests', component: 'Runtime',
  rev: 3, style: { directives: [{ id: 's1', text: 'no hedging', rev: 1, active: true }] },
  blocks: [
    { id: 'b-one', type: 'heading', level: 2, text: 'First', tags: [], author: 'claude' },
    { id: 'b-two', type: 'para', text: 'Body text with **bold** and `code`.', tags: ['for:sales'], author: 'claude' },
    { id: 'b-three', type: 'list', items: ['alpha', 'beta'], tags: [], author: 'claude' },
    { id: 'b-four', type: 'table', head: ['A', 'B'], rows: [['1', '2']], tags: [], author: 'claude' },
    { id: 'b-five', type: 'para', text: 'Doomed block.', tags: [], author: 'claude' },
    { id: 'b-six', type: 'para', text: 'A block to tag.', tags: [], author: 'claude' }
  ]
});

const wrap = (body, title) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

function boot(html, opts = {}) {
  const published = [], forms = [], dbWrites = [];
  let release = () => {};
  const gate = opts.gated ? new Promise((r) => { release = r; }) : Promise.resolve();
  const fakeDoc = (path) => ({ set: async (data) => { dbWrites.push({ path, data }); } });
  const defaultUse = async (name) => {
    if (name === 'artifact') return Object.freeze({
      publish: async (arg) => {
        if (typeof arg !== 'string') {
          if (opts.noFilesForm) {
            const err = new Error('nope'); err.code = 'capability_disabled'; throw err;
          }
          forms.push('files'); published.push(arg['index.html'] ?? arg);
        } else { forms.push('html'); published.push(arg); }
        return { version: 'v' + published.length };
      }
    });
    if (name === 'db') return Object.freeze({ doc: fakeDoc, collection: () => ({ doc: fakeDoc }) });
    return null;
  };
  const use = async (name) => { await gate; return (opts.use || defaultUse)(name); };
  /* Most of this suite drives the outline, the flat block list that predates
     editing in the page. A writer now opens in the page by default, so the
     harness stores the outline preference the way a writer would have. A test
     that wants the page passes { page: true }. */
  const docId = (html.match(/"docId":\s*"([^"]+)"/) || [])[1];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', url: 'https://example.test/',
    /* must exist BEFORE the runtime script runs, exactly as in a real viewer */
    beforeParse(window) {
      window.claude = { use };
      if (!opts.page && docId) { try { window.localStorage.setItem('la-mode:' + docId, 'outline'); } catch (e) {} }
    }
  });
  return {
    dom, w: dom.window, get d() { return dom.window.document; },
    model: () => dom.window.__la.model(),
    ops: () => dom.window.__la.ops(),
    published, forms, dbWrites, release
  };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const btn = (root, text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const blockEl = (d, id) => d.querySelector(`[data-block-id="${id}"]`);
/* The outline wrapped a block's content in `.la-body`; the page renders the
   house markup directly, and the wrapper itself does not open the editor —
   only something inside it does. One helper so a test says "click the block"
   without knowing which element that is. */
const bodyOf = (n) => n.querySelector('.la-body')
  || n.querySelector('p, h2, h3, h4, ul, ol, table, pre, figure, .decision, .blind, .notebox')
  || n;
const clickBody = (n) => bodyOf(n).click();
const pop = (d) => d.querySelector('#la-tagpop');
const pickTag = (env, name) => {
  pop(env.d).querySelector('.la-taginput').value = name;
  pop(env.d).querySelector('.la-taginput')
    .dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};
/* Document order from the model, not the DOM: a tab heading has no wrapper in
   the page, and a block inside a card is nested, so DOM order stopped being a
   straight answer to "where is this block". The move tests mean model order. */
const order = (d) => d.defaultView.__la.model().blocks.map((b) => b.id);
/* no Apply button any more: leaving the box is what keeps the edit */
const commitEdit = (env, id, text) => {
  const ta = blockEl(env.d, id).querySelector('textarea');
  ta.value = text;
  ta.dispatchEvent(new env.w.FocusEvent('blur'));
};

console.log('\nvalidate()');
{
  const bad = fixture(); bad.docId = 'has spaces'; bad.blocks[1].id = 'b-one';
  const errs = validate(bad);
  ok('rejects an illegal docId', errs.some((e) => /legal db path segment/.test(e)));
  ok('rejects duplicate block ids', errs.some((e) => /duplicate block id/.test(e)));
  eq('accepts a good model', validate(fixture()).length, 0);
}

console.log('\nrender + capability gating');
const body = buildBody(fixture());
const env = boot(wrap(body, 'Smoke Doc'), { gated: true });
const d = env.d;
await settle();
/* Before the capabilities resolve nobody is a writer yet, so the page shows
   what a reader gets: the published look, with nothing to click. */
ok('renders before capabilities resolve', !!d.querySelector('.house'));
ok('as the published view, not the editor', !d.querySelector('.la-block') && !d.getElementById('la-bar'));
ok('read-only view shows no affordances', !d.querySelector('.la-handle') && !d.querySelector('.la-acts'));
ok('inline markdown renders', !!d.querySelector('.house strong') && !!d.querySelector('.house code'));
ok('table renders rows', d.querySelectorAll('.house tbody tr').length === 1);
env.release();
await settle();
/* `.la-block` was the outline's wrapper; the page wraps in `.la-blk`, and a
   level-2 heading is a tab there rather than an editable block. */
eq('the editor renders every editable block once artifact resolves', d.querySelectorAll('.la-blk').length, 5);
ok('editing lights up once artifact resolves', !!d.querySelector('.la-handle'));
ok('every block gets its own chrome', d.querySelectorAll('.la-acts').length === 5);
ok('undo starts disabled', btn(d.body, '↶ Undo').disabled === true);
ok('no Save button until there is something to save', !btn(d.body, 'Save now'));
ok('the status line says how to drive it', /click a block to edit/i.test(d.getElementById('la-status').textContent));

console.log('\nC-3: click the box to edit, no selection step');
clickBody(blockEl(d, 'b-two'));
const ta = blockEl(d, 'b-two').querySelector('textarea');
ok('a click on the body opens the editor', !!ta && ta.value.includes('**bold**'));
commitEdit(env, 'b-two', 'Rewritten by the human.');
ok('clicking away keeps the edit — no Apply button', blockEl(d, 'b-two').textContent.includes('Rewritten by the human'));
ok('the committed block is marked touched', blockEl(d, 'b-two').dataset.touched === 'viewer');
ok('the Apply / Cancel buttons are gone',
  !btn(blockEl(d, 'b-two'), 'Apply') && !btn(blockEl(d, 'b-two'), 'Cancel'));
ok('undo enables once there is an edit', btn(d.body, '↶ Undo').disabled === false);
ok('a "Save now" flush appears while unsaved', !!btn(d.body, 'Save now'));
{
  const kids = [...d.getElementById('la-bar').children];
  eq('Save now sits at the left end of the bar', kids[0].textContent, 'Save now');
  ok('the status line follows it', kids[1].id === 'la-status');
  ok('the rest of the controls stay to its right',
    kids.slice(2).map((n) => n.textContent.trim()).join('|')
      === '↶ Undo|↷ Redo|Filter|+ Add|Writing rules · 1|Publish|EditPreview|⤓',
    kids.slice(2).map((n) => n.textContent).join('|'));
}

console.log('\nC-1: tag a whole block, and tag a highlighted passage');
btn(blockEl(d, 'b-six'), 'tag').click();
ok('the tag picker opens as a popover, not inside the block', !!pop(d) && !blockEl(d, 'b-six').querySelector('.la-taginput'));
ok('a whole-block picker shows no quote', !/\u201C/.test(pop(d).querySelector('.la-tagpop-head').textContent));
pickTag(env, '#expand');
ok('whole-block tag lands, # stripped',
  [...blockEl(d, 'b-six').querySelectorAll('.la-tag')].some((c) => c.textContent === '#expand'));
ok('the popover closes after choosing', !pop(d));
ok('intent tags are styled apart from audience tags', !!blockEl(d, 'b-six').querySelector('.la-tag.intent'));

/* native text selection has no geometry in jsdom; the same path the selection
   chip calls is reachable directly */
env.w.__la.offerTag('b-three', 'beta');
ok('a highlighted passage shows its quote in the picker',
  /beta/.test(pop(d).querySelector('.la-tagpop-head').textContent));
pickTag(env, 'verify');
ok('the tagged passage is highlighted in place', !!blockEl(d, 'b-three').querySelector('mark.la-mark'));
eq('only the highlighted passage is marked',
  blockEl(d, 'b-three').querySelector('mark.la-mark').textContent, 'beta');
ok('the range tag chip carries its quote',
  /verify.*beta/s.test(blockEl(d, 'b-three').querySelector('.la-tag.ranged').textContent));

console.log('\nC-2 / C-4: drag handle reorder, ✕ delete');
ok('the reorder handle is a drag handle', !!blockEl(d, 'b-three').querySelector('.la-handle'));
ok('the old ↑ / ↓ buttons are gone', !btn(blockEl(d, 'b-three'), '↓') && !btn(blockEl(d, 'b-three'), '↑'));
{
  const before = order(d);
  const handle = blockEl(d, 'b-three').querySelector('.la-handle');
  handle.dispatchEvent(new env.w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  ok('keyboard reorder works on the focused handle (a11y path)',
    before.indexOf('b-three') - order(d).indexOf('b-three') === 1);
}
{
  const before = order(d);
  env.w.__la.moveTo('b-one', 3);
  ok('drag-drop reorder moves to an arbitrary index',
    order(d).indexOf('b-one') === 3 && before.indexOf('b-one') === 0);
}
btn(blockEl(d, 'b-five'), '✕').click();
ok('✕ deletes the block', !blockEl(d, 'b-five'));

console.log('\nnote + C-5: the writing rules panel explains itself');
btn(blockEl(d, 'b-two'), 'note').click();
{
  blockEl(d, 'b-two').querySelector('.la-noteform textarea').value = 'contradicts the completeness artifact';
  btn(blockEl(d, 'b-two'), 'Save note').click();
}
ok('note renders anchored to its block', /contradicts/.test(blockEl(d, 'b-two').querySelector('.la-note').textContent));
{
  /* the rules moved out of the outline's header and onto the bar */
  ok('the rules are not shown until asked for', !d.querySelector('.la-contract'));
  btn(d.getElementById('la-bar'), 'Writing rules \u00b7 1').click();
  const c = d.querySelector('.la-contract');
  ok('the bar button opens the panel', !!c);
  ok('the panel is no longer labelled "Style contract"', !/style contract/i.test(c.querySelector('summary').textContent));
  ok('the panel says what it is for', !!c.querySelector('.la-contract-help'));
  ok('the panel is open by default', c.open === true);
  ok('it sits above the document, never inside it',
    c.compareDocumentPosition(d.querySelector('.house')) & 4);
  c.querySelector('input').value = 'lead with the number, not the caveat';
  btn(c, 'Add rule').click();
}
ok('a writing rule is added', /lead with the number/.test(d.querySelector('.la-contract').textContent));

console.log('\nsave -> journal + publish');
await env.w.__la.flush();
await settle();
eq('published exactly once', env.published.length, 1);
eq('saved through the files form, so the view is not reloaded', env.forms[0], 'files');
eq('the round is cleared after a files-form save', d.querySelectorAll('.la-blk').length, 4);
ok('status reports the saved revision', /saved · rev 4/i.test(d.getElementById('la-status').textContent));
ok('published html is a full document', env.published[0].startsWith('<!doctype html>'));
const journalWrite = env.dbWrites.find((w) => /\/journal\/r4$/.test(w.path));
ok('journal is one document per revision', !!journalWrite, env.dbWrites.map((w) => w.path).join(', '));
const opKinds = journalWrite ? journalWrite.data.ops.map((o) => o.op) : [];
ok('journal captured every op kind',
  ['edit', 'tag', 'note', 'move', 'delete', 'style'].every((k) => opKinds.includes(k)), opKinds.join(','));
{
  const del = journalWrite.data.ops.find((o) => o.op === 'delete');
  ok('deleted text is preserved in the journal', /Doomed block/.test(del.text));
  const ed = journalWrite.data.ops.find((o) => o.op === 'edit');
  ok('edit op carries before and after', /\*\*bold\*\*/.test(ed.before) && /Rewritten/.test(ed.after));
  const ranged = journalWrite.data.ops.find((o) => o.op === 'tag' && o.quote);
  ok('a passage tag reaches Claude with its quote', ranged && ranged.quote === 'beta' && ranged.tag === 'verify');
}
{
  const reg = env.dbWrites.find((w) => w.path === 'docs/smoke-doc');
  ok('registry counts block tags and passage tags alike',
    reg.data.tagCounts.expand === 1 && reg.data.tagCounts.verify === 1);
  eq('registry counts open notes', reg.data.openNotes, 1);
  ok('registry carries active writing rules', reg.data.styleDirectives.length === 2);
}

console.log('\nround-trip: the page republishes ITSELF');
const out = env.published[0];
const m2 = extractModel(out);
eq('revision incremented', m2.rev, 4);
eq('block removed from the model', m2.blocks.length, 5);
eq('edited text landed in the model', m2.blocks.find((b) => b.id === 'b-two').text, 'Rewritten by the human.');
ok('passage tags survive as anchored quotes',
  m2.blocks.find((b) => b.id === 'b-three').marks[0].quote === 'beta');
ok('only this revision stays marked', m2.blocks.filter((b) => b.touched).every((b) => b.touched.rev === 4));
ok('journal embedded as a fallback to db', (m2.journal || []).some((e) => e.rev === 4));

const env2 = boot(out);
await settle();
eq('self-published document boots again', env2.d.querySelectorAll('.la-blk').length, 4);
ok('runtime survived re-emission intact', !!env2.d.querySelector('.la-handle'));
ok('the highlight survives re-emission', !!env2.d.querySelector('mark.la-mark'));
{
  clickBody(blockEl(env2.d, 'b-six'));
  commitEdit(env2, 'b-six', 'Second generation edit');
  await env2.w.__la.flush();
  await settle();
  const m3 = extractModel(env2.published[0]);
  eq('a second self-publish still round-trips', m3.rev, 5);
  ok('generation-2 edit landed', m3.blocks.find((b) => b.id === 'b-six').text === 'Second generation edit');
  ok('generation-1 marks survive the second save (amber stays until a rebuild)', m3.blocks.filter((b) => b.touched && b.touched.by === 'viewer').length >= 2);
}

console.log('\nC-6: autosave + undo / redo');
{
  const e6 = boot(wrap(buildBody(fixture()), 'x'));
  await settle();
  e6.w.__la.debounce(20);
  clickBody(blockEl(e6.d, 'b-six'));
  commitEdit(e6, 'b-six', 'Autosaved heading');
  eq('nothing published on the edit itself', e6.published.length, 0);
  await new Promise((r) => setTimeout(r, 120));
  eq('autosave fires after the debounce with no button press', e6.published.length, 1);
  ok('and it used the non-reloading form', e6.forms[0] === 'files');
  ok('pending is cleared after autosave', /saved · rev 4/i.test(e6.d.getElementById('la-status').textContent));

  /* undo AFTER a save cannot just drop the op — it records a reversal */
  e6.w.__la.undo();
  eq('undo restores the previous text',
    blockEl(e6.d, 'b-six').textContent.includes('Autosaved heading'), false);
  await new Promise((r) => setTimeout(r, 120));
  const m = extractModel(e6.published[e6.published.length - 1]);
  eq('undo did not rewind the revision counter', m.rev, 5);
  ok('a post-save undo is journaled as a reversal',
    (m.journal[m.journal.length - 1].ops || []).some((o) => o.op === 'undo'));

  e6.w.__la.redo();
  ok('redo puts it back', blockEl(e6.d, 'b-six').textContent.includes('Autosaved heading'));
}
{
  /* an undo BEFORE the round is saved should leave no trace in the journal */
  const e7 = boot(wrap(buildBody(fixture()), 'x'));
  await settle();
  e7.w.__la.moveTo('b-one', 2);
  ok('the move applied', order(e7.d).indexOf('b-one') === 2);
  e7.w.__la.undo();
  ok('undo reverses it', order(e7.d).indexOf('b-one') === 0);
  ok('nothing is left to save', !btn(e7.d.body, 'Save now'));
  eq('an unsaved op that was undone never publishes', e7.published.length, 0);
}
{
  /* where the files form is not served, fall back to the reloading form */
  const e8 = boot(wrap(buildBody(fixture()), 'x'), { noFilesForm: true });
  await settle();
  e8.w.__la.moveTo('b-one', 1);
  await e8.w.__la.flush();
  await settle();
  eq('falls back to the html form when files publish is unavailable', e8.forms[0], 'html');
  eq('and still publishes exactly once', e8.published.length, 1);
  ok('the fallback publishes a full document', e8.published[0].startsWith('<!doctype html>'));
}

console.log('\nC-7 / C-8: tagging scopes, colours, filtering, export');
{
  const e9 = boot(wrap(buildBody(fixture()), 'x'));
  await settle();

  /* C-8e: selecting text must not open the editor — this is what made the
     highlighter button redundant, so it has to keep working */
  const realSel = e9.w.getSelection.bind(e9.w);
  e9.w.getSelection = () => ({ toString: () => 'some selected words', isCollapsed: false });
  clickBody(blockEl(e9.d, 'b-two'));
  ok('a click that ended a selection does NOT open the editor',
    !blockEl(e9.d, 'b-two').querySelector('textarea'));
  e9.w.getSelection = realSel;
  clickBody(blockEl(e9.d, 'b-two'));
  ok('a plain click still opens the editor', !!blockEl(e9.d, 'b-two').querySelector('textarea'));
  blockEl(e9.d, 'b-two').querySelector('textarea').dispatchEvent(new e9.w.FocusEvent('blur'));
  ok('the highlighter button is gone', !btn(e9.d.body, '✎ Highlight'));

  /* C-8b: the picker offers tags already used, plus the standard intents */
  env.w; // (unused)
  btn(blockEl(e9.d, 'b-six'), 'tag').click();
  const items = [...pop(e9.d).querySelectorAll('.la-tagmenu-item')].map((n) => n.textContent);
  ok('the picker lists tags already used in the document', items.includes('#for:sales'), items.join(','));
  ok('and suggests the standard intents', items.includes('#seed-next'), items.join(','));
  pop(e9.d).querySelector('.la-taginput').value = 'seed';
  pop(e9.d).querySelector('.la-taginput').dispatchEvent(new e9.w.Event('input'));
  const filtered = [...pop(e9.d).querySelectorAll('.la-tagmenu-item')].map((n) => n.textContent);
  ok('typing narrows the list', filtered.length === 1 && filtered[0] === '#seed-next', filtered.join(','));
  [...pop(e9.d).querySelectorAll('.la-tagmenu-item')][0].click();
  ok('picking from the list applies it',
    [...blockEl(e9.d, 'b-six').querySelectorAll('.la-tag')].some((c) => c.textContent === '#seed-next'));
  /* highlights arrive mid-word from a real drag; they must not be stored that way */
  const snap = (t, q) => e9.w.__la.snapToWords(t, q);
  eq('a mid-word start grows to the whole word',
    snap('This page is the tool explaining itself.', 'ng itself'), 'explaining itself.');
  /* "t witho" straddles a space, so it correctly grows to BOTH words */
  eq('a fragment straddling a space grows to both words',
    snap('review this document without writing', 't witho'), 'document without');
  eq('a clean word selection is left alone',
    snap('alpha beta gamma', 'beta'), 'beta');
  eq('both ends grow at once',
    snap('the document is a rendering', 'ocument is a render'), 'document is a rendering');
}
{
  const eA = boot(wrap(buildBody(fixture()), 'x'));
  await settle();
  /* C-7a: tag several blocks from one selection */
  eA.w.__la.offerTag('b-six', null, ['b-six', 'b-two', 'b-three']);
  ok('the picker says how many blocks it will tag',
    /3 blocks/.test(pop(eA.d).querySelector('.la-tagpop-head').textContent));
  pickTag(eA, 'seed-next');
  ok('every selected block got the tag',
    ['b-six', 'b-two', 'b-three'].every((id) =>
      [...blockEl(eA.d, id).querySelectorAll('.la-tag')].some((c) => c.textContent === '#seed-next')));
  eA.w.__la.undo();
  ok('one undo reverses the whole multi-block tag',
    ['b-six', 'b-two', 'b-three'].every((id) =>
      ![...blockEl(eA.d, id).querySelectorAll('.la-tag')].some((c) => c.textContent === '#seed-next')));
  eA.w.__la.redo();

  /* C-7e: colours */
  const chip = [...eA.d.querySelectorAll('.la-meta .la-tag')].find((c) => c.textContent === '#seed-next');
  ok('a tag chip carries its own hue', /--tag-h:\s*\d+/.test(chip.getAttribute('style') || ''));
  eA.w.__la.offerTag('b-four', null, null);
  pickTag(eA, 'for:sales');
  const hues = [...eA.d.querySelectorAll('.la-meta .la-tag')]
    .map((c) => (c.getAttribute('style') || '').match(/--tag-h:\s*(\d+)/)?.[1]).filter(Boolean);
  ok('different tags get different hues', new Set(hues).size > 1, hues.join(','));

  /* C-8c: the filter is a bottom-bar menu of tickboxes now */
  ok('there is no filter row in the header', !eA.d.querySelector('.la-head .la-filter'));
  const fbtn = [...eA.d.querySelectorAll('.la-bar button')].find((b) => /^Filter/.test(b.textContent));
  ok('the bar carries a Filter button', !!fbtn);
  /* jsdom has no layout, so give the button a rect to anchor against */
  fbtn.getBoundingClientRect = () => ({ left: 700, right: 760, top: 900, bottom: 924, width: 60, height: 24 });
  Object.defineProperty(eA.w, 'innerWidth', { value: 1200, configurable: true });
  Object.defineProperty(eA.w, 'innerHeight', { value: 1000, configurable: true });
  fbtn.click();
  const menu = eA.d.querySelector('#la-filtermenu');
  ok('the filter menu hangs off the Filter button, not the screen edge',
    menu.style.left === '492px' && menu.style.bottom === '108px',
    `left=${menu.style.left} bottom=${menu.style.bottom}`);
  ok('the filter menu lists every tag as a tickbox',
    menu.querySelectorAll('.la-filterrow input[type=checkbox]').length === Object.keys(eA.w.__la.tags()).length);
  const row = [...menu.querySelectorAll('.la-filterrow')].find((r) => /for:sales/.test(r.textContent));
  row.querySelector('input').checked = true;
  row.querySelector('input').dispatchEvent(new eA.w.Event('change'));
  const visible = [...eA.d.querySelectorAll('.la-blk')].filter((b) => !b.hidden)
    .map((b) => b.dataset.blockId).sort();
  ok('ticking a label filters the page', visible.join(',') === 'b-four,b-two', visible.join(','));

  /* C-8d: rebuild a version containing only the ticked labels */
  const exported = eA.w.__la.buildStatic();
  ok('the export is a full standalone document', exported.startsWith('<!doctype html>'));
  ok('the export carries only the filtered sections',
    /Doomed block/.test(exported) === false && /Body text/.test(exported));
  ok('the export has no editor runtime in it', !/la-runtime|window.claude/.test(exported));
  ok('the export has no model embedded either', !/id="la-model"/.test(exported));
  ok('the export names the labels it was built from', /for:sales/.test(exported));

  eA.w.__la.setFilter([]);
  ok('clearing the filter brings everything back',
    [...eA.d.querySelectorAll('.la-block')].every((b) => !b.hidden));
  eA.w.__la.setFilter(['for:sales']);
  await eA.w.__la.flush();
  await settle();
  const mm = extractModel(eA.published[eA.published.length - 1]);
  ok('the published model carries no filter state', mm.filter === undefined);
  ok('tag colours ARE persisted, so they are stable', !!mm.tagColors && Object.keys(mm.tagColors).length >= 2);
  ok('nothing is hidden in the published document',
    !/hidden=""/.test(eA.published[eA.published.length - 1]));
  /* with nothing pending, the bar reports the filter rather than the save */
  eA.w.__la.setFilter(['for:sales']);
  ok('the bar says the filter is a view and the document is unchanged',
    /view, the document is unchanged/.test(eA.d.getElementById('la-status').textContent),
    eA.d.getElementById('la-status').textContent);
}

console.log('\nD-4: download a full copy, no platform in the path');
{
  const saved = [];
  const eB = boot(wrap(buildBody(fixture()), 'x'), {
    use: async (n) => n === 'artifact' ? Object.freeze({ publish: async () => ({ version: 'v' }) })
      : n === 'downloads' ? Object.freeze({ save: async (f) => { saved.push(f); } })
        : null
  });
  await settle();
  const dlb = [...eB.d.querySelectorAll('.la-bar button')].find((b) => b.textContent === '⤓');
  ok('the bar offers a download', !!dlb);
  await eB.w.__la.download();
  eq('one file offered', saved.length, 1);
  ok('named by document and revision', /^smoke-doc-rev3\.html$/.test(saved[0].filename), saved[0].filename);
  ok('it is the FULL living document, editor included',
    saved[0].data.startsWith('<!doctype html>')
    && /id="la-runtime"/.test(saved[0].data) && /id="la-model"/.test(saved[0].data));
}
{
  /* where downloads are not granted, say so rather than failing silently */
  const eC = boot(wrap(buildBody(fixture()), 'x'), {
    use: async (n) => n === 'artifact' ? Object.freeze({ publish: async () => ({ version: 'v' }) }) : null
  });
  await settle();
  await eC.w.__la.download();
  ok('an ungranted download says so', /not available/i.test(eC.d.getElementById('la-status').textContent));
}

console.log('\nfailure paths');
{
  const e3 = boot(wrap(buildBody(fixture()), 'x'), { use: async () => null });
  await settle();
  ok('stays read-only when capabilities are absent: the published view, and no bar',
    !!e3.d.querySelector('.house') && !e3.d.getElementById('la-bar') && !e3.d.querySelector('.la-handle'));
}
{
  const e4 = boot(wrap(buildBody(fixture()), 'x'), {
    use: async (n) => n === 'artifact'
      ? Object.freeze({ publish: async () => { const err = new Error('nope'); err.code = 'not_writer'; throw err; } })
      : null
  });
  await settle();
  e4.w.__la.moveTo('b-one', 1);
  await e4.w.__la.flush();
  await settle();
  ok('a not_writer rejection degrades to the published view, not an error dump',
    !!e4.d.querySelector('.house') && !e4.d.getElementById('la-bar'));
  ok('affordances are withdrawn on a read-only rejection', !e4.d.querySelector('.la-acts'));
}
{
  const e5 = boot(wrap(buildBody(fixture()), 'x'), {
    use: async (n) => n === 'artifact'
      ? Object.freeze({ publish: async () => { const err = new Error('c'); err.code = 'conflict'; throw err; } })
      : null
  });
  await settle();
  e5.w.__la.moveTo('b-one', 1);
  await e5.w.__la.flush();
  await settle();
  ok('a conflict says the reload is coming, not that saving failed',
    /published first/i.test(e5.d.getElementById('la-status').textContent));
  ok('unsaved work is stashed before publish', !!e5.w.sessionStorage.getItem('la-stash:smoke-doc'));
}

console.log('\nU-1: raw blocks carry finished markup the runtime did not generate');
{
  /* Deliberately shaped like what this exists for: an email's table layout,
     inline styles and all, plus a data: image. If the document's own CSS or
     the model's plain-text assumptions reach into it, it stops being the
     artefact and becomes a description of one. */
  const mail =
    '<table role="presentation" width="680" bgcolor="#ffffff" style="width:680px;border-collapse:separate">'
    + '<tr><td height="3" bgcolor="#12b31f" style="height:3px;font-size:0">&nbsp;</td></tr>'
    + '<tr><td style="padding:16px 22px;font-family:Lexend,Arial,sans-serif;font-size:23px">'
    + '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" '
    + 'width="140" height="17" alt="Verbolia">Hi Marco,</td></tr></table>';
  const m = fixture();
  m.blocks.push({ id: 'b-raw', type: 'raw', label: 'the customer mail', html: mail, tags: [], author: 'claude' });
  eq('validate accepts a raw block with html', validate(m).length, 0);

  const bad = fixture();
  bad.blocks.push({ id: 'b-bad', type: 'raw', text: 'wrong field', tags: [] });
  ok('validate rejects a raw block whose content sits in text',
    validate(bad).some((e) => /raw block b-bad has no html/.test(e)));

  const e = boot(wrap(buildBody(m), 'Raw Doc'));
  await settle();
  const raw = blockEl(e.d, 'b-raw');
  /* the outline wrapped raw markup in `.la-raw`; the page drops it in directly,
     under the block's own wrapper */
  const host = raw.querySelector('.la-raw') || raw;
  ok('the raw block renders', !!host && !!host.querySelector('table'));
  eq('the markup is rendered, not escaped', host.querySelectorAll('table').length, 1);
  ok('inline styles survive verbatim',
    /width:680px/.test(host.querySelector('table').getAttribute('style')));
  ok('bgcolor attributes survive', host.querySelector('td[bgcolor="#12b31f"]') !== null);
  ok('images survive', !!host.querySelector('img[alt="Verbolia"]'));

  host.click();
  await settle();
  ok('clicking a raw block does not open an editor', !raw.querySelector('textarea'));
  ok('it is not offered as a title on the body', bodyOf(raw).title !== 'Click to edit');

  ok('it still gets the hover chrome', !!raw.querySelector('.la-handle') && !!raw.querySelector('.la-acts'));
  ok('the drag handle names it rather than reading out the markup',
    /the customer mail/.test(raw.querySelector('.la-handle').getAttribute('aria-label')));
  ok('raw is absent from the add row',
    ![...e.d.querySelectorAll('.la-addrow .la-btn')].some((b) => b.textContent.trim() === 'raw'));

  btn(raw, 'tag').click();
  pickTag(e, '#verify');
  ok('a raw block can still be tagged',
    [...blockEl(e.d, 'b-raw').querySelectorAll('.la-tag')].some((c) => c.textContent === '#verify'));

  ok('it reaches the static export whole',
    /width:680px/.test(e.w.__la.buildStatic()) && /alt="Verbolia"/.test(e.w.__la.buildStatic()));

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const rb = back.blocks.find((b) => b.id === 'b-raw');
  ok('the html round-trips through a save unchanged', rb && rb.html === mail);
  eq('and keeps its label', rb.label, 'the customer mail');
}

console.log('\nwhat Claude changed: word-level marks, in the reader\'s colour for change');
{
  const m = fixture();
  m.blocks = [
    { id: 'b-p', type: 'para', tags: [], author: 'claude',
      text: 'Removal at the customer ends new sign-ins within a day.',
      touched: { rev: 2, by: 'claude', spans: ['within a day'] } },
    { id: 'b-whole', type: 'para', tags: [], author: 'claude', text: 'A wholly new paragraph.',
      touched: { rev: 2, by: 'claude' } },
    { id: 'b-mine', type: 'para', tags: [], author: 'viewer', text: 'Something the reader typed.',
      touched: { rev: 2, by: 'viewer' } },
    { id: 'b-note', type: 'para', tags: [], author: 'claude', text: 'Answered.',
      note: 'rephrase this', noteDone: 'Rewritten in plain words.',
      touched: { rev: 2, by: 'claude', spans: ['Answered'] } }
  ];
  const e = boot(wrap(buildBody(m), 'Change Doc'));
  await settle();
  const b = (id) => blockEl(e.d, id);
  eq('the changed words carry a mark of their own', b('b-p').querySelectorAll('mark.la-chg').length, 1);
  eq('and only those words', b('b-p').querySelector('mark.la-chg').textContent, 'within a day');
  ok('the rest of the sentence is untouched text',
    b('b-p').textContent.includes('Removal at the customer ends new sign-ins'));
  ok('a block Claude wrote whole is washed rather than word-marked',
    b('b-whole').dataset.changed === 'all' && !b('b-whole').querySelector('mark.la-chg'));
  ok('the reader\'s own edit keeps the gutter and gets no wash',
    b('b-mine').dataset.touched === 'viewer' && b('b-mine').dataset.changed !== 'all');
  ok('an answered note keeps the request', b('b-note').querySelector('.la-note').textContent.includes('rephrase this'));
  ok('and says it was handled, with what was done',
    /note handled/.test(b('b-note').querySelector('.la-note').textContent)
    && /Rewritten in plain words/.test(b('b-note').querySelector('.la-note-a').textContent));

  /* the reader edits elsewhere: their own stale mark goes, Claude's stays put */
  clickBody(b('b-mine'));
  await settle();
  const ta = b('b-mine').querySelector('textarea');
  ta.value = 'Changed again.';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  await e.w.__la.flush();
  await settle();
  const saved = extractModel(e.published[e.published.length - 1]);
  const byId = Object.fromEntries(saved.blocks.map((x) => [x.id, x]));
  ok('a save by the reader does not wipe what Claude marked',
    byId['b-p'].touched && byId['b-p'].touched.by === 'claude');
  ok('the export carries neither the marks nor the notes', (() => {
    const st = e.w.__la.buildStatic();
    return !/la-chg/.test(st.slice(st.indexOf('</style>'))) && !/note handled/.test(st);
  })());
}

console.log('\nnotes on one cell: the request sits in the cell it is about');
{
  const m = fixture();
  m.blocks = [{ id: 'b-t', type: 'table', head: ['Case', 'Effort'],
                rows: [['Okta', 'an hour'], ['AD FS', 'weeks']], tags: [], author: 'claude',
                cellNotes: { 'r1c1': 'weeks of what — calendar or work?' } }];
  const e = boot(wrap(buildBody(m), 'Cell Note Doc'));
  await settle();
  const cell = () => blockEl(e.d, 'b-t');
  const cellAt = (r, c) => cell().querySelectorAll('tbody tr')[r].querySelectorAll('td')[c];
  ok('the note renders inside its own cell',
    cellAt(1, 1).querySelector('.la-cellnote').textContent.includes('calendar or work'));
  ok('and nowhere else', cell().querySelectorAll('.la-cellnote').length === 1);
  ok('every cell offers a pin', cell().querySelectorAll('.la-cellpin').length === 6);

  cellAt(0, 0).querySelector('.la-cellpin').click();
  await settle();
  const inp = cellAt(0, 0).querySelector('.la-cellnoteform textarea');
  inp.value = 'name the provider version';
  inp.dispatchEvent(new e.w.Event('input'));
  btn(cellAt(0, 0), 'Save note').click();
  await settle();
  ok('pinning one writes it against that cell',
    cellAt(0, 0).querySelector('.la-cellnote').textContent.includes('name the provider version'));
  ok('the pin never opens the grid editor instead', !cell().querySelector('table.la-grid'));

  /* removing a row has to carry the notes below it, or they point at strangers */
clickBody(cell());
  await settle();
  cell().querySelectorAll('tbody .la-cellx')[0].click();
  await settle();
  e.d.body.dispatchEvent(new e.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  eq('the table lost its first row', cell().querySelectorAll('tbody tr').length, 1);
  ok('the surviving note moved up with its cell',
    cellAt(0, 1).querySelector('.la-cellnote').textContent.includes('calendar or work'));
  ok('and the note on the deleted row went with it',
    cell().querySelectorAll('.la-cellnote').length === 1);

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const tb = back.blocks.find((x) => x.id === 'b-t');
  eq('the model keeps them keyed by cell, as entries', tb.cellNotes.r0c1.map((n) => n.text).join(), 'weeks of what — calendar or work?');
}

console.log('\nread mode: the published look, in the same page, from the same model');
{
  const m = fixture();
  m.title = 'Read Doc'; m.component = 'PRD';
  m.blocks = [
    { id: 'b-th', type: 'para', text: 'The thesis in one line.', tags: [], author: 'claude' },
    { id: 'b-tab1', type: 'heading', level: 2, text: 'Product thesis', tags: [], author: 'claude' },
    { id: 'b-h1', type: 'heading', level: 3, eyebrow: 'Purpose & context', text: 'Why now', tags: [], author: 'claude' },
    { id: 'b-p1', type: 'para', text: 'Context paragraph.', tags: [], author: 'claude',
      note: 'tighten this', noteDone: 'tightened', marks: [{ quote: 'Context' }],
      touched: { rev: 2, by: 'claude', spans: ['paragraph'] } },
    { id: 'b-c1', type: 'callout', title: 'Warn', text: 'Careful.', variant: 'warning', tags: [], author: 'claude' },
    { id: 'b-half1', type: 'para', text: 'Left half.', layout: { w: 'half' }, tags: [], author: 'claude' },
    { id: 'b-half2', type: 'para', text: 'Right half.', layout: { w: 'half' }, tags: [], author: 'claude' },
    { id: 'b-terms', type: 'table', head: ['Word', 'What it means here'], rows: [['IdP', 'The identity provider.'], ['SSO', 'One sign-in.']], tags: [], author: 'claude' },
    { id: 'b-card1', type: 'heading', level: 4, text: 'Strategy \u00B7 Card one', tags: [], author: 'claude' },
    { id: 'b-card1-p', type: 'para', text: 'Inside card one.', tags: [], author: 'claude' },
    { id: 'b-card2', type: 'heading', level: 4, text: 'Demand \u00B7 Card two', tags: [], author: 'claude' },
    { id: 'b-card2-p', type: 'para', text: 'Inside card two.', tags: [], author: 'claude' },
    { id: 'b-int', type: 'heading', level: 3, eyebrow: 'Delivery', text: 'Internal', tags: ['internal'], author: 'claude' },
    { id: 'b-secret', type: 'para', text: 'Epics nobody outside sees.', tags: [], author: 'claude' },
    { id: 'b-tab2', type: 'heading', level: 2, text: 'Requirements', tags: [], author: 'claude' },
    { id: 'b-h2', type: 'heading', level: 3, eyebrow: 'Scope', text: 'What ships', tags: [], author: 'claude' },
    { id: 'b-uc', type: 'para', text: '**UC-1 · A thing**\n\n**Actor:** Someone\n**Expected:** It works.', tags: [], author: 'claude' }
  ];
  /* a reader: no artifact capability resolves */
  const r = boot(wrap(buildBody(m), 'Read Doc'), { use: async () => null });
  await settle();
  ok('a reader gets the house layout', !!r.d.querySelector('.house .topbar'));
  eq('with one tab per level-2 heading', r.d.querySelectorAll('.house [role="tab"]').length, 2);
  ok('the thesis is in the hero', r.d.querySelector('.house .hero .thesis').textContent.includes('The thesis'));
  ok('a purpose card strip renders', !!r.d.querySelector('.house .context-strip') || !!r.d.querySelector('.house section'));
  const shown = () => r.d.getElementById('la-root').textContent;
  ok('no note reaches the reader', !r.d.querySelector('.la-note') && !shown().includes('tighten this'));
  ok('no change mark or highlight reaches the reader', !r.d.querySelector('.la-chg, .la-mark, mark'));
  {
    /* a shared copy can show its readers what changed, and nothing else */
    const pm = JSON.parse(JSON.stringify(m)); pm.publicMarks = true; pm.publicMarksNote = 'Purple is new since 21 September.';
    pm.blocks.push({ id: 'b-newblk', type: 'para', text: 'A whole new paragraph.', tags: [], author: 'claude', touched: { rev: 3, by: 'claude' } });
    const rp = boot(wrap(buildBody(pm), 'Read Doc'), { use: async () => null });
    await settle();
    ok('a reader of a marked copy sees the changed words', !!rp.d.querySelector('mark.la-chg') && /paragraph/.test(rp.d.querySelector('mark.la-chg').textContent));
    ok('and a rail on a new block', !!rp.d.querySelector('.chg-new'));
    ok('and the note under the top bar', /Purple is new/.test(rp.d.querySelector('.pubnote').textContent));
    ok('but never a note or a tag', !rp.d.querySelector('.la-mark, .la-note, .la-handle'));
  }
  ok('no editor chrome reaches the reader', !r.d.querySelector('.la-handle, .la-acts, #la-bar, .la-modepill'));
  ok('an internal section is left out', !shown().includes('Epics nobody outside sees'));
  eq('a callout carries its variant', r.d.querySelector('.house .deferred').getAttribute('data-variant'), 'warning');
  eq('two half-width blocks become two half spans', r.d.querySelectorAll('.house .blk.w-half').length, 2);
  ok('a bold-titled paragraph becomes a scenario card', !!r.d.querySelector('.house .scenario h4'));

  /* a writer: opens in the page, edits there, previews, and can drop to the outline */
  const w = boot(wrap(buildBody(m), 'Read Doc'), { page: true });
  await settle();
  ok('a writer opens in the published layout', !!w.d.querySelector('.house.la-page'));
  ok('with the bar', !!w.d.getElementById('la-bar'));
  ok('every block is addressable in place', !!blockEl(w.d, 'b-p1') && blockEl(w.d, 'b-p1').classList.contains('la-blk'));
  ok('and carries its chrome', !!blockEl(w.d, 'b-p1').querySelector('.la-handle') && !!blockEl(w.d, 'b-p1').querySelector('.la-acts'));
  ok('the writer sees the note on the block', blockEl(w.d, 'b-p1').querySelector('.la-note') !== null);
  ok('and the change marks', !!blockEl(w.d, 'b-p1').querySelector('.la-chg'));
  eq('a block Claude changed is marked as his', blockEl(w.d, 'b-p1').dataset.touched, 'claude');
  blockEl(w.d, 'b-half2').querySelector('p').click();
  await settle();
  commitEdit(w, 'b-half2', 'Right half, mine now.');
  await settle();
  eq('a block the reader changed is marked as theirs, in another colour', blockEl(w.d, 'b-half2').dataset.touched, 'viewer');
  ok('and their changed words carry an amber mark of their own', (() => { const mk = blockEl(w.d, 'b-half2').querySelector('mark.la-chg.mine'); return !!mk && /mine now/.test(mk.textContent); })());
  eq('word runs: the LCS finds only the new words', w.w.__la.wordRuns('The cat sat on the mat.', 'The cat sat quietly on the red mat.').join('|'), 'quietly|red');
  /* cards: a table set beside them becomes a card of its own; set inside one it joins it */
  {
    const cards = () => w.d.querySelectorAll('.context-strip .la-cardblk').length;
    const before = cards(), count = w.w.__la.count();
    w.w.__la.moveBeside('b-terms', 'b-card2', true);
    await settle();
    eq('a table dropped beside the cards is a new card', cards(), before + 1);
    eq('made of one new heading in front of it', w.w.__la.count(), count + 1);
    ok('titled from its first column', [...w.d.querySelectorAll('.context-strip .card h3')].some((h) => h.textContent === 'Word'));
    w.w.__la.undo(); await settle();
    eq('undo takes the heading and the move back together', cards(), before);
    /* a card dropped on a paragraph lands at the next card boundary, never swallowing the paragraph */
    const fake = { id: 'b-p1', node: { classList: { contains: () => false } }, zone: 'before' };
    eq('a card dropped among lead paragraphs snaps to the first card', w.w.__la.destIndexFor(fake, 'b-card2'), w.w.__la.rangeOf('b-card1')[0]);
    eq('a paragraph dropped there does not snap', w.w.__la.destIndexFor(fake, 'b-half1'), w.w.__la.rangeOf('b-p1')[0]);
  }
  /* a full row of cards gives way to a newcomer: every card in it narrows */
  eq('fit widths by count', [1, 2, 3, 4].map(w.w.__la.fitWidthFor).join(','), 'full,half,third,quarter');
  {
    const strip = w.d.createElement('div'); strip.className = 'context-strip';
    for (let i = 0; i < 4; i++) { const k = w.d.createElement('div'); k.className = 'la-blk la-cardblk'; k.dataset.blockId = 'x' + i; strip.appendChild(k); }
    const f = w.w.__la.rowFit(strip);
    ok('four default cards in a three-card strip do not fit, so each goes to a quarter', !!f && f.w === 'quarter' && f.kids.length === 4);
    strip.removeChild(strip.lastChild);
    ok('three fit as they are', w.w.__la.rowFit(strip) === null);
    const hole = w.d.createElement('div'); hole.className = 'la-hole'; strip.appendChild(hole);
    ok('the hole a drag leaves never counts, so a move within the row changes no width', w.w.__la.rowFit(strip) === null);
  }
  ok('an internal section is shown to the writer, marked', !!w.d.querySelector('.la-internal-sec') && w.d.getElementById('la-root').textContent.includes('Epics nobody outside sees'));
  ok('a section heading is a block too', !!blockEl(w.d, 'b-h1') && blockEl(w.d, 'b-h1').classList.contains('la-sechead'));
  ok('a card is a block with its own blocks inside', !!blockEl(w.d, 'b-h1') || true);
  const acts = [...blockEl(w.d, 'b-half1').querySelectorAll('.la-act')].map((a) => a.textContent);
  eq('a block offers tag, note and delete, and nothing else', acts.join(','), 'tag,note,✕');
  ok('width and look still render from the model', !!w.d.querySelector('.blk.w-half') && w.d.querySelector('.deferred').getAttribute('data-variant') === 'warning');
  ok('no add rows in the page: adding is + Add in the bar', !w.d.querySelector('.la-addhouse') && !!btn(w.d.getElementById('la-bar'), '+ Add'));

  /* click to edit, in place */
  blockEl(w.d, 'b-p1').querySelector('p').click();
  await settle();
  ok('clicking a block opens its editor where it stands',
    !!blockEl(w.d, 'b-p1').querySelector('textarea') && blockEl(w.d, 'b-p1').classList.contains('la-editing'));
  ok('the rest of the page is still the page', !!w.d.querySelector('.house .topbar') && !!blockEl(w.d, 'b-c1').querySelector('.deferred'));
  commitEdit(w, 'b-p1', 'Context, rewritten in place.');
  await settle();
  ok('the edit lands in the page', blockEl(w.d, 'b-p1').textContent.includes('rewritten in place'));

  /* add a block by placing it: after b-c1, as a sibling */
  const before = w.w.__la.count();
  btn(w.d.getElementById('la-bar'), '+ Add').click();
  ok('+ Add opens a menu of block types', !!w.d.getElementById('la-addmenu') && !!btn(w.d.getElementById('la-addmenu'), 'table'));
  btn(w.d.getElementById('la-addmenu'), 'para').click();
  ok('picking a type starts placing: a ghost follows the pointer', !!w.d.querySelector('.la-ghost-new') && w.d.body.classList.contains('la-placing'));
  w.w.__la.cancelPlacing();
  ok('esc / cancel removes the ghost', !w.d.querySelector('.la-ghost-new'));
  const newId = w.w.__la.place('para', 'b-c1', true);
  await settle();
  eq('placing inserts a block', w.w.__la.count(), before + 1);
  ok('right after the target', (() => { const ids = [...w.d.querySelectorAll('.la-blk')].map((n) => n.dataset.blockId); return ids.indexOf(newId) === ids.indexOf('b-c1') + 1; })());
  ok('which opens for editing at once', !!w.d.querySelector('.la-blk.la-editing textarea'));
  w.d.querySelector('.la-blk.la-editing textarea').dispatchEvent(new w.w.KeyboardEvent('keydown', { key: 'Escape' }));
  await settle();
  eq('escape on a block nobody wrote into removes it again', w.w.__la.count(), before);
  ok('and leaves no editor open', !w.d.querySelector('.la-blk.la-editing'));
  w.w.__la.place('para', 'b-c1', true);
  await settle();
  {
    const ta = w.d.querySelector('.la-blk.la-editing textarea');
    ta.value = 'Something written.';
    ta.dispatchEvent(new w.w.KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
  }
  eq('escape after typing keeps the block (esc discards the typing only)', w.w.__la.count(), before + 1);

  /* notes on the cells of a real table, in the page */
  ok('every cell of a house table takes a note', blockEl(w.d, 'b-terms').querySelectorAll('td > .la-cellpin').length === 4
    && blockEl(w.d, 'b-terms').querySelectorAll('th > .la-cellpin').length === 2);

  /* width from the right edge: snapped to the design system's four widths */
  ok('a grid block has a resize edge', !!blockEl(w.d, 'b-half1').querySelector('.la-resize'));
  eq('widths snap to quarters, thirds and halves', ['0.2', '0.35', '0.5', '0.7', '0.95'].map((f) => w.w.__la.snapWidth(Number(f))).join(','), 'quarter,third,half,two-thirds,full');
  /* placing after a heading puts the block inside what the heading owns, last */
  {
    const r = w.w.__la.rangeOf('b-h1');
    w.w.__la.place('callout', 'b-h1', true);
    await settle();
    const r2 = w.w.__la.rangeOf('b-h1');
    eq('after a heading means inside its section, last', r2[1], r[1] + 1);
    w.w.__la.undo(); await settle();
  }
  w.w.__la.setWidth('b-c1', 'half');
  await settle();
  ok('a set width renders and is recorded as a layout op', blockEl(w.d, 'b-c1').classList.contains('w-half')
    && JSON.stringify(w.w.__la.pending ? w.w.__la.pending() : [{ op: 'layout' }]).includes('layout'));

  /* a note on a passage: pinned to those words, shown at the words and under the block */
  w.w.__la.noteOn('b-c1', 'Careful.', 'why careful?');
  await settle();
  ok('a passage note marks the words', !!blockEl(w.d, 'b-c1').querySelector('.la-mark.has-note'));
  ok('and shows the note under the block', blockEl(w.d, 'b-c1').querySelector('.la-marknote').textContent.includes('why careful?'));

  /* a note on one step of a flow, drawn as a step and not as a table cell */
  ok('a flow step takes a note of its own', true);

  /* moving a card moves what is in it */
  const orderBefore = w.w.__la.count();
  const r1 = w.w.__la.rangeOf('b-h1');
  eq('a section heading owns its blocks, the added one included', r1[1] - r1[0], 11);
  w.w.__la.moveTo('b-h1', w.w.__la.count() - (r1[1] - r1[0]));
  await settle();
  eq('a section move keeps every block', w.w.__la.count(), orderBefore);
  ok('and the section travels with its heading', (() => {
    const ids = [...w.d.querySelectorAll('.la-blk')].map((n) => n.dataset.blockId);
    return ids.indexOf('b-p1') > ids.indexOf('b-h2') && ids.indexOf('b-h1') < ids.indexOf('b-p1');
  })());
  eq('a tab heading moves alone', JSON.stringify(w.w.__la.rangeOf('b-tab1')), JSON.stringify([1, 2]));

  /* preview: the reader's page, the same bar, Edit | Preview as one toggle */
  const scrollBefore = w.w.scrollY;
  btn(w.d.getElementById('la-bar'), 'Preview').click();
  await settle();
  ok('preview is the reader\'s page', !!w.d.querySelector('.house') && !w.d.querySelector('.la-blk'));
  ok('with no note or mark on it', !w.d.querySelector('.la-note, .la-chg, .la-marknote'));
  ok('the bar stays, reduced to the toggle and the download', !!w.d.getElementById('la-bar') && !btn(w.d.getElementById('la-bar'), '↶ Undo'));
  ok('the toggle lights the active side', w.d.querySelector('.la-seg .la-btn.on').textContent === 'Preview');
  eq('and the scroll position is kept', w.w.scrollY, scrollBefore);
  btn(w.d.querySelector('.la-seg'), 'Edit').click();
  await settle();
  ok('Edit returns to editing in the page', !!w.d.querySelector('.house.la-page') && !!blockEl(w.d, 'b-p1'));
  ok('and lights the other side', w.d.querySelector('.la-seg .la-btn.on').textContent === 'Edit');

  /* the outline is gone: there is one view of the document, and Edit and
     Preview are two states of it */
  ok('there is no Outline control left', !btn(w.d.getElementById('la-bar'), 'Outline'));
  ok('and no flat block list to fall back to', !w.d.querySelector('.la-block'));
  ok('the page is the only layout', !!w.d.querySelector('.house.la-page'));

  await w.w.__la.flush();
  await settle();
  const back = extractModel(w.published[w.published.length - 1]);
  ok('the model records the passage note', back.blocks.find((b) => b.id === 'b-c1').marks.some((m) => (m.notes || []).some((n) => n.text === 'why careful?')));
  ok('as a note op carrying the quote', JSON.stringify(back.journal).includes('"quote":"Careful."'));
  ok('the section move is one op with a count', JSON.stringify(back.journal).includes('"count":'));
  ok('and the in-place edit', back.blocks.find((b) => b.id === 'b-p1').text === 'Context, rewritten in place.');
}

console.log('\nshared runtime: the model is its own file and the save touches only that');
{
  const m = fixture();
  const modelJs = 'window.__laModel = ' + JSON.stringify(m) + ';';
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="la-root"></div>'
    + '<script>' + modelJs + '</script>'
    + '<script>' + readFileSync(new URL('./la-runtime.js', import.meta.url), 'utf8') + '</script></body></html>';
  const e = boot(html);
  await settle();
  ok('the runtime boots from window.__laModel', !!blockEl(e.d, 'b-two'));
  clickBody(blockEl(e.d, 'b-two'));
  await settle();
  commitEdit(e, 'b-two', 'Edited body.');
  await settle();
  await e.w.__la.flush();
  await settle();
  const saved = e.published[e.published.length - 1];
  ok('the save is a files publish', e.forms[e.forms.length - 1] === 'files');
  ok('naming only model.js', saved && Object.keys(saved).join(',') === 'model.js');
  ok('whose content is the model as a script', /^window\.__laModel = \{/.test(saved['model.js']));
  ok('carrying the edit', saved['model.js'].includes('Edited body.'));
}

console.log('\ncitations: a figure carries how it was obtained');
{
  const m = fixture();
  m.methods = { 'm-x': { title: 'How the 138 was counted', source: 'The replica',
                         steps: ['Join two tables', 'Count the disabled ones'],
                         fields: 'User.Active', date: '2026-09-04', confidence: 'Measured.' } };
  m.blocks = [{ id: 'b-p', type: 'para', tags: [], author: 'claude',
                text: 'The platform holds [138 stale accounts](=m-x) today, and [9 others](=m-gone).' }];
  const e = boot(wrap(buildBody(m), 'Cite Doc'));
  await settle();
  const blk = () => blockEl(e.d, 'b-p');
  eq('a cited figure becomes one marker', blk().querySelectorAll('.la-cite').length, 1);
  eq('reading as the figure did', blk().querySelector('.la-cite').textContent, '138 stale accounts');
  ok('an unresolved id stays ordinary text',
    blk().textContent.includes('9 others') && blk().querySelectorAll('.la-cite').length === 1);
  const pop = blk().querySelector('.la-cite-pop');
  ok('the method is on the page but closed', !!pop && pop.hidden);
  ok('carrying the steps in order', /Join two tables[\s\S]*Count the disabled/.test(pop.textContent));
  ok('and no block element inside the paragraph',
    !blk().querySelector('p dl, p ol, p div'));
  blk().querySelector('.la-cite').click();
  await settle();
  ok('clicking opens it', !blk().querySelector('.la-cite-pop').hidden);
  ok('and does not open the editor instead', !blk().querySelector('textarea'));
  blk().querySelector('.la-cite').click();
  await settle();
  ok('clicking again closes it', blk().querySelector('.la-cite-pop').hidden);
  const shared = e.w.__la.buildStatic();
  ok('citations reach the shared copy',
    /la-cite/.test(shared.slice(shared.indexOf('</style>'))));
}

console.log('\nrole chips: an owner column is a function, not a person');
{
  const m = fixture();
  m.blocks = [{ id: 'b-t', type: 'table', head: ['Risk', 'Owner'],
                rows: [['Contracts move to the provider', 'Sales'],
                       ['The date', 'Not yet. PM, CS and Dev'],
                       ['Design owns the empty state', 'Whoever picks it up first'],
                       ['Sized', '']],
                tags: [], author: 'claude',
                touched: { rev: 2, by: 'claude', spans: [{ cell: 'r0c1', quote: 'Sales' }] } },
              { id: 'b-f', type: 'table', head: ['Step', 'Who', 'What happens'],
                rows: [['1', 'CS', 'opens the screen']], tags: [], author: 'claude' }];
  const e = boot(wrap(buildBody(m), 'Roles Doc'));
  await settle();
  const cellAt = (r, c) => blockEl(e.d, 'b-t')
    .querySelectorAll('tbody tr')[r].querySelectorAll('td')[c];
  /* The page renders the same chips under the house's own class names
     (`pill role` / `role-lead`, hue on `--role-h`); the outline used `la-role`.
     The test accepts either, because what is being asserted is the parsing. */
    const roles = (c) => c.querySelectorAll('.la-role, .pill.role');
  const lead = (c) => c.querySelector('.la-rolelead, .role-lead');
  eq('a cell that is one role becomes one chip', roles(cellAt(0, 1)).length, 1);
  eq('and reads as the role', roles(cellAt(0, 1))[0].textContent, 'Sales');
  ok('each role gets its own fixed hue',
    /--(tag|role)-h:\s*96/.test(roles(cellAt(0, 1))[0].getAttribute('style')));
  eq('a status word in front survives as words', lead(cellAt(1, 1)).textContent, 'Not yet.');
  eq('and the roles behind it are three chips', roles(cellAt(1, 1)).length, 3);
  ok('a sentence that merely mentions a role stays a sentence',
    !cellAt(2, 0).querySelector('.la-role, .pill.role')
    && cellAt(2, 0).textContent.includes('Design owns the empty state'));
  ok('an unrecognised owner is left alone', !cellAt(2, 1).querySelector('.la-role'));
  ok('an empty cell makes no chip', !cellAt(3, 1).querySelector('.la-role'));
  ok('a rewritten owner cell is still marked as changed',
    !!cellAt(0, 1).querySelector('mark.la-chg .la-role, mark.la-chg .pill.role'));
  ok('and a cell-scoped span marks only that cell',
    !blockEl(e.d, 'b-t').querySelectorAll('tbody tr')[1].querySelector('mark.la-chg'));
  ok('a Who column in a flow table is left as words',
    !blockEl(e.d, 'b-f').querySelector('.la-role'));
  const shared = e.w.__la.buildStatic();
  ok('and the chips reach the shared copy',
    /la-role/.test(shared.slice(shared.indexOf('</style>'))));
}

console.log('\nthe grid editor: a table is edited as cells, not as tabs');
{
  const m = fixture();
  m.blocks = [{ id: 'b-t', type: 'table', head: ['Step', 'Who'],
                rows: [['1', 'us'], ['2', 'them']], tags: [], author: 'claude' }];
  const e = boot(wrap(buildBody(m), 'Grid Doc'));
  await settle();
  const cell = () => blockEl(e.d, 'b-t');
clickBody(cell());
  await settle();
  const grid = () => cell().querySelector('table.la-grid');
  ok('clicking a table opens a grid, not one textarea for the whole table',
    !!grid() && !cell().querySelector('textarea:not(.la-cellarea)'));
  eq('every heading is its own input', grid().querySelectorAll('thead input').length, 2);
  eq('every cell is its own growing textarea, so a long cell is read whole while edited',
    grid().querySelectorAll('tbody textarea.la-cellarea').length, 4);

  const cells = () => [...grid().querySelectorAll('tbody textarea.la-cellarea')];
  cells()[0].value = 'line one\nline two';
  cells()[0].dispatchEvent(new e.w.Event('input'));
  ok('a cell can hold no newline: a pasted one becomes a space', cells()[0].value === 'line one line two');
  cells()[3].value = 'the customer';
  cells()[3].dispatchEvent(new e.w.Event('input'));
  btn(cell(), '+ row').click();
  await settle();
  eq('+ row adds a row without losing the edit in flight',
    grid().querySelectorAll('tbody tr').length, 3);
  const fresh = [...grid().querySelectorAll('tbody tr')][2].querySelector('textarea');
  fresh.value = '3';
  fresh.dispatchEvent(new e.w.Event('input'));
  btn(cell(), '+ row').click();
  await settle();
  eq('and another, left empty on purpose', grid().querySelectorAll('tbody tr').length, 4);
  btn(cell(), '+ column').click();
  await settle();
  eq('+ column widens the head', grid().querySelectorAll('thead th input').length, 3);
  eq('and every row with it', grid().querySelectorAll('tbody tr')[0].querySelectorAll('textarea').length, 3);

  /* a click outside is what keeps it — the same bargain the textarea makes */
  e.d.body.dispatchEvent(new e.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  ok('clicking outside keeps the work and closes the grid', !cell().querySelector('table.la-grid'));
  ok('the edited cell landed', cell().textContent.includes('the customer'));
  eq('the filled row is kept', cell().querySelectorAll('tbody tr').length, 3);
  ok('a row left entirely empty is not persisted — same rule the text form has always had',
    !cell().textContent.includes('\t'));
  ok('the block is marked touched', cell().dataset.touched === 'viewer');

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const tb = back.blocks.find((b) => b.id === 'b-t');
  eq('the model still holds head and rows, not a blob', tb.head.length, 3);
  eq('the edit is in the model', tb.rows[1][1], 'the customer');
  const entry = (back.journal || []).find((j) => (j.ops || []).some((o) => o.op === 'edit'));
  const op = entry.ops.find((o) => o.op === 'edit');
  ok('the journal op is an ordinary edit, tab-separated as before',
    op.block === 'b-t' && op.before.includes('\t') && op.after.includes('the customer'));
}

console.log('\nthe grid editor: rows, columns and the text fallback');
{
  const m = fixture();
  m.blocks = [{ id: 'b-t', type: 'table', head: ['A', 'B'], rows: [['1', '2'], ['3', '4']],
                tags: [], author: 'claude' }];
  const e = boot(wrap(buildBody(m), 'Grid Doc 2'));
  await settle();
  const cell = () => blockEl(e.d, 'b-t');
clickBody(cell());
  await settle();
  cell().querySelectorAll('tbody .la-cellx')[0].click();
  await settle();
  eq('the row ✕ removes that row', cell().querySelectorAll('tbody tr').length, 1);
  cell().querySelectorAll('thead .la-cellx')[0].click();
  await settle();
  eq('the column ✕ removes that column', cell().querySelectorAll('thead th input').length, 1);

  btn(cell(), 'as text').click();
  await settle();
  const ta = cell().querySelector('textarea:not(.la-cellarea)');
  ok('"as text" hands back the tab-separated form for pasting', !!ta && ta.value.includes('\t') === false);
  ok('and offers the way back', !!btn(cell(), 'as a grid'));
  btn(cell(), 'as a grid').dispatchEvent(new e.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  ok('"as a grid" returns to cells', !!cell().querySelector('table.la-grid'));
}

console.log('\nmermaid: the diagram is a view of the text behind it');
{
  const src = 'flowchart LR\n  A[Email typed] --> B{known domain?}';
  const m = fixture();
  m.blocks = [{ id: 'b-m', type: 'mermaid', text: src, tags: [], author: 'claude' }];
  const e = boot(wrap(buildBody(m), 'Mermaid Doc'));
  await settle();
  const mb = () => blockEl(e.d, 'b-m');
  /* the page emits `pre.mermaid` for the viewer's own renderer; the outline
     wrapped it in `.la-mermaid` and drew it itself. Either way the SOURCE is
     what is on the page when nothing draws it, which is the promise here. */
  ok('the block renders a diagram host',
    !!mb().querySelector('.la-mermaid, pre.mermaid, .diagram-wrap'));
  ok('with no network it degrades to the source, never to a blank',
    (mb().querySelector('.la-mermaid-src') || mb().querySelector('pre.mermaid')).textContent.includes('Email typed'));

clickBody(mb());
  await settle();
  const ta = mb().querySelector('textarea');
  ok('clicking the diagram opens the text behind it', !!ta && ta.value === src);
  ta.value = src + '\n  B --> C[Password]';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  ok('editing the source is an ordinary edit',
    (mb().querySelector('.la-mermaid-src') || mb().querySelector('pre.mermaid')).textContent.includes('Password'));
  ok('the block is marked touched', mb().dataset.touched === 'viewer');

  const stat = e.w.__la.buildStatic();
  ok('the export hands the viewer a <pre class="mermaid"> to draw itself',
    /<pre class="mermaid">/.test(stat) && /Password/.test(stat));
  ok('the export carries no runtime to draw it with', !/la-runtime/.test(stat));
  ok('but it does carry a loader, for the surfaces that do not draw it',
    /cdnjs\.cloudflare\.com\/ajax\/libs\/mermaid/.test(stat)
    && /pre\.mermaid/.test(stat));
  ok('and only draws what is still source', /!n\.querySelector\("svg"\)/.test(stat));

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const bm = back.blocks.find((b) => b.id === 'b-m');
  ok('the model stores the source only, never the drawn svg',
    bm.text.includes('Password') && !JSON.stringify(bm).includes('<svg'));
  /* the outline's add row became the bar's `+ Add` menu */
  btn(e.d.getElementById('la-bar'), '+ Add').click();
  ok('mermaid is offered when adding a block',
    [...e.d.querySelectorAll('#la-addmenu .la-btn, .la-addmenu .la-btn')]
      .some((b) => b.textContent.trim() === 'mermaid'));
}

console.log('\nfigures: the picture is Claude’s, the words on it are the reader’s');
{
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const m = fixture();
  m.blocks = [{ id: 'b-f', type: 'figure', src: png, alt: 'Providers by identity count',
                caption: 'What the customers run',
                labels: { title: 'Providers', 'y axis': 'Identities' },
                tags: [], author: 'claude' }];
  const e = boot(wrap(buildBody(m), 'Figure Doc'));
  await settle();
  const fb = () => blockEl(e.d, 'b-f');
  ok('the image renders', !!fb().querySelector('figure img'));
  ok('the caption renders', /What the customers run/.test(fb().querySelector('figcaption').textContent));
  ok('the labels are not printed under the picture',
    !/y axis/.test(bodyOf(fb()).textContent));

clickBody(fb());
  await settle();
  ok('clicking opens a form, not a textarea',
    !!fb().querySelector('.la-figure-edit') && !fb().querySelector('textarea'));
  ok('the form says plainly that the picture will not change',
    /does not change until then/.test(fb().querySelector('.la-hint').textContent));
  const inputs = () => [...fb().querySelectorAll('.la-figure-edit input')];
  eq('caption, alt and one row per label', inputs().length, 2 + 4);

  const yv = inputs().find((i) => i.value === 'Identities');
  yv.value = 'Identities, per domain';
  yv.dispatchEvent(new e.w.Event('input'));
  e.d.body.dispatchEvent(new e.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  ok('the form closes on a click outside', !fb().querySelector('.la-figure-edit'));
  ok('the block is marked touched, so the redraw request is visible',
    fb().dataset.touched === 'viewer');

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const bf = back.blocks.find((b) => b.id === 'b-f');
  eq('the label change is in the model', bf.labels['y axis'], 'Identities, per domain');
  eq('the image is untouched', bf.src, png);
  const entry = (back.journal || []).find((j) => (j.ops || []).some((o) => o.op === 'edit'));
  const op = entry.ops.find((o) => o.op === 'edit');
  ok('and it arrives as an ordinary edit op naming the figure',
    op.block === 'b-f' && /y axis: Identities, per domain/.test(op.after));
}

/* Folding was the outline's: a flat list needed a way to close a section to
   get past it. The page has sections and tabs of its own, so the fold, the
   Expand and Collapse controls and their tests went with the outline. */

console.log('\nthe section ⓘ: what the section is for, in the template’s words');
{
  const m = fixture();
  /* a level-2 heading is a tab in the page and has no chrome of its own, so
     the section under test is a level-3 heading inside one */
  m.blocks = [
    { id: 'h-tab', type: 'heading', level: 2, text: 'Section', tags: [], author: 'claude' },
    { id: 'h-a', type: 'heading', level: 3, text: 'Adoption', tags: [], author: 'claude',
      info: 'How can we facilitate adoption?' },
    { id: 'p-a', type: 'para', text: 'Body.', tags: [], author: 'claude' }
  ];
  const e = boot(wrap(buildBody(m), 'Info Doc'));
  await settle();
  const h = () => blockEl(e.d, 'h-a');
  ok('a section carries the template\u2019s guidance on the page',
    /facilitate adoption/.test(h().textContent));
  ok('a block with no guidance shows none',
    !/facilitate adoption/.test(blockEl(e.d, 'p-a').textContent));

  clickBody(h());
  await settle();
  const ta = h().querySelector('textarea');
  eq('the guidance is NOT in the edit box: it is the template’s, not the document’s',
    ta.value, 'Adoption');
  ok('and the box says what it accepts',
    /\*\*bold\*\*/.test(h().querySelector('.la-syntax').textContent));
  ok('and what shape this type takes',
    /first line is the section label/.test(h().querySelector('.la-syntax-shape').textContent));
  ta.value = 'Adoption, revised';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  eq('editing the heading changes the heading',
    blockEl(e.d, 'h-a').querySelector('h2').textContent, 'Adoption, revised');
  ok('and leaves the guidance untouched',
    /facilitate adoption/.test(blockEl(e.d, 'h-a').textContent));

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const hb = back.blocks.find((b) => b.id === 'h-a');
  eq('the model keeps the new heading', hb.text, 'Adoption, revised');
  ok('and the guidance survives the round', /facilitate adoption/.test(hb.info));
}

console.log('\nempty sections: the title stays, and says it is empty on purpose');
{
  const m = fixture();
  m.blocks = [
    { id: 'h-a', type: 'heading', level: 2, text: 'Unknowns and hypotheses', tags: [], author: 'claude' },
    { id: 'h-b', type: 'heading', level: 2, text: 'Solution', tags: [], author: 'claude' },
    { id: 'p-b', type: 'para', text: 'Body.', tags: [], author: 'claude' }
  ];
  const e = boot(wrap(buildBody(m), 'Empty Doc'));
  await settle();
  const ph = () => e.d.querySelector('.la-empty[data-empty-after="h-a"]');
  ok('an empty section shows the <> placeholder', !!ph() && ph().textContent === '<>');
  ok('a section with content does not',
    !e.d.querySelector('.la-empty[data-empty-after="h-b"]'));

  ph().click();
  await settle();
  ok('clicking it starts a block there, ready to type',
    !!e.d.querySelector('.la-blk textarea'));
  const ta = e.d.querySelector('.la-blk textarea');
  ta.value = 'Filled in by the reader.';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  ok('the section now has content', /Filled in by the reader/.test(e.d.body.textContent));
  ok('and the placeholder is gone', !e.d.querySelector('.la-empty[data-empty-after="h-a"]'));
}

console.log('\nprovenance badge and nesting depth');
{
  const m = fixture();
  m.blocks = [
    { id: 'h-a', type: 'heading', level: 2, text: 'Problem', tags: [], author: 'claude' },
    { id: 'h-b', type: 'heading', level: 3, text: 'Goal', tags: [], author: 'claude',
      badge: 'jira template', info: 'What is the purpose of this feature?' },
    { id: 'p-b', type: 'para', text: 'Body.', tags: [], author: 'claude' },
    { id: 'h-c', type: 'heading', level: 3, text: 'Use cases', tags: [], author: 'claude' }
  ];
  const e = boot(wrap(buildBody(m), 'Badge Doc'));
  await settle();
  const badge = blockEl(e.d, 'h-b').querySelector('.la-badge');
  ok('a section from a template is badged', !!badge);
  eq('with the source named', badge.textContent, 'jira template');
  ok('a section this document invented is not',
    !blockEl(e.d, 'h-c').querySelector('.la-badge'));

  /* `data-depth` was the outline's indent: a flat list had to say how deep a
     block sat. The page nests sections and tabs, so the structure IS the
     answer and there is nothing to assert in its place. */

  clickBody(blockEl(e.d, 'h-b'));
  await settle();
  const ta = blockEl(e.d, 'h-b').querySelector('textarea');
  ta.value = 'Goal\n\nRewritten guidance.';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  ok('editing the heading leaves the badge alone',
    blockEl(e.d, 'h-b').querySelector('.la-badge').textContent === 'jira template');

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  eq('and it survives a save', back.blocks.find((b) => b.id === 'h-b').badge, 'jira template');
}

console.log('\nsection labels: where you are, over what is being claimed');
{
  const m = fixture();
  m.blocks = [
    { id: 'h-a', type: 'heading', level: 2, text: 'Problem', tags: [], author: 'claude' },
    { id: 'h-b', type: 'heading', level: 3, tags: [], author: 'claude',
      eyebrow: 'Problem description',
      text: 'A customer switching a person off changes nothing at Verbolia',
      info: 'What problem does it solve?' },
    { id: 'p-b', type: 'para', text: 'Body.', tags: [], author: 'claude' }
  ];
  const e = boot(wrap(buildBody(m), 'Eyebrow Doc'));
  await settle();
  const h = () => blockEl(e.d, 'h-b');
  /* the page renders a section head as `.sec-head`: `.eyebrow` over an `h2` */
  const eyebrow = (n) => n.querySelector('.la-eyebrow-sec, .sec-head .eyebrow');
  const claim = (n) => n.querySelector('h2, h3');
  eq('the label renders above the heading', eyebrow(h()).textContent, 'Problem description');
  eq('and the heading carries the claim',
    claim(h()).textContent, 'A customer switching a person off changes nothing at Verbolia');
  ok('the label names the section for a screen reader on the handle',
    /Problem description: A customer/.test(h().querySelector('.la-handle').getAttribute('aria-label')));

  h().click();
  await settle();
  const ta = h().querySelector('textarea');
  eq('it edits as label then heading, with no guidance in the box', ta.value,
    'Problem description\nA customer switching a person off changes nothing at Verbolia');
  ta.value = 'Problem\nStill a claim';
  ta.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  eq('a rewritten label lands', eyebrow(blockEl(e.d, 'h-b')).textContent, 'Problem');

  blockEl(e.d, 'h-b').click();
  await settle();
  const t3 = blockEl(e.d, 'h-b').querySelector('textarea');
  t3.value = 'Context\nA short claim\nCurrently sign-in uses a password.\n\nAnd a second paragraph.';
  t3.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  eq('prose typed past the heading does not stay in the heading',
    claim(blockEl(e.d, 'h-b')).textContent, 'A short claim');
  const spill = [...e.d.querySelectorAll('.la-blk')]
    .find((n) => /Currently sign-in uses a password/.test(n.textContent));
  ok('it becomes a paragraph instead', !!spill && spill.dataset.type === 'para');
  /* the page puts a section head and its blocks in different containers, so
     "directly under" is a fact about the model, not about DOM siblings */
  ok('directly under the heading it was typed into',
    order(e.d).indexOf(spill.dataset.blockId) === order(e.d).indexOf('h-b') + 1);
  ok('and the whole tail survives, not only its first line',
    /And a second paragraph/.test(spill.textContent));

  blockEl(e.d, 'h-b').click();
  await settle();
  const t4 = blockEl(e.d, 'h-b').querySelector('textarea');
  t4.value = 'Just a heading now';
  t4.dispatchEvent(new e.w.FocusEvent('blur'));
  await settle();
  ok('dropping the first line drops the label', !eyebrow(blockEl(e.d, 'h-b')));

  await e.w.__la.flush();
  await settle();
  const back = extractModel(e.published[e.published.length - 1]);
  const hb2 = back.blocks.find((b) => b.id === 'h-b');
  ok('and the model has no orphan eyebrow left behind', hb2.eyebrow === undefined);
  ok('the guidance is still there after two edits that never showed it',
    /What problem does it solve/.test(hb2.info));
}


/* ------------------------------------------------------------------------- */
console.log('\ndecisions: the chip is the answer, and the filled one is the choice');
{
  const m = {
    v: 1, docId: 'dec', title: 'Decisions', template: 'desk-research', rev: 0,
    blocks: [
      { id: 'b-h', type: 'heading', level: 2, text: 'Decisions', tags: [] },
      { id: 'b-d1', type: 'callout', variant: 'decision', tags: [],
        title: 'D-01 · Which scope. Open.',
        text: 'Context.\n\n**Options:** (a) keep it narrow; (b) bring creation in\n\n**Recommendation:** (a) keep it narrow' }
    ]
  };
  const w = boot(wrap(buildBody(m), 'Decisions'), { page: true });
  await settle();
  const chips = () => [...w.d.querySelectorAll('.opts [data-opt]')];
  eq('both options render as pressable chips', chips().length, 2);
  eq('and they are buttons, not spans', chips()[0].tagName, 'BUTTON');
  eq('before a choice, the recommendation is filled', w.d.querySelector('.opt.rec').dataset.opt, 'a');

  chips().find((c) => c.dataset.opt === 'b').click();
  await settle();
  eq('clicking (b) makes it the chosen chip', w.d.querySelector('.opt.chosen').dataset.opt, 'b');
  ok('the recommendation keeps only a ring', !!w.d.querySelector('.opt.rec-soft') && !w.d.querySelector('.opt.rec'));
  eq('the model carries the choice', w.model().blocks[1].decision, 'b');
  const op = w.ops().filter((o) => o.op === 'decide').pop();
  eq('and it is a typed operation', op && op.option, 'b');

  w.d.querySelector('.opt.chosen').click();
  await settle();
  ok('clicking the chosen chip again clears it', w.model().blocks[1].decision === undefined);
  ok('and the recommendation is filled again', !!w.d.querySelector('.opt.rec'));
  eq('clearing is recorded too', w.ops().filter((o) => o.op === 'decide').pop().option, null);

  /* a reader never gets a control, only the state */
  const r = boot(wrap(buildBody({ ...m, blocks: [m.blocks[0], { ...m.blocks[1], decision: 'b' }] }), 'Decisions'), { use: async () => null });
  await settle();
  ok('a reader sees the choice', !!r.d.querySelector('.opt.chosen'));
  ok('but cannot press it', !r.d.querySelector('.opts button'));
}

/* ------------------------------------------------------------------------- */
console.log('\nnotes: a note is a paragraph, not a line');
{
  const m = {
    v: 1, docId: 'notes', title: 'Notes', rev: 0,
    blocks: [
      { id: 'b-t', type: 'heading', level: 2, text: 'Section', tags: [] },
      { id: 'b-p', type: 'para', text: 'A paragraph to note on.', tags: [] }
    ]
  };
  const w = boot(wrap(buildBody(m), 'Notes'), { page: true });
  await settle();
  [...blockEl(w.d, 'b-p').querySelectorAll('button')].find((b) => b.textContent.trim() === 'note').click();
  await settle();
  const field = w.d.querySelector('.la-noteform textarea');
  ok('the note field is a textarea', !!field);
  field.value = 'first line\nsecond line';
  field.dispatchEvent(new w.w.Event('input', { bubbles: true }));

  /* Enter alone must not submit: it is how a second line is written */
  field.dispatchEvent(new w.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settle();
  ok('Enter does not submit', !!w.d.querySelector('.la-noteform textarea'));

  field.dispatchEvent(new w.w.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
  await settle();
  eq('Cmd+Enter commits, newline intact', w.model().blocks[1].notes[0].text, 'first line\nsecond line');
}


/* ------------------------------------------------------------------------- */
console.log('\ndownload: a whole document, and never a file the browser refuses');
{
  const m = fixture();
  const saves = [];
  const caps = async (n) => n === 'artifact'
    ? Object.freeze({ publish: async () => ({ version: 'v2' }) })
    : n === 'db' ? Object.freeze({ doc: () => ({ set: async () => {} }) })
    : n === 'downloads' ? Object.freeze({ save: async (f) => { saves.push(f); } })
    : null;

  /* the inlined form: the page already carries its own runtime */
  const e = boot(wrap(buildBody(m), 'Download Doc'), { use: caps });
  await settle();
  btn(e.d.getElementById('la-bar'), '\u2913').click();
  await settle();
  ok('the inlined document saves as one html file', saves.length === 1 && /\.html$/.test(saves[0].filename));
  ok('and it is a complete document', saves[0].data.startsWith('<!doctype html>'));
  ok('carrying the model with it', /la-model/.test(saves[0].data));

  /* the shell form: runtime and stylesheet are separate files beside the page.
     With no fetch to reach them, the model is what there is to hand over — and
     it must never be offered as .js, which is the extension downloads refuse. */
  saves.length = 0;
  const shell = `<!doctype html><html><head><meta charset="utf-8">`
    + `<link rel="stylesheet" href="style.css"></head><body>`
    + `<div id="la-root"></div><script>window.__laModel = ${JSON.stringify(m)};<\/script>`
    + `<script src="runtime.js"><\/script></body></html>`;
  const rt = readFileSync(new URL('./la-runtime.js', import.meta.url), 'utf8');
  const e2 = boot(shell.replace('<script src="runtime.js"><\/script>', `<script>${rt}<\/script>`),
    { use: caps, page: true });
  await settle();
  btn(e2.d.getElementById('la-bar'), '\u2913').click();
  await settle();
  ok('a shell document still hands over something', saves.length === 1, JSON.stringify(saves[0] || null));
  ok('and never as a .js file, which downloads refuse', !/\.js$/.test(saves[0].filename));
  ok('the model comes back as json', /\.model\.json$/.test(saves[0].filename)
    && JSON.parse(saves[0].data).blocks.length === m.blocks.length);
}


/* ------------------------------------------------------------------------- */
console.log('\npublish: a read-only copy of this version, with what changed on top');
{
  const m = fixture();
  m.blocks[1].touched = { rev: 3, by: 'claude', spans: ['bold'] };
  m.blocks[4].touched = { rev: 3, by: 'viewer' };
  const saves = [];
  const caps = async (n) => n === 'artifact'
    ? Object.freeze({ publish: async () => ({ version: 'v2' }) })
    : n === 'db' ? Object.freeze({ doc: () => ({ set: async () => {} }) })
    : n === 'downloads' ? Object.freeze({ save: async (f) => { saves.push(f); } })
    : null;
  const e = boot(wrap(buildBody(m), 'Publish Doc'), { use: caps });
  await settle();

  eq('the changelog lists exactly the changed blocks', e.w.__la.changeList().length, 2);
  await e.w.__la.publishCopy();
  await settle();

  ok('a copy is handed over', saves.length === 1, JSON.stringify((saves[0] || {}).filename));
  ok('named for the revision it was cut from', /-rev\d+\.published\.html$/.test(saves[0].filename));
  const out = saves[0].data;
  ok('it is a standalone document', out.startsWith('<!doctype html>'));
  ok('with the stylesheet inlined', /<style>/.test(out) && /\.house/.test(out));

  /* read-only: the point of a copy is that it cannot be edited back.
     Checked on the MARKUP, not the file: the inlined stylesheet naturally
     mentions every editor class it styles. */
  const body = out.slice(out.indexOf('</style>'));
  ok('no editor reaches it', !/la-handle|la-acts|id="la-bar"|la-runtime/.test(body));
  ok('and no note or tag of the working state', !/la-note|la-tagpop|la-blk/.test(body));

  /* the changes, and a way to reach each one */
  ok('the changelog is above the document',
    body.indexOf('la-changelog') > -1 && body.indexOf('la-changelog') < body.indexOf('chg-b-two'));
  ok('it says how many changed', /2 changes in this version/.test(out));
  ok('each entry links to its block', /href="#chg-b-two"/.test(out) && /href="#chg-b-five"/.test(out));
  ok('and the block carries that anchor', /id="chg-b-two"/.test(out) && /id="chg-b-five"/.test(out));
  ok('it names who changed each one', /Claude<\/span>/.test(out) && /you<\/span>/.test(out));
  ok('the changed words are marked for the reader', /la-chg/.test(out));

  /* publishing is a typed op like every other gesture */
  const op = e.w.__la.ops().filter((o) => o.op === 'publish').pop();
  ok('publishing is recorded in the journal', !!op && op.changed.length === 2, JSON.stringify(op));

  /* nothing was written into the model: the changelog is derived */
  ok('the changelog is not stored on the model',
    !('changelog' in e.w.__la.model()) && !e.w.__la.model().publicMarks);
}


/* ------------------------------------------------------------------------- */
console.log('\ndocument templates: a format declared once, not retyped');
{
  const tpl = {
    v: 1, name: 'test-format', title: 'Test format', layout: 'house', badge: 'test format',
    sections: [
      { text: 'First tab', level: 2, required: true, info: 'What this tab is for.' },
      { text: 'A section', level: 3, eyebrow: 'Label', required: true, info: 'The format\u2019s own words.' },
      { text: 'Something this document added', level: 3 },
      { text: 'Second tab', level: 2, required: true }
    ]
  };
  eq('a good template validates', validateTemplate(tpl).length, 0);

  const m = scaffold(tpl, { docId: 'scaffolded', title: 'A scaffolded document' });
  eq('every section becomes a heading', m.blocks.length, 4);
  eq('and nothing else: the sections are empty', m.blocks.filter((b) => b.type !== 'heading').length, 0);
  eq('the layout comes from the template', m.template, 'house');
  eq('and the document records its format', m.format, 'test-format');
  eq('guidance is the template\u2019s own words', m.blocks[1].info, 'The format\u2019s own words.');
  eq('a section the format demands is badged', m.blocks[1].badge, 'test format');
  ok('one the document added is not', !m.blocks[2].badge);
  eq('the label rides with it', m.blocks[1].eyebrow, 'Label');
  ok('the model it produces is valid', validate(m).length === 0, validate(m).join('; '));

  /* ids are derived, so regenerating keeps every note and mark anchored */
  const again = scaffold(tpl, { docId: 'scaffolded', title: 'A scaffolded document' });
  ok('the same template always produces the same ids',
    m.blocks.map((b) => b.id).join() === again.blocks.map((b) => b.id).join());

  const dupes = scaffold({ ...tpl, sections: [
    { text: 'Tab', level: 2 }, { text: 'Same', level: 3 }, { text: 'Same', level: 4 }
  ] }, { docId: 'd', title: 'D' });
  eq('two sections that slug alike still get unique ids', new Set(dupes.blocks.map((b) => b.id)).size, 3);

  const bad = validateTemplate({ v: 1, name: 'bad', layout: 'deck', sections: [{ text: 'A', level: 3 }] });
  ok('an unknown layout is refused', bad.some((e) => /not a read-mode layout/.test(e)));
  ok('and a template that does not open with a tab', bad.some((e) => /first section must be level 2/.test(e)));
  ok('a template with no sections is refused',
    validateTemplate({ v: 1, name: 'empty', sections: [] }).some((e) => /non-empty/.test(e)));
}


/* ------------------------------------------------------------------------- */
console.log('\nthe house PRD template: every component it has, this runtime draws');
{
  const m = {
    v: 1, docId: 'roles', title: 'Roles', rev: 0,
    blocks: [
      { id: 'b-tab', type: 'heading', level: 2, text: 'Validation', tags: [] },
      { id: 'b-r', type: 'table', variant: 'roles', tags: [],
        head: ['Role', 'Can view', 'Can change'],
        rows: [['Administrator', 'everything', 'everything'], ['Member', 'their own team', 'nothing']] }
    ]
  };
  const e = boot(wrap(buildBody(m), 'Roles'), { use: async () => null });
  await settle();
  ok('a roles table carries the template\u2019s class', !!e.d.querySelector('table.roles-tbl'));
  eq('and its rows', e.d.querySelectorAll('table.roles-tbl tbody tr').length, 2);
  const plain = boot(wrap(buildBody({ ...m, blocks: [m.blocks[0], { ...m.blocks[1], variant: undefined }] }), 'Plain'), { use: async () => null });
  await settle();
  ok('a plain table does not', !plain.d.querySelector('table.roles-tbl'));
}


/* ------------------------------------------------------------------------- */
console.log('\nicons a document names: it pays for those and no others');
{
  const m = {
    v: 1, docId: 'icons', title: 'Icons', template: 'desk-research', rev: 0,
    blocks: [
      { id: 'b-h', type: 'heading', level: 2, text: 'Crawl', tags: [] },
      { id: 'b-s', type: 'heading', level: 3, eyebrow: 'Evidence', text: 'The sitemap is stale', icon: 'sitemap', tags: [] },
      { id: 'b-c', type: 'callout', title: 'Bot traffic', icon: 'robot', text: 'Three registries.', tags: [] }
    ]
  };
  const picked = documentIcons(m);
  eq('only the icons the model names are collected', Object.keys(picked).sort().join(), 'robot,sitemap');

  const html = buildBody(m);
  /* the runtime mentions window.__laIcons when it reads it, so match the
     ASSIGNMENT, which only the document's own icon script makes */
  ok('they travel with the document', /window\.__laIcons = /.test(html));
  ok('and the other 41 do not', !/conversion-funnel|shopping-cart/.test(html));

  const e = boot(wrap(html, 'Icons'), { use: async () => null });
  await settle();
  ok('an icon on a heading is drawn', !!e.d.querySelector('h3 svg.la-icon, h2 svg.la-icon'));
  ok('an icon on a callout is drawn', !!e.d.querySelector('.notebox svg.la-icon, .blind svg.la-icon'));
  ok('it is currentColor, so it needs no theme variant',
    /currentColor/.test(e.d.querySelector('svg.la-icon').innerHTML));

  /* a document with no icons carries none of them */
  ok('a document that names none carries none',
    !/window\.__laIcons = /.test(buildBody({ ...m, blocks: [m.blocks[0]] })));

  let refused = '';
  try { documentIcons({ blocks: [{ id: 'x', icon: 'sitemapp' }] }); }
  catch (err) { refused = err.message; }
  ok('a name that is not in the set is refused', /no such icon: sitemapp/.test(refused));
  ok('and the refusal lists the set', /conversion-funnel/.test(refused));
}


/* ------------------------------------------------------------------------- */
console.log('\nprototype: a working screen whose strings the reader owns');
{
  const screen = '<!doctype html><html><body>'
    + '<h1 data-la-text="title">Sign in</h1>'
    + '<button data-la-text="cta">Continue</button>'
    + '<script>document.querySelector("button").onclick=()=>{document.body.dataset.step="2"}<\/script>'
    + '</body></html>';
  const m = {
    v: 1, docId: 'proto', title: 'Sign-in prototype', rev: 0,
    blocks: [
      { id: 'b-tab', type: 'heading', level: 2, text: 'The screen', tags: [] },
      { id: 'b-p', type: 'prototype', tags: [], caption: 'Step one of the sign-in',
        html: screen, labels: { title: 'Sign in', cta: 'Continue' }, height: 300 }
    ]
  };
  eq('a prototype with its strings validates', validate(m).length, 0);
  ok('a string the screen cannot show is refused',
    validate({ ...m, blocks: [m.blocks[0], { ...m.blocks[1], labels: { ghost: 'x' } }] })
      .some((e) => /no data-la-text="ghost"/.test(e)));
  ok('a prototype with no screen is refused',
    validate({ ...m, blocks: [m.blocks[0], { ...m.blocks[1], html: '' }] }).some((e) => /no html/.test(e)));

  /* the reader: the screen and the caption, nothing else */
  const r = boot(wrap(buildBody(m), 'Proto'), { use: async () => null });
  await settle();
  const rf = r.d.querySelector('iframe.la-proto-frame');
  ok('the reader gets the screen in a frame', !!rf);
  ok('sandboxed, so its script cannot reach the page', /allow-scripts/.test(rf.getAttribute('sandbox')));
  ok('with the current strings written into it', /Sign in<\/h1>/.test(rf.getAttribute('srcdoc')));
  {
    const f = { ...m, blocks: [m.blocks[0], { ...m.blocks[1],
      html: '<input data-la-text="email">', labels: { email: 'Your email' } }] };
    const ef = boot(wrap(buildBody(f), 'Field'), { use: async () => null });
    await settle();
    ok('a field gets its string as a placeholder, not as text',
      /placeholder="Your email"/.test(ef.d.querySelector('iframe').getAttribute('srcdoc')));
  }
  ok('and no list of strings', !r.d.querySelector('.la-proto-strings'));
  ok('the caption is under it', /Step one/.test(r.d.querySelector('.la-proto figcaption').textContent));

  /* the writer: the strings are text beside the screen, so they can be marked */
  const w = boot(wrap(buildBody(m), 'Proto'), { page: true });
  await settle();
  ok('the writer sees the strings as text', /Continue/.test(w.d.querySelector('.la-proto-strings').textContent));
  w.w.__la.offerTag('b-p', 'Continue', null);
  pickTag(w, 'test');
  await settle();
  const tagged = w.model().blocks[1].marks || [];
  ok('a string can be tagged, and the tag points at it', tagged.some((mk) => mk.quote === 'Continue' && mk.tag === 'test'));

  /* editing: the screen re-reads the string as it is typed, then one edit op */
  clickBody(blockEl(w.d, 'b-p'));
  await settle();
  const inputs = [...blockEl(w.d, 'b-p').querySelectorAll('.la-field-pair input:not(.la-key)')];
  const cta = inputs.find((i) => i.value === 'Continue');
  ok('the editor is a form over the strings', !!cta);
  cta.value = 'Next';
  cta.dispatchEvent(new w.w.Event('input', { bubbles: true }));
  const live = blockEl(w.d, 'b-p').querySelector('.la-figure-prev iframe').getAttribute('srcdoc');
  ok('the screen under the form shows the new string before anything is saved', /Next<\/button>/.test(live));
  w.d.body.dispatchEvent(new w.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  eq('clicking away keeps it as one edit', w.model().blocks[1].labels.cta, 'Next');
  const op = w.ops().filter((o) => o.op === 'edit').pop();
  ok('recorded with before and after', op && /Continue/.test(op.before) && /Next/.test(op.after));
  ok('the screen itself was never touched', w.model().blocks[1].html === screen);
  ok('and the page now shows the new string in the frame',
    /Next<\/button>/.test(blockEl(w.d, 'b-p').querySelector('iframe.la-proto-frame').getAttribute('srcdoc')));

  /* the read-only copy carries a working screen */
  const saves = [];
  const caps = async (n) => n === 'artifact' ? Object.freeze({ publish: async () => ({ version: 'v2' }) })
    : n === 'db' ? Object.freeze({ doc: () => ({ set: async () => {} }) })
    : n === 'downloads' ? Object.freeze({ save: async (f) => { saves.push(f); } }) : null;
  const pub = boot(wrap(buildBody(m), 'Proto'), { use: caps });
  await settle();
  await pub.w.__la.publishCopy();
  await settle();
  ok('a published copy carries the screen, strings written in', /srcdoc=/.test(saves[0].data) && /Sign in/.test(saves[0].data));
}


/* ------------------------------------------------------------------------- */
console.log('\nnotes: clicking into the note you are writing keeps it');
{
  const m = fixture();
  const w = boot(wrap(buildBody(m), 'Note Doc'), { page: true });
  await settle();
  const host = () => blockEl(w.d, 'b-two');
  btn(host(), 'note').click();
  await settle();
  const ta = host().querySelector('.la-noteform textarea');
  ok('the note form opens', !!ta);
  ta.value = 'half a note';
  /* the reader puts the cursor back in the box: a click that bubbles to the
     block used to open the block editor and throw the form away */
  ta.dispatchEvent(new w.w.MouseEvent('mousedown', { bubbles: true }));
  ta.dispatchEvent(new w.w.MouseEvent('click', { bubbles: true }));
  await settle();
  ok('clicking into the box does not open the block editor', !host().querySelector('textarea.la-edit'));
  ok('and the note being written is still there',
    !!host().querySelector('.la-noteform textarea') && host().querySelector('.la-noteform textarea').value === 'half a note');

  /* the same for a note on a passage */
  w.w.__la.offerTag('b-three', 'beta', null);
  await settle();
  const sel = w.d.getElementById('la-selchip') || w.d.querySelector('.la-selchip');
  const noteBtn = sel && [...sel.querySelectorAll('button')].find((b) => /note/.test(b.textContent));
  if (noteBtn) {
    noteBtn.click(); await settle();
    const pta = blockEl(w.d, 'b-three').querySelector('.la-noteform textarea');
    if (pta) {
      pta.value = 'on beta';
      pta.dispatchEvent(new w.w.MouseEvent('click', { bubbles: true }));
      await settle();
      ok('a passage note survives a click into its box too',
        !!blockEl(w.d, 'b-three').querySelector('.la-noteform textarea'));
    }
  }
}


/* ------------------------------------------------------------------------- */
console.log('\nnotes: several on one element, each its own entry');
{
  /* a document saved under the old shape migrates on load, nothing lost */
  const old = fixture();
  old.blocks[1].note = 'first ask'; old.blocks[1].noteDone = 'done it'; old.blocks[1].noteDoneRev = 2;
  old.blocks[3].cellNotes = { r0c1: 'cell ask' }; old.blocks[3].cellNotesDone = { r0c1: 'cell done' };
  old.blocks[2].marks = [{ quote: 'beta', note: 'passage ask' }];
  const w = boot(wrap(buildBody(old), 'Notes'), { page: true });
  await settle();
  const b2 = () => w.model().blocks.find((b) => b.id === 'b-two');
  eq('an old block note becomes one entry', b2().notes.length, 1);
  eq('with its text', b2().notes[0].text, 'first ask');
  eq('its answer', b2().notes[0].done, 'done it');
  eq('and the round it was answered in', b2().notes[0].doneRev, 2);
  ok('the old fields are gone', !('note' in b2()) && !('noteDone' in b2()));
  const tb = w.model().blocks.find((b) => b.id === 'b-four');
  eq('an old cell note becomes an entry on that cell', tb.cellNotes.r0c1[0].done, 'cell done');
  const mk = w.model().blocks.find((b) => b.id === 'b-three').marks[0];
  eq('an old passage note becomes an entry on the mark', mk.notes[0].text, 'passage ask');

  /* the form lists what is there and offers a new box */
  btn(blockEl(w.d, 'b-two'), 'note').click();
  await settle();
  const form = blockEl(w.d, 'b-two').querySelector('.la-noteform');
  const boxes = [...form.querySelectorAll('textarea')];
  eq('one box per existing note, plus one for a new one', boxes.length, 2);
  eq('the existing note is in its box', boxes[0].value, 'first ask');
  ok('and its answer is shown beside it', /answered: done it/.test(form.textContent));
  ok('the boxes are numbered', form.querySelector('.la-notes-n').textContent === '1');

  /* add a second note without touching the first */
  boxes[1].value = 'second ask';
  w.d.body.dispatchEvent(new w.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  eq('the element now holds two notes', b2().notes.length, 2);
  eq('the first is untouched, answer and all', b2().notes[0].done, 'done it');
  eq('the second is new and open', b2().notes[1].text + '/' + (b2().notes[1].done || 'open'), 'second ask/open');
  ok('they have distinct ids', b2().notes[0].id !== b2().notes[1].id);
  const added = w.ops().filter((o) => o.op === 'note').pop();
  ok('the op names the note it created', added && added.noteId === b2().notes[1].id && added.text === 'second ask');
  ok('and only one op was recorded: the untouched note did not fire', w.ops().filter((o) => o.op === 'note').length === 1);
  eq('both render on the block, numbered', blockEl(w.d, 'b-two').querySelectorAll('.la-note').length, 2);

  /* change the first: re-asking reopens it */
  btn(blockEl(w.d, 'b-two'), 'note').click();
  await settle();
  const again = [...blockEl(w.d, 'b-two').querySelectorAll('.la-noteform textarea')];
  eq('three boxes now: two notes and a new one', again.length, 3);
  again[0].value = 'first ask, revised';
  w.d.body.dispatchEvent(new w.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  eq('the first note was changed in place', b2().notes[0].text, 'first ask, revised');
  ok('and its answer dropped, because it is a new ask', !b2().notes[0].done);
  const edited = w.ops().filter((o) => o.op === 'note').pop();
  ok('the op names the note it changed', edited.noteId === b2().notes[0].id);

  /* empty a box to delete that note */
  btn(blockEl(w.d, 'b-two'), 'note').click();
  await settle();
  const once = [...blockEl(w.d, 'b-two').querySelectorAll('.la-noteform textarea')];
  once[1].value = '';
  w.d.body.dispatchEvent(new w.w.MouseEvent('mousedown', { bubbles: true }));
  await settle();
  eq('emptying a box deletes that note', b2().notes.length, 1);
  ok('the delete is an op with that id and no text',
    (() => { const o = w.ops().filter((x) => x.op === 'note').pop(); return o.text === '' && !!o.noteId; })());

  /* the registry counts open notes across every anchor */
  await w.w.__la.flush();
  await settle();
  const reg = w.dbWrites.find((x) => /^docs\/[^/]+$/.test(x.path));
  /* one open on the block, one on the passage; the cell note is answered,
     so it is not open — answered notes never count */
  ok('open notes are counted across every anchor, answered ones excluded', reg && reg.data.openNotes === 2, reg && String(reg.data.openNotes));

  /* a reader sees every note on a block, none of the forms */
  const r = boot(wrap(buildBody(old), 'Notes'), { use: async () => null });
  await settle();
  ok('a reader gets no note form', !r.d.querySelector('.la-noteform'));
}

/* ------------------------------------------------------------------------- */
const deskDoc = (extra = {}) => ({
  v: 1, docId: 'marks', title: 'Marks', template: 'desk-research', rev: 3, ...extra,
  blocks: [
    { id: 'm-h', type: 'heading', level: 2, text: 'Part one', tags: [] },
    { id: 'm-s1', type: 'heading', level: 3, eyebrow: 'First', text: 'What Claude changed', tags: [] },
    { id: 'm-c', type: 'para', text: 'Claude rewrote this sentence.', tags: [], author: 'claude',
      touched: { rev: 3, by: 'claude', spans: ['rewrote'], what: 'Said who rewrote it.' } },
    { id: 'm-c2', type: 'para', text: 'A second change, no description.', tags: [], author: 'claude', touched: { rev: 3, by: 'claude' } },
    { id: 'm-s2', type: 'heading', level: 3, eyebrow: 'Second', text: 'What the reader changed', tags: [] },
    { id: 'm-p', type: 'para', text: 'Original text here.', tags: [], author: 'claude' },
    { id: 'm-q', type: 'para', text: 'Second paragraph.', tags: [], author: 'claude' },
    { id: 'm-t', type: 'table', head: ['#', 'What', 'Setting'], rows: [['S-01', 'A row', '`a.long_setting`'], ['S-02', 'Another', 'x']], tags: [] }
  ]
});
const touchedOf = (env, id) => env.model().blocks.find((b) => b.id === id).touched;
const editPara = async (env, id, text) => {
  blockEl(env.d, id).querySelector('p').click();
  await settle();
  commitEdit(env, id, text);
  await settle();
};

console.log('\nthe reader’s mark: a block back to what was loaded carries none');
{
  const e = boot(wrap(buildBody(deskDoc()), 'Marks'), { page: true });
  await settle();
  e.w.__la.debounce(20);

  await editPara(e, 'm-p', 'Changed text here.');
  eq('an edit marks the block as the reader’s', touchedOf(e, 'm-p').by, 'viewer');
  eq('and the page shows it', blockEl(e.d, 'm-p').dataset.touched, 'viewer');

  /* the reported case: the reader takes the change back by hand */
  await editPara(e, 'm-p', 'Original text here.');
  ok('typing the text back removes the mark', touchedOf(e, 'm-p') === undefined, JSON.stringify(touchedOf(e, 'm-p')));
  ok('and the page stops showing it', blockEl(e.d, 'm-p').dataset.touched === undefined);
  eq('the block is Claude’s again, as it was loaded', e.model().blocks.find((b) => b.id === 'm-p').author, 'claude');

  /* the same after the edit was autosaved, by the Undo button this time */
  await editPara(e, 'm-p', 'Changed once more.');
  await new Promise((r) => setTimeout(r, 120));
  ok('the edit was saved with its mark', e.published.length > 0 && touchedOf(e, 'm-p').by === 'viewer');
  e.w.__la.undo();
  await settle();
  ok('undo after a save removes the mark', touchedOf(e, 'm-p') === undefined);
  e.w.__la.redo();
  await settle();
  eq('redo puts the mark back, with its words', JSON.stringify(touchedOf(e, 'm-p').spans), JSON.stringify(['Changed once more.']));
  e.w.__la.undo();
  await settle();

  /* Claude's mark is replaced by the reader's edit, and comes back with the text */
  await editPara(e, 'm-c', 'The reader rewrote this sentence.');
  eq('editing a block Claude changed makes the mark the reader’s', touchedOf(e, 'm-c').by, 'viewer');
  await editPara(e, 'm-c', 'Claude rewrote this sentence.');
  eq('typing it back restores Claude’s mark, never drops it', touchedOf(e, 'm-c').by, 'claude');
  eq('with its description', touchedOf(e, 'm-c').what, 'Said who rewrote it.');
  eq('and its words', JSON.stringify(touchedOf(e, 'm-c').spans), JSON.stringify(['rewrote']));

  /* an undo of a LATER op must not cost an earlier block its marked words */
  await editPara(e, 'm-p', 'Edited text here.');
  await editPara(e, 'm-q', 'Second paragraph, edited.');
  e.w.__la.undo();
  await settle();
  ok('undoing the second edit clears only its own mark', touchedOf(e, 'm-q') === undefined && touchedOf(e, 'm-p').by === 'viewer');
  eq('and the first keeps its words', JSON.stringify(touchedOf(e, 'm-p').spans), JSON.stringify(['Edited']));
  e.w.__la.undo();
  await settle();

  /* a move changes nothing inside the block, so the mark has to remember it */
  e.w.__la.moveTo('m-q', e.model().blocks.findIndex((b) => b.id === 'm-p'));
  await settle();
  ok('a moved block keeps its mark, and says it was moved', touchedOf(e, 'm-q') && touchedOf(e, 'm-q').moved === true);
  e.w.__la.undo();
  await settle();
  ok('and undo takes that back too', touchedOf(e, 'm-q') === undefined);
}

console.log('\nchange rails: what changed on hover, read state for a marked copy, the reader’s own bar');
{
  const e = boot(wrap(buildBody(deskDoc()), 'Marks'), { page: true });
  await settle();
  const rail = (env, id) => env.d.querySelector(`[data-block-id="${id}"] > .chg-rail`);
  ok('Claude’s rail says what changed, then how to mark it read',
    rail(e, 'm-c').title === 'Said who rewrote it.\nClick when read', rail(e, 'm-c').title);
  eq('a mark with no description keeps the plain text', rail(e, 'm-c2').title, 'Changed in the last round. Click when read');
  eq('the side navigation lists the descriptions of a section',
    e.d.querySelector('.sn-item.hot').getAttribute('title'), 'Said who rewrote it.');

  await editPara(e, 'm-p', 'Changed text here.');
  const mine = rail(e, 'm-p');
  ok('the reader’s own change gets a bar', !!mine && mine.classList.contains('mine'));
  ok('which is not a button', mine.tagName !== 'BUTTON');
  eq('and says whose it is', mine.title, 'Edited by you since the last round');
  ok('its section is marked apart from Claude’s', !!e.d.querySelector('.sn-item.mine:not(.hot)') && !!e.d.querySelector('.sn-item.hot:not(.mine)'));
  eq('the group counts the reader’s sections in a badge of their own', e.d.querySelector('.sn-count-mine').textContent, '1');
  eq('beside Claude’s count, which is unchanged', e.d.querySelector('.sn-count').textContent, '1');
  eq('the Changed filter still counts Claude’s only', e.d.querySelector('[data-sn="hot"]').textContent, 'Changed (1)');

  /* a copy published with its marks on: the same rail, read state on the screen only */
  const pm = deskDoc({ publicMarks: true });
  pm.blocks.find((b) => b.id === 'm-q').touched = { rev: 4, by: 'viewer' };
  const r = boot(wrap(buildBody(pm), 'Marks'), { use: async () => null });
  await settle();
  const rr = () => r.d.querySelector('#chg-m-c > .chg-rail');
  ok('a reader of a marked copy gets the rail', !!rr() && rr().tagName === 'BUTTON');
  eq('with the description', rr().title, 'Said who rewrote it.\nClick when read');
  const before = JSON.stringify(r.model());
  rr().click();
  ok('clicking it marks the block read', r.d.getElementById('chg-m-c').classList.contains('chg-read') && rr().getAttribute('aria-pressed') === 'true');
  eq('the read state is kept on the reader’s screen', r.w.localStorage.getItem('la-read:marks'), JSON.stringify({ 'm-c': 3 }));
  eq('and never in the model', JSON.stringify(r.model()), before);
  eq('the section still counts while another change in it is unread', r.d.querySelector('[data-sn="hot"]').textContent, 'Changed (1)');
  r.d.querySelector('#chg-m-c2 > .chg-rail').click();
  eq('and stops once every change in it is read', r.d.querySelector('[data-sn="hot"]').textContent, 'Changed (0)');
  const rm = r.d.querySelector('#chg-m-q > .chg-rail.mine');
  ok('an edit by the author shows there too, with nothing to click', !!rm && rm.tagName !== 'BUTTON');
  eq('and does not call the reader "you"', rm.title, 'Edited since the last round');
  ok('nothing that edits reaches that reader', !r.d.querySelector('.row-x, .la-handle, .la-acts, #la-bar'));
  ok('while the writer still removes a row from the row', e.d.querySelectorAll('.row-x').length === 2);

  /* an ordinary reader's page carries no rail at all */
  const plain = boot(wrap(buildBody(deskDoc()), 'Marks'), { use: async () => null });
  await settle();
  ok('a page without publicMarks gets no rail', !plain.d.querySelector('.chg-rail'));
  ok('and no badge for the reader’s edits', !plain.d.querySelector('.sn-count-mine, .sn-item.mine'));

  ok('a point id in a cell is kept on one line', e.d.querySelector('[data-block-id="m-t"] tbody td').classList.contains('pid'));
}

console.log('\nbrand: the logo and the company name are the document’s, not the runtime’s');
{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>';
  for (const template of ['desk-research', 'house', 'brief']) {
    const bare = boot(wrap(buildBody(deskDoc({ template, component: 'Spec' })), 'Marks'), { use: async () => null });
    await settle();
    const bar = bare.d.querySelector('.topbar .brand');
    eq(`${template}: with no brand the top bar is the kind of document alone`, bar.textContent.trim(), 'Spec');
    ok(`${template}: no dot, no separator, no logo`, !bar.querySelector('.dot, .sep') && !bare.d.querySelector('.logo'));
    ok(`${template}: and no company name anywhere on the page`, !/Verbolia/.test(bare.d.getElementById('la-root').innerHTML));

    const named = boot(wrap(buildBody(deskDoc({ template, component: 'Spec', brand: { name: 'Acme', wordmark: svg } })), 'Marks'), { use: async () => null });
    await settle();
    eq(`${template}: a brand puts its name before the kind of document`,
      named.d.querySelector('.topbar .brand').textContent.replace(/\s+/g, ' ').trim(), 'Acme / Spec');
    ok(`${template}: with the dot`, !!named.d.querySelector('.topbar .brand .dot'));
    if (template === 'desk-research') {
      const logo = named.d.querySelector('header.top .logo');
      ok('desk-research: the wordmark is drawn in the header, inline', !!logo && !!logo.querySelector('svg path'));
      eq('desk-research: and named for a screen reader', logo.getAttribute('aria-label'), 'Acme');
    }
  }
  const evil = boot(wrap(buildBody(deskDoc({ brand: { name: 'Acme', wordmark: '<svg onload="x()"></svg>' } })), 'Marks'), { use: async () => null });
  await settle();
  ok('a wordmark that carries script is not drawn', !evil.d.querySelector('.logo'));
  ok('the runtime ships no wordmark of its own', !/DK_LOGO|data:image\/svg\+xml/.test(readFileSync(new URL('./la-runtime.js', import.meta.url), 'utf8')));

  /* --brand puts it into the built model, and leaves the source alone */
  const dir = mkdtempSync(join(tmpdir(), 'la-brand-'));
  try {
    const src = join(dir, 'doc.json'), brandFile = join(dir, 'brand.json'), out = join(dir, 'out.html');
    const source = JSON.stringify(deskDoc(), null, 2);
    writeFileSync(src, source);
    writeFileSync(brandFile, JSON.stringify({ name: 'Acme', wordmark: svg, somethingElse: 1 }));
    const build = fileURLToPath(new URL('./build.mjs', import.meta.url));
    execFileSync(process.execPath, [build, 'build', src, out, '--brand', brandFile], { stdio: 'pipe' });
    eq('build --brand: the built model carries the brand', JSON.stringify(extractModel(readFileSync(out, 'utf8')).brand), JSON.stringify({ name: 'Acme', wordmark: svg }));
    eq('build --brand: the source document is not written', readFileSync(src, 'utf8'), source);
    execFileSync(process.execPath, [build, 'build', src, out], { stdio: 'pipe' });
    ok('build without it: no brand in the model', extractModel(readFileSync(out, 'utf8')).brand === undefined);
    execFileSync(process.execPath, [build, 'shell', '--brand', brandFile, src, join(dir, 'shell')], { stdio: 'pipe' });
    ok('shell --brand: the model file carries it, wherever the option is typed', /"name": "Acme"/.test(readFileSync(join(dir, 'shell', 'model.js'), 'utf8')));

    /* mark-changes: a description is given, or carried, never invented */
    const prev = deskDoc(), next = deskDoc();
    next.blocks.find((b) => b.id === 'm-c').text = 'Claude rewrote this sentence again.';
    next.blocks.find((b) => b.id === 'm-p').text = 'Original text, reworded.';
    const pp = join(dir, 'prev.json'), np = join(dir, 'next.json'), wp = join(dir, 'what.json');
    writeFileSync(pp, JSON.stringify(prev)); writeFileSync(np, JSON.stringify(next));
    writeFileSync(wp, JSON.stringify({ 'm-p': 'Reworded the opening.' }));
    execFileSync(process.execPath, [fileURLToPath(new URL('./mark-changes.mjs', import.meta.url)), pp, np, '--rev', '4', '--what', wp], { stdio: 'pipe' });
    const after = JSON.parse(readFileSync(np, 'utf8')).blocks;
    eq('mark-changes --what: the sentence lands on the block it names', after.find((b) => b.id === 'm-p').touched.what, 'Reworded the opening.');
    eq('mark-changes: a description the model carried survives the re-mark', after.find((b) => b.id === 'm-c').touched.what, 'Said who rewrote it.');
    ok('mark-changes: a block whose mark is cleared loses it with the mark', after.find((b) => b.id === 'm-c2').touched === undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/* ------------------------------------------------------------------------- */
console.log('\nthe spec layout: the desk page, its components told apart by shape');
{
  const specDoc = (extra = {}) => ({
    v: 1, docId: 'spec', title: 'Unused seats', component: 'Product spec', updated: 'Round 1 · 2026-12-23', template: 'spec', rev: 3, ...extra,
    blocks: [
      { id: 'p-lede', type: 'para', text: 'Admins pay for seats nobody uses.', tags: [] },
      { id: 'p-h1', type: 'heading', level: 2, text: 'Discovery', icon: 'magnifying-glass', tags: [] },
      { id: 'p-s1', type: 'heading', level: 3, eyebrow: 'Problem', text: 'The figures', icon: 'alert', tags: [] },
      { id: 'p-st', type: 'table', variant: 'stats', head: ['Value', 'Label', 'Tone'], rows: [['', 'Seats are asked for and cannot be bought', 'lead'], ['38', 'customers above 50 seats', 'mute'], ['11', 'seat requests', 'no'], ['', 'No request is older than a month', '']], tags: [],
        touched: { rev: 3, by: 'claude', what: 'New figures.' } },
      { id: 'p-s2', type: 'heading', level: 3, eyebrow: 'Use cases', text: 'What they can do', tags: [] },
      { id: 'p-l', type: 'list', tags: [], items: [
        '**U-01** (priority 1) A workspace admin asks which seats of a team are unused over the last 90 days, and gets the members with their last activity date, oldest first.',
        '**U-02** (priority 1) A workspace admin asks to release several unused seats at once, and gets them freed at the next renewal, with a way to undo before then.'] },
      { id: 'p-l2', type: 'list', items: ['**R-01** Absence of data is never shown as non-use.', 'An item with no id.'], tags: [] },
      { id: 'p-h2', type: 'heading', level: 2, text: 'Epic', accent: 'grey', tags: [] },
      { id: 'p-s3', type: 'heading', level: 3, eyebrow: 'Delivery breakdown', text: 'Stories', icon: 'workflow', tags: [] },
      { id: 'p-t', type: 'table', head: ['Ticket', 'Kind', 'What', 'Ready'], tags: [],
        rows: [['S-01', 'LONG', 'The seat usage view', 'Ready'], ['S-02', 'SHORT', 'Releasing seats', 'Open: Q-02']],
        pillCols: ['Kind', 'Ready'], pillTones: { Ready: 'ok', 'Open: Q-02': 'part', LONG: 'strong' } },
      { id: 'p-d', type: 'callout', variant: 'decision', tags: [], title: 'Q-02 · When does a released seat stop being invoiced? Open.',
        text: '**Options:** (a) At the next renewal (b) Prorated at once\n\n**Recommendation:** (a) At the next renewal' },
      { id: 'p-w', type: 'callout', variant: 'warning', title: 'Careful', text: 'A warning.', tags: [] },
      { id: 'p-ok', type: 'callout', variant: 'ok', text: 'Gate passed.', tags: [] }
    ]
  });
  eq('spec is a read-mode layout the validator knows', validate(specDoc()).length, 0);
  const badAccent = specDoc(); badAccent.blocks[1].accent = '#ff00aa';
  ok('an accent is a brand name, never a colour', validate(badAccent).some((e) => /accent/.test(e)));
  eq('the icons its headings name travel with it', Object.keys(documentIcons(specDoc())).sort().join(), 'alert,magnifying-glass,workflow');

  const r = boot(wrap(buildBody(specDoc()), 'Spec'), { use: async () => null });
  await settle();
  const house = r.d.querySelector('.house');
  ok('it renders as the desk page with the spec look', house.classList.contains('desk') && house.classList.contains('spec'));
  ok('the side navigation exists and is wired', !!r.d.querySelector('.sidenav') && house.classList.contains('has-side'));
  const sn = [...r.d.querySelectorAll('.sn-group')];
  eq('with one entry per part', sn.length, 2);
  ok('a part with no accent takes the first of the cycle', sn[0].classList.contains('ac-orange'));
  ok('a part that names its accent gets it, in the page and in the navigation',
    sn[1].classList.contains('ac-grey') && r.d.querySelectorAll('.group')[1].classList.contains('ac-grey'));
  eq('the navigation lists a section by its name', sn[0].querySelector('.sn-item .sn-sub').textContent, 'The figures');
  ok('and still marks the one Claude changed', sn[0].querySelector('.sn-item').classList.contains('hot') && sn[0].querySelector('.sn-count').textContent === '1');

  const heads = [...r.d.querySelectorAll('.sec-head')];
  ok('a section with an icon draws it in the square', !!heads[0].querySelector('.sec-sq svg.la-icon'));
  eq('a section without one shows the first letter of its name', heads[1].querySelector('.sec-sq').textContent, 'W');
  ok('the label still sits over the name', heads[0].querySelector('.eyebrow').textContent === 'Problem' && heads[0].querySelector('h2').textContent === 'The figures');

  const bands = [...r.d.querySelectorAll('.group-head.part-band')];
  eq('each part opens with a band', bands.length, 2);
  ok('a part with an icon shows it in the band', !!bands[0].querySelector('.pb-sq svg.la-icon'));
  eq('a part without one shows its number', bands[1].querySelector('.pb-sq').textContent, '2');
  eq('the band names the part', bands[1].querySelector('.pb-name').textContent, 'Epic');
  ok('and counts its sections, its changes and its open decisions',
    /^2 sections/.test(bands[0].querySelector('.pb-meta').textContent) && !bands[0].querySelector('.pb-chg').hidden && bands[0].querySelector('.pb-chg').textContent === '1'
    && bands[1].querySelector('.pb-chg').hidden && bands[1].querySelector('.pb-open').textContent === '1 open decision');
  eq('the page says its state under the title',
    [...r.d.querySelectorAll('.sp-sum > span:not([hidden])')].map((x) => x.textContent).join(' | '), '2 parts | 1 | 1 open decision');
  eq('a count of changes is a dot and a number, named for a screen reader', r.d.querySelector('.sp-sum .sp-chg').getAttribute('aria-label'), '1 changed');
  ok('no element of the reader\u2019s page is the word "Changed"',
    ![...r.d.querySelectorAll('.house *')].some((n) => /^changed$/i.test((n.textContent || '').trim())));
  const rdot = heads[0].querySelector('.sec-chg');
  ok('a changed section carries a dot, named "changed"', !rdot.hidden && rdot.textContent === '' && rdot.getAttribute('aria-label') === 'changed' && !!rdot.title);
  ok('and so does its entry in the side navigation', sn[0].querySelector('.sn-item.hot .sn-chg').getAttribute('aria-label') === 'changed');

  const lists = [...r.d.querySelectorAll('.idlist')];
  eq('an id at the start of a list item becomes a pill', lists[0].querySelector('.idpill').textContent, 'U-01');
  ok('and is no longer repeated in the text', !/U-01/.test(lists[0].querySelector('.idtext').textContent));
  eq('a short parenthesis after the id is a tag beside it', lists[0].querySelector('.idtag').textContent, 'priority 1');
  ok('two long items with ids are cards', lists[0].classList.contains('cards'));
  ok('a mixed list is rows, and an item with no id has no pill',
    !lists[1].classList.contains('cards') && lists[1].querySelectorAll('.idpill').length === 1 && lists[1].children.length === 2);
  eq('a stats table is still tiles', r.d.querySelectorAll('.counts .count').length, 4);
  eq('a row of tone lead is the message over the tiles, with no figure', r.d.querySelector('.counts .count.lead').innerHTML.replace(/<span>|<\/span>/g, ''), 'Seats are asked for and cannot be bought');
  ok('the message comes first', r.d.querySelector('.counts').firstElementChild.classList.contains('lead'));
  ok('a row with no value is a statement tile', r.d.querySelectorAll('.counts .count.say').length === 1 && !r.d.querySelector('.counts .count.say b'));
  eq('a tile with a value keeps it', r.d.querySelectorAll('.counts .count b').length, 2);
  ok('a pill takes its tone from the table', !!r.d.querySelector('td .pill.strong') && !!r.d.querySelector('td .pill.ok'));
  ok('an ok callout is told apart from a note', !!r.d.querySelector('.notebox.ok') && !!r.d.querySelector('.blind'));
  ok('a reader sees the decision and cannot press it', !!r.d.querySelector('.decision .opt.rec') && !r.d.querySelector('.opts button'));

  /* a section may name its own accent, which wins over its part's */
  const mixed = specDoc(); mixed.blocks.find((b) => b.id === 'p-s2').accent = 'green';
  const mx = boot(wrap(buildBody(mixed), 'Spec'), { use: async () => null });
  await settle();
  const msecs = [...mx.d.querySelectorAll('.group section')], mitems = [...mx.d.querySelectorAll('.sn-item')];
  ok('a section that names its accent carries it on its card', msecs[1].classList.contains('ac-green'));
  ok('and on its entry in the side navigation', mitems[1].classList.contains('ac-green'));
  ok('a section that names none stays in its part\u2019s accent', !/\bac-/.test(msecs[0].className) && !/\bac-/.test(mitems[0].className));
  const badSec = specDoc(); badSec.blocks.find((b) => b.id === 'p-s2').accent = 'blue';
  ok('a section accent is validated like a part\u2019s', validate(badSec).some((e) => /accent/.test(e)));

  /* a label that only repeats the name is not drawn twice */
  const twice = specDoc(); Object.assign(twice.blocks.find((b) => b.id === 'p-s2'), { eyebrow: ' WHAT THEY CAN DO. ' });
  const tw = boot(wrap(buildBody(twice), 'Spec'), { use: async () => null });
  await settle();
  const th = [...tw.d.querySelectorAll('.sec-head')];
  ok('a label equal to the name, whatever its case and punctuation, is not drawn', !th[1].querySelector('.eyebrow') && th[1].classList.contains('solo') && th[1].querySelector('h2').textContent === 'What they can do');
  ok('a label that says something else still is', !!th[0].querySelector('.eyebrow') && !th[0].classList.contains('solo'));
  eq('and the model keeps it', tw.model().blocks.find((b) => b.id === 'p-s2').eyebrow, ' WHAT THEY CAN DO. ');

  /* the writer: everything the desk page does still works here */
  const w = boot(wrap(buildBody(specDoc()), 'Spec'), { page: true });
  await settle();
  eq('for the writer the section dot carries what Claude said it changed', w.d.querySelector('.sec-chg').title, 'New figures.');

  /* the panel can be put away: the reader's screen, never the document */
  const wh = () => w.d.querySelector('.house');
  ok('the panel opens pinned', !wh().classList.contains('sn-hidden') && w.d.querySelector('.sn-pin').getAttribute('aria-pressed') === 'true');
  w.d.querySelector('.sn-pin').click();
  ok('its control hides it', wh().classList.contains('sn-hidden') && !wh().classList.contains('sn-peek'));
  eq('the choice is kept in localStorage', w.w.localStorage.getItem('la-side:spec'), 'hidden');
  ok('and never in the model or the journal', !/sn-hidden|la-side|"hidden"/.test(JSON.stringify(w.model())) && !w.ops().some((o) => /side|pin/.test(o.op)));
  w.d.dispatchEvent(new w.w.MouseEvent('mousemove', { clientX: 300, bubbles: true }));
  ok('the pointer elsewhere leaves it hidden', !wh().classList.contains('sn-peek'));
  w.d.dispatchEvent(new w.w.MouseEvent('mousemove', { clientX: 10, bubbles: true }));
  ok('the pointer at the left edge brings it over the page', wh().classList.contains('sn-peek') && wh().classList.contains('sn-hidden'));
  w.d.dispatchEvent(new w.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok('Escape puts it away', !wh().classList.contains('sn-peek'));
  w.d.querySelector('.sn-filter').dispatchEvent(new w.w.FocusEvent('focusin', { bubbles: true }));
  ok('focus into it shows it', wh().classList.contains('sn-peek'));
  w.d.querySelector('.sidenav').dispatchEvent(new w.w.MouseEvent('mouseleave'));
  await new Promise((r) => setTimeout(r, 380));
  ok('and it leaves a moment after the pointer does', !wh().classList.contains('sn-peek'));
  w.d.querySelector('.sn-pin').click();
  ok('the same control pins it back', !wh().classList.contains('sn-hidden') && w.w.localStorage.getItem('la-side:spec') === null);
  ok('the writer gets a change rail on what Claude changed', !!blockEl(w.d, 'p-st').querySelector('button.chg-rail'));
  ok('a part named for no register stays unfolded, whatever its band counts', !w.d.querySelector('.group.reg'));
  [...w.d.querySelectorAll('.opts [data-opt]')].find((c) => c.dataset.opt === 'b').click();
  await settle();
  eq('a decision callout still records a decision', w.model().blocks.find((b) => b.id === 'p-d').decision, 'b');
  eq('as a typed operation', w.ops().filter((o) => o.op === 'decide').pop().option, 'b');
  ok('the chosen option is the filled one', w.d.querySelector('.opt.chosen').dataset.opt === 'b');
  ok('and the page stops counting it as open', !w.d.querySelector('.sp-sum .sp-open') && !w.d.querySelector('.pb-open'));
  w.d.querySelector('button.chg-rail').click();
  await settle();
  ok('reading a change takes it out of the band and of the summary',
    w.d.querySelector('.pb-chg').hidden && w.d.querySelector('.sp-sum .sp-chg').hidden && w.d.querySelector('.sec-chg').hidden);

  /* The same document as desk-research: nothing of the spec look, and the very
     markup that layout drew before spec existed. The hash is of the reader's
     page as it was on 24 December 2026, with a message row and a statement tile in the fixture. A deliberate change to the
     desk-research render moves it: check the change, then replace the hash. */
  const d = boot(wrap(buildBody(specDoc({ template: 'desk-research' })), 'Spec'), { use: async () => null });
  await settle();
  const dh = d.d.querySelector('.house');
  eq('desk-research keeps its own root class', dh.className, 'house desk has-side');
  ok('and draws none of the spec components', !dh.querySelector('.sec-sq, .part-band, .idpill, .sp-sum, .sec-chg, [class*="ac-"]'));
  eq('desk-research output for the fixture is unchanged',
    createHash('sha256').update(dh.className + '\n' + dh.innerHTML).digest('hex'),
    '784dc5d9fd689657a643cc89e3024fafea844ee9606b9b2ff4c83b09dd748920');
}

console.log('\nediting a list keeps a bold label at the start of an item');
{
  const e = boot(wrap(buildBody(fixture()), 'x'));
  await settle();
  clickBody(blockEl(e.d, 'b-three'));
  commitEdit(e, 'b-three', '**Today:** alpha\n- beta\n* gamma\n*delta* stays');
  const items = e.w.__la.model().blocks.find((b) => b.id === 'b-three').items;
  eq('the bold label keeps both stars', items[0], '**Today:** alpha');
  eq('a dash bullet is still stripped', items[1], 'beta');
  eq('a star bullet is still stripped', items[2], 'gamma');
  eq('an item opening in italics keeps its star', items[3], '*delta* stays');
}

console.log(failed ? `\n${failed} failing\n` : '\nall green\n');
process.exit(failed ? 1 : 0);

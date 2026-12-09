import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCsv, importRoster, validateData, rosterErrors, contentHash,
  printReasons, productionErrors, renderPrint, escapeHtml
} from './badge-tools.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const original = JSON.parse(await readFile(resolve(root, 'guests.example.json'), 'utf8'));
const csv = await readFile(resolve(root, original.event.source_csv), 'utf8');
const clone = () => structuredClone(original);
const fixtureLayout = {
  unit: 'mm', sheet_width: 216, sheet_height: 279,
  badge_width: 100, badge_height: 65, columns: 2, rows: 4,
  margin_top: 5, margin_left: 5, gap_x: 3, gap_y: 3,
  safe_inset: 5, stock_reference: 'TEST FIXTURE ONLY - not actual stock'
};

function approve(data, guest) {
  data.approvals[guest.id] = {
    reviewer: 'Test fixture', reviewed_at: '2026-12-09T18:00:00Z',
    content_hash: contentHash(data, guest), special_review_completed: false
  };
}

test('CSV parser preserves BOM, quoted commas, escaped quotes, CRLF and non-ASCII names', () => {
  const rows = parseCsv('\uFEFFguest_id,name,first_name,last_name\r\nx1,"Ana ""A"", Example",Ana,Example\r\nx2,"João\nSilva",João,Silva\r\n');
  assert.equal(rows[0].name, 'Ana "A", Example');
  assert.equal(rows[1].name, 'João\nSilva');
  assert.equal(rows[1].first_name, 'João');
});

test('malformed CSV and duplicate registration IDs fail explicitly', () => {
  for (const text of [
    'guest_id,name,first_name,last_name\nx,"unfinished,,',
    'guest_id,name,first_name,last_name\nx,"Name"oops,A,B',
    'guest_id,name,first_name,last_name\nx,Name,A',
    'guest_id,name,first_name,last_name\nx,A,A,B\nx,B,B,C',
    'guest_id,name,first_name,first_name\nx,A,A,A'
  ]) assert.throws(() => parseCsv(text), /CSV/);
});

test('example data covers every synthetic registration exactly once', () => {
  assert.deepEqual(validateData(original).errors, []);
  assert.deepEqual(rosterErrors(original, parseCsv(csv)), []);
  assert.equal(original.guests.length, 4);
  assert.equal(original.guests.flatMap(g => g.registration_ids).length, 5);
  assert.equal(original.guests.find(g => g.id === 'demo-alex').registration_ids.length, 2);
  assert.equal(original.guests.find(g => g.id === 'demo-river').last_name, null);
});

test('future-event import strips contacts, resets approvals and does not auto-merge names', () => {
  const data = importRoster(csv, original, original.event.source_csv);
  assert.equal(data.guests.length, 5);
  assert.equal(data.guests.filter(g => g.first_name === 'Alex').length, 2);
  assert.equal(data.guests.find(g => g.first_name === 'Jordan').last_name, 'Sample');
  assert.equal(data.guests.find(g => g.first_name === 'River').last_name, null);
  assert.deepEqual(data.approvals, {});
  assert.deepEqual(data.sources, {});
  assert.equal(data.event.print_layout, null);
  assert.ok(data.guests.every(g => g.tags.length === 3 && g.tags.every(tag => tag === null)));
  assert.doesNotMatch(JSON.stringify(data.guests), /@|phone_number|checked_in_at|approval_status/);
  assert.deepEqual(validateData(data).errors, []);
  const contacts = importRoster('guest_id,name,first_name,last_name,email,phone_number\ncontact-1,Example Person,Example,Person,private@example.org,555-0100', original, 'roster.example.csv');
  assert.doesNotMatch(JSON.stringify(contacts.guests), /private@example|555-0100|phone_number|"email"/);
  const displayName = importRoster('guest_id,name,first_name,last_name\nname-1,Example Person,,', original, 'roster.example.csv');
  assert.equal(displayName.guests[0].first_name, 'Example');
  assert.equal(displayName.guests[0].last_name, 'Person');
});

test('wrong tag count, four-word tags and duplicate tags are rejected', () => {
  for (const tags of [
    ['Only', 'Two'],
    ['One two three four', 'Ethics', 'Art'],
    ['Ethics', ' ethics ', 'Art']
  ]) {
    const data = clone();
    data.guests[0].tags = tags;
    assert.ok(validateData(data).errors.length);
  }
});

test('unknowns remain three null slots, never printable empty strings or fabricated tags', () => {
  const unknown = original.guests.find(g => g.id === 'demo-casey');
  assert.deepEqual(unknown.tags, [null, null, null]);
  assert.ok(printReasons(original, unknown).some(reason => reason.includes('incomplete')));
  const data = clone();
  data.guests[0].tags[0] = null;
  assert.ok(validateData(data).errors.some(reason => reason.includes('three tags')));
});

test('lost registrations, duplicate registration ownership and missing evidence fail validation', () => {
  const rows = parseCsv(csv);
  const data = clone();
  data.guests[0].registration_ids[0] = 'not-a-source-registration';
  assert.ok(rosterErrors(data, rows).some(error => error.includes('Missing')));
  assert.ok(rosterErrors(data, rows).some(error => error.includes('Unknown')));
  data.guests[0].registration_ids = data.guests[1].registration_ids;
  assert.ok(validateData(data).errors.some(error => error.includes('more than once')));
  const missingSource = clone();
  missingSource.guests[0].source_ids = ['missing-source'];
  assert.ok(validateData(missingSource).errors.some(error => error.includes('unknown source')));
});

test('a candidate or organization cannot become printable by adding an approval', () => {
  const data = clone();
  data.guests[2].match_status = 'candidate';
  data.guests[3].entity_kind = 'organization';
  data.guests[3].match_status = 'organization';
  for (const guest of data.guests.filter(g => ['candidate', 'organization'].includes(g.match_status))) {
    approve(data, guest);
    assert.ok(printReasons(data, guest).length > 0);
  }
});

test('content approval is invalidated by tag or supporting-source changes', () => {
  const data = clone();
  const guest = data.guests[0];
  approve(data, guest);
  assert.deepEqual(printReasons(data, guest), []);
  guest.tags[0] = 'AI ethics';
  assert.ok(printReasons(data, guest).some(reason => reason.includes('stale')));
  guest.tags = [...original.guests[0].tags];
  data.sources['demo-background'].label = 'Changed evidence';
  assert.ok(printReasons(data, guest).some(reason => reason.includes('stale')));
});

test('optional personal graphics and special permissions require explicit approval', () => {
  const data = clone();
  const guest = data.guests.find(g => g.id === 'demo-jordan');
  approve(data, guest);
  assert.ok(printReasons(data, guest).some(reason => reason.includes('graphic')));
  guest.graphic.approved = true;
  guest.special_review = 'Test permission requirement';
  approve(data, guest);
  assert.ok(printReasons(data, guest).some(reason => reason.includes('permission')));
  data.approvals[guest.id].special_review_completed = true;
  assert.deepEqual(printReasons(data, guest), []);
});

test('unset print stock and unapproved brands/fonts block production, not research validation', async () => {
  assert.deepEqual(validateData(original).errors, []);
  const reasons = productionErrors(original);
  assert.ok(reasons.some(reason => reason.includes('stock')));
  assert.ok(reasons.some(reason => reason.includes('Brand')));
  assert.ok(reasons.some(reason => reason.includes('font')));
  await assert.rejects(renderPrint(original, root), /Production export blocked/);
});

test('impossible stock geometry and unsafe inset are rejected', () => {
  for (const patch of [{ sheet_width: 150 }, { sheet_height: 150 }, { safe_inset: 33 }, { columns: 0 }]) {
    const data = clone();
    data.event.print_layout = { ...fixtureLayout, ...patch };
    assert.ok(validateData(data).errors.length);
  }
});

test('final export uses actual millimeters, selected approved guests and visible graphic attribution', async () => {
  const data = clone();
  data.event.print_layout = { ...fixtureLayout };
  data.event.brand_approved = true;
  data.event.font_approved = true;
  const selected = [data.guests[0], data.guests[1]];
  selected[1].graphic.approved = true;
  for (const guest of selected) approve(data, guest);
  const html = await renderPrint(data, root, selected);
  assert.match(html, /size:216mm 279mm/);
  assert.match(html, /width:100mm;height:65mm/);
  assert.equal((html.match(/data-guest=/g) || []).length, 2);
  assert.match(html, /Palette: Lucide \/ ISC/);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(html, /data:image\/png;base64,/);
  assert.doesNotMatch(html, /background_summary|private@example|Candidate only/);
});

test('long names and user text are escaped, never clipped or executed as markup', async () => {
  assert.equal(escapeHtml('<script>"&'), '&lt;script&gt;&quot;&amp;');
  const data = clone();
  data.event.print_layout = { ...fixtureLayout };
  data.event.brand_approved = true;
  data.event.font_approved = true;
  const guest = data.guests[0];
  guest.first_name = '<script>alert(1)</script>';
  guest.last_name = 'Long Demonstration Family Name';
  approve(data, guest);
  const html = await renderPrint(data, root, [guest]);
  assert.match(html, /&lt;script&gt;alert/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /text-overflow:ellipsis|line-clamp|overflow:hidden/);
});

test('all front designs retain the mono host without loading or rendering the colored ETC logo', async () => {
  for (const design of ['ivory', 'wine', 'editorial']) {
    const data = clone();
    data.event.design = design;
    data.event.print_layout = { ...fixtureLayout };
    data.event.brand_approved = true;
    data.event.font_approved = true;
    data.brand.ethical_tech_colab.logo = 'assets\\unused-logo-not-needed.png';
    const guest = data.guests[0];
    approve(data, guest);
    const html = await renderPrint(data, root, [guest]);
    const header = html.match(/<header class="badge-header">([\s\S]*?)<\/header>/)[1];
    assert.match(header, /<span>THE UNCOMMON ROOM<\/span>/);
    assert.match(header, /class="host"[^>]*><span>ETHICAL<\/span><span>TECH<\/span><span>COLAB<\/span>/);
    assert.doesNotMatch(html, /colab-image|Ethical Tech CoLab logo|data:image\/png;base64,/);
    assert.match(html, /@font-face\{font-family:"JetBrains Mono";src:url\('data:font\/ttf;base64,/);
    assert.match(html, /font-src data:/);
    assert.match(html, /SIL OPEN FONT LICENSE Version 1\.1/);
  }
});

test('every design has a guest-free reverse with stacked room name and URL inside the footer below the rule', async () => {
  for (const design of ['ivory', 'wine', 'editorial']) {
    const data = clone();
    data.event.design = design;
    data.event.print_layout = { ...fixtureLayout };
    data.event.brand_approved = true;
    data.event.font_approved = true;
    const selected = [data.guests[0], data.guests[1]];
    selected[1].graphic.approved = true;
    selected.forEach(guest => approve(data, guest));
    const html = await renderPrint(data, root, selected, 'back');
    assert.equal((html.match(/data-side="back"/g) || []).length, selected.length);
    assert.doesNotMatch(html, /data-side="front"|Alex|Jordan|guest-name">/);
    assert.match(html, /class="room-image back-mark"/);
    assert.match(html, /class="back-title"><span>THE<\/span><span>UNCOMMON<\/span><span>ROOM<\/span>/);
    assert.match(html, /<footer class="badge-footer"><a class="back-url" href="https:\/\/ethical-tech-colab\.github\.io\/website\/">ethical-tech-colab\.github\.io\/website\/<\/a><\/footer>/);
    assert.doesNotMatch(html, /colab-image|Ethical Tech CoLab logo|data:image\/png;base64,/);
  }
});

test('missing embedded font or license fails explicitly rather than quietly substituting', async () => {
  const data = clone();
  data.event.print_layout = { ...fixtureLayout };
  data.event.brand_approved = true;
  data.event.font_approved = true;
  const guest = data.guests[0];
  data.brand.style.mono_font.path = 'assets\\missing-font.ttf';
  approve(data, guest);
  await assert.rejects(renderPrint(data, root, [guest]), /ENOENT/);
  data.brand.style.mono_font.path = original.brand.style.mono_font.path;
  data.brand.style.mono_font.license_path = 'assets\\missing-font-license.txt';
  approve(data, guest);
  await assert.rejects(renderPrint(data, root, [guest]), /ENOENT/);
});

test('calendar errors, unknown fields and active URL schemes are rejected', () => {
  for (const mutate of [
    data => { data.event.date = '2026-02-31'; },
    data => { data.guests[0].email = 'should-not-be-here'; },
    data => { data.guests[0].profile_url = 'javascript:alert(1)'; },
    data => { data.brand.style.serif = 'serif; color:red'; }
  ]) {
    const data = clone();
    mutate(data);
    assert.ok(validateData(data).errors.length);
  }
});

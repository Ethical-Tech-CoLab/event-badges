import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { dirname, resolve, relative, extname, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const toolRoot = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(await readFile(resolve(toolRoot, 'badge.schema.json'), 'utf8'));
const designs = [
  ['ivory', '01 / Ivory Invitation', 'Closest to the invitation. Warm paper, quiet rules and generous serif names. Recommended.'],
  ['wine', '02 / Wine Salon', 'A wine-colored field with ivory names. Strong contrast; requires reliable color printing.'],
  ['editorial', '03 / Editorial Split', 'A wine masthead above an ivory name field. A more structured, editorial treatment.']
];

export function parseCsv(text, { requiredHeaders = ['guest_id', 'name', 'first_name', 'last_name'], validateIds = true, normalizeHeaders = false } = {}) {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  const input = text.replace(/^\uFEFF/, '');
  const pushField = () => { row.push(field); field = ''; closed = false; };
  const pushRow = () => {
    pushField();
    if (row.some(cell => cell !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === ',' || c === '\n' || c === '\r') {
      if (c === ',') pushField();
      else { pushRow(); if (c === '\r' && input[i + 1] === '\n') i++; }
    } else if (c === '"' && !field && !closed) {
      quoted = true;
    } else {
      if (closed || c === '"') throw new Error('Malformed CSV: unexpected text or quote outside a quoted field.');
      field += c;
    }
  }
  if (quoted) throw new Error('Malformed CSV: unterminated quoted field.');
  if (field || row.length || closed) pushRow();
  if (!rows.length) throw new Error('CSV is empty.');
  const [originalHeaders, ...body] = rows;
  const headers = normalizeHeaders ? originalHeaders.map(header => header.trim().toLowerCase().replace(/[\s-]+/g, '_')) : originalHeaders;
  if (new Set(headers).size !== headers.length) throw new Error('CSV contains duplicate column names.');
  for (const header of requiredHeaders) {
    if (!headers.includes(header)) throw new Error(`CSV is missing required column ${header}.`);
  }
  const records = body.map((cells, index) => {
    if (cells.length !== headers.length) throw new Error(`CSV record ${index + 2} has the wrong column count.`);
    return Object.fromEntries(headers.map((key, j) => [key, cells[j]]));
  });
  const ids = records.map(record => record.guest_id);
  if (validateIds && (ids.some(id => !id.trim()) || new Set(ids).size !== ids.length)) {
    throw new Error('CSV registration IDs must be nonempty and unique.');
  }
  return records;
}

// Validates the JSON Schema keywords used by the bundled, dependency-free contract.
export function schemaErrors(value, rule = schema, path = '$') {
  if (value === null && Array.isArray(rule.type) && rule.type.includes('null')) return [];
  if (rule.$ref) {
    const target = rule.$ref.split('/').slice(1).reduce((node, key) => node[key], schema);
    return schemaErrors(value, target, path);
  }
  const errors = [];
  const types = rule.type ? [].concat(rule.type) : [];
  const isType = type => type === 'null' ? value === null
    : type === 'array' ? Array.isArray(value)
    : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
    : type === 'integer' ? Number.isInteger(value)
    : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : typeof value === type;
  if (types.length && !types.some(isType)) return [`${path}: expected ${types.join(' or ')}.`];
  if (rule.enum && !rule.enum.includes(value)) errors.push(`${path}: unexpected value.`);
  if (typeof value === 'string') {
    if (rule.minLength && value.trim().length < rule.minLength) errors.push(`${path}: must not be blank.`);
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) errors.push(`${path}: invalid format.`);
    if (rule.format === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) {
      errors.push(`${path}: invalid calendar date.`);
    }
    if (rule.format === 'date-time' && (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value)))) {
      errors.push(`${path}: invalid timestamp.`);
    }
    if (rule.format === 'uri') {
      let url;
      try { url = new URL(value); } catch { errors.push(`${path}: invalid URL.`); }
      if (url && !['https:', 'http:'].includes(url.protocol)) errors.push(`${path}: only public HTTP(S) URLs are allowed.`);
    }
  }
  if (typeof value === 'number') {
    if (rule.minimum !== undefined && value < rule.minimum) errors.push(`${path}: below minimum.`);
    if (rule.exclusiveMinimum !== undefined && value <= rule.exclusiveMinimum) errors.push(`${path}: must be greater than ${rule.exclusiveMinimum}.`);
  }
  if (Array.isArray(value)) {
    if (rule.minItems !== undefined && value.length < rule.minItems) errors.push(`${path}: too few items.`);
    if (rule.maxItems !== undefined && value.length > rule.maxItems) errors.push(`${path}: too many items.`);
    value.forEach((item, index) => errors.push(...schemaErrors(item, rule.items || {}, `${path}[${index}]`)));
  } else if (value !== null && typeof value === 'object') {
    for (const key of rule.required || []) if (!(key in value)) errors.push(`${path}.${key}: required.`);
    for (const [key, item] of Object.entries(value)) {
      const property = rule.properties?.[key];
      if (property) errors.push(...schemaErrors(item, property, `${path}.${key}`));
      else if (rule.additionalProperties === false) errors.push(`${path}.${key}: unknown field.`);
      else if (rule.additionalProperties && typeof rule.additionalProperties === 'object') {
        errors.push(...schemaErrors(item, rule.additionalProperties, `${path}.${key}`));
      }
    }
  }
  return errors;
}

export function validateData(data) {
  const errors = schemaErrors(data);
  const warnings = [];
  if (errors.length) return { errors, warnings };
  const ids = new Set(), registrations = new Set();
  for (const g of data.guests) {
    if (ids.has(g.id)) errors.push(`Duplicate guest ID: ${g.id}.`);
    ids.add(g.id);
    for (const id of g.registration_ids) {
      if (registrations.has(id)) errors.push(`Registration appears more than once: ${id}.`);
      registrations.add(id);
    }
    const definedTags = g.tags.filter(tag => tag !== null);
    if (definedTags.some(tag => tag.trim().split(/\s+/u).length > 3)) errors.push(`${g.id}: tags must contain one to three words.`);
    if (new Set(definedTags.map(tag => tag.trim().toLowerCase())).size !== definedTags.length) errors.push(`${g.id}: duplicate tags.`);
    for (const id of g.source_ids) if (!data.sources[id]) errors.push(`${g.id}: unknown source ${id}.`);
    if (g.entity_kind === 'organization' && g.match_status !== 'organization') errors.push(`${g.id}: organization needs a named representative, not a person match.`);
    if (g.entity_kind === 'person' && g.match_status === 'organization') errors.push(`${g.id}: person cannot have organization match status.`);
    if (g.match_status === 'matched' && (!g.last_name?.trim() || !g.title?.trim() || definedTags.length !== 3 || !g.source_ids.length)) {
      errors.push(`${g.id}: matched records need a surname, title, three tags and supporting sources.`);
    }
    if (g.graphic) {
      if (!data.graphics[g.graphic.asset_id]) errors.push(`${g.id}: unknown graphic.`);
      if (!g.source_ids.includes(g.graphic.evidence_source_id)) errors.push(`${g.id}: graphic evidence must be one of the guest's sources.`);
    }
    if (g.match_status !== 'matched') warnings.push(`${g.id}: ${g.match_status}; do not print as a verified profile.`);
    if (g.tags.includes(null)) warnings.push(`${g.id}: background/tag slots intentionally incomplete.`);
  }
  const additional = (data.additional_registrations || []).map(row => row.id);
  if (new Set(additional).size !== additional.length) errors.push('Duplicate supplementary registration IDs.');
  for (const id of additional) if (!registrations.has(id)) errors.push(`Supplementary registration has no profile: ${id}.`);
  if (registrations.size !== registrationCount(data)) errors.push('Registration count does not equal source CSV plus supplementary registrations.');
  for (const id of Object.keys(data.approvals)) if (!ids.has(id)) errors.push(`Approval refers to unknown guest ${id}.`);
  for (const id of Object.keys(data.graphics)) {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) errors.push(`Invalid graphic asset ID: ${id}.`);
  }
  for (const stack of [data.brand.style.serif, data.brand.style.sans, data.brand.style.mono]) {
    if (/[;{}<>\\@]/u.test(stack)) errors.push('Font stacks may not contain CSS markup.');
  }
  if (data.event.print_layout) errors.push(...layoutErrors(data.event.print_layout));
  if (!data.event.print_layout) warnings.push('Print geometry is not supplied. Previews are not production sheets.');
  if (!data.event.brand_approved) warnings.push('CoLab wordmark and invitation-derived room mark need brand approval.');
  if (!data.event.font_approved) warnings.push('Actual installed typeface needs approval on the print computer.');
  return { errors, warnings };
}

export function layoutErrors(l) {
  const errors = [];
  if (l.margin_left + l.columns * l.badge_width + (l.columns - 1) * l.gap_x > l.sheet_width + 0.001) errors.push('Label columns exceed sheet width.');
  if (l.margin_top + l.rows * l.badge_height + (l.rows - 1) * l.gap_y > l.sheet_height + 0.001) errors.push('Label rows exceed sheet height.');
  if (2 * l.safe_inset >= Math.min(l.badge_width, l.badge_height)) errors.push('Safe inset consumes the badge.');
  return errors;
}

export function rosterErrors(data, rows) {
  const original = new Set(rows.map(row => row.guest_id));
  const additional = (data.additional_registrations || []).map(row => row.id);
  const expected = new Set([...original, ...additional]);
  const actual = new Set(data.guests.flatMap(g => g.registration_ids));
  return [
    ...additional.filter(id => original.has(id)).map(id => `Supplementary registration duplicates original CSV: ${id}.`),
    ...[...expected].filter(id => !actual.has(id)).map(id => `Missing source registration ${id}.`),
    ...[...actual].filter(id => !expected.has(id)).map(id => `Unknown source registration ${id}.`),
    ...(rows.length !== data.event.source_registration_count ? ['CSV row count changed; re-import and reconcile explicitly.'] : [])
  ];
}

export function registrationCount(data) {
  return data.event.source_registration_count + (data.additional_registrations?.length || 0);
}

export function contentHash(data, guest) {
  return createHash('sha256').update(JSON.stringify({
    guest,
    sources: guest.source_ids.map(id => [id, data.sources[id]]),
    event: { id: data.event.id, name: data.event.name, date: data.event.date },
    brands: data.brand,
    graphic: guest.graphic ? data.graphics[guest.graphic.asset_id] : null
  })).digest('hex');
}

export function printReasons(data, guest, requireApproval = true) {
  const reasons = [];
  if (guest.entity_kind !== 'person') reasons.push('a named individual is required');
  if (guest.match_status !== 'matched') reasons.push(`identity is ${guest.match_status}`);
  if (!guest.last_name?.trim() || !guest.title?.trim() || guest.tags.some(tag => !tag?.trim())) reasons.push('name, title or tags incomplete');
  if (!guest.source_ids.length) reasons.push('no supporting sources');
  if (guest.graphic && !guest.graphic.approved) reasons.push('optional graphic is not approved; approve it or remove it');
  if (requireApproval) {
    const approval = data.approvals[guest.id];
    if (!approval) reasons.push('organizer/guest review pending');
    else {
      if (approval.content_hash !== contentHash(data, guest)) reasons.push('approval is stale after a content change');
      if (guest.special_review && !approval.special_review_completed) reasons.push('special permission review incomplete');
    }
  }
  return reasons;
}

export function importRoster(text, template, sourceCsv) {
  const rows = parseCsv(text);
  const names = new Map();
  for (const row of rows) {
    const key = row.name.trim().toLowerCase();
    names.set(key, (names.get(key) || 0) + 1);
  }
  const data = structuredClone(template);
  data.event = {
    ...data.event, id: 'new-event', name: 'UNTITLED EVENT', date: null, location: null,
    invitation_url: null, research_date: new Date().toISOString().slice(0, 10),
    source_csv: sourceCsv, source_registration_count: rows.length, print_layout: null,
    brand_approved: false, font_approved: false
  };
  data.sources = {};
  data.approvals = {};
  delete data.additional_registrations;
  data.guests = rows.map(row => {
    const inferred = !row.first_name.trim();
    const parts = row.name.trim().split(/\s+/u);
    const first = row.first_name.trim() || parts.shift();
    if (!first) throw new Error(`Registration ${row.guest_id} has no usable name.`);
    const last = row.last_name.trim() || (inferred && parts.length ? parts.join(' ') : null);
    return {
      id: `guest-${row.guest_id.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`,
      registration_ids: [row.guest_id], entity_kind: 'person',
      first_name: first, last_name: last, title: null, organization: null,
      tags: [null, null, null],
      background_summary: 'Not researched. Guest or organizer confirmation required.',
      profile_url: null, match_status: 'unresolved',
      match_notes: [
        inferred ? 'Name split from display name; confirm preferred first/last spelling.' : 'Structured registration name retained; confirm preferred spelling.',
        names.get(row.name.trim().toLowerCase()) > 1 ? 'Exact-name duplicate candidate: not automatically merged.' : '',
        !last ? 'Surname missing.' : ''
      ].filter(Boolean).join(' '),
      source_ids: [], search_query: `"${row.name.trim() || [first, last].filter(Boolean).join(' ')}"`,
      graphic: null, special_review: null
    };
  });
  return data;
}

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

async function assetUri(root, asset) {
  const path = resolve(root, asset.replaceAll('\\', sep));
  const rel = relative(root, path);
  if (isAbsolute(asset) || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error(`Asset must be inside the dataset directory: ${asset}`);
  const type = { '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ttf': 'font/ttf' }[extname(path).toLowerCase()];
  if (!type) throw new Error(`Unsupported badge asset: ${asset}`);
  return `data:${type};base64,${(await readFile(path)).toString('base64')}`;
}

async function loadAssets(data, root) {
  const entries = [
    ['room', data.brand.uncommon_room.logo],
    ['mono', data.brand.style.mono_font.path],
    ...Object.entries(data.graphics).map(([id, asset]) => [id, asset.path])
  ];
  const assets = Object.fromEntries(await Promise.all(entries.map(async ([id, path]) => [id, await assetUri(root, path)])));
  await Promise.all(Object.values(data.graphics).map(asset => access(resolve(root, asset.license_path.replaceAll('\\', sep)))));
  assets.monoLicense = await readFile(resolve(root, data.brand.style.mono_font.license_path.replaceAll('\\', sep)), 'utf8');
  return assets;
}

function hostWordmark(data) {
  return `<div class="host" aria-label="${escapeHtml(data.brand.ethical_tech_colab.name)}">${data.brand.ethical_tech_colab.name.trim().split(/\s+/u).map(word => `<span>${escapeHtml(word.toUpperCase())}</span>`).join('')}</div>`;
}

function badge(data, guest, design, production = false) {
  const e = escapeHtml;
  const graphic = guest.graphic && (guest.graphic.approved || !production) ? data.graphics[guest.graphic.asset_id] : null;
  return `<article class="badge ${design}" data-side="front" data-guest="${e(guest.id)}" aria-label="Front badge for ${e(guest.first_name)} ${e(guest.last_name)}">
    <header class="badge-header"><div class="room-brand"><span class="room-image" role="img" aria-label="Uncommon Room logo"></span><span>${e(data.brand.uncommon_room.name)}</span></div>
    ${hostWordmark(data)}</header>
    <div class="badge-content"><h2 class="guest-name"><span class="first-name">${e(guest.first_name)}</span><span class="last-name">${e(guest.last_name || '[surname pending]')}</span></h2>
    <div class="role"><p class="job-title">${e(guest.title || '[title pending]')}</p>${guest.organization ? `<p class="organization">${e(guest.organization)}</p>` : ''}</div></div>
    <footer class="badge-footer"><div class="footer-details"><ul class="tags">${guest.tags.map(tag => `<li>${e(tag || '[tag pending]')}</li>`).join('')}</ul>
    ${graphic ? `<div class="personal"><span class="graphic-image graphic-${e(guest.graphic.asset_id)}" role="img" aria-label="${e(guest.graphic.caption)}"></span><span>${e(guest.graphic.caption)}</span><small>${e(graphic.attribution)}</small></div>` : ''}</div></footer>
  </article>`;
}

function badgeBack(data, design) {
  const e = escapeHtml;
  return `<article class="badge badge-back ${design}" data-side="back" aria-label="Back badge for ${e(data.brand.uncommon_room.name)}">
    <div class="back-content"><span class="room-image back-mark" role="img" aria-label="Uncommon Room logo"></span>
    <h2 class="back-title">${data.brand.uncommon_room.name.trim().split(/\s+/u).map(word => `<span>${e(word)}</span>`).join('')}</h2></div>
    <footer class="badge-footer"><a class="back-url" href="${e(data.brand.website_url)}">${e(data.brand.website_url.replace(/^https?:\/\//u, ''))}</a></footer>
  </article>`;
}

function css(data, assets) {
  const s = data.brand.style;
  return `
  /* ${assets.monoLicense.replaceAll('*/', '* /')} */
  @font-face{font-family:"JetBrains Mono";src:url('${assets.mono}') format('truetype');font-style:normal;font-weight:400;font-display:block}
  :root{--paper:${s.paper};--paper-light:${s.paper_light};--ink:${s.ink};--wine:${s.wine};--serif:${s.serif};--sans:${s.sans};--mono:${s.mono}}
  *{box-sizing:border-box}body{margin:0;background:#e6e1d8;color:var(--ink);font-family:var(--sans);line-height:1.5}
  main{max-width:1120px;margin:auto;padding:40px 32px 64px}h1{font:400 44px/1.05 var(--serif);letter-spacing:-.025em;margin:12px 0 16px}
  h2{font:400 27px/1.15 var(--serif)}h3{margin:0 0 8px}p{margin:8px 0}a{color:var(--wine);text-underline-offset:3px}
  .eyebrow{font-size:10px;font-weight:500;letter-spacing:.28em;text-transform:uppercase}.intro{max-width:760px}.muted{color:#59534c;font-size:13px}
  .notice{border-left:3px solid var(--wine);padding:10px 16px;background:var(--paper-light);margin:18px 0 28px}
  .design-section{margin:36px 0 50px}.design-description{max-width:750px;margin-bottom:18px;font-size:14px}
  .badge-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;align-items:start}
  .proof{min-width:0}.proof-status{font-size:10px;letter-spacing:.06em;margin:8px 0;overflow-wrap:anywhere}
  .face-label{font:400 9px/1.5 var(--mono);letter-spacing:.1em;text-transform:uppercase;margin:0 0 8px}
  .badge{--u:1px;--pad:24px;width:100%;min-height:320px;aspect-ratio:1.56;display:flex;flex-direction:column;background:var(--paper-light);color:var(--ink);padding:var(--pad);border:1px solid #c9c1b6;container-type:inline-size}
  .badge-header{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px}
  .room-brand{display:flex;align-items:center;gap:9px;min-width:0;font:700 11px/1 var(--serif);letter-spacing:-.025em;white-space:nowrap}
  .room-image{display:inline-block;width:34px;height:27px;background:url('${assets.room}') center/contain no-repeat;flex-shrink:0}
  .host{display:flex;flex-direction:column;align-items:flex-end;flex-shrink:0;font:400 9px/1.3 var(--mono);letter-spacing:.08em;text-align:right}
  .badge-content{flex:1;display:flex;flex-direction:column;justify-content:center;min-height:0;padding:14px 0}
  .guest-name{font-family:var(--serif);font-weight:400;line-height:.96;letter-spacing:-.025em;margin:0 0 12px;overflow-wrap:anywhere}
  .first-name{display:block;font-size:clamp(25px,11cqw,54px)}.last-name{display:block;font-size:clamp(23px,9.5cqw,47px)}
  .role{font-size:11px;line-height:1.3}.job-title{margin:0;font-weight:500}.organization{margin:3px 0 0;font-size:10px}
  .badge-footer{border-top:1px solid var(--wine);padding-top:10px;flex-shrink:0}
  .footer-details{min-width:0}.tags{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:4px 12px}
  .tags li{font-size:9px;line-height:1.5;letter-spacing:.04em;white-space:nowrap}
  .personal{margin-top:7px;display:flex;align-items:center;gap:5px;font-size:9px;line-height:1.2}.personal small{margin-left:auto;font-size:7px}
  .graphic-image{display:inline-block;width:17px;height:17px;background-position:center;background-size:contain;background-repeat:no-repeat;flex-shrink:0}
  ${Object.entries(data.graphics).map(([id]) => `.graphic-${escapeHtml(id)}{background-image:url('${assets[id]}')}`).join('\n')}
  .wine{background:var(--wine);color:var(--paper-light);border-color:var(--wine)}.wine .room-image{filter:brightness(0) invert(1)}
  .wine .badge-footer{border-color:var(--paper)}.wine .graphic-image{filter:brightness(0) invert(1)}
  .editorial{padding-top:0;border-top:0}.editorial .badge-header{background:var(--wine);color:var(--paper-light);margin:0 calc(-1 * var(--pad));padding:12px var(--pad)}
  .editorial .room-image{filter:brightness(0) invert(1)}.editorial .first-name{font-size:clamp(25px,10.5cqw,50px)}
  .editorial .last-name{font-size:clamp(23px,9cqw,43px)}.editorial .badge-content{padding-top:12px}
  .badge-back .back-content{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:8px 0 12px}
  .back-mark{width:88px;height:66px;background-position:9px center}
  .back-title{margin:0;text-align:center;font:700 clamp(25px,7cqw,35px)/.95 var(--serif);letter-spacing:-.025em}
  .back-title span{display:block}.back-url{display:block;text-align:right;font:400 8px/1.5 var(--mono);color:inherit;text-decoration:none;margin:0;overflow-wrap:anywhere}
  .badge-back.editorial{padding-top:var(--pad);border-top:8px solid var(--wine)}.badge-back.editorial .room-image{filter:none}
  .review-list{padding:0;list-style:none}.review-item{padding:24px 0;border-top:1px solid #b7afa2;break-inside:avoid}
  .review-item h2{margin:0 0 5px}.review-item p{max-width:900px}.review-tags{font-weight:600;font-size:13px}
  .status{font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:var(--wine)}.review-sources{font-size:13px;overflow-wrap:anywhere}
  details{font-size:13px;margin:12px 0}summary{cursor:pointer}.nav{display:flex;gap:10px 18px;flex-wrap:wrap;font-size:13px}
  .no-print-warning{display:none}.statline{font-size:14px;border-block:1px solid #b7afa2;padding:14px 0;margin:24px 0}
  @media screen and (max-width:720px){main{padding:24px 16px}h1{font-size:35px}.badge-grid{grid-template-columns:1fr}.badge{max-width:500px;--pad:20px;aspect-ratio:auto;min-height:320px}}
  @media print{body.preview main{display:none!important}body.preview .no-print-warning{display:block;font:18pt serif;margin:25mm}body{background:white}}
  `;
}

function documentHtml(title, styles, body, className = 'preview') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"><title>${escapeHtml(title)}</title><style>${styles}</style></head><body class="${className}"><p class="no-print-warning">DRAFT PREVIEW ONLY. No production labels have been configured or approved.</p>${body}</body></html>`;
}

function proof(data, guest, design) {
  return `<section class="proof"><p class="face-label">Front</p>${badge(data, guest, design)}<p class="proof-status">DRAFT / ${escapeHtml(guest.match_status)} / ${escapeHtml(printReasons(data, guest).join('; ') || 'content approved; production settings still required')}</p></section>`;
}

function backProof(data, design) {
  return `<section class="proof"><p class="face-label">Back / shared by all guests</p>${badgeBack(data, design)}<p class="proof-status">DRAFT / reverse artwork / stock and duplex alignment pending</p></section>`;
}

export async function buildOutputs(data, root, output) {
  const assets = await loadAssets(data, root);
  const styles = css(data, assets);
  const e = escapeHtml;
  const matchedGuests = data.guests.filter(g => g.match_status === 'matched' && g.entity_kind === 'person');
  const sampleGuest = matchedGuests.find(g => g.graphic) || matchedGuests[0];
  if (!sampleGuest) throw new Error('No researched guests available for design samples. Complete at least one profile first.');
  const summary = Object.fromEntries(['matched', 'candidate', 'unresolved', 'organization'].map(status => [status, data.guests.filter(g => g.match_status === status).length]));
  const nav = '<nav class="nav"><a href="samples.html">Three design options</a><a href="guest-review.html">Research and review</a><a href="proofs.html">All badge proofs</a></nav>';
  const samples = `<main><p class="eyebrow">Ethical Tech CoLab / The Uncommon Room</p><h1>A room full of<br>uncommon people.</h1><p class="intro">Three front-and-back directions: bold room lettering and a stacked JetBrains Mono host wordmark, without the colored ETC logo. Each reverse centers the large room mark and stacked name, with the website URL at lower right below the rule.</p>
    <div class="notice"><strong>Design proofs, not print-ready labels.</strong> Names, titles, tags, graphic choices, logos and actual installed fonts require review. Card proportions here are illustrative; no label stock or prior-event dimensions have been assumed.</div>${nav}
    ${designs.map(([id, title, description]) => `<section class="design-section"><p class="eyebrow">${e(title)}</p><p class="design-description">${e(description)}</p><div class="badge-grid">${proof(data, sampleGuest, id)}${backProof(data, id)}</div></section>`).join('')}
    <details><summary>Typography, marks and the personal graphic</summary><p>${e(data.brand.style.font_note)}</p><p>The room SVG is adapted from the official invitation's CSS mark. Dark-field versions recolor that mark ivory. The colored ETC image is omitted from both sides; the stacked host wordmark remains.</p><p>Personal graphics require cited evidence and guest or organizer approval. Demonstration assignments are illustrative only. Palette credit: Lucide / ISC.</p></details></main>`;
  const review = `<main><p class="eyebrow">Organizer working copy / do not publish</p><h1>Meet the room.</h1>${nav}
    <p class="statline">${registrationCount(data)} registrations / ${data.guests.length} retained profiles / ${summary.matched} matched / ${summary.candidate} candidates / ${summary.unresolved} unresolved / ${summary.organization} organization</p>
    <div class="notice"><strong>Research is not consent or final approval.</strong> Candidate biographies and links describe a possible namesake, not a verified attendee. Nulls mean unknown, not blank text to print. Sources marked search excerpt were surfaced in public search; the full page was not independently inspected. Checked ${e(data.event.research_date)}. No email addresses or phone numbers are included.</div>
    <p class="muted">To edit this research and work through prioritized decisions, run <code>node review-server.mjs your-event.json</code> using your actual manifest filename. The private local editor saves validated changes and backups. This page is a read-only snapshot.</p>
    <ol class="review-list">${data.guests.map(g => `<li class="review-item" id="${e(g.id)}"><p class="status">${e(g.match_status)} / ${printReasons(data, g).length ? 'not print approved' : 'content approved'}</p><h2>${e(g.first_name)} ${e(g.last_name || '[surname pending]')}</h2>
      <p>${e(g.title || '[title pending]')}${g.organization ? ` / ${e(g.organization)}` : ''}</p>
      <p class="review-tags">${g.tags.map(tag => e(tag || '[background tag pending]')).join(' / ')}</p><p>${e(g.background_summary)}</p>
      ${g.profile_url ? `<p><a href="${e(g.profile_url)}" rel="noreferrer">${g.match_status === 'matched' ? 'Public profile / external source' : 'Candidate external source - identity NOT confirmed'}</a></p>` : ''}
      <p><a href="https://www.google.com/search?q=${e(encodeURIComponent(g.search_query))}" rel="noreferrer">Repeat public-name search</a></p>
      <details><summary>Evidence, identity notes and print blockers</summary><p>${e(g.match_notes)}</p>${g.special_review ? `<p><strong>Additional review:</strong> ${e(g.special_review)}</p>` : ''}
      <ul class="review-sources">${g.source_ids.map(id => `<li><a href="${e(data.sources[id].url || '#')}" rel="noreferrer">${e(data.sources[id].label)}</a> / ${e(data.sources[id].access.replaceAll('_', ' '))}</li>`).join('') || '<li>No sufficiently reliable professional source found.</li>'}</ul>
      <p>Print blockers: ${e(printReasons(data, g).join('; ') || 'none at content level')}</p>
      <p>Registration references: ${g.registration_ids.map(e).join(', ')}</p></details></li>`).join('')}</ol></main>`;
  const proofs = `<main><p class="eyebrow">All profiles / draft only</p><h1>The room, in proof.</h1>${nav}<div class="notice">Includes unresolved registrations so none disappear silently. Do not print these drafts. Layout: ${e(data.event.design)}. Missing fields are intentionally visible. A shared reverse is included below.</div><div class="badge-grid">${data.guests.map(g => proof(data, g, data.event.design)).join('')}${backProof(data, data.event.design)}</div></main>`;
  const draft = {
    production_ready: false,
    warning: 'DRAFT. Final stock geometry, brand/font approval and individual review are required. Candidate content is not verified.',
    event: data.event,
    additional_registrations: data.additional_registrations || [],
    brand: data.brand,
    back: {
      logo: data.brand.uncommon_room,
      stacked_name: data.brand.uncommon_room.name.trim().split(/\s+/u),
      website_url: data.brand.website_url,
      website_placement: 'bottom right below rule'
    },
    badges: data.guests.map(g => ({
      id: g.id, first_name: g.first_name, last_name: g.last_name, title: g.title,
      organization: g.organization, tags: g.tags, background_summary: g.background_summary,
      profile_url: g.profile_url, match_status: g.match_status,
      public_search_url: `https://www.google.com/search?q=${encodeURIComponent(g.search_query)}`,
      sources: g.source_ids.map(id => data.sources[id]),
      ethical_tech_colab_wordmark: data.brand.ethical_tech_colab.name,
      uncommon_room_logo: data.brand.uncommon_room,
      graphic: g.graphic ? { ...g.graphic, asset: data.graphics[g.graphic.asset_id] } : null,
      print_blockers: printReasons(data, g)
    }))
  };
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(resolve(output, 'samples.html'), documentHtml('Uncommon Room / design options', styles, samples)),
    writeFile(resolve(output, 'guest-review.html'), documentHtml('Uncommon Room / guest research', styles, review, 'review')),
    writeFile(resolve(output, 'proofs.html'), documentHtml('Uncommon Room / all draft badges', styles, proofs)),
    writeFile(resolve(output, 'badge-data.draft.json'), `${JSON.stringify(draft, null, 2)}\n`)
  ]);
  return summary;
}

export function productionErrors(data, selected = data.guests) {
  const reasons = [];
  if (!data.event.print_layout) reasons.push('Supply the actual label-stock print_layout first.');
  if (!data.event.brand_approved) reasons.push('Brand artwork approval is required.');
  if (!data.event.font_approved) reasons.push('Approve the actual font on the print computer.');
  if (!data.event.date || data.event.name === 'UNTITLED EVENT') reasons.push('Complete the event details.');
  if (!selected.length) reasons.push('No badges selected.');
  for (const guest of selected) for (const reason of printReasons(data, guest)) reasons.push(`${guest.id}: ${reason}.`);
  return reasons;
}

export async function renderPrint(data, root, selected = data.guests, side = 'front') {
  if (!['front', 'back'].includes(side)) throw new Error('Badge side must be front or back.');
  const errors = [...validateData(data).errors, ...productionErrors(data, selected)];
  if (errors.length) throw new Error(`Production export blocked:\n${errors.join('\n')}`);
  const assets = await loadAssets(data, root);
  const l = data.event.print_layout;
  const perPage = l.columns * l.rows;
  const pages = [];
  for (let i = 0; i < selected.length; i += perPage) {
    pages.push(`<section class="sheet">${selected.slice(i, i + perPage).map(g => side === 'back' ? badgeBack(data, data.event.design) : badge(data, g, data.event.design, true)).join('')}</section>`);
  }
  const styles = css(data, assets) + `
    @page{size:${l.sheet_width}mm ${l.sheet_height}mm;margin:0}
    body{margin:0;background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    .sheet{width:${l.sheet_width}mm;height:${l.sheet_height}mm;padding:${l.margin_top}mm 0 0 ${l.margin_left}mm;display:grid;grid-template-columns:repeat(${l.columns},${l.badge_width}mm);grid-template-rows:repeat(${l.rows},${l.badge_height}mm);column-gap:${l.gap_x}mm;row-gap:${l.gap_y}mm;align-content:start;break-after:page}
    .sheet:last-child{break-after:auto}.badge{--pad:${l.safe_inset}mm;width:${l.badge_width}mm;height:${l.badge_height}mm;min-height:0;aspect-ratio:auto;border:0}
    .badge-header{min-height:7mm;gap:2mm}.room-brand{font-size:2.5mm;gap:1.5mm}.room-image{width:7mm;height:6mm}.host{font-size:2mm}
    .badge-content{padding:2mm 0}.first-name{font-size:${Math.min(l.badge_width * 0.115, l.badge_height * 0.20)}mm}.last-name{font-size:${Math.min(l.badge_width * 0.10, l.badge_height * 0.18)}mm}
    .guest-name{margin-bottom:2mm}.role{font-size:3mm}.organization{font-size:2.8mm;margin-top:.7mm}.badge-footer{padding-top:2mm}
    .tags{gap:1mm 2mm}.tags li{font-size:2.6mm}.personal{font-size:2.5mm;margin-top:1.5mm}.personal small{font-size:2mm}.graphic-image{width:4mm;height:4mm}
    .editorial .badge-header{padding:2mm var(--pad)}.editorial .first-name{font-size:${Math.min(l.badge_width * 0.11, l.badge_height * 0.19)}mm}.editorial .last-name{font-size:${Math.min(l.badge_width * 0.095, l.badge_height * 0.17)}mm}.editorial .badge-content{padding-top:2mm}
    .badge-back .back-content{padding:1mm 0 2mm;gap:1.5mm}.back-mark{width:20mm;height:15mm;background-position:2mm center}
    .back-title{font-size:${Math.min(l.badge_width * 0.075, l.badge_height * 0.12)}mm}.back-url{font-size:2mm}
    @media print{.sheet{margin:0}}
  `;
  return documentHtml(`${data.event.name} / production badges / ${side}`, styles, pages.join(''), 'production');
}

async function readBundle(file) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  const root = dirname(resolve(file));
  const result = validateData(data);
  if (!result.errors.length) {
    const rows = parseCsv(await readFile(resolve(root, data.event.source_csv), 'utf8'));
    result.errors.push(...rosterErrors(data, rows));
  }
  if (result.errors.length) throw new Error(result.errors.join('\n'));
  return { data, root, warnings: result.warnings };
}

async function main(args) {
  const [command, file, target, ...rest] = args;
  if (command === 'import') {
    if (!file || !target) throw new Error('Usage: node badge-tools.mjs import roster.csv next-event.json');
    if (dirname(resolve(target)) !== toolRoot) throw new Error('Place the new event JSON alongside badge-tools.mjs so the shared brand assets remain valid.');
    const template = JSON.parse(await readFile(resolve(toolRoot, 'guests.example.json'), 'utf8'));
    const data = importRoster(await readFile(file, 'utf8'), template, relative(dirname(resolve(target)), resolve(file)));
    if (validateData(data).errors.length) throw new Error(validateData(data).errors.join('\n'));
    await writeFile(target, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
    console.log(`Created ${target}: ${data.guests.length} unresearched registrations. No contact fields copied; no duplicates merged.`);
    return;
  }
  if (!['validate', 'build', 'approve', 'print', 'print-back'].includes(command) || !file) {
    throw new Error('Usage: node badge-tools.mjs <validate|build|approve|print|print-back|import> <dataset-or-csv> [output-or-guest-id] [reviewer-or-comma-separated-print-ids] [--special-review-completed]');
  }
  const { data, root, warnings } = await readBundle(file);
  if (command === 'validate') {
    await loadAssets(data, root);
    console.log(`Valid schema and exact source coverage: ${data.guests.length} profiles / ${registrationCount(data)} registrations.`);
    console.log(`${warnings.length} review warnings:\n${warnings.join('\n')}`);
  } else if (command === 'build') {
    if (!target) throw new Error('Specify an output directory.');
    const summary = await buildOutputs(data, root, resolve(target));
    console.log(`Built offline samples, research review, all draft proofs and draft badge JSON in ${target}.`);
    console.log(JSON.stringify(summary));
  } else if (command === 'approve') {
    const guest = data.guests.find(g => g.id === target);
    const reviewer = rest[0]?.trim();
    if (!guest || !reviewer || reviewer.startsWith('--')) throw new Error('Usage: node badge-tools.mjs approve guests.json guest-id "Reviewer name" [--special-review-completed]');
    const reasons = printReasons(data, guest, false);
    if (guest.special_review && !rest.includes('--special-review-completed')) reasons.push('complete and explicitly acknowledge special permission review');
    if (reasons.length) throw new Error(`Cannot approve ${guest.id}: ${reasons.join('; ')}.`);
    data.approvals[guest.id] = {
      reviewer, reviewed_at: new Date().toISOString(), content_hash: contentHash(data, guest),
      special_review_completed: rest.includes('--special-review-completed')
    };
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(`Recorded content approval for ${guest.id}. Content changes invalidate this approval. Brand, font and layout checks remain separate.`);
  } else {
    if (!target) throw new Error('Specify a production HTML output filename.');
    if (resolve(target) === resolve(file)) throw new Error('Production output must not overwrite the source dataset.');
    const requested = rest[0]?.split(',');
    const selected = requested ? requested.map(id => {
      const guest = data.guests.find(g => g.id === id);
      if (!guest) throw new Error(`Unknown selected guest ${id}.`);
      return guest;
    }) : data.guests;
    if (new Set(selected.map(g => g.id)).size !== selected.length) throw new Error('Duplicate print selections are not allowed.');
    const html = await renderPrint(data, root, selected, command === 'print-back' ? 'back' : 'front');
    await writeFile(target, html, { flag: 'wx' });
    console.log(`Created ${target}: ${selected.length} approved badges. No other registrations were selected. Before printing, check all text and safe areas in the browser, then print at 100%, no headers/footers, with backgrounds enabled.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}

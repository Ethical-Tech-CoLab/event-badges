import { createHash } from 'node:crypto';
import { parseCsv, validateData } from './badge-tools.mjs';

const key = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 24);
const fields = [
  'guest_id', 'name', 'first_name', 'last_name', 'title', 'organization',
  'tag1', 'tag2', 'tag3', 'tags', 'background_summary', 'profile_url',
  'source_label', 'source_url', 'source_access'
];

export function planGuestIntake(current, input) {
  if (!input || !['manual', 'csv'].includes(input.kind)) throw new Error('Choose manual entry or CSV import.');
  if (typeof input.allow_same_name !== 'boolean') throw new Error('The same-name import choice must be explicit.');
  let records, ignoredColumns = [];
  if (input.kind === 'csv') {
    if (typeof input.csv !== 'string') throw new Error('Select or paste a CSV first.');
    records = parseCsv(input.csv, { requiredHeaders: [], validateIds: false, normalizeHeaders: true });
    if (!records.length) throw new Error('CSV has no guest rows.');
    const headers = Object.keys(records[0]);
    if (!headers.includes('name') && !headers.includes('first_name')) throw new Error('CSV needs a name or first_name column.');
    ignoredColumns = headers.filter(header => !fields.includes(header));
  } else {
    if (!input.person || typeof input.person !== 'object' || Array.isArray(input.person)) throw new Error('Enter a guest first.');
    records = [input.person];
  }
  if (records.length > 2000) throw new Error('Import at most 2,000 rows at a time.');
  const data = structuredClone(current);
  const owners = new Map(data.guests.flatMap(guest => guest.registration_ids.map(id => [id, guest])));
  const guestIds = new Set(data.guests.map(guest => guest.id));
  const entries = [], addedIds = [];
  const timestamp = new Date().toISOString();
  for (const [index, raw] of records.entries()) {
    const record = Object.fromEntries(fields.map(field => {
      const value = raw[field] ?? '';
      if (typeof value !== 'string') throw new Error(`Row ${index + 1}: ${field} must be text.`);
      return [field, value.trim()];
    }));
    let first = record.first_name, last = record.last_name;
    if (!first && record.name) {
      const parts = record.name.split(/\s+/u);
      first = parts.shift();
      last ||= parts.join(' ');
    }
    const name = [first, last].filter(Boolean).join(' ');
    const registration = record.guest_id || `intake-${hash(`${key(name)}\0${key(record.organization)}`)}`;
    if (owners.has(registration)) {
      const existing = owners.get(registration);
      entries.push({ row:index + 1, name:name || record.name || registration, action:'skip',
        reason:`Registration already exists for ${[existing.first_name, existing.last_name].filter(Boolean).join(' ')}. Existing content and approval kept.` });
      continue;
    }
    if (!first) throw new Error(`Row ${index + 1}: a name or first_name is required.`);
    const sameName = data.guests.filter(guest => key([guest.first_name, guest.last_name].filter(Boolean).join(' ')) === key(name));
    if (sameName.length && !input.allow_same_name) {
      entries.push({ row:index + 1, name, action:'skip',
        reason:'Same name already exists. Not merged or overwritten. Confirm a different person to add a separate profile.' });
      continue;
    }
    const id = `guest-${hash(registration)}`;
    if (guestIds.has(id)) throw new Error(`Row ${index + 1}: profile identifier collision; supply a distinct guest_id.`);
    let tags = [record.tag1, record.tag2, record.tag3].map(tag => tag || null);
    if (record.tags) {
      if (tags.some(Boolean)) throw new Error(`Row ${index + 1}: use tags or tag1/tag2/tag3, not both.`);
      const list = record.tags.split('|').map(tag => tag.trim() || null);
      if (list.length !== 3) throw new Error(`Row ${index + 1}: tags must contain exactly three pipe-separated slots.`);
      tags = list;
    }
    const sourceIds = [];
    if (record.source_label || record.source_url) {
      if (!record.source_label || !['page_read', 'search_excerpt', 'guest_confirmed'].includes(record.source_access)) {
        throw new Error(`Row ${index + 1}: evidence needs a source_label and source_access (page_read, search_excerpt or guest_confirmed).`);
      }
      const sourceId = `${id}-intake-source`;
      if (Object.hasOwn(data.sources, sourceId)) throw new Error(`Row ${index + 1}: evidence identifier collision.`);
      data.sources[sourceId] = { label:record.source_label, url:record.source_url || null, access:record.source_access };
      sourceIds.push(sourceId);
    }
    const hasBackground = Boolean(record.title || record.background_summary || record.profile_url || sourceIds.length || tags.some(Boolean));
    const guest = {
      id, registration_ids:[registration], entity_kind:'person',
      first_name:first, last_name:last || null, title:record.title || null,
      organization:record.organization || null, tags,
      background_summary:record.background_summary || 'Not researched. Guest or organizer confirmation required.',
      profile_url:record.profile_url || null, match_status:hasBackground ? 'candidate' : 'unresolved',
      match_notes:`Added ${input.kind === 'csv' ? 'from CSV' : 'manually'} for investigation or content review. Not approved.${sameName.length ? ` Possible duplicate of ${sameName.map(guest => guest.id).join(', ')}; organizer requested a separate same-name profile.` : ''}`,
      source_ids:sourceIds, search_query:`"${name}"${record.organization ? ` "${record.organization}"` : ''}`,
      graphic:null, special_review:null
    };
    data.guests.push(guest);
    data.additional_registrations ||= [];
    data.additional_registrations.push({
      id:registration, method:input.kind,
      source:input.kind === 'csv' ? (typeof input.filename === 'string' && input.filename.split(/[\\/]/u).pop()?.trim() || 'CSV intake') : 'Manual entry',
      added_at:timestamp
    });
    owners.set(registration, guest); guestIds.add(id); addedIds.push(id);
    entries.push({ row:index + 1, name, action:'add', id,
      reason:sameName.length ? 'Separate same-name profile; possible duplicate flagged. Review required.' : hasBackground ? 'Professional details retained as a candidate. Review required.' : 'Added to the investigation queue. No approval assigned.' });
  }
  const errors = validateData(data).errors.map(error => {
    const entry = entries.find(row => row.id && error.startsWith(`${row.id}:`));
    return entry ? `Row ${entry.row} (${entry.name}):${error.slice(entry.id.length + 1)}` : error;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    data, entries, added_ids:addedIds, added:addedIds.length,
    skipped:entries.length - addedIds.length, ignored_columns:ignoredColumns
  };
}

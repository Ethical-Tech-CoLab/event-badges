import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { contentHash, parseCsv, printReasons, rosterErrors, validateData } from './badge-tools.mjs';
import { planGuestIntake } from './guest-intake.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

class ReviewError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function reviewQueue(data) {
  return data.guests.map(guest => {
    const blockers = printReasons(data, guest);
    const approval = data.approvals[guest.id];
    const specialPending = Boolean(guest.special_review && !(
      approval?.special_review_completed && approval.content_hash === contentHash(data, guest)));
    const duplicate = /possible duplicate|duplicate of/iu.test(guest.match_notes);
    const missing = [
      !guest.last_name?.trim() && 'surname', !guest.title?.trim() && 'title',
      guest.tags.some(tag => !tag?.trim()) && 'tags', !guest.source_ids.length && 'evidence'
    ].filter(Boolean);
    let score = { unresolved: 500, organization: 480, candidate: 400, matched: 0 }[guest.match_status];
    if (duplicate) score += 60;
    if (missing.length) score += 30;
    if (specialPending || (guest.graphic && !guest.graphic.approved)) {
      if (!score) score = 300;
      if (specialPending) score += 25;
      if (guest.graphic && !guest.graphic.approved) score += 20;
    }
    if (!score && blockers.length) score = approval ? 150 : 100;
    const reasons = [
      ...(duplicate ? ['Possible duplicate: reconcile registrations explicitly.'] : []),
      ...(missing.length ? [`Missing ${missing.join(', ')}.`] : []),
      ...(specialPending ? ['Additional permission review required.'] : []),
      ...blockers
    ];
    return {
      id: guest.id, name: [guest.first_name, guest.last_name].filter(Boolean).join(' '),
      score, category: guest.match_status !== 'matched' ? 'identity'
        : specialPending || (guest.graphic && !guest.graphic.approved) ? 'permission'
          : blockers.length ? 'approval' : 'approved',
      reasons, approved: blockers.length === 0, missing, duplicate
    };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function createReviewStore(filename) {
  const file = resolve(filename);
  const backupDirectory = resolve(dirname(file), '.badge-review-backups');
  const initial = JSON.parse(await readFile(file, 'utf8'));
  const csvFile = resolve(dirname(file), initial.event.source_csv.replaceAll('\\', sep));
  let writing = Promise.resolve();

  async function check(data) {
    const errors = validateData(data).errors;
    if (!errors.length) {
      if (data.event.source_csv !== initial.event.source_csv) errors.push('The source CSV reference cannot be changed in the review editor.');
      errors.push(...rosterErrors(data, parseCsv(await readFile(csvFile, 'utf8'))));
    }
    if (errors.length) throw new ReviewError(422, errors.join('\n'));
  }

  function snapshot(data, bytes) {
    const queue = reviewQueue(data);
    return {
      filename: basename(file), data, revision: digest(bytes), queue,
      counts: {
        total: queue.length, identity: queue.filter(row => row.category === 'identity').length,
        permission: queue.filter(row => row.category === 'permission').length,
        approval: queue.filter(row => row.category === 'approval').length,
        approved: queue.filter(row => row.approved).length
      },
      eventBlockers: [
        !data.event.print_layout && 'Print stock dimensions are not set.',
        !data.event.brand_approved && 'Brand artwork is not approved.',
        !data.event.font_approved && 'Final typefaces are not approved.'
      ].filter(Boolean)
    };
  }

  async function load() {
    const bytes = await readFile(file);
    const data = JSON.parse(bytes.toString('utf8'));
    await check(data);
    return snapshot(data, bytes);
  }

  async function persist(request) {
    const before = await readFile(file);
    if (typeof request?.revision !== 'string' || request.revision !== digest(before)) {
      throw new ReviewError(409, 'The JSON changed on disk or in another tab. Download your unsaved edits, then reload from disk before saving again.');
    }
    const previous = JSON.parse(before.toString('utf8'));
    const data = structuredClone(request.data);
    await check(data);
    if (JSON.stringify(data.additional_registrations || []) !== JSON.stringify(previous.additional_registrations || [])) {
      throw new ReviewError(422, 'Supplementary registration provenance is managed by Add guest / Import CSV, not raw JSON.');
    }
    const remaining = new Set(data.guests.map(guest => guest.id));
    const expectedApprovals = Object.fromEntries(Object.entries(previous.approvals).filter(([id]) => remaining.has(id)));
    if (JSON.stringify(data.approvals) !== JSON.stringify(expectedApprovals)) {
      throw new ReviewError(422, 'Approval records are server-managed. Use Save & approve after reviewing the profile; do not edit approvals in raw JSON.');
    }
    if (request.approval) {
      const { guest_id: id, reviewer, special_review_completed: special } = request.approval;
      const guest = data.guests.find(item => item.id === id);
      if (!guest || typeof reviewer !== 'string' || !reviewer.trim() || typeof special !== 'boolean') {
        throw new ReviewError(422, 'Select a guest and enter a reviewer name. Permission confirmation must be explicit.');
      }
      const reasons = printReasons(data, guest, false);
      if (guest.special_review && !special) reasons.push('Complete and acknowledge the additional permission review.');
      if (reasons.length) throw new ReviewError(422, `Cannot approve:\n${reasons.join('\n')}`);
      data.approvals[id] = {
        reviewer: reviewer.trim(), reviewed_at: new Date().toISOString(),
        content_hash: contentHash(data, guest), special_review_completed: special
      };
    }
    await check(data);
    return commitData(before, data, request.revision);
  }

  async function commitData(before, data, revision) {
    const bytes = Buffer.from(`${JSON.stringify(data, null, 2)}\n`);
    if (before.equals(bytes)) return { ...snapshot(data, before), backup: null };
    await mkdir(backupDirectory, { recursive: true });
    const backup = resolve(backupDirectory, `${basename(file)}.${Date.now()}.${randomUUID()}.bak`);
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(backup, before, { flag: 'wx', mode: 0o600 });
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    try {
      if (digest(await readFile(file)) !== revision) {
        throw new ReviewError(409, 'The JSON changed while saving. The current file was not overwritten. Download your edits, then reload.');
      }
      await rename(temporary, file);
    } catch (error) {
      await unlink(temporary);
      throw error;
    }
    return { ...snapshot(data, bytes), backup: basename(backup) };
  }

  async function intake(request) {
    const before = await readFile(file);
    if (request?.revision !== digest(before)) {
      throw new ReviewError(409, 'The JSON changed since intake started. Reload from disk, then preview again. No guests were added.');
    }
    if (typeof request.preview !== 'boolean') throw new ReviewError(400, 'Preview or commit must be explicit.');
    const current = JSON.parse(before.toString('utf8'));
    await check(current);
    let plan;
    try { plan = planGuestIntake(current, request.intake); }
    catch (error) { throw new ReviewError(422, error.message); }
    await check(plan.data);
    const previewHash = digest(JSON.stringify({ revision:request.revision, intake:request.intake }));
    const { data, ...report } = plan;
    if (request.preview) return { ...report, preview_hash:previewHash, revision:request.revision };
    if (request.preview_hash !== previewHash) throw new ReviewError(409, 'Preview these exact intake details before adding guests.');
    if (!plan.added) return { ...snapshot(current, before), ...report, backup:null };
    return { ...await commitData(before, data, request.revision), ...report };
  }

  function serialize(operation) {
    const result = writing.then(operation);
    // One rejected request must not prevent subsequent valid saves.
    writing = result.then(() => undefined, () => undefined);
    return result;
  }

  await load();
  return {
    load,
    save: request => serialize(() => persist(request)),
    intake: request => serialize(() => intake(request))
  };
}

export async function startReviewServer(filename, { port = 0, onError = console.error } = {}) {
  const store = await createReviewStore(filename);
  const token = randomBytes(32).toString('hex');
  const nonce = randomBytes(24).toString('hex');
  const page = (await readFile(resolve(root, 'review.html'), 'utf8')).replaceAll('__NONCE__', nonce);
  let origin;
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    const json = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(data));
    };
    try {
      if (request.headers.host !== new URL(origin).host
        || (request.headers.origin && request.headers.origin !== origin)
        || request.headers['sec-fetch-site'] === 'cross-site') {
        throw new ReviewError(403, 'Only this local review origin is allowed.');
      }
      if (request.method === 'GET' && request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(page);
        return;
      }
      if (!['/api/review', '/api/intake'].includes(request.url)) throw new ReviewError(404, 'Not found.');
      if (request.headers.authorization !== `Bearer ${token}`) throw new ReviewError(403, 'Review session token missing or invalid. Open the full URL printed by the review command.');
      if (request.method === 'GET' && request.url === '/api/review') { json(200, await store.load()); return; }
      if (request.method !== (request.url === '/api/intake' ? 'POST' : 'PUT')) throw new ReviewError(405, 'Method not allowed.');
      if (request.headers.origin !== origin || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
        throw new ReviewError(403, 'Saving requires this local origin and JSON content.');
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) throw new ReviewError(413, 'Review JSON exceeds the 2 MB limit.');
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new ReviewError(400, 'Invalid JSON request.'); }
      if (!body || typeof body !== 'object' || !body[request.url === '/api/intake' ? 'intake' : 'data']) throw new ReviewError(400, 'Missing request data.');
      json(200, request.url === '/api/intake' ? await store.intake(body) : await store.save(body));
    } catch (error) {
      const status = error instanceof ReviewError ? error.status : 500;
      if (status === 500) onError(`Review error: ${error.message}`);
      json(status, { error: status === 500 ? 'Local read/save failed. No success is recorded; check the terminal for details.' : error.message });
    }
  });
  server.requestTimeout = 15000;
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', accept);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { server, store, token, origin, url: `${origin}/#${token}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startReviewServer(process.argv[2] || resolve(root, 'guests.json')).then(({ url }) => {
    console.log(`Private badge research editor\n${url}\nSaves update the selected JSON; originals are backed up in .badge-review-backups.\nKeep this session URL private. Ctrl+C stops the local server.`);
  }).catch(error => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}

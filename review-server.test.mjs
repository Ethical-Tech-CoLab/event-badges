import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, copyFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReviewStore, reviewQueue, startReviewServer } from './review-server.mjs';
import { contentHash, printReasons, parseCsv, rosterErrors, validateData, importRoster, registrationCount } from './badge-tools.mjs';
import { planGuestIntake } from './guest-intake.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(await readFile(resolve(root, 'guests.example.json'), 'utf8'));

async function fixture(t, mutate = () => {}) {
  const directory = await mkdtemp(resolve(tmpdir(), 'badge-review-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const data = structuredClone(example);
  mutate(data);
  const file = resolve(directory, 'research.json');
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
  await copyFile(resolve(root, data.event.source_csv), resolve(directory, data.event.source_csv));
  return { directory, file, data, store: await createReviewStore(file) };
}

test('review queue prioritizes identity, duplicates and permissions over ordinary approvals', () => {
  const data = structuredClone(example);
  data.guests[3].match_notes = 'Possible duplicate of demo-alex; confirm identity.';
  data.guests[2].match_status = 'candidate';
  const queue = reviewQueue(data);
  assert.equal(queue[0].id, 'demo-river');
  assert.equal(queue[1].id, 'demo-casey');
  assert.equal(queue[2].category, 'permission');
  assert.equal(queue[3].category, 'approval');
  assert.ok(queue[0].duplicate);
  assert.ok(queue[0].missing.includes('surname'));
  const guest = data.guests[0];
  data.approvals[guest.id] = { reviewer:'Example reviewer', reviewed_at:new Date().toISOString(), content_hash:contentHash(data,guest), special_review_completed:false };
  assert.equal(reviewQueue(data).find(row=>row.id===guest.id).category, 'approved');
  guest.title = 'Updated title';
  assert.equal(reviewQueue(data).find(row=>row.id===guest.id).category, 'approval');
  data.guests[1].special_review='Additional permission review.';
  const updated=reviewQueue(data);
  assert.ok(updated.findIndex(row=>row.id==='demo-casey') < updated.findIndex(row=>row.id==='demo-jordan'));
});

test('saving partial research persists exact JSON and backs up the previous bytes', async t => {
  const { file, directory, store } = await fixture(t);
  const before = await readFile(file);
  const loaded = await store.load();
  loaded.data.guests[2].match_notes = 'Organizer contacted; identity is still unresolved.';
  const saved = await store.save({ revision:loaded.revision, data:loaded.data });
  assert.ok(saved.backup);
  assert.deepEqual(await readFile(resolve(directory,'.badge-review-backups',saved.backup)), before);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')), saved.data);
  assert.equal(saved.data.guests[2].tags[0], null);
  assert.notEqual(saved.revision, loaded.revision);
});

test('invalid tags, missing registrations and fabricated approvals leave the file untouched', async t => {
  const { file, store, directory } = await fixture(t);
  const before = await readFile(file);
  for (const change of [
    data => { data.guests[0].tags[0] = 'one two three four'; },
    data => { data.guests.pop(); },
    data => { data.guests[0].registration_ids[0] = 'not-a-source-id'; },
    data => { data.approvals['demo-alex'] = {reviewer:'Forged',reviewed_at:new Date().toISOString(),content_hash:'a'.repeat(64),special_review_completed:false}; }
  ]) {
    const snapshot = await store.load();
    change(snapshot.data);
    await assert.rejects(store.save({revision:snapshot.revision,data:snapshot.data}), error=>error.status===422);
    assert.deepEqual(await readFile(file), before);
  }
  assert.ok(!(await readdir(directory)).includes('.badge-review-backups'));
});

test('stale and concurrent saves cannot overwrite a newer revision; a conflict does not poison later saves', async t => {
  const { file, store } = await fixture(t);
  const snapshot = await store.load();
  const first = structuredClone(snapshot.data);
  const second = structuredClone(snapshot.data);
  first.guests[0].title = 'First change';
  second.guests[0].title = 'Stale second change';
  const results = await Promise.allSettled([
    store.save({revision:snapshot.revision,data:first}),
    store.save({revision:snapshot.revision,data:second})
  ]);
  assert.equal(results[0].status,'fulfilled');
  assert.equal(results[1].reason.status,409);
  assert.equal(JSON.parse(await readFile(file,'utf8')).guests[0].title,'First change');
  const external = await store.load();
  await writeFile(file, JSON.stringify({...external.data, event:{...external.data.event,location:'External update'}}));
  await assert.rejects(store.save({revision:external.revision,data:external.data}), error=>error.status===409);
  const refreshed = await store.load();
  refreshed.data.guests[0].title = 'Reconciled change';
  const final = await store.save({revision:refreshed.revision,data:refreshed.data});
  assert.equal(final.data.event.location,'External update');
  assert.equal(final.data.guests[0].title,'Reconciled change');
});

test('approval requires a resolved identity and records a hash that becomes stale after editing', async t => {
  const { store } = await fixture(t);
  let loaded = await store.load();
  await assert.rejects(store.save({
    revision:loaded.revision,data:loaded.data,
    approval:{guest_id:'demo-casey',reviewer:'Example reviewer',special_review_completed:false}
  }), /Cannot approve/);
  loaded = await store.save({
    revision:loaded.revision,data:loaded.data,
    approval:{guest_id:'demo-alex',reviewer:' Example reviewer ',special_review_completed:false}
  });
  assert.equal(loaded.counts.approved,1);
  assert.equal(loaded.data.approvals['demo-alex'].reviewer,'Example reviewer');
  assert.deepEqual(printReasons(loaded.data,loaded.data.guests[0]),[]);
  loaded.data.guests[0].title = 'Changed after review';
  const changed = await store.save({revision:loaded.revision,data:loaded.data});
  assert.equal(changed.counts.approved,0);
  assert.match(printReasons(changed.data,changed.data.guests[0]).join(' '),/stale/);
});

test('graphic and special permission checks cannot be bypassed by the approval endpoint', async t => {
  const { store } = await fixture(t, data=>{data.guests[1].special_review='Permission must be confirmed.';});
  const loaded = await store.load();
  const request = {revision:loaded.revision,data:loaded.data,approval:{guest_id:'demo-jordan',reviewer:'Example reviewer',special_review_completed:true}};
  await assert.rejects(store.save(request), /graphic/);
  request.data.guests[1].graphic.approved = true;
  request.approval.special_review_completed = false;
  await assert.rejects(store.save(request), /additional permission/);
  request.approval.special_review_completed = true;
  const saved = await store.save(request);
  assert.deepEqual(printReasons(saved.data,saved.data.guests[1]),[]);
});

test('explicit duplicate merge retains all registration IDs and invalidates the keeper approval', async t => {
  const { store } = await fixture(t, data=>{
    data.approvals['demo-alex']={reviewer:'Reviewer',reviewed_at:new Date().toISOString(),content_hash:contentHash(data,data.guests[0]),special_review_completed:false};
  });
  const loaded = await store.load();
  const keeper = loaded.data.guests[0], removed = loaded.data.guests[3];
  keeper.registration_ids.push(...removed.registration_ids);
  loaded.data.guests = loaded.data.guests.filter(g=>g.id!==removed.id);
  const saved = await store.save({revision:loaded.revision,data:loaded.data});
  assert.equal(saved.data.guests.length,3);
  assert.equal(saved.data.guests.flatMap(g=>g.registration_ids).length,5);
  assert.equal(saved.data.guests[0].background_summary,example.guests[0].background_summary);
  assert.match(printReasons(saved.data,saved.data.guests[0]).join(' '),/stale/);
});

test('editing a shared source invalidates approvals for every dependent guest', async t => {
  const { store } = await fixture(t,data=>{
    data.guests[1].graphic=null;
    for (const guest of data.guests.slice(0,2)) data.approvals[guest.id]={reviewer:'Reviewer',reviewed_at:new Date().toISOString(),content_hash:contentHash(data,guest),special_review_completed:false};
  });
  const loaded=await store.load();
  assert.equal(loaded.counts.approved,2);
  loaded.data.sources['demo-background'].label='Updated evidence';
  const saved=await store.save({revision:loaded.revision,data:loaded.data});
  assert.equal(saved.counts.approved,0);
});

test('HTTP editor protects research with a token, local origin checks and no arbitrary file access', async t => {
  const { file } = await fixture(t);
  const errors = [];
  const app = await startReviewServer(file,{onError:error=>errors.push(error)});
  t.after(async()=>{app.server.closeAllConnections();await new Promise(accept=>app.server.close(accept));});
  const page = await fetch(app.origin);
  const html = await page.text();
  assert.equal(page.status,200);
  assert.doesNotMatch(html,/Alex Example|Jordan Sample/);
  assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/);
  assert.equal(page.headers.get('cache-control'),'no-store');
  const endpoint=app.origin+'/api/review';
  assert.equal((await fetch(endpoint)).status,403);
  assert.equal((await fetch(endpoint,{headers:{Authorization:'Bearer wrong'}})).status,403);
  const headers={Authorization:`Bearer ${app.token}`};
  const loaded=await (await fetch(endpoint,{headers})).json();
  assert.equal(loaded.counts.total,4);
  const body=JSON.stringify({revision:loaded.revision,data:loaded.data});
  assert.equal((await fetch(endpoint,{method:'PUT',headers:{...headers,'Content-Type':'application/json',Origin:'https://example.org'},body})).status,403);
  assert.equal((await fetch(endpoint,{method:'PUT',headers:{...headers,'Content-Type':'text/plain',Origin:app.origin},body})).status,403);
  assert.equal((await fetch(endpoint,{method:'PUT',headers:{...headers,'Content-Type':'application/json',Origin:app.origin},body:'broken JSON'})).status,400);
  assert.equal((await fetch(app.origin+'/research.json',{headers})).status,404);
  assert.equal((await fetch(app.origin+'/roster.example.csv',{headers})).status,404);
  loaded.data.guests[0].organization='Updated through HTTP';
  const saved=await fetch(endpoint,{method:'PUT',headers:{...headers,'Content-Type':'application/json',Origin:app.origin},body:JSON.stringify({revision:loaded.revision,data:loaded.data})});
  assert.equal(saved.status,200);
  assert.equal(JSON.parse(await readFile(file,'utf8')).guests[0].organization,'Updated through HTTP');
  assert.deepEqual(errors,[]);
});

test('CSV intake appends only new guests and preserves approved profiles, sources and hashes exactly', async t => {
  const { store, file, directory } = await fixture(t, data => {
    const guest=data.guests[0];
    data.approvals[guest.id]={reviewer:'Reviewer',reviewed_at:new Date().toISOString(),content_hash:contentHash(data,guest),special_review_completed:false};
  });
  const loaded=await store.load(), before=await readFile(file);
  const input={kind:'csv',allow_same_name:false,filename:'new-guests.csv',csv:
    'guest_id,name,title,email,phone_number,approval_status\n' +
    'demo-002,Wrong Replacement,Overwrite me,private@example.org,555-0100,approved\n' +
    'new-1,New Person,Researcher,private@example.org,555-0100,approved\n' +
    'new-1,Duplicate Row,Other title,,,\n'};
  const preview=await store.intake({revision:loaded.revision,intake:input,preview:true});
  assert.equal(preview.added,1); assert.equal(preview.skipped,2);
  assert.deepEqual(preview.ignored_columns,['email','phone_number','approval_status']);
  assert.deepEqual(await readFile(file),before);
  assert.ok(!(await readdir(directory)).includes('.badge-review-backups'));
  const saved=await store.intake({revision:loaded.revision,intake:input,preview:false,preview_hash:preview.preview_hash});
  assert.deepEqual(saved.data.guests.slice(0,4),loaded.data.guests);
  assert.deepEqual(saved.data.sources,loaded.data.sources);
  assert.deepEqual(saved.data.approvals,loaded.data.approvals);
  assert.deepEqual(printReasons(saved.data,saved.data.guests[0]),[]);
  assert.equal(saved.data.guests.at(-1).match_status,'candidate');
  assert.equal(saved.counts.approved,1);
  assert.equal(saved.data.event.source_registration_count,5);
  assert.equal(registrationCount(saved.data),6);
  assert.doesNotMatch(JSON.stringify(saved.data),/private@example|555-0100|Overwrite me|"email"|"phone_number"/);
  assert.deepEqual(validateData(saved.data).errors,[]);
  assert.deepEqual(rosterErrors(saved.data,parseCsv(await readFile(resolve(directory,'roster.example.csv'),'utf8'))),[]);
  assert.deepEqual(await readFile(resolve(directory,'.badge-review-backups',saved.backup)),before);
  const repeated=await store.intake({revision:saved.revision,intake:input,preview:true});
  assert.equal(repeated.added,0); assert.equal(repeated.skipped,3);
  const savedBytes=await readFile(file);
  const noOp=await store.intake({revision:saved.revision,intake:input,preview:false,preview_hash:repeated.preview_hash});
  assert.equal(noOp.backup,null);
  assert.deepEqual(await readFile(file),savedBytes);
});

test('manual intake supports name-only investigations and entered professional credentials without auto-approval', async t => {
  const { store }=await fixture(t);
  let state=await store.load();
  for (const person of [
    {first_name:'Investigate',last_name:'Example',guest_id:'manual-investigate'},
    {first_name:'Professional',last_name:'Example',guest_id:'manual-professional',title:'Research Fellow',
      organization:'Sample Lab',tag1:'Policy',tag2:'Research',tag3:'Education',
      background_summary:'Organizer-provided qualifications.',profile_url:'https://example.org/profile',
      source_label:'Direct organizer confirmation',source_access:'guest_confirmed'}
  ]) {
    const intake={kind:'manual',person,allow_same_name:false};
    const preview=await store.intake({revision:state.revision,intake,preview:true});
    state=await store.intake({revision:state.revision,intake,preview:false,preview_hash:preview.preview_hash});
  }
  const [unresearched,professional]=state.data.guests.slice(-2);
  assert.deepEqual(unresearched.tags,[null,null,null]); assert.equal(unresearched.match_status,'unresolved');
  assert.equal(professional.title,'Research Fellow'); assert.equal(professional.match_status,'candidate');
  assert.equal(state.data.sources[professional.source_ids[0]].url,null);
  assert.deepEqual(state.data.approvals,{});
  assert.equal(state.data.additional_registrations.length,2);
  // Subsequent ordinary review saves must accept the expanded manifest.
  professional.match_status='matched';
  const reviewed=await store.save({revision:state.revision,data:state.data,
    approval:{guest_id:professional.id,reviewer:'Reviewer',special_review_completed:false}});
  assert.deepEqual(printReasons(reviewed.data,reviewed.data.guests.find(g=>g.id===professional.id)),[]);
});

test('same-name imports skip by default, allow explicit separate namesakes and never merge approved people', () => {
  const original=structuredClone(example);
  const input={kind:'csv',allow_same_name:false,csv:'guest_id,first_name,last_name\ndifferent-id,Alex,Example'};
  const skipped=planGuestIntake(original,input);
  assert.equal(skipped.added,0); assert.equal(skipped.skipped,1);
  const separate=planGuestIntake(original,{...input,allow_same_name:true});
  assert.equal(separate.added,1); assert.equal(separate.data.guests.length,5);
  assert.match(separate.data.guests.at(-1).match_notes,/Possible duplicate/);
  assert.deepEqual(separate.data.guests[0],original.guests[0]);
  assert.equal(planGuestIntake(separate.data,{...input,allow_same_name:true}).added,0);
});

test('CSV intake handles simple normalized headers, multiline quoting and idempotent imports without IDs', () => {
  const input={kind:'csv',allow_same_name:false,csv:
    '\uFEFFFirst Name,Last Name,Organization,Tags,Background Summary\n' +
    '"Jo, Ann",Example,Sample Lab,Design|Research|Policy,"Line one\nLine two"\n'};
  const first=planGuestIntake(example,input);
  assert.equal(first.added,1);
  assert.equal(first.data.guests.at(-1).first_name,'Jo, Ann');
  assert.equal(first.data.guests.at(-1).background_summary,'Line one\nLine two');
  assert.equal(planGuestIntake(first.data,input).added,0);
  const fresh=importRoster('guest_id,name,first_name,last_name\nfresh,Fresh Person,Fresh,Person',first.data,'roster.example.csv');
  assert.equal(fresh.additional_registrations,undefined);
});

test('invalid intake is atomic, preview changes and stale revisions are rejected', async t => {
  const { store, file }=await fixture(t);
  const state=await store.load(), before=await readFile(file);
  for (const csv of [
    'name,tag1\nValid Name,Policy\nInvalid Name,one two three four',
    'name,profile_url\nNew Person,javascript:alert(1)',
    'email,phone_number\nprivate@example.org,555-0100',
    'name\n"unclosed',
    'first_name,First Name\nOne,Two',
    'name,source_url\nExample Person,https://example.org/'
  ]) {
    await assert.rejects(store.intake({revision:state.revision,intake:{kind:'csv',csv,allow_same_name:false},preview:true}),error=>error.status===422);
    assert.deepEqual(await readFile(file),before);
  }
  const intake={kind:'manual',allow_same_name:false,person:{first_name:'New',last_name:'Person'}};
  await assert.rejects(store.intake({revision:state.revision,intake,preview:false}),error=>error.status===409);
  const preview=await store.intake({revision:state.revision,intake,preview:true});
  await assert.rejects(store.intake({revision:state.revision,intake:{...intake,allow_same_name:true},preview:false,preview_hash:preview.preview_hash}),error=>error.status===409);
  const saved=await store.intake({revision:state.revision,intake,preview:false,preview_hash:preview.preview_hash});
  await assert.rejects(store.intake({revision:state.revision,intake,preview:false,preview_hash:preview.preview_hash}),error=>error.status===409);
  const mutated=structuredClone(saved.data); mutated.additional_registrations[0].source='Forged source';
  await assert.rejects(store.save({revision:saved.revision,data:mutated}),/provenance/);
});

test('supplementary registration coverage rejects missing or colliding IDs', () => {
  const planned=planGuestIntake(example,{kind:'manual',allow_same_name:false,person:{first_name:'New',guest_id:'extra-id'}});
  const data=planned.data;
  assert.deepEqual(validateData(data).errors,[]);
  data.additional_registrations.push({...data.additional_registrations[0]});
  assert.ok(validateData(data).errors.some(error=>error.includes('Duplicate supplementary')));
  data.additional_registrations.pop();
  data.guests.pop();
  assert.ok(validateData(data).errors.some(error=>error.includes('no profile')));
  const collision=structuredClone(example);
  collision.additional_registrations=[{id:'demo-001',method:'csv',source:'Example',added_at:new Date().toISOString()}];
  assert.ok(rosterErrors(collision,[{guest_id:'demo-001'}]).some(error=>error.includes('duplicates original')));
});

test('HTTP intake endpoint requires the same token/origin checks and never accepts a replacement manifest', async t => {
  const {file}=await fixture(t);
  const app=await startReviewServer(file);
  t.after(async()=>{app.server.closeAllConnections();await new Promise(accept=>app.server.close(accept));});
  const state=await app.store.load();
  const endpoint=app.origin+'/api/intake';
  const request={revision:state.revision,intake:{kind:'manual',allow_same_name:false,person:{first_name:'HTTP',last_name:'Example'}},preview:true};
  const headers={Authorization:`Bearer ${app.token}`,'Content-Type':'application/json',Origin:app.origin};
  assert.equal((await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Origin:app.origin},body:JSON.stringify(request)})).status,403);
  assert.equal((await fetch(endpoint,{method:'POST',headers:{...headers,Origin:'https://example.org'},body:JSON.stringify(request)})).status,403);
  const preview=await (await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(request)})).json();
  assert.equal(preview.added,1);
  const result=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({...request,preview:false,preview_hash:preview.preview_hash,data:{guests:[]}})});
  assert.equal(result.status,200);
  const saved=await result.json();
  assert.deepEqual(saved.data.guests.slice(0,4),state.data.guests);
  assert.equal(saved.data.guests.length,5);
});

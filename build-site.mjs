import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOutputs, parseCsv, rosterErrors, validateData } from './badge-tools.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(await readFile(resolve(root, 'guests.example.json'), 'utf8'));
const errors = validateData(data).errors;
if (!errors.length) {
  errors.push(...rosterErrors(data, parseCsv(await readFile(resolve(root, data.event.source_csv), 'utf8'))));
}
if (data.event.id !== 'badge-framework-demo' || data.event.source_csv !== 'roster.example.csv'
  || data.guests.some(guest => !guest.id.startsWith('demo-')
    || !guest.background_summary.startsWith('Fictional '))) {
  errors.push('Public builds require the bundled fictional demonstration data, never a real event.');
}
if (errors.length) throw new Error(errors.join('\n'));

const output = resolve(root, 'site');
await buildOutputs(data, root, output);
for (const name of ['samples.html', 'guest-review.html', 'proofs.html']) {
  const file = resolve(output, name);
  const html = (await readFile(file, 'utf8')).replace('<main>',
    '<main><div class="notice"><strong>FICTIONAL DEMO.</strong> Example names and backgrounds only. No real guest list or attendee research is published.</div>');
  await writeFile(file, html);
  if (name === 'samples.html') await writeFile(resolve(output, 'index.html'), html);
}
console.log('Public site built from fictional examples only. Real-event files were not read.');

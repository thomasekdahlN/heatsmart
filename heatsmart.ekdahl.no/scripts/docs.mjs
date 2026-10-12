// Copies the user guide (lib/help.ts, shown on the Help tab) into README.md, README.no.md and README.nl.md.
import fs from 'node:fs';
import { helpMarkdown } from '../lib/help.ts';

const START = '<!-- guide:start -->';
const END = '<!-- guide:end -->';

for (const [file, lang] of [['README.md', 'en'], ['README.no.md', 'no'], ['README.nl.md', 'nl']]) {
  const text = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0) throw new Error(`${file}: missing guide markers`);
  const next = `${text.slice(0, a + START.length)}\n\n${helpMarkdown(lang)}\n${text.slice(b)}`;
  if (next !== text) fs.writeFileSync(new URL(`../${file}`, import.meta.url), next);
}
console.log('README guide updated');

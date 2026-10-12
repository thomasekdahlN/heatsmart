import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

describe('the app manifest', () => {
  it('has the same version in package.json, .homeycompose/app.json and app.json', () => {
    const versions = ['package.json', '.homeycompose/app.json', 'app.json'].map((p) => read(p).version);
    expect(new Set(versions).size).toBe(1);
  });

  it('has a changelog entry for the current version', () => {
    expect(read('.homeychangelog.json')[read('package.json').version]).toBeDefined();
  });
});

describe('flow cards follow the store guidelines for titles', () => {
  const cards: Array<{ file: string; card: any }> = [];
  for (const kind of ['triggers', 'conditions', 'actions']) {
    const dir = new URL(`../.homeycompose/flow/${kind}/`, import.meta.url);
    for (const f of fs.readdirSync(dir)) cards.push({ file: `${kind}/${f}`, card: JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')) });
  }

  it('finds the cards', () => {
    expect(cards.length).toBeGreaterThan(10);
  });

  it('never start with, or contain, the app name: the cards are already shown under HeatSmart', () => {
    for (const { file, card } of cards) for (const key of ['title', 'titleFormatted']) for (const text of Object.values<string>(card[key] ?? {})) expect(text, `${file} ${key}`).not.toMatch(/heatsmart/i);
  });

  it('have no parentheses in a title: the explanation belongs in the hint', () => {
    for (const { file, card } of cards) for (const key of ['title', 'titleFormatted']) for (const text of Object.values<string>(card[key] ?? {})) expect(text, `${file} ${key}`).not.toMatch(/[()]/);
  });
});

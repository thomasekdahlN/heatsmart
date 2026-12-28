import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

describe('the app manifest', () => {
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

describe('the widget APIs', () => {
  // Homey Pro answered "Missing implementation" for widget methods that had the same name as a method of the app's own API
  // (setHouseMode, setDayCalendar, setArrival), so every name is used once across the app and all widgets.
  const app = read('app.json');
  const widgets = Object.keys(app.widgets);

  it('each widget method has its own name, not one of the app API or another widget', () => {
    const seen = new Map<string, string>(Object.keys(app.api).map((n) => [n, 'app']));
    for (const w of widgets) {
      for (const n of Object.keys(app.widgets[w].api)) {
        expect(seen.get(n), `${w}.${n}`).toBeUndefined();
        seen.set(n, w);
      }
    }
  });

  it('each widget method in the manifest is in its api.js, and api.js has nothing else', async () => {
    for (const w of widgets) {
      const impl = (await import(`../widgets/${w}/api.js`)).default;
      expect(Object.keys(impl).sort(), w).toEqual(Object.keys(app.widgets[w].api).sort());
    }
  });
});

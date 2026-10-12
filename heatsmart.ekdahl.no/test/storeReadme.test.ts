import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');

/**
 * The App Store guideline for the readme (1.3): a short summary in one or two paragraphs, plain text, no headers, no list of
 * features, no URLs. The full description of what the app does is in README.md (git) and in the Help tab.
 */
describe('the store readme (README.txt, one per language) follows the App Store guidelines', () => {
  for (const file of ['README.txt', 'README.no.txt', 'README.nl.txt']) {
    describe(file, () => {
      const text = fs.readFileSync(path.join(root, file), 'utf8').trim();
      const paragraphs = text.split(/\n\s*\n/);

      it('is one or two paragraphs and short', () => {
        expect(paragraphs.length).toBeGreaterThanOrEqual(1);
        expect(paragraphs.length).toBeLessThanOrEqual(2);
        expect(text.length).toBeLessThan(900);
      });

      it('is plain text: no list, no header, no Markdown', () => {
        for (const line of text.split('\n')) {
          expect(line, 'list item').not.toMatch(/^\s*([-*•]|\d+\.)\s/);
          expect(line, 'header').not.toMatch(/^\s*#/);
        }
        expect(text).not.toMatch(/[*_`]|\]\(|<[a-z]/i);
        expect(text.split('\n').length, 'one line per paragraph (single line spacing)').toBe(paragraphs.length + (paragraphs.length - 1));
      });

      it('has no URL or web address', () => {
        expect(text).not.toMatch(/https?:|www\.|\b[a-z0-9-]+\.(no|com|org|net|nl|app|io|eu)\b/i);
      });
    });
  }
});

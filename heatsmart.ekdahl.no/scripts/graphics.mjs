// Draws the app, device and widget preview images from design/*.svg (needs Google Chrome and ImageMagick).
// The device images and widget previews have no background: the PNGs are transparent where the SVG draws nothing.
// Widget previews may not hold text or look like screenshots (App Store guideline 1.10): simple shapes only.
//   node scripts/graphics.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** [design file, output folder, [name, width, height][]] */
const jobs = [
  ['hero', 'assets/images', 1000, 700, [['xlarge', 1000, 700], ['large', 500, 350], ['small', 250, 175]]],
  ['driver-house', 'drivers/house/assets/images', 1000, 1000, [['xlarge', 1000, 1000], ['large', 500, 500], ['small', 75, 75]]],
];

/** Renders an SVG file to a PNG of the given size with a transparent background. */
function render(svg, png, w, h) {
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--screenshot=${png}`, `--window-size=${w},${h}`, `file://${svg}`], { stdio: 'ignore' });
}

for (const [name, out, w, h, sizes] of jobs) {
  const full = path.join(root, out, 'xlarge.png');
  render(path.join(root, 'design', `${name}.svg`), full, w, h);
  for (const [size, sw, sh] of sizes) {
    if (size === 'xlarge') continue;
    execFileSync('magick', [full, '-filter', 'Lanczos', '-resize', `${sw}x${sh}!`, path.join(root, out, `${size}.png`)]);
  }
  console.log(`${name}: ${sizes.map(([s]) => s).join(', ')}`);
}

// Widget previews: design/widget-<name>.svg as is (light), and with class="dark" on the root for the dark version.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'heatsmart-'));
for (const name of ['arrival', 'daycalendar', 'house', 'rooms']) {
  const light = path.join(root, 'design', `widget-${name}.svg`);
  const dark = path.join(tmp, `widget-${name}-dark.svg`);
  fs.writeFileSync(dark, fs.readFileSync(light, 'utf8').replace('class="light"', 'class="dark"'));
  render(light, path.join(root, 'widgets', name, 'preview-light.png'), 1024, 1024);
  render(dark, path.join(root, 'widgets', name, 'preview-dark.png'), 1024, 1024);
  console.log(`widget ${name}: light, dark`);
}

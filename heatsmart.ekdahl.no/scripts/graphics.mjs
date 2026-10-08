// Draws the app and device images from design/*.svg (needs Google Chrome and ImageMagick).
// The device images have no background: the PNGs are transparent where the SVG draws nothing.
//   node scripts/graphics.mjs
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** [design file, output folder, [name, width, height][]] */
const jobs = [
  ['hero', 'assets/images', 1000, 700, [['xlarge', 1000, 700], ['large', 500, 350], ['small', 250, 175]]],
  ['driver-house', 'drivers/house/assets/images', 1000, 1000, [['xlarge', 1000, 1000], ['large', 500, 500], ['small', 75, 75]]],
  ['driver-room', 'drivers/room/assets/images', 1000, 1000, [['xlarge', 1000, 1000], ['large', 500, 500], ['small', 75, 75]]],
];

for (const [name, out, w, h, sizes] of jobs) {
  const full = path.join(root, out, 'xlarge.png');
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--screenshot=${full}`, `--window-size=${w},${h}`, `file://${path.join(root, 'design', `${name}.svg`)}`], { stdio: 'ignore' });
  for (const [size, sw, sh] of sizes) {
    if (size === 'xlarge') continue;
    execFileSync('magick', [full, '-filter', 'Lanczos', '-resize', `${sw}x${sh}!`, path.join(root, out, `${size}.png`)]);
  }
  console.log(`${name}: ${sizes.map(([s]) => s).join(', ')}`);
}

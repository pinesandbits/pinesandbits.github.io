// Generates the Pines and Bits logo mark (SVG, plus logo.png and avatar.png) and the hero scene as SVG. Run: node tools/gen-art.mjs site
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import opentype from 'opentype.js';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const out = process.argv[2];

// Seeded PRNG so the scatter is the same every run
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The pine: half-widths (cells per side of the centre line) from the tip down, then a two-cell trunk
const TREE = [1, 2, 3, 2, 3, 4, 3, 4, 5, 4, 5, 6];
const COLS = 12;

// Left half solid (merged into one rect per row), right half dissolving into square pixels
function pine({ cell, left, rights, seed, scatter, scatterColors, x0 = 0, y0 = 0, trunkRows = 2, fade = 0.6 }) {
  const rand = rng(seed);
  const parts = [];
  const rows = [...TREE, ...Array(trunkRows).fill(1)];
  rows.forEach((h, r) => {
    const y = y0 + r * cell;
    parts.push(`<rect x="${x0 + (COLS / 2 - h) * cell}" y="${y}" width="${h * cell}" height="${cell}" fill="${left}"/>`);
    for (let k = 0; k < h; k++) {
      const col = COLS / 2 + k;
      const dist = (k + 1) / 6; // 0..1 across the right half
      const trunk = r >= TREE.length;
      const keep = trunk || rand() > dist * dist * fade * 1.25 - 0.02;
      if (keep) parts.push(`<rect x="${x0 + col * cell}" y="${y}" width="${cell}" height="${cell}" fill="${rights[Math.floor(rand() * rights.length)]}"/>`);
    }
  });
  // Pixels drifting off the right side, up and out
  for (let i = 0; i < scatter; i++) {
    const size = cell * (rand() < 0.65 ? 0.5 : rand() < 0.7 ? 1 : 0.75);
    const col = COLS / 2 + 1 + rand() * 8;
    const row = rand() * rows.length * 0.8;
    const drift = (col - COLS / 2) / 8;
    const x = x0 + Math.round((col * cell) / (size / 2)) * (size / 2);
    const y = y0 + Math.round(((row - drift * 3) * cell) / (size / 2)) * (size / 2);
    parts.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="${scatterColors[Math.floor(rand() * scatterColors.length)]}" opacity="${(0.95 - drift * 0.5).toFixed(2)}"/>`);
  }
  return parts.join('\n  ');
}

// The look of the mark: mint on dark. The logo, the favicon and the avatar are drawn with it, and so is the scene's tree, so
// they all share one tree, down to which pixels dissolve. (The wordmarks use the brand colours, with the same seed.)
const MARK = {
  left: '#eafff5',
  rights: ['#3be08f', '#1fbf7c', '#7af0b8', '#16a085'],
  seed: 7,
  scatter: 14,
  scatterColors: ['#3be08f', '#7af0b8', '#1fbf7c', '#2bb5a0']
};

// ---- logo.svg: the mark on a transparent background (used in the header and as favicon) ----
const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 76 64" shape-rendering="crispEdges" role="img" aria-label="Pines and Bits">
  ${pine({ cell: 4, ...MARK })}
</svg>
`;
writeFileSync(join(out, 'logo.svg'), logo);
// The same mark on a rounded dark tile, for the browser tab
writeFileSync(
  join(out, 'favicon.svg'),
  logo.replace('role="img" aria-label="Pines and Bits">', 'role="img" aria-label="Pines and Bits">\n  <rect x="-4" y="-4" width="76" height="64" rx="10" fill="#0b3b3a" shape-rendering="geometricPrecision"/>')
);

// ---- PNGs of the mark, for the GitHub organisation avatar and anywhere SVG isn't accepted ----
// The mark is axis-aligned rects on integer coordinates, so it is rasterised here at an integer scale (no dependencies)
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function png(width, height, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height); // each scanline starts with filter byte 0
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Draws the rects of an SVG string, in order, then any text paths ([[path, colour], ...]), onto a w x h unit canvas shifted by (dx, dy), at `scale` pixels per unit
function rasterise(svg, { w, h, dx, dy, scale, background, text = [] }) {
  const px = Buffer.alloc(w * scale * h * scale * 4);
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  // Source-over compositing, so the translucent drifting pixels blend with whatever is beneath them
  const fill = (x0, y0, x1, y1, [r, g, b], opacity = 1) => {
    for (let y = Math.max(0, y0); y < Math.min(h * scale, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(w * scale, x1); x++) {
        const i = (y * w * scale + x) * 4;
        const dstA = px[i + 3] / 255;
        const outA = opacity + dstA * (1 - opacity);
        [r, g, b].forEach((c, k) => (px[i + k] = Math.round((c * opacity + px[i + k] * dstA * (1 - opacity)) / outA)));
        px[i + 3] = Math.round(outA * 255);
      }
  };
  if (background) fill(0, 0, w * scale, h * scale, hex(background));
  for (const [, tag] of svg.matchAll(/<rect ([^>]*?)\/>/g)) {
    const a = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    if (!a.fill?.startsWith('#')) continue; // skips the favicon's tile, which uses rx
    const x = (Number(a.x ?? 0) + dx) * scale;
    const y = (Number(a.y ?? 0) + dy) * scale;
    fill(x, y, x + a.width * scale, y + a.height * scale, hex(a.fill), a.opacity ? Number(a.opacity) : 1);
  }
  for (const [path, color] of text) fillPath(px, w * scale, h * scale, path, scale, hex(color));
  return png(w * scale, h * scale, px);
}
// logo.png: the mark on transparent (viewBox -4 -4 76 64, so unit 0 is shifted by 4)
writeFileSync(join(out, 'logo.png'), rasterise(logo, { w: 76, h: 64, dx: 4, dy: 4, scale: 16 }));
// avatar.png: 1000x1000 square on the dark tile colour; GitHub crops it to a circle/rounded square itself.
// The tree itself (48 x 56 units, centre 24,28) is centred, not the viewBox, so the drifting pixels hang off to the right
writeFileSync(join(out, 'avatar.png'), rasterise(logo, { w: 100, h: 100, dx: 50 - 24, dy: 50 - 28, scale: 10, background: '#0b3b3a' }));

// ---- Wordmark logos: the mark above "PINES & BITS" in Montserrat, as logo-name.{svg,png} (dark text, for light
// backgrounds) and logo-name-dark.{svg,png} (light text on the dark tile) ----
const fontFile = (weight) => {
  const b = readFileSync(new URL(`../node_modules/@fontsource/montserrat/files/montserrat-latin-${weight}-normal.woff`, import.meta.url));
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const titleFont = fontFile(700);
// The page's own copy of Montserrat Bold, for the name in the header and the hero title: self-hosted, so no font CDN is
// called, and with its licence (SIL Open Font License), which asks to be kept with the font
mkdirSync(join(out, 'fonts'), { recursive: true });
copyFileSync(new URL('../node_modules/@fontsource/montserrat/files/montserrat-latin-700-normal.woff2', import.meta.url), join(out, 'fonts', 'montserrat-700.woff2'));
copyFileSync(new URL('../node_modules/@fontsource/montserrat/LICENSE', import.meta.url), join(out, 'fonts', 'LICENSE.txt'));

// A centred line of text at (cx, baseline), as an opentype.js Path (letterSpacing in em; the trailing gap is not counted)
function line(font, text, { cx, y, size, spacing }) {
  const width = font.getAdvanceWidth(text, size, { letterSpacing: spacing }) - spacing * size;
  return font.getPath(text, cx - width / 2, y, size, { letterSpacing: spacing });
}

// Flattens a path's curves into polygons (one per subpath), in path units
function polygons(path) {
  const polys = [];
  let cur = [];
  let x = 0;
  let y = 0;
  const N = 8;
  for (const c of path.commands) {
    if (c.type === 'M') {
      if (cur.length) polys.push(cur);
      cur = [[c.x, c.y]];
    } else if (c.type === 'L') cur.push([c.x, c.y]);
    else if (c.type === 'Q')
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        cur.push([(1 - t) ** 2 * x + 2 * (1 - t) * t * c.x1 + t * t * c.x, (1 - t) ** 2 * y + 2 * (1 - t) * t * c.y1 + t * t * c.y]);
      }
    else if (c.type === 'C')
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        const u = 1 - t;
        cur.push([u ** 3 * x + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t ** 3 * c.x, u ** 3 * y + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t ** 3 * c.y]);
      }
    x = c.x ?? x;
    y = c.y ?? y;
  }
  if (cur.length) polys.push(cur);
  return polys;
}

// Anti-aliased nonzero fill of a path onto an RGBA buffer, by 4x4 supersampling. `scale` is pixels per path unit.
function fillPath(px, width, height, path, scale, [r, g, b]) {
  const SS = 4;
  const polys = polygons(path).map((p) => p.map(([x, y]) => [x * scale * SS, y * scale * SS]));
  const edges = polys.flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]])).filter(([a, b]) => a[1] !== b[1]);
  const cover = new Float32Array(width * height);
  for (let sy = 0; sy < height * SS; sy++) {
    const yc = sy + 0.5;
    const xs = [];
    for (const [a, b] of edges) {
      if ((a[1] <= yc) !== (b[1] <= yc)) xs.push([a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]);
    }
    xs.sort((p, q) => p[0] - q[0]);
    let wind = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      wind += xs[i][1];
      if (wind === 0) continue;
      for (let sx = Math.max(0, Math.round(xs[i][0])); sx < Math.min(width * SS, Math.round(xs[i + 1][0])); sx++) cover[Math.floor(sy / SS) * width + Math.floor(sx / SS)] += 1 / (SS * SS);
    }
  }
  for (let i = 0; i < cover.length; i++) {
    const a = Math.min(1, cover[i]);
    if (!a) continue;
    const dstA = px[i * 4 + 3] / 255;
    const outA = a + dstA * (1 - a);
    [r, g, b].forEach((c, k) => (px[i * 4 + k] = Math.round((c * a + px[i * 4 + k] * dstA * (1 - a)) / outA)));
    px[i * 4 + 3] = Math.round(outA * 255);
  }
}

// `layout` is the canvas in units (w x h), the PNG's pixels per unit (scale), the top of the tree and the baseline of the
// title. The default is the logo's; the social card is 200 x 105 units at 6 px, which is exactly 1200 x 630.
const LOGO_LAYOUT = { w: 160, h: 102, scale: 8, treeY: 14, baseline: 88, titleSize: 14 };
const wordmark = ({ file, background, treeLeft, treeRights, scatterColors, title, layout = LOGO_LAYOUT }) => {
  const { w: NAME_W, h: NAME_H, scale, treeY, baseline, titleSize } = layout;
  const tree = pine({ cell: 4, left: treeLeft, rights: treeRights, seed: 7, scatter: 14, scatterColors, x0: NAME_W / 2 - 24, y0: treeY });
  const paths = [[line(titleFont, 'PINES & BITS', { cx: NAME_W / 2, y: baseline, size: titleSize, spacing: 0.03 }), title]];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${NAME_W} ${NAME_H}" role="img" aria-label="Pines and Bits">
  <rect width="${NAME_W}" height="${NAME_H}" fill="${background}"/>
  <g shape-rendering="crispEdges">
  ${tree}
  </g>
  ${paths.map(([p, fill]) => `<path d="${p.toPathData(2)}" fill="${fill}"/>`).join('\n  ')}
</svg>
`;
  writeFileSync(join(out, `${file}.svg`), svg);
  // The rects through rasterise(); the text then goes on top, anti-aliased
  const png8 = rasterise(svg, { w: NAME_W, h: NAME_H, dx: 0, dy: 0, scale, background, text: paths.map(([p, fill]) => [p, fill]) });
  writeFileSync(join(out, `${file}.png`), png8);
};
wordmark({
  file: 'logo-name',
  // Brand colours: #123E29 #00B871 #007978 #F4F4F2
  background: '#F4F4F2',
  treeLeft: '#123E29',
  treeRights: ['#00B871', '#007978', '#00B871', '#007978', '#123E29'],
  scatterColors: ['#00B871', '#007978'],
  title: '#123E29'
});
const DARK_WORDMARK = {
  background: '#123E29',
  treeLeft: '#F4F4F2',
  treeRights: ['#00B871', '#007978', '#00B871', '#007978', '#F4F4F2'],
  scatterColors: ['#00B871', '#007978'],
  title: '#F4F4F2'
};
wordmark({ file: 'logo-name-dark', ...DARK_WORDMARK });
// The picture shown when a link to the site is shared (Open Graph / Twitter card): the dark wordmark at 1200 x 630
wordmark({ file: 'social-card', ...DARK_WORDMARK, layout: { w: 200, h: 105, scale: 6, treeY: 15, baseline: 89, titleSize: 15 } });
// apple-touch-icon.png: 180 x 180, the mark on the dark tile, centred on the tree like the avatar. iOS rounds the corners itself.
writeFileSync(join(out, 'apple-touch-icon.png'), rasterise(logo, { w: 90, h: 90, dx: 45 - 24, dy: 45 - 28, scale: 2, background: '#0b3b3a' }));

// ---- scene.svg: the hero art. A tiered pine, solid on the left and dissolving into pixels on the right, over layered
// low-poly hills with pixel clusters climbing them. It sits on the dark band of the page, so the top is transparent and
// the bottom is exactly FLOOR, the page colour (--deep), so the art melts into what is below it ----
const W = 1200; // a panorama: the page shows it across the right 80% of the hero, behind the text, with the tree on the right
const H = 560;
const FLOOR = '#0a3f3a';
const r2 = rng(21);
const pick = (a) => a[Math.floor(r2() * a.length)];
const poly = (pts, fill) => `<polygon points="${pts.map(([x, y]) => `${x},${y}`).join(' ')}" fill="${fill}"/>`;
const cellRect = (x, y, s, fill, opacity = 1) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${fill}"${opacity < 1 ? ` opacity="${opacity.toFixed(2)}"` : ''}/>`;
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// y of a polyline at x
function at(pts, x) {
  const i = Math.max(0, pts.findIndex(([px]) => px > x) - 1);
  const [x0, y0] = pts[i];
  const [x1, y1] = pts[Math.min(i + 1, pts.length - 1)];
  return x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
}

// The pine is the logo's, drawn bigger with the same pine() and MARK, so it is the same tree, pixel for pixel: the same
// silhouette, the same pixels dissolved, the same drifting pixels. The only addition is a longer trunk below it (the hills
// hide its base), added after, so it cannot change anything above.
const CX = 800; // the centre line of the tree
const TOP = 58;
const C = 20;
const LIGHT = '#F4F4F2';
const GREEN = '#00B871';
const TEAL = '#007978';
const PALE = '#5fe0a8';
const DARK = '#0b3a36'; // the scene's tree has a dark green left half, against the glow, where the mark's is light
const EXTRA_TRUNK = 5;
const ROWS = [...TREE, ...Array(2 + EXTRA_TRUNK).fill(1)];
const treeRows = [pine({ cell: C, ...MARK, left: DARK, x0: CX - (COLS / 2) * C, y0: TOP })];
for (let i = 0; i < EXTRA_TRUNK; i++) {
  const y = TOP + (TREE.length + 2 + i) * C;
  treeRows.push(`<rect x="${CX - C}" y="${y}" width="${C}" height="${C}" fill="${DARK}"/>`);
  treeRows.push(cellRect(CX, y, C, pick(MARK.rights)));
}
// Whether the point is inside the right half of the tree
const inTree = (x, y) => {
  const row = Math.floor((y - TOP) / C);
  const col = Math.floor((x - CX) / C);
  return row >= 0 && row < ROWS.length && col >= 0 && col < ROWS[row];
};
const cells = [];
// Pixels drifting off the right of the tree, densest next to it and fanning up and out towards the top-right corner of the
// art, ever more spread out, smaller and fainter the further they go.
const drift = (x, y, u, s = pick([8, 8, 8, 16, 16])) => {
  if (inTree(x + s / 2, y + s / 2)) return;
  cells.push(cellRect(x, y, s, pick(MARK.scatterColors), Math.max(0.25, 0.95 - u * 0.6)));
};
for (let i = 0; i < 90; i++) {
  const u = r2() ** 1.4; // 0 at the tree, 1 at the right edge of the art
  const x = Math.round((CX + 56 + u * (W - 8 - CX - 56)) / 8) * 8;
  const top = (TOP - 20) * (1 - u); // the cloud's ceiling rises to the top of the art...
  const bottom = TOP + 300 - u * 160; // ...and its floor rises too, so it narrows to the corner
  drift(x, Math.round((top + r2() * (bottom - top)) / 8) * 8, u);
}
// A few right in the corner, so the cloud is seen to reach it
for (let i = 0; i < 9; i++) {
  const x = Math.round((W - 130 + r2() * 122) / 8) * 8;
  drift(x, Math.round((r2() * 64) / 8) * 8, 0.9, pick([8, 8, 16]));
}

// Hills: a ridge line and a ragged base line, cut into triangles of flat tone
function facets(ridge, baseY, jag, tones, lit) {
  const tris = [];
  const base = ridge.map(([x]) => [x, baseY + (r2() - 0.5) * jag]);
  for (let i = 0; i < ridge.length - 1; i++) {
    const [a, b, c, d] = [ridge[i], ridge[i + 1], base[i], base[i + 1]];
    const rising = b[1] < a[1];
    const toneFor = () => (r2() < 0.28 ? pick(lit) : pick(tones));
    tris.push({ pts: [a, b, c], fill: rising ? toneFor() : pick(tones) });
    tris.push({ pts: [b, d, c], fill: toneFor() });
  }
  return { tris, svg: tris.map((t) => poly(t.pts, t.fill)) };
}
// Ridge lines, hand-placed so the peaks are sharp: few vertices, alternating high and low. The ranges slope down towards
// the left edge, and climb on the right, up to the border, where their pixels dissolve.
const farRidge = [[0, 462], [100, 420], [210, 376], [330, 302], [450, 324], [560, 270], [690, 340], [800, 372], [900, 310], [1010, 258], [1110, 312], [1200, 240]];
const backRidge = [[0, 470], [90, 452], [170, 426], [260, 440], [370, 376], [480, 424], [590, 384], [690, 428], [800, 416], [890, 398], [960, 356], [1040, 400], [1110, 326], [1200, 300]];
// The forefront is spiky, with the biggest hills and valleys. It starts with a mountain that covers the ranges behind it: it
// peaks early and stays high to the edge, so the left edge of the art is dark green from the shoulder down, which carries
// the floor colour up into the faded left edge. On the right it climbs to the border.
const frontRidge = [[0, 420], [60, 428], [130, 404], [200, 462], [270, 490], [340, 430], [420, 486], [500, 432], [580, 490], [660, 444], [740, 488], [810, 448], [880, 486], [940, 396], [1030, 472], [1100, 484], [1160, 430], [1200, 372]];
// Three ranges for depth: a far one, close to the sky in tone, then the lit back range, then the dark forefront
const far = facets(farRidge, 470, 30, ['#0f6256', '#10685b', '#0e5d51', '#126e60'], ['#168070', '#14796a']);
const back = facets(backRidge, 480, 40, ['#0f6b5c', '#127a66', '#15896f', TEAL, '#0d5a50'], [GREEN, PALE, '#1a9a7a']);
// The forefront is the floor colour, so it melts into the page; one polygon, so there are no seams between facets
const frontPoly = [...frontRidge, [W, 540], [0, 540]];
const front = [poly(frontPoly, FLOOR)];

// The mountain dissolving into pixels: cells rise from the ridge, thinning out upward. The ones at the foot take the colour
// of the facet beneath them, so the mountain seems to break up into pixels; higher up (past `own` px) they are more and
// more often a colour from `palette` instead.
function dissolve(ridge, tris, x0, x1, maxH, palette, { size = 10, exp = 2.6, foot = 0.4, own = 60 } = {}) {
  const out = [];
  for (let x = Math.floor(x0 / size) * size; x < x1; x += size) {
    const top = at(ridge, x + size / 2);
    const h = maxH(x + size / 2);
    if (h <= 0) continue; // outside the taper: nothing rises here, so no foot row either
    for (let y = Math.floor((top - h) / size) * size; y < top + size; y += size) {
      const d = top - (y + size / 2); // height of the cell's centre above the ridge
      if (d < -size / 2) continue; // below the ridge: the mountain itself
      const p = d <= size * 2 ? foot : Math.max(0, 1 - d / h) ** exp;
      if (r2() >= p) continue;
      const base = tris.find((t) => inside(t.pts, x + size / 2, top + 6))?.fill ?? TEAL;
      out.push(cellRect(x, y, size, r2() < Math.max(0, 1 - d / own) ? base : pick([...palette, base])));
    }
  }
  return out;
}
const peak = (at, reach, height) => (x) => Math.max(0, height * (1 - Math.abs(x - at) / reach));
// All three ranges dissolve from their ends on the right, running right up to the border of the art, in fine pixels. Each
// layer is drawn in front of the one before, so the dissolves stack up in depth.
const TREE_GREENS = MARK.rights;
const farPixels = dissolve(farRidge, far.tris, 1000, 1200, peak(1200, 200, 90), TREE_GREENS);
const rightCluster = dissolve(backRidge, back.tris, 1040, 1200, peak(1200, 160, 90), TREE_GREENS);
// The forefront's pixels stay in dark greens, and change colour sooner than the lit ones
const DARKS = ['#0b4a44', '#0d5a50', '#0b4a44', '#0f6b5c', '#127a66'];
const frontTris = [{ pts: frontPoly, fill: FLOOR }];
const frontPixels = dissolve(frontRidge, frontTris, 1030, 1200, peak(1200, 170, 110), DARKS, { own: 30 });

// Pine silhouettes across the scene, drawn behind the forefront mountain, so each rises out from behind its ridge where it
// stands. They are a little lighter than the forefront, to stand apart from it. They keep clear of the tree and of the
// dissolving pixels on the right. Positions are random but evenly spread: the free space is cut into equal slots, with one
// pine at a random spot in the middle of each, so they never clump.
const forest = [];
const FREE = [[16, 660], [940, 1016]]; // x ranges the pines may stand in
const freeLength = FREE.reduce((n, [a, b]) => n + (b - a), 0);
const PINES = 13;
for (let i = 0; i < PINES; i++) {
  let t = ((i + 0.2 + r2() * 0.6) * freeLength) / PINES; // distance along the free space
  let x = FREE[0][0];
  for (const [a, b] of FREE) {
    if (t <= b - a || (a === FREE[FREE.length - 1][0])) {
      x = a + Math.min(t, b - a);
      break;
    }
    t -= b - a;
  }
  const base = at(frontRidge, x) + 14; // the foot is hidden by the forefront
  const hgt = 70 + r2() * 90;
  const w = 14 + hgt * 0.22;
  const tiers = 3;
  for (let t = 0; t < tiers; t++) {
    const y1 = base - hgt + (t * hgt) / (tiers + 0.4);
    const y2 = base - hgt + ((t + 1.4) * hgt) / (tiers + 0.4);
    const ww = (w * (t + 1.2)) / (tiers + 0.2);
    forest.push(poly([[x, y1], [x + ww / 2, y2], [x - ww / 2, y2]], i % 3 === 0 ? '#0d5a50' : '#0b4a44'));
  }
}

const scene = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="A pine tree dissolving into pixels over low hills">
  <defs>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#3be08f" stop-opacity="0.45"/>
      <stop offset="0.55" stop-color="#1fbf7c" stop-opacity="0.12"/>
      <stop offset="1" stop-color="${GREEN}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse cx="${CX + 30}" cy="250" rx="320" ry="260" fill="url(#glow)"/>
  <g shape-rendering="crispEdges">
  ${treeRows.join('\n  ')}
  ${cells.join('\n  ')}
  </g>
  ${far.svg.join('\n  ')}
  <g shape-rendering="crispEdges">
  ${farPixels.join('\n  ')}
  </g>
  ${back.svg.join('\n  ')}
  <g shape-rendering="crispEdges">
  ${rightCluster.join('\n  ')}
  </g>
  ${forest.join('\n  ')}
  ${front.join('\n  ')}
  <g shape-rendering="crispEdges">
  ${frontPixels.join('\n  ')}
  </g>
  <rect x="0" y="492" width="${W}" height="${H - 492}" fill="${FLOOR}"/>
</svg>
`;
writeFileSync(join(out, 'scene.svg'), scene);
console.log('logo.svg', logo.length, 'scene.svg', scene.length);

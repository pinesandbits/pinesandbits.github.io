// Generates the Pines and Bits logo mark and the hero scene as SVG. Run: node gen.mjs <site dir>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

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

// ---- logo.svg: the mark on a transparent background (mint on dark; used in the header and as favicon) ----
const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 76 64" shape-rendering="crispEdges" role="img" aria-label="Pines and Bits">
  ${pine({
    cell: 4,
    left: '#eafff5',
    rights: ['#3be08f', '#1fbf7c', '#7af0b8', '#16a085'],
    seed: 7,
    scatter: 14,
    scatterColors: ['#3be08f', '#7af0b8', '#1fbf7c', '#2bb5a0'],
    x0: 0,
    y0: 0
  })}
</svg>
`;
writeFileSync(join(out, 'logo.svg'), logo);
// The same mark on a rounded dark tile, for the browser tab
writeFileSync(
  join(out, 'favicon.svg'),
  logo.replace('role="img" aria-label="Pines and Bits">', 'role="img" aria-label="Pines and Bits">\n  <rect x="-4" y="-4" width="76" height="64" rx="10" fill="#0b3b3a" shape-rendering="geometricPrecision"/>')
);

// ---- scene.svg: the hero art. A dark pine dissolving into pixels over low-poly hills ----
const W = 720;
const H = 560;
const r2 = rng(21);
const scenePine = pine({
  cell: 22,
  left: '#0b3a36',
  rights: ['#35d68a', '#1fbf7c', '#7af0b8', '#14967f', '#2bb5a0'],
  seed: 11,
  scatter: 110,
  scatterColors: ['#35d68a', '#7af0b8', '#1fbf7c', '#2bb5a0', '#136f66'],
  x0: 230,
  y0: 56,
  trunkRows: 6,
  fade: 0.7
});

// Low-poly hills as flat triangles in teal and green tones
const tones = ['#0f6b5c', '#127a66', '#0d5a50', '#15896f', '#0b4a44', '#1a9a7a', '#0e6358'];
const hillPts = [];
for (let i = 0; i <= 10; i++) hillPts.push([i * (W / 10), 405 + Math.sin(i * 1.3) * 28 + (i % 2) * 14]);
const lowPts = hillPts.map(([x]) => [x, 470 + Math.cos(x / 70) * 14]);
const hills = [];
for (let i = 0; i < 10; i++) {
  const a = hillPts[i];
  const b = hillPts[i + 1];
  const c = lowPts[i];
  const d = lowPts[i + 1];
  hills.push(`<polygon points="${a} ${b} ${c}" fill="${tones[Math.floor(r2() * tones.length)]}"/>`);
  hills.push(`<polygon points="${b} ${d} ${c}" fill="${tones[Math.floor(r2() * tones.length)]}"/>`);
}
// Pixel-lit ridge on the right
const ridge = [];
for (let i = 0; i < 46; i++) {
  const x = 380 + r2() * 340;
  const y = 380 + r2() * 90;
  const s = r2() < 0.7 ? 8 : 16;
  ridge.push(`<rect x="${Math.round(x / 8) * 8}" y="${Math.round(y / 8) * 8}" width="${s}" height="${s}" fill="${['#35d68a', '#7af0b8', '#1fbf7c', '#2bb5a0'][Math.floor(r2() * 4)]}" opacity="${(0.35 + r2() * 0.6).toFixed(2)}"/>`);
}
// Distant forest silhouette on the left
const forest = [];
for (let i = 0; i < 16; i++) {
  const x = 6 + i * 22 + r2() * 8;
  const hgt = 28 + r2() * 46;
  forest.push(`<polygon points="${x},${468} ${x + 11},${468 - hgt} ${x + 22},${468}" fill="#0a3a36"/>`);
}
const floor = `<rect x="0" y="466" width="${W}" height="${H - 466}" fill="#0a3f3a"/>`;

const scene = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="A pine tree dissolving into pixels over low hills">
  <defs>
    <radialGradient id="glow" cx="50%" cy="48%" r="50%">
      <stop offset="0" stop-color="#3be08f" stop-opacity="0.45"/>
      <stop offset="0.55" stop-color="#1fbf7c" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#1fbf7c" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse cx="${W / 2 + 40}" cy="270" rx="330" ry="270" fill="url(#glow)"/>
  <g shape-rendering="crispEdges">
  ${ridge.join('\n  ')}
  </g>
  <g shape-rendering="crispEdges">
  ${scenePine}
  </g>
  ${hills.join('\n  ')}
  ${forest.join('\n  ')}
  ${floor}
</svg>
`;
writeFileSync(join(out, 'scene.svg'), scene);
console.log('logo.svg', logo.length, 'scene.svg', scene.length);

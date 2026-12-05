// Satellite imagery: stitch Esri World Imagery tiles into one canvas covering the
// area, and sample real colours from it (roads, roofs).
import { lonToTileX, latToTileY, tileXToLon, tileYToLat, mpp, pointInPolygon } from './geo.js';

const TILE = (z, y, x) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

function loadImg(url) {
  return new Promise((res) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}

// Esri returns a grey "Map data not yet available" tile when a zoom has no imagery.
function looksBlank(ctx, x, y) {
  const d = ctx.getImageData(x, y, 256, 256).data;
  let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 97) { const v = d[i]; s += v; s2 += v * v; n++; }
  const m = s / n; return s2 / n - m * m < 12;
}

export async function loadSatellite(proj, radius, maxPx = 2048, onProgress) {
  const { lat0, lon0 } = proj;
  // highest zoom whose stitched canvas fits maxPx
  let z = 19;
  while (z > 15 && (2 * radius) / mpp(lat0, z) + 512 > maxPx) z--;
  for (; z >= 15; z--) {
    const [n, w] = proj.toLatLon(-radius, radius), [s, e] = proj.toLatLon(radius, -radius);
    const x0 = Math.floor(lonToTileX(w, z)), x1 = Math.floor(lonToTileX(e, z));
    const y0 = Math.floor(latToTileY(n, z)), y1 = Math.floor(latToTileY(s, z));
    const cw = (x1 - x0 + 1) * 256, ch = (y1 - y0 + 1) * 256;
    const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const jobs = []; let done = 0; const total = (x1 - x0 + 1) * (y1 - y0 + 1);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(loadImg(TILE(z, ty, tx)).then((im) => {
      if (im) ctx.drawImage(im, (tx - x0) * 256, (ty - y0) * 256);
      onProgress && onProgress(++done / total);
    }));
    await Promise.all(jobs);
    // blank check on the centre tile → drop a zoom level
    const cx = Math.floor(lonToTileX(lon0, z)) - x0, cy = Math.floor(latToTileY(lat0, z)) - y0;
    if (z > 15 && looksBlank(ctx, cx * 256, cy * 256)) continue;
    const img = ctx.getImageData(0, 0, cw, ch).data;
    // geographic bounds of the canvas → local metres
    const north = tileYToLat(y0, z), south = tileYToLat(y1 + 1, z);
    const west = tileXToLon(x0, z), east = tileXToLon(x1 + 1, z);
    const [lx0, ly0] = proj.toLocal(north, west), [lx1, ly1] = proj.toLocal(south, east);
    const toPx = (e, nn) => {
      const [la, lo] = proj.toLatLon(e, nn);
      return [(lonToTileX(lo, z) - x0) * 256, (latToTileY(la, z) - y0) * 256];
    };
    const pix = (e, nn) => {
      const [px, py] = toPx(e, nn); const xi = px | 0, yi = py | 0;
      if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return null;
      const i = (yi * cw + xi) * 4; return [img[i], img[i + 1], img[i + 2]];
    };
    return { canvas, z, bounds: { west: lx0, north: ly0, east: lx1, south: ly1 }, pix, mpp: mpp(lat0, z) };
  }
  return null;
}

const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
// pixels that are clearly not pavement: tree canopy / grass, deep shadow
const vegetation = (c) => c[1] > c[0] + 6 && c[1] >= c[2] - 2;

// robust colour: drop vegetation + shadows, then mean of the middle 50% by luminance
export function robustColour(samples, { rejectGreen = true } = {}) {
  const ok = samples.filter((c) => c && lum(c) > 38 && (!rejectGreen || !vegetation(c)));
  if (ok.length < Math.max(4, samples.length * 0.3)) return null;
  ok.sort((a, b) => lum(a) - lum(b));
  const lo = Math.floor(ok.length * 0.25), hi = Math.max(lo + 1, Math.ceil(ok.length * 0.75));
  const m = [0, 0, 0];
  for (let i = lo; i < hi; i++) for (let k = 0; k < 3; k++) m[k] += ok[i][k];
  return m.map((v) => v / (hi - lo));
}

// Per-piece road colours: split each road into ~12 m pieces, sample a grid across the
// carriageway (centre ±35% of width), every 1.5 m along.
export function roadPieceColours(road, sat, fallback) {
  const pieces = []; const pts = road.pts; const half = road.w * 0.35;
  let acc = [], accLen = 0;
  const flush = () => { if (!acc.length) return; pieces.push(robustColour(acc)); acc = []; accLen = 0; };
  const startIdx = [0];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const L = Math.hypot(x1 - x0, y1 - y0) || 1e-6, ux = (x1 - x0) / L, uy = (y1 - y0) / L;
    for (let s = 0; s < L; s += 1.5) {
      const cx = x0 + ux * s, cy = y0 + uy * s;
      for (const o of [-1, -0.5, 0, 0.5, 1]) acc.push(sat.pix(cx - uy * half * o, cy + ux * half * o));
      accLen += 1.5;
      if (accLen >= 12) flush();
    }
    startIdx.push(pieces.length);
  }
  flush();
  // fill gaps (pieces hidden by trees) from neighbours, else fallback
  for (let i = 0; i < pieces.length; i++) if (!pieces[i]) {
    let j = 1; while (j < pieces.length && !pieces[i - j] && !pieces[i + j]) j++;
    pieces[i] = pieces[i - j] || pieces[i + j] || null;
  }
  return pieces.map((c) => c || fallback);
}

export function polygonColour(pts, sat) {
  let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (const [x, y] of pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  const step = Math.max(0.8, Math.sqrt(((maxx - minx) * (maxy - miny)) / 400));
  const s = [];
  // shrink inwards a little: edges bleed into walls/street
  for (let x = minx + step / 2; x < maxx; x += step) for (let y = miny + step / 2; y < maxy; y += step)
    if (pointInPolygon(x, y, pts)) s.push(sat.pix(x, y));
  return robustColour(s, { rejectGreen: false });
}

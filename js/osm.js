// Fetch OSM data around a point (Overpass) and turn it into local-metre features.
import { signedArea } from './geo.js';

const ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Race Overpass mirrors (staggered) and, later, the main OSM API as a last resort.
export async function fetchOSM(lat, lon, radius) {
  const dLat = radius / 111320, dLon = radius / (111320 * Math.cos((lat * Math.PI) / 180));
  const s = lat - dLat, n = lat + dLat, w = lon - dLon, e = lon + dLon;
  const bb = `(${s},${w},${n},${e})`;
  const q = `[out:json][timeout:50];(
    way["building"]${bb};relation["building"]["type"="multipolygon"]${bb};
    way["building:part"]${bb};
    way["highway"]${bb};
    way["leisure"~"^(park|garden|pitch|playground)$"]${bb};
    way["landuse"~"^(grass|forest|recreation_ground|village_green|cemetery)$"]${bb};
    way["natural"~"^(water|wood|scrub|tree_row)$"]${bb};
    node["natural"="tree"]${bb};
  );out geom qt;`;
  const body = 'data=' + encodeURIComponent(q);
  const ctrls = [];
  const later = (ms, fn) => new Promise((res, rej) => setTimeout(() => fn().then(res, rej), ms));
  const get = async (url, opts) => {
    const c = new AbortController(); ctrls.push(c);
    const r = await fetch(url, Object.assign({ signal: c.signal }, opts));
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.json();
  };
  const jobs = ENDPOINTS.map((u, i) => later(i * 6000, async () => {
    const j = await get(u, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    if (!j.elements || (j.remark && /error|timed out/i.test(j.remark) && !j.elements.length)) throw new Error('overpass remark ' + j.remark);
    return j;
  }));
  jobs.push(later(15000, async () => fromOsmApi(await get(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`))));
  try { return await Promise.any(jobs); } finally { ctrls.forEach((c) => c.abort()); }
}

// main-API JSON (nodes + ways with node refs) → Overpass "out geom" shape
function fromOsmApi(j) {
  const nodes = new Map(); const out = [];
  for (const el of j.elements) if (el.type === 'node') { nodes.set(el.id, el); if (el.tags && el.tags.natural === 'tree') out.push(el); }
  const ways = new Map();
  for (const el of j.elements) if (el.type === 'way') {
    const geometry = el.nodes.map((id) => nodes.get(id)).filter(Boolean).map((nd) => ({ lat: nd.lat, lon: nd.lon }));
    const w = { type: 'way', id: el.id, tags: el.tags || {}, geometry }; ways.set(el.id, w); out.push(w);
  }
  for (const el of j.elements) if (el.type === 'relation' && el.tags && el.tags.building) {
    out.push({ type: 'relation', id: el.id, tags: el.tags, members: el.members.filter((m) => m.type === 'way' && ways.has(m.ref)).map((m) => ({ role: m.role, geometry: ways.get(m.ref).geometry })) });
  }
  return { elements: out };
}

const ROAD = {
  motorway: { w: 14, kind: 'car' }, trunk: { w: 13, kind: 'car' }, primary: { w: 12, kind: 'car' },
  secondary: { w: 10, kind: 'car' }, tertiary: { w: 8.5, kind: 'car' },
  motorway_link: { w: 7, kind: 'car' }, trunk_link: { w: 7, kind: 'car' }, primary_link: { w: 7, kind: 'car' },
  secondary_link: { w: 6.5, kind: 'car' }, tertiary_link: { w: 6, kind: 'car' },
  residential: { w: 7, kind: 'car' }, unclassified: { w: 6.5, kind: 'car' }, living_street: { w: 5.5, kind: 'car' },
  service: { w: 4.5, kind: 'car' }, road: { w: 6, kind: 'car' },
  pedestrian: { w: 6, kind: 'walk' }, footway: { w: 2.2, kind: 'walk' }, path: { w: 1.8, kind: 'walk' },
  cycleway: { w: 2.4, kind: 'cycle' }, steps: { w: 2.2, kind: 'walk' }, track: { w: 3.5, kind: 'track' },
};

const num = (v) => { const n = parseFloat(String(v || '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

export function parseOSM(json, proj) {
  const buildings = [], roads = [], areas = [], trees = [];
  const loc = (g) => g.map((p) => proj.toLocal(p.lat, p.lon));
  const ring = (g) => {
    let pts = loc(g);
    if (pts.length > 1) { const f = pts[0], l = pts[pts.length - 1]; if (f[0] === l[0] && f[1] === l[1]) pts = pts.slice(0, -1); }
    if (pts.length < 3) return null;
    if (signedArea(pts) < 0) pts.reverse(); // make CCW (east/north frame)
    return pts;
  };
  for (const el of json.elements) {
    const t = el.tags || {};
    if (el.type === 'node' && t.natural === 'tree') { trees.push(proj.toLocal(el.lat, el.lon)); continue; }
    if (el.type === 'relation' && t.building) {
      for (const m of el.members || []) if (m.role === 'outer' && m.geometry) {
        const r = ring(m.geometry); if (r) buildings.push(makeBuilding(el.id, r, t));
      }
      continue;
    }
    if (el.type !== 'way' || !el.geometry) continue;
    if (t.building || t['building:part']) {
      if (t.building === 'roof' || t.location === 'underground' || num(t.layer) < 0) continue;
      const r = ring(el.geometry); if (r) buildings.push(makeBuilding(el.id, r, t));
    } else if (t.highway && ROAD[t.highway] && t.area !== 'yes' && !/^(proposed|construction)$/.test(t.highway) && t.tunnel !== 'yes' && t.layer !== '-1') {
      const spec = ROAD[t.highway];
      let w = num(t.width) || (num(t.lanes) ? num(t.lanes) * 3.2 : spec.w);
      if (t.oneway === 'yes' && !t.lanes && !t.width && spec.kind === 'car') w *= 0.75;
      roads.push({ id: el.id, pts: loc(el.geometry), w: Math.min(w, 30), kind: spec.kind, hw: t.highway, lanes: num(t.lanes), oneway: t.oneway === 'yes', bridge: t.bridge === 'yes', name: t.name || '', surface: t.surface || '' });
    } else if (t.natural === 'tree_row') {
      const pts = loc(el.geometry);
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const d = Math.hypot(x1 - x0, y1 - y0);
        for (let s = 0; s < d; s += 7) trees.push([x0 + ((x1 - x0) * s) / d, y0 + ((y1 - y0) * s) / d]);
      }
    } else if (/^(park|garden|pitch|playground)$/.test(t.leisure) || /^(grass|forest|recreation_ground|village_green|cemetery)$/.test(t.landuse) || /^(water|wood|scrub)$/.test(t.natural)) {
      const kind = t.natural === 'water' ? 'water' : (t.natural === 'wood' || t.landuse === 'forest') ? 'wood' : 'green';
      const r = ring(el.geometry); if (r) areas.push({ id: el.id, kind, pts: r });
    }
  }
  return { buildings, roads, areas, trees };
}

function makeBuilding(id, pts, t) {
  let h = num(t.height) || num(t['building:height']);
  const lv = num(t['building:levels']);
  const minH = num(t.min_height) || (num(t['building:min_level']) ? num(t['building:min_level']) * 3.2 : 0);
  let estimated = false;
  if (!h && lv) h = lv * 3.2 + (num(t['roof:levels']) || 0) * 2.5;
  if (!h) {
    estimated = true;
    const b = t.building;
    h = b === 'house' || b === 'detached' || b === 'garage' || b === 'shed' ? 6.5 :
        b === 'apartments' || b === 'residential' ? 15 : b === 'mosque' ? 12 : 12;
  }
  return { id, pts, h: Math.max(h, minH + 2.5), minH, estimated, colour: t['building:colour'] || null, roofColour: t['roof:colour'] || null, type: t.building || 'part' };
}

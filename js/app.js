import { makeProjection } from './geo.js';
import { fetchOSM, parseOSM } from './osm.js';
import { loadSatellite } from './sat.js';
import { createScene, nearestRoadStart } from './scene3d.js';
import { createControls } from './controls.js';

const $ = (s) => document.querySelector(s);
const qs = new URLSearchParams(location.search);
const saved = JSON.parse(localStorage.getItem('s3d.pick') || 'null');
let pick = qs.get('lat') ? { lat: +qs.get('lat'), lon: +qs.get('lon') } : saved || { lat: 35.7575, lon: 51.4097 };
let radius = +(qs.get('r') || 280);

// ---------- picker (MapLibre; its own 3D-buildings view = approach A) ----------
const SAT = { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 };
const map = new maplibregl.Map({
  container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty', center: [pick.lon, pick.lat], zoom: 16,
  attributionControl: { compact: true }, pixelRatio: Math.min(2, devicePixelRatio), maxPitch: 75,
});
const pinEl = document.createElement('div'); pinEl.className = 'pin';
const marker = new maplibregl.Marker({ element: pinEl }).setLngLat([pick.lon, pick.lat]).addTo(map);
const showCoords = () => { $('#coords').textContent = `${pick.lat.toFixed(5)}, ${pick.lon.toFixed(5)}`; };
showCoords();
map.on('click', (e) => { pick = { lat: e.lngLat.lat, lon: e.lngLat.lng }; marker.setLngLat(e.lngLat); showCoords(); localStorage.setItem('s3d.pick', JSON.stringify(pick)); });
map.on('load', () => {
  map.addSource('sat', SAT);
  const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, firstSymbol);
});
$('#btn-sat').onclick = (e) => {
  const on = e.currentTarget.classList.toggle('on');
  map.setLayoutProperty('sat', 'visibility', on ? 'visible' : 'none');
  if (map.getLayer('building-3d')) map.setPaintProperty('building-3d', 'fill-extrusion-opacity', on ? 0.75 : 1);
};
$('#btn-tilt').onclick = (e) => {
  const on = e.currentTarget.classList.toggle('on');
  map.easeTo(on ? { pitch: 65, zoom: Math.max(map.getZoom(), 16.5), bearing: -20 } : { pitch: 0, bearing: 0 });
};
document.querySelectorAll('#radius button').forEach((b) => {
  if (+b.dataset.r === radius) { document.querySelectorAll('#radius button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); }
  b.onclick = () => { document.querySelectorAll('#radius button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); radius = +b.dataset.r; };
});

// ---------- 3D world ----------
let S = null, C = null, running = false, data = null, stats = null;
const msg = (t) => { $('#load-msg').textContent = t; };

async function enter() {
  $('#picker').hidden = true; $('#world').hidden = false; $('#loading').hidden = false;
  if (!S) {
    S = createScene($('#gl'));
    C = createControls(S.camera, S.renderer.domElement, $('#joy'));
  } else S.resize();
  if (!running) { running = true; loop(); }
  try {
    const proj = makeProjection(pick.lat, pick.lon);
    msg('Downloading buildings & streets (OpenStreetMap)…');
    const satP = loadSatellite(proj, radius + 60, 2048, (f) => { if (f < 1) satMsg = `Satellite ${Math.round(f * 100)}%`; });
    let satMsg = '';
    const osmJson = await fetchOSM(pick.lat, pick.lon, radius);
    data = parseOSM(osmJson, proj);
    msg('Reading street colours from satellite…');
    const sat = await satP;
    await new Promise((r) => setTimeout(r, 30));
    stats = S.build(data, sat, { radius, mode: currentMode() });
    stats.satZoom = sat ? sat.z : null; stats.satRes = sat ? sat.mpp.toFixed(2) : null;
    const start = nearestRoadStart(data, 0, 0);
    if (start) C.placeAt(start.x, start.y, start.heading); else C.placeAt(0, 0, 0);
    if (qs.get('yaw')) C.st.yaw += +qs.get('yaw');
    renderInfo(start);
    $('#loading').hidden = true;
    window.__ready = true;
  } catch (e) {
    console.error(e); msg('Failed: ' + (e.message || e) + ' — go back and try again');
  }
}

function renderInfo(start) {
  const sw = (c) => c ? `<span class="sw" style="background:rgb(${c.join(',')})"></span>` : '';
  $('#info').innerHTML = `
    <b>${start?.road?.name || 'Unnamed street'}</b><br>
    ${stats.buildings} buildings · ${stats.roads} streets/paths<br>
    Roofs coloured from satellite: ${stats.roofsFromSat}<br>
    Road pieces colour-sampled: ${stats.roadPieces} ${stats.avgRoad ? '· avg ' + sw(stats.avgRoad) : ''}<br>
    Trees: ${stats.osmTrees} from OSM + ${stats.satTrees} detected in satellite<br>
    Satellite: zoom ${stats.satZoom} (${stats.satRes} m/pixel)`;
}

function loop() { requestAnimationFrame(loop); if ($('#world').hidden || window.__paused) return; C.update(); S.render(C.st.mode === 'drone' ? C.st : null); }

const currentMode = () => document.querySelector('#mode button.on').dataset.m;
document.querySelectorAll('#mode button').forEach((b) => b.onclick = () => {
  document.querySelectorAll('#mode button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); S && S.setMode(b.dataset.m);
});
$('#btn-cam').onclick = (e) => { const on = e.currentTarget.classList.toggle('on'); C.setMode(on ? 'drone' : 'walk'); };
$('#btn-shadow').onclick = (e) => { S.setShadows(e.currentTarget.classList.toggle('on')); };
$('#btn-info').onclick = (e) => { $('#info').hidden = !e.currentTarget.classList.toggle('on'); };
$('#btn-go').onclick = enter;
$('#btn-back').onclick = () => { $('#world').hidden = true; $('#picker').hidden = false; map.resize(); };

// test hooks
if (qs.get('mode')) document.querySelector(`#mode button[data-m="${qs.get('mode')}"]`)?.classList.add('on'), document.querySelectorAll('#mode button').forEach((b) => b.dataset.m !== qs.get('mode') && b.classList.remove('on'));
if (qs.get('go')) enter().then(() => { if (qs.get('cam') === 'drone') $('#btn-cam').click(); });
window.s3d = { still() { window.__paused = true; C.update(); S.render(C.st.mode === 'drone' ? C.st : null); }, get S() { return S; }, get C() { return C; }, get stats() { return stats; }, map };

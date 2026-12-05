// Procedural canvas textures (no image assets needed).
import * as THREE from 'three';

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rnd(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x6d2b79f5 >>> 0) / 4294967296); }

function finish(c, renderer, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}

// near-white asphalt grain; multiplied by the per-piece colour sampled from satellite
export function asphaltTexture(renderer) {
  const c = canvas(512, 512), g = c.getContext('2d'), r = rnd(7);
  g.fillStyle = '#e9e9e9'; g.fillRect(0, 0, 512, 512);
  const id = g.getImageData(0, 0, 512, 512), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 46 + (r() < 0.04 ? 30 : 0) - (r() < 0.03 ? 40 : 0);
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(id, 0, 0);
  // soft blotches (patches / wear)
  for (let k = 0; k < 40; k++) {
    const x = r() * 512, y = r() * 512, rad = 20 + r() * 70, a = 0.05 + r() * 0.07;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.5 ? 0 : 255; gr.addColorStop(0, `rgba(${v},${v},${v},${a})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // a few cracks
  g.strokeStyle = 'rgba(40,40,40,0.35)'; g.lineWidth = 1;
  for (let k = 0; k < 14; k++) {
    let x = r() * 512, y = r() * 512; g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 8; s++) { x += (r() - 0.5) * 30; y += (r() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
  return finish(c, renderer);
}

export function pavingTexture(renderer) {
  const c = canvas(256, 256), g = c.getContext('2d'), r = rnd(3);
  g.fillStyle = '#cfcac0'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) for (let x = 0; x < 256; x += 32) {
    const v = 190 + r() * 30 | 0; g.fillStyle = `rgb(${v},${v - 4},${v - 12})`; g.fillRect(x + 1, y + 1, 30, 30);
  }
  return finish(c, renderer);
}

// one bay × one floor: wall (white → tinted by vertex colour) + window
export function facadeTexture(renderer) {
  const c = canvas(256, 256), g = c.getContext('2d'), r = rnd(11);
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 256, 256);
  const id = g.getImageData(0, 0, 256, 256), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 18; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  // slab line
  g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, 0, 256, 10);
  // window
  const wx = 64, wy = 70, ww = 128, wh = 120;
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(wx - 6, wy - 6, ww + 12, wh + 14); // frame shadow
  const gr = g.createLinearGradient(0, wy, 0, wy + wh);
  gr.addColorStop(0, '#5a6f86'); gr.addColorStop(0.55, '#26313d'); gr.addColorStop(1, '#3c4a59');
  g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
  g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.moveTo(wx, wy); g.lineTo(wx + 50, wy); g.lineTo(wx, wy + 70); g.fill();
  g.fillStyle = '#d8d8d8'; g.fillRect(wx + ww / 2 - 3, wy, 6, wh); g.fillRect(wx - 8, wy + wh + 2, ww + 16, 8); // mullion + sill
  return finish(c, renderer);
}

export function roofTexture(renderer) {
  const c = canvas(128, 128), g = c.getContext('2d'), r = rnd(5);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  const id = g.getImageData(0, 0, 128, 128), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 30; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  return finish(c, renderer);
}

export function grassTexture(renderer) {
  const c = canvas(256, 256), g = c.getContext('2d'), r = rnd(9);
  g.fillStyle = '#6d8f4a'; g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 5000; k++) { const v = r(); g.fillStyle = `rgba(${40 + v * 60 | 0},${90 + v * 70 | 0},${30 + v * 30 | 0},0.6)`; g.fillRect(r() * 256, r() * 256, 1.5, 3); }
  return finish(c, renderer);
}

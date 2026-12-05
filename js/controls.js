// Street-level walk + drone orbit controls for touch and desktop.
import * as THREE from 'three';

export function createControls(camera, dom, joyEl) {
  const st = {
    mode: 'walk', x: 0, z: 0, yaw: 0, pitch: -0.03, eye: 1.7,
    // drone
    dist: 140, dPitch: 0.75, speed: 1,
    move: { x: 0, y: 0 }, keys: new Set(),
  };

  // look / orbit by dragging the scene
  const pointers = new Map(); let pinch0 = 0;
  dom.addEventListener('pointerdown', (e) => { dom.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pointers.size === 2) pinch0 = pinchDist(); });
  dom.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) { const d = pinchDist(); if (pinch0) zoom(pinch0 / d); pinch0 = d; return; }
    st.yaw -= dx * 0.0042;
    if (st.mode === 'walk') st.pitch = clamp(st.pitch - dy * 0.0035, -1.3, 1.3);
    else st.dPitch = clamp(st.dPitch + dy * 0.004, 0.12, 1.45);
  });
  const up = (e) => { pointers.delete(e.pointerId); pinch0 = 0; };
  dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
  dom.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  function pinchDist() { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }
  function zoom(f) { if (st.mode === 'drone') st.dist = clamp(st.dist * f, 15, 700); else st.eye = clamp(st.eye * (f > 1 ? 1.06 : 0.94), 1.2, 30); }

  // joystick
  const knob = joyEl.querySelector('.knob'); let joyId = null, jc = null;
  joyEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); joyId = e.pointerId; joyEl.setPointerCapture(e.pointerId); const r = joyEl.getBoundingClientRect(); jc = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; joyMove(e); });
  joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
  const joyEnd = (e) => { if (e.pointerId !== joyId) return; joyId = null; st.move.x = st.move.y = 0; knob.style.transform = ''; };
  joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);
  function joyMove(e) {
    let dx = e.clientX - jc.x, dy = e.clientY - jc.y; const L = Math.hypot(dx, dy), m = jc.r * 0.8;
    if (L > m) { dx *= m / L; dy *= m / L; }
    knob.style.transform = `translate(${dx}px,${dy}px)`; st.move.x = dx / m; st.move.y = -dy / m;
  }
  addEventListener('keydown', (e) => st.keys.add(e.key.toLowerCase()));
  addEventListener('keyup', (e) => st.keys.delete(e.key.toLowerCase()));

  let last = performance.now();
  function update() {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    let mx = st.move.x, my = st.move.y; const k = st.keys;
    if (k.has('w') || k.has('arrowup')) my += 1; if (k.has('s') || k.has('arrowdown')) my -= 1;
    if (k.has('a') || k.has('arrowleft')) mx -= 1; if (k.has('d') || k.has('arrowright')) mx += 1;
    const sp = (st.mode === 'walk' ? 5 : st.dist * 0.6) * st.speed * (k.has('shift') ? 3 : 1);
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw), rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);
    st.x += (fx * my + rx * mx) * sp * dt; st.z += (fz * my + rz * mx) * sp * dt;
    if (st.mode === 'walk') {
      camera.position.set(st.x, st.eye, st.z);
      camera.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    } else {
      const h = Math.sin(st.dPitch) * st.dist, r = Math.cos(st.dPitch) * st.dist;
      camera.position.set(st.x + Math.sin(st.yaw) * r, h, st.z + Math.cos(st.yaw) * r);
      camera.lookAt(st.x, 0, st.z);
    }
  }
  function placeAt(e, n, heading) { st.x = e; st.z = -n; st.yaw = -heading; st.pitch = -0.04; }
  function setMode(m) { st.mode = m; }
  return { st, update, placeAt, setMode };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

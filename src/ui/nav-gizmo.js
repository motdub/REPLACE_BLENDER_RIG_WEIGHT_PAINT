/**
 * ============================================================================
 * nav-gizmo.js — DYNAMIC 6-BALL AXIS ORIENTATION WIDGET
 * ----------------------------------------------------------------------------
 * Ported from C:\3d-model-creator\main.js (setupGizmo + updateGizmo).
 *
 * The gizmo renders six colored axis balls (±X, ±Y, ±Z) that orbit a small
 * circular widget in the bottom-right corner.  Every frame, updateGizmo()
 * projects each axis direction through the camera's inverse quaternion so the
 * balls rotate in sync with the viewport — exactly like Blender's nav gizmo.
 *
 * Interactions:
 *   - Click an axis ball → snap camera to that flat orthographic axis view.
 *     Clicking the same axis ball again flips to the opposite side.
 *   - Left-drag the gizmo background → orbit the camera freely.
 *   - Click the center "Ortho / Persp" button → toggle projection mode.
 * ============================================================================
 */

import { snapViewToAxis, orbitCamera, toggleProjection } from '../core/camera-controls.js';
import { state } from '../core/app-state.js';

// ---------------------------------------------------------------------------
// AXIS DEFINITIONS  (matches source: GIZMO_AXES array)
// ---------------------------------------------------------------------------
const GIZMO_AXES = [
  { axis: 'x', dir: [  1,  0,  0 ], sign:  1, color: '#ff5555', label: 'X' },
  { axis: 'x', dir: [ -1,  0,  0 ], sign: -1, color: '#ff5555', label: ''  },
  { axis: 'y', dir: [  0,  1,  0 ], sign:  1, color: '#55dd55', label: 'Y' },
  { axis: 'y', dir: [  0, -1,  0 ], sign: -1, color: '#55dd55', label: ''  },
  { axis: 'z', dir: [  0,  0,  1 ], sign:  1, color: '#5588ff', label: 'Z' },
  { axis: 'z', dir: [  0,  0, -1 ], sign: -1, color: '#5588ff', label: ''  },
];

// Ball orbit radius in pixels and gizmo center offset.
const BALL_ORBIT_R = 32; // radius balls swing around
const GZ_CX = 44;        // gizmo center X (gizmo is 88px wide)
const GZ_CY = 44;        // gizmo center Y (gizmo is 88px tall)

// Populated by initNavGizmo, read by updateGizmo every frame.
let _gizmoBalls = [];

// Drag-to-orbit state.
let _gizmoDragging = false;
let _gizmoPrevX = 0;
let _gizmoPrevY = 0;

// ---------------------------------------------------------------------------
// PUBLIC: INIT
// ---------------------------------------------------------------------------

/**
 * Create the 6 axis balls and wire up all interaction handlers.
 * Must be called after the DOM is ready (after boot()).
 */
export function initNavGizmo() {
  const gizmo = document.getElementById('nav-gizmo');
  if (!gizmo) {
    console.warn('[nav-gizmo] #nav-gizmo element not found.');
    return;
  }

  // Create one div per axis direction.
  _gizmoBalls = GIZMO_AXES.map((a) => {
    const el = document.createElement('div');
    el.className = a.sign > 0 ? 'gz-ball gz-ball-pos' : 'gz-ball gz-ball-neg';
    el.textContent = a.label;

    if (a.sign > 0) {
      el.style.background = a.color;
    } else {
      el.style.borderColor = a.color;
    }

    // Click on an axis ball → snap camera to that axis view.
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      snapViewToAxis(a.axis);
    });

    gizmo.appendChild(el);
    return { ...a, el };
  });

  // proj-toggle button → switch perspective / orthographic.
  const toggleBtn = document.getElementById('proj-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleProjection();
    });
  }

  // ── Drag the gizmo circle background to orbit the camera ────────────────
  gizmo.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    // Don't start drag when the click target is a ball or the toggle button.
    if (e.target.classList.contains('gz-ball')) return;
    if (e.target.id === 'proj-toggle') return;
    e.preventDefault();
    e.stopPropagation();
    _gizmoDragging = true;
    _gizmoPrevX = e.clientX;
    _gizmoPrevY = e.clientY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!_gizmoDragging) return;
    const dx = e.clientX - _gizmoPrevX;
    const dy = e.clientY - _gizmoPrevY;
    _gizmoPrevX = e.clientX;
    _gizmoPrevY = e.clientY;
    orbitCamera(dx, dy);
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) _gizmoDragging = false;
  });
}

// ---------------------------------------------------------------------------
// PUBLIC: UPDATE  (called every frame from the render loop)
// ---------------------------------------------------------------------------

/**
 * Reposition the 6 axis balls to reflect the current camera orientation.
 * Uses the camera's inverse quaternion to project each axis direction into
 * view space, then maps view-space X/Y to pixel offsets around the gizmo center.
 * Front-facing balls (v.z > 0) get full opacity; back-facing = 45% opacity.
 *
 * Called from scene.js's render loop tick() every frame.
 */
export function updateGizmo() {
  if (_gizmoBalls.length === 0 || !state.camera) return;

  // Inverse camera quaternion rotates world directions into view space.
  const invQ = state.camera.quaternion.clone().invert();

  // Compute view-space positions for all 6 balls.
  const computed = _gizmoBalls.map((b) => {
    const v = { x: b.dir[0], y: b.dir[1], z: b.dir[2] };
    // Apply camera inverse quaternion to the direction vector.
    const qv = _applyQuatToVec(invQ, v);
    return { b, v: qv };
  });

  // Sort back-to-front by view-space Z so nearer balls appear on top.
  computed.sort((a, b) => a.v.z - b.v.z); // smaller z = farther away = drawn first

  computed.forEach(({ b, v }, order) => {
    // Map view-space X/Y to pixel offset from the gizmo center.
    const px = GZ_CX + v.x * BALL_ORBIT_R;
    const py = GZ_CY - v.y * BALL_ORBIT_R; // Y is flipped in screen space

    b.el.style.left   = (px - 9) + 'px';   // 9 = half of 18px ball size
    b.el.style.top    = (py - 9) + 'px';
    b.el.style.zIndex = String(10 + order);

    // Balls facing toward viewer: full opacity; facing away: dimmed.
    const front = v.z > -0.0001;
    b.el.style.opacity = front ? '1' : '0.45';
  });
}

// ---------------------------------------------------------------------------
// PRIVATE UTILITY
// ---------------------------------------------------------------------------

/**
 * Apply a quaternion to a plain {x,y,z} vector object (avoids THREE import
 * overhead for the per-frame gizmo update).
 * @param {THREE.Quaternion} q
 * @param {{x:number,y:number,z:number}} v
 * @returns {{x:number,y:number,z:number}}
 */
function _applyQuatToVec(q, v) {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const { x: vx, y: vy, z: vz } = v;
  // Quaternion rotation: v' = q * v * q^-1
  const ix =  qw*vx + qy*vz - qz*vy;
  const iy =  qw*vy + qz*vx - qx*vz;
  const iz =  qw*vz + qx*vy - qy*vx;
  const iw = -qx*vx - qy*vy - qz*vz;
  return {
    x: ix*qw + iw*(-qx) + iy*(-qz) - iz*(-qy),
    y: iy*qw + iw*(-qy) + iz*(-qx) - ix*(-qz),
    z: iz*qw + iw*(-qz) + ix*(-qy) - iy*(-qx),
  };
}

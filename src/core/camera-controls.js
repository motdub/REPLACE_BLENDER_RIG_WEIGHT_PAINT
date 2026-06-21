/**
 * ============================================================================
 * camera-controls.js — BLENDER-STYLE ORBIT / PAN / ZOOM + DUAL-CAMERA SYSTEM
 * ----------------------------------------------------------------------------
 * Ported from C:\3d-model-creator\main.js (setupEvents + updateCameraOrbit +
 * snapToAxisView + setupGizmo).
 *
 * Navigation (matching Blender):
 *   - Middle-drag           => ORBIT  (rotate view around target)
 *   - Shift + Middle-drag   => PAN    (slide target in camera plane)
 *   - Mouse wheel           => ZOOM   (change orbit radius)
 *   - Key 5                 => Toggle perspective ↔ orthographic
 *
 * Gizmo axis-ball clicks call snapViewToAxis(axis):
 *   - First click on an axis  → snaps to that flat ortho view
 *   - Second click same axis  → flips to opposite side
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from './app-state.js';

// ---------------------------------------------------------------------------
// PROJECTION STATE
// ---------------------------------------------------------------------------
let projectionMode = 'orthographic'; // 'orthographic' | 'perspective'

// ---------------------------------------------------------------------------
// SPHERICAL ORBIT PARAMETERS  (Y-up, matching source project)
//   orbitTheta = polar angle from +Y axis  (0 = top, π = bottom)
//   orbitPhi   = azimuth angle around Y    (0 = +X, π/2 = +Z)
//   orbitRadius= distance camera → target  (scroll wheel changes this)
// ---------------------------------------------------------------------------
let orbitTarget = new THREE.Vector3(0, 0, 0);
let orbitRadius = 14;                                   // ≈ dist(0,0,0 → 8,8,8)
let orbitTheta  = Math.acos(8 / Math.sqrt(8*8*3));     // ≈ 54.7° (3/4 view)
let orbitPhi    = Math.atan2(8, 8);                    // 45° azimuth

// Orbit speed (radians per pixel) — matches source.
const ORBIT_SPEED = 0.008;

// Drag state
let _isOrbiting     = false;
let _isOrthoPanning = false;
const _prevMouse    = new THREE.Vector2();

// Axis-snap flip: clicking the same axis twice shows the opposite side.
let _lastSnapAxis = null;
let _lastSnapSign = 1;

// ---------------------------------------------------------------------------
// PUBLIC: INIT
// ---------------------------------------------------------------------------

/**
 * Attach all mouse/wheel listeners for camera navigation.
 * Must be called after initScene() has populated state.renderer,
 * state.camera, state.perspCamera, and state.orthoCamera.
 */
export function initCameraControls() {
  const canvas = state.renderer.domElement;

  // Middle-mouse down → orbit or pan
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    if (e.shiftKey) {
      _isOrthoPanning = true;
      _isOrbiting     = false;
    } else {
      _isOrbiting     = true;
      _isOrthoPanning = false;
    }
    _prevMouse.set(e.clientX, e.clientY);
  });

  // Mouse move → update active drag
  window.addEventListener('mousemove', (e) => {
    if (!_isOrbiting && !_isOrthoPanning) return;
    const dx = e.clientX - _prevMouse.x;
    const dy = e.clientY - _prevMouse.y;
    _prevMouse.set(e.clientX, e.clientY);
    if (_isOrbiting)     _orbit(dx, dy);
    else if (_isOrthoPanning) _pan(dx, dy);
  });

  // Middle-mouse up → stop drag
  window.addEventListener('mouseup', (e) => {
    if (e.button === 1) {
      _isOrbiting     = false;
      _isOrthoPanning = false;
    }
  });

  // Scroll wheel → zoom (changes orbit radius, frustum derived from it)
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 1 : -1;
    orbitRadius = Math.max(1, Math.min(100, orbitRadius + delta * orbitRadius * 0.1));
    _applyCamera();
  }, { passive: false });

  // Keep frustum correct on window resize.
  window.addEventListener('resize', _applyCamera);

  // Apply initial camera position.
  _applyCamera();
}

// ---------------------------------------------------------------------------
// PUBLIC: PROJECTION TOGGLE
// ---------------------------------------------------------------------------

/**
 * Toggle between perspective and orthographic projection.
 * Bound to keyboard key 5 (Blender numpad 5) in shortcuts.js.
 */
export function toggleProjection() {
  setProjectionMode(projectionMode === 'orthographic' ? 'perspective' : 'orthographic');
}

/**
 * Switch to a specific projection mode. Updates state.camera and re-applies.
 * @param {'orthographic'|'perspective'} mode
 */
export function setProjectionMode(mode) {
  projectionMode = mode;
  state.camera = (mode === 'orthographic') ? state.orthoCamera : state.perspCamera;
  _applyCamera();
  // Update the gizmo proj-toggle button label.
  const btn = document.getElementById('proj-toggle');
  if (btn) btn.textContent = mode === 'orthographic' ? 'Ortho' : 'Persp';
}

/** @returns {'orthographic'|'perspective'} Current projection mode. */
export function getProjectionMode() {
  return projectionMode;
}

// ---------------------------------------------------------------------------
// PUBLIC: AXIS SNAP  (called by gizmo ball clicks)
// ---------------------------------------------------------------------------

/**
 * Snap the camera to look straight down a world axis, switching to ortho.
 * Clicking the same axis ball twice shows the opposite side (like Blender).
 * @param {'x'|'y'|'z'} axis
 */
export function snapViewToAxis(axis) {
  // Determine sign: same axis as last time → flip to opposite side.
  let sign = 1;
  if (_lastSnapAxis === axis) sign = -_lastSnapSign;
  _lastSnapAxis = axis;
  _lastSnapSign = sign;

  const eps = 0.0001;
  if (axis === 'y') {
    // Top / bottom view
    orbitTheta = sign > 0 ? eps : Math.PI - eps;
    orbitPhi   = 0;
  } else if (axis === 'x') {
    // Right / left side view
    orbitTheta = Math.PI / 2;
    orbitPhi   = sign > 0 ? 0 : Math.PI;
  } else if (axis === 'z') {
    // Front / back view
    orbitTheta = Math.PI / 2;
    orbitPhi   = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
  }

  // Axis snap always switches to orthographic.
  setProjectionMode('orthographic');
  _applyCamera();
}

// ---------------------------------------------------------------------------
// PUBLIC: UTILITIES
// ---------------------------------------------------------------------------

/**
 * Orbit the camera by a screen-space pixel delta.
 * Used by the nav gizmo drag-to-orbit feature.
 */
export function orbitCamera(dx, dy) {
  _orbit(dx, dy);
}

/**
 * Re-center the view on a world point (called when a new model loads).
 */
export function focusOn(point) {
  orbitTarget.copy(point);
  _applyCamera();
}

// ---------------------------------------------------------------------------
// PRIVATE: ORBIT / PAN / APPLY
// ---------------------------------------------------------------------------

function _orbit(dx, dy) {
  orbitPhi   -= dx * ORBIT_SPEED;
  orbitTheta  = Math.max(0.01, Math.min(Math.PI - 0.01, orbitTheta - dy * ORBIT_SPEED));
  _applyCamera();
}

function _pan(dx, dy) {
  // Convert pixel delta → world-space units using the camera's right/up
  // vectors and the current frustum dimensions (ortho) or estimated size (persp).
  const cam = state.camera;
  let wppX, wppY;
  if (cam.isOrthographicCamera) {
    wppX = (cam.right - cam.left)   / Math.max(window.innerWidth,  1);
    wppY = (cam.top   - cam.bottom) / Math.max(window.innerHeight, 1);
  } else {
    // Perspective: approximate pan size from FOV + orbit distance.
    const halfH = Math.tan((cam.fov * Math.PI / 180) / 2) * orbitRadius;
    wppY = (2 * halfH) / Math.max(window.innerHeight, 1);
    wppX = wppY * (window.innerWidth / Math.max(window.innerHeight, 1));
  }

  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const up    = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  orbitTarget.addScaledVector(right, -dx * wppX);
  orbitTarget.addScaledVector(up,     dy * wppY);
  _applyCamera();
}

/**
 * Recompute the active camera's world position + frustum from the current
 * spherical orbit state. Called after any navigation change or resize.
 */
function _applyCamera() {
  if (!state.camera) return;

  const sinT = Math.sin(orbitTheta);
  const cosT = Math.cos(orbitTheta);
  const sinP = Math.sin(orbitPhi);
  const cosP = Math.cos(orbitPhi);

  // Spherical → Cartesian  (Y-up, matches source formula)
  state.camera.position.set(
    orbitTarget.x + orbitRadius * sinT * cosP,
    orbitTarget.y + orbitRadius * cosT,
    orbitTarget.z + orbitRadius * sinT * sinP
  );
  state.camera.up.set(0, 1, 0);
  state.camera.lookAt(orbitTarget);

  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);

  if (state.camera.isOrthographicCamera) {
    // Ortho frustum height is derived from orbit radius so zoom feels linear.
    const halfH = orbitRadius * 0.5;
    const halfW = halfH * aspect;
    state.camera.left   = -halfW;
    state.camera.right  =  halfW;
    state.camera.top    =  halfH;
    state.camera.bottom = -halfH;
  } else {
    state.camera.aspect = aspect;
  }

  state.camera.updateProjectionMatrix();
}

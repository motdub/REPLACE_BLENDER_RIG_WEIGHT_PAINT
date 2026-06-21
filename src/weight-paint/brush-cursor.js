/**
 * ============================================================================
 * brush-cursor.js — VISIBLE WEIGHT-PAINT BRUSH RING (Phase 2)
 * ----------------------------------------------------------------------------
 * PURPOSE:
 *   Draws a Blender-style circular brush outline on the mesh surface under the
 *   mouse cursor while in Weight Paint mode, so the user can see exactly how
 *   big the brush is and where it will paint. The ring:
 *
 *     - is sized to `state.brushRadius` (world units),
 *     - sits on the surface the mouse is hovering and faces the camera-aligned
 *       hit normal so it hugs the model,
 *     - turns red while erasing and yellow-green while adding weight,
 *     - is hidden whenever the cursor leaves the mesh or WP mode is off.
 *
 * IMPLEMENTATION:
 *   A single reusable `THREE.Line` loop (RingGeometry edge) added directly to
 *   `state.scene`. The scene render loop already redraws every frame, so we
 *   only need to update the ring's transform/visibility — no render-loop hook.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';

/** The ring line object added to the scene. */
let _ring = null;
/** Material so we can recolor for add/erase. */
let _ringMat = null;

const ADD_COLOR   = 0xffee00; // yellow-green while adding weight
const ERASE_COLOR = 0xff3333; // red while erasing

/** Number of segments around the ring. */
const SEGMENTS = 48;

/**
 * Build the unit-radius ring geometry (radius 1 in the XY plane) once. We
 * scale it per-frame to match state.brushRadius.
 * @returns {THREE.BufferGeometry}
 */
function buildRingGeometry() {
  const positions = new Float32Array((SEGMENTS + 1) * 3);
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = (i / SEGMENTS) * Math.PI * 2;
    positions[i * 3 + 0] = Math.cos(a);
    positions[i * 3 + 1] = Math.sin(a);
    positions[i * 3 + 2] = 0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geo;
}

/**
 * Create the brush cursor ring and add it to the scene (hidden initially).
 * Safe to call once during boot, after the scene exists.
 */
export function initBrushCursor() {
  if (_ring || !state.scene) return;
  const geo = buildRingGeometry();
  _ringMat = new THREE.LineBasicMaterial({
    color: ADD_COLOR,
    depthTest: false,    // always draw on top so it's never hidden by the mesh
    transparent: true,
    opacity: 0.9,
  });
  _ring = new THREE.LineLoop(geo, _ringMat);
  _ring.renderOrder = 999;
  _ring.visible = false;
  state.scene.add(_ring);
}

/**
 * Position and show the brush ring at a surface point.
 * @param {THREE.Vector3} center - World-space point on the mesh under cursor.
 * @param {THREE.Vector3|null} normal - Surface normal at that point (optional).
 */
export function updateBrushCursor(center, normal) {
  if (!_ring) initBrushCursor();
  if (!_ring) return;

  _ring.visible = true;
  _ring.position.copy(center);

  // Scale the unit ring to the current brush radius.
  const r = state.brushRadius || 0.5;
  _ring.scale.set(r, r, r);

  // Orient the ring so its plane lies on the surface (faces along the normal).
  // Fall back to facing the camera when no normal is available.
  const up = new THREE.Vector3(0, 0, 1); // ring is built in the XY plane (+Z normal)
  let dir = normal && normal.lengthSq() > 1e-6
    ? normal.clone().normalize()
    : null;
  if (!dir) {
    dir = new THREE.Vector3();
    state.camera.getWorldDirection(dir).negate();
  }
  const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);
  _ring.quaternion.copy(quat);

  // Recolor for add vs. erase.
  _ringMat.color.setHex(state.brushErase ? ERASE_COLOR : ADD_COLOR);
}

/** Hide the brush ring (cursor left the mesh, or exiting WP mode). */
export function hideBrushCursor() {
  if (_ring) _ring.visible = false;
}

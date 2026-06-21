/**
 * ============================================================================
 * weight-viz.js — WEIGHT HEAT-MAP VISUALIZATION (Phase 2)
 * ----------------------------------------------------------------------------
 * PURPOSE:
 *   Gives the user live visual feedback while weight painting by recoloring
 *   the mesh with a Blender-style weight gradient of the ACTIVE bone's vertex
 *   group:
 *
 *       weight 0.0  → blue   (no influence)
 *       weight 0.5  → green  (partial influence)
 *       weight 1.0  → red    (full influence)
 *
 *   This is the "the points turn red" feedback the user expected: painting a
 *   region pushes its weight toward 1.0, so those vertices turn red live.
 *
 * HOW IT WORKS:
 *   - On enter (entering Weight Paint mode) we SWAP the mesh's textured
 *     material for a flat `MeshBasicMaterial({ vertexColors: true })` and add a
 *     per-vertex `color` BufferAttribute to the geometry. The original material
 *     is stashed so it can be restored on exit.
 *   - `updateWeightColors()` rewrites that color attribute from the active
 *     bone's weight map. Call it whenever weights change or the active bone
 *     switches.
 *   - On exit we restore the original material and remove the color attribute.
 *
 * The scene render loop already redraws every frame, so simply marking the
 * color attribute `needsUpdate` is enough — no render-loop changes required.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';

/** The mesh material that was active before weight-viz took over (to restore). */
let _savedMaterial = null;
/** The vertex-color material we install while painting. */
let _vizMaterial = null;
/** True while the heat-map material is installed on the mesh. */
let _active = false;

// Gradient stop colors (Blender weight paint ramp): blue → cyan → green → yellow → red.
const COLD = new THREE.Color(0x0000ff); // 0.0
const COOL = new THREE.Color(0x00ffff); // 0.25
const MID  = new THREE.Color(0x00ff00); // 0.5
const WARM = new THREE.Color(0xffff00); // 0.75
const HOT  = new THREE.Color(0xff0000); // 1.0

/** Reusable scratch colors so we don't allocate per vertex. */
const _ca = new THREE.Color();
const _cb = new THREE.Color();

/**
 * Map a 0..1 weight to the Blender weight-paint color ramp.
 * @param {number} w - Normalized weight (0..1).
 * @param {THREE.Color} out - Color to write the result into.
 */
function weightToColor(w, out) {
  w = Math.max(0, Math.min(1, w));
  let lo, hi, t;
  if (w < 0.25)      { lo = COLD; hi = COOL; t = w / 0.25; }
  else if (w < 0.5)  { lo = COOL; hi = MID;  t = (w - 0.25) / 0.25; }
  else if (w < 0.75) { lo = MID;  hi = WARM; t = (w - 0.5) / 0.25; }
  else               { lo = WARM; hi = HOT;  t = (w - 0.75) / 0.25; }
  _ca.copy(lo);
  _cb.copy(hi);
  out.copy(_ca).lerp(_cb, t);
}

/**
 * Enter weight-visualization mode: swap the mesh material for a vertex-color
 * heat-map material and paint the initial colors for the active bone.
 */
export function enableWeightViz() {
  if (_active) return;
  if (!state.model || !state.model.mesh || !state.model.geometry) return;

  const mesh = state.model.mesh;
  const geometry = state.model.geometry;

  // Ensure a per-vertex color attribute exists.
  const vertexCount = geometry.attributes.position.count;
  if (!geometry.attributes.color || geometry.attributes.color.count !== vertexCount) {
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3)
    );
  }

  // Stash and replace the material.
  _savedMaterial = mesh.material;
  if (!_vizMaterial) {
    _vizMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
  }
  mesh.material = _vizMaterial;
  _active = true;

  updateWeightColors();
}

/**
 * Exit weight-visualization mode: restore the original textured material and
 * drop the temporary color attribute.
 */
export function disableWeightViz() {
  if (!_active) return;
  const mesh = state.model && state.model.mesh;
  if (mesh && _savedMaterial) {
    mesh.material = _savedMaterial;
  }
  _savedMaterial = null;
  _active = false;
}

/**
 * Recompute the per-vertex colors from the ACTIVE bone's weight map. Cheap
 * enough to call on every paint dab. No-op when viz isn't active.
 */
export function updateWeightColors() {
  if (!_active) return;
  if (!state.model || !state.model.geometry) return;

  const geometry = state.model.geometry;
  const colorAttr = geometry.attributes.color;
  if (!colorAttr) return;

  const vertexCount = geometry.attributes.position.count;
  const vGroup = state.activeBoneId !== null
    ? state.vertexGroups.get(state.activeBoneId)
    : null;

  const c = new THREE.Color();
  for (let i = 0; i < vertexCount; i++) {
    const w = vGroup ? (vGroup.get(i) || 0) : 0;
    weightToColor(w, c);
    colorAttr.setXYZ(i, c.r, c.g, c.b);
  }
  colorAttr.needsUpdate = true;
}

/** @returns {boolean} Whether the heat-map material is currently installed. */
export function isWeightVizActive() {
  return _active;
}

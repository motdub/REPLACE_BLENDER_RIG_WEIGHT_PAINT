/**
 * ============================================================================
 * brush.js — WEIGHT PAINT BRUSH ENGINE (Phase 2)
 * ----------------------------------------------------------------------------
 * PURPOSE:
 *   Contains the core brush painting algorithm separate from input handling.
 *   Takes a world-space brush center, radius, and the current paint settings
 *   and writes weight values to the active bone's vertex group.
 *
 * BRUSH ALGORITHM:
 *   1. Cast a ray from the mouse into the scene to find the brush center.
 *   2. Iterate ALL mesh vertices, computing distance to brush center.
 *   3. If a vertex is within brush radius, compute gradient falloff weight.
 *   4. Optionally restrict to camera-facing vertices (single-side mode).
 *   5. Write the weight to the active bone's vertex group.
 *
 * GRADIENT FALLOFF:
 *   Uses linear falloff: weight = brushWeight * (1 - distance/radius) * strength.
 *   This creates a smooth gradient (not hard binary on/off) so weights blend
 *   naturally at bone boundaries.
 *
 * SINGLE-SIDE MODE (non-X-ray):
 *   When xrayPaint is false, use a dot-product check between the vertex
 *   normal and the camera-forward direction to skip vertices on the far side
 *   of the mesh. Only works reliably with the hit surface normal from the
 *   raycast (per-vertex normals are not accessible efficiently in this
 *   architecture without precomputing).
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';

/**
 * Apply weight paint at a world-space point using the current brush settings.
 * Called by viewport-input.js during mouse drag in weight paint mode.
 *
 * @param {THREE.Vector3} brushCenter - World-space center of the brush sphere.
 * @param {THREE.Vector3} [surfaceNormal] - Optional normal of the hit surface
 *   (for single-side painting mode).
 */
export function applyBrush(brushCenter, surfaceNormal = null) {
  if (!state.model || state.activeBoneId === null) return;

  const { geometry } = state.model;
  const pos = geometry.attributes.position;
  const vertexCount = pos.count;

  // Get or create the vertex group for the active bone.
  if (!state.vertexGroups.has(state.activeBoneId)) {
    state.vertexGroups.set(state.activeBoneId, new Map());
  }
  const vGroup = state.vertexGroups.get(state.activeBoneId);

  // Camera forward direction for single-side visibility check.
  const camForward = new THREE.Vector3();
  state.camera.getWorldDirection(camForward);

  const radius = state.brushRadius;
  const strength = state.brushStrength;
  const weight = state.brushWeight;
  const radiusSq = radius * radius;

  // Softness drives the falloff exponent. Blender's smooth brush blends from a
  // hard-edged dab (low softness → high exponent, weight concentrated at the
  // center) to a very soft, feathered dab (high softness → low exponent).
  // Map softness 0..1 → exponent 4..0.5 so the gradient feels natural.
  const softness = (typeof state.brushSoftness === 'number') ? state.brushSoftness : 0.5;
  const falloffExp = 4 - softness * 3.5; // softness 0 → 4 (hard), 1 → 0.5 (soft)

  // Erase mode subtracts weight instead of adding it.
  const erase = !!state.brushErase;


  // Scratch vector reused for each vertex position.
  const v3 = new THREE.Vector3();

  for (let i = 0; i < vertexCount; i++) {
    v3.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    const distSq = v3.distanceToSquared(brushCenter);
    if (distSq > radiusSq) continue;

    // --- Single-side (non-X-ray) painting check ---
    // When xrayPaint is false, only paint vertices on the camera-facing side
    // of the mesh. We use the hit surface normal to determine facing: if the
    // normal points TOWARD the camera (dot product < 0), the surface faces the
    // camera. If the normal points AWAY (dot product > 0), it's a backface.
    if (!state.xrayPaint && surfaceNormal) {
      const dot = surfaceNormal.dot(camForward);
      // A negative dot means the normal faces toward the camera (visible side).
      // A positive dot means the normal faces away (back side).
      if (dot > 0) continue; // Backface — skip painting this vertex.
    }

    // --- Gradient falloff ---
    // Linear base falloff: 1.0 at center, 0.0 at radius edge. The softness
    // exponent then reshapes that gradient (hard center vs. soft feather).
    const dist = Math.sqrt(distSq);
    const linearFalloff = Math.max(0, 1 - dist / radius);
    const falloff = Math.pow(linearFalloff, falloffExp);
    const appliedWeight = weight * falloff * strength;

    // --- Write weight (additive or erase blending) ---
    // ADD mode accumulates weight on successive strokes (Blender's default).
    // ERASE mode subtracts weight so you can scrub influence back to zero.
    // The result is always clamped to [0, 1].
    const existing = vGroup.get(i) || 0;
    const newWeight = erase
      ? Math.max(0, Math.min(1, existing - appliedWeight))
      : Math.max(0, Math.min(1, existing + appliedWeight));

    if (newWeight > 0.001) {
      vGroup.set(i, newWeight);
    } else {
      vGroup.delete(i);
    }

  }
}

/**
 * Find the world-space brush center by casting a ray from the mouse position
 * onto the loaded model mesh. Returns null if nothing is hit.
 *
 * @returns {{ center: THREE.Vector3, normal: THREE.Vector3 } | null}
 */
export function getBrushTarget() {
  if (!state.model) return null;

  state.raycaster.setFromCamera(state.mouseNDC, state.camera);
  const hits = state.raycaster.intersectObject(state.model.mesh, false);

  if (hits.length === 0) return null;

  const hit = hits[0];
  const center = hit.point.clone();
  const normal = hit.face ? hit.face.normal.clone() : null;

  return { center, normal };
}
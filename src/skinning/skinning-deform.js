/**
 * ============================================================================
 * skinning-deform.js — PER-FRAME LBS VERTEX DEFORMATION (Phase 3)
 * ----------------------------------------------------------------------------
 * PURPOSE:
 *   Called every frame by the render loop (via state._deformCallback) when
 *   skinning is active. Computes the deformed vertex positions from the
 *   rest positions, bone transforms, and vertex weights using the classic
 *   Linear Blend Skinning formula:
 *
 *     v_deformed = Σ ( weight_i * skinning_matrix_i * v_rest )
 *
 *   where skinning_matrix_i = pose_matrix_i * inverse_rest_matrix_i
 *
 * ALGORITHM (per-vertex):
 *   1. Look up all bones influencing this vertex from the vertex groups.
 *   2. For each bone, compute its skinning matrix (pose * inverseRest).
 *   3. Transform the rest-position vertex by this matrix, scale by weight.
 *   4. Accumulate into the deformed position.
 *   5. Write the result back to the mesh geometry.
 *
 * PERFORMANCE NOTE:
 *   This is a brute-force CPU implementation. For a mesh with 10k vertices
 *   and 20 bones, this runs at interactive rates in JavaScript. For larger
 *   meshes, this would benefit from GPU skinning via vertex shaders (a
 *   known future optimization noted in the comments).
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { getWeightsForVertex } from '../weight-paint/vertex-groups.js';

// Reusable scratch objects to avoid per-frame allocations.
const _scratchV3 = new THREE.Vector3();
const _scratchMatrix = new THREE.Matrix4();

/**
 * Apply LBS deformation to every vertex of the loaded mesh.
 * Reads the current bone transforms (head/tail → pose matrix),
 * computes skinning matrices, and writes deformed positions.
 *
 * Called automatically by the render loop when state.skinningBound is true.
 */
export function applySkinningDeformation() {
  if (!state.model || !state.restPositions) return;

  const geometry = state.model.geometry;
  const pos = geometry.attributes.position;
  const rest = state.restPositions;
  const vertexCount = pos.count;

  // If the mesh has been edited since import, restPositions may be stale.
  // Guard against length mismatch.
  if (rest.length !== pos.array.length) {
    console.warn('[skinning-deform] Rest positions array length mismatch — skipping.');
    return;
  }

  // --- Pre-compute skinning matrices for all bones ---
  // We do this once per frame (not per vertex) for efficiency.
  // skinningMatrix_i = poseMatrix_i * inverseRestMatrix_i
  const skinningMatrices = new Map(); // boneId → THREE.Matrix4

  for (const bone of state.boneList) {
    const invRest = state.boneInverseRestMatrices.get(bone.id);
    if (!invRest) continue;

    // Compute the bone's current pose matrix from its head/tail.
    const poseMat = bone.computeWorldMatrix();

    // skinningMatrix = pose * inverseRest
    // This transforms a vertex from bind-pose space to current-pose space.
    const skinMat = poseMat.clone().multiply(invRest);
    skinningMatrices.set(bone.id, skinMat);
  }

  // --- Deform each vertex ---
  const deformed = new THREE.Vector3();
  const restPos = new THREE.Vector3();

  for (let v = 0; v < vertexCount; v++) {
    // Get the rest position for this vertex.
    restPos.set(rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]);

    // Get all bone influences for this vertex.
    const influences = getWeightsForVertex(v);

    if (influences.length === 0) {
      // This vertex has no bone influence — it stays at rest position.
      // (This also handles the case where the user hasn't painted weights
      //  for every vertex — unweighted verts don't deform.)
      continue;
    }

    // Accumulate: v_deformed = Σ (w_i * M_i * v_rest)
    deformed.set(0, 0, 0);

    for (const { boneId, weight } of influences) {
      const skinMat = skinningMatrices.get(boneId);
      if (!skinMat) continue;

      // Transform rest position by this bone's skinning matrix.
      _scratchV3.copy(restPos).applyMatrix4(skinMat);
      // Accumulate: add weight * transformed_position
      deformed.x += weight * _scratchV3.x;
      deformed.y += weight * _scratchV3.y;
      deformed.z += weight * _scratchV3.z;
    }

    // Write the deformed position back to the geometry.
    pos.setXYZ(v, deformed.x, deformed.y, deformed.z);
  }

  // Mark the position buffer as needing update on the GPU.
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
}
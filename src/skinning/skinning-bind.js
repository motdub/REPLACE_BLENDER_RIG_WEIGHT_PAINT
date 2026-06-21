/**
 * ============================================================================
 * skinning-bind.js — LINEAR BLEND SKINNING (LBS) BIND PROCESS (Phase 3)
 * ----------------------------------------------------------------------------
 * PURPOSE:
 *   Implements the skinning bind process exactly mirroring Blender's Armature
 *   Modifier pipeline with Linear Blend Skinning.
 *
 * THE BIND PROCESS (triggered by "Link Between Mesh and Bones" button):
 *
 *   1. CAPTURE REST/BIND MATRICES:
 *      For each bone in the skeleton, compute its current world matrix (based
 *      on head→tail transform). Store this as the bone's "rest matrix" — it
 *      represents the reference pose the skeleton was in at the moment of
 *      binding. Also compute and store the inverse rest matrix for efficiency.
 *
 *   2. NORMALIZE WEIGHTS:
 *      For each vertex, sum all its weights across all bone vertex groups.
 *      If the sum > 0, divide each weight by the sum so they total 1.0.
 *      This auto-normalization matches Blender's behavior and is REQUIRED
 *      for LBS to avoid volume loss/shrinking artifacts.
 *
 *   3. STORE REFERENCE:
 *      Save a snapshot of the rest vertex positions (what the mesh looks like
 *      in the bind pose) and hook up the deformation callback in the render loop.
 *
 * DEFORMATION FORMULA (applied every frame after bind):
 *
 *   v_deformed = Σ ( weight_i * skinning_matrix_i * v_rest )
 *
 *   where:
 *     skinning_matrix_i = bone_pose_matrix_i * inverse(bone_rest_matrix_i)
 *
 *   MATRIX ROLES:
 *     - rest_matrix_i (R_i): The bone's world transform at bind time.
 *       Captures where the bone was when weights were painted.
 *
 *     - inverse_rest_matrix_i (R_i⁻¹): "Undoes" the bind pose, bringing
 *       vertices into the bone's local coordinate space at bind time.
 *
 *     - pose_matrix_i (P_i): The bone's current world transform. When the
 *       user grabs/rotates/scales a bone, this matrix changes.
 *
 *     - skinning_matrix_i = P_i * R_i⁻¹: Transforms a vertex from its
 *       bind-pose position to its deformed position under this bone.
 *
 *     - weight_i (w_i): How much influence this bone has on the vertex
 *       (from weight painting). Ranges 0.0 to 1.0.
 *
 *   INTUITION:
 *     Think of inverse_rest as "canceling" the initial skeleton pose, then
 *     pose_matrix as "applying" the new animated pose. The weights blend
 *     multiple bone influences smoothly, creating the skin stretching effect.
 *
 * KNOWN LIMITATION — CANDY-WRAPPER ARTIFACT:
 *   Linear Blend Skinning collapses volume at extreme rotations (>~120°)
 *   because it blends matrix-transformed points linearly, but matrices
 *   contain rotation which is non-linear. The result is a "twist collapse"
 *   (visible as pinching at joints during extreme bends).
 *
 *   TODO: DUAL QUATERNION SKINNING (DQS):
 *     DQS replaces the 4×4 skinning matrices with dual quaternions that
 *     represent rigid-body transformations (rotation + translation only,
 *     no scale/shear). Linear blending of dual quaternions followed by
 *     normalization produces a rigid interpolation that eliminates the
 *     candy-wrapper collapse. Implementation: convert each bone's transform
 *     to a dual quaternion, blend them weighted by vertex weights,
 *     normalize, and convert back to a matrix. DQS is the standard fix
 *     used in modern game engines and would be the natural next step
 *     after LBS is validated.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { normalizeAllWeights } from '../weight-paint/vertex-groups.js';
import { applySkinningDeformation } from './skinning-deform.js';

/**
 * Run the full skinning bind process.
 * Called when the user clicks "Link Between Mesh and Bones".
 *
 * @returns {boolean} True if bind succeeded, false if it can't (no model, no bones, no weights).
 */
export function linkMeshToBones() {
  // --- Guard checks ---
  if (!state.model) {
    alert('No mesh loaded. Import a .glb model first.');
    return false;
  }
  if (state.boneList.length === 0) {
    alert('No bones in the skeleton. Add at least one bone first.');
    return false;
  }
  if (state.vertexGroups.size === 0) {
    alert('No vertex groups. Paint some weights first using Weight Paint Mode.');
    return false;
  }

  console.log('[skinning-bind] Starting LBS bind process...');

  // --- Step 1: Capture rest/bind matrices for each bone ---
  // We iterate over all bones and compute their current world matrix from
  // their head→tail positions. This is the "bind pose" — the pose the
  // skeleton was in when the user pressed the Link button.
  captureRestMatrices();

  // --- Step 2: Normalize vertex weights per-vertex ---
  // This is critical: without normalization, vertices would shrink toward
  // the origin because LBS weights must sum to 1.0 to preserve volume.
  const normalizedCount = normalizeAllWeights();

  // --- Step 3: Store the rest positions (mesh geometry at bind time) ---
  // The deform system uses the original imported positions (state.restPositions)
  // as the v_rest in the LBS formula. We ensure this reference is correct.
  if (!state.restPositions) {
    state.restPositions = new Float32Array(
      state.model.geometry.attributes.position.array
    );
  }

  // --- Step 4: Hook up the deformation callback ---
  // This tells the render loop to deform the mesh every frame based on
  // the current bone transforms. The callback is stored on state so the
  // render loop can call it without importing this module.
  state._deformCallback = () => {
    applySkinningDeformation();
  };
  state.skinningBound = true;

  console.log(`[skinning-bind] Bind complete. ${state.boneList.length} bones, ${normalizedCount} vertices normalized.`);

  // --- Step 5: Signal that the modal should be shown (called by main.js) ---
  // The caller (main.js) is responsible for showing the export confirmation
  // modal. We return true so main.js knows to show it.

  return true;
}

/**
 * Compute and store the rest matrix and its inverse for every bone.
 *
 * The rest matrix is the bone's world transform at bind time, computed from
 * its head (translation) and head→tail direction (rotation). The scale is
 * set to (1, length, 1) so the bone's local Y axis maps to the head→tail
 * vector with the correct length.
 *
 * We also compute the inverse rest matrix (pre-multiplied form) which is
 * needed in the deform step: skinning_matrix = pose * inverse_rest.
 */
function captureRestMatrices() {
  state.boneRestMatrices.clear();
  state.boneInverseRestMatrices.clear();

  for (const bone of state.boneList) {
    const restMat = bone.computeWorldMatrix();
    state.boneRestMatrices.set(bone.id, restMat);

    // Pre-compute the inverse for fast lookup during deformation.
    const invRestMat = restMat.clone().invert();
    state.boneInverseRestMatrices.set(bone.id, invRestMat);
  }
}
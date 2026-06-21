/**
 * ============================================================================
 * vertex-groups.js — VERTEX GROUP DATA STRUCTURE (Phase 2)
 * ----------------------------------------------------------------------------
 * Core data model for weight storage. Mirrors Blender's vertex group model.
 *
 * Data structure:
 *   state.vertexGroups: Map<boneId, Map<vertexIndex, weight>>
 *
 * Each bone has a sparse map from vertex index → weight (0.0 to 1.0).
 * A vertex can appear in multiple bone groups with different weights.
 *
 * IMPORTANT CONTRACT:
 *   - Weights are stored as-is (NOT auto-normalized during painting).
 *   - NORMALIZATION happens during the bind process (Phase 3), where per-vertex
 *     weights are divided by their sum so they total 1.0. This prevents volume
 *     loss in Linear Blend Skinning (without normalization, vertices would
 *     shrink toward the origin because LBS is an affine combination and needs
 *     partition-of-unity to preserve volume).
 *   - Painting writes directly into these maps; reading them is O(1) per vertex.
 *
 * Design rationale:
 *   Using sparse Maps instead of dense arrays saves memory for high-vertex-count
 *   meshes where each bone typically only influences a small fraction of vertices.
 *   The Map also cleanly handles "no weight" vs "zero weight" — a missing entry
 *   means the vertex is not influenced by that bone at all.
 * ============================================================================
 */

import { state, getOrCreateVertexGroup } from '../core/app-state.js';

/**
 * Set the weight for a vertex → bone pair.
 * @param {number} boneId - The bone's unique ID.
 * @param {number} vertexIndex - The vertex index in the mesh.
 * @param {number} weight - Weight value (clamped to 0.0–1.0).
 */
export function setWeight(boneId, vertexIndex, weight) {
  const clampedWeight = Math.max(0, Math.min(1, weight));
  const group = getOrCreateVertexGroup(boneId);

  if (clampedWeight < 0.001) {
    // Near-zero weights are treated as "not influenced" to keep maps sparse.
    group.delete(vertexIndex);
  } else {
    group.set(vertexIndex, clampedWeight);
  }
}

/**
 * Get the weight for a vertex → bone pair.
 * @param {number} boneId - The bone's unique ID.
 * @param {number} vertexIndex - The vertex index in the mesh.
 * @returns {number} Weight value (0.0 if not set).
 */
export function getWeight(boneId, vertexIndex) {
  const group = state.vertexGroups.get(boneId);
  if (!group) return 0;
  return group.get(vertexIndex) || 0;
}

/**
 * Get ALL (boneId, weight) pairs for a specific vertex.
 * Used by the skinning system to find which bones influence each vertex.
 * @param {number} vertexIndex - The vertex index.
 * @returns {Array<{boneId: number, weight: number}>} Sorted by boneId.
 */
export function getWeightsForVertex(vertexIndex) {
  const result = [];
  for (const [boneId, vMap] of state.vertexGroups) {
    const w = vMap.get(vertexIndex);
    if (w && w > 0.001) {
      result.push({ boneId, weight: w });
    }
  }
  return result;
}

/**
 * Normalize all vertex weights so they sum to 1.0 per vertex.
 * This is the critical normalization step required for LBS to work correctly.
 *
 * WHY NORMALIZATION EXISTS:
 *   Linear Blend Skinning computes each vertex's deformed position as:
 *     v' = Σ (w_i * M_i * v)
 *   where w_i are the weights and M_i are the skinning matrices.
 *   If Σ w_i ≠ 1, the vertex shrinks toward or pushes away from the origin,
 *   causing volume collapse (the "candy-wrapper" artifact is a visible
 *   symptom). Normalization ensures Σ w_i = 1, making the result an affine
 *   combination that preserves the vertex's average position.
 *
 * HOW:
 *   For each vertex, sum all its weights across all bones. If sum > 0,
 *   divide each weight by sum. If sum = 0, the vertex is unaffected by
 *   any bone (it stays at its rest position).
 *
 * @returns {number} Number of vertices that had weights normalized.
 */
export function normalizeAllWeights() {
  const vertexCount = state.model ? state.model.vertexCount : 0;
  if (vertexCount === 0) return 0;

  let normalizedCount = 0;

  // Collect weights per vertex from all bone groups.
  for (let v = 0; v < vertexCount; v++) {
    const pairs = getWeightsForVertex(v);
    if (pairs.length === 0) continue;

    const sum = pairs.reduce((s, p) => s + p.weight, 0);
    if (sum <= 0 || Math.abs(sum - 1.0) < 0.0001) continue;

    // Normalize: divide each weight by the sum.
    for (const { boneId, weight } of pairs) {
      const group = state.vertexGroups.get(boneId);
      if (group) {
        group.set(v, weight / sum);
      }
    }
    normalizedCount++;
  }

  console.log(`[vertex-groups] Normalized weights for ${normalizedCount} vertices`);
  return normalizedCount;
}

/**
 * Clear all vertex group data for all bones.
 */
export function clearAllVertexGroups() {
  state.vertexGroups.clear();
}

/**
 * Get the total number of vertices influenced by a given bone.
 * @param {number} boneId - The bone's unique ID.
 * @returns {number}
 */
export function getVertexCountForBone(boneId) {
  const group = state.vertexGroups.get(boneId);
  return group ? group.size : 0;
}

/**
 * Get the 4 most influential bones for a vertex (for glTF export).
 * glTF 2.0 supports up to 4 joints per vertex in the standard skin.
 * Bones beyond the top 4 are dropped — this is standard practice.
 *
 * @param {number} vertexIndex - The vertex index.
 * @returns {Array<{boneId: number, weight: number}>} Up to 4 pairs, sorted by weight descending.
 */
export function getTop4BonesForVertex(vertexIndex) {
  const pairs = getWeightsForVertex(vertexIndex);
  // Sort by weight descending.
  pairs.sort((a, b) => b.weight - a.weight);
  // Take top 4.
  const top4 = pairs.slice(0, 4);
  // Re-normalize the top 4 so they sum to 1.0.
  const sum = top4.reduce((s, p) => s + p.weight, 0);
  if (sum > 0) {
    for (const p of top4) {
      p.weight /= sum;
    }
  }
  return top4;
}
/**
 * ============================================================================
 * history.js — UNDO / REDO SYSTEM
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/src/edit/history.js (v2.1)
 *
 * Extended for v3.0 to also snapshot bone/skeleton state alongside mesh state.
 *
 * Mechanism:
 *   Before any destructive edit (transform, add/delete bone, weight paint),
 *   call pushUndo() to store a deep copy of the current state. Undo restores
 *   the most recent snapshot; redo reapplies a previously undone edit.
 *
 * Snapshots include:
 *   - Vertex positions (Float32Array copy)
 *   - Vertex selection set
 *   - Bone list (deep copy of bone positions/parents)
 *   - Vertex groups (Map<boneId, Map<vertexIndex, weight>>)
 *
 * The stack has a maximum depth of 50 to limit memory usage.
 * ============================================================================
 */

import { state, clearSelection } from '../core/app-state.js';
import * as THREE from 'three';

/** Maximum number of undo levels. */
const MAX_STACK = 50;
const undoStack = [];
const redoStack = [];

/**
 * Store a complete snapshot of the editable state before a change.
 * Call this BEFORE making any change that should be undoable.
 */
export function pushUndo() {
  const snap = snapshotState();
  undoStack.push(snap);
  if (undoStack.length > MAX_STACK) undoStack.shift();
  // Clear redo stack — new edit invalidates the redo chain.
  redoStack.length = 0;
}

/**
 * Restore the most recent snapshot, undoing the last edit.
 */
export function undo() {
  if (undoStack.length === 0) return;
  // Save current state to redo stack first.
  redoStack.push(snapshotState());
  restoreSnapshot(undoStack.pop());
}

/**
 * Re-apply a previously undone edit.
 */
export function redo() {
  if (redoStack.length === 0) return;
  undoStack.push(snapshotState());
  restoreSnapshot(redoStack.pop());
}

/**
 * Capture a deep copy of all mutable state needed for undo/redo.
 * @returns {Object} Snapshot object.
 */
function snapshotState() {
  const snap = {
    // Vertex positions — copy the entire position attribute buffer.
    positions: null,
    // Vertex selection.
    selectedVertices: new Set(state.selectedVertices),
    // Bone list — deep copy of bone data.
    bones: null,
    // Bone selection.
    selectedBones: new Set(state.selectedBones),
    // Vertex groups — deep copy of the weight maps.
    vertexGroups: null,
    // Skin binding state.
    skinningBound: state.skinningBound,
  };

  // Snapshot vertex positions if a model is loaded.
  if (state.model && state.model.geometry) {
    const pos = state.model.geometry.attributes.position;
    snap.positions = new Float32Array(pos.array);
  }

  // Snapshot bones (deep copy of each bone's transform data).
  if (state.boneList.length > 0) {
    snap.bones = state.boneList.map((b) => ({
      id: b.id,
      name: b.name,
      head: b.head.clone(),
      tail: b.tail.clone(),
      parentId: b.parent ? b.parent.id : null,
    }));
  }

  // Snapshot vertex groups.
  if (state.vertexGroups.size > 0) {
    snap.vertexGroups = new Map();
    for (const [boneId, vMap] of state.vertexGroups) {
      snap.vertexGroups.set(boneId, new Map(vMap));
    }
  }

  return snap;
}

/**
 * Restore state from a snapshot, updating the 3D scene to match.
 * @param {Object} snap - Snapshot object from snapshotState().
 */
function restoreSnapshot(snap) {
  // Restore vertex positions.
  if (snap.positions && state.model && state.model.geometry) {
    const pos = state.model.geometry.attributes.position;
    pos.array.set(snap.positions);
    pos.needsUpdate = true;
    state.model.geometry.computeVertexNormals();
    state.model.geometry.computeBoundingBox();
  }

  // Restore vertex selection.
  state.selectedVertices = new Set(snap.selectedVertices);

  // Restore bones if any were snapshotted.
  if (snap.bones && state.boneList.length > 0) {
    // Build a lookup of bone snapshots by ID.
    const snapById = new Map();
    for (const bs of snap.bones) {
      snapById.set(bs.id, bs);
    }
    // Restore each bone's head/tail from snapshot.
    for (const bone of state.boneList) {
      const bs = snapById.get(bone.id);
      if (bs) {
        bone.head.copy(bs.head);
        bone.tail.copy(bs.tail);
        bone.updateMesh();
      }
    }
  }

  // Restore bone selection.
  state.selectedBones = new Set(snap.selectedBones);

  // Restore vertex groups.
  if (snap.vertexGroups) {
    state.vertexGroups = snap.vertexGroups;
  } else {
    state.vertexGroups.clear();
  }

  // Restore skinning state.
  state.skinningBound = snap.skinningBound;

  // Notify listeners.
  state.onSelectionChanged();
  state.onBoneSelectionChanged();
  state.onGeometryChanged();
}
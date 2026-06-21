/**
 * ============================================================================
 * transform-3d.js — GRAB / ROTATE / SCALE TRANSFORMS
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/src/edit/transform-3d.js (v2.1)
 *
 * Extended for v3.0:
 *   - Mode-aware: in armature mode, transforms operate on selected bones.
 *     In mesh mode, transforms operate on selected vertices.
 *   - Axis locking: press X/Y/Z during a transform to constrain movement
 *     along that world axis, matching Blender's behavior.
 *
 * Transform workflow:
 *   1. User presses G/R/S key → startGrab/startRotate/startScale is called.
 *   2. Initial positions/rotations/scales are saved as baseline.
 *   3. As mouse moves, the delta is computed and applied.
 *   4. On click confirm (or pressing Enter), the transform is committed.
 *   5. On Esc/RightClick, cancelTransform() restores original values.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { pushUndo } from './history.js';

/** Saved pre-transform positions for cancel support. */
let savedPositions = null; // Map<vertexIndex, Vector3> or Map<boneId, {head, tail}>
let savedBoneData = null;  // Map<boneId, {head, tail}>

/**
 * Start a grab (move) transform on the current selection.
 * In armature mode: moves selected bones.
 * In mesh mode: moves selected vertices.
 */
export function startGrab() {
  if (state.weightPaintActive) return; // No transforms in weight paint mode

  pushUndo();

  if (state.editMode === 'armature') {
    _startBoneGrab();
  } else {
    _startVertexGrab();
  }

  state.activeTool = 'grab';
  state.axisLock = null;
  state.onStatusChanged();
}

/**
 * Start a rotate transform on the current selection.
 * In armature mode: rotates selected bones around their heads.
 * In mesh mode: rotates selected vertices around their centroid.
 */
export function startRotate() {
  if (state.weightPaintActive) return;
  pushUndo();

  if (state.editMode === 'armature') {
    _startBoneRotate();
  } else {
    _startVertexRotate();
  }

  state.activeTool = 'rotate';
  state.axisLock = null;
  state.onStatusChanged();
}

/**
 * Start a scale transform on the current selection.
 * In armature mode: scales bone length (changes tail relative to head).
 * In mesh mode: scales vertex positions relative to their centroid.
 */
export function startScale() {
  if (state.weightPaintActive) return;
  pushUndo();

  if (state.editMode === 'armature') {
    _startBoneScale();
  } else {
    _startVertexScale();
  }

  state.activeTool = 'scale';
  state.axisLock = null;
  state.onStatusChanged();
}

/**
 * Apply the current mouse delta to the active transform.
 * Called during mouse movement while a transform is active.
 * @param {number} dx - Horizontal mouse delta.
 * @param {number} dy - Vertical mouse delta.
 */
export function updateTransform(dx, dy) {
  if (state.activeTool === 'grab') {
    if (state.editMode === 'armature') _updateBoneGrab(dx, dy);
    else _updateVertexGrab(dx, dy);
  } else if (state.activeTool === 'rotate') {
    if (state.editMode === 'armature') _updateBoneRotate(dx, dy);
    else _updateVertexRotate(dx, dy);
  } else if (state.activeTool === 'scale') {
    if (state.editMode === 'armature') _updateBoneScale(dx, dy);
    else _updateVertexScale(dx, dy);
  }
}

/**
 * Cancel the current transform and restore original positions.
 */
export function cancelTransform() {
  // Restore saved positions for vertices.
  if (savedPositions && state.model) {
    const pos = state.model.geometry.attributes.position;
    for (const [idx, orig] of savedPositions) {
      pos.setXYZ(idx, orig.x, orig.y, orig.z);
    }
    pos.needsUpdate = true;
    state.model.geometry.computeVertexNormals();
    state.model.geometry.computeBoundingBox();
  }

  // Restore saved bone data.
  if (savedBoneData) {
    for (const bone of state.boneList) {
      const saved = savedBoneData.get(bone.id);
      if (saved) {
        bone.head.copy(saved.head);
        bone.tail.copy(saved.tail);
        bone.updateMesh();
      }
    }
  }

  savedPositions = null;
  savedBoneData = null;
  state.activeTool = 'idle';
  state.axisLock = null;
  state.onStatusChanged();
}

// =============================================================================
// VERTEX TRANSFORM HELPERS
// =============================================================================

let vertexCentroid = new THREE.Vector3();
let startMouse = new THREE.Vector2();

function _startVertexGrab() {
  savedPositions = new Map();
  const pos = state.model.geometry.attributes.position;
  for (const idx of state.selectedVertices) {
    savedPositions.set(idx, new THREE.Vector3(pos.getX(idx), pos.getY(idx), pos.getZ(idx)));
  }
  // Compute centroid of selected vertices.
  _recomputeVertexCentroid();
  startMouse.copy(state.mouseScreen);
}

function _startVertexRotate() {
  savedPositions = new Map();
  const pos = state.model.geometry.attributes.position;
  for (const idx of state.selectedVertices) {
    savedPositions.set(idx, new THREE.Vector3(pos.getX(idx), pos.getY(idx), pos.getZ(idx)));
  }
  _recomputeVertexCentroid();
  startMouse.copy(state.mouseScreen);
}

function _startVertexScale() {
  savedPositions = new Map();
  const pos = state.model.geometry.attributes.position;
  for (const idx of state.selectedVertices) {
    savedPositions.set(idx, new THREE.Vector3(pos.getX(idx), pos.getY(idx), pos.getZ(idx)));
  }
  _recomputeVertexCentroid();
  startMouse.copy(state.mouseScreen);
}

function _recomputeVertexCentroid() {
  vertexCentroid.set(0, 0, 0);
  let count = 0;
  const pos = state.model.geometry.attributes.position;
  for (const idx of state.selectedVertices) {
    vertexCentroid.x += pos.getX(idx);
    vertexCentroid.y += pos.getY(idx);
    vertexCentroid.z += pos.getZ(idx);
    count++;
  }
  if (count > 0) vertexCentroid.divideScalar(count);
}

function _updateVertexGrab(dx, dy) {
  if (state.selectedVertices.size === 0) return;
  // Use TOTAL offset from transform start, not the per-frame delta.
  // This prevents the vertices from snapping back to the start position each frame.
  const totalDx = state.mouseScreen.x - startMouse.x;
  const totalDy = state.mouseScreen.y - startMouse.y;
  const delta = _screenDeltaToWorld(totalDx, totalDy);
  const pos = state.model.geometry.attributes.position;

  for (const idx of state.selectedVertices) {
    const orig = savedPositions.get(idx);
    let newPos = orig.clone().add(delta);

    // Apply axis lock.
    if (state.axisLock === 'x') newPos.set(orig.x + delta.x, orig.y, orig.z);
    else if (state.axisLock === 'y') newPos.set(orig.x, orig.y + delta.y, orig.z);
    else if (state.axisLock === 'z') newPos.set(orig.x, orig.y, orig.z + delta.z);

    pos.setXYZ(idx, newPos.x, newPos.y, newPos.z);
  }
  pos.needsUpdate = true;
  state.model.geometry.computeVertexNormals();
  state.onGeometryChanged();
}

function _updateVertexRotate(dx, dy) {
  if (state.selectedVertices.size === 0) return;
  // Use TOTAL vertical mouse travel from transform start for the rotation angle.
  const totalDy = state.mouseScreen.y - startMouse.y;
  const angle = totalDy * 0.01;
  // Determine rotation axis from axisLock or use camera-up.
  let axis;
  if (state.axisLock === 'x') axis = new THREE.Vector3(1, 0, 0);
  else if (state.axisLock === 'y') axis = new THREE.Vector3(0, 1, 0);
  else if (state.axisLock === 'z') axis = new THREE.Vector3(0, 0, 1);
  else axis = new THREE.Vector3().setFromMatrixColumn(state.camera.matrixWorld, 1); // camera up

  const pos = state.model.geometry.attributes.position;
  const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);

  for (const idx of state.selectedVertices) {
    const orig = savedPositions.get(idx);
    const rel = orig.clone().sub(vertexCentroid);
    rel.applyQuaternion(q);
    const newPos = vertexCentroid.clone().add(rel);
    pos.setXYZ(idx, newPos.x, newPos.y, newPos.z);
  }
  pos.needsUpdate = true;
  state.model.geometry.computeVertexNormals();
  state.onGeometryChanged();
}

function _updateVertexScale(dx, dy) {
  if (state.selectedVertices.size === 0) return;
  // Blender-style: scale factor = (current distance from pivot) / (start distance
  // from pivot), measured in screen space around the projected centroid. This
  // makes dragging in ANY direction (left/right/up/down) scale correctly —
  // moving toward the pivot shrinks, away from it grows.
  const factor = _screenScaleFactor(vertexCentroid);
  const pos = state.model.geometry.attributes.position;


  for (const idx of state.selectedVertices) {
    const orig = savedPositions.get(idx);
    let rel = orig.clone().sub(vertexCentroid);

    // Apply axis lock: only scale along the locked axis.
    if (state.axisLock === 'x') rel.set(rel.x * factor, rel.y, rel.z);
    else if (state.axisLock === 'y') rel.set(rel.x, rel.y * factor, rel.z);
    else if (state.axisLock === 'z') rel.set(rel.x, rel.y, rel.z * factor);
    else rel.multiplyScalar(factor);

    const newPos = vertexCentroid.clone().add(rel);
    pos.setXYZ(idx, newPos.x, newPos.y, newPos.z);
  }
  pos.needsUpdate = true;
  state.model.geometry.computeVertexNormals();
  state.onGeometryChanged();
}

// =============================================================================
// BONE TRANSFORM HELPERS
// =============================================================================

let boneCentroid = null;

/**
 * Save the head/tail of a bone and all of its connected descendants into
 * savedBoneData. Called at transform start so cancel can restore them.
 */
function _saveConnectedDescendants(bone) {
  for (const child of bone.children) {
    if (child.connected && !savedBoneData.has(child.id)) {
      savedBoneData.set(child.id, { head: child.head.clone(), tail: child.tail.clone() });
      _saveConnectedDescendants(child);
    }
  }
}

/**
 * Recursively snap every connected child's head to its parent's tail, then
 * recurse into grandchildren. Rebuilds meshes so the change is visible.
 * Call this after any bone tail position changes to maintain chain continuity.
 * @param {import('../armature/bone.js').Bone} bone
 */
function _propagateConnected(bone) {
  for (const child of bone.children) {
    if (child.connected) {
      child.head.copy(bone.tail);
      child.updateMesh();
      _propagateConnected(child); // recurse for multi-level chains
    }
  }
}

function _startBoneGrab() {
  savedBoneData = new Map();
  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (headSel || tailSel) {
      savedBoneData.set(bone.id, { head: bone.head.clone(), tail: bone.tail.clone() });
      // Also snapshot connected descendants so cancel can restore their heads.
      _saveConnectedDescendants(bone);
    }
  }
  _recomputeBoneCentroid();
  startMouse.copy(state.mouseScreen);
}

function _startBoneRotate() {
  savedBoneData = new Map();
  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (headSel || tailSel) {
      savedBoneData.set(bone.id, { head: bone.head.clone(), tail: bone.tail.clone() });
      _saveConnectedDescendants(bone);
    }
  }
  _recomputeBoneCentroid();
  startMouse.copy(state.mouseScreen);
}

function _startBoneScale() {
  savedBoneData = new Map();
  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (headSel || tailSel) {
      savedBoneData.set(bone.id, { head: bone.head.clone(), tail: bone.tail.clone() });
      _saveConnectedDescendants(bone);
    }
  }
  _recomputeBoneCentroid();
  startMouse.copy(state.mouseScreen);
}

/**
 * Compute the centroid of all currently selected bone endpoints.
 * If only the head is selected for a bone, only the head contributes.
 * If only the tail is selected, only the tail contributes.
 * If both are selected (whole bone), both contribute.
 */
function _recomputeBoneCentroid() {
  boneCentroid = new THREE.Vector3();
  let count = 0;
  for (const bone of state.boneList) {
    if (state.selectedBoneHeads.has(bone.id)) {
      boneCentroid.add(bone.head);
      count++;
    }
    if (state.selectedBoneTails.has(bone.id)) {
      boneCentroid.add(bone.tail);
      count++;
    }
  }
  if (count > 0) boneCentroid.divideScalar(count);
}

/**
 * Grab (move) selected bone endpoints.
 * - Head-only selected  → move head, keep tail fixed (changes bone angle/length)
 * - Tail-only selected  → move tail, keep head fixed (changes bone angle/length)
 * - Both selected       → move entire bone (head + tail move together)
 */
function _updateBoneGrab(dx, dy) {
  if (state.selectedBones.size === 0) return;
  // Use TOTAL offset from transform start so bones don't snap back each frame.
  const totalDx = state.mouseScreen.x - startMouse.x;
  const totalDy = state.mouseScreen.y - startMouse.y;
  const delta = _screenDeltaToWorld(totalDx, totalDy);

  // Apply axis lock to delta vector.
  if (state.axisLock === 'x') { delta.y = 0; delta.z = 0; }
  else if (state.axisLock === 'y') { delta.x = 0; delta.z = 0; }
  else if (state.axisLock === 'z') { delta.x = 0; delta.y = 0; }

  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (!headSel && !tailSel) continue;

    const saved = savedBoneData.get(bone.id);
    if (!saved) continue;

    // Connected bone heads are owned by the parent's tail — skip direct movement.
    // _propagateConnected() will snap the head after parent updates.
    if (headSel && !(bone.connected && bone.parent)) {
      bone.head.copy(saved.head.clone().add(delta));
    }
    if (tailSel) bone.tail.copy(saved.tail.clone().add(delta));
    bone.updateMesh();
  }

  // Propagate tail movement to connected children throughout the full hierarchy.
  for (const bone of state.boneList) {
    if (!bone.parent) _propagateConnected(bone); // start from roots only
  }
}

/**
 * Rotate selected bone endpoints around the selection centroid.
 */
function _updateBoneRotate(dx, dy) {
  if (state.selectedBones.size === 0) return;
  if (!boneCentroid) return;

  // Blender-style: compute the angle the mouse has swept AROUND the
  // screen-projected pivot point since the transform started.
  // This makes vertical, horizontal, and diagonal mouse movement all work correctly.
  const pivotNDC = boneCentroid.clone().project(state.camera);
  const w = state.renderer.domElement.clientWidth;
  const h = state.renderer.domElement.clientHeight;
  const pivotX = (pivotNDC.x + 1) * 0.5 * w;
  const pivotY = (1 - pivotNDC.y) * 0.5 * h;

  const startAngle = Math.atan2(startMouse.y - pivotY, startMouse.x - pivotX);
  const currAngle  = Math.atan2(state.mouseScreen.y - pivotY, state.mouseScreen.x - pivotX);
  const angle = -(currAngle - startAngle);
  let axis;
  if (state.axisLock === 'x')      axis = new THREE.Vector3(1, 0, 0);
  else if (state.axisLock === 'y') axis = new THREE.Vector3(0, 1, 0);
  else if (state.axisLock === 'z') axis = new THREE.Vector3(0, 0, 1);
  else axis = new THREE.Vector3().setFromMatrixColumn(state.camera.matrixWorld, 2); // camera forward (Z)

  const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);

  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (!headSel && !tailSel) continue;

    const saved = savedBoneData.get(bone.id);
    if (!saved) continue;

    if (headSel && !(bone.connected && bone.parent)) {
      const rel = saved.head.clone().sub(boneCentroid);
      rel.applyQuaternion(q);
      bone.head.copy(boneCentroid.clone().add(rel));
    }
    if (tailSel) {
      const rel = saved.tail.clone().sub(boneCentroid);
      rel.applyQuaternion(q);
      bone.tail.copy(boneCentroid.clone().add(rel));
    }
    bone.updateMesh();
  }

  // Propagate tail rotation to connected children.
  for (const bone of state.boneList) {
    if (!bone.parent) _propagateConnected(bone);
  }
}

/**
 * Scale selected bone endpoints.
 * - Tail-only: scales the bone length (tail moves away from / toward head)
 * - Both: scales all selected endpoints relative to their centroid
 */
function _updateBoneScale(dx, dy) {
  if (state.selectedBones.size === 0) return;
  // Blender-style: scale factor = (current distance from pivot) / (start distance
  // from pivot) in screen space. Dragging left/right/up/down all scale correctly;
  // moving toward the pivot shrinks, away from it grows.
  const factor = boneCentroid ? _screenScaleFactor(boneCentroid) : 1;


  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    if (!headSel && !tailSel) continue;

    const saved = savedBoneData.get(bone.id);
    if (!saved) continue;

    if (headSel && tailSel) {
      // Whole bone: scale both endpoints relative to centroid.
      if (boneCentroid) {
        if (!(bone.connected && bone.parent)) {
          const relH = saved.head.clone().sub(boneCentroid).multiplyScalar(factor);
          bone.head.copy(boneCentroid.clone().add(relH));
        }
        const relT = saved.tail.clone().sub(boneCentroid).multiplyScalar(factor);
        bone.tail.copy(boneCentroid.clone().add(relT));
      }
    } else if (tailSel) {
      // Only tail: scale tail relative to head (changes length, keeps head fixed).
      const dir = saved.tail.clone().sub(saved.head).multiplyScalar(factor);
      bone.tail.copy(saved.head.clone().add(dir));
    } else if (headSel && !(bone.connected && bone.parent)) {
      // Only head (non-connected): scale head relative to tail.
      const dir = saved.head.clone().sub(saved.tail).multiplyScalar(factor);
      bone.head.copy(saved.tail.clone().add(dir));
    }
    bone.updateMesh();
  }

  // Propagate tail scaling to connected children.
  for (const bone of state.boneList) {
    if (!bone.parent) _propagateConnected(bone);
  }
}

// =============================================================================
// UTILITY
// =============================================================================

/**
 * Convert a screen-space pixel delta to a world-space vector.
 * Uses the camera's right/up vectors scaled by the frustum size.
 * @param {number} dx - Horizontal pixel delta.
 * @param {number} dy - Vertical pixel delta.
 * @returns {THREE.Vector3} World-space delta vector.
 */
function _screenDeltaToWorld(dx, dy) {
  const cam = state.camera;
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);

  // Orthographic frustum height maps to canvas height.
  const frustumHeight = cam.top - cam.bottom;
  const pixelToWorld = frustumHeight / state.renderer.domElement.clientHeight;

  const result = new THREE.Vector3();
  result.addScaledVector(right, dx * pixelToWorld);
  result.addScaledVector(up, -dy * pixelToWorld); // screen Y is inverted
  return result;
}

/**
 * Compute a Blender-style scale factor based on how far the mouse currently is
 * from the screen-projected pivot, relative to how far it was at the start of
 * the transform. Dragging the mouse toward the pivot shrinks the selection
 * (factor < 1), dragging away grows it (factor > 1) — regardless of whether the
 * motion is horizontal, vertical, or diagonal.
 * @param {THREE.Vector3} pivotWorld - The world-space pivot (centroid).
 * @returns {number} The scale factor (current dist / start dist).
 */
function _screenScaleFactor(pivotWorld) {
  const pivotNDC = pivotWorld.clone().project(state.camera);
  const w = state.renderer.domElement.clientWidth;
  const h = state.renderer.domElement.clientHeight;
  const pivotX = (pivotNDC.x + 1) * 0.5 * w;
  const pivotY = (1 - pivotNDC.y) * 0.5 * h;

  const startDist = Math.hypot(startMouse.x - pivotX, startMouse.y - pivotY);
  const currDist  = Math.hypot(state.mouseScreen.x - pivotX, state.mouseScreen.y - pivotY);

  // Guard against a near-zero starting distance (avoids divide-by-zero blowups).
  if (startDist < 1e-3) return 1;
  return currDist / startDist;
}


/**
 * ============================================================================
 * selection-3d.js — VERTEX / BONE SELECTION ENGINE
 * ----------------------------------------------------------------------------
 * Handles raycasting-based selection for both mesh vertices and bone endpoints.
 *
 * Bone selection model (Blender-style endpoint selection):
 *   - Click HEAD octahedron  → only selectedBoneHeads gets this boneId (yellow head)
 *   - Click TAIL octahedron  → only selectedBoneTails gets this boneId (yellow tail)
 *   - Click SHAFT cylinder   → both endpoints selected (whole bone = head + tail yellow)
 *   - Click empty space      → clear all bone selection
 *
 * selectedBones is always kept as the UNION of selectedBoneHeads ∪ selectedBoneTails
 * so backward-compatible code (weight paint, extrude, etc.) continues to work.
 * ============================================================================
 */

import * as THREE from 'three';
import {
  state,
  setSelection,
  addToSelection,
  toggleSelection,
  clearSelection,
} from '../core/app-state.js';

// ============================================================================
// BONE SELECTION
// ============================================================================

/**
 * Refresh the color of every bone visual to match the current selection state.
 * Must be called after any change to selectedBoneHeads / selectedBoneTails.
 */
function _refreshAllBoneVisuals() {
  for (const bone of state.boneList) {
    const headSel = state.selectedBoneHeads.has(bone.id);
    const tailSel = state.selectedBoneTails.has(bone.id);
    bone.updateVisualSelection(headSel, tailSel);
  }
}

/**
 * Rebuild selectedBones as the union of selectedBoneHeads and selectedBoneTails.
 * Call after modifying either endpoint set directly.
 */
function _syncSelectedBones() {
  state.selectedBones.clear();
  for (const id of state.selectedBoneHeads) state.selectedBones.add(id);
  for (const id of state.selectedBoneTails)  state.selectedBones.add(id);
}

/**
 * Raycast against all bone meshes in the scene and update bone selection state.
 * Distinguishes whether the user clicked the head, tail, or shaft of a bone.
 * @returns {number|null} The bone ID that was clicked, or null.
 */
export function selectBoneByRaycast() {
  // Collect every raycasting-eligible bone mesh.
  const boneMeshes = [];
  for (const bone of state.boneList) {
    if (!bone.meshGroup) continue;
    bone.meshGroup.traverse((child) => {
      if (child.isMesh) boneMeshes.push(child);
    });
  }

  if (boneMeshes.length === 0) return null;

  state.raycaster.setFromCamera(state.mouseNDC, state.camera);
  const hits = state.raycaster.intersectObjects(boneMeshes, false);

  if (hits.length === 0) {
    // Empty click → deselect everything.
    state.selectedBoneHeads.clear();
    state.selectedBoneTails.clear();
    _syncSelectedBones();
    _refreshAllBoneVisuals();
    state.onBoneSelectionChanged();
    return null;
  }

  const hitObj  = hits[0].object;
  const boneId  = hitObj.userData.boneId;
  const part    = hitObj.userData.part; // 'head' | 'tail' | 'shaft'

  if (boneId === undefined) return null;

  // Clear previous selection before applying new one (single-click = single select).
  state.selectedBoneHeads.clear();
  state.selectedBoneTails.clear();

  if (part === 'head') {
    state.selectedBoneHeads.add(boneId);
  } else if (part === 'tail') {
    state.selectedBoneTails.add(boneId);
  } else {
    // Shaft → whole bone selected (both endpoints).
    state.selectedBoneHeads.add(boneId);
    state.selectedBoneTails.add(boneId);
  }

  _syncSelectedBones();
  _refreshAllBoneVisuals();
  state.onBoneSelectionChanged();
  return boneId;
}

/**
 * Additively select the bone endpoint (head/tail/shaft) under the mouse,
 * WITHOUT clearing the existing selection. Used by Shift+Click when the
 * top-left toggle is set to "multi-select". Clicking the same endpoint again
 * toggles it back off, matching Blender's Shift+Click behaviour.
 * @returns {number|null} The bone ID that was clicked, or null on empty space.
 */
export function addBoneToSelectionByRaycast() {
  const boneMeshes = [];
  for (const bone of state.boneList) {
    if (!bone.meshGroup) continue;
    bone.meshGroup.traverse((child) => {
      if (child.isMesh) boneMeshes.push(child);
    });
  }
  if (boneMeshes.length === 0) return null;

  state.raycaster.setFromCamera(state.mouseNDC, state.camera);
  const hits = state.raycaster.intersectObjects(boneMeshes, false);
  if (hits.length === 0) return null; // empty click: keep current selection

  const hitObj = hits[0].object;
  const boneId = hitObj.userData.boneId;
  const part   = hitObj.userData.part; // 'head' | 'tail' | 'shaft'
  if (boneId === undefined) return null;

  /** Toggle a boneId in/out of a Set. */
  const toggle = (set, id) => { set.has(id) ? set.delete(id) : set.add(id); };

  if (part === 'head') {
    toggle(state.selectedBoneHeads, boneId);
  } else if (part === 'tail') {
    toggle(state.selectedBoneTails, boneId);
  } else {
    // Shaft → toggle the whole bone (both endpoints together).
    const bothSelected = state.selectedBoneHeads.has(boneId) && state.selectedBoneTails.has(boneId);
    if (bothSelected) {
      state.selectedBoneHeads.delete(boneId);
      state.selectedBoneTails.delete(boneId);
    } else {
      state.selectedBoneHeads.add(boneId);
      state.selectedBoneTails.add(boneId);
    }
  }

  _syncSelectedBones();
  _refreshAllBoneVisuals();
  state.onBoneSelectionChanged();
  return boneId;
}

/**
 * Box-select bone endpoints within a screen-space rectangle.

 * Projects every head and tail into screen space and adds those that
 * fall within the box to their respective endpoint sets.
 * @param {number} x1 - Start X in canvas pixels.
 * @param {number} y1 - Start Y in canvas pixels.
 * @param {number} x2 - End X in canvas pixels.
 * @param {number} y2 - End Y in canvas pixels.
 */
export function selectBonesByBox(x1, y1, x2, y2) {
  const rect   = state.renderer.domElement.getBoundingClientRect();
  const minX   = Math.min(x1, x2);
  const maxX   = Math.max(x1, x2);
  const minY   = Math.min(y1, y2);
  const maxY   = Math.max(y1, y2);

  // Convert pixel rect to NDC.
  const ndcLeft   = (minX / rect.width)  *  2 - 1;
  const ndcRight  = (maxX / rect.width)  *  2 - 1;
  const ndcTop    = (minY / rect.height) * -2 + 1;
  const ndcBottom = (maxY / rect.height) * -2 + 1;

  state.selectedBoneHeads.clear();
  state.selectedBoneTails.clear();

  for (const bone of state.boneList) {
    const headNDC = bone.head.clone().project(state.camera);
    const tailNDC = bone.tail.clone().project(state.camera);

    if (
      headNDC.x >= ndcLeft && headNDC.x <= ndcRight &&
      headNDC.y >= ndcBottom && headNDC.y <= ndcTop
    ) {
      state.selectedBoneHeads.add(bone.id);
    }
    if (
      tailNDC.x >= ndcLeft && tailNDC.x <= ndcRight &&
      tailNDC.y >= ndcBottom && tailNDC.y <= ndcTop
    ) {
      state.selectedBoneTails.add(bone.id);
    }
  }

  _syncSelectedBones();
  _refreshAllBoneVisuals();
  state.onBoneSelectionChanged();
}

/**
 * Select all bones (both endpoints of every bone).
 */
export function selectAllBones() {
  state.selectedBoneHeads.clear();
  state.selectedBoneTails.clear();
  for (const bone of state.boneList) {
    state.selectedBoneHeads.add(bone.id);
    state.selectedBoneTails.add(bone.id);
  }
  _syncSelectedBones();
  _refreshAllBoneVisuals();
  state.onBoneSelectionChanged();
}

// ============================================================================
// VERTEX SELECTION
// ============================================================================

/**
 * Select vertices enclosed by a screen-space rectangle (box select).
 * @param {number} x1 - Left edge in pixels.
 * @param {number} y1 - Top edge in pixels.
 * @param {number} x2 - Right edge in pixels.
 * @param {number} y2 - Bottom edge in pixels.
 */
export function selectVerticesByBox(x1, y1, x2, y2) {
  if (!state.model) return;

  const rect   = state.renderer.domElement.getBoundingClientRect();
  const minX   = Math.min(x1, x2);
  const maxX   = Math.max(x1, x2);
  const minY   = Math.min(y1, y2);
  const maxY   = Math.max(y1, y2);

  const left   = (minX / rect.width)  *  2 - 1;
  const right  = (maxX / rect.width)  *  2 - 1;
  const top    = (minY / rect.height) * -2 + 1;
  const bottom = (maxY / rect.height) * -2 + 1;

  const pos      = state.model.geometry.attributes.position;
  const selected = [];

  for (let i = 0; i < pos.count; i++) {
    const worldPos = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const ndc      = worldPos.clone().project(state.camera);

    if (ndc.z > 1 || ndc.z < -1) continue;

    if (ndc.x >= left && ndc.x <= right && ndc.y >= bottom && ndc.y <= top) {
      selected.push(i);
    }
  }

  setSelection(selected);
}

/**
 * Raycast against the model mesh and select (toggle) the nearest vertex.
 */
export function selectVertexByClick() {
  if (!state.model) return;

  state.raycaster.setFromCamera(state.mouseNDC, state.camera);
  const hits = state.raycaster.intersectObject(state.model.mesh, false);

  if (hits.length === 0) {
    clearSelection();
    return;
  }

  const hit = hits[0];
  let vertexIndex = -1;

  if (state.model.geometry.index && hit.faceIndex !== undefined) {
    const idx = state.model.geometry.index.array;
    const a   = idx[hit.faceIndex * 3];
    const b   = idx[hit.faceIndex * 3 + 1];
    const c   = idx[hit.faceIndex * 3 + 2];
    const pos = state.model.geometry.attributes.position;
    const va  = new THREE.Vector3(pos.getX(a), pos.getY(a), pos.getZ(a));
    const vb  = new THREE.Vector3(pos.getX(b), pos.getY(b), pos.getZ(b));
    const vc  = new THREE.Vector3(pos.getX(c), pos.getY(c), pos.getZ(c));
    const h   = hit.point.clone();
    const da  = va.distanceToSquared(h);
    const db  = vb.distanceToSquared(h);
    const dc  = vc.distanceToSquared(h);
    if (da <= db && da <= dc) vertexIndex = a;
    else if (db <= da && db <= dc) vertexIndex = b;
    else vertexIndex = c;
  } else if (hit.index !== undefined) {
    vertexIndex = hit.index;
  }

  if (vertexIndex >= 0) {
    toggleSelection(vertexIndex);
  }
}

/**
 * Select all vertices in the model.
 */
export function selectAllVertices() {
  if (!state.model) return;
  const count = state.model.geometry.attributes.position.count;
  const all   = [];
  for (let i = 0; i < count; i++) all.push(i);
  setSelection(all);
}

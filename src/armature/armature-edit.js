/**
 * ============================================================================
 * armature-edit.js — BONE CREATION / EXTRUSION / DUPLICATION (Phase 1)
 * ----------------------------------------------------------------------------
 * Provides the operations that modify the armature skeleton:
 *   - addBone() — Spawn a new root bone at the 3D cursor position (Add Bone button)
 *   - addBoneAt() — Spawn a bone at a specific position (used by extrude)
 *   - duplicateBones() — Duplicate selected bones (Shift+D)
 *
 * Each operation:
 *   1. Pushes an undo snapshot.
 *   2. Creates/modifies Bone objects in state.boneList.
 *   3. Updates the bone mesh visual in the scene.
 *   4. Notifies listeners so the HUD refreshes.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { Bone } from './bone.js';
import { pushUndo } from '../edit/history.js';

/**
 * Add a new root bone at the current 3D cursor position.
 * Default bone is 1 unit long, pointing along +Y.
 * Called by the "Add Bone" button.
 * @returns {Bone} The newly created bone.
 */
export function addBone() {
  pushUndo();

  const pos = state.cursor3DPos.clone();
  const head = pos.clone();
  // Default direction: +Y, length 1.
  const tail = pos.clone().add(new THREE.Vector3(0, 1, 0));

  const bone = new Bone(
    state.nextBoneId++,
    `Bone ${state.nextBoneId}`,
    head,
    tail,
    null // root bone — no parent
  );

  state.boneList.push(bone);

  // Auto-select the new bone.
  state.selectedBones.clear();
  state.selectedBones.add(bone.id);
  state.onBoneSelectionChanged();

  console.log(`[armature] Added bone ${bone.id} at`, head.toArray());
  return bone;
}

/**
 * Add a bone at specific head/tail positions, optionally as a child of a
 * parent bone. Used by the extrude operation (E key in armature mode).
 * @param {THREE.Vector3} head - World-space head position.
 * @param {THREE.Vector3} tail - World-space tail position.
 * @param {Bone|null} parent - Parent bone, or null for root bones.
 * @returns {Bone} The newly created bone.
 */
export function addBoneAt(head, tail, parent = null) {
  pushUndo();

  const bone = new Bone(
    state.nextBoneId++,
    `Bone ${state.nextBoneId}`,
    head,
    tail,
    parent
  );

  // Link parent→child in the bone tree.
  if (parent) {
    parent.children.push(bone);
    // Extruded bones are "connected": head is always welded to parent.tail.
    bone.connected = true;
  }

  state.boneList.push(bone);

  console.log(`[armature] Added bone ${bone.id} (child of ${parent ? parent.id : 'none'})`);
  return bone;
}

/**
 * Duplicate an array of selected bones. Preserves the parent/child tree
 * integrity: if a parent bone is duplicated, its children are also duplicated
 * and linked to the new parent. Non-selected children of duplicated bones
 * are NOT duplicated (just as Blender behaves).
 *
 * @param {Bone[]} selectedBones - The bones to duplicate.
 * @returns {number[]} Array of newly created bone IDs.
 */
export function duplicateBones(selectedBones) {
  pushUndo();

  // Build a set for fast lookups.
  const selectedSet = new Set(selectedBones.map((b) => b.id));

  // We process bones in tree order: duplicate parents first so we can
  // link children to the correct new parent.
  const newIds = [];
  const oldToNew = new Map(); // Maps original Bone → duplicated Bone

  // First pass: duplicate all selected bones (flat, no parent links yet).
  for (const bone of selectedBones) {
    // Offset the duplicate slightly so it's visible next to the original.
    const offset = new THREE.Vector3(0.5, 0, 0);
    const newHead = bone.head.clone().add(offset);
    const newTail = bone.tail.clone().add(offset);
    const newBone = new Bone(
      state.nextBoneId++,
      `${bone.name}.dup`,
      newHead,
      newTail,
      null // parent will be linked in second pass
    );
    oldToNew.set(bone, newBone);
    state.boneList.push(newBone);
    newIds.push(newBone.id);
  }

  // Second pass: link parent/child relationships.
  // If the parent was also duplicated, link to the new parent.
  // If the parent was NOT duplicated, the new bone becomes a root bone.
  for (const [oldBone, newBone] of oldToNew) {
    if (oldBone.parent && oldToNew.has(oldBone.parent)) {
      const newParent = oldToNew.get(oldBone.parent);
      newBone.parent = newParent;
      newParent.children.push(newBone);
    }
    // Children: only duplicate children that were also selected.
    for (const child of oldBone.children) {
      if (oldToNew.has(child)) {
        const newChild = oldToNew.get(child);
        // Already linked by the parent iteration above.
      }
    }
  }

  console.log(`[armature] Duplicated ${selectedBones.length} bone(s) → ${newIds.length} new bones`);
  return newIds;
}

/**
 * Delete all currently selected bones from the armature.
 * - Removes each bone's mesh from the scene.
 * - Re-parents bone's children to the bone's parent (or makes them roots).
 * - Unlinks the bone from its parent's children list.
 * - Removes the bone from state.boneList.
 * - Clears the selection.
 *
 * One undo snapshot covers the whole delete.
 */
export function deleteSelectedBones() {
  const toDelete = state.boneList.filter((b) => state.selectedBones.has(b.id));
  if (toDelete.length === 0) return;

  pushUndo();

  const deleteSet = new Set(toDelete.map((b) => b.id));

  for (const bone of toDelete) {
    // Re-parent children to this bone's parent (or make them roots).
    for (const child of bone.children) {
      if (!deleteSet.has(child.id)) {
        child.parent = bone.parent ?? null;
        if (bone.parent && !deleteSet.has(bone.parent.id)) {
          bone.parent.children.push(child);
        }
      }
    }

    // Unlink from parent's children list.
    if (bone.parent) {
      bone.parent.children = bone.parent.children.filter((c) => c.id !== bone.id);
    }

    // Remove visual mesh from the scene.
    if (bone.meshGroup && state.scene) {
      state.scene.remove(bone.meshGroup);
    } else if (bone.mesh && state.scene) {
      state.scene.remove(bone.mesh);
    }
  }

  // Remove deleted bones from the master list.
  state.boneList = state.boneList.filter((b) => !deleteSet.has(b.id));

  // Clear selection.
  state.selectedBones.clear();
  state.selectedBoneHeads?.clear();
  state.selectedBoneTails?.clear();
  state.onBoneSelectionChanged();

  console.log(`[armature] Deleted ${toDelete.length} bone(s).`);
}

/**
 * Collect the world positions of all currently selected bone endpoints.
 * Each selected head contributes its bone's head position; each selected tail
 * contributes its bone's tail position. The same bone can contribute both.
 * @returns {THREE.Vector3[]} Array of selected endpoint world positions.
 */
function _collectSelectedEndpointPositions() {
  const points = [];
  for (const bone of state.boneList) {
    if (state.selectedBoneHeads.has(bone.id)) points.push(bone.head.clone());
    if (state.selectedBoneTails.has(bone.id)) points.push(bone.tail.clone());
  }
  return points;
}

/**
 * Collect the currently selected bone endpoints WITH their bone identity and
 * endpoint type. Unlike _collectSelectedEndpointPositions(), this preserves
 * which bone and which end ('head'|'tail') each selected point belongs to —
 * required for building a genuinely connected bridge bone.
 * @returns {{bone: Bone, type: 'head'|'tail', pos: THREE.Vector3}[]}
 */
function _collectSelectedEndpoints() {
  const eps = [];
  for (const bone of state.boneList) {
    if (state.selectedBoneHeads.has(bone.id)) {
      eps.push({ bone, type: 'head', pos: bone.head.clone() });
    }
    if (state.selectedBoneTails.has(bone.id)) {
      eps.push({ bone, type: 'tail', pos: bone.tail.clone() });
    }
  }
  return eps;
}

/**
 * Whether exactly two bone endpoints — belonging to TWO DIFFERENT bones — are
 * currently selected. Used to decide whether the "Fill Gap with New Bone"
 * context-menu item should be shown.
 *
 * NOTE: selecting a single whole bone selects BOTH its head and tail (= 2
 * endpoints on the SAME bone). That must NOT count as joinable — otherwise the
 * Subdivide option gets hidden for single-bone selections. We therefore require
 * the two endpoints to come from two distinct bones.
 * @returns {boolean}
 */
export function canJoinSelectedEndpoints() {
  const eps = _collectSelectedEndpoints();
  return eps.length === 2 && eps[0].bone.id !== eps[1].bone.id;
}

/**
 * Create a new bone that GENUINELY connects two selected bone endpoints from
 * two different bones — establishing real parent/child hierarchy links and the
 * Blender-style `connected` weld flags (not merely a bone sitting in a position
 * that looks connected).
 *
 * The bridge is built as a chain:   boneA → bridge → boneB
 *   - bridge.head = epA.pos, bridge.tail = epB.pos
 *   - bridge.parent = epA.bone (so the bridge follows boneA)
 *   - epB.bone is re-parented under the bridge (so boneB follows the bridge)
 *
 * Connectivity (`connected`) means "this bone's head is welded to its parent's
 * tail". Because the weld only ever propagates parent.tail → child.head, we
 * order the endpoints so a TAIL endpoint becomes epA whenever possible — that
 * maximizes how many welds can auto-follow during transforms. Hierarchy links
 * are always created regardless, so the connection is real for export.
 * @returns {Bone|null} The newly created bridge bone, or null on invalid input.
 */
export function joinSelectedWithBone() {
  const eps = _collectSelectedEndpoints();
  if (eps.length !== 2 || eps[0].bone.id === eps[1].bone.id) {
    console.warn(
      '[armature] joinSelectedWithBone: need exactly 2 endpoints on two different bones, got',
      eps.length
    );
    return null;
  }

  pushUndo();

  // Order endpoints so a TAIL endpoint is epA when available. A tail→head weld
  // (bridge.head welded to epA.bone.tail) can propagate through transforms.
  let [epA, epB] = eps;
  if (epA.type !== 'tail' && epB.type === 'tail') {
    [epA, epB] = [epB, epA];
  }

  // Build the bridge bone running epA.pos → epB.pos, parented to epA.bone.
  const bridge = new Bone(
    state.nextBoneId++,
    `Bone ${state.nextBoneId}`,
    epA.pos,
    epB.pos,
    epA.bone
  );
  // bridge.head welds to epA.bone.tail only when epA is a tail endpoint.
  bridge.connected = epA.type === 'tail';
  epA.bone.children.push(bridge);
  state.boneList.push(bridge);

  // Re-parent epB.bone under the bridge so the second bone joins the chain.
  // Remove it from its previous parent's children list first.
  if (epB.bone.parent) {
    epB.bone.parent.children = epB.bone.parent.children.filter(
      (c) => c.id !== epB.bone.id
    );
  }
  epB.bone.parent = bridge;
  // epB.bone's head welds to bridge.tail only when epB is a head endpoint.
  epB.bone.connected = epB.type === 'head';
  bridge.children.push(epB.bone);

  // Select the new bridge bone (both endpoints) so it's easy to keep editing.
  state.selectedBoneHeads.clear();
  state.selectedBoneTails.clear();
  state.selectedBoneHeads.add(bridge.id);
  state.selectedBoneTails.add(bridge.id);
  state.selectedBones.clear();
  state.selectedBones.add(bridge.id);
  for (const b of state.boneList) {
    b.updateVisualSelection(
      state.selectedBoneHeads.has(b.id),
      state.selectedBoneTails.has(b.id)
    );
  }
  state.onBoneSelectionChanged();

  console.log(
    `[armature] Filled gap with connected bridge bone ${bridge.id} ` +
    `(parent ${epA.bone.id} → bridge → child ${epB.bone.id}).`
  );
  return bridge;
}


/**
 * Connect selected bones to their parent: snaps the bone's head to its
 * parent's tail. This mirrors Blender's "Connected" bone property toggle.
 * Only bones that have a parent are affected.
 */
export function connectBonesToParent() {

  const toConnect = state.boneList.filter(
    (b) => state.selectedBones.has(b.id) && b.parent
  );
  if (toConnect.length === 0) return;

  pushUndo();
  for (const bone of toConnect) {
    bone.head.copy(bone.parent.tail);
    bone.updateMesh();
  }
  state.onBoneSelectionChanged();
  console.log(`[armature] Connected ${toConnect.length} bone(s) to parent.`);
}

/**
 * Disconnect selected bones from their parent: removes the parent reference
 * so the bone's head can be moved independently. The bone stays in the list
 * as a root bone.
 */
export function disconnectBonesFromParent() {
  const toDisconnect = state.boneList.filter(
    (b) => state.selectedBones.has(b.id) && b.parent
  );
  if (toDisconnect.length === 0) return;

  pushUndo();
  for (const bone of toDisconnect) {
    if (bone.parent) {
      bone.parent.children = bone.parent.children.filter((c) => c.id !== bone.id);
      bone.parent = null;
    }
  }
  state.onBoneSelectionChanged();
  console.log(`[armature] Disconnected ${toDisconnect.length} bone(s) from parent.`);
}

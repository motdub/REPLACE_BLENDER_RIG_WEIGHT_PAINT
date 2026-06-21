/**
 * ============================================================================
 * bone.js — BONE CLASS & SKELETON TREE DATA STRUCTURE (Phase 1)
 * ----------------------------------------------------------------------------
 * Each Bone object stores:
 *   - id: unique identifier
 *   - name: human-readable label (e.g. "Bone 1")
 *   - head: THREE.Vector3 — base (joint) position
 *   - tail: THREE.Vector3 — tip position
 *   - parent: Bone|null — null for root bones, reference for children
 *   - children: Bone[] — child bones (formed during extrude)
 *   - meshGroup: THREE.Group — the green octahedron visual representation
 *   - restMatrix: THREE.Matrix4 — world transform at bind time (Phase 3)
 *   - poseMatrix: THREE.Matrix4 — current animated transform (Phase 3)
 *
 * Bone mesh visualization:
 *   - Head: OctahedronGeometry(0.15) — the joint point (green, yellow when selected)
 *   - Tail: OctahedronGeometry(0.12) — the tip point (green, yellow when selected)
 *   - Shaft: CylinderGeometry — connecting rod (green, brighter when any endpoint selected)
 *   - Each sub-mesh carries userData.part ('head'|'tail'|'shaft') and userData.boneId
 *     so raycasting can distinguish which part was clicked.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';

/** Shared geometry for all bone head octahedrons (geometry never changes). */
const HEAD_GEO = new THREE.OctahedronGeometry(0.15, 0);
/** Shared geometry for all bone tail octahedrons (slightly smaller). */
const TAIL_GEO = new THREE.OctahedronGeometry(0.12, 0);

/** Default bone color (green). */
const COLOR_DEFAULT  = 0x00cc44;
/** Color when an endpoint is selected (bright yellow). */
const COLOR_SELECTED = 0xffee00;
/** Shaft color when the bone has any selected endpoint (lighter green). */
const COLOR_SHAFT_ACTIVE = 0x00ff66;
/** Color of the bone that is ACTIVE for weight painting (orange). */
const COLOR_WEIGHT_ACTIVE = 0xff8800;


/**
 * A single bone in the armature skeleton.
 */
export class Bone {
  /**
   * @param {number} id - Unique bone ID.
   * @param {string} name - Human-readable name.
   * @param {THREE.Vector3} head - World-space head (joint) position.
   * @param {THREE.Vector3} tail - World-space tail (tip) position.
   * @param {Bone|null} parent - Parent bone, or null for root bones.
   */
  constructor(id, name, head, tail, parent = null) {
    this.id = id;
    this.name = name;
    this.head = head.clone();
    this.tail = tail.clone();
    this.parent = parent;
    this.children = [];
    /** When true, this bone's head is welded to parent.tail (Blender "Connected"). */
    this.connected = false;

    // The Three.js group that holds the rendered bone geometry.
    this.meshGroup = null;

    // Per-instance materials so each bone's endpoints can be colorized
    // independently when selected (head yellow, tail yellow, etc.).
    this.headMat  = new THREE.MeshStandardMaterial({ color: COLOR_DEFAULT, roughness: 0.4, metalness: 0.1 });
    this.tailMat  = new THREE.MeshStandardMaterial({ color: COLOR_DEFAULT, roughness: 0.4, metalness: 0.1 });
    this.shaftMat = new THREE.MeshStandardMaterial({ color: COLOR_DEFAULT, roughness: 0.4, metalness: 0.1 });

    // Skinning matrices (populated during Phase 3 bind).
    this.restMatrix         = new THREE.Matrix4();
    this.inverseRestMatrix  = new THREE.Matrix4();
    this.poseMatrix         = new THREE.Matrix4();

    // Build the visual representation and add it to the scene.
    this._buildMesh();
  }

  /**
   * Construct the green octahedron+cylinder visual for this bone.
   * Each child mesh in the group is tagged with:
   *   userData.boneId — so raycasting maps back to this bone
   *   userData.part   — 'head' | 'tail' | 'shaft'
   */
  _buildMesh() {
    const group = new THREE.Group();

    // --- Head octahedron ---
    const headMesh = new THREE.Mesh(HEAD_GEO, this.headMat);
    headMesh.position.copy(this.head);
    headMesh.userData.boneId = this.id;
    headMesh.userData.part   = 'head';
    group.add(headMesh);

    // --- Tail octahedron ---
    const tailMesh = new THREE.Mesh(TAIL_GEO, this.tailMat);
    tailMesh.position.copy(this.tail);
    tailMesh.userData.boneId = this.id;
    tailMesh.userData.part   = 'tail';
    group.add(tailMesh);

    // --- Shaft cylinder ---
    const direction = new THREE.Vector3().subVectors(this.tail, this.head);
    const length    = direction.length();
    const midPoint  = new THREE.Vector3().addVectors(this.head, this.tail).multiplyScalar(0.5);

    if (length > 0.001) {
      const shaftGeo  = new THREE.CylinderGeometry(0.06, 0.06, length, 8, 1);
      const shaftMesh = new THREE.Mesh(shaftGeo, this.shaftMat);
      shaftMesh.position.copy(midPoint);

      // Align the cylinder (+Y by default) with the head→tail direction.
      const up   = new THREE.Vector3(0, 1, 0);
      const quat = new THREE.Quaternion().setFromUnitVectors(up, direction.normalize());
      shaftMesh.setRotationFromQuaternion(quat);

      shaftMesh.userData.boneId = this.id;
      shaftMesh.userData.part   = 'shaft';
      group.add(shaftMesh);
    }

    state.scene.add(group);
    this.meshGroup = group;
  }

  /**
   * Update the mesh positions after the bone's head/tail have been modified.
   * Destroys the old mesh group and rebuilds it. Materials are reused.
   */
  updateMesh() {
    if (this.meshGroup) {
      // Dispose shaft geometry (head/tail geometry are shared and must not be disposed).
      this.meshGroup.traverse((child) => {
        if (child.isMesh && child.userData.part === 'shaft' && child.geometry) {
          child.geometry.dispose();
        }
      });
      state.scene.remove(this.meshGroup);
    }
    this._buildMesh();
  }

  /**
   * Update endpoint colors to reflect the current selection state.
   * Called by the selection system after any selection change.
   * @param {boolean} headSelected - Whether the head endpoint is selected.
   * @param {boolean} tailSelected - Whether the tail endpoint is selected.
   */
  updateVisualSelection(headSelected, tailSelected) {
    // While this bone is the active weight-paint target, force an orange
    // highlight so the user can clearly see which bone they're painting — this
    // takes priority over normal selection coloring.
    if (state.weightPaintActive && state.activeBoneId === this.id) {
      this.headMat.color.setHex(COLOR_WEIGHT_ACTIVE);
      this.tailMat.color.setHex(COLOR_WEIGHT_ACTIVE);
      this.shaftMat.color.setHex(COLOR_WEIGHT_ACTIVE);
      return;
    }
    this.headMat.color.setHex(headSelected ? COLOR_SELECTED : COLOR_DEFAULT);
    this.tailMat.color.setHex(tailSelected ? COLOR_SELECTED : COLOR_DEFAULT);
    // Brighten the shaft when either endpoint is selected so the whole bone
    // stands out from unselected neighbours.
    const shaftActive = headSelected || tailSelected;
    this.shaftMat.color.setHex(shaftActive ? COLOR_SHAFT_ACTIVE : COLOR_DEFAULT);
  }

  /**
   * Force this bone's materials to the active weight-paint (orange) color, or
   * restore it to the default green when it is no longer the active bone.
   * @param {boolean} isActive - Whether this bone is the active paint target.
   */
  setWeightActiveHighlight(isActive) {
    const hex = isActive ? COLOR_WEIGHT_ACTIVE : COLOR_DEFAULT;
    this.headMat.color.setHex(hex);
    this.tailMat.color.setHex(hex);
    this.shaftMat.color.setHex(hex);
  }


  /**
   * Remove this bone from the scene and clean up GPU resources.
   * Also removes all children recursively.
   */
  dispose() {
    for (const child of this.children) {
      child.dispose();
    }
    this.children.length = 0;

    if (this.meshGroup) {
      this.meshGroup.traverse((child) => {
        if (child.isMesh && child.userData.part === 'shaft' && child.geometry) {
          child.geometry.dispose();
        }
      });
      state.scene.remove(this.meshGroup);
      this.meshGroup = null;
    }

    // Dispose per-instance materials.
    this.headMat.dispose();
    this.tailMat.dispose();
    this.shaftMat.dispose();
  }

  /**
   * Get the world-space direction vector (normalized) from head to tail.
   * @returns {THREE.Vector3}
   */
  getDirection() {
    return new THREE.Vector3().subVectors(this.tail, this.head).normalize();
  }

  /**
   * Get the length of this bone.
   * @returns {number}
   */
  getLength() {
    return this.head.distanceTo(this.tail);
  }

  /**
   * Compute the world matrix for this bone (head→tail transform).
   * @returns {THREE.Matrix4}
   */
  computeWorldMatrix() {
    const dir = this.getDirection();
    const up  = new THREE.Vector3(0, 1, 0);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);
    const mat  = new THREE.Matrix4();
    mat.compose(
      this.head.clone(),
      quat,
      new THREE.Vector3(1, this.getLength(), 1)
    );
    return mat;
  }
}

/**
 * Find a bone by its ID in the global boneList.
 * @param {number} id - The bone ID to find.
 * @returns {Bone|null}
 */
export function getBoneById(id) {
  return state.boneList.find((b) => b.id === id) || null;
}

/**
 * Collect all bones in the hierarchy as a flat list (depth-first traversal).
 * @returns {Bone[]}
 */
export function getBoneHierarchyFlat() {
  const result = [];
  const roots  = state.boneList.filter((b) => b.parent === null);
  for (const root of roots) {
    _traverseBone(root, result);
  }
  return result;
}

function _traverseBone(bone, out) {
  out.push(bone);
  for (const child of bone.children) {
    _traverseBone(child, out);
  }
}

/**
 * Recolor every bone so that the active weight-paint bone is orange and all
 * others return to their default green. Call this after the active bone
 * changes (or when entering/leaving weight paint mode) so the highlight is
 * always in sync. Safe to call when no bone is active.
 */
export function refreshActiveBoneHighlight() {
  const activeId = state.weightPaintActive ? state.activeBoneId : null;
  for (const bone of state.boneList) {
    bone.setWeightActiveHighlight(bone.id === activeId);
  }
}


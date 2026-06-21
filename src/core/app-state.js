/**
 * ============================================================================
 * app-state.js — CENTRAL SHARED STATE (single source of truth)
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/src/core/app-state.js (v2.1)
 *
 * Extended for v3.0 with:
 *   - editMode: 'armature' | 'mesh' (pillbox selector)
 *   - boneList: array of Bone objects (the skeleton)
 *   - activeBoneId: which bone is selected for weight painting
 *   - weightPaintActive: whether weight paint mode is on
 *   - xrayPaint: whether painting goes through mesh (default true)
 *   - vertexGroups: Map<boneName, Map<vertexIndex, weight>> — the weight data
 *   - wireframeMode: boolean for wireframe rendering
 *   - 3D cursor for bone placement
 *
 * Every module reads/writes this ONE object so all systems stay in sync.
 * Keeping all mutable state here (instead of scattered globals) makes
 * data-flow easy for both humans and AI tools to follow.
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * The global application state. Imported as a singleton everywhere.
 * @typedef {Object} AppState
 */
export const state = {
  // --- Three.js core objects (assigned by core/scene.js during init) ---
  scene: null,
  camera: null,
  renderer: null,
  clock: null,

  // --- The imported model (from glb-loader.js) -----------------------
  // `model` holds everything about the currently loaded .glb. Null until a
  // file is imported.
  model: null, // { mesh, geometry, vertexCount, triCount }
  // Keep a reference to the original (rest) vertex positions for skinning.
  // These are the positions at the moment of import, before any editing.
  restPositions: null, // Float32Array — snapshot of geometry.attributes.position

  // --- Selection (vertex indices for mesh editing) -------------------
  // Set of vertex indices currently selected.
  selectedVertices: new Set(),
  // Vertex index currently hovered in the 3D view (-1 = none).
  hoveredVertex: -1,

  // --- Edit mode: 'armature' | 'mesh' ---------------------------------
  // Controls what E key extrudes and what selection targets.
  // Default = 'armature' (Armature Edit Mode is primary).
  editMode: 'armature',

  // --- Bone / Armature system (Phase 1) -------------------------------
  // Array of all Bone objects in the skeleton. Bones form a tree via
  // parent/child references. Root bones have parent === null.
  boneList: [],
  // The set of bone IDs currently selected in armature edit mode.
  // This is the UNION of selectedBoneHeads and selectedBoneTails.
  selectedBones: new Set(),
  // Fine-grained endpoint selection (Blender-style):
  //   selectedBoneHeads: bones whose HEAD point is selected (yellow)
  //   selectedBoneTails: bones whose TAIL point is selected (yellow)
  // Selecting the shaft selects BOTH endpoints (whole-bone select).
  selectedBoneHeads: new Set(),
  selectedBoneTails: new Set(),
  // Next unique bone ID to assign.
  nextBoneId: 1,

  // --- Weight Paint system (Phase 2) ----------------------------------
  // Whether weight paint mode is currently active.
  weightPaintActive: false,
  // ID of the bone currently being painted (null = none selected).
  activeBoneId: null,
  // Whether painting goes through mesh (true = X-ray style, default).
  // When false, only camera-facing vertices receive paint.
  xrayPaint: true,
  // Brush parameters.
  brushRadius: 0.5,    // world-space radius of the brush sphere
  brushStrength: 0.5,  // 0.0-1.0 — multiplier on the weight falloff
  brushWeight: 1.0,    // 0.0-1.0 — the target weight being painted
  // When true the brush SUBTRACTS weight (erase) instead of adding.
  brushErase: false,
  // Softness of the gradient falloff: 0.0 = hard edge, 1.0 = very soft.
  // Used as a falloff exponent so the brush blends like Blender's smooth brush.
  brushSoftness: 0.5,


  // --- Vertex Groups (Phase 2) ----------------------------------------
  // Core data structure for weight storage. Mirrors Blender's vertex group model.
  // vertexGroups: Map<boneId (number), Map<vertexIndex (number), weight (number)>>
  // Each bone has a sparse map from vertex index → weight (0.0 to 1.0).
  // A vertex can appear in multiple bone groups with different weights.
  // Weights are auto-normalized per-vertex during the bind process (Phase 3).
  vertexGroups: new Map(),

  // --- Skinning / Bind (Phase 3) --------------------------------------
  // Whether the mesh has been bound to the skeleton (Link button pressed).
  skinningBound: false,
  // For each bone, its 4x4 rest matrix (world transform at bind time).
  // Stored as THREE.Matrix4. Computed during binding, used for deformation.
  // boneRestMatrices: Map<boneId, THREE.Matrix4>
  boneRestMatrices: new Map(),
  // Inverse of the rest matrices — precomputed for deformation efficiency.
  // boneInverseRestMatrices: Map<boneId, THREE.Matrix4>
  boneInverseRestMatrices: new Map(),

  // --- Wireframe mode -------------------------------------------------
  // When true, renders the mesh in wireframe (useful for seeing bones through mesh).
  wireframeMode: false,

  // --- 3D Cursor (for bone placement) ---------------------------------
  cursor3D: null,           // THREE.Mesh — the cursor visual
  cursor3DPos: new THREE.Vector3(0, 0, 0),

  // --- Interaction modes ----------------------------------------------
  // 'vertex' | 'edge' | 'face'. Affects what a single click selects in 3D.
  selectMode: 'vertex',
  // 'idle' | 'grab' | 'rotate' | 'scale' | 'box'. The active tool.
  activeTool: 'idle',
  // What Shift+Left-Click does in the viewport:
  //   'cursor' → place the 3D cursor (and re-center the orbit pivot)
  //   'select' → additively select bone endpoints / vertices (multi-select)
  shiftClickMode: 'cursor',

  // null | 'x' | 'y' | 'z'. Axis constraint while transforming.
  axisLock: null,

  // --- X-ray (see-through) box select ---------------------------------
  // When FALSE (default), box select only grabs points on the camera-facing side.
  // When TRUE, box select sees through the model.
  xrayEnabled: false,

  // --- Reusable scratch objects (avoid per-frame allocations) ----------
  raycaster: new THREE.Raycaster(),
  mouseNDC: new THREE.Vector2(),     // mouse in normalized device coords (-1..1)
  mouseScreen: new THREE.Vector2(),  // mouse in pixels relative to the 3D canvas

  // --- Pluggable callbacks (wired up in main.js) ----------------------
  // Called whenever the selection changes so every UI piece can refresh.
  onSelectionChanged: () => {},
  // Called whenever geometry.position changes (3D edit).
  onGeometryChanged: () => {},
  // Called whenever mode/tool/axis changes so the HUD updates.
  onStatusChanged: () => {},
  // Called whenever bone selection changes.
  onBoneSelectionChanged: () => {},
  // Called whenever editMode (armature/mesh) changes.
  onEditModeChanged: () => {},
};

/**
 * Replace the entire vertex selection with a new set, then notify.
 * @param {Iterable<number>} indices - Vertex indices to select.
 */
export function setSelection(indices) {
  state.selectedVertices = new Set(indices);
  state.onSelectionChanged();
}

/**
 * Add vertex indices to the current selection (additive), then notify.
 * @param {Iterable<number>} indices - Vertex indices to add.
 */
export function addToSelection(indices) {
  for (const i of indices) state.selectedVertices.add(i);
  state.onSelectionChanged();
}

/**
 * Toggle a single vertex index in/out of the selection, then notify.
 * @param {number} index - Vertex index to toggle.
 */
export function toggleSelection(index) {
  if (state.selectedVertices.has(index)) state.selectedVertices.delete(index);
  else state.selectedVertices.add(index);
  state.onSelectionChanged();
}

/** Clear the entire vertex selection and notify listeners. */
export function clearSelection() {
  state.selectedVertices.clear();
  state.onSelectionChanged();
}

/**
 * Toggle X-ray box select on/off.
 * @returns {boolean} The new xrayEnabled value.
 */
export function toggleXray() {
  state.xrayEnabled = !state.xrayEnabled;
  state.onStatusChanged();
  return state.xrayEnabled;
}

/** Convenience: true when a model is loaded and has geometry. */
export function hasModel() {
  return !!(state.model && state.model.geometry);
}

/**
 * Set the edit mode (armature or mesh) and notify listeners.
 * @param {'armature'|'mesh'} mode - The edit mode to switch to.
 */
export function setEditMode(mode) {
  if (state.editMode === mode) return;
  state.editMode = mode;
  // Clear selections when switching modes to avoid stale state.
  clearSelection();
  // Also clear bone selection when switching to mesh mode.
  if (mode === 'mesh') {
    state.selectedBones.clear();
    state.onBoneSelectionChanged();
  }
  state.onEditModeChanged();
}

/**
 * Toggle wireframe (X-ray ghost) mode on/off.
 *
 * Instead of switching to a pure wireframe render (which hides the texture),
 * we make the mesh semi-transparent so bones are visible through it while
 * the texture remains faintly visible as a "ghost". This mirrors Blender's
 * X-ray / In-Front bone display behaviour.
 *
 * ON  → mesh becomes translucent ghost (opacity 0.18, depthWrite off)
 * OFF → mesh is fully opaque with its texture restored
 *
 * @returns {boolean} The new wireframeMode value.
 */
export function toggleWireframe() {
  state.wireframeMode = !state.wireframeMode;
  // Update the material of the loaded model's mesh.
  if (state.model && state.model.mesh && state.model.mesh.material) {
    const mat = state.model.mesh.material;
    if (state.wireframeMode) {
      // Ghost / X-ray mode: keep the texture visible but make mesh see-through.
      mat.wireframe   = false;
      mat.transparent = true;
      mat.opacity     = 0.18;
      mat.depthWrite  = false; // Prevents ghost mesh from occluding bones.
    } else {
      // Restore fully-opaque textured render.
      mat.wireframe   = false;
      mat.transparent = false;
      mat.opacity     = 1.0;
      mat.depthWrite  = true;
    }
    mat.needsUpdate = true;
  }
  state.onStatusChanged();
  return state.wireframeMode;
}

/**
 * Toggle weight paint mode on/off.
 * @returns {boolean} The new weightPaintActive value.
 */
export function toggleWeightPaintMode() {
  state.weightPaintActive = !state.weightPaintActive;
  if (state.weightPaintActive) {
    // Entering weight paint mode: auto-pick the first bone so the user can
    // start painting immediately (matches Blender, which makes a bone active
    // the moment you enter Weight Paint mode). Without this, activeBoneId is
    // null and the brush silently no-ops — one of the reported bugs.
    if (state.activeBoneId === null && state.boneList.length > 0) {
      state.activeBoneId = state.boneList[0].id;
    }
  } else {
    // Leaving weight paint mode: clear the active bone.
    state.activeBoneId = null;
  }
  state.onStatusChanged();
  return state.weightPaintActive;
}


/**
 * Toggle X-ray-through-mesh painting.
 * When enabled (default), paint goes through to far side vertices.
 * When disabled, only camera-facing vertices receive paint.
 * @returns {boolean} The new xrayPaint value.
 */
export function toggleXrayPaint() {
  state.xrayPaint = !state.xrayPaint;
  state.onStatusChanged();
  return state.xrayPaint;
}

/**
 * Set the active bone for weight painting.
 * @param {number|null} boneId - The bone ID to paint with, or null to clear.
 */
export function setActiveBone(boneId) {
  state.activeBoneId = boneId;
  state.onStatusChanged();
}

/**
 * Get the vertex group (weight map) for a given bone, creating it if needed.
 * @param {number} boneId - The bone's unique ID.
 * @returns {Map<number, number>} The vertexIndex→weight map for this bone.
 */
export function getOrCreateVertexGroup(boneId) {
  if (!state.vertexGroups.has(boneId)) {
    state.vertexGroups.set(boneId, new Map());
  }
  return state.vertexGroups.get(boneId);
}

/**
 * Set the 3D cursor position and update its visual.
 * @param {THREE.Vector3} pos - World position for the cursor.
 */
export function setCursor3D(pos) {
  state.cursor3DPos.copy(pos);
  if (state.cursor3D) {
    state.cursor3D.position.copy(pos);
  }
}
/**
 * ============================================================================
 * shortcuts.js — KEYBOARD SHORTCUT DISPATCHER
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/src/edit/shortcuts.js (v2.1)
 *
 * Extended for v3.0:
 *   - Mode-aware shortcuts: E extrudes bone in armature mode, face in mesh mode
 *   - Shift+D duplicates selected bones
 *   - 4 toggles wireframe
 *   - 1/2/3 sets vertex/edge/face select mode (mesh mode only)
 *   - Weight paint mode shortcuts
 *
 * A single global `keydown` listener. Routes keys based on current state
 * (editMode, activeTool, weightPaintActive). Does not own logic itself —
 * it calls focused action modules.
 * ============================================================================
 */

import * as THREE from 'three';
import { state, setEditMode, toggleWireframe, toggleXray, toggleWeightPaintMode, clearSelection } from '../core/app-state.js';
import { startGrab, startRotate, startScale, cancelTransform } from './transform-3d.js';
import { selectAllVertices, selectAllBones } from './selection-3d.js';
import { undo, redo } from './history.js';
import { toggleProjection } from '../core/camera-controls.js';
import { deleteSelectedBones } from '../armature/armature-edit.js';

/**
 * Attach the global keydown listener. Must be called once at startup.
 */
export function initShortcuts() {
  window.addEventListener('keydown', onKey);
}

/**
 * Global keyboard handler. Routes keypresses based on current mode/tool.
 * @param {KeyboardEvent} e - The keyboard event.
 */
function onKey(e) {
  const key = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  const shift = e.shiftKey;

  // --- Global: Undo/Redo (works in all modes) ---
  if (ctrl && key === 'z' && !shift) {
    e.preventDefault();
    undo();
    return;
  }
  if ((ctrl && key === 'z' && shift) || (ctrl && key === 'y')) {
    e.preventDefault();
    redo();
    return;
  }

  // --- Global: Wireframe toggle (key 4) ---
  if (key === '4') {
    e.preventDefault();
    toggleWireframe();
    return;
  }

  // --- Global: Perspective/Orthographic toggle (numpad 5 / key 5) ---
  if (key === '5') {
    e.preventDefault();
    toggleProjection();
    return;
  }

  // --- Global: Mode toggle pillbox via keys ---
  // Tab or Ctrl+Tab cycles between armature/mesh modes
  if (key === 'tab') {
    e.preventDefault();
    setEditMode(state.editMode === 'armature' ? 'mesh' : 'armature');
    return;
  }

  // --- Weight Paint Mode Shortcuts ---
  if (state.weightPaintActive) {
    if (key === 'escape') {
      e.preventDefault();
      toggleWeightPaintMode();
      return;
    }
    // Arrow keys adjust brush radius
    if (key === '[' || key === 'arrowleft') {
      state.brushRadius = Math.max(0.1, state.brushRadius - 0.1);
      state.onStatusChanged();
      return;
    }
    if (key === ']' || key === 'arrowright') {
      state.brushRadius = Math.min(5, state.brushRadius + 0.1);
      state.onStatusChanged();
      return;
    }
    return; // Don't process transform keys in weight paint mode
  }

  // --- Escape: cancel transform or clear selection ---
  if (key === 'escape') {
    e.preventDefault();
    if (state.activeTool !== 'idle') {
      cancelTransform();
    } else {
      clearSelection();
      state.selectedBones.clear();
      state.onBoneSelectionChanged();
      state.onSelectionChanged();
    }
    return;
  }

  // --- Axis lock (X/Y/Z) during active transform ---
  if (state.activeTool !== 'idle' && ['x', 'y', 'z'].includes(key)) {
    e.preventDefault();
    // Toggle axis lock: pressing the same axis twice unlocks it.
    state.axisLock = state.axisLock === key ? null : key;
    state.onStatusChanged();
    return;
  }

  // --- Armature Edit Mode Shortcuts ---
  if (state.editMode === 'armature') {
    if (state.activeTool === 'idle') {
      if (key === 'g') {
        e.preventDefault();
        startGrab();
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        startRotate();
        return;
      }
      if (key === 's') {
        e.preventDefault();
        startScale();
        return;
      }
      // E = extrude bone (pull child from tail of selected bone)
      if (key === 'e') {
        e.preventDefault();
        extrudeBone();
        return;
      }
      // Shift+D = duplicate selected bones
      if (key === 'd' && shift) {
        e.preventDefault();
        duplicateBones();
        return;
      }
      // A = select all bones
      if (key === 'a' && !ctrl && !shift) {
        e.preventDefault();
        selectAllBones();
        return;
      }
      // Alt+A = deselect all bones
      if (key === 'a' && e.altKey) {
        e.preventDefault();
        state.selectedBones.clear();
        state.selectedBoneHeads.clear();
        state.selectedBoneTails.clear();
        state.onBoneSelectionChanged();
        return;
      }
      // B = start box select for bone endpoints
      if (key === 'b') {
        e.preventDefault();
        state.activeTool = 'box';
        state.onStatusChanged();
        return;
      }
      // X or Delete = delete selected bones
      if (key === 'x' || key === 'delete') {
        e.preventDefault();
        deleteSelectedBones();
        return;
      }
    }
  }

  // --- Mesh Edit Mode Shortcuts ---
  if (state.editMode === 'mesh') {
    // 1/2/3 = vertex/edge/face select mode
    if (key === '1') { e.preventDefault(); state.selectMode = 'vertex'; state.onStatusChanged(); return; }
    if (key === '2') { e.preventDefault(); state.selectMode = 'edge'; state.onStatusChanged(); return; }
    if (key === '3') { e.preventDefault(); state.selectMode = 'face'; state.onStatusChanged(); return; }

    if (state.activeTool === 'idle') {
      if (key === 'g') {
        e.preventDefault();
        startGrab();
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        startRotate();
        return;
      }
      if (key === 's') {
        e.preventDefault();
        startScale();
        return;
      }
      // A = select all vertices
      if (key === 'a' && !ctrl && !shift) {
        e.preventDefault();
        selectAllVertices();
        return;
      }
      // Alt+A = deselect all
      if (key === 'a' && e.altKey) {
        e.preventDefault();
        clearSelection();
        return;
      }
      // Alt+Z = toggle X-ray
      if (key === 'z' && e.altKey) {
        e.preventDefault();
        toggleXray();
        return;
      }
    }
  }
}

/**
 * Extrude a new child bone from the tail of the selected bone.
 * The new bone extends in the same direction as the parent bone's head→tail vector.
 */
function extrudeBone() {
  if (state.selectedBones.size === 0) return;

  // Find the first selected bone.
  let selectedBone = null;
  for (const bone of state.boneList) {
    if (state.selectedBones.has(bone.id)) {
      selectedBone = bone;
      break;
    }
  }
  if (!selectedBone) return;

  // Calculate the direction and length from head to tail.
  const direction = new THREE.Vector3().subVectors(selectedBone.tail, selectedBone.head);
  const length = direction.length();
  direction.normalize();

  // New bone starts at the parent's tail and extends in the same direction.
  const newHead = selectedBone.tail.clone();
  const newTail = newHead.clone().addScaledVector(direction, length);

  // Create the new bone via the armature module, then immediately enter an
  // interactive grab so the new bone's TAIL follows the mouse until the user
  // left-clicks to confirm (Blender-style extrude).
  import('../armature/armature-edit.js').then((mod) => {
    const child = mod.addBoneAt(newHead, newTail, selectedBone);

    // Select ONLY the new bone's tail. The head is "connected" (welded to the
    // parent's tail), so grabbing the tail rotates/stretches the new bone
    // toward the mouse without detaching it from the parent.
    state.selectedBoneHeads.clear();
    state.selectedBoneTails.clear();
    state.selectedBoneTails.add(child.id);
    state.selectedBones.clear();
    state.selectedBones.add(child.id);

    // Refresh endpoint visuals so the tail shows as selected.
    for (const bone of state.boneList) {
      bone.updateVisualSelection(
        state.selectedBoneHeads.has(bone.id),
        state.selectedBoneTails.has(bone.id)
      );
    }
    state.onBoneSelectionChanged();

    // Begin the interactive grab — viewport-input.js feeds mouse deltas into
    // updateTransform() each frame, and a left click confirms the placement.
    startGrab();
  });
}


/**
 * Duplicate all currently selected bones. Child bones are duplicated
 * along with their parent chain integrity preserved.
 */
function duplicateBones() {
  if (state.selectedBones.size === 0) return;

  // Get the selected bone objects.
  const selected = state.boneList.filter((b) => state.selectedBones.has(b.id));
  if (selected.length === 0) return;

  import('../armature/armature-edit.js').then((mod) => {
    const newIds = mod.duplicateBones(selected);
    state.selectedBones.clear();
    for (const id of newIds) state.selectedBones.add(id);
    state.onBoneSelectionChanged();
  });
}
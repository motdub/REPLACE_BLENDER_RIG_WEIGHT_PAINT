/**
 * ============================================================================
 * viewport-input.js — MOUSE INPUT FOR THE 3D VIEWPORT
 * ----------------------------------------------------------------------------
 * Owns all LEFT-button + cursor behaviour on the 3D canvas. Middle-button
 * navigation lives in core/camera-controls.js.
 *
 * Key responsibilities:
 *   - Track mouse position (NDC and pixel space) stored on state.
 *   - Hover-highlight the nearest vertex (mesh mode) or bone (armature mode).
 *   - Left click: select, place cursor, or paint weight depending on mode.
 *   - MOUSE-DELTA TRACKING: call updateTransform(dx, dy) each frame while a
 *     grab/rotate/scale tool is active so bone/vertex positions actually update.
 *   - Box select (B key): rubber-band drag selects enclosed endpoints/vertices.
 *   - Right click: cancel active transform OR show context menu (armature mode).
 * ============================================================================
 */

import * as THREE from 'three';
import {
  state,
  setSelection,
  addToSelection,
  toggleSelection,
  clearSelection,
  setActiveBone,
  setCursor3D,
} from '../core/app-state.js';
import { focusOn } from '../core/camera-controls.js';
import { selectVerticesByBox, selectBoneByRaycast, selectBonesByBox, addBoneToSelectionByRaycast } from './selection-3d.js';

import { startGrab, startRotate, startScale, updateTransform, cancelTransform } from './transform-3d.js';

import { applyBrush, getBrushTarget } from '../weight-paint/brush.js';
import { updateWeightColors } from '../weight-paint/weight-viz.js';
import { updateBrushCursor, hideBrushCursor } from '../weight-paint/brush-cursor.js';
import { refreshActiveBoneHighlight } from '../armature/bone.js';


/** The renderer's canvas element. */
let canvas;

// ============================================================================
// BOX SELECT STATE
// ============================================================================
/** Whether a rubber-band box-select drag is in progress. */
let _boxActive = false;
/** Canvas-pixel start position of the current box-select drag. */
let _boxStart  = { x: 0, y: 0 };

// ============================================================================
// CONTEXT MENU
// ----------------------------------------------------------------------------
// Showing the bone context menu is now owned entirely by src/ui/context-menu.js
// (it listens to the canvas `contextmenu` event and builds items dynamically).
// This module only needs to be able to HIDE the menu on left-click so a stale
// menu doesn't linger while the user interacts with the viewport.
// ============================================================================

/** Hide the bone context menu. */
export function hideBoneContextMenu() {
  const menu = document.getElementById('bone-context-menu');
  if (menu) menu.style.display = 'none';
}


// ============================================================================
// INIT
// ============================================================================

/**
 * Attach all mouse event listeners to the renderer canvas.
 * Must be called after initScene() populates state.renderer.
 */
export function initViewportInput() {
  canvas = state.renderer.domElement;

  // Prevent the browser context menu from appearing on right-click.
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup',   onMouseUp);

  // NOTE: dismiss-on-outside-click is handled by src/ui/context-menu.js with a
  // single window-mousedown listener. We deliberately do NOT add a second one
  // here — having two competing handlers previously hid the menu on the very
  // same right-click that opened it (the "zero popup" bug).
}


// ============================================================================
// MOUSE POSITION TRACKING
// ============================================================================

/**
 * Update the global mouse position vectors (pixel + NDC) from a DOM event.
 * Returns the pixel-space delta since the last call so transforms can use it.
 * @param {MouseEvent} e
 * @returns {{ dx: number, dy: number }}
 */
function updateMousePosition(e) {
  const rect    = canvas.getBoundingClientRect();
  const prevX   = state.mouseScreen.x;
  const prevY   = state.mouseScreen.y;

  state.mouseScreen.set(e.clientX - rect.left, e.clientY - rect.top);
  state.mouseNDC.set(
    ((e.clientX - rect.left) / rect.width)  *  2 - 1,
    -((e.clientY - rect.top)  / rect.height) *  2 + 1
  );

  return { dx: state.mouseScreen.x - prevX, dy: state.mouseScreen.y - prevY };
}

// ============================================================================
// MOUSE DOWN
// ============================================================================

function onMouseDown(e) {
  updateMousePosition(e);

  // Middle button: navigation handled by camera-controls.js
  if (e.button === 1) return;

  // ── Right button ────────────────────────────────────────────────────────
  // If a transform is active, right-click cancels it. Otherwise the canvas
  // `contextmenu` event (handled by src/ui/context-menu.js) opens the bone
  // menu — we do NOT show it here to avoid the open-then-immediately-hidden
  // race that previously suppressed the popup entirely.
  if (e.button === 2) {
    if (state.activeTool !== 'idle') {
      cancelTransform();
    }
    return;
  }


  // ── Left button only below ───────────────────────────────────────────────
  if (e.button !== 0) return;

  // Hide context menu on any left click.
  hideBoneContextMenu();

  // ── Weight paint mode ────────────────────────────────────────────────────
  // A left-click in Weight Paint mode does ONE of two things:
  //   1. If the click lands on a BONE → make that bone the active paint target
  //      (switch bones) and highlight it. We do NOT paint on this click.
  //   2. Otherwise (click lands on the mesh / empty space) → paint a brush dab
  //      with the currently active bone and begin a paint-drag.
  // This is the fix for "I can't click a bone to select it to weight paint or
  // switch to another bone and the bone does not highlight".
  if (state.weightPaintActive) {
    const clickedBone = selectBoneByRaycast();
    if (clickedBone !== null) {
      // Switched the active bone — recolor bones (orange) and the weight viz.
      setActiveBone(clickedBone);
      refreshActiveBoneHighlight();
      updateWeightColors();
      return;
    }
    // No bone under the cursor → paint, provided a bone is active.
    if (state.activeBoneId !== null) {
      applyWeightPaintAtMouse();
      canvas._painting = true;
    }
    return;
  }


  // ── Box-select rubber-band: start drag ───────────────────────────────────
  if (state.activeTool === 'box') {
    _boxActive      = true;
    _boxStart.x     = state.mouseScreen.x;
    _boxStart.y     = state.mouseScreen.y;
    _showBoxOverlay(_boxStart.x, _boxStart.y, _boxStart.x, _boxStart.y);
    return;
  }

  // ── Shift + Left Click: behaviour depends on the top-left toggle ─────────
  //   'cursor' → place the 3D cursor (default)
  //   'select' → additively select bone endpoints / vertices (multi-select)
  if (e.shiftKey) {
    if (state.shiftClickMode === 'select') {
      if (state.editMode === 'armature') {
        addBoneToSelectionByRaycast();
      } else {
        // Mesh mode: toggle the clicked vertex without clearing the rest.
        import('./selection-3d.js').then((mod) => mod.selectVertexByClick());
      }
    } else {
      placeCursorAtMouse();
    }
    return;
  }


  // ── Active transform: left click confirms ────────────────────────────────
  if (state.activeTool !== 'idle') {
    _confirmTransform();
    return;
  }

  // ── Idle: select based on edit mode ─────────────────────────────────────
  if (state.editMode === 'armature') {
    selectBoneAtMouse();
  } else {
    selectVertexAtMouse();
  }
}

// ============================================================================
// MOUSE MOVE
// ============================================================================

function onMouseMove(e) {
  const { dx, dy } = updateMousePosition(e);

  // ── Weight paint brush dragging ──────────────────────────────────────────
  if (canvas._painting && state.weightPaintActive && state.activeBoneId !== null) {
    applyWeightPaintAtMouse();
    return;
  }

  // ── Weight paint hover: keep the brush ring under the cursor ──────────────
  // While in weight paint mode but not dragging, show a live circular brush
  // outline on the mesh so the user can see brush size/position (the
  // "no visible brush circle under my mouse cursor" fix).
  if (state.weightPaintActive && !_boxActive && state.activeTool === 'idle') {
    const target = getBrushTarget();
    if (target) updateBrushCursor(target.center, target.normal);
    else hideBrushCursor();
    return;
  }


  // ── Active box-select: update rubber band ────────────────────────────────
  if (_boxActive) {
    _showBoxOverlay(_boxStart.x, _boxStart.y, state.mouseScreen.x, state.mouseScreen.y);
    return;
  }

  // ── Active transform: apply delta to bones/vertices ──────────────────────
  // This is the critical fix: without this call G/R/S do nothing on mouse move.
  if (state.activeTool !== 'idle') {
    updateTransform(dx, dy);
    return;
  }

  // ── Idle: hover highlighting ─────────────────────────────────────────────
  if (state.editMode !== 'armature') {
    hoverVertexAtMouse();
  }
}

// ============================================================================
// MOUSE UP
// ============================================================================

function onMouseUp(e) {
  if (e.button === 0) {
    canvas._painting = false;

    // ── Box-select: finish rubber band, apply selection ──────────────────
    if (_boxActive) {
      _boxActive = false;
      _hideBoxOverlay();

      const x2 = state.mouseScreen.x;
      const y2 = state.mouseScreen.y;

      if (state.editMode === 'armature') {
        selectBonesByBox(_boxStart.x, _boxStart.y, x2, y2);
      } else {
        selectVerticesByBox(_boxStart.x, _boxStart.y, x2, y2);
      }

      state.activeTool = 'idle';
      state.onStatusChanged();
    }
  }
}

// ============================================================================
// BOX SELECT OVERLAY HELPERS
// ============================================================================

function _showBoxOverlay(x1, y1, x2, y2) {
  const overlay = document.getElementById('box-select-overlay');
  if (!overlay) return;
  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  overlay.style.left    = minX + 'px';
  overlay.style.top     = minY + 'px';
  overlay.style.width   = Math.abs(x2 - x1) + 'px';
  overlay.style.height  = Math.abs(y2 - y1) + 'px';
  overlay.style.display = 'block';
}

function _hideBoxOverlay() {
  const overlay = document.getElementById('box-select-overlay');
  if (overlay) overlay.style.display = 'none';
}

// ============================================================================
// SELECTION HELPERS
// ============================================================================

function selectBoneAtMouse() {
  const selected = selectBoneByRaycast();
  if (selected !== null && state.weightPaintActive) {
    setActiveBone(selected);
  }
}

function selectVertexAtMouse() {
  import('./selection-3d.js').then((mod) => {
    mod.selectVertexByClick();
  });
}

// ============================================================================
// HOVER HIGHLIGHTING
// ============================================================================

function hoverVertexAtMouse() {
  if (!state.model) {
    state.hoveredVertex = -1;
    return;
  }
  state.raycaster.setFromCamera(state.mouseNDC, state.camera);
  const hits = state.raycaster.intersectObject(state.model.mesh, false);
  state.hoveredVertex = hits.length > 0
    ? (hits[0].index ?? hits[0].faceIndex ?? -1)
    : -1;
}

// ============================================================================
// 3D CURSOR PLACEMENT
// ============================================================================

function placeCursorAtMouse() {
  state.raycaster.setFromCamera(state.mouseNDC, state.camera);

  const meshes = [];
  if (state.model && state.model.mesh) meshes.push(state.model.mesh);
  for (const bone of state.boneList) {
    bone.meshGroup?.traverse((child) => { if (child.isMesh) meshes.push(child); });
  }

  const hits = state.raycaster.intersectObjects(meshes, false);
  if (hits.length > 0) {
    setCursor3D(hits[0].point);
    focusOn(hits[0].point); // update orbit target so camera pivots around new cursor
    return;
  }

  // Fallback: Y=0 ground plane.
  const plane        = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const intersection = new THREE.Vector3();
  if (state.raycaster.ray.intersectPlane(plane, intersection)) {
    setCursor3D(intersection);
    focusOn(intersection); // update orbit target so camera pivots around new cursor
  }
}

// ============================================================================
// WEIGHT PAINT
// ============================================================================

function applyWeightPaintAtMouse() {
  const target = getBrushTarget();
  if (!target) {
    hideBrushCursor();
    return;
  }
  applyBrush(target.center, target.normal);
  // Show the brush ring at the painted point and refresh the heat-map colors
  // so the painted region visibly turns red as weight accumulates.
  updateBrushCursor(target.center, target.normal);
  updateWeightColors();
  state.onGeometryChanged();
}


// ============================================================================
// TRANSFORM CONFIRM
// ============================================================================

function _confirmTransform() {
  state.activeTool = 'idle';
  state.axisLock   = null;
  state.onStatusChanged();
}

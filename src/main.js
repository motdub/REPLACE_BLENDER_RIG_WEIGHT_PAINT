/**
 * ============================================================================
 * main.js — APPLICATION ENTRY POINT
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/main.js (v2.1)
 *
 * Role: Boots all subsystems in the correct order, wires up DOM event handlers
 * for toolbar buttons, pillbox, modal, and HUD status callbacks.
 *
 * Architecture:
 *   All modules are imported and initialized here. The shared `state` object
 *   (core/app-state.js) acts as the central bus — every module reads/writes
 *   the same state, eliminating the need for direct module-to-module coupling.
 * ============================================================================
 */

import { state, setEditMode, toggleWireframe, toggleWeightPaintMode, toggleXrayPaint, setActiveBone } from './core/app-state.js';

import { initScene, startRenderLoop } from './core/scene.js';
import { initCameraControls } from './core/camera-controls.js';
import { initViewportInput } from './edit/viewport-input.js';
import { initShortcuts } from './edit/shortcuts.js';
import { initNavGizmo } from './ui/nav-gizmo.js';
import { initContextMenu } from './ui/context-menu.js';
import { importGlb } from './io/glb-loader.js';
import { addBone } from './armature/armature-edit.js';

import { linkMeshToBones } from './skinning/skinning-bind.js';
import { buildGlbBuffer, downloadGlbBuffer } from './io/glb-exporter.js';
import { enableWeightViz, disableWeightViz, updateWeightColors } from './weight-paint/weight-viz.js';
import { initBrushCursor, hideBrushCursor } from './weight-paint/brush-cursor.js';
import { refreshActiveBoneHighlight } from './armature/bone.js';




// ============================================================================
// BOOT SEQUENCE
// ============================================================================

/**
 * Initialize the entire application. Called once on page load.
 * Order matters: scene first (creates renderer/camera), then controls,
 * then input handlers, then UI.
 */
async function boot() {
  console.log('[main] Booting 3D Rigging & Weight Paint Tool v3.0...');

  // 1. Build the 3D scene, renderer, orthographic camera, lights, grid.
  initScene();

  // 2. Wire up navigation (Shift+Mid-drag pan, scroll zoom).
  initCameraControls();

  // 3. Wire up mouse input (selection, weight paint, 3D cursor).
  initViewportInput();

  // 4. Wire up keyboard shortcuts (G/R/S/E, undo/redo, mode toggles).
  initShortcuts();

  // 5. Wire up the nav gizmo (XYZ axis snapping widget).
  initNavGizmo();

  // 6. Wire up the HUD update callbacks.
  setupHUD();

  // 7. Wire up toolbar button handlers.
  setupToolbar();

  // 8. Wire up the pillbox mode selector.
  setupPillbox();

  // 9. Wire up the export confirmation modal.
  setupModal();

  // 10. Wire up the right-click bone context menu (src/ui/context-menu.js).
  initContextMenu();

  // 10b. Create the (hidden) weight-paint brush ring now that the scene exists.
  initBrushCursor();

  // 11. Start the render loop.
  startRenderLoop();


  console.log('[main] Boot complete. Ready.');
}

// ============================================================================
// HUD UPDATE CALLBACKS
// ============================================================================

/**
 * Wire the shared state callbacks to DOM updates so the HUD always reflects
 * the current mode, tool, selection, and state flags.
 */
function setupHUD() {
  state.onStatusChanged = updateHUD;
  state.onSelectionChanged = updateHUD;
  state.onBoneSelectionChanged = updateHUD;
  state.onEditModeChanged = () => {
    updateHUD();
    updatePillbox();
  };

  // Wire the Shift+Click mode toggle (Issue 3). Flips state.shiftClickMode
  // between '3D cursor placement' and 'multi-select', updating the button
  // label so the user can see the current behavior at a glance.
  setupShiftModeToggle();

  // Make the wireframe HUD row clickable so the user can toggle it directly
  // from the HUD badge, in addition to the '4' keyboard shortcut.
  const wfRow = document.querySelector('.hud-row:has(#hud-wireframe)');

  if (wfRow) {
    wfRow.addEventListener('click', () => {
      toggleWireframe();
    });
  } else {
    // Fallback: attach to the badge itself if :has() is unsupported.
    document.getElementById('hud-wireframe')?.addEventListener('click', () => {
      toggleWireframe();
    });
  }
}

/**
 * Wire the Shift+Click mode toggle button (#shift-mode-toggle).
 *
 * Clicking it flips state.shiftClickMode between:
 *   'cursor' → Shift+Left-Click places the 3D cursor (button shows "3D Cursor")
 *   'select' → Shift+Left-Click multi-selects bones/vertices (button shows "Multi-Select")
 *
 * The button starts at "3D Cursor" to match the default state.shiftClickMode.
 */
function setupShiftModeToggle() {
  const btn = document.getElementById('shift-mode-toggle');
  if (!btn) return;
  // Reflect the current default state on load.
  updateShiftModeButton();
  btn.addEventListener('click', () => {
    state.shiftClickMode = state.shiftClickMode === 'cursor' ? 'select' : 'cursor';
    updateShiftModeButton();
  });
}

/** Sync the Shift+Click toggle button label/active styling with state. */
function updateShiftModeButton() {
  const btn = document.getElementById('shift-mode-toggle');
  if (!btn) return;
  if (state.shiftClickMode === 'cursor') {
    btn.textContent = '3D Cursor';
    btn.classList.remove('active');
  } else {
    btn.textContent = 'Multi-Select';
    btn.classList.add('active');
  }
}

/**
 * Refresh every HUD element from the current state.
 */
function updateHUD() {

  // Select mode badge
  const modeEl = document.getElementById('hud-mode');
  if (modeEl) {
    modeEl.textContent = state.selectMode.toUpperCase();
    modeEl.className = 'badge badge-' + state.selectMode;
  }

  // Tool badge
  const toolEl = document.getElementById('hud-tool');
  if (toolEl) {
    toolEl.textContent = state.activeTool.toUpperCase();
    toolEl.className = 'badge badge-' + (state.activeTool === 'idle' ? 'idle' : state.activeTool);
  }

  // Axis lock badge
  const axisEl = document.getElementById('hud-axis');
  if (axisEl) {
    if (state.axisLock) {
      axisEl.textContent = state.axisLock.toUpperCase();
      axisEl.style.display = 'inline-block';
    } else {
      axisEl.style.display = 'none';
    }
  }

  // Selected count
  const selEl = document.getElementById('hud-selected');
  if (selEl) {
    if (state.editMode === 'armature') {
      selEl.textContent = state.selectedBones.size > 0
        ? `${state.selectedBones.size} bone(s)`
        : 'None';
    } else {
      selEl.textContent = state.selectedVertices.size > 0
        ? `${state.selectedVertices.size} vert(s)`
        : 'None';
    }
  }

  // Wireframe badge
  const wfEl = document.getElementById('hud-wireframe');
  if (wfEl) {
    wfEl.textContent = state.wireframeMode ? 'ON' : 'OFF';
    wfEl.className = state.wireframeMode ? 'badge badge-on' : 'badge badge-off';
  }

  // Weight paint row visibility
  const wpRow = document.getElementById('hud-weight-paint-row');
  if (wpRow) {
    wpRow.style.display = state.weightPaintActive ? 'flex' : 'none';
  }
  const wpEl = document.getElementById('hud-weight-paint');
  if (wpEl) {
    wpEl.textContent = state.weightPaintActive ? 'ON' : 'OFF';
    wpEl.className = state.weightPaintActive ? 'badge badge-on' : 'badge badge-idle';
  }

  // Active bone row
  const abRow = document.getElementById('hud-active-bone-row');
  if (abRow) {
    abRow.style.display = state.weightPaintActive ? 'flex' : 'none';
  }
  const abEl = document.getElementById('hud-active-bone');
  if (abEl) {
    if (state.activeBoneId !== null) {
      const bone = state.boneList.find((b) => b.id === state.activeBoneId);
      abEl.textContent = bone ? bone.name : `Bone ${state.activeBoneId}`;
    } else {
      abEl.textContent = 'None';
    }
  }
}

// ============================================================================
// TOOLBAR BUTTONS
// ============================================================================

function setupToolbar() {
  // Import .glb button
  document.getElementById('btn-import-glb')?.addEventListener('click', () => {
    importGlb();
  });

  // Add Bone button
  document.getElementById('btn-add-bone')?.addEventListener('click', () => {
    // Auto-enter wireframe mode when adding a bone, so the bone is visible
    // even if it's inside the mesh.
    if (!state.wireframeMode) {
      toggleWireframe();
    }
    addBone();
  });

  // Weight Paint Mode toggle button
  document.getElementById('btn-weight-paint')?.addEventListener('click', () => {
    toggleWeightPaintMode();
    updateWeightPaintButton();
    updateBrushControlsVisibility();

    if (state.weightPaintActive) {
      // Entering: swap the mesh to the weight heat-map, highlight the active
      // bone in orange, and paint the initial colors for it.
      enableWeightViz();
      refreshActiveBoneHighlight();
      updateWeightColors();
    } else {
      // Leaving: restore the textured material, hide the brush ring, and clear
      // the active-bone highlight back to green.
      disableWeightViz();
      hideBrushCursor();
      refreshActiveBoneHighlight();
    }
  });


  // X-ray Paint toggle button
  document.getElementById('btn-xray-paint')?.addEventListener('click', () => {
    const newState = toggleXrayPaint();
    const btn = document.getElementById('btn-xray-paint');
    if (btn) {
      btn.textContent = newState
        ? 'Single Side Weight Paint Mode Disabled'
        : 'Single Side Weight Paint Mode Enabled';
    }
  });

  // Link Between Mesh and Bones button
  document.getElementById('btn-link-bones')?.addEventListener('click', () => {
    const success = linkMeshToBones();
    // skinning-bind.js returns true if bind succeeded and the export modal should appear.
    if (success) {
      showExportModal();
    }
  });

  // Export .glb button
  document.getElementById('btn-export-glb')?.addEventListener('click', () => {
    triggerExportWithSaveDialog();
  });

  // --- Brush parameter sliders ---
  setupBrushSliders();
}

function updateWeightPaintButton() {
  const btn = document.getElementById('btn-weight-paint');
  if (btn) {
    btn.textContent = state.weightPaintActive
      ? 'Weight Paint Mode (ON)'
      : 'Weight Paint Mode';
  }
}

/**
 * Show or hide the brush parameter sliders based on weight paint mode.
 */
function updateBrushControlsVisibility() {
  const controls = document.getElementById('brush-controls');
  if (controls) {
    controls.style.display = state.weightPaintActive ? 'block' : 'none';
  }
  // Also toggle the crosshair cursor on the canvas.
  const canvas = state.renderer?.domElement;
  if (canvas) {
    canvas.classList.toggle('weight-paint-cursor', state.weightPaintActive);
  }
}

/**
 * Wire the radius, strength, and weight sliders to state.brush* fields.
 */
function setupBrushSliders() {
  const radiusSlider = document.getElementById('brush-radius-slider');
  const radiusVal = document.getElementById('brush-radius-val');
  if (radiusSlider && radiusVal) {
    radiusSlider.addEventListener('input', () => {
      state.brushRadius = parseFloat(radiusSlider.value);
      radiusVal.textContent = radiusSlider.value;
    });
  }

  const strengthSlider = document.getElementById('brush-strength-slider');
  const strengthVal = document.getElementById('brush-strength-val');
  if (strengthSlider && strengthVal) {
    strengthSlider.addEventListener('input', () => {
      state.brushStrength = parseFloat(strengthSlider.value);
      strengthVal.textContent = strengthSlider.value;
    });
  }

  const weightSlider = document.getElementById('brush-weight-slider');
  const weightVal = document.getElementById('brush-weight-val');
  if (weightSlider && weightVal) {
    weightSlider.addEventListener('input', () => {
      state.brushWeight = parseFloat(weightSlider.value);
      weightVal.textContent = weightSlider.value;
    });
  }

  // Softness slider → falloff exponent (hard center ↔ soft feather).
  const softnessSlider = document.getElementById('brush-softness-slider');
  const softnessVal = document.getElementById('brush-softness-val');
  if (softnessSlider && softnessVal) {
    softnessSlider.addEventListener('input', () => {
      state.brushSoftness = parseFloat(softnessSlider.value);
      softnessVal.textContent = softnessSlider.value;
    });
  }

  // Erase toggle button → flips state.brushErase (subtract instead of add).
  const eraseBtn = document.getElementById('btn-brush-erase');
  if (eraseBtn) {
    eraseBtn.addEventListener('click', () => {
      state.brushErase = !state.brushErase;
      eraseBtn.textContent = state.brushErase ? 'Erase: ON' : 'Erase: OFF';
      eraseBtn.classList.toggle('active', state.brushErase);
    });
  }

  // [ and ] keys resize the brush radius while in weight paint mode (Blender's
  // brush-resize shortcuts). Clamped to the slider's 0.1–3.0 range and kept in
  // sync with the slider + its label.
  window.addEventListener('keydown', (e) => {
    if (!state.weightPaintActive) return;
    if (e.key !== '[' && e.key !== ']') return;
    // Ignore while typing in an input field.
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const step = 0.1;
    let r = state.brushRadius + (e.key === ']' ? step : -step);
    r = Math.max(0.1, Math.min(3.0, Math.round(r * 10) / 10));
    state.brushRadius = r;
    if (radiusSlider) radiusSlider.value = String(r);
    if (radiusVal) radiusVal.textContent = r.toFixed(1);
    e.preventDefault();
  });
}


/**
 * Unified GLB export. ONE file, your chosen name — no silent duplicate.
 *
 * Order matters: we BUILD and VALIDATE the real GLB buffer FIRST, then open the
 * Save dialog. Building before any file is created guarantees:
 *   - A failed export never leaves a 0-byte stub on disk.
 *   - Cancelling the Save dialog creates nothing at all.
 *   - The bytes written to your chosen file are the real, validated GLB.
 *
 * The hidden-<a> download is used ONLY as a true fallback on browsers that
 * lack the File System Access API (showSaveFilePicker) — never as a second copy.
 */
async function triggerExportWithSaveDialog() {
  // 0. Auto-bind safety net (Phase B8): a model exports as a proper Blender
  //    Armature (octahedral bones + parent hierarchy + vertex groups) ONLY when
  //    it is SKINNED, which requires state.skinningBound === true. Binding only
  //    happens when the user clicks "Link Between Mesh and Bones". If the user
  //    painted weights and added bones but forgot to Link, silently bind now so
  //    the export is rigged instead of a bag of unparented Empties.
  if (
    !state.skinningBound &&
    state.boneList.length > 0 &&
    state.vertexGroups.size > 0
  ) {
    console.log('[main] Auto-binding mesh to bones before export (user skipped Link step).');
    linkMeshToBones();
  }

  // 1. Build the real GLB first. If this fails, an alert is shown and we stop
  //    here — no file is ever created.
  const buffer = await buildGlbBuffer();
  if (!buffer) return;


  // 2. Modern path: native Save dialog lets you choose the name/location, then
  //    we write the real bytes directly into that single file.
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: 'rigged-model.glb',
        types: [{
          description: 'glTF Binary',
          accept: { 'model/gltf-binary': ['.glb'] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(buffer);
      await writable.close();
      console.log('[main] Saved rigged model to chosen location.');
      return;
    } catch (err) {
      if (err.name === 'AbortError') {
        // User cancelled the Save dialog — create nothing, no duplicate.
        console.log('[main] Export cancelled by user.');
        return;
      }
      console.warn('[main] Save dialog failed, using download fallback:', err);
    }
  }

  // 3. Fallback ONLY when the Save dialog API is unavailable.
  console.log('[main] File System Access API not available — using direct download.');
  downloadGlbBuffer(buffer, 'rigged-model.glb');
}


// ============================================================================
// PILLBOX MODE SELECTOR
// ============================================================================

function setupPillbox() {
  document.getElementById('pill-armature')?.addEventListener('click', () => {
    setEditMode('armature');
  });
  document.getElementById('pill-mesh')?.addEventListener('click', () => {
    setEditMode('mesh');
  });
  updatePillbox();
}

function updatePillbox() {
  const armBtn = document.getElementById('pill-armature');
  const meshBtn = document.getElementById('pill-mesh');
  if (armBtn && meshBtn) {
    if (state.editMode === 'armature') {
      armBtn.classList.add('active');
      meshBtn.classList.remove('active');
    } else {
      meshBtn.classList.add('active');
      armBtn.classList.remove('active');
    }
  }
}

// ============================================================================
// EXPORT CONFIRMATION MODAL
// ============================================================================

function setupModal() {
  document.getElementById('modal-yes')?.addEventListener('click', () => {
    hideModal();
    // Use the SAME unified export flow as the toolbar button: build the real
    // GLB, then open the Save dialog so you can name the single output file.
    triggerExportWithSaveDialog();
  });


  document.getElementById('modal-no')?.addEventListener('click', () => {
    hideModal();
  });
}

/** Show the "Export to Blender?" confirmation modal. */
export function showExportModal() {
  const modal = document.getElementById('export-modal');
  if (modal) modal.style.display = 'flex';
}

/** Hide the confirmation modal. */
function hideModal() {
  const modal = document.getElementById('export-modal');
  if (modal) modal.style.display = 'none';
}

// ============================================================================
// BONE CONTEXT MENU
// ----------------------------------------------------------------------------
// The right-click bone menu (Fill Gap / Subdivide / Connect / Disconnect /
// Delete) now lives entirely in src/ui/context-menu.js, which is initialized
// via initContextMenu() in boot(). It mirrors the dynamic, contextmenu-event
// driven menu from 3d-model-creator-UV-image-bake-into-glb_2.1_in_series and
// fixes the previous "open-then-instantly-hidden" race.
// ============================================================================


// ============================================================================
// STARTUP
// ============================================================================


// Boot the application when the DOM is ready.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

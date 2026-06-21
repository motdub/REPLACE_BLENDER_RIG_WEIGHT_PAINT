/**
 * ============================================================================
 * context-menu.js — RIGHT-CLICK MENU ON THE 3D VIEWPORT (armature actions)
 * ----------------------------------------------------------------------------
 * Ported from the working pattern in:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1_in_series/src/ui/context-menu.js
 *
 * Why this exists (and replaces the old mousedown-driven menu):
 *   The previous implementation showed the menu inside the `mousedown` handler
 *   (button 2) but TWO separate "dismiss on outside click" listeners fired on
 *   that same right-click and hid it instantly — so the menu never appeared.
 *
 *   The reference avoids the race by listening to the `contextmenu` event
 *   (which fires AFTER mousedown) and using a SINGLE window-mousedown dismiss
 *   handler. We mirror that exactly here.
 *
 * The menu is a reusable <div id="bone-context-menu"> in index.html; we build
 * its items dynamically based on the current bone selection, position it at the
 * cursor, and hide it on the next click anywhere. No menu is shown while a
 * transform is mid-flight (right-click is reserved for cancelling those).
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from '../core/app-state.js';
import { Bone } from '../armature/bone.js';
import { pushUndo } from '../edit/history.js';
import {
  deleteSelectedBones,
  connectBonesToParent,
  disconnectBonesFromParent,
  joinSelectedWithBone,
  canJoinSelectedEndpoints,
} from '../armature/armature-edit.js';

let menuEl = null;

/** Wire up the bone context menu on the 3D canvas. Call once at startup. */
export function initContextMenu() {
  menuEl = document.getElementById('bone-context-menu');
  const canvas = state.renderer.domElement;

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // Don't pop the menu when a transform is active — right-click cancels it.
    if (state.activeTool !== 'idle') return;
    // Only meaningful in armature edit mode with something selected.
    if (state.editMode !== 'armature') return;
    if (state.selectedBones.size === 0 && !canJoinSelectedEndpoints()) return;
    showMenu(e.clientX, e.clientY);
  });

  // Any click elsewhere dismisses the menu (single, non-conflicting handler).
  window.addEventListener('mousedown', (e) => {
    if (menuEl && !menuEl.contains(e.target)) hideMenu();
  });

  // Esc also dismisses.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideMenu();
  });
}

/**
 * Build + position the menu at a screen coordinate and reveal it.
 * @param {number} x - Cursor X in client pixels.
 * @param {number} y - Cursor Y in client pixels.
 */
function showMenu(x, y) {
  menuEl.innerHTML = '';

  const canJoin = canJoinSelectedEndpoints();

  if (canJoin) {
    // Exactly two endpoints selected → offer to bridge them with a new bone.
    addItem('Fill Gap with New Bone', () => joinSelectedWithBone());
  } else {
    // Whole-bone operations.
    addItem('Subdivide', () => subdivideSelectedBones());
    addItem('Connect to Parent', () => connectBonesToParent());
    addItem('Disconnect from Parent', () => disconnectBonesFromParent());
    addItem('Delete Bone(s)', () => deleteSelectedBones(), false, true);
  }

  menuEl.style.display = 'block';
  menuEl.style.left = x + 'px';
  menuEl.style.top = y + 'px';
}

/**
 * Append one clickable row to the menu.
 * @param {string} label - Text shown in the row.
 * @param {Function} onClick - Action to run when chosen.
 * @param {boolean} [disabled] - When true the row is greyed out + inert.
 * @param {boolean} [destructive] - When true the row is styled in red.
 */
function addItem(label, onClick, disabled = false, destructive = false) {
  const item = document.createElement('div');
  item.className =
    'context-menu-item' +
    (disabled ? ' disabled' : '') +
    (destructive ? ' destructive' : '');
  item.textContent = label;
  if (!disabled) {
    item.addEventListener('click', () => { hideMenu(); onClick(); });
  }
  menuEl.appendChild(item);
}

/** Hide the floating menu. */
function hideMenu() {
  if (menuEl) menuEl.style.display = 'none';
}

// ============================================================================
// SUBDIVIDE — split each selected bone at its midpoint (one undo step)
// ============================================================================

/**
 * Subdivide all currently selected bones, each at their midpoint.
 *   1. midpoint = lerp(head, tail, 0.5)
 *   2. shorten the original bone:  tail → midpoint
 *   3. create a new child bone:     head=midpoint, tail=oldTail, parent=original
 */
function subdivideSelectedBones() {
  const bonesToSub = state.boneList.filter((b) => state.selectedBones.has(b.id));
  if (bonesToSub.length === 0) {
    console.warn('[context-menu] subdivide: no selected bones.');
    return;
  }

  pushUndo();

  for (const bone of bonesToSub) {
    const midPoint = new THREE.Vector3().lerpVectors(bone.head, bone.tail, 0.5);
    const oldTail = bone.tail.clone();

    bone.tail.copy(midPoint);
    bone.updateMesh();

    const newBone = new Bone(
      state.nextBoneId++,
      `Bone ${state.nextBoneId}`,
      midPoint.clone(),
      oldTail,
      bone, // parent = the bone we just shortened
    );
    bone.children.push(newBone);
    state.boneList.push(newBone);
    newBone.connected = true;

    console.log(`[context-menu] Subdivided bone ${bone.id} → new bone ${newBone.id}`);
  }

  // Refresh bone endpoint visuals and HUD selection count.
  for (const b of state.boneList) {
    b.updateVisualSelection(
      state.selectedBoneHeads.has(b.id),
      state.selectedBoneTails.has(b.id),
    );
  }
  state.onBoneSelectionChanged();
}

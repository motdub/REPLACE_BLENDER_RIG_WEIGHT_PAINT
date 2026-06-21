/**
 * ============================================================================
 * scene.js — SCENE / RENDERER / LIGHTS / GRID
 * ----------------------------------------------------------------------------
 * v3.0 — Updated to support dual camera system (perspective + orthographic)
 * managed by camera-controls.js. The render loop calls updateGizmo() each
 * frame so the nav gizmo stays in sync with the camera orientation.
 * ============================================================================
 */

import * as THREE from 'three';
import { state } from './app-state.js';
import { initCameraControls } from './camera-controls.js';
import { initNavGizmo, updateGizmo } from '../ui/nav-gizmo.js';

/**
 * Build the renderer, scene, cameras, lights, grid, and 3D cursor,
 * then store them on the shared state. Must be called once at startup.
 */
export function initScene() {
  // --- Scene + background ------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1a2e);

  scene.add(new THREE.GridHelper(20, 20, 0x446688, 0x223344));
  scene.add(buildAxisLines());

  // --- Perspective Camera ------------------------------------------------
  const perspCamera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    500
  );

  // --- Orthographic Camera -----------------------------------------------
  const aspect = window.innerWidth / window.innerHeight;
  const halfH = 7; // half-height in world units (matches orbitRadius*0.5 default)
  const orthoCamera = new THREE.OrthographicCamera(
    -halfH * aspect, halfH * aspect,
    halfH, -halfH,
    -200, 400
  );

  // Store both cameras; camera-controls.js will set state.camera to whichever
  // is currently active and call _applyCamera() immediately.
  state.perspCamera = perspCamera;
  state.orthoCamera = orthoCamera;
  state.camera = orthoCamera; // default — overwritten by initCameraControls

  // --- Renderer ----------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  document.getElementById('canvas-container').appendChild(renderer.domElement);

  state.scene    = scene;
  state.renderer = renderer;

  // --- Lights ------------------------------------------------------------
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const dir = new THREE.DirectionalLight(0xffffff, 1.0);
  dir.position.set(5, 12, 8);
  scene.add(dir);
  scene.add(new THREE.HemisphereLight(0x88aacc, 0x444444, 0.5));

  // --- 3D Cursor ---------------------------------------------------------
  const cursorGeo = new THREE.TorusGeometry(0.08, 0.02, 8, 16);
  const cursorMat = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  const cursorMesh = new THREE.Mesh(cursorGeo, cursorMat);
  cursorMesh.rotation.x = -Math.PI / 2;
  cursorMesh.position.copy(state.cursor3DPos);
  scene.add(cursorMesh);
  state.cursor3D = cursorMesh;

  // --- Camera Controls + Nav Gizmo ---------------------------------------
  // initCameraControls sets up orbit/pan/zoom listeners and calls
  // _applyCamera() which sets state.camera to the active camera instance.
  initCameraControls(renderer.domElement);
  initNavGizmo();

  console.log('[scene] Initialized dual camera, renderer, lights, grid, 3D cursor, nav gizmo.');
}

/**
 * Start the continuous render loop. Call once after initScene().
 */
export function startRenderLoop() {
  function tick() {
    requestAnimationFrame(tick);

    // Apply LBS skinning deformation if bound.
    if (state.skinningBound && state.model && state._deformCallback) {
      state._deformCallback();
    }

    // Keep nav gizmo balls aligned with current camera orientation.
    updateGizmo();

    state.renderer.render(state.scene, state.camera);
  }
  tick();
}

/**
 * Build red (X), green (Y), blue (Z) origin axis lines.
 */
function buildAxisLines() {
  const group = new THREE.Group();

  const xMat = new THREE.LineBasicMaterial({ color: 0xff4444 });
  const xGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-10, 0, 0), new THREE.Vector3(10, 0, 0),
  ]);
  group.add(new THREE.Line(xGeo, xMat));

  const yMat = new THREE.LineBasicMaterial({ color: 0x44ff44 });
  const yGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -10, 0), new THREE.Vector3(0, 10, 0),
  ]);
  group.add(new THREE.Line(yGeo, yMat));

  const zMat = new THREE.LineBasicMaterial({ color: 0x4444ff });
  const zGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 10),
  ]);
  group.add(new THREE.Line(zGeo, zMat));

  return group;
}

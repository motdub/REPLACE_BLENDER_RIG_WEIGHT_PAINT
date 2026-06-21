/**
 * ============================================================================
 * glb-loader.js — IMPORT .GLB 3D MODELS WITH TEXTURES
 * ----------------------------------------------------------------------------
 * Adapted from:
 *   - 3d-model-creator-UV-image-bake-into-glb_2.1/src/io/glb-loader.js (v2.1)
 *
 * Purpose:
 *   Loads a .glb file from a native file picker, merges all meshes into a
 *   single indexed BufferGeometry, auto-centers and scales the model, and
 *   stores the result on the shared state so the 3D viewport can display it.
 *
 * Pipeline (4 numbered steps):
 *   1. Parse the .glb binary via Three.js GLTFLoader.
 *   2. Walk the GLTF scene tree — clone each mesh geometry, bake its world
 *      transform into vertex positions, concatenate into one indexed geometry.
 *   3. Center the bounding-box at the origin and uniformly scale so the
 *      largest dimension equals `targetSize` (default 8 units).
 *   4. Create the final THREE.Mesh, store reference data on state.model,
 *      and focus the camera on the new model.
 * ============================================================================
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { state, setSelection, clearSelection } from '../core/app-state.js';
import { focusOn } from '../core/camera-controls.js';

/** Target size for the imported model in world units. */
const TARGET_SIZE = 8;

/**
 * Open a native file picker, let the user select a .glb file, then load it
 * into the 3D viewport. Triggered by the "Import .glb" button.
 * @returns {Promise<void>}
 */
export async function importGlb() {
  // Create a hidden file input, trigger it, and await the user's selection.
  const input = document.getElementById('glb-file-input');
  if (!input) {
    console.error('[glb-loader] File input element not found.');
    return;
  }

  // Wrap the file selection in a promise so we can await it.
  const file = await new Promise((resolve) => {
    input.onchange = () => {
      const f = input.files?.[0] || null;
      input.value = ''; // Reset so the same file can be picked again.
      resolve(f);
    };
    input.click();
    // If the user cancels the dialog, onchange never fires.
    // Add a fallback: if the window loses focus, treat as cancel.
    const onFocus = () => {
      window.removeEventListener('focus', onFocus);
      setTimeout(() => {
        if (!input.files?.length) resolve(null);
      }, 300);
    };
    window.addEventListener('focus', onFocus);
  });

  if (!file) {
    console.log('[glb-loader] Import cancelled.');
    return;
  }

  console.log('[glb-loader] Loading:', file.name);
  await loadGlb(file);
}

/**
 * Parse a .glb file, build a merged geometry, and store the model on state.
 * @param {File} file - The .glb file from the file picker.
 * @returns {Promise<void>}
 */
async function loadGlb(file) {
  // Remove any previously loaded model from the scene.
  if (state.model) {
    disposeModel(state.model);
    state.model = null;
  }
  // Clear vertex groups and skinning data when loading a new model.
  state.vertexGroups.clear();
  state.skinningBound = false;
  state.boneRestMatrices.clear();
  state.boneInverseRestMatrices.clear();
  state._deformCallback = null;
  clearSelection();

  // Step 1: Parse the .glb binary.
  const arrayBuffer = await file.arrayBuffer();
  const loader = new GLTFLoader();
  const gltf = await new Promise((resolve, reject) => {
    loader.parse(arrayBuffer, '', resolve, reject);
  });

  // Step 2: Merge all meshes into a single geometry with baked transforms.
  const geometry = buildGeometry(gltf);
  const vertexCount = geometry.attributes.position.count;
  const triCount = geometry.index
    ? geometry.index.count / 3
    : geometry.attributes.position.count / 3;

  console.log(
    `[glb-loader] Parsed: ${vertexCount} vertices, ${triCount} triangles`
  );

  // Step 3: Center and scale the geometry so it fits in the viewport.
  centerAndScale(geometry, TARGET_SIZE);

  // Step 4: Create the Three.js Mesh and store it on state.
  // Use a MeshStandardMaterial so the model responds to lights nicely.
  // The material preserves any textures imported from the .glb.
  const material = buildMaterial(gltf);
  const mesh = new THREE.Mesh(geometry, material);

  // Store the rest positions (snapshot before any editing/deformation).
  // This is critical for skinning: the bind pose references these positions.
  const restPositions = new Float32Array(geometry.attributes.position.array);

  state.scene.add(mesh);
  state.model = {
    mesh,
    geometry,
    vertexCount,
    triCount,
  };
  state.restPositions = restPositions;

  // Focus the camera on the model's center.
  geometry.computeBoundingBox();
  const center = new THREE.Vector3();
  geometry.boundingBox.getCenter(center);
  focusOn(center);

  console.log('[glb-loader] Model loaded and centered.');
}

/**
 * Walk the GLTF scene graph, clone each mesh's geometry, and merge them all
 * into a single indexed BufferGeometry. World transforms are baked into the
 * vertex positions so we don't need to keep the scene hierarchy.
 * @param {Object} gltf - The parsed GLTF result from GLTFLoader.
 * @returns {THREE.BufferGeometry} The merged geometry.
 */
function buildGeometry(gltf) {
  // Collect all position, uv, and index data arrays.
  const posArrays = [];
  const uvArrays  = [];
  const idxArrays = [];
  let totalVerts = 0;

  gltf.scene.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;

    // Clone the geometry so we don't mutate the original GLTF data.
    const geo = node.geometry.clone();
    // Bake the node's world matrix into vertex positions.
    // This ensures all meshes are in a unified world space.
    geo.applyMatrix4(node.matrixWorld);

    const posAttr = geo.attributes.position;
    if (!posAttr) return;

    // If the geometry has an index, we need to offset indices to account
    // for appending into the merged geometry.
    if (geo.index) {
      const indices = geo.index.array;
      const offsetIndices = new Uint32Array(indices.length);
      for (let i = 0; i < indices.length; i++) {
        offsetIndices[i] = indices[i] + totalVerts;
      }
      idxArrays.push(offsetIndices);
    }

    posArrays.push(posAttr.array.slice());

    // Carry over UV coordinates so textures can be mapped correctly.
    // If this sub-mesh has no UVs, fill with zeros to keep arrays aligned.
    const uvAttr = geo.attributes.uv;
    if (uvAttr) {
      uvArrays.push(uvAttr.array.slice());
    } else {
      uvArrays.push(new Float32Array(posAttr.count * 2)); // zeros
    }

    totalVerts += posAttr.count;
  });

  // Build the merged geometry.
  const merged = new THREE.BufferGeometry();

  // Concatenate all position arrays into one.
  const allPositions = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const arr of posArrays) {
    allPositions.set(arr, offset);
    offset += arr.length;
  }
  merged.setAttribute(
    'position',
    new THREE.BufferAttribute(allPositions, 3)
  );

  // Concatenate all UV arrays so the texture can be sampled per-vertex.
  const allUVs = new Float32Array(totalVerts * 2);
  let uvOffset = 0;
  for (const arr of uvArrays) {
    allUVs.set(arr, uvOffset);
    uvOffset += arr.length;
  }
  merged.setAttribute('uv', new THREE.BufferAttribute(allUVs, 2));

  // Merge indices if any geometry used indexed rendering.
  if (idxArrays.length > 0) {
    const totalIndices = idxArrays.reduce((sum, a) => sum + a.length, 0);
    const allIndices = new Uint32Array(totalIndices);
    let idxOff = 0;
    for (const arr of idxArrays) {
      allIndices.set(arr, idxOff);
      idxOff += arr.length;
    }
    merged.setIndex(new THREE.BufferAttribute(allIndices, 1));
  }

  merged.computeVertexNormals();
  return merged;
}

/**
 * Build a material for the mesh that preserves any textures from the GLTF.
 * If the original model had a textured material, we carry it over.
 * Otherwise fall back to a default shaded material.
 * @param {Object} gltf - The parsed GLTF result.
 * @returns {THREE.Material}
 */
function buildMaterial(gltf) {
  // Try to find the first textured material in the scene.
  let bestMat = null;
  gltf.scene.traverse((node) => {
    if (node.isMesh && node.material && !bestMat) {
      // Prefer a material with a texture map.
      if (node.material.map || node.material.isMeshStandardMaterial) {
        bestMat = node.material.clone();
      }
    }
  });

  if (bestMat) {
    // Ensure the material renders both sides so backfaces are visible
    // in wireframe and weight paint modes.
    if (bestMat.isMaterial) {
      bestMat.side = THREE.DoubleSide;
    }
    return bestMat;
  }

  // Fallback: a simple standard material.
  return new THREE.MeshStandardMaterial({
    color: 0x88aacc,
    roughness: 0.6,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
}

/**
 * Translate the geometry so its bounding-box center is at the origin, and
 * uniformly scale it so the largest dimension equals `targetSize`.
 * @param {THREE.BufferGeometry} geometry - The geometry to transform.
 * @param {number} targetSize - Desired max dimension in world units.
 */
function centerAndScale(geometry, targetSize) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const center = new THREE.Vector3();
  box.getCenter(center);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z);

  if (maxDim === 0) return;

  const scale = targetSize / maxDim;
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, (pos.getX(i) - center.x) * scale);
    pos.setY(i, (pos.getY(i) - center.y) * scale);
    pos.setZ(i, (pos.getZ(i) - center.z) * scale);
  }
  pos.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeVertexNormals();
}

/**
 * Dispose of a previously loaded model's GPU resources.
 * @param {Object} model - The model object from state.model.
 */
function disposeModel(model) {
  if (model.mesh) {
    if (model.mesh.geometry) model.mesh.geometry.dispose();
    if (model.mesh.material) {
      if (Array.isArray(model.mesh.material)) {
        model.mesh.material.forEach((m) => m.dispose());
      } else {
        model.mesh.material.dispose();
      }
    }
    state.scene.remove(model.mesh);
  }
}
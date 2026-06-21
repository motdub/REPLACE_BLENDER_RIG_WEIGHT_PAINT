import * as THREE from 'three';
import { state, hasModel } from '../core/app-state.js';
import { getBoneHierarchyFlat } from '../armature/bone.js';
import { getTop4BonesForVertex } from '../weight-paint/vertex-groups.js';

/**
 * Public entry: build and validate the GLB, returning the binary ArrayBuffer.
 *
 * This is the single source of truth for producing the export bytes. Callers
 * (the unified export flow in main.js) build the buffer FIRST, then decide how
 * to deliver it (Save dialog or download). Building before any file is created
 * guarantees a failed export can never leave a 0-byte stub on disk.
 *
 * @returns {Promise<ArrayBuffer|null>} Validated GLB buffer, or null on failure
 *   (an alert is shown to the user before returning null).
 */
export async function buildGlbBuffer() {
  const buffer = await buildGlb();
  if (!buffer) return null;
  if (!isGlb(buffer)) {
    console.error('[export] Buffer lacks glTF header; aborting.');
    alert('Export failed: invalid .glb buffer.');
    return null;
  }
  console.log('[export] GLB byte length:', buffer.byteLength);
  return buffer;
}

/**
 * Trigger a browser download of an already-built GLB buffer via a hidden <a>.
 * Used as the fallback when the File System Access API is unavailable.
 * @param {ArrayBuffer} buffer - A validated GLB buffer from buildGlbBuffer().
 * @param {string} filename - Suggested filename.
 */
export function downloadGlbBuffer(buffer, filename) {
  downloadBuffer(buffer, filename);
}


// ---------------------------------------------------------------------------
// Build + Serialize
// ---------------------------------------------------------------------------

async function buildGlb() {
  if (!hasModel()) {
    alert('No mesh to export. Import a .glb first.');
    return null;
  }

  try {
    const sceneDesc = buildExportDescription();
    const exportScene = buildScene(sceneDesc);
    return await serializeGlb(exportScene);
  } catch (err) {
    console.error('[export] buildGlb failed:', err);
    alert('Export failed: ' + err.message);
    return null;
  }
}

function buildExportDescription() {
  const bones = gatherBones();
  const geometry = state.model.geometry;
  const material = cloneMaterial(state.model.mesh.material);

  console.log(
    `[export] Description: bones=${bones.list.length}, skinned=${bones.list.length > 0 && state.skinningBound}`
  );
  return {
    bones,
    geometry,
    material,
    meshOnly: bones.list.length === 0,
    skinned: bones.list.length > 0 && state.skinningBound,
  };
}

function gatherBones() {
  const list = getBoneHierarchyFlat();
  const entries = list.map((bone) => ({
    bone,
    id: bone.id,
    name: bone.name,
    head: bone.head.clone(),
    parentId: bone.parent ? bone.parent.id : null,
    parentHead: bone.parent ? bone.parent.head.clone() : null,
  }));

  return { list, entries };
}

function buildScene(desc) {
  const scene = new THREE.Scene();
  const geometry = desc.geometry.clone();
  const material = desc.material.clone();

  if (desc.meshOnly) {
    scene.add(new THREE.Mesh(geometry, material));
    console.log('[export] Scene = mesh only.');
    return scene;
  }

  const { jointBones, boneIdToJointIndex, rootGroup } = buildThreeBones(desc);

  if (desc.skinned) {
    attachSkinningAttributes(geometry, boneIdToJointIndex);
    const skinned = new THREE.SkinnedMesh(geometry, material);
    skinned.add(rootGroup);
    skinned.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(jointBones);
    skinned.bind(skeleton, new THREE.Matrix4());
    scene.add(skinned);
    console.log(`[export] Scene = skinned (${jointBones.length} joints).`);
  } else {
    scene.add(new THREE.Mesh(geometry, material));
    scene.add(rootGroup);
    console.log(`[export] Scene = mesh + unbound bones (${jointBones.length} bones).`);
  }


  return scene;
}

function buildThreeBones(desc) {
  const boneIdToJointIndex = new Map();
  const jointBones = [];
  const nodeMap = new Map();

  for (const entry of desc.bones.entries) {
    boneIdToJointIndex.set(entry.id, jointBones.length);
    const node = new THREE.Bone();
    node.name = entry.name;
    node.position.set(0, 0, 0);
    node.quaternion.identity();
    node.scale.set(1, 1, 1);
    nodeMap.set(entry.id, node);
    jointBones.push(node);
  }

  const rootGroup = new THREE.Group();
  rootGroup.name = 'Armature';

  for (const entry of desc.bones.entries) {
    const node = nodeMap.get(entry.id);
    if (!node) continue;
    if (entry.parentId != null && nodeMap.has(entry.parentId)) {
      const parentNode = nodeMap.get(entry.parentId);
      const parentHead = entry.parentHead;
      const localPos = entry.head.clone();
      if (parentHead) localPos.sub(parentHead);
      node.position.copy(localPos);
      parentNode.add(node);
    } else {
      node.position.copy(entry.head);
      rootGroup.add(node);
    }
  }

  return { jointBones, boneIdToJointIndex, rootGroup };
}

function attachSkinningAttributes(geometry, boneIdToJointIndex) {
  const vertexCount = geometry.attributes.position.count;
  const indexData = new Uint16Array(vertexCount * 4);
  const weightData = new Float32Array(vertexCount * 4);

  for (let v = 0; v < vertexCount; v++) {
    const influences = getTop4BonesForVertex(v);
    let sum = 0;
    for (const inf of influences) sum += inf.weight;
    const normalized = sum > 0 ? influences.map((inf) => ({
      joint: boneIdToJointIndex.get(inf.boneId) ?? 0,
      weight: inf.weight / sum,
    })) : [{ joint: 0, weight: 1 }];

    for (let i = 0; i < 4; i++) {
      const data = normalized[i] || { joint: 0, weight: 0 };
      indexData[v * 4 + i] = data.joint;
      weightData[v * 4 + i] = data.weight;
    }
  }

  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indexData, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weightData, 4));
  console.log(`[export] Attached skin attributes to ${vertexCount} vertices.`);
}

/**
 * Serialize the export scene to a binary GLB ArrayBuffer.
 *
 * GLTFExporter, with `binary: true`, MUST hand an ArrayBuffer to onDone. If it
 * hands back anything else (e.g. a JSON object), that signals a real failure —
 * most often a texture re-encode race triggered by `embedImages: true` +
 * `maxTextureSize`. We never silently JSON-stringify that result (the old bug
 * that produced a headerless, GLB-magic-less file → Blender "Bad glTF" /
 * GLB_UNEXPECTED_END_OF_HEADER). Instead we reject, and the caller retries with
 * `embedImages: false` so a valid rig always exports even if a texture can't be
 * embedded in time.
 */
async function serializeGlb(scene) {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');

  // Primary attempt: embed textures (re-encoded down to maxTextureSize).
  try {
    return await runExporter(GLTFExporter, scene, {
      binary: true,
      animations: [],
      embedImages: true,
      maxTextureSize: 2048,
    });
  } catch (err) {
    console.warn(
      '[export] Primary export (embedImages:true) failed; retrying without image embedding:',
      err && err.message ? err.message : err
    );
  }

  // Fallback attempt: skip image embedding entirely. This isolates the texture
  // re-encode timing path so a valid rig (mesh + skeleton + weights) always
  // exports. Materials/colors survive; only embedded image data is dropped.
  const buffer = await runExporter(GLTFExporter, scene, {
    binary: true,
    animations: [],
    embedImages: false,
  });
  console.log('[export] Export succeeded via fallback (embedImages:false).');
  return buffer;
}

/**
 * Run a single GLTFExporter.parse() pass and resolve with an ArrayBuffer.
 * Rejects (never JSON-stringifies) when the result is not a binary ArrayBuffer.
 */
function runExporter(GLTFExporter, scene, options) {
  const exporter = new GLTFExporter();
  return new Promise((resolve, reject) => {
    exporter.parse(
      scene,
      (result) => {
        // Diagnostic: confirm exactly what GLTFExporter handed back.
        console.log(
          '[export] GLTFExporter onDone:',
          'typeof=', typeof result,
          'instanceof ArrayBuffer=', result instanceof ArrayBuffer,
          'constructor=', result && result.constructor ? result.constructor.name : '(none)'
        );
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('GLTFExporter did not return a binary GLB ArrayBuffer'));
        }
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      options
    );
  });
}


function downloadBuffer(buffer, filename) {
  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isGlb(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) return false;
  const magic = new Uint32Array(buffer, 0, 1)[0];
  return magic === 0x46546c67;
}

function cloneMaterial(material) {

  if (!material) return new THREE.MeshStandardMaterial({ color: 0x999999 });
  return material.clone();
}

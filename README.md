# 3D Rigging & Weight Paint Tool v3.0

A browser-based 3D rigging and weight-painting tool — Blender-style armature creation, gradient weight painting, and Linear Blend Skinning, all running in the browser with an orthographic viewport. Export rigged models as `.glb` files that Blender can import with working bones and weights.

**Designed for SKETCH-ANIMATING in 3D as an alternative to storyboarding.** This (and my other repos) are SO MUCH EASIER TO USE than regular Blender if your objective isn't perfection, but rather rapid 3D sketching.

---

## Installation & Getting Started

### Prerequisites

- **Node.js** v18 or later. Download from [https://nodejs.org](https://nodejs.org)
- A modern browser (Chrome, Edge, or Firefox)
- **Windows** is recommended for the `.bat` launcher, but the tool works on any OS via the terminal.

### Where to Extract the Downloaded .zip

Extract the downloaded `.zip` folder **anywhere convenient** on your computer — your Desktop, Documents, or any folder you like. There is no required install location.

### How to Launch

#### Option A: Double-click `launch.bat` (Windows)

Just double-click `launch.bat`. It will auto-install dependencies on first run, then start the dev server and open your browser automatically.

#### Option B: Terminal (Any OS)

```bash
# Navigate to the extracted folder
cd "path/to/3d-model-creator-RIG-WeightPaint_3.0_in_series"

# Install dependencies
npm install

# Start the dev server
npx vite --open
```

Then open `http://localhost:5173` in your browser if it doesn't open automatically.

To stop the server, press `Ctrl+C` in the terminal.

---

## Features

- **Import .glb 3D Models** — Native file picker, loads models with textures applied.
- **Bone Creation (Armature Edit)** — Add bones at the 3D cursor. Green octahedral bone meshes for clear visual distinction. Extrude child bones (`E`), grab (`G`), rotate (`R`), scale (`S`), duplicate (`Shift+D`), with axis locking (`X`/`Y`/`Z`).
- **Proper Bone Hierarchy** — Parent/child tree stored as a skeleton data structure, not flat objects. Matters for posing and export.
- **Weight Paint Mode** — Click a bone to select it, then paint weights directly on the mesh surface with a gradient brush. Adjustable brush radius, strength, and target weight via toolbar sliders.
- **X-Ray & Single-Side Painting** — By default, the brush paints **through** the mesh (X-ray style, opposite of Blender's default). A toggle button switches to single-side painting (camera-facing vertices only) using a surface normal visibility check.
- **Linear Blend Skinning (LBS)** — "Link Between Mesh and Bones" button runs the full bind process: captures rest/bind matrices, auto-normalizes vertex weights (prevents volume loss), and deforms the mesh every frame using `v' = Σ w_i · P_i · R_i⁻¹ · v`.
- **Export Rigged .glb** — Exports a valid glTF 2.0 binary with skeleton hierarchy, `JOINTS_0` and `WEIGHTS_0` vertex attributes, and original textures. Includes a native save dialog (File System Access API with fallback).
- **Orthographic Camera** — Orthographic-only viewport for precise bone placement and weight painting with no perspective distortion. Pan (`Shift` + `Mid-drag`), dolly zoom (`Scroll`), and axis-snapping via the XYZ nav gizmo.
- **Undo/Redo** — Full undo system covering mesh edits, bone transforms, and weight paint strokes (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Pillbox Mode Selector** — Toggle between Armature Edit and Mesh Edit modes with adjacent pill-shaped buttons (no dropdown).

---

## Full In-App Workflow

1. **Import a .glb model** — Click **"Import .glb"** and pick a `.glb` file.
2. **Add a bone** — Click **"Add Bone"** (auto-enters wireframe mode).
3. **Move the bone into position** — **IMPORTANT: Bones will NOT move unless you use B to BOX SELECT first.** So the workflow is: press `B`, let go, click and drag to box-select the bone, let go, then press `G`, click and drag, and then it will move. Use `R` to rotate and `S` to scale.
4. **Weight paint the bone** — Click **"Weight Paint Mode"**, then click a bone to select it. To select which bone's weight paint jurisdiction you want to paint for, **shift+click to select** — but only after changing shift+click behavior from "3D cursor" to "multi select" in the settings.
5. **Bind the skeleton** — Click **"Link Between Mesh and Bones"** to run the LBS bind process. A confirmation popup appears.
6. **Export** — Click **"Yes, Export GLB"** in the popup (or use the Export button anytime). Choose a save location and the rigged `.glb` is written with skeleton and vertex weights intact.
7. Use **right-click menus** to join bones and subdivide them. Press `X` to delete bones.

---

## ⚠️ Known Bugs & Workarounds

### Bones Won't Move — Box Select Required

**Bones WILL NOT MOVE unless you use `B` to BOX SELECT.**

Workflow: Press `B`, let go, click and drag to box select, let go, then press `G`, click and drag — and then it will move. 

I don't know why it is like this, but for now that workaround will have to be done.

### Selecting the Wrong Bone (Selection Bug)

If you wish to have 2 bones branch out from 1, you have 2 options:

- **Option A**: Make a new bone and then connect that new bone.
- **Option B**: Select the bone that is 1 rank underneath in the hierarchy and then press `E`. Do NOT select the bone you want to connect to — because in this buggy app (that I don't know how to fix), **selecting one thing actually selects another thing**.

### Inversion Bone

One bone will always be the "inversion bone" — you just have to ignore that. Make sure to have redundant bones for that reason.

### One Sphere = One Bone

In the armature, each sphere controls a bone. Spheres can only move bones and weight paint areas if you select their armature object and they are in **pose mode**.

---

## Exporting to Blender

When exporting your weight-painted rigged 3D model to Blender:

### Shader Nodes Fix

In Blender's shader nodes, **connect the base color image texture directly to the material output**. Otherwise, all you will see will be the weight paint in texture form instead of the actual textures of the model.

### What to Expect

- Each sphere in the app = one bone in Blender.
- Bones will appear in the armature. Switch to Pose Mode to use them.
- One bone will always be the inversion bone — ignore it.

---

## Related Repositories (Sketch-Animate in 3D Toolkit)

This project is part of a suite of tools that bypass Blender's overly-complex features. All tools rely on `.glb` files:

- **Rendering solution** — For viewing and presenting your 3D models.
- **UV image texturing solution** — For applying textures via UV mapping.
- **Texture color line art solution** — For stylized line art rendering.
- **This repo** — For rigging and weight painting.

These tools are **SO MUCH EASIER TO USE THAN REGULAR BLENDER** if your objective isn't perfection, but rather to **SKETCH-ANIMATE in 3D as an alternative to storyboarding**.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| 3D Engine | [Three.js 0.184.0](https://threejs.org) |
| Bundler | [Vite 8](https://vitejs.dev) |
| Language | Vanilla JavaScript (ES modules) |
| Styling | Custom CSS (dark theme, no frameworks) |

---

## Project Structure

```
src/
├── main.js                   # Entry point — boots all subsystems, wires DOM
├── core/
│   ├── app-state.js          # Central shared state (single source of truth)
│   ├── camera-controls.js    # Orthographic pan + dolly zoom
│   └── scene.js              # Renderer, ortho camera, lights, grid, 3D cursor
├── edit/
│   ├── history.js            # Undo/Redo (snapshots bones + mesh + weights)
│   ├── selection-3d.js       # Vertex + bone raycasting, box select
│   ├── shortcuts.js          # Keyboard dispatcher (G/R/S/E/Shift+D, mode-aware)
│   ├── transform-3d.js       # Grab/Rotate/Scale (vertices or bones, axis locking)
│   └── viewport-input.js     # Mouse input (select, weight paint, 3D cursor)
├── io/
│   ├── glb-loader.js         # Import .glb with textures (GLTFLoader, auto-center/scale)
│   └── glb-exporter.js       # Export .glb with skeleton + JOINTS_0 + WEIGHTS_0
├── armature/
│   ├── bone.js               # Bone class — green octahedron, tree hierarchy
│   └── armature-edit.js      # Add bone, extrude (E), duplicate (Shift+D)
├── weight-paint/
│   ├── brush.js              # Brush engine — gradient falloff, single-side check
│   └── vertex-groups.js      # Vertex group data model + normalize + top-4 export
├── skinning/
│   ├── skinning-bind.js      # LBS bind: capture rest matrices, normalize weights
│   └── skinning-deform.js    # Per-frame LBS deformation
└── ui/
    └── nav-gizmo.js          # XYZ axis-snapping widget
```

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Tab` | Toggle Armature Edit / Mesh Edit mode |
| `1` / `2` / `3` | Vertex / Edge / Face select mode (mesh mode) |
| `4` | Toggle wireframe rendering |
| `G` | Grab/move selected |
| `R` | Rotate selected |
| `S` | Scale selected |
| `E` | Extrude (bone in armature mode, face in mesh mode) |
| `Shift` + `D` | Duplicate selected bones |
| `X` / `Y` / `Z` | Axis lock (during transform) |
| `A` | Select all |
| `Alt` + `A` | Deselect all |
| `B` | Box select |
| `Alt` + `Z` | Toggle X-ray box select |
| `Esc` / `Right-click` | Cancel transform or clear selection |
| `Left-click` | Confirm transform or select |
| `Shift` + `Left-click` | Place 3D cursor |
| `Shift` + `Mid-drag` | Pan view |
| `Scroll` | Zoom in/out |
| `Ctrl` + `Z` | Undo |
| `Ctrl` + `Shift` + `Z` / `Ctrl` + `Y` | Redo |
| `[` / `]` | Decrease/Increase brush radius (weight paint mode) |
| `X` | Delete selected bone |

---

## Workflow

1. **Import a model** — Click **"Import .glb"** and pick a `.glb` file.
2. **Add bones** — Click **"Add Bone"** (auto-enters wireframe mode). Build the skeleton using `E` to extrude child bones, `G`/`R`/`S` to position them.
3. **Paint weights** — Click **"Weight Paint Mode"**, click a bone to select it, then click and drag on the mesh to paint. Use the toolbar sliders to adjust brush radius, strength, and target weight.
4. **Bind the skeleton** — Click **"Link Between Mesh and Bones"** to run the LBS bind process. A confirmation popup appears.
5. **Export** — Click **"Yes, Export GLB"** in the popup (or use the Export button anytime). Choose a save location and the rigged `.glb` is written with skeleton and vertex weights intact.

---

## Known Limitations & Future Improvements

- **Dual Quaternion Skinning (DQS)** — Currently uses Linear Blend Skinning, which can produce "candy-wrapper" collapse at extreme rotations (>~120°). DQS is noted as a TODO in the skinning-bind module and would be the natural next step.
- **GPU Skinning** — The LBS deformation runs on the CPU. For high-vertex-count meshes (>50k), a GPU vertex-shader implementation would improve performance.
- **Animation** — The tool is designed for static posing and rigging. Animation timeline/playback is not yet implemented.

---

## Adapted From

This project builds on two prior codebases:

- **[3d-model-creator](https://github.com)** (v1) — Monolithic mesh editor with Blender-style navigation, gizmo, and wireframe systems.
- **[3d-model-creator-UV-image-bake-into-glb](https://github.com)** (v2.1) — Modular GLB editor with import/export, selection, transforms, and undo.

Each adapted file has a header comment noting its lineage. The modular architecture is inherited from v2.1; the nav gizmo UX is inherited from v1.

---

## License

**All rights reserved.** You may not sell this code without permission from the author.
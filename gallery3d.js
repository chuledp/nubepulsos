import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSyncBus } from './sync-bus.js';

// ==================== CONSTANTS & REAL METRIC DIMENSIONS ====================
const COLS = 11;          // 11 Bonnell coils across (exact 1:1 match with 2D editor!)
const ROWS = 22;          // 22 Bonnell coils along (exact 1:1 match with 2D editor!)
const MAT_W = 0.90;
const MAT_H = 1.88;
const MAT_D = 0.16;       // 16 cm depth
const NUM_SPK = 32;
const CEIL_Y = 3.80;      // High gallery ceiling so 2.30m horizontal mattress has clean suspension cables!
const HORIZ_CLEAR_Y = 2.30; // Requested 2.30 m bottom speaker clearance when horizontal!

const state = {
  orientation: 'vertical', // 'vertical' | 'horizontal'
  speakerDiamMm: 36,       // 36 | 50
  pattern: 'quasi_grid',   // 'quasi_grid' | 'grid_4x8' | 'dither_grad' | ...
  navMode: 'orbit',        // 'orbit' | 'walk'
  audioOn: false,
  audioMode: 'cloud',      // 'cloud' | 'freq' | 'wav'
  mylarMix: 0.78,
  springMix: 0.34,
  masterLevel: 0.88,
  speakers: [],            // { col, row }
  activity: new Float32Array(NUM_SPK),
  // Latest DSP params synced from 2D editor (applied immediately when audio boots or updates)
  dspParams: {
    cloudDensity: 45,
    cloudPulseMs: 0.85,
    cloudMicroPitch: 0.42,
    cloudSpread: 1.0,
    freqBase: 110,
    freqSubMode: 'chord2d',
    freqSpread: 0.65,
    freqDuty: 0.12,
    wavDacMode: 'dither',
    wavTemporalMs: 0,
    wavDacRate: 16000,
    wavDrive: 1.25,
    wavPlaying: true,
  },
  pendingWav: null,        // { buffer, sampleRate, name }
  // Smooth animation targets for Vertical <-> Horizontal transition
  targetPos: new THREE.Vector3(0, 1.42, 0),
  targetQuat: new THREE.Quaternion(),
  camLerp: null,           // { pos, target, t }
};

// ==================== DOM REFS ====================
const dom = {
  canvas: document.getElementById('viewport'),
  loading: document.getElementById('loading'),
  specLine: document.getElementById('specLine'),
  btnVert: document.getElementById('btnVert'),
  btnHoriz: document.getElementById('btnHoriz'),
  btn36: document.getElementById('btn36'),
  btn50: document.getElementById('btn50'),
  btnOrbit: document.getElementById('btnOrbit'),
  btnWalk: document.getElementById('btnWalk'),
  btnAudio3D: document.getElementById('btnAudio3D'),
  btnWav3D: document.getElementById('btnWav3D'),
  wavFile3D: document.getElementById('wavFile3D'),
  syncBadge3D: document.getElementById('syncBadge3D'),
  walkHint: document.getElementById('walkHint'),
  spotAngle: document.getElementById('spotAngle'),
  ambientLevel: document.getElementById('ambientLevel'),
  telDist: document.getElementById('telDist'),
  telRoom: document.getElementById('telRoom'),
  telEye: document.getElementById('telEye'),
};

// ==================== PROCEDURAL PBR TEXTURES ====================

function createConcreteWallTextures() {
  const size = 1024;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  // Base architectural grey concrete (moody gallery tone matching photo)
  cCtx.fillStyle = '#787772';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Mottled trowel clouds & mineral variations
  let seed = 7731;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 30 + rand() * 140;
    const shade = Math.round(118 + (rand() - 0.5) * 34);
    const g = cCtx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgba(${shade}, ${shade - 1}, ${shade - 4}, 0.14)`);
    g.addColorStop(1, `rgba(${shade}, ${shade - 1}, ${shade - 4}, 0)`);
    cCtx.fillStyle = g;
    cCtx.fillRect(x - r, y - r, r * 2, r * 2);

    const bShade = Math.round(128 + (rand() - 0.5) * 40);
    bCtx.fillStyle = `rgba(${bShade},${bShade},${bShade},0.12)`;
    bCtx.beginPath();
    bCtx.arc(x, y, r * 0.6, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Fine mineral grain & subtle vertical formwork streaks
  for (let i = 0; i < 16000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = rand() > 0.5 ? 210 : 70;
    cCtx.fillStyle = `rgba(${v},${v},${v},0.055)`;
    cCtx.fillRect(x, y, 2, 2);
    bCtx.fillStyle = `rgba(${v},${v},${v},0.08)`;
    bCtx.fillRect(x, y, 2, 2);
  }

  for (let i = 0; i < 95; i++) {
    const x = rand() * size;
    const h = 140 + rand() * 520;
    const y = rand() * (size - h);
    cCtx.fillStyle = `rgba(60, 58, 54, ${0.02 + rand() * 0.045})`;
    cCtx.fillRect(x, y, 2 + rand() * 6, h);
  }

  // Board-formed architectural panel seams (2 panels wide x 2 high per tile)
  const drawSeam = (x1, y1, x2, y2) => {
    cCtx.strokeStyle = 'rgba(42, 42, 40, 0.55)';
    cCtx.lineWidth = 3;
    cCtx.beginPath();
    cCtx.moveTo(x1, y1);
    cCtx.lineTo(x2, y2);
    cCtx.stroke();

    bCtx.strokeStyle = '#202020';
    bCtx.lineWidth = 4;
    bCtx.beginPath();
    bCtx.moveTo(x1, y1);
    bCtx.lineTo(x2, y2);
    bCtx.stroke();
  };

  drawSeam(0, 2, size, 2);
  drawSeam(0, size * 0.5, size, size * 0.5);
  drawSeam(2, 0, 2, size);
  drawSeam(size * 0.5, 0, size * 0.5, size);

  // Iconic Brutalist circular tie-rod holes (2x2 per formwork panel)
  const holePositions = [0.14, 0.36, 0.64, 0.86];
  for (const hx of holePositions) {
    for (const hy of holePositions) {
      const px = hx * size;
      const py = hy * size;
      // Outer subtle bevel
      cCtx.fillStyle = 'rgba(55, 53, 50, 0.45)';
      cCtx.beginPath();
      cCtx.arc(px, py, 10, 0, Math.PI * 2);
      cCtx.fill();
      // Deep inner tie hole
      cCtx.fillStyle = '#33312e';
      cCtx.beginPath();
      cCtx.arc(px, py, 6.5, 0, Math.PI * 2);
      cCtx.fill();

      bCtx.fillStyle = '#080808';
      bCtx.beginPath();
      bCtx.arc(px, py, 8.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3.2, 1.8);
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3.2, 1.8);
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

function createPolishedFloorTextures() {
  const size = 1024;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  cCtx.fillStyle = '#7c7972';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#686868'; // medium-low roughness (~0.40) for gallery polish
  rCtx.fillRect(0, 0, size, size);

  let seed = 9182;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 40 + rand() * 160;
    const shade = Math.round(112 + (rand() - 0.5) * 32);
    const g = cCtx.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, `rgba(${shade}, ${shade - 2}, ${shade - 6}, 0.18)`);
    g.addColorStop(1, `rgba(${shade}, ${shade - 2}, ${shade - 6}, 0)`);
    cCtx.fillStyle = g;
    cCtx.fillRect(x - r, y - r, r * 2, r * 2);

    const rShade = Math.round(70 + rand() * 75);
    const rg = rCtx.createRadialGradient(x, y, 4, x, y, r);
    rg.addColorStop(0, `rgba(${rShade},${rShade},${rShade},0.22)`);
    rg.addColorStop(1, `rgba(${rShade},${rShade},${rShade},0)`);
    rCtx.fillStyle = rg;
    rCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Subtle floor slab control joints
  cCtx.strokeStyle = 'rgba(45, 43, 40, 0.35)';
  cCtx.lineWidth = 2;
  cCtx.strokeRect(1, 1, size - 2, size - 2);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 4);
  map.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(4, 4);
  roughnessMap.anisotropy = 8;

  return { map, roughnessMap };
}

function createMylarDiaphragmTextures() {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Translucent silver-smoked clear Mylar base (higher contrast so 36mm ribs & copper coil pop!)
  const rad = cCtx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.5);
  rad.addColorStop(0, '#9c836a');
  rad.addColorStop(0.26, '#876749');
  rad.addColorStop(0.35, '#9ea9b3');
  rad.addColorStop(0.84, '#b8c3cd');
  rad.addColorStop(0.93, '#404850');
  rad.addColorStop(1, '#1a1e22');
  cCtx.fillStyle = rad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Iconic turbine-curved spiral ribs of a real 36mm Mylar speaker!
  const ribs = 26;
  const rInner = size * 0.19;
  const rOuter = size * 0.44;
  for (let i = 0; i < ribs; i++) {
    const a0 = (i / ribs) * Math.PI * 2;
    const a1 = a0 + 0.34; // gentle spiral twist
    const x0 = cx + Math.cos(a0) * rInner;
    const y0 = cy + Math.sin(a0) * rInner;
    const mx = cx + Math.cos(a0 + 0.14) * ((rInner + rOuter) * 0.52);
    const my = cy + Math.sin(a0 + 0.14) * ((rInner + rOuter) * 0.52);
    const x1 = cx + Math.cos(a1) * rOuter;
    const y1 = cy + Math.sin(a1) * rOuter;

    // Glossy highlight rib + shadow valley
    cCtx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
    cCtx.lineWidth = 4.5;
    cCtx.beginPath();
    cCtx.moveTo(x0, y0);
    cCtx.quadraticCurveTo(mx, my, x1, y1);
    cCtx.stroke();

    cCtx.strokeStyle = 'rgba(35, 42, 48, 0.36)';
    cCtx.lineWidth = 2.5;
    cCtx.beginPath();
    cCtx.moveTo(x0 + 2, y0 + 2);
    cCtx.quadraticCurveTo(mx + 2, my + 2, x1 + 2, y1 + 2);
    cCtx.stroke();

    bCtx.strokeStyle = '#ececec';
    bCtx.lineWidth = 5;
    bCtx.beginPath();
    bCtx.moveTo(x0, y0);
    bCtx.quadraticCurveTo(mx, my, x1, y1);
    bCtx.stroke();

    bCtx.strokeStyle = '#303030';
    bCtx.lineWidth = 3;
    bCtx.beginPath();
    bCtx.moveTo(x0 + 3, y0 + 3);
    bCtx.quadraticCurveTo(mx + 3, my + 3, x1 + 3, y1 + 3);
    bCtx.stroke();
  }

  // Visible warm copper voice coil ring shining through the translucent center!
  cCtx.strokeStyle = '#b96420';
  cCtx.lineWidth = 14;
  cCtx.beginPath();
  cCtx.arc(cx, cy, size * 0.175, 0, Math.PI * 2);
  cCtx.stroke();

  cCtx.strokeStyle = '#e59a4b';
  cCtx.lineWidth = 4;
  cCtx.beginPath();
  cCtx.arc(cx, cy, size * 0.175, 0, Math.PI * 2);
  cCtx.stroke();

  // Outer thin stamped steel lip
  cCtx.strokeStyle = '#e8edf2';
  cCtx.lineWidth = 16;
  cCtx.beginPath();
  cCtx.arc(cx, cy, size * 0.47, 0, Math.PI * 2);
  cCtx.stroke();

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

// ==================== SPEAKER PATTERN GENERATORS (32 NODES ON 11x22 COILS) ====================

function generatePattern(type) {
  const pts = [];
  if (type === 'grid_4x8') {
    const cols = [1, 4, 6, 9];
    const rows = [1, 4, 7, 10, 12, 15, 18, 20];
    for (const r of rows) for (const c of cols) pts.push({ col: c, row: r });
    return pts;
  }

  if (type === 'quasi_grid') {
    // Exact match to 2D editor's Grilla Orgánica (11x22 coils)
    const baseCols = [1, 4, 6, 9];
    const baseRows = [1, 4, 7, 10, 13, 16, 18, 20];
    const offsets = [
      [ 0,  0], [-1,  1], [ 1,  0], [ 0,  1],
      [ 1,  0], [ 0, -1], [-1,  1], [-1,  0],
      [-1,  1], [ 1,  0], [ 0,  0], [ 1, -1],
      [ 0, -1], [-1,  0], [ 1,  1], [ 0,  0],
      [ 1,  0], [ 0,  1], [-1, -1], [-1,  1],
      [-1,  0], [ 1, -1], [ 0,  1], [ 1,  0],
      [ 0,  1], [-1,  0], [ 1,  0], [ 0, -1],
      [ 1,  0], [ 0,  1], [-1,  0], [ 0,  1],
    ];
    let idx = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 4; c++) {
        const [dc, dr] = offsets[idx++];
        pts.push({
          col: Math.max(0, Math.min(COLS - 1, baseCols[c] + dc)),
          row: Math.max(0, Math.min(ROWS - 1, baseRows[r] + dr)),
        });
      }
    }
    return pts;
  }

  // Dithering gradient (denser toward lower third, airy toward top)
  let seed = 421337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const used = new Set();
  const cands = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const ny = r / (ROWS - 1); // 0=top, 1=bottom
      const nx = c / (COLS - 1);
      const w = Math.pow(ny * 0.78 + (1 - nx) * 0.22, 1.4) + 0.08;
      cands.push({ col: c, row: r, w });
    }
  }
  for (let i = 0; i < NUM_SPK; i++) {
    let best = null, bestScore = -1e9;
    for (let t = 0; t < 45; t++) {
      const ca = cands[Math.floor(rand() * cands.length)];
      if (used.has(`${ca.col},${ca.row}`)) continue;
      let md = 99;
      for (const p of pts) {
        const d = Math.hypot(ca.col - p.col, ca.row - p.row);
        if (d < md) md = d;
      }
      const sc = ca.w * 1.9 + Math.min(md, 3.2) * 0.45 + rand() * 0.2;
      if (sc > bestScore) { bestScore = sc; best = ca; }
    }
    if (best) {
      used.add(`${best.col},${best.row}`);
      pts.push({ col: best.col, row: best.row });
    }
  }
  return pts;
}

function coilToLocalPos(col, row) {
  const marginX = 0.048;
  const marginY = 0.048;
  const x = -MAT_W * 0.5 + marginX + (col / (COLS - 1)) * (MAT_W - marginX * 2);
  // row 0 = top (+Y), row ROWS-1 = bottom (-Y)
  const y = MAT_H * 0.5 - marginY - (row / (ROWS - 1)) * (MAT_H - marginY * 2);
  return new THREE.Vector3(x, y, MAT_D * 0.5);
}

// ==================== THREE.JS SCENE SETUP ====================

const renderer = new THREE.WebGLRenderer({
  canvas: dom.canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#090b0d');
scene.fog = new THREE.Fog('#090b0d', 10, 22);

// Very subtle gallery environment reflection so steel & Mylar gleam softly without washing out dark shadows!
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.14;

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.04, 40);
camera.position.set(-1.05, 1.54, 3.28);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 0.14; // Let user inspect a 36mm Mylar speaker up close!
controls.maxDistance = 8.5;
controls.maxPolarAngle = Math.PI * 0.96;
controls.target.set(0.28, 1.35, -0.15);
controls.update();

// ==================== BRUTALIST MUSEUM GALLERY ARCHITECTURE ====================

const wallTex = createConcreteWallTextures();
const floorTex = createPolishedFloorTextures();

const concreteWallMat = new THREE.MeshStandardMaterial({
  map: wallTex.map,
  bumpMap: wallTex.bumpMap,
  bumpScale: 0.014,
  roughness: 0.86,
  metalness: 0.03,
});

const floorMat = new THREE.MeshStandardMaterial({
  map: floorTex.map,
  roughnessMap: floorTex.roughnessMap,
  roughness: 0.44,
  metalness: 0.06,
});

const ceilMat = new THREE.MeshStandardMaterial({
  map: wallTex.map,
  bumpMap: wallTex.bumpMap,
  bumpScale: 0.008,
  color: '#c4c2bc',
  roughness: 0.88,
  metalness: 0.02,
});

const galleryGroup = new THREE.Group();
scene.add(galleryGroup);

// Polished concrete gallery floor
const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 14), floorMat);
floor.rotation.x = -Math.PI * 0.5;
floor.receiveShadow = true;
galleryGroup.add(floor);

// Concrete ceiling
const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(16, 14), ceilMat);
ceiling.rotation.x = Math.PI * 0.5;
ceiling.position.y = CEIL_Y;
galleryGroup.add(ceiling);

// Main Brutalist concrete feature wall behind the mattress (ends at x = 1.65 to open the daylight corridor on right!)
const featureWall = new THREE.Mesh(new THREE.BoxGeometry(7.6, CEIL_Y, 0.36), concreteWallMat);
featureWall.position.set(-2.15, CEIL_Y * 0.5, -1.65);
featureWall.receiveShadow = true;
galleryGroup.add(featureWall);

// Left enclosing gallery wall
const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(14, CEIL_Y), concreteWallMat);
leftWall.rotation.y = Math.PI * 0.5;
leftWall.position.set(-5.8, CEIL_Y * 0.5, 1.2);
leftWall.receiveShadow = true;
galleryGroup.add(leftWall);

// Far back corridor wall (behind the open right passage)
const farWall = new THREE.Mesh(new THREE.PlaneGeometry(14, CEIL_Y), concreteWallMat);
farWall.position.set(1.4, CEIL_Y * 0.5, -5.8);
galleryGroup.add(farWall);

// Iconic round brutalist concrete column on the right side (just like the uploaded photo!)
const colTex = wallTex.map.clone();
colTex.needsUpdate = true;
colTex.repeat.set(1.2, 1.8);
const column = new THREE.Mesh(
  new THREE.CylinderGeometry(0.26, 0.26, CEIL_Y, 32),
  new THREE.MeshStandardMaterial({
    map: colTex,
    bumpMap: wallTex.bumpMap,
    bumpScale: 0.01,
    color: '#b8b7b1',
    roughness: 0.82,
  })
);
column.position.set(2.45, CEIL_Y * 0.5, -1.55);
column.castShadow = true;
column.receiveShadow = true;
galleryGroup.add(column);

// Muted dusk architectural frosted glass on the far right (very low ambient glow!)
const daylightGlassMat = new THREE.MeshBasicMaterial({ color: '#27303a' });
const daylightGlass = new THREE.Mesh(
  new THREE.PlaneGeometry(12, CEIL_Y),
  daylightGlassMat
);
daylightGlass.rotation.y = -Math.PI * 0.5;
daylightGlass.position.set(4.25, CEIL_Y * 0.5, -0.8);
galleryGroup.add(daylightGlass);

// Dark steel architectural mullions over the daylight window
const mullionMat = new THREE.MeshStandardMaterial({ color: '#2b3036', roughness: 0.45, metalness: 0.7 });
for (let z = -5.2; z <= 4.4; z += 1.55) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, CEIL_Y, 0.05), mullionMat);
  m.position.set(4.18, CEIL_Y * 0.5, z);
  galleryGroup.add(m);
}

// Ceiling recessed black lighting track rail + 3 museum spotlight fixtures
const trackRail = new THREE.Mesh(
  new THREE.BoxGeometry(7.2, 0.035, 0.045),
  new THREE.MeshStandardMaterial({ color: '#1b1f23', roughness: 0.4, metalness: 0.7 })
);
trackRail.position.set(0.6, CEIL_Y - 0.02, 1.35);
galleryGroup.add(trackRail);

function createTrackLamp(x, z, aimX, aimY, aimZ) {
  const g = new THREE.Group();
  g.position.set(x, CEIL_Y - 0.12, z);
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.052, 0.14, 18),
    new THREE.MeshStandardMaterial({ color: '#c8c3ba', roughness: 0.42, metalness: 0.35 })
  );
  body.rotation.x = Math.PI * 0.5;
  g.add(body);

  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.044, 18),
    new THREE.MeshBasicMaterial({ color: '#fff3d6' })
  );
  lens.position.z = 0.072;
  g.add(lens);

  g.lookAt(aimX, aimY, aimZ);
  galleryGroup.add(g);
  return g;
}

const lampKey = createTrackLamp(0.95, 1.35, 0, 1.4, 0);
createTrackLamp(2.05, 1.35, 0.2, 1.2, -0.5);
createTrackLamp(-0.85, 1.35, -0.3, 1.5, -0.4);

// ==================== GALLERY LIGHTING (SPOTLIGHT-DRIVEN, ULTRA-DIM AMBIENT!) ====================

// Ultra-dim ambient skylight (controlled live by the "Amb." slider, default 6% = barely there!)
const hemiLight = new THREE.HemisphereLight('#9fb4c8', '#221f1a', 0.04);
scene.add(hemiLight);

// Faint twilight rim bounce from the right corridor window
const windowLight = new THREE.DirectionalLight('#9ab6d4', 0.08);
windowLight.position.set(5.2, 2.4, 0.6);
scene.add(windowLight);

function applyAmbientLevel(level) {
  // 0 = completely off (pure gallery spotlight only!), 1 = soft museum dusk
  const v = Math.max(0, Math.min(1, level));
  hemiLight.intensity = v * 0.45;
  windowLight.intensity = v * 0.62;
  scene.environmentIntensity = 0.08 + v * 0.52;
  const gVal = Math.round(18 + v * 175);
  daylightGlassMat.color.setRGB((gVal * 0.88) / 255, (gVal * 0.95) / 255, Math.min(255, gVal * 1.04) / 255);
}
applyAmbientLevel(0.06);

// Primary warm museum gallery SpotLight — dramatic, crisp coiled-spring shadows onto dark concrete wall & floor!
const keySpot = new THREE.SpotLight('#ffdfb0', 76, 15, Math.PI * 0.31, 0.42, 1.4);
keySpot.position.set(1.25, CEIL_Y - 0.18, 1.45);
keySpot.target.position.set(-0.20, 1.18, -0.25);
keySpot.castShadow = true;
keySpot.shadow.mapSize.set(2048, 2048);
keySpot.shadow.camera.near = 0.5;
keySpot.shadow.camera.far = 10.0;
keySpot.shadow.bias = -0.0002;
keySpot.shadow.normalBias = 0.005;
scene.add(keySpot);
scene.add(keySpot.target);

// Overhead warm ceiling spot (activated strongly in Horizontal 2.30m "Cielo" mode!)
const overheadSpot = new THREE.SpotLight('#ffe3b8', 10, 11, Math.PI * 0.38, 0.50, 1.4);
overheadSpot.position.set(0.0, CEIL_Y - 0.15, 0.12);
overheadSpot.target.position.set(0, 0, 0);
overheadSpot.castShadow = true;
overheadSpot.shadow.mapSize.set(2048, 2048);
overheadSpot.shadow.camera.near = 0.4;
overheadSpot.shadow.camera.far = 7.0;
overheadSpot.shadow.bias = -0.0002;
scene.add(overheadSpot);
scene.add(overheadSpot.target);

// ==================== 3D BONNELL MATTRESS SCULPTURE ====================

const mattressGroup = new THREE.Group();
mattressGroup.position.copy(state.targetPos);
scene.add(mattressGroup);

const steelMat = new THREE.MeshStandardMaterial({
  color: '#8f8b84',
  roughness: 0.34,
  metalness: 0.88,
});

const darkSteelMat = new THREE.MeshStandardMaterial({
  color: '#63605b',
  roughness: 0.38,
  metalness: 0.86,
});

const copperMat = new THREE.MeshStandardMaterial({
  color: '#cf7c37',
  roughness: 0.28,
  metalness: 0.9,
});

// 1. Rounded Rectangular Steel Border Frames (Front +Z and Back -Z perimeter rods)
function buildBorderFrame(zOffset) {
  const hw = MAT_W * 0.5;
  const hh = MAT_H * 0.5;
  const r = 0.048;
  const pts = [];
  const segs = 10;
  const corners = [
    { cx: hw - r, cy: hh - r, a0: 0, a1: Math.PI * 0.5 },
    { cx: -hw + r, cy: hh - r, a0: Math.PI * 0.5, a1: Math.PI },
    { cx: -hw + r, cy: -hh + r, a0: Math.PI, a1: Math.PI * 1.5 },
    { cx: hw - r, cy: -hh + r, a0: Math.PI * 1.5, a1: Math.PI * 2 },
  ];
  for (const c of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = c.a0 + (i / segs) * (c.a1 - c.a0);
      pts.push(new THREE.Vector3(c.cx + Math.cos(a) * r, c.cy + Math.sin(a) * r, zOffset));
    }
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const geom = new THREE.TubeGeometry(curve, 120, 0.0046, 10, true);
  const mesh = new THREE.Mesh(geom, steelMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

mattressGroup.add(buildBorderFrame(MAT_D * 0.5));
mattressGroup.add(buildBorderFrame(-MAT_D * 0.5));

// 2. True 3D Biconical Hourglass Bonnell Coil Geometry (Instanced 10 x 20 = 200 real springs!)
function buildBonnellCoilGeometry() {
  const pts = [];
  const turns = 5.0;
  const steps = 64;
  const halfD = MAT_D * 0.49;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0..1 from back (-Z) to front (+Z)
    const u = t * 2 - 1; // -1..+1
    // Authentic hourglass Bonnell profile for 11x22 grid: 76mm rings at ends, 38mm waist
    const radius = 0.019 + 0.019 * (u * u);
    const angle = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      u * halfD
    ));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 72, 0.00145, 5, false);
}

const coilGeom = buildBonnellCoilGeometry();
const coilInstances = new THREE.InstancedMesh(coilGeom, darkSteelMat, COLS * ROWS);
coilInstances.castShadow = true;
coilInstances.receiveShadow = true;

const dummy = new THREE.Object3D();
let ci = 0;
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const p = coilToLocalPos(c, r);
    dummy.position.set(p.x, p.y, 0);
    dummy.rotation.set(0, 0, ((r + c) % 2) * 0.4);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coilInstances.setMatrixAt(ci++, dummy.matrix);
  }
}
coilInstances.instanceMatrix.needsUpdate = true;
mattressGroup.add(coilInstances);

// 3. Horizontal Helical Connecting Wires (Front & Back rows)
function buildHelicalWireGeometry(length) {
  const pts = [];
  const turns = 42;
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = (t - 0.5) * length;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(x, Math.cos(a) * 0.0055, Math.sin(a) * 0.0055));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 150, 0.0009, 4, false);
}

const helicalGeom = buildHelicalWireGeometry(MAT_W - 0.04);
const helicalInstances = new THREE.InstancedMesh(helicalGeom, steelMat, (ROWS - 1) * 2);
helicalInstances.castShadow = true;
let hi = 0;
for (let r = 0; r < ROWS - 1; r++) {
  const p0 = coilToLocalPos(0, r);
  const p1 = coilToLocalPos(0, r + 1);
  const midY = (p0.y + p1.y) * 0.5;
  for (const side of [-1, 1]) {
    dummy.position.set(0, midY, side * (MAT_D * 0.5));
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    helicalInstances.setMatrixAt(hi++, dummy.matrix);
  }
}
helicalInstances.instanceMatrix.needsUpdate = true;
mattressGroup.add(helicalInstances);

// 4. Slim Matte-Black 4-Knob Control Box mounted on the Bottom Steel Border Rod
const controlBoxGroup = new THREE.Group();
controlBoxGroup.position.set(0, -MAT_H * 0.5 - 0.032, 0.0);
mattressGroup.add(controlBoxGroup);

const boxBody = new THREE.Mesh(
  new THREE.BoxGeometry(0.185, 0.062, 0.088),
  new THREE.MeshStandardMaterial({ color: '#14171a', roughness: 0.42, metalness: 0.65 })
);
boxBody.castShadow = true;
boxBody.receiveShadow = true;
controlBoxGroup.add(boxBody);

// 4 knurled aluminum knobs on front (+Z) of control box
const knobMat = new THREE.MeshStandardMaterial({ color: '#262b31', roughness: 0.3, metalness: 0.8 });
const knobCapMat = new THREE.MeshStandardMaterial({ color: '#9ca3af', roughness: 0.25, metalness: 0.9 });
for (let k = 0; k < 4; k++) {
  const kx = -0.058 + k * 0.039;
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.016, 20), knobMat);
  knob.rotation.x = Math.PI * 0.5;
  knob.position.set(kx, -0.002, 0.050);
  controlBoxGroup.add(knob);

  const marker = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.008, 0.002), knobCapMat);
  marker.position.set(kx, 0.004, 0.0585);
  controlBoxGroup.add(marker);
}

// Tiny warm-amber LED on control box
const statusLedMat = new THREE.MeshBasicMaterial({ color: '#475569' });
const statusLed = new THREE.Mesh(new THREE.SphereGeometry(0.003, 10, 10), statusLedMat);
statusLed.position.set(0.075, 0.018, 0.045);
controlBoxGroup.add(statusLed);

// ==================== 32 AUTHENTIC FLAT MYLAR SPEAKERS + COPPER WIRES ====================

const mylarTex = createMylarDiaphragmTextures();
const speakersGroup = new THREE.Group();
const wiresGroup = new THREE.Group();
mattressGroup.add(speakersGroup);
mattressGroup.add(wiresGroup);

// Shared base geometries (unit radius = 0.018m for 36mm diameter; scaled to 50/36 when 50mm selected!)
const BASE_R = 0.018; // 36 mm exact diameter!
const rimGeom = new THREE.CylinderGeometry(BASE_R, BASE_R, 0.0052, 28);
rimGeom.rotateX(Math.PI * 0.5);

const diaphragmGeom = new THREE.CircleGeometry(BASE_R * 0.94, 28);
const magnetGeom = new THREE.CylinderGeometry(BASE_R * 0.48, BASE_R * 0.48, 0.005, 18);
magnetGeom.rotateX(Math.PI * 0.5);

const zipTieGeom = new THREE.BoxGeometry(0.0025, 0.008, 0.006);

const rimMat = new THREE.MeshStandardMaterial({
  color: '#cbd5e1',
  roughness: 0.28,
  metalness: 0.88,
});

const magnetMat = new THREE.MeshStandardMaterial({
  color: '#202428',
  roughness: 0.55,
  metalness: 0.7,
});

const zipMat = new THREE.MeshStandardMaterial({
  color: '#111316',
  roughness: 0.65,
});

let speakerMeshes = []; // { group, glowMat, baseZ }

function rebuildSpeakersAndWires() {
  // Clear previous speakers & wires
  while (speakersGroup.children.length > 0) {
    const ch = speakersGroup.children.pop();
    speakersGroup.remove(ch);
  }
  while (wiresGroup.children.length > 0) {
    const ch = wiresGroup.children.pop();
    if (ch.geometry) ch.geometry.dispose();
    wiresGroup.remove(ch);
  }
  speakerMeshes = [];

  const scaleFactor = state.speakerDiamMm / 36.0;

  for (let i = 0; i < state.speakers.length; i++) {
    const { col, row } = state.speakers[i];
    const pos = coilToLocalPos(col, row);

    const spk = new THREE.Group();
    spk.position.set(pos.x, pos.y, pos.z + 0.002);
    spk.scale.set(scaleFactor, scaleFactor, 1.0); // Keep 5mm coin-thin profile!

    // Outer metallic rim
    const rim = new THREE.Mesh(rimGeom, rimMat);
    rim.castShadow = true;
    rim.receiveShadow = true;
    spk.add(rim);

    // Front glossy ribbed translucent Mylar diaphragm (individual material so each speaker glows live!)
    const diagMat = new THREE.MeshPhysicalMaterial({
      map: mylarTex.map,
      bumpMap: mylarTex.bumpMap,
      bumpScale: 0.0025,
      roughness: 0.16,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      emissive: new THREE.Color('#ff8c2a'),
      emissiveIntensity: 0.0,
    });
    const diag = new THREE.Mesh(diaphragmGeom, diagMat);
    diag.position.z = 0.0028;
    spk.add(diag);

    // Rear magnet cap
    const mag = new THREE.Mesh(magnetGeom, magnetMat);
    mag.position.z = -0.0045;
    mag.castShadow = true;
    spk.add(mag);

    // Two tiny black micro zip-ties fastening speaker edge to steel coil
    const zt1 = new THREE.Mesh(zipTieGeom, zipMat);
    zt1.position.set(0, BASE_R * 0.96, -0.001);
    spk.add(zt1);
    const zt2 = new THREE.Mesh(zipTieGeom, zipMat);
    zt2.position.set(0, -BASE_R * 0.96, -0.001);
    spk.add(zt2);

    speakersGroup.add(spk);
    speakerMeshes.push({ group: spk, diagMat, baseZ: pos.z + 0.002 });

    // Fine twisted enameled copper wire routing cleanly down into the bottom control box!
    const bx = -0.068 + (i / (NUM_SPK - 1)) * 0.136;
    const by = -MAT_H * 0.5;
    const midY = (pos.y + by) * 0.5;
    const wireCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(pos.x, pos.y - BASE_R * scaleFactor * 0.85, pos.z - 0.003),
      new THREE.Vector3(pos.x * 0.96, midY + 0.05, pos.z - 0.012),
      new THREE.Vector3(pos.x * 0.55 + bx * 0.45, by + 0.14, pos.z - 0.018),
      new THREE.Vector3(bx, by + 0.01, 0.01),
    ]);
    const wireGeom = new THREE.TubeGeometry(wireCurve, 22, 0.00085, 4, false);
    const wireMesh = new THREE.Mesh(wireGeom, copperMat);
    wiresGroup.add(wireMesh);
  }

  updateSpecLine();
  syncPositionsToAudio();
}

// ==================== DYNAMIC SUSPENSION RIGGING CABLES ====================

const riggingGroup = new THREE.Group();
scene.add(riggingGroup);

const cableMat = new THREE.MeshStandardMaterial({
  color: '#aeb6bf',
  roughness: 0.35,
  metalness: 0.88,
});

// Pre-build 4 cable meshes + carabiner rings; updated every frame to stay locked to mattress corners!
const cableMeshes = [];
const shackleMeshes = [];
const unitCyl = new THREE.CylinderGeometry(0.0014, 0.0014, 1, 8);
const shackleGeom = new THREE.TorusGeometry(0.014, 0.0026, 8, 18);

for (let i = 0; i < 4; i++) {
  const cm = new THREE.Mesh(unitCyl, cableMat);
  cm.castShadow = true;
  riggingGroup.add(cm);
  cableMeshes.push(cm);

  const sm = new THREE.Mesh(shackleGeom, steelMat);
  riggingGroup.add(sm);
  shackleMeshes.push(sm);
}

// Local anchor coordinates on the steel border rod
const verticalAnchors = [
  new THREE.Vector3(-MAT_W * 0.5 + 0.09, MAT_H * 0.5, 0),
  new THREE.Vector3(MAT_W * 0.5 - 0.09, MAT_H * 0.5, 0),
];
const horizontalAnchors = [
  new THREE.Vector3(-MAT_W * 0.5 + 0.07, MAT_H * 0.5 - 0.08, 0),
  new THREE.Vector3(MAT_W * 0.5 - 0.07, MAT_H * 0.5 - 0.08, 0),
  new THREE.Vector3(-MAT_W * 0.5 + 0.07, -MAT_H * 0.5 + 0.08, 0),
  new THREE.Vector3(MAT_W * 0.5 - 0.07, -MAT_H * 0.5 + 0.08, 0),
];

const _tmpWorld = new THREE.Vector3();

function updateRiggingCables() {
  const anchors = state.orientation === 'vertical' ? verticalAnchors : horizontalAnchors;
  mattressGroup.updateMatrixWorld();

  for (let i = 0; i < 4; i++) {
    if (i < anchors.length) {
      cableMeshes[i].visible = true;
      shackleMeshes[i].visible = true;
      _tmpWorld.copy(anchors[i]).applyMatrix4(mattressGroup.matrixWorld);

      const len = Math.max(0.05, CEIL_Y - _tmpWorld.y);
      cableMeshes[i].scale.set(1, len, 1);
      cableMeshes[i].position.set(_tmpWorld.x, _tmpWorld.y + len * 0.5, _tmpWorld.z);

      shackleMeshes[i].position.set(_tmpWorld.x, _tmpWorld.y + 0.012, _tmpWorld.z);
    } else {
      cableMeshes[i].visible = false;
      shackleMeshes[i].visible = false;
    }
  }
}

// ==================== ORIENTATION & CAMERA PRESETS ====================

function setOrientation(orient, moveCamera = true, fromSync = false) {
  state.orientation = orient;
  dom.btnVert.classList.toggle('active', orient === 'vertical');
  dom.btnHoriz.classList.toggle('active', orient === 'horizontal');

  if (orient === 'vertical') {
    state.targetPos.set(0, 1.42, 0);
    state.targetQuat.identity();
    keySpot.intensity = 76;
    overheadSpot.intensity = 10;
    if (moveCamera) animateCameraTo('photo');
  } else {
    // Horizontal "Cielo de Resortes" hovering FLAT with bottom speaker plane at exact 2,30 m!
    // Center Y = 2.30 + MAT_D/2 = 2.38 m so speakers hang cleanly at 2,30 m clear height.
    const qLayFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.5);
    const qSpinY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5);
    state.targetPos.set(0, HORIZ_CLEAR_Y + MAT_D * 0.5, 0);
    state.targetQuat.copy(qSpinY).multiply(qLayFlat);
    keySpot.intensity = 22;
    overheadSpot.intensity = 80;
    if (moveCamera) animateCameraTo('horiz_wide');
  }
  updateSpecLine();
  if (workletNode) {
    workletNode.port.postMessage({ type: 'orientation', value: orient });
  }
  if (!fromSync && syncBus) {
    syncBus.send('statePatch', { orientation: orient });
  }
}

function animateCameraTo(preset) {
  let pos, target;
  if (preset === 'photo') {
    // Exact three-quarter museum photo angle showing concrete wall + mattress + right concrete column & glass window!
    pos = new THREE.Vector3(-1.05, 1.54, 3.28);
    target = new THREE.Vector3(0.28, 1.35, -0.15);
  } else if (preset === 'horiz_wide') {
    pos = new THREE.Vector3(-0.35, 1.62, 3.85);
    target = new THREE.Vector3(0.15, 2.02, -0.10);
  } else if (preset === 'macro') {
    if (state.orientation === 'vertical') {
      pos = new THREE.Vector3(0.24, 1.52, 0.42);
      target = new THREE.Vector3(0.02, 1.48, 0.08);
    } else {
      pos = new THREE.Vector3(0.28, 1.94, 0.34);
      target = new THREE.Vector3(0.0, HORIZ_CLEAR_Y, 0.0);
    }
  } else if (preset === 'under') {
    if (state.orientation !== 'horizontal') {
      setOrientation('horizontal', false);
    }
    // Stand directly underneath the 2.30m horizontal spring sky at 1.65m eye height looking up!
    pos = new THREE.Vector3(0.05, 1.65, 0.42);
    target = new THREE.Vector3(0.0, HORIZ_CLEAR_Y + 0.04, -0.06);
  } else if (preset === 'back') {
    if (state.orientation === 'vertical') {
      pos = new THREE.Vector3(-1.65, 1.48, -1.05);
      target = new THREE.Vector3(0.0, 1.36, 0.0);
    } else {
      pos = new THREE.Vector3(-1.85, 2.88, 1.75);
      target = new THREE.Vector3(0.0, HORIZ_CLEAR_Y, 0.0);
    }
  }
  if (pos && target) {
    state.camLerp = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      endPos: pos,
      endTarget: target,
      t: 0,
    };
  }
}

function updateSpecLine() {
  const orientLabel = state.orientation === 'vertical'
    ? 'Vertical (Pantalla)'
    : `Horizontal (Cielo ${HORIZ_CLEAR_Y.toFixed(2).replace('.', ',')} m)`;
  const patMap = {
    quasi_grid: 'Grilla Orgánica',
    grid_4x8: 'Grilla 4×8',
    dither_grad: 'Dithering',
    dither_radial: 'Dithering Radial',
    dither_wave: 'Dithering Onda',
    random: 'Orgánico',
    custom: 'Trama Editada',
  };
  const patLabel = patMap[state.pattern] || state.pattern;
  dom.specLine.textContent = `Bonnell 0,90 × 1,88 m · 32× Mylar ${state.speakerDiamMm} mm · ${patLabel} · ${orientLabel}`;
}

// ==================== WALK MODE (FIRST-PERSON WASD + MOUSE LOOK) ====================

const keys = new Set();
let walkYaw = -0.58;
let walkPitch = -0.05;
let walkDragging = false;
let lastMouseX = 0;
let lastMouseY = 0;

function setNavMode(mode) {
  state.navMode = mode;
  dom.btnOrbit.classList.toggle('active', mode === 'orbit');
  dom.btnWalk.classList.toggle('active', mode === 'walk');
  dom.walkHint.classList.toggle('visible', mode === 'walk');

  if (mode === 'walk') {
    controls.enabled = false;
    state.camLerp = null;
    // Sync yaw/pitch from current camera look direction
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    walkYaw = Math.atan2(-dir.x, -dir.z);
    walkPitch = Math.asin(Math.max(-0.98, Math.min(0.98, dir.y)));
    // Put eye height comfortably at human 1.65m if far off
    if (camera.position.y < 0.8 || camera.position.y > 2.6) {
      camera.position.y = 1.65;
    }
  } else {
    controls.enabled = true;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    controls.target.copy(camera.position).addScaledVector(fwd, 1.8);
    controls.update();
  }
}

window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Escape' && state.navMode === 'walk') {
    setNavMode('orbit');
  }
  if (e.code === 'KeyH' && e.target.tagName !== 'INPUT') {
    document.body.classList.toggle('hud-hidden');
  }
});
document.getElementById('btnHideHud')?.addEventListener('click', () => document.body.classList.add('hud-hidden'));
document.getElementById('btnShowHud')?.addEventListener('click', () => document.body.classList.remove('hud-hidden'));
window.addEventListener('keyup', (e) => keys.delete(e.code));

dom.canvas.addEventListener('pointerdown', (e) => {
  if (state.navMode !== 'walk') return;
  walkDragging = true;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  dom.canvas.setPointerCapture(e.pointerId);
});

dom.canvas.addEventListener('pointermove', (e) => {
  if (state.navMode !== 'walk' || !walkDragging) return;
  const dx = e.clientX - lastMouseX;
  const dy = e.clientY - lastMouseY;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  walkYaw -= dx * 0.0042;
  walkPitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, walkPitch - dy * 0.0042));
});

dom.canvas.addEventListener('pointerup', () => {
  walkDragging = false;
});

function updateWalkMovement(dt) {
  if (state.navMode !== 'walk') return;

  const euler = new THREE.Euler(walkPitch, walkYaw, 0, 'YXZ');
  camera.quaternion.setFromEuler(euler);

  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1.45) * dt;
  const fwd = new THREE.Vector3(-Math.sin(walkYaw), 0, -Math.cos(walkYaw));
  const right = new THREE.Vector3(Math.cos(walkYaw), 0, -Math.sin(walkYaw));

  if (keys.has('KeyW') || keys.has('ArrowUp')) camera.position.addScaledVector(fwd, speed);
  if (keys.has('KeyS') || keys.has('ArrowDown')) camera.position.addScaledVector(fwd, -speed);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) camera.position.addScaledVector(right, -speed);
  if (keys.has('KeyD') || keys.has('ArrowRight')) camera.position.addScaledVector(right, speed);
  if (keys.has('KeyE')) camera.position.y += speed * 0.8;
  if (keys.has('KeyQ')) camera.position.y -= speed * 0.8;

  // Keep visitor inside gallery bounds
  camera.position.x = Math.max(-4.8, Math.min(4.6, camera.position.x));
  camera.position.z = Math.max(-4.6, Math.min(5.2, camera.position.z));
  camera.position.y = Math.max(0.45, Math.min(3.15, camera.position.y));
}

// ==================== LIVE 3D BINAURAL & GALLERY ACOUSTICS ENGINE ====================

let audioCtx = null;
let workletNode = null;
let idealColorGain = null;
let mylarColorGain = null;
let airLPF = null;
let directGainNode = null;
let springGainNode = null;
let roomSendNode = null;
let roomWetNode = null;
let masterGain = null;
let lastSpkSyncTime = 0;
let lastTelemSendTime = 0;

function createQuickVoiceBuffer() {
  const sr = 22050;
  const dur = 4.0;
  const len = Math.floor(sr * dur);
  const buf = new Float32Array(len);
  const vowels = [
    { f1: 730, f2: 1090, f3: 2440, f0: 138 },
    { f1: 530, f2: 1840, f3: 2480, f0: 155 },
    { f1: 270, f2: 2290, f3: 3010, f0: 165 },
    { f1: 570, f2: 840, f3: 2410, f0: 147 },
    { f1: 300, f2: 870, f3: 2240, f0: 130 },
  ];
  let phase = 0, r1y1 = 0, r1y2 = 0, r2y1 = 0, r2y2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const seg = (t / dur) * (vowels.length - 1);
    const idx = Math.min(vowels.length - 2, Math.floor(seg));
    const frac = seg - idx;
    const v0 = vowels[idx], v1 = vowels[idx + 1];
    const f1 = v0.f1 + (v1.f1 - v0.f1) * frac;
    const f2 = v0.f2 + (v1.f2 - v0.f2) * frac;
    const f0 = v0.f0 + (v1.f0 - v0.f0) * frac;
    phase = (phase + f0 / sr) % 1;
    const g = (2 * phase - 1) * (phase < 0.35 ? 1 : 0.25);
    const stepRes = (x, fc, bw, y1, y2) => {
      const r = Math.exp(-Math.PI * bw / sr);
      const y = (1 - r) * x + 2 * r * Math.cos(2 * Math.PI * fc / sr) * y1 - r * r * y2;
      return [y, y1];
    };
    const o1 = stepRes(g, f1, 80, r1y1, r1y2); r1y1 = o1[0]; r1y2 = o1[1];
    const o2 = stepRes(g, f2, 110, r2y1, r2y2); r2y1 = o2[0]; r2y2 = o2[1];
    const env = 0.3 + 0.7 * Math.pow(Math.sin(Math.PI * ((t * 1.4) % 1)), 0.45);
    buf[i] = Math.tanh((r1y1 + r2y1 * 0.85) * 2.2 * env);
  }
  return { buffer: buf, sampleRate: sr };
}

function createSpringIR(ctx) {
  // Tighter, sculptural metallic Bonnell spring decay (~0.80 s)
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.82);
  const ir = ctx.createBuffer(2, len, sr);
  const freqs = [310, 480, 740, 1180, 1850, 2760];
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let seed = ch === 0 ? 1117 : 2221;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0x100000000) * 2 - 1; };
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let m = 0;
      for (let k = 0; k < freqs.length; k++) {
        m += Math.sin(2 * Math.PI * freqs[k] * (1 + 0.12 * Math.exp(-t * 24)) * t + k) * 0.12;
      }
      d[i] = (rnd() * 0.20 * Math.exp(-t * 5.4) + m * Math.exp(-t * 4.0)) * Math.min(1, t / 0.004) * 0.62;
    }
  }
  return ir;
}

// Tighter Brutalist Concrete Gallery Room IR (~1.15 s RT60 — crisp architectural concrete space without muddy wash!)
function createBrutalistGalleryIR(ctx) {
  const sr = ctx.sampleRate;
  const dur = 1.25;
  const len = Math.floor(sr * dur);
  const ir = ctx.createBuffer(2, len, sr);

  // Early discrete concrete reflections (ms, amplitude L, amplitude R)
  const earlyTaps = [
    [9.2,  0.50, 0.38], // Concrete feature wall behind mattress
    [13.0, 0.38, 0.44], // Polished concrete floor bounce
    [18.5, 0.32, 0.30], // Concrete ceiling reflection
    [26.5, 0.25, 0.19], // Left wall bounce
    [34.0, 0.17, 0.24], // Right concrete column + glass corridor bounce
    [45.0, 0.16, 0.18],
  ];

  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let seed = ch === 0 ? 88211 : 99377;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0x100000000) * 2 - 1; };

    for (const [ms, gL, gR] of earlyTaps) {
      const idx = Math.floor((ms * 0.001) * sr);
      const amp = ch === 0 ? gL : gR;
      if (idx < len) d[idx] += amp * (rnd() > 0 ? 1 : -1) * 0.68;
    }

    // Controlled diffuse tail (4.6 decay -> crisp ~1.15s gallery RT60)
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.min(1, Math.max(0, (t - 0.009) / 0.022)) * Math.exp(-t * 4.65);
      const alpha = Math.max(0.08, 0.50 * Math.exp(-t * 1.4));
      const n = rnd();
      lp += alpha * (n - lp);
      d[i] += lp * env * 0.36;
    }
  }
  return ir;
}

const _spkWorldTmp = new THREE.Vector3();
const _normWorldTmp = new THREE.Vector3();
const _wxArr = new Float32Array(NUM_SPK);
const _wyArr = new Float32Array(NUM_SPK);
const _wzArr = new Float32Array(NUM_SPK);

function syncPositionsToAudio() {
  if (!workletNode) return;
  const xs = new Float32Array(NUM_SPK);
  const ys = new Float32Array(NUM_SPK);
  mattressGroup.updateMatrixWorld();

  // Compute world-space normal of the front speaker face (+Z in mattress local space)
  _normWorldTmp.set(0, 0, 1).applyQuaternion(mattressGroup.quaternion).normalize();

  for (let i = 0; i < NUM_SPK; i++) {
    const p = state.speakers[i] || { col: 5, row: 10 };
    xs[i] = p.col / (COLS - 1);
    ys[i] = p.row / (ROWS - 1);

    const localP = coilToLocalPos(p.col, p.row);
    _spkWorldTmp.set(localP.x, localP.y, localP.z + 0.004).applyMatrix4(mattressGroup.matrixWorld);
    _wxArr[i] = _spkWorldTmp.x;
    _wyArr[i] = _spkWorldTmp.y;
    _wzArr[i] = _spkWorldTmp.z;
  }

  workletNode.port.postMessage({ type: 'positions', x: xs, y: ys });
  workletNode.port.postMessage({
    type: 'speakers3D',
    wx: _wxArr,
    wy: _wyArr,
    wz: _wzArr,
    nx: _normWorldTmp.x,
    ny: _normWorldTmp.y,
    nz: _normWorldTmp.z,
  });
}

async function toggleAudio3D(forceState = null, fromSync = false) {
  const wantOn = forceState !== null ? forceState : !state.audioOn;
  if (wantOn && !audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    await audioCtx.audioWorklet.addModule(`./dsp-worklet.js?v=${Date.now()}`);
    workletNode = new AudioWorkletNode(audioCtx, 'mattress-32-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    workletNode.port.onmessage = (ev) => {
      if (ev.data.type === 'telemetry') {
        state.activity = ev.data.activity;
        // Mirror live 3D activity + scope back to the 2D Editor when linked!
        const tNow = performance.now();
        if (state.audioOn && syncBus && syncBus.hasPeer() && tNow - lastTelemSendTime > 45) {
          lastTelemSendTime = tNow;
          syncBus.send('telemetry3D', {
            activity: ev.data.activity,
            activeCount: ev.data.activeCount,
            peakActive: ev.data.peakActive,
            scope: ev.data.scope,
          });
        }
      }
    };

    // 1. Blendable Ideal vs. Physical Mylar 36mm acoustic coloration (synced with 2D mylarMix!)
    idealColorGain = audioCtx.createGain();
    mylarColorGain = audioCtx.createGain();
    const colorSum = audioCtx.createGain();

    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 360;
    const pk = audioCtx.createBiquadFilter();
    pk.type = 'peaking'; pk.frequency.value = 2350; pk.gain.value = 5.0; pk.Q.value = 1.15;

    // 2. Dynamic Distance Air-Absorption + Off-Axis Back-of-Mattress Low-Pass Filter
    airLPF = audioCtx.createBiquadFilter();
    airLPF.type = 'lowpass';
    airLPF.frequency.value = 7200;
    airLPF.Q.value = 0.65;

    // 3. Direct Path Gain (scales down strongly as you walk away!)
    directGainNode = audioCtx.createGain();
    directGainNode.gain.value = 1.0;

    // 4. Bonnell Mechanical Spring Reverb Bus (scales with synced springMix & distance)
    const springConv = audioCtx.createConvolver();
    springConv.buffer = createSpringIR(audioCtx);
    const springTone = audioCtx.createBiquadFilter();
    springTone.type = 'bandpass'; springTone.frequency.value = 1400; springTone.Q.value = 0.55;
    springGainNode = audioCtx.createGain();
    springGainNode.gain.value = 0.30;

    // 5. Brutalist Concrete Gallery Hall Reverb Bus (crisp ~1.15s concrete room!)
    roomSendNode = audioCtx.createGain();
    roomSendNode.gain.value = 0.85;
    const roomConv = audioCtx.createConvolver();
    roomConv.buffer = createBrutalistGalleryIR(audioCtx);
    const roomTone = audioCtx.createBiquadFilter();
    roomTone.type = 'lowpass'; roomTone.frequency.value = 4400;
    roomWetNode = audioCtx.createGain();
    roomWetNode.gain.value = 0.38;

    // Safety soft limiter -> Master
    const limiter = audioCtx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.09;

    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.0;

    // Routing graph
    workletNode.connect(idealColorGain);
    idealColorGain.connect(colorSum);
    workletNode.connect(hp);
    hp.connect(pk);
    pk.connect(mylarColorGain);
    mylarColorGain.connect(colorSum);

    // Direct + Air absorption
    colorSum.connect(airLPF);
    airLPF.connect(directGainNode);
    directGainNode.connect(limiter);

    // Bonnell Springs
    colorSum.connect(springConv);
    springConv.connect(springTone);
    springTone.connect(springGainNode);
    springGainNode.connect(limiter);

    // Concrete Gallery Room Reverb (fed pre-airLPF with distance-compensated send!)
    colorSum.connect(roomSendNode);
    roomSendNode.connect(roomConv);
    roomConv.connect(roomTone);
    roomTone.connect(roomWetNode);
    roomWetNode.connect(limiter);

    limiter.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    applyMylarBlend();
    syncPositionsToAudio();
    if (state.pendingWav) {
      workletNode.port.postMessage({
        type: 'wavData',
        buffer: state.pendingWav.buffer,
        sampleRate: state.pendingWav.sampleRate,
      });
    } else {
      const wav = createQuickVoiceBuffer();
      workletNode.port.postMessage({ type: 'wavData', buffer: wav.buffer, sampleRate: wav.sampleRate });
    }
    workletNode.port.postMessage({ type: 'params', params: state.dspParams });
    workletNode.port.postMessage({ type: 'mode', value: state.audioMode });
  }

  state.audioOn = wantOn;
  if (audioCtx) {
    if (state.audioOn && audioCtx.state === 'suspended') await audioCtx.resume();
    masterGain.gain.setTargetAtTime(state.audioOn ? state.masterLevel : 0.0, audioCtx.currentTime, 0.04);
  }
  dom.btnAudio3D.textContent = state.audioOn ? 'SILENCIAR 3D' : 'SONIDO 3D';
  dom.btnAudio3D.classList.toggle('on', state.audioOn);
  statusLedMat.color.set(state.audioOn ? '#ff9f43' : '#475569');

  // Notify 2D Editor of audio ownership so you never get double sound!
  if (!fromSync && syncBus) {
    syncBus.send('audioOwner', { owner: state.audioOn ? '3d' : 'none' });
  }
}

function applyMylarBlend() {
  if (!audioCtx || !idealColorGain || !mylarColorGain) return;
  const now = audioCtx.currentTime;
  idealColorGain.gain.setTargetAtTime(1.0 - state.mylarMix * 0.88, now, 0.03);
  mylarColorGain.gain.setTargetAtTime(state.mylarMix * 1.12, now, 0.03);
}

async function loadWavInto3D(file) {
  if (!file) return;
  if (!state.audioOn) await toggleAudio3D();
  try {
    const arr = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arr);
    const len = decoded.length;
    const mono = new Float32Array(len);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
    for (let i = 0; i < len; i++) mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
    state.pendingWav = { buffer: mono, sampleRate: decoded.sampleRate, name: file.name };
    workletNode.port.postMessage({ type: 'wavData', buffer: mono, sampleRate: decoded.sampleRate });
    state.audioMode = 'wav';
    workletNode.port.postMessage({ type: 'mode', value: 'wav' });
    document.querySelectorAll('[data-amode]').forEach((b) => b.classList.toggle('active', b.dataset.amode === 'wav'));
    if (dom.btnWav3D) dom.btnWav3D.textContent = `WAV: ${file.name.slice(0, 14)}`;
    syncBus.send('wavTransfer', { buffer: mono, sampleRate: decoded.sampleRate, name: file.name });
    syncBus.send('statePatch', { mode: 'wav' });
  } catch (err) {
    console.error('WAV decode error:', err);
  }
}

const _camRight = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _toCam = new THREE.Vector3();

function update3DListenerPosition(nowMs) {
  // Compute real 3D distance to the closest point on the mattress + center distance
  const centerDist = camera.position.distanceTo(mattressGroup.position);

  // Closest distance to any of the 32 speakers gives true near-field proximity feel!
  let minSpkDist = centerDist;
  for (let i = 0; i < NUM_SPK; i++) {
    const d = Math.hypot(
      camera.position.x - _wxArr[i],
      camera.position.y - _wyArr[i],
      camera.position.z - _wzArr[i]
    );
    if (d < minSpkDist) minSpkDist = d;
  }

  dom.telDist.textContent = `${minSpkDist.toFixed(2).replace('.', ',')} m`;
  dom.telEye.textContent = `${camera.position.y.toFixed(2).replace('.', ',')} m`;

  if (!workletNode || !state.audioOn) return;

  // Keep 3D world speaker coords fresh during Vertical <-> Horizontal animation!
  if (nowMs - lastSpkSyncTime > 50) {
    lastSpkSyncTime = nowMs;
    syncPositionsToAudio();
  }

  // Extract camera's real Right ear axis & Forward look vector in 3D world space!
  camera.updateMatrixWorld();
  _camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  _camFwd.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();

  workletNode.port.postMessage({
    type: 'listener3D',
    cx: camera.position.x,
    cy: camera.position.y,
    cz: camera.position.z,
    rx: _camRight.x,
    ry: _camRight.y,
    rz: _camRight.z,
    fx: _camFwd.x,
    fy: _camFwd.y,
    fz: _camFwd.z,
  });

  // Compute front/back orientation relative to speaker normal for off-axis air muffling
  _toCam.copy(camera.position).sub(mattressGroup.position).normalize();
  const cosFront = _toCam.dot(_normWorldTmp); // +1 = dead front, -1 = behind mattress
  const backMuffle = cosFront < 0 ? (1.0 + 0.45 * cosFront) : 1.0; // down to 0.55 behind mattress

  const now = audioCtx.currentTime;

  // 1. Air Absorption Low-Pass Filter: crisp 11 kHz at 0.15m -> 5.8 kHz at 1.5m -> 1.9 kHz at 5m!
  const airHz = Math.max(1500, Math.min(11500, (11800 / (1.0 + minSpkDist * 0.72)) * backMuffle));
  airLPF.frequency.setTargetAtTime(airHz, now, 0.04);

  // 2. Direct Gain rolloff (combined with worklet 1/(d+0.16)^1.38 creates genuine -20 dB gallery drop!)
  const directLvl = Math.min(1.35, 1.32 / (1.0 + minSpkDist * 0.34));
  directGainNode.gain.setTargetAtTime(directLvl, now, 0.04);

  // 3. Bonnell Spring Reverb (scales cleanly with 2D springMix slider & distance)
  const springLvl = (state.springMix * 0.95) / (1.0 + minSpkDist * 0.35);
  springGainNode.gain.setTargetAtTime(springLvl, now, 0.05);

  // 4. Concrete Museum Gallery Reverb (crisp ~1.15s decay — clear distance cue without long wash!)
  const roomComp = Math.min(3.8, 0.14 + Math.pow(minSpkDist, 1.20) * 0.65);
  roomSendNode.gain.setTargetAtTime(roomComp, now, 0.05);

  const roomWet = 0.44 / (1.0 + Math.max(0, centerDist - 1.5) * 0.20);
  roomWetNode.gain.setTargetAtTime(roomWet, now, 0.05);

  // Update live Direct vs Room cue in HUD if present
  if (dom.telRoom) {
    const roomPct = Math.round(Math.min(86, Math.max(6, (minSpkDist / (minSpkDist + 1.55)) * 100)));
    dom.telRoom.textContent = `${100 - roomPct}% dir / ${roomPct}% sala`;
  }
}

// ==================== REAL-TIME 2D <-> 3D SYNC BUS ====================

const syncBus = createSyncBus('3d', async (msg) => {
  if (msg.type === 'hello') {
    // Share current 3D state back if 2D just opened, and ask 2D for its richer audio patch
    syncBus.send('requestState');
    if (state.audioOn) syncBus.send('audioOwner', { owner: '3d' });
    return;
  }

  if (msg.type === 'requestState') {
    syncBus.send('statePatch', {
      orientation: state.orientation,
      pattern: state.pattern,
      speakers: state.speakers,
      mode: state.audioMode,
      params: state.dspParams,
    });
    if (state.audioOn) syncBus.send('audioOwner', { owner: '3d' });
    return;
  }

  if (msg.type === 'audioOwner') {
    if (msg.owner === '2d' && state.audioOn) {
      // 2D explicitly took audio playback -> silence 3D cleanly so there's zero double audio
      toggleAudio3D(false, true);
    }
    return;
  }

  if (msg.type === 'statePatch') {
    if (msg.orientation && msg.orientation !== state.orientation) {
      setOrientation(msg.orientation, true, true);
    }
    if (msg.speakers && Array.isArray(msg.speakers) && msg.speakers.length > 0) {
      state.pattern = msg.pattern || 'custom';
      state.speakers = msg.speakers.map((s) => ({
        col: Math.max(0, Math.min(COLS - 1, s.col)),
        row: Math.max(0, Math.min(ROWS - 1, s.row)),
      }));
      document.querySelectorAll('[data-pat]').forEach((b) => {
        b.classList.toggle('active', b.dataset.pat === state.pattern);
      });
      rebuildSpeakersAndWires();
    }
    if (msg.mode && msg.mode !== state.audioMode) {
      state.audioMode = msg.mode;
      document.querySelectorAll('[data-amode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.amode === state.audioMode);
      });
      if (workletNode) workletNode.port.postMessage({ type: 'mode', value: state.audioMode });
    }
    if (msg.params) {
      Object.assign(state.dspParams, msg.params);
      if (workletNode) workletNode.port.postMessage({ type: 'params', params: msg.params });
    }
    if (msg.acoustics) {
      if (msg.acoustics.mylarMix !== undefined) {
        state.mylarMix = msg.acoustics.mylarMix;
        applyMylarBlend();
      }
      if (msg.acoustics.springMix !== undefined) {
        state.springMix = msg.acoustics.springMix;
      }
      if (msg.acoustics.masterGain !== undefined) {
        state.masterLevel = Math.max(0, Math.min(1.2, msg.acoustics.masterGain * 1.15));
        if (audioCtx && masterGain && state.audioOn) {
          masterGain.gain.setTargetAtTime(state.masterLevel, audioCtx.currentTime, 0.03);
        }
      }
    }
    return;
  }

  if (msg.type === 'wavTransfer' && msg.buffer) {
    state.pendingWav = {
      buffer: msg.buffer,
      sampleRate: msg.sampleRate || 22050,
      name: msg.name || 'WAV 2D',
    };
    if (workletNode) {
      workletNode.port.postMessage({
        type: 'wavData',
        buffer: msg.buffer,
        sampleRate: state.pendingWav.sampleRate,
      });
    }
    if (dom.btnWav3D) dom.btnWav3D.textContent = `WAV: ${state.pendingWav.name.slice(0, 14)}`;
    return;
  }

  if (msg.type === 'midiEvent' && workletNode) {
    if (msg.kind === 'noteOn') {
      workletNode.port.postMessage({ type: 'midiNoteOn', note: msg.note, velocity: msg.velocity });
    } else if (msg.kind === 'noteOff') {
      workletNode.port.postMessage({ type: 'midiNoteOff', note: msg.note });
    } else if (msg.kind === 'triggerSpeaker') {
      workletNode.port.postMessage({ type: 'triggerSpeaker', index: msg.index, velocity: msg.velocity || 1.0 });
    }
  }
});

syncBus.onPeerChange((connected) => {
  if (!dom.syncBadge3D) return;
  if (connected) {
    dom.syncBadge3D.textContent = '🔗 Sync Editor 2D';
    dom.syncBadge3D.style.color = '#34d399';
    dom.syncBadge3D.style.borderColor = 'rgba(52, 211, 153, 0.6)';
  } else {
    dom.syncBadge3D.textContent = 'Sin Editor 2D';
    dom.syncBadge3D.style.color = 'var(--muted)';
    dom.syncBadge3D.style.borderColor = 'var(--border)';
  }
});

// ==================== UI BINDINGS ====================

dom.btnVert.addEventListener('click', () => setOrientation('vertical'));
dom.btnHoriz.addEventListener('click', () => setOrientation('horizontal'));

dom.btn36.addEventListener('click', () => {
  state.speakerDiamMm = 36;
  dom.btn36.classList.add('active');
  dom.btn50.classList.remove('active');
  rebuildSpeakersAndWires();
});
dom.btn50.addEventListener('click', () => {
  state.speakerDiamMm = 50;
  dom.btn50.classList.add('active');
  dom.btn36.classList.remove('active');
  rebuildSpeakersAndWires();
});

dom.btnOrbit.addEventListener('click', () => setNavMode('orbit'));
dom.btnWalk.addEventListener('click', () => setNavMode('walk'));
dom.btnAudio3D.addEventListener('click', () => toggleAudio3D());
const btnHideHud = document.getElementById('btnHideHud');
const btnShowHud = document.getElementById('btnShowHud');
function setHudHidden(hidden) {
  document.body.classList.toggle('hud-hidden', hidden);
}
if (btnHideHud) btnHideHud.addEventListener('click', () => setHudHidden(true));
if (btnShowHud) btnShowHud.addEventListener('click', () => setHudHidden(false));
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'h' && e.target.tagName !== 'INPUT') {
    setHudHidden(!document.body.classList.contains('hud-hidden'));
  }
});
if (dom.btnWav3D && dom.wavFile3D) {
  dom.btnWav3D.addEventListener('click', () => dom.wavFile3D.click());
  dom.wavFile3D.addEventListener('change', (ev) => {
    if (ev.target.files[0]) loadWavInto3D(ev.target.files[0]);
  });
}
window.addEventListener('dragover', (ev) => ev.preventDefault());
window.addEventListener('drop', (ev) => {
  ev.preventDefault();
  if (ev.dataTransfer.files && ev.dataTransfer.files[0]) {
    loadWavInto3D(ev.dataTransfer.files[0]);
  }
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-cam]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (state.navMode === 'walk') setNavMode('orbit');
    animateCameraTo(btn.dataset.cam);
  });
});

document.querySelectorAll('[data-pat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-pat]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.pattern = btn.dataset.pat;
    state.speakers = generatePattern(state.pattern);
    rebuildSpeakersAndWires();
    syncBus.send('statePatch', { pattern: state.pattern, speakers: state.speakers });
  });
});

document.querySelectorAll('[data-amode]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('[data-amode]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.audioMode = btn.dataset.amode;
    if (!state.audioOn) await toggleAudio3D();
    if (workletNode) workletNode.port.postMessage({ type: 'mode', value: state.audioMode });
    syncBus.send('statePatch', { mode: state.audioMode });
  });
});

dom.spotAngle.addEventListener('input', () => {
  const sx = parseFloat(dom.spotAngle.value);
  keySpot.position.x = sx;
  lampKey.position.x = sx;
  lampKey.lookAt(0, 1.4, 0);
});

if (dom.ambientLevel) {
  dom.ambientLevel.addEventListener('input', () => {
    applyAmbientLevel(parseFloat(dom.ambientLevel.value));
  });
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ==================== ANIMATION LOOP ====================

let prevTime = performance.now();
let idleClock = 0;

const _swayAxis = new THREE.Vector3(0, 0, 1);
const _swayQuat = new THREE.Quaternion();
const _baseQuat = new THREE.Quaternion();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - prevTime) * 0.001);
  prevTime = now;
  idleClock += dt;

  // Smoothly interpolate mattress position & quaternion (pure quaternion math — zero gimbal lock!)
  mattressGroup.position.lerp(state.targetPos, Math.min(1, dt * 5.5));
  _baseQuat.slerp(state.targetQuat, Math.min(1, dt * 5.5));

  // Subtle pendulum micro-sway composed cleanly via quaternion (never touches Euler .rotation!)
  _swayQuat.setFromAxisAngle(_swayAxis, Math.sin(idleClock * 0.65) * 0.004);
  mattressGroup.quaternion.copy(_swayQuat).multiply(_baseQuat);

  updateRiggingCables();

  // Smooth camera preset transition
  if (state.camLerp && state.navMode === 'orbit') {
    state.camLerp.t = Math.min(1, state.camLerp.t + dt * 1.9);
    const e = 1 - Math.pow(1 - state.camLerp.t, 3); // cubic ease-out
    camera.position.lerpVectors(state.camLerp.startPos, state.camLerp.endPos, e);
    controls.target.lerpVectors(state.camLerp.startTarget, state.camLerp.endTarget, e);
    if (state.camLerp.t >= 1) state.camLerp = null;
  }

  if (state.navMode === 'orbit') {
    controls.update();
  } else {
    updateWalkMovement(dt);
  }

  // Live speaker glow & micro-excursion when audio is active
  for (let i = 0; i < speakerMeshes.length; i++) {
    const act = state.audioOn ? Math.min(1, state.activity[i] || 0) : 0;
    const item = speakerMeshes[i];
    item.diagMat.emissiveIntensity = act * 1.35;
    item.group.position.z = item.baseZ + act * 0.0016;
  }

  update3DListenerPosition(now);
  renderer.render(scene, camera);
}

// ==================== BOOT ====================
state.speakers = generatePattern(state.pattern);
rebuildSpeakersAndWires();
updateRiggingCables();
syncBus.announce();
requestAnimationFrame(animate);
setTimeout(() => dom.loading.classList.add('hidden'), 220);

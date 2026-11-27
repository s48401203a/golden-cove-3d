import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createSkySystem } from './sky.js';
import { createBeachTerrain, beachHeight } from './terrain.js';
import { createCoastalOcean } from './ocean.js';
import { createCoastalProps } from './props.js';
import { createPostPipeline } from './post.js';

// ============================================================================
// Calibrated Linear HDR Time-of-Day Presets (Rich Color, Distinct Moods, Zero Whiteout)
// ============================================================================
const TIME_PRESETS = {
  golden: {
    azimuthDeg: 34.5,
    elevationDeg: 8.8,
    skyZenith: [0.045, 0.16, 0.44],
    skyMid: [0.28, 0.34, 0.46],
    skyHorizon: [0.86, 0.46, 0.21],
    skySunGlow: [1.10, 0.56, 0.22],
    sunDiskCol: [4.2, 2.45, 1.15],
    cloudLit: [1.08, 0.70, 0.43],
    cloudDark: [0.14, 0.14, 0.23],
    cloudCover: 0.62,
    sunLightColor: 0xffca8a,
    sunLightIntensity: 2.75,
    hemiSky: 0x7daae0,
    hemiGround: 0x6a5038,
    hemiIntensity: 0.65,
    oceanSun: [3.2, 1.85, 0.92],
    oceanAmbient: [0.20, 0.19, 0.28],
    oceanDeep: [0.005, 0.028, 0.052],
    oceanShallow: [0.032, 0.34, 0.36],
    oceanSSS: [0.038, 0.30, 0.27],
    rayTint: [1.0, 0.76, 0.42],
    rayIntensity: 1.05,
    exposure: 0.90,
    lanternIntensity: 0.85,
  },
  sunset: {
    azimuthDeg: 33,
    elevationDeg: 5.5,
    skyZenith: [0.032, 0.048, 0.19],
    skyMid: [0.42, 0.15, 0.28],
    skyHorizon: [1.05, 0.27, 0.10],
    skySunGlow: [1.28, 0.38, 0.12],
    sunDiskCol: [4.6, 1.55, 0.55],
    cloudLit: [1.12, 0.42, 0.24],
    cloudDark: [0.09, 0.065, 0.14],
    cloudCover: 0.68,
    sunLightColor: 0xff7e3d,
    sunLightIntensity: 2.15,
    hemiSky: 0x6d5692,
    hemiGround: 0x472a20,
    hemiIntensity: 0.52,
    oceanSun: [3.6, 1.35, 0.52],
    oceanAmbient: [0.18, 0.11, 0.22],
    oceanDeep: [0.004, 0.016, 0.038],
    oceanShallow: [0.028, 0.19, 0.24],
    oceanSSS: [0.045, 0.22, 0.18],
    rayTint: [1.05, 0.52, 0.24],
    rayIntensity: 1.25,
    exposure: 0.86,
    lanternIntensity: 2.0,
  },
  noon: {
    azimuthDeg: 40,
    elevationDeg: 42.0,
    skyZenith: [0.055, 0.28, 0.76],
    skyMid: [0.19, 0.48, 0.84],
    skyHorizon: [0.54, 0.76, 0.90],
    skySunGlow: [0.68, 0.66, 0.58],
    sunDiskCol: [3.8, 3.5, 3.0],
    cloudLit: [1.05, 1.04, 1.02],
    cloudDark: [0.34, 0.42, 0.54],
    cloudCover: 0.50,
    sunLightColor: 0xfff3de,
    sunLightIntensity: 2.85,
    hemiSky: 0x8cc6ff,
    hemiGround: 0x847056,
    hemiIntensity: 0.78,
    oceanSun: [2.2, 2.05, 1.85],
    oceanAmbient: [0.22, 0.28, 0.36],
    oceanDeep: [0.004, 0.025, 0.064],
    oceanShallow: [0.032, 0.44, 0.46],
    oceanSSS: [0.038, 0.42, 0.40],
    rayTint: [0.96, 0.93, 0.86],
    rayIntensity: 0.42,
    exposure: 0.80,
    lanternIntensity: 0.02,
  },
};

// ============================================================================
// Choreographed Camera Presets (Sun aligned with Sea Arch Keyhole & Palm Canopy!)
// ============================================================================
const CAMERA_PRESETS = {
  shoreline: {
    // Low shoreline angle: wet mirror sand foreground, sun piercing the Sea Arch keyhole!
    pos: new THREE.Vector3(-5.8, 2.25, -10.4),
    target: new THREE.Vector3(14.5, 4.6, 17.5),
  },
  rays: {
    // Clean composition: palm fronds frame upper-left/top with lacy gaps right across the low sun & sea arch
    pos: new THREE.Vector3(2.4, 2.35, -16.2),
    target: new THREE.Vector3(16.6, 5.2, 11.8),
  },
  pier: {
    pos: new THREE.Vector3(-19.5, 3.25, 0.8),
    target: new THREE.Vector3(-6.2, 1.25, 11.5),
  },
  aerial: {
    pos: new THREE.Vector3(-34.0, 21.5, -33.0),
    target: new THREE.Vector3(9.0, 1.8, 15.0),
  },
};

// ============================================================================
// Setup Renderer, Scene, Camera & Controls
// ============================================================================
const canvas = document.getElementById('scene-canvas');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
});
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.25, 14000);
camera.position.copy(CAMERA_PRESETS.shoreline.pos);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxDistance = 120;
controls.minDistance = 4;
controls.maxPolarAngle = Math.PI * 0.492;
controls.target.copy(CAMERA_PRESETS.shoreline.target);
controls.update();

const sunLight = new THREE.DirectionalLight(0xffca8a, 2.75);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 150;
sunLight.shadow.camera.left = -48;
sunLight.shadow.camera.right = 48;
sunLight.shadow.camera.top = 42;
sunLight.shadow.camera.bottom = -42;
sunLight.shadow.bias = -0.00055;
sunLight.shadow.normalBias = 0.03;
scene.add(sunLight);
scene.add(sunLight.target);

const hemiLight = new THREE.HemisphereLight(0x7daae0, 0x6a5038, 0.65);
scene.add(hemiLight);

// Build Core World Systems (props built before ocean so piling world coords feed ocean foam collars!)
const sky = createSkySystem(renderer);
scene.add(sky.dome);

const terrain = createBeachTerrain({
  skyUniforms: sky.uniforms,
  skyCube: sky.skyCube,
});
scene.add(terrain.mesh);

const props = createCoastalProps(scene, sky.uniforms);

const ocean = createCoastalOcean({
  renderer,
  skyUniforms: sky.uniforms,
  skyCube: sky.skyCube,
  terrainDataTex: terrain.dataTex,
  pilingCoords: props.pilingCoords,
});
scene.add(ocean.mesh);

const post = createPostPipeline(renderer);

// ============================================================================
// State & Synchronized Resize (3d-retina-resolution contract)
// ============================================================================
const state = {
  timePreset: 'golden',
  viewPreset: 'shoreline',
  azimuthDeg: TIME_PRESETS.golden.azimuthDeg,
  elevationDeg: TIME_PRESETS.golden.elevationDeg,
  rayIntensity: TIME_PRESETS.golden.rayIntensity,
  seaState: 0.9,
  renderScaleMode: 'auto',
  effectivePixelRatio: 1,
  simTime: 0,
  lastCubeRefresh: -10,
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

let camTransition = null;

function computeSunDir(azimuthDeg, elevationDeg, out = new THREE.Vector3()) {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

function updateSunDirection(refreshPMREM = false) {
  const dir = computeSunDir(state.azimuthDeg, state.elevationDeg);
  sky.uniforms.uSunDir.value.copy(dir);
  sunLight.position.copy(dir).multiplyScalar(68);
  sunLight.target.position.set(2, 0, 2);
  sunLight.target.updateMatrixWorld();
  if (refreshPMREM) {
    sky.updateCubeAndEnv(scene, true);
    state.lastCubeRefresh = state.simTime;
  }
}

function applyTimePreset(key) {
  const p = TIME_PRESETS[key];
  if (!p) return;
  state.timePreset = key;
  state.azimuthDeg = p.azimuthDeg;
  state.elevationDeg = p.elevationDeg;
  state.rayIntensity = p.rayIntensity;

  sky.uniforms.uSkyZenith.value.set(...p.skyZenith);
  sky.uniforms.uSkyMid.value.set(...p.skyMid);
  sky.uniforms.uSkyHorizon.value.set(...p.skyHorizon);
  sky.uniforms.uSkySunGlow.value.set(...p.skySunGlow);
  sky.uniforms.uSunDiskCol.value.set(...p.sunDiskCol);
  sky.uniforms.uCloudLit.value.set(...p.cloudLit);
  sky.uniforms.uCloudDark.value.set(...p.cloudDark);
  sky.uniforms.uCloudCover.value = p.cloudCover;

  sunLight.color.setHex(p.sunLightColor);
  sunLight.intensity = p.sunLightIntensity;
  hemiLight.color.setHex(p.hemiSky);
  hemiLight.groundColor.setHex(p.hemiGround);
  hemiLight.intensity = p.hemiIntensity;

  ocean.uniforms.uSunColor.value.set(...p.oceanSun);
  ocean.uniforms.uAmbient.value.set(...p.oceanAmbient);
  ocean.uniforms.uDeep.value.set(...p.oceanDeep);
  ocean.uniforms.uShallow.value.set(...p.oceanShallow);
  ocean.uniforms.uSSS.value.set(...p.oceanSSS);

  terrain.uniforms.uSunColor.value.set(...p.oceanSun);
  terrain.uniforms.uAmbient.value.set(...p.oceanAmbient);

  post.raysMat.uniforms.uRayTint.value.set(...p.rayTint);
  post.compositeMat.uniforms.uExposure.value = p.exposure;
  props.lanternLights.forEach((l) => (l.intensity = p.lanternIntensity));
  props.moteMat.uniforms.uColor.value.set(...p.rayTint).multiplyScalar(0.95);

  updateSunDirection(true);
  syncHudValues();
}

function applyCameraPreset(key, instant = false) {
  const vp = CAMERA_PRESETS[key];
  if (!vp) return;
  state.viewPreset = key;
  if (instant) {
    camTransition = null;
    camera.position.copy(vp.pos);
    controls.target.copy(vp.target);
    controls.update();
  } else {
    camTransition = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      endPos: vp.pos.clone(),
      endTarget: vp.target.clone(),
      t: 0,
      duration: 1.15,
    };
  }
  document.querySelectorAll('#camera-presets button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === key);
  });
}

function resize3D() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const ratio = state.renderScaleMode === '2' ? 2 : Math.min(window.devicePixelRatio || 1, 2);

  state.effectivePixelRatio = ratio;
  renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  const physW = renderer.domElement.width;
  const physH = renderer.domElement.height;
  post.resize(physW, physH);
  ocean.setSize(physW, physH);

  const resEl = document.getElementById('stat-res');
  if (resEl) {
    resEl.textContent = `${physW}×${physH} (${Math.round(ratio * 100)}%)`;
  }
}

const resizeObserver = new ResizeObserver(() => resize3D());
resizeObserver.observe(canvas.parentElement);

// ============================================================================
// HUD Bindings
// ============================================================================
const elSunElev = document.getElementById('ctrl-sun-elev');
const outSunElev = document.getElementById('out-sun-elev');
const elRays = document.getElementById('ctrl-rays');
const outRays = document.getElementById('out-rays');
const elSea = document.getElementById('ctrl-sea');
const outSea = document.getElementById('out-sea');
const elFps = document.getElementById('stat-fps');

function syncHudValues() {
  elSunElev.value = String(state.elevationDeg);
  outSunElev.textContent = `${Number(state.elevationDeg).toFixed(1)}°`;
  elRays.value = String(state.rayIntensity);
  outRays.textContent = Number(state.rayIntensity).toFixed(2);
  elSea.value = String(state.seaState);
  outSea.textContent = Number(state.seaState).toFixed(2);
  document.querySelectorAll('#time-presets button').forEach((b) => {
    b.classList.toggle('active', b.dataset.time === state.timePreset);
  });
  document.querySelectorAll('#scale-presets button').forEach((b) => {
    b.classList.toggle('active', b.dataset.scale === state.renderScaleMode);
  });
}

document.querySelectorAll('#time-presets button').forEach((btn) => {
  btn.addEventListener('click', () => applyTimePreset(btn.dataset.time));
});

document.querySelectorAll('#camera-presets button').forEach((btn) => {
  btn.addEventListener('click', () => applyCameraPreset(btn.dataset.view, false));
});

document.querySelectorAll('#scale-presets button').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.renderScaleMode = btn.dataset.scale;
    resize3D();
    syncHudValues();
  });
});

elSunElev.addEventListener('input', () => {
  state.elevationDeg = parseFloat(elSunElev.value);
  outSunElev.textContent = `${state.elevationDeg.toFixed(1)}°`;
  updateSunDirection(true);
});

elRays.addEventListener('input', () => {
  state.rayIntensity = parseFloat(elRays.value);
  outRays.textContent = state.rayIntensity.toFixed(2);
});

elSea.addEventListener('input', () => {
  state.seaState = parseFloat(elSea.value);
  outSea.textContent = state.seaState.toFixed(2);
  ocean.setSeaState(state.seaState);
});

const btnHud = document.getElementById('btn-hud');
function toggleHud() {
  const hidden = document.body.classList.toggle('hud-hidden');
  btnHud.textContent = hidden ? '显示面板 (H)' : '隐藏面板 (H)';
}
btnHud.addEventListener('click', toggleHud);

controls.addEventListener('start', () => {
  camTransition = null;
});

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'h' || e.key === 'H') toggleHud();
  if (e.key === '1') applyCameraPreset('shoreline');
  if (e.key === '2') applyCameraPreset('rays');
  if (e.key === '3') applyCameraPreset('pier');
  if (e.key === '4') applyCameraPreset('aerial');
});

// ============================================================================
// Initial Sync & Main Render Loop
// ============================================================================
applyTimePreset('golden');
resize3D();

let prevNow = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;

function tick(now) {
  const rawDt = (now - prevNow) / 1000;
  prevNow = now;
  const dt = state.reducedMotion ? 0 : Math.min(rawDt, 1 / 20);
  state.simTime += dt;

  if (camTransition) {
    camTransition.t += Math.min(rawDt, 1 / 20);
    const u = Math.min(1, camTransition.t / camTransition.duration);
    const ease = u * u * (3 - 2 * u);
    camera.position.lerpVectors(camTransition.startPos, camTransition.endPos, ease);
    controls.target.lerpVectors(camTransition.startTarget, camTransition.endTarget, ease);
    if (u >= 1) camTransition = null;
  }

  controls.update();

  const groundY = beachHeight(camera.position.x, camera.position.z);
  const waveY = ocean.waves.height(camera.position.x, camera.position.z);
  const minCamY = Math.max(groundY + 1.15, waveY + 1.25);
  if (camera.position.y < minCamY) {
    camera.position.y = minCamY;
  }

  sky.update(state.simTime, camera);
  terrain.update(state.simTime, state.seaState);
  ocean.update(dt, state.simTime, camera);
  props.update(state.simTime, state.effectivePixelRatio);

  if (state.simTime - state.lastCubeRefresh > 0.35) {
    sky.updateCubeAndEnv(scene, false);
    state.lastCubeRefresh = state.simTime;
  }

  ocean.renderReflection(scene, camera);

  post.render({
    scene,
    camera,
    sky,
    ocean,
    sunDir: sky.uniforms.uSunDir.value,
    rayIntensity: state.rayIntensity,
    time: state.simTime,
  });

  fpsAcc += rawDt;
  fpsFrames++;
  if (fpsAcc >= 0.5) {
    const fps = Math.round(fpsFrames / fpsAcc);
    if (elFps) elFps.textContent = `${fps} FPS`;
    fpsAcc = 0;
    fpsFrames = 0;
  }
}

renderer.setAnimationLoop(tick);

window.__BEACH = {
  setView(key) {
    applyCameraPreset(key, true);
  },
  setTime(key) {
    applyTimePreset(key);
  },
  setScale(mode) {
    state.renderScaleMode = mode;
    resize3D();
    syncHudValues();
  },
  setHudHidden(hidden) {
    document.body.classList.toggle('hud-hidden', hidden);
    btnHud.textContent = hidden ? '显示面板 (H)' : '隐藏面板 (H)';
  },
  getInfo() {
    const db = new THREE.Vector2();
    renderer.getDrawingBufferSize(db);
    return {
      timePreset: state.timePreset,
      viewPreset: state.viewPreset,
      cssSize: [canvas.clientWidth, canvas.clientHeight],
      drawingBuffer: [db.x, db.y],
      pixelRatio: state.effectivePixelRatio,
      elevationDeg: state.elevationDeg,
      rayIntensity: state.rayIntensity,
      seaState: state.seaState,
      sunDir: sky.uniforms.uSunDir.value.toArray(),
    };
  },
};

import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';

export const TERRAIN_SIZE = 280;
export const TERRAIN_HALF = TERRAIN_SIZE * 0.5;

function hash2(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x, y, octaves = 4) {
  let s = 0;
  let a = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    s += a * (vnoise(x * freq, y * freq) * 2 - 1);
    freq *= 2.03;
    a *= 0.5;
  }
  return s;
}

export function ridged2(x, y, octaves = 4) {
  let s = 0;
  let a = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(vnoise(x * freq, y * freq) * 2 - 1);
    s += a * n * n;
    freq *= 2.07;
    a *= 0.5;
  }
  return s;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function shoreZ(x) {
  return -1.4 + 0.0046 * x * x + 2.6 * Math.sin(x * 0.044) + 1.05 * Math.cos(x * 0.092);
}

export const TIDE_BOULDERS = [
  { x: 15.8, z: 4.8, r: 2.35, h: 1.55 },
  { x: 19.6, z: 9.2, r: 2.9, h: 2.2 },
  { x: 11.4, z: -0.6, r: 1.35, h: 0.78 },
  { x: 25.5, z: 1.6, r: 2.6, h: 1.9 },
  { x: -17.5, z: 6.2, r: 2.5, h: 1.65 },
  { x: -22.8, z: 2.4, r: 3.1, h: 2.15 },
  { x: -13.2, z: -1.8, r: 1.25, h: 0.65 },
  { x: 7.4, z: 9.4, r: 1.45, h: 0.85 },
];

export function sampleBeach(x, z) {
  const sz = shoreZ(x);
  const d = z - sz; // > 0 oceanward, < 0 landward

  let h = 0;
  if (d >= 0) {
    const shallow = -0.105 * d;
    const deepDrop = -0.26 * Math.max(0, d - 24);
    const bar = 0.26 * Math.exp(-Math.pow((d - 14) / 7.5, 2));
    h = Math.max(-24, shallow + deepDrop + bar);
  } else {
    const ad = -d;
    // Gentle wide intertidal wet-sand ramp (0..18m) transitioning to warm dunes inland
    const beachSlope = 0.095 * Math.min(ad, 18) + 0.062 * Math.max(0, ad - 18);
    const duneWave =
      smoothstep(11, 34, ad) *
      (2.2 + 2.4 * fbm2(x * 0.032 + 3.1, z * 0.032 - 1.7, 3));
    h = beachSlope + duneWave;
  }

  h += fbm2(x * 0.065, z * 0.065, 3) * 0.22 * (1 - 0.5 * smoothstep(0, 12, d));

  // --- Right sunward volcanic headland (+X, +Z) with craggy ridged terraces ---
  const rx = (x - 41.0) / 22.0;
  const rz = (z - 12.5) / 27.0;
  const rDist = Math.sqrt(rx * rx + rz * rz);
  let rightCliff = Math.max(0, 1 - rDist);
  rightCliff = Math.pow(rightCliff, 1.45) * 20.5;
  const cragR = 0.58 + 0.65 * ridged2(x * 0.075 + 1.4, z * 0.075 - 2.3, 4);
  rightCliff *= Math.max(0.22, cragR);
  if (rightCliff > 1.0) {
    // Natural stepped coastal cliff benches
    rightCliff = Math.floor(rightCliff * 0.45) * 0.38 + rightCliff * 0.82 + Math.sin(rightCliff * 1.4) * 0.28;
  }

  // --- Left cove headland (-X, +Z) with layered craggy ridge instead of smooth mound ---
  const lx = (x + 45.0) / 22.0;
  const lz = (z - 9.0) / 25.0;
  const lDist = Math.sqrt(lx * lx + lz * lz);
  let leftCliff = Math.max(0, 1 - lDist);
  leftCliff = Math.pow(leftCliff, 1.38) * 14.2;
  const cragL = 0.55 + 0.68 * ridged2(x * 0.082 - 5.1, z * 0.082 + 4.2, 4);
  leftCliff *= Math.max(0.24, cragL);
  if (leftCliff > 1.2) {
    leftCliff += Math.sin(leftCliff * 1.55) * 0.38;
  }

  // --- Distant off-shore basalt sea stack far outside the arch framing the horizon ---
  const sx = (x - 36.0) / 7.2;
  const sz2 = (z - 42.0) / 6.8;
  const sDist = Math.sqrt(sx * sx + sz2 * sz2);
  let seaStack = Math.max(0, 1 - sDist);
  seaStack = Math.pow(seaStack, 1.3) * 10.5 * (0.62 + 0.58 * ridged2(x * 0.14, z * 0.14, 3));

  const cliffTotal = Math.max(rightCliff, leftCliff, seaStack);
  h += cliffTotal;

  let rock = smoothstep(1.1, 3.8, cliffTotal);
  for (let i = 0; i < TIDE_BOULDERS.length; i++) {
    const b = TIDE_BOULDERS[i];
    const bd = Math.hypot(x - b.x, z - b.z);
    const bm = 1 - smoothstep(b.r * 0.55, b.r * 1.55, bd);
    if (bm > rock) rock = bm;
  }

  return { y: h, rock, dShore: d };
}

export function beachHeight(x, z) {
  return sampleBeach(x, z).y;
}

export function bakeTerrainDataTexture(size = 512) {
  const data = new Float32Array(size * size * 4);
  for (let iy = 0; iy < size; iy++) {
    const v = iy / (size - 1);
    const z = (v - 0.5) * TERRAIN_SIZE;
    for (let ix = 0; ix < size; ix++) {
      const u = ix / (size - 1);
      const x = (u - 0.5) * TERRAIN_SIZE;
      const s = sampleBeach(x, z);
      const idx = (iy * size + ix) * 4;
      data[idx] = s.y;
      data[idx + 1] = s.rock;
      data[idx + 2] = s.dShore;
      data[idx + 3] = 1.0;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ultra-realistic coastal beach terrain:
 *  - Warm golden-ivory quartz dry sand (never blows out to snow-white at noon)
 *  - Real wind-ripple + micro-grain fragment normal perturbation for raking sunlight
 *  - Broad, crisp mirror-reflective wet-sand swash zone reflecting golden/sunset sky & clouds
 *  - Craggy stratified volcanic basalt cliffs with micro-bump normals, crevices & coastal moss
 */
export function createBeachTerrain({ skyUniforms, skyCube }) {
  const segs = 256;
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const rockAttr = new Float32Array(pos.count);
  const shoreAttr = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const s = sampleBeach(x, z);
    pos.setY(i, s.y);
    rockAttr[i] = s.rock;
    shoreAttr[i] = s.dShore;
  }
  geo.setAttribute('aRock', new THREE.BufferAttribute(rockAttr, 1));
  geo.setAttribute('aShore', new THREE.BufferAttribute(shoreAttr, 1));
  geo.computeVertexNormals();

  const terrainUniforms = {
    ...skyUniforms,
    uSkyCube: { value: skyCube },
    uTime: { value: 0 },
    uSeaState: { value: 0.9 },
    uSunColor: { value: new THREE.Vector3(3.1, 2.05, 1.25) },
    uAmbient: { value: new THREE.Vector3(0.20, 0.22, 0.30) },
    uFogK: { value: 2.5e-4 },
  };

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aRock;
        attribute float aShore;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying float vRock;
        varying float vShore;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRock = aRock;
        vShore = aShore;
        vec4 wp4 = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = wp4.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${SKY_GLSL}
        uniform samplerCube uSkyCube;
        uniform float uTime;
        uniform float uSeaState;
        uniform vec3 uSunColor;
        uniform vec3 uAmbient;
        uniform float uFogK;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying float vRock;
        varying float vShore;

        float causticPattern(vec2 p, float t) {
          vec2 a = p * 0.55 + vec2(t * 0.35, -t * 0.28);
          vec2 b = p * 0.82 + vec2(-t * 0.24, t * 0.42);
          float n1 = abs(sin(a.x + sin(a.y * 1.4 + t * 0.7)) * cos(a.y + cos(a.x * 1.3 - t * 0.6)));
          float n2 = abs(sin(b.x * 1.1 - cos(b.y * 1.2 + t * 0.5)) * cos(b.y * 1.2 + sin(b.x * 1.4)));
          return pow(clamp(1.0 - min(n1, n2), 0.0, 1.0), 4.5);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 wp = vWorldPos;
        vec3 wn = normalize(vWorldNorm);
        float slope = 1.0 - clamp(wn.y, 0.0, 1.0);

        float nMacro = skyFbm(wp.xz * 0.08);
        float nFine = skyFbm(wp.xz * 1.15);
        float nGrain = skyNoise(wp.xz * 16.0);
        float ripple = sin(wp.z * 6.8 + sin(wp.x * 0.75) * 2.4 + nFine * 3.4) * 0.5 + 0.5;

        // Broad dynamic wet-sand swash band (~3m up the gentle beach slope)
        float swashOsc = sin(uTime * 0.92 + wp.x * 0.11 + nMacro * 2.2) * 0.22 * uSeaState;
        float wetHeight = 0.82 + 0.38 * uSeaState + swashOsc * 0.35;
        float wetness = 1.0 - smoothstep(wetHeight - 0.55, wetHeight + 0.68, wp.y);
        float submerged = 1.0 - smoothstep(-0.35, 0.08, wp.y);

        // Calibrated warm golden-ivory dry sand (stays warm & textured even under bright noon sun)
        vec3 drySand = mix(vec3(0.39, 0.30, 0.19), vec3(0.50, 0.39, 0.26), nMacro * 0.65 + ripple * 0.35);
        drySand *= 0.90 + 0.14 * nFine + 0.06 * nGrain;
        // Damp wet-sand swash border darkens noticeably (physically realistic water-film absorption)
        vec3 wetSand = drySand * vec3(0.30, 0.28, 0.25);
        vec3 sandCol = mix(drySand, wetSand, pow(wetness, 0.92));

        // Animated seabed caustics on submerged shallow sand
        float caust = causticPattern(wp.xz, uTime) * submerged * smoothstep(-3.6, -0.08, wp.y);
        sandCol += vec3(0.28, 0.56, 0.52) * caust * max(uSunDir.y, 0.10) * 1.35;

        // Craggy stratified volcanic basalt cliff rock (domain-warped, zero smooth zebra bands)
        float warp = skyFbm(wp.xz * 0.18 + wp.y * 0.12);
        float strata = skyFbm(vec2(wp.x * 0.18 + warp * 1.8, wp.y * 0.95 + warp * 1.4));
        float crack = skyFbm(wp.xz * 0.72 + wp.y * 0.55);
        vec3 rockDry = mix(vec3(0.08, 0.075, 0.078), vec3(0.21, 0.18, 0.155), strata * 0.68 + crack * 0.32);
        rockDry *= 0.78 + 0.44 * smoothstep(0.25, 0.78, crack); // crevice AO
        vec3 rockWet = rockDry * vec3(0.32, 0.35, 0.38);
        float rockWetness = 1.0 - smoothstep(0.65, 1.95, wp.y);
        vec3 rockCol = mix(rockDry, rockWet, rockWetness);

        // Coastal scrub moss/grass on high gentle cliff ledges
        float cliffGrass = smoothstep(3.8, 7.6, wp.y) * smoothstep(0.42, 0.14, slope) * smoothstep(0.32, 0.68, nMacro);
        vec3 mossCol = mix(vec3(0.08, 0.14, 0.06), vec3(0.18, 0.22, 0.09), nFine);
        rockCol = mix(rockCol, mossCol, cliffGrass * 0.88);

        float rockMix = clamp(max(vRock, smoothstep(0.26, 0.54, slope)), 0.0, 1.0);
        vec3 baseAlbedo = mix(sandCol, rockCol, rockMix);

        // Warm dry dune soil under coastal grass inland
        float dunePatch = smoothstep(-13.0, -26.0, vShore) * smoothstep(0.40, 0.72, nMacro) * (1.0 - rockMix);
        baseAlbedo = mix(baseAlbedo, vec3(0.21, 0.20, 0.12), dunePatch * 0.45);

        diffuseColor.rgb = baseAlbedo;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Procedural raking micro-normals for beach sand wind-ripples & volcanic cliff crags
        float rMacroN = skyFbm(vWorldPos.xz * 0.08);
        float rSwashN = 0.82 + 0.38 * uSeaState + sin(uTime * 0.92 + vWorldPos.x * 0.11 + rMacroN * 2.2) * 0.08;
        float rWetN = 1.0 - smoothstep(rSwashN - 0.55, rSwashN + 0.68, vWorldPos.y);
        float rRockN = clamp(max(vRock, smoothstep(0.26, 0.54, 1.0 - clamp(normalize(vWorldNorm).y, 0.0, 1.0))), 0.0, 1.0);

        float sandH = sin(vWorldPos.z * 6.8 + sin(vWorldPos.x * 0.75) * 2.4 + skyFbm(vWorldPos.xz * 1.15) * 3.4) * 0.032
                    + skyNoise(vWorldPos.xz * 11.0) * 0.018;
        float rockH = skyFbm(vWorldPos.xz * 0.85 + vWorldPos.y * 0.75) * 0.28
                    + skyNoise(vWorldPos.xz * 3.2 + vWorldPos.y * 2.4) * 0.09;
        float hBump = mix(sandH * (1.0 - rWetN * 0.85), rockH, rRockN);

        vec3 dPdxT = dFdx(vWorldPos);
        vec3 dPdyT = dFdy(vWorldPos);
        float dHdx = dFdx(hBump);
        float dHdy = dFdy(hBump);
        vec3 surfGrad = dPdxT * dHdx + dPdyT * dHdy;
        float distFadeN = smoothstep(115.0, 14.0, length(cameraPosition - vWorldPos));
        vec3 bumpView = (viewMatrix * vec4(surfGrad, 0.0)).xyz;
        normal = normalize(normal - bumpView * (2.6 * distFadeN));`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rMacro = skyFbm(vWorldPos.xz * 0.08);
        float rSwash = 0.82 + 0.38 * uSeaState + sin(uTime * 0.92 + vWorldPos.x * 0.11 + rMacro * 2.2) * 0.08;
        float rWet = 1.0 - smoothstep(rSwash - 0.55, rSwash + 0.68, vWorldPos.y);
        float rRock = clamp(max(vRock, smoothstep(0.26, 0.54, 1.0 - clamp(normalize(vWorldNorm).y, 0.0, 1.0))), 0.0, 1.0);
        // Wet sand mirror roughness drops to 0.065; dry sand stays natural matte 0.90
        float sandRough = mix(0.90, 0.065, pow(rWet, 1.1));
        float rockRough = mix(0.86, 0.20, 1.0 - smoothstep(0.65, 1.9, vWorldPos.y));
        roughnessFactor = mix(sandRough, rockRough, rRock);`
      )
      .replace(
        '#include <dithering_fragment>',
        `// Crisp wet-sand mirror sky reflection + subtle quartz sand sparkles + coherent horizon haze
        vec3 Vw = normalize(cameraPosition - vWorldPos);
        vec3 Nw = normalize(vWorldNorm);
        float rockM = clamp(max(vRock, smoothstep(0.26, 0.54, 1.0 - clamp(Nw.y, 0.0, 1.0))), 0.0, 1.0);
        float wMacro = skyFbm(vWorldPos.xz * 0.08);
        float wH = 0.82 + 0.38 * uSeaState + sin(uTime * 0.92 + vWorldPos.x * 0.11 + wMacro * 2.2) * 0.08;
        float wetF = (1.0 - smoothstep(wH - 0.55, wH + 0.68, vWorldPos.y)) * (1.0 - rockM) * smoothstep(-0.18, 0.04, vWorldPos.y);

        // Subtle water-film sheen ripple on wet sand
        float filmRip = (skyNoise(vWorldPos.xz * 3.8 + vec2(0.0, uTime * 0.15)) - 0.5) * 0.022;
        vec3 Nwet = normalize(Nw + vec3(filmRip, 0.0, filmRip));
        vec3 Rw = reflect(-Vw, Nwet);
        Rw.y = abs(Rw.y) + 0.004;
        float Fw = 0.04 + 0.96 * pow(clamp(1.0 - max(dot(Nwet, Vw), 0.0), 0.0, 1.0), 4.2);
        vec3 wetSky = textureCube(uSkyCube, Rw).rgb;
        float wetSpec = pow(max(dot(Rw, uSunDir), 0.0), 260.0) * 3.2 + pow(max(dot(Rw, uSunDir), 0.0), 28.0) * 0.28;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, wetSky * 0.94, wetF * Fw * 0.90);
        gl_FragColor.rgb += uSunColor * wetSpec * wetF * 0.42;

        // Subtle sunlit quartz sand sparkles
        float qHash = skyHash(floor(vWorldPos.xz * 28.0));
        float sparkle = smoothstep(0.986, 1.0, qHash) * max(dot(Nw, uSunDir), 0.0) * (1.0 - wetF) * (1.0 - rockM);
        gl_FragColor.rgb += uSunColor * sparkle * 0.55 * smoothstep(38.0, 3.0, length(cameraPosition - vWorldPos));

        // Seamless aerial perspective into SKY_GLSL horizon haze
        float distW = length(cameraPosition - vWorldPos);
        float fogAmt = pow(clamp(1.0 - exp(-distW * uFogK), 0.0, 1.0), 1.55);
        vec3 hzCol = oceanHaze(normalize(vec3(-Vw.x, 0.02, -Vw.z)));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, hzCol, fogAmt);
        #include <dithering_fragment>`
      );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.layers.enable(1);

  const dataTex = bakeTerrainDataTexture(512);

  return {
    mesh,
    dataTex,
    uniforms: terrainUniforms,
    update(time, seaState) {
      terrainUniforms.uTime.value = time;
      terrainUniforms.uSeaState.value = seaState;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      dataTex.dispose();
    },
  };
}

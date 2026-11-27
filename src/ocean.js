import * as THREE from 'three';
import {
  WAVE_SPECTRUM,
  createWaves,
  bakeOceanDetail,
  createOceanGeometry,
  createPlanarReflection,
} from './lib/ocean.mjs';
import { SKY_GLSL } from './sky.js';
import { TERRAIN_SIZE } from './terrain.js';

const MAX_PILINGS = 16;

/**
 * Coastal Ultra-Realistic Ocean (built on MengTo's approved ocean.mjs):
 *  - Per-pixel analytic Gerstner normals + pixel-footprint wave fade
 *  - Beer-Lambert shallow emerald/turquoise water + seabed caustics
 *  - Multi-scale lacy shoreline swash foam (no harsh binary blotches)
 *  - Circular wave/foam collars around submerged pier pilings & tide rocks
 */
export function createCoastalOcean({ renderer, skyUniforms, skyCube, terrainDataTex, pilingCoords = [] }) {
  const coastalSpectrum = WAVE_SPECTRUM.map(([L, A, deg, Q]) => [L, A * 0.70, deg, Q * 0.80]);
  const waves = createWaves({ direction: Math.PI + 0.18, spectrum: coastalSpectrum });
  waves.setSeaState(0.9);

  const detailTexture = bakeOceanDetail(THREE, renderer, { size: 512 });
  const geometry = createOceanGeometry(THREE, { rings: 200, segments: 360 });
  const reflection = createPlanarReflection(THREE, renderer, {
    layer: 1,
    clipBias: -0.05,
    resolutionScale: 0.5,
  });

  const vec4s = (fn) => waves.list.map((w) => new THREE.Vector4(...fn(w)));

  const pilingsArr = [];
  for (let i = 0; i < MAX_PILINGS; i++) {
    const p = pilingCoords[i];
    pilingsArr.push(p ? new THREE.Vector2(p.x, p.z) : new THREE.Vector2(9999, 9999));
  }

  const uniforms = {
    ...skyUniforms,
    uWaveDir: { value: vec4s((w) => [w.dx, w.dz, w.k, w.A]) },
    uWaveQ: { value: vec4s((w) => [w.QA, w.L, 0, 0]) },
    uWavePhase: { value: waves.uPhase },
    uAmp: { value: waves.amplitude },
    uSteep: { value: waves.steepness },
    uGridCenter: { value: new THREE.Vector3() },
    uDetail: { value: detailTexture },
    uDetOffA: { value: new THREE.Vector2() },
    uDetOffB: { value: new THREE.Vector2() },
    uFoamOff: { value: new THREE.Vector2() },
    uFoamOff2: { value: new THREE.Vector2() },
    uSkyCube: { value: skyCube },
    uRefl: { value: reflection.texture },
    uReflMat: { value: reflection.matrix },
    uTerrain: { value: terrainDataTex },
    uTerrainSize: { value: TERRAIN_SIZE },
    uPilings: { value: pilingsArr },
    uSunColor: { value: new THREE.Vector3(3.1, 1.85, 0.92) },
    uAmbient: { value: new THREE.Vector3(0.20, 0.20, 0.28) },
    uDeep: { value: new THREE.Vector3(0.005, 0.028, 0.052) },
    uShallow: { value: new THREE.Vector3(0.032, 0.33, 0.35) },
    uSSS: { value: new THREE.Vector3(0.036, 0.30, 0.27) },
    uFoamCol: { value: new THREE.Vector3(0.92, 0.90, 0.86) },
    uTime: { value: 0 },
    uFogK: { value: 2.5e-4 },
  };

  const NW = waves.count;
  const gerstnerGLSL = /* glsl */ `
    #define NW ${NW}
    uniform vec4 uWaveDir[NW];
    uniform vec4 uWaveQ[NW];
    uniform float uWavePhase[NW];
    uniform float uAmp, uSteep;

    vec3 gerstner(vec2 p, float footprint, float damp, out vec3 dPdx, out vec3 dPdz, out float crest) {
      vec3 d = vec3(0.0);
      dPdx = vec3(1.0, 0.0, 0.0);
      dPdz = vec3(0.0, 0.0, 1.0);
      crest = 0.0;
      for (int i = 0; i < NW; i++) {
        vec4 w = uWaveDir[i];
        float L = uWaveQ[i].y;
        float fade = (1.0 - smoothstep(L * 0.18, L * 0.5, footprint)) * damp;
        if (fade <= 0.0) continue;
        float A = w.w * fade * uAmp;
        float QA = uWaveQ[i].x * fade * uSteep;
        float th = w.z * dot(w.xy, p) + uWavePhase[i];
        float s = sin(th), c = cos(th);
        d.y += A * s;
        d.x += QA * w.x * c;
        d.z += QA * w.y * c;
        float kA = w.z * A, kQA = w.z * QA;
        dPdx.x -= kQA * w.x * w.x * s;
        dPdx.y += kA * w.x * c;
        dPdx.z -= kQA * w.x * w.y * s;
        dPdz.x -= kQA * w.x * w.y * s;
        dPdz.y += kA * w.y * c;
        dPdz.z -= kQA * w.y * w.y * s;
        crest += kQA * s;
      }
      return d;
    }
  `;

  const terrainLookupGLSL = /* glsl */ `
    uniform sampler2D uTerrain;
    uniform float uTerrainSize;
    vec4 sampleTerrainData(vec2 xz) {
      vec2 uv = xz / uTerrainSize + 0.5;
      float inBounds = step(0.005, uv.x) * step(uv.x, 0.995) * step(0.005, uv.y) * step(uv.y, 0.995);
      vec4 t = texture2D(uTerrain, clamp(uv, 0.005, 0.995));
      return mix(vec4(-24.0, 0.0, 140.0, 1.0), t, inBounds);
    }
  `;

  const vertexShader =
    gerstnerGLSL +
    terrainLookupGLSL +
    /* glsl */ `
    uniform vec3 uGridCenter;
    uniform float uTime;
    varying vec3 vWorld;
    varying vec2 vBase;
    varying float vHeight;

    void main() {
      vec3 p = position + vec3(uGridCenter.x, 0.0, uGridCenter.z);
      float r = length(position.xz);
      float spacing = 0.033 * (r + 12.0);
      vec4 td = sampleTerrainData(p.xz);
      float bedY = td.r;
      float depthApprox = max(0.0, -bedY);
      float damp = smoothstep(0.0, 3.6, depthApprox) * 0.88 + 0.12;
      vec3 dx, dz; float crest;
      vec3 d = gerstner(p.xz, spacing * 1.2, damp, dx, dz, crest);
      float swash = sin(uTime * 0.92 + p.x * 0.11) * 0.15 * uAmp * (1.0 - smoothstep(0.0, 4.5, depthApprox));
      d.y += swash;
      vec3 wp = p + d;
      vBase = p.xz;
      vWorld = wp;
      vHeight = d.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }
  `;

  const fragmentShader =
    gerstnerGLSL +
    SKY_GLSL +
    terrainLookupGLSL +
    /* glsl */ `
    #define MAX_PILINGS ${MAX_PILINGS}
    uniform sampler2D uDetail, uRefl;
    uniform samplerCube uSkyCube;
    uniform vec2 uDetOffA, uDetOffB, uFoamOff, uFoamOff2;
    uniform vec2 uPilings[MAX_PILINGS];
    uniform float uTime, uFogK;
    uniform mat4 uReflMat;
    uniform vec3 uSunColor, uAmbient, uDeep, uShallow, uSSS, uFoamCol;
    varying vec3 vWorld;
    varying vec2 vBase;
    varying float vHeight;

    float shallowCaustics(vec2 p, float t) {
      vec2 a = p * 0.55 + vec2(t * 0.35, -t * 0.28);
      vec2 b = p * 0.82 + vec2(-t * 0.24, t * 0.42);
      float n1 = abs(sin(a.x + sin(a.y * 1.4 + t * 0.7)) * cos(a.y + cos(a.x * 1.3 - t * 0.6)));
      float n2 = abs(sin(b.x * 1.1 - cos(b.y * 1.2 + t * 0.5)) * cos(b.y * 1.2 + sin(b.x * 1.4)));
      return pow(clamp(1.0 - min(n1, n2), 0.0, 1.0), 4.2);
    }

    void main() {
      vec4 td = sampleTerrainData(vWorld.xz);
      float bedY = td.r;
      float rockM = td.g;
      float waterDepth = vWorld.y - bedY;

      if (waterDepth < -0.06) discard;

      vec3 P = vWorld;
      vec3 toCam = cameraPosition - P;
      float dist = length(toCam);
      vec3 V = toCam / max(dist, 1e-4);

      vec2 fw2 = fwidth(vBase);
      float foot = max(fw2.x + fw2.y, 1e-3);
      float damp = smoothstep(0.0, 3.6, max(0.0, -bedY)) * 0.88 + 0.12;
      vec3 dPdx, dPdz; float crest;
      gerstner(vBase, foot * 2.0, damp, dPdx, dPdz, crest);
      vec3 N = normalize(cross(dPdz, dPdx));
      float J = dPdx.x * dPdz.z - dPdx.z * dPdz.x;

      vec2 dA = texture2D(uDetail, vBase / 19.0 + uDetOffA).xy * 2.0 - 1.0;
      vec2 dB = texture2D(uDetail, vec2(vBase.y, -vBase.x) / 7.3 + uDetOffB).xy * 2.0 - 1.0;
      float dStr = 0.38 * exp(-dist / 480.0) + 0.07;
      vec2 dn = (dA * 0.65 + vec2(-dB.y, dB.x) * 0.45) * dStr;
      vec3 Nd = normalize(N + vec3(dn.x, 0.0, dn.y));

      vec3 L = uSunDir;
      float NdV = max(dot(Nd, V), 0.0);
      float F = 0.02 + 0.98 * pow(clamp(1.0 - NdV, 0.0, 1.0), 5.0);
      vec3 R = reflect(-V, Nd);
      R.y = abs(R.y) + 0.002;
      vec3 skyR = textureCube(uSkyCube, R).rgb;

      vec4 rc = uReflMat * vec4(vBase.x, 0.0, vBase.y, 1.0);
      vec2 ruv = rc.xy / max(rc.w, 1e-4) + Nd.xz * vec2(0.045, 0.025) * clamp(28.0 / max(dist, 1.0), 0.18, 1.0);
      vec4 refl = texture2D(uRefl, clamp(ruv, 0.002, 0.998));
      vec3 reflection = mix(skyR * vec3(0.88, 0.93, 1.0), refl.rgb, refl.a * 0.90);

      // Beer-Lambert shallow turquoise transition + seabed caustics
      float posDepth = max(waterDepth, 0.0);
      float absorb = exp(-posDepth * 0.50);
      vec2 lh = normalize(L.xz);
      float toward = pow(max(dot(-V.xz / max(length(V.xz), 1e-4), lh), 0.0), 2.0);
      float hgt = smoothstep(-0.45, 0.85, vHeight);
      float face = clamp(1.0 - N.y, 0.0, 1.0);
      float sss = (0.25 + 0.75 * toward) * hgt * (0.35 + face * 3.8);

      vec3 seabed = vec3(0.28, 0.24, 0.16) * (uAmbient * 1.05 + uSunColor * max(L.y, 0.12) * 0.36);
      float caust = shallowCaustics(vWorld.xz + Nd.xz * 0.45, uTime) * exp(-posDepth * 0.65);
      seabed += vec3(0.25, 0.52, 0.48) * caust * max(L.y, 0.1) * 1.2;

      vec3 deepBody = uDeep * (1.0 + uAmbient * 2.0) + uSSS * sss * (0.42 + 0.58 * max(dot(N, L), 0.0) + toward * 0.55);
      vec3 shallowBody = mix(uShallow * (0.55 + 0.65 * max(L.y, 0.18)), seabed, exp(-posDepth * 1.35));
      vec3 body = mix(deepBody, shallowBody, absorb);
      vec3 col = mix(body, reflection, F * mix(0.42, 1.0, smoothstep(0.0, 0.65, posDepth)));

      // Crisp calibrated HDR sun glitter (sparkles without clipping to solid white blobs)
      float rl = max(dot(R, L), 0.0);
      float sheen = pow(rl, 110.0) * 0.72 + pow(rl, 16.0) * 0.04;
      float sp = pow(rl, 1600.0) * 22.0;
      vec3 spec = uSunColor * (sheen + sp);

      // Multi-scale lacy foam (delicate frothy web instead of opaque ice-floe blotches)
      vec4 ft = texture2D(uDetail, vBase / 8.5 + uFoamOff);
      vec4 ft2 = texture2D(uDetail, vBase / 2.8 + uFoamOff2);
      float pattern = ft.b * 0.62 + ft2.b * 0.38;
      float fineBreak = ft.a * 0.5 + ft2.a * 0.5;

      float crestFoam = smoothstep(0.62, 0.30, J) * smoothstep(0.20, 0.72, vHeight + 0.26);

      // Organic broken surf wave bands modulated by FBM so foam breaks naturally along the cove
      float surfWave = sin(posDepth * 5.0 - uTime * 2.25 + ft.a * 4.4);
      float surfBands = smoothstep(0.58, 0.96, surfWave) * smoothstep(2.1, 0.18, posDepth) * smoothstep(0.02, 0.25, posDepth) * (0.55 + 0.45 * fineBreak);
      float shoreEdgeFoam = (1.0 - smoothstep(0.0, 0.28, posDepth)) * (0.55 + 0.45 * ft2.b);
      float rockFoam = rockM * smoothstep(2.0, 0.05, posDepth) * (0.55 + 0.45 * sin(uTime * 2.4 + vWorld.x * 0.8));

      // Circular splash/ripple foam collars around submerged wooden pier pilings
      float pilingFoam = 0.0;
      if (dist < 65.0) {
        for (int i = 0; i < MAX_PILINGS; i++) {
          float pd = length(vWorld.xz - uPilings[i]);
          if (pd < 1.35) {
            float ring = exp(-pow((pd - 0.26) / 0.24, 2.0)) * 0.75 +
                         exp(-pow((pd - 0.62 - 0.12 * sin(uTime * 2.8 + float(i))) / 0.18, 2.0)) * 0.35;
            pilingFoam = max(pilingFoam, ring * smoothstep(0.05, 0.35, posDepth));
          }
        }
      }

      float mask = clamp(max(max(crestFoam * 0.62, surfBands * 0.72), max(shoreEdgeFoam * 0.78, max(rockFoam * 0.80, pilingFoam * 0.85))), 0.0, 1.0);
      // Soft frothy lace threshold (wider smoothstep band removes hard cutout edges)
      float foam = smoothstep(0.88 - mask * 0.78, 1.18 - mask * 0.68, pattern * 0.85 + mask * 0.32);
      foam *= smoothstep(1400.0, 180.0, dist);
      // Feather froth opacity in the very shallow surf so turquoise water peeks through
      foam *= mix(0.68, 0.92, clamp(shoreEdgeFoam + rockFoam, 0.0, 1.0));

      float aer = clamp(surfBands * 0.52 + shoreEdgeFoam * 0.42 + rockFoam * 0.38 + pilingFoam * 0.45 + crestFoam * 0.18, 0.0, 1.0) * smoothstep(0.0, 0.75, ft.a + 0.22);
      vec3 milky = uShallow * 1.05 + uAmbient * 0.32 + skyR * 0.08;
      col = mix(col, milky, aer * 0.36);

      float NL = max(dot(N, L), 0.0);
      vec3 foamLit = uFoamCol * (uAmbient * 1.25 + uSunColor * (0.22 + 0.78 * NL) * 0.42) * (0.82 + 0.18 * pattern);
      col = mix(col, foamLit, foam);
      col += spec * (1.0 - foam * 0.88) * smoothstep(0.04, 0.35, posDepth);

      // Seamless horizon haze matching SKY_GLSL
      float fog = pow(clamp(1.0 - exp(-dist * uFogK), 0.0, 1.0), 1.6);
      vec3 hz = oceanHaze(normalize(vec3(-V.x, 0.015, -V.z)));
      col = mix(col, hz, fog);

      float edgeAlpha = smoothstep(-0.04, 0.15, waterDepth);
      edgeAlpha = max(edgeAlpha, foam * 0.82 * smoothstep(-0.05, 0.04, waterDepth));

      gl_FragColor = vec4(col, edgeAlpha);
    }
  `;

  const material = new THREE.ShaderMaterial({
    name: 'coastal-ocean',
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  const fract = (v) => v - Math.floor(v);

  return {
    mesh,
    waves,
    uniforms,
    reflection,
    setSeaState(scale) {
      waves.setSeaState(scale);
    },
    update(dt, time, camera) {
      waves.update(dt);
      uniforms.uAmp.value = waves.amplitude;
      uniforms.uSteep.value = waves.steepness;
      uniforms.uGridCenter.value.set(Math.round(camera.position.x), 0, Math.round(camera.position.z));
      const ox = waves.offX;
      const oz = waves.offZ;
      uniforms.uDetOffA.value.set(
        fract(ox / 19 + time * 0.018 * waves.windX),
        fract(oz / 19 + time * 0.018 * waves.windZ)
      );
      uniforms.uDetOffB.value.set(
        fract(oz / 7.3 + time * 0.036),
        fract(-ox / 7.3 - time * 0.014)
      );
      uniforms.uFoamOff.value.set(
        fract(ox / 8.5 + time * 0.005),
        fract(oz / 8.5 - time * 0.009)
      );
      uniforms.uFoamOff2.value.set(
        fract(ox / 2.8 - time * 0.008),
        fract(oz / 2.8 - time * 0.014)
      );
      uniforms.uTime.value = time;
    },
    renderReflection(scene, camera) {
      mesh.visible = false;
      reflection.render(scene, camera);
      mesh.visible = true;
    },
    setSize(w, h) {
      reflection.setSize(w, h);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      detailTexture.dispose();
      reflection.dispose();
    },
  };
}

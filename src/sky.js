import * as THREE from 'three';

/**
 * Shared atmospheric sky + horizon haze GLSL (calibrated linear HDR so open sky
 * stays below bloom threshold and ACES preserves rich twilight/golden color gradients).
 */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uSkySunGlow;
uniform vec3 uSunDiskCol;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uCloudTime;
uniform float uCloudCover;

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * skyNoise(p);
    p = rot * p * 2.04 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

float cloudField(vec3 d) {
  float invY = 1.0 / (max(d.y, 0.01) + 0.14);
  vec2 uv = d.xz * invY * 0.92 + vec2(uCloudTime * 0.010, -uCloudTime * 0.005);
  float base = skyFbm(uv * 1.15);
  float detail = skyFbm(uv * 2.95 + vec2(-uCloudTime * 0.007, 4.2));
  float cumulus = smoothstep(0.50 - uCloudCover * 0.16, 0.80, base * 0.74 + detail * 0.32);
  vec2 cuv = d.xz * (1.0 / (max(d.y, 0.01) + 0.26)) * 1.65 + vec2(uCloudTime * 0.004, 0.0);
  float cirrus = smoothstep(0.60, 0.88, skyFbm(vec2(cuv.x * 2.1, cuv.y * 0.62))) * 0.28;
  float horizonFade = smoothstep(0.012, 0.14, d.y);
  return clamp((cumulus + cirrus) * horizonFade, 0.0, 1.0);
}

vec3 hazeColor(vec3 dir) {
  vec3 d = normalize(dir);
  float sunAmt = max(dot(d, uSunDir), 0.0);
  float elev = clamp(d.y, 0.0, 1.0);
  vec3 lowBand = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.26, elev));
  vec3 grad = mix(lowBand, uSkyZenith, smoothstep(0.18, 0.78, elev));
  float horizonBand = exp(-abs(d.y) * 7.5);
  grad += uSkySunGlow * (0.20 * pow(sunAmt, 4.0) + 0.12 * pow(sunAmt, 1.4)) * (0.40 + 0.60 * horizonBand);
  return grad;
}

vec3 oceanHaze(vec3 dir) {
  return hazeColor(vec3(dir.x, max(dir.y, 0.015), dir.z));
}

vec3 skyColor(vec3 dir, bool withSunDisk) {
  vec3 d = normalize(dir);
  float sunAmt = max(dot(d, uSunDir), 0.0);
  float elev = max(d.y, 0.0);

  // Three-stop Rayleigh + twilight gradient (horizon -> mid-sky rose/gold -> deep zenith)
  vec3 lowBand = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.24, elev));
  vec3 col = mix(lowBand, uSkyZenith, smoothstep(0.16, 0.76, elev));

  if (d.y < 0.0) {
    col = mix(uSkyHorizon, uSkyHorizon * 0.36 + uSkyZenith * 0.14, smoothstep(0.0, -0.35, d.y));
  }

  // Controlled Mie glow + tight aureole (kept below bloom threshold outside the disk)
  float horizonLift = exp(-max(d.y, 0.0) * 5.0);
  col += uSkySunGlow * (0.22 * pow(sunAmt, 5.0) + 0.44 * pow(sunAmt, 30.0)) * (0.55 + 0.45 * horizonLift);
  col += uSunDiskCol * 0.06 * pow(sunAmt, 160.0);

  // Sculpted volumetric-feel cumulus & cirrus clouds with shadowed bellies and silver-gold rims
  float cov = 0.0;
  if (d.y > 0.012) {
    float invY = 1.0 / (d.y + 0.14);
    vec2 uv = d.xz * invY * 0.92 + vec2(uCloudTime * 0.010, -uCloudTime * 0.005);
    float base = skyFbm(uv * 1.15);
    cov = cloudField(d);

    // Directional self-shadowing: sample toward sun for dark undersides + sunlit crests
    vec2 sunStep = uSunDir.xz * 0.085;
    float towardSun = skyFbm((uv + sunStep) * 1.15);
    float lightIn = clamp(0.85 - (towardSun - base) * 3.1, 0.08, 1.0);
    float silverRim = pow(sunAmt, 10.0) * (1.0 - cov * 0.48) * 1.45;
    vec3 cloudCol = mix(uCloudDark, uCloudLit, lightIn);
    cloudCol += uSkySunGlow * silverRim * 0.85;
    cloudCol = mix(hazeColor(d), cloudCol, smoothstep(0.015, 0.20, d.y));
    col = mix(col, cloudCol, cov * 0.92);
  }

  // Crisp HDR solar disk (attenuated realistically if thick cloud passes in front)
  if (withSunDisk) {
    float disk = smoothstep(0.99945, 0.99985, sunAmt);
    float corona = pow(sunAmt, 750.0) * 1.9;
    float cloudBlock = 1.0 - cov * 0.55;
    col += uSunDiskCol * (disk * 9.5 + corona) * cloudBlock;
  }

  return col;
}
`;

export function createSkySystem(renderer) {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0.57, 0.20, 0.79).normalize() },
    uSkyZenith: { value: new THREE.Vector3(0.045, 0.16, 0.44) },
    uSkyMid: { value: new THREE.Vector3(0.32, 0.36, 0.48) },
    uSkyHorizon: { value: new THREE.Vector3(0.84, 0.46, 0.22) },
    uSkySunGlow: { value: new THREE.Vector3(1.05, 0.55, 0.22) },
    uSunDiskCol: { value: new THREE.Vector3(4.2, 2.5, 1.2) },
    uCloudLit: { value: new THREE.Vector3(1.06, 0.70, 0.44) },
    uCloudDark: { value: new THREE.Vector3(0.14, 0.14, 0.23) },
    uCloudTime: { value: 0 },
    uCloudCover: { value: 0.62 },
  };

  const domeGeo = new THREE.SphereGeometry(8500, 48, 32);

  // Main visible sky dome
  const domeMat = new THREE.ShaderMaterial({
    name: 'sky-dome',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: SKY_GLSL + /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 col = skyColor(vDir, true);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.frustumCulled = false;
  dome.renderOrder = -100;

  // Sky-only scene for CubeCamera (no solar disk, so ocean specular stays purely analytic)
  const cubeScene = new THREE.Scene();
  const cubeDomeMat = new THREE.ShaderMaterial({
    name: 'sky-cube-dome',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: domeMat.vertexShader,
    fragmentShader: SKY_GLSL + /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 col = skyColor(vDir, false);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const cubeDome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 20), cubeDomeMat);
  cubeScene.add(cubeDome);

  const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.5, 1000, cubeRT);

  // Dedicated high-contrast sky-energy dome for Occlusion Mask Pass (3d-sky-rays)
  // Zero ambient floor outside the solar cone + strong cloud-gap carving so shafts stay crisp!
  const rayDomeMat = new THREE.ShaderMaterial({
    name: 'sky-ray-mask-dome',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: domeMat.vertexShader,
    fragmentShader: SKY_GLSL + /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float sunAmt = max(dot(d, uSunDir), 0.0);
        // Strong cloud breaks carve natural crepuscular shafts even in open sky
        float cov = d.y > 0.012 ? cloudField(d) : 0.0;
        float cloudGap = 1.0 - smoothstep(0.24, 0.68, cov) * 0.90;
        float sunCore =
          smoothstep(0.985, 0.9992, sunAmt) * 4.0 +
          pow(sunAmt, 24.0) * 1.65 +
          pow(sunAmt, 9.0) * 0.36;
        float horizonMask = smoothstep(-0.02, 0.025, d.y);
        float energy = sunCore * cloudGap * horizonMask;
        vec3 tint = normalize(max(uSkySunGlow, vec3(0.1))) * 1.65;
        gl_FragColor = vec4(tint * energy, 1.0);
      }
    `,
  });
  const rayDome = new THREE.Mesh(domeGeo, rayDomeMat);
  rayDome.frustumCulled = false;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();
  let envRT = null;

  function updateCubeAndEnv(scene, updatePMREM = false) {
    cubeCam.update(renderer, cubeScene);
    if (updatePMREM) {
      const nextEnv = pmrem.fromCubemap(cubeRT.texture);
      if (envRT) envRT.dispose();
      envRT = nextEnv;
      scene.environment = envRT.texture;
    }
  }

  return {
    uniforms,
    dome,
    rayDome,
    skyCube: cubeRT.texture,
    updateCubeAndEnv,
    update(time, camera) {
      uniforms.uCloudTime.value = time;
      dome.position.copy(camera.position);
      rayDome.position.copy(camera.position);
    },
    dispose() {
      domeGeo.dispose();
      domeMat.dispose();
      cubeDome.geometry.dispose();
      cubeDomeMat.dispose();
      rayDomeMat.dispose();
      cubeRT.dispose();
      if (envRT) envRT.dispose();
      pmrem.dispose();
    },
  };
}

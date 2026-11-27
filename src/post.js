import * as THREE from 'three';

/**
 * Linear HDR Multi-Pass Post-Processing Pipeline (Calibrated, Zero Whiteout):
 *   1. Main Scene Pass -> HalfFloat 4x MSAA RenderTarget
 *   2. Dedicated Sky Occlusion Mask Pass (half-res) -> structured sun/cloud gaps = energy, occluders = black
 *   3. 68-Sample High-Contrast Tyndall / Crepuscular God Rays Pass (3d-sky-rays)
 *   4. Properly Sized 6-Mip HDR Bloom Chain (threshold 2.65, knee 0.45, clamped 7.5, gain 0.40)
 *   5. Filmic ACES Composite with soft-add rays (preserves dark silhouettes & sky richness)
 */
export function createPostPipeline(renderer) {
  const fsGeo = new THREE.PlaneGeometry(2, 2);
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const fsQuad = new THREE.Mesh(fsGeo, null);
  const fsScene = new THREE.Scene();
  fsScene.add(fsQuad);

  const VS = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  function makeRT(w, h, opts = {}) {
    return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      ...opts,
    });
  }

  let physW = 1280;
  let physH = 720;

  let mainRT = makeRT(physW, physH, { depthBuffer: true, samples: 4 });
  let maskRT = makeRT(physW >> 1, physH >> 1, { depthBuffer: true });
  let raysRT = makeRT(physW >> 1, physH >> 1);
  let bloomDown = [];
  let bloomUp = [];

  // Allocate matched 6-mip downsample chain and 5-level upsample chain (ending at half-res bloomUp[0])
  function allocBloom(w, h) {
    bloomDown.forEach((rt) => rt.dispose());
    bloomUp.forEach((rt) => rt.dispose());
    bloomDown = [];
    bloomUp = [];
    let bw = Math.max(2, w >> 1);
    let bh = Math.max(2, h >> 1);
    for (let i = 0; i < 6; i++) {
      bloomDown.push(makeRT(bw, bh));
      if (i < 5) bloomUp.push(makeRT(bw, bh));
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
    }
  }
  allocBloom(physW, physH);

  const blackOccludeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });

  // 1. High-Contrast Crepuscular / Tyndall God Rays Shader (3d-sky-rays)
  const raysMat = new THREE.ShaderMaterial({
    uniforms: {
      tMask: { value: maskRT.texture },
      uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
      uSunVis: { value: 1.0 },
      uAspect: { value: 16 / 9 },
      uDensity: { value: 0.98 },
      uDecay: { value: 0.976 },
      uIntensity: { value: 1.05 },
      uRayTint: { value: new THREE.Vector3(1.0, 0.76, 0.44) },
    },
    vertexShader: VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D tMask;
      uniform vec2 uSunUV;
      uniform float uSunVis, uAspect, uDensity, uDecay, uIntensity;
      uniform vec3 uRayTint;
      varying vec2 vUv;

      float ign(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }

      void main() {
        if (uSunVis <= 0.001 || uIntensity <= 0.001) {
          gl_FragColor = vec4(0.0);
          return;
        }
        const int SAMPLES = 68;
        vec2 delta = (vUv - uSunUV) * (uDensity / float(SAMPLES));
        float jitter = ign(gl_FragCoord.xy);
        vec2 uv = vUv - delta * jitter;

        vec3 sum = vec3(0.0);
        float wSum = 0.0;
        float w = 1.0;

        for (int i = 0; i < SAMPLES; i++) {
          uv -= delta;
          if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
            vec3 raw = texture2D(tMask, uv).rgb;
            // Soft-knee compression preserves high-contrast shafts instead of flat clamping
            vec3 s = raw / (1.0 + raw * 0.28);
            sum += s * w;
          }
          wSum += w;
          w *= uDecay;
        }

        vec3 rays = sum / max(wSum, 1e-4);

        // Aspect-correct radial falloff centered on the sun
        vec2 diff = vUv - uSunUV;
        diff.x *= uAspect;
        float dist = length(diff);
        float radial = exp(-dist * 0.78);

        // Controlled foreground atmospheric scatter: sunlit shafts visibly streak across dark silhouettes
        float localSky = clamp(dot(texture2D(tMask, vUv).rgb, vec3(0.333)), 0.0, 1.0);
        float fgAtten = mix(0.42, 1.0, smoothstep(0.0, 0.16, localSky));

        vec3 outCol = rays * uRayTint * radial * fgAtten * uIntensity * uSunVis;
        gl_FragColor = vec4(outCol, 1.0);
      }
    `,
  });

  // 2. Bloom Prefilter (high threshold 2.65 so only true HDR sun/glitter sparkles bloom)
  const bloomPrefilterMat = new THREE.ShaderMaterial({
    uniforms: {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 2.65 },
      uKnee: { value: 0.45 },
    },
    vertexShader: VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      uniform float uThreshold, uKnee;
      varying vec2 vUv;
      void main() {
        vec3 c = 0.25 * (
          texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb +
          texture2D(tSrc, vUv + uTexel * vec2( 0.5, -0.5)).rgb +
          texture2D(tSrc, vUv + uTexel * vec2(-0.5,  0.5)).rgb +
          texture2D(tSrc, vUv + uTexel * vec2( 0.5,  0.5)).rgb
        );
        c = min(c, vec3(7.5));
        float br = max(c.r, max(c.g, c.b));
        float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
        soft = (soft * soft) / max(4.0 * uKnee, 1e-5);
        float contrib = max(soft, br - uThreshold) / max(br, 1e-5);
        gl_FragColor = vec4(c * contrib, 1.0);
      }
    `,
  });

  // 3. Bloom Downsample
  const bloomDownMat = new THREE.ShaderMaterial({
    uniforms: {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
    },
    vertexShader: VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D tSrc;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec2 t = uTexel;
        vec3 c = texture2D(tSrc, vUv).rgb * 0.25;
        c += (
          texture2D(tSrc, vUv + vec2(-t.x, -t.y)).rgb +
          texture2D(tSrc, vUv + vec2( t.x, -t.y)).rgb +
          texture2D(tSrc, vUv + vec2(-t.x,  t.y)).rgb +
          texture2D(tSrc, vUv + vec2( t.x,  t.y)).rgb
        ) * 0.125;
        c += (
          texture2D(tSrc, vUv + vec2(-2.0 * t.x, 0.0)).rgb +
          texture2D(tSrc, vUv + vec2( 2.0 * t.x, 0.0)).rgb +
          texture2D(tSrc, vUv + vec2(0.0, -2.0 * t.y)).rgb +
          texture2D(tSrc, vUv + vec2(0.0,  2.0 * t.y)).rgb
        ) * 0.0625;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });

  // 4. Bloom Tent Upsample (controlled gain 0.40 prevents multi-octave whiteout)
  const bloomUpMat = new THREE.ShaderMaterial({
    uniforms: {
      tLow: { value: null },
      tHigh: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uGain: { value: 0.40 },
    },
    vertexShader: VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D tLow, tHigh;
      uniform vec2 uTexel;
      uniform float uGain;
      varying vec2 vUv;
      void main() {
        vec2 t = uTexel;
        vec3 up = (
          texture2D(tLow, vUv + vec2(-t.x, -t.y)).rgb +
          texture2D(tLow, vUv + vec2( t.x, -t.y)).rgb +
          texture2D(tLow, vUv + vec2(-t.x,  t.y)).rgb +
          texture2D(tLow, vUv + vec2( t.x,  t.y)).rgb
        ) * 0.125 + (
          texture2D(tLow, vUv + vec2(-t.x, 0.0)).rgb +
          texture2D(tLow, vUv + vec2( t.x, 0.0)).rgb +
          texture2D(tLow, vUv + vec2(0.0, -t.y)).rgb +
          texture2D(tLow, vUv + vec2(0.0,  t.y)).rgb
        ) * 0.125;
        vec3 base = texture2D(tHigh, vUv).rgb;
        gl_FragColor = vec4(mix(base, base + up, uGain), 1.0);
      }
    `,
  });

  // 5. Filmic ACES Composite Pass
  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: mainRT.texture },
      tBloom: { value: null },
      tRays: { value: raysRT.texture },
      uExposure: { value: 0.90 },
      uBloomStrength: { value: 0.16 },
      uTime: { value: 0 },
    },
    vertexShader: VS,
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene, tBloom, tRays;
      uniform float uExposure, uBloomStrength, uTime;
      varying vec2 vUv;

      vec3 acesFilm(vec3 x) {
        const float a = 2.51;
        const float b = 0.03;
        const float c = 2.43;
        const float d = 0.59;
        const float e = 0.14;
        return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
      }

      float hashGrain(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }

      void main() {
        vec3 col = texture2D(tScene, vUv).rgb;
        vec3 bloom = texture2D(tBloom, vUv).rgb;
        vec3 rays = texture2D(tRays, vUv).rgb;

        // Soft-add rays so crepuscular shafts punch vividly in shadows/gaps without blowing out sky
        col += bloom * uBloomStrength;
        col += rays * (1.35 / (1.0 + col * 0.48));

        col *= uExposure;
        col = acesFilm(col);

        // Rich coastal contrast & warm-highlight / cool-shadow split tone
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= mix(vec3(0.95, 0.98, 1.04), vec3(1.04, 1.00, 0.95), smoothstep(0.18, 0.85, lum));

        // Subtle vignette
        vec2 q = vUv - 0.5;
        float vig = 1.0 - dot(q, q) * 0.34;
        col *= clamp(vig, 0.76, 1.0);

        col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
        col += (hashGrain(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) * 0.012;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const sunWorldPos = new THREE.Vector3();
  const sunNdc = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  function resize(physicalW, physicalH) {
    physW = Math.max(2, Math.floor(physicalW));
    physH = Math.max(2, Math.floor(physicalH));
    mainRT.setSize(physW, physH);
    maskRT.setSize(Math.max(2, physW >> 1), Math.max(2, physH >> 1));
    raysRT.setSize(Math.max(2, physW >> 1), Math.max(2, physH >> 1));
    allocBloom(physW, physH);
    raysMat.uniforms.uAspect.value = physW / physH;
  }

  function render({ scene, camera, sky, ocean, sunDir, rayIntensity, time }) {
    // 1. Main linear HDR scene pass
    renderer.setRenderTarget(mainRT);
    renderer.clear();
    renderer.render(scene, camera);

    // 2. Project sun direction to screen UV
    camera.getWorldDirection(camFwd);
    const sunDot = camFwd.dot(sunDir);
    sunWorldPos.copy(camera.position).addScaledVector(sunDir, 2000);
    sunNdc.copy(sunWorldPos).project(camera);
    const sunU = sunNdc.x * 0.5 + 0.5;
    const sunV = sunNdc.y * 0.5 + 0.5;

    const inFront = THREE.MathUtils.smoothstep(sunDot, 0.04, 0.26);
    const offX = Math.max(0, Math.abs(sunU - 0.5) - 0.58);
    const offY = Math.max(0, Math.abs(sunV - 0.5) - 0.58);
    const onScreen = 1.0 - THREE.MathUtils.smoothstep(Math.hypot(offX, offY), 0.0, 0.45);
    const sunVis = inFront * onScreen;

    raysMat.uniforms.uSunUV.value.set(sunU, sunV);
    raysMat.uniforms.uSunVis.value = sunVis;
    raysMat.uniforms.uIntensity.value = rayIntensity;

    // 3. Dedicated Sky Occlusion Mask + Radial God Rays pass
    if (sunVis > 0.002 && rayIntensity > 0.002) {
      const savedMats = [];
      const savedVis = [];
      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;

      const wasSkyVis = sky.dome.visible;
      sky.dome.visible = false;

      scene.traverse((obj) => {
        if (obj === sky.dome || obj === sky.rayDome) return;
        if (obj.userData && obj.userData.skipOcclude) {
          savedVis.push([obj, obj.visible]);
          obj.visible = false;
          return;
        }
        if (obj.isMesh) {
          savedMats.push([obj, obj.material]);
          obj.material = obj.userData.occludeMaterial || blackOccludeMat;
        }
      });

      scene.add(sky.rayDome);
      renderer.setRenderTarget(maskRT);
      renderer.clear();
      renderer.render(scene, camera);
      scene.remove(sky.rayDome);

      for (let i = 0; i < savedMats.length; i++) savedMats[i][0].material = savedMats[i][1];
      for (let i = 0; i < savedVis.length; i++) savedVis[i][0].visible = savedVis[i][1];
      sky.dome.visible = wasSkyVis;
      renderer.shadowMap.autoUpdate = prevShadowAuto;

      raysMat.uniforms.tMask.value = maskRT.texture;
      fsQuad.material = raysMat;
      renderer.setRenderTarget(raysRT);
      renderer.render(fsScene, fsCam);
    } else {
      renderer.setRenderTarget(raysRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
    }

    // 4. 6-Mip HDR Bloom Downsample -> Matched 5-Level Upsample
    bloomPrefilterMat.uniforms.tSrc.value = mainRT.texture;
    bloomPrefilterMat.uniforms.uTexel.value.set(1 / physW, 1 / physH);
    fsQuad.material = bloomPrefilterMat;
    renderer.setRenderTarget(bloomDown[0]);
    renderer.render(fsScene, fsCam);

    for (let i = 1; i < bloomDown.length; i++) {
      const prev = bloomDown[i - 1];
      bloomDownMat.uniforms.tSrc.value = prev.texture;
      bloomDownMat.uniforms.uTexel.value.set(1 / prev.width, 1 / prev.height);
      fsQuad.material = bloomDownMat;
      renderer.setRenderTarget(bloomDown[i]);
      renderer.render(fsScene, fsCam);
    }

    let lowTex = bloomDown[bloomDown.length - 1].texture;
    let lowW = bloomDown[bloomDown.length - 1].width;
    let lowH = bloomDown[bloomDown.length - 1].height;
    for (let i = bloomDown.length - 2; i >= 0; i--) {
      const target = bloomUp[i];
      bloomUpMat.uniforms.tLow.value = lowTex;
      bloomUpMat.uniforms.tHigh.value = bloomDown[i].texture;
      bloomUpMat.uniforms.uTexel.value.set(1 / lowW, 1 / lowH);
      fsQuad.material = bloomUpMat;
      renderer.setRenderTarget(target);
      renderer.render(fsScene, fsCam);
      lowTex = target.texture;
      lowW = target.width;
      lowH = target.height;
    }

    // 5. Final Filmic ACES Composite
    compositeMat.uniforms.tScene.value = mainRT.texture;
    compositeMat.uniforms.tBloom.value = lowTex;
    compositeMat.uniforms.tRays.value = raysRT.texture;
    compositeMat.uniforms.uTime.value = time;
    fsQuad.material = compositeMat;
    renderer.setRenderTarget(null);
    renderer.render(fsScene, fsCam);
  }

  return {
    raysMat,
    compositeMat,
    resize,
    render,
    dispose() {
      fsGeo.dispose();
      blackOccludeMat.dispose();
      raysMat.dispose();
      bloomPrefilterMat.dispose();
      bloomDownMat.dispose();
      bloomUpMat.dispose();
      compositeMat.dispose();
      mainRT.dispose();
      maskRT.dispose();
      raysRT.dispose();
      bloomDown.forEach((rt) => rt.dispose());
      bloomUp.forEach((rt) => rt.dispose());
    },
  };
}

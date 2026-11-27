import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { beachHeight, TIDE_BOULDERS, fbm2, ridged2 } from './terrain.js';

function createRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Procedural weathered driftwood / coastal timber canvas texture (albedo + bump)
 */
function createWeatheredWoodMaps() {
  const w = 512;
  const h = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = w;
  colCanvas.height = h;
  const ctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext('2d');

  const img = ctx.createImageData(w, h);
  const bimg = bctx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      const grain = Math.sin(v * 72 + fbm2(u * 3.0, v * 8.0, 4) * 11) * 0.5 + 0.5;
      const pore = fbm2(u * 14, v * 42, 3) * 0.5 + 0.5;
      const weather = fbm2(u * 2.5 + 1.2, v * 4.5, 3) * 0.5 + 0.5;
      const val = grain * 0.50 + pore * 0.28 + weather * 0.22;

      // Sun-bleached weathered silver-cedar coastal timber
      const r = Math.floor((118 + val * 58) * (0.85 + 0.15 * weather));
      const g = Math.floor((104 + val * 52) * (0.85 + 0.15 * weather));
      const b = Math.floor((88 + val * 44) * (0.87 + 0.13 * weather));
      const idx = (y * w + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = 255;

      const bv = Math.floor(Math.max(0, Math.min(255, (grain * 0.62 + pore * 0.38) * 255)));
      bimg.data[idx] = bv;
      bimg.data[idx + 1] = bv;
      bimg.data[idx + 2] = bv;
      bimg.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bimg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

/**
 * Procedural coconut palm bark texture.
 * Note: Three.js TubeGeometry maps U along the tube length and V around the circumference,
 * so horizontal leaf-scar rings are drawn along U!
 */
function createPalmBarkMaps() {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const bc = document.createElement('canvas');
  bc.width = w;
  bc.height = h;
  const bctx = bc.getContext('2d');

  const img = ctx.createImageData(w, h);
  const bimg = bctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w; // along trunk height
      const v = y / h; // around trunk circumference
      const ring = Math.pow(
        Math.sin(u * Math.PI * 30 + fbm2(u * 10, v * 6, 2) * 1.4) * 0.5 + 0.5,
        1.4
      );
      const fiber = fbm2(u * 10, v * 34, 3) * 0.5 + 0.5;
      const weather = fbm2(u * 4.5 + 2.1, v * 4.5, 2) * 0.5 + 0.5;
      const idx = (y * w + x) * 4;
      // Soft organic coastal palm bark contrast (avoids close-up zebra striping)
      const shade = 0.68 + ring * 0.16 + fiber * 0.14 + weather * 0.08;
      img.data[idx] = Math.floor(134 * shade);
      img.data[idx + 1] = Math.floor(117 * shade);
      img.data[idx + 2] = Math.floor(96 * shade);
      img.data[idx + 3] = 255;

      const bv = Math.floor((ring * 0.50 + fiber * 0.50) * 255);
      bimg.data[idx] = bv;
      bimg.data[idx + 1] = bv;
      bimg.data[idx + 2] = bv;
      bimg.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bimg, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 1);
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 1);
  return { map, bumpMap };
}

/**
 * Lush tropical coconut palm frond with curved rachis and 28 pairs of wider,
 * drooping V-folded glossy leaflets separated by crisp gaps for Tyndall rays.
 */
function createPalmFrondGeometry(length = 4.9, leafletPairs = 28) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  function addQuad(p0, p1, p2, p3, u0, u1) {
    const base = positions.length / 3;
    const e1 = new THREE.Vector3().subVectors(p1, p0);
    const e2 = new THREE.Vector3().subVectors(p2, p0);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    if (n.y < 0) n.negate();
    [p0, p1, p2, p3].forEach((p) => {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    });
    uvs.push(u0, 0, u0, 1, u1, 1, u1, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  function rachisPoint(t) {
    const z = t * length;
    const y = Math.sin(t * Math.PI * 0.76) * 0.98 - t * t * 1.62;
    return new THREE.Vector3(0, y, z);
  }

  const stemSegs = 14;
  for (let i = 0; i < stemSegs; i++) {
    const t0 = i / stemSegs;
    const t1 = (i + 1) / stemSegs;
    const a = rachisPoint(t0);
    const b = rachisPoint(t1);
    const w0 = 0.056 * (1 - t0 * 0.78);
    const w1 = 0.056 * (1 - t1 * 0.78);
    addQuad(
      new THREE.Vector3(a.x - w0, a.y, a.z),
      new THREE.Vector3(a.x + w0, a.y, a.z),
      new THREE.Vector3(b.x + w1, b.y, b.z),
      new THREE.Vector3(b.x - w1, b.y, b.z),
      t0,
      t1
    );
  }

  for (let i = 2; i <= leafletPairs; i++) {
    const t = i / (leafletPairs + 1);
    const origin = rachisPoint(t);
    const envelope = Math.sin(Math.pow(t, 0.70) * Math.PI);
    const leafLen = (0.56 + 1.08 * envelope) * (length / 4.9);
    // Wider lush leaflets that read richly from below & aerial while keeping gaps for sunbeams
    const leafW = 0.112 * (0.52 + 0.48 * envelope);

    for (const side of [-1, 1]) {
      const fwdAngle = 0.24 + t * 0.56;
      const dx = side * Math.cos(fwdAngle);
      const dz = Math.sin(fwdAngle);
      const mid = origin
        .clone()
        .add(new THREE.Vector3(dx * leafLen * 0.52, -0.05 - envelope * 0.16, dz * leafLen * 0.52));
      const tip = origin
        .clone()
        .add(new THREE.Vector3(dx * leafLen, -0.34 - envelope * 0.44, dz * leafLen));

      const p0 = origin.clone().add(new THREE.Vector3(0, 0.02, -leafW * 0.52));
      const p1 = origin.clone().add(new THREE.Vector3(0, 0.02, leafW * 0.52));
      const m0 = mid.clone().add(new THREE.Vector3(0, 0.01, -leafW * 0.46));
      const m1 = mid.clone().add(new THREE.Vector3(0, 0.01, leafW * 0.46));
      const t0 = tip.clone().add(new THREE.Vector3(0, 0, -leafW * 0.06));
      const t1 = tip.clone().add(new THREE.Vector3(0, 0, leafW * 0.06));

      addQuad(p0, p1, m1, m0, t, t);
      addQuad(m0, m1, t1, t0, t, t);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Isotropic welded volcanic boulder (mergeVertices on IcosahedronGeometry(1,3)):
 * zero flat facets AND zero SphereGeometry polar pinch!
 */
function createBoulderGeometry(radius, height, seed) {
  const raw = new THREE.IcosahedronGeometry(1, 3);
  raw.deleteAttribute('normal');
  raw.deleteAttribute('uv');
  const geo = mergeVertices(raw, 1e-4);
  raw.dispose();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const r1 = ridged2(vx * 1.45 + seed * 3.1, vz * 1.45 - seed * 2.3, 3);
    const n2 = fbm2(vy * 2.1 + seed, vx * 1.9 + vz * 1.6, 3);
    const strata = Math.sin(vy * 5.2 + n2 * 2.5) * 0.055;
    const scale = 0.75 + 0.32 * r1 + 0.14 * n2 + strata;
    const sy = vy < 0 ? vy * 0.58 : vy * (0.86 + 0.16 * r1);
    pos.setXYZ(i, vx * radius * scale, sy * height * scale, vz * radius * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-blade natural coastal dune grass tuft (11 radiating arched blades per clump)
 */
function createGrassTuftGeometry(seed = 42) {
  const rng = createRng(seed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const bladeCount = 11;
  const segs = 4;

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const offsetR = rng() * 0.14;
    const ox = Math.cos(angle) * offsetR;
    const oz = Math.sin(angle) * offsetR;
    const bladeH = 0.55 + rng() * 0.58;
    const arch = 0.24 + rng() * 0.36;
    const baseW = 0.032 + rng() * 0.022;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const px = -dz;
    const pz = dx;

    const baseVert = positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = baseW * (1 - t * 0.92);
      const y = bladeH * Math.sin(t * Math.PI * 0.54);
      const bend = arch * t * t;
      const cx = ox + dx * bend;
      const cz = oz + dz * bend;

      positions.push(cx - px * w, y, cz - pz * w);
      positions.push(cx + px * w, y, cz + pz * w);
      normals.push(dx * 0.3, 0.95, dz * 0.3);
      normals.push(dx * 0.3, 0.95, dz * 0.3);
      uvs.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const i0 = baseVert + s * 2;
      indices.push(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createCoastalProps(scene, skyUniforms) {
  const rng = createRng(20261126);
  const disposables = [];
  const windUniforms = {
    uTime: { value: 0 },
  };

  const woodMaps = createWeatheredWoodMaps();
  const barkMaps = createPalmBarkMaps();
  disposables.push(woodMaps.map, woodMaps.bumpMap, barkMaps.map, barkMaps.bumpMap);

  // =========================================================================
  // 1. WEATHERED COASTAL WOODEN PIER (with piling world coords for water foam collars!)
  // =========================================================================
  const pierGroup = new THREE.Group();
  pierGroup.position.set(-13.8, 0, -9.2);
  pierGroup.rotation.y = 0.18;
  pierGroup.updateMatrixWorld(true);

  const plankMat = new THREE.MeshStandardMaterial({
    map: woodMaps.map,
    bumpMap: woodMaps.bumpMap,
    bumpScale: 0.045,
    roughness: 0.86,
    metalness: 0.0,
    color: new THREE.Color(0xc2b6a4),
  });
  const pilingMat = new THREE.MeshStandardMaterial({
    map: woodMaps.map,
    bumpMap: woodMaps.bumpMap,
    bumpScale: 0.065,
    roughness: 0.82,
    metalness: 0.0,
    color: new THREE.Color(0x887664),
  });
  // Soaked dark timber + coastal green-brown algae/barnacle band near waterline
  pilingMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPilingW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPilingW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPilingW;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wetBand = 1.0 - smoothstep(0.15, 1.38, vPilingW.y);
        float algaeBand = smoothstep(-0.2, 0.35, vPilingW.y) * (1.0 - smoothstep(0.45, 1.15, vPilingW.y));
        diffuseColor.rgb *= mix(1.0, 0.28, wetBand);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.09, 0.045), algaeBand * 0.55);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float wetR = 1.0 - smoothstep(0.15, 1.38, vPilingW.y);
        roughnessFactor = mix(roughnessFactor, 0.14, wetR);`
      );
  };
  disposables.push(plankMat, pilingMat);

  const deckY = 1.92;
  const pierLen = 23.5;
  const pierWidth = 3.1;

  const stringerGeo = new THREE.BoxGeometry(0.18, 0.24, pierLen);
  disposables.push(stringerGeo);
  for (const sx of [-1.25, 0, 1.25]) {
    const st = new THREE.Mesh(stringerGeo, pilingMat);
    st.position.set(sx, deckY - 0.16, pierLen * 0.5);
    st.castShadow = true;
    st.receiveShadow = true;
    st.layers.enable(1);
    pierGroup.add(st);
  }

  // Individual weathered deck planks with rich plank-to-plank silver/cedar variation
  const plankCount = 78;
  const plankGeo = new THREE.BoxGeometry(pierWidth, 0.075, 0.245);
  disposables.push(plankGeo);
  const plankInst = new THREE.InstancedMesh(plankGeo, plankMat, plankCount);
  plankInst.castShadow = true;
  plankInst.receiveShadow = true;
  plankInst.layers.enable(1);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < plankCount; i++) {
    const z = 0.2 + i * (pierLen / plankCount);
    dummy.position.set((rng() - 0.5) * 0.045, deckY + (rng() - 0.5) * 0.015, z);
    dummy.rotation.set((rng() - 0.5) * 0.016, (rng() - 0.5) * 0.016, (rng() - 0.5) * 0.014);
    dummy.scale.set(0.98 + rng() * 0.04, 1, 0.90 + rng() * 0.14);
    dummy.updateMatrix();
    plankInst.setMatrixAt(i, dummy.matrix);
    // Mix bleached silver-grey driftwood planks with sun-warmed honey cedar
    const silver = rng() > 0.55 ? 0.12 : 0.0;
    const tone = 0.68 + rng() * 0.36;
    cTmp.setRGB(tone * (1.0 - silver * 0.4), tone * (0.95 - silver * 0.15), tone * (0.87 + silver * 0.65));
    plankInst.setColorAt(i, cTmp);
  }
  plankInst.instanceMatrix.needsUpdate = true;
  plankInst.instanceColor.needsUpdate = true;
  pierGroup.add(plankInst);

  // Pilings (record exact world XZ coords so ocean shader adds foam collars around each!)
  const pilingGeo = new THREE.CylinderGeometry(0.16, 0.20, 6.4, 16);
  disposables.push(pilingGeo);
  const postPositions = [];
  const pilingCoords = [];
  const wTmp = new THREE.Vector3();

  for (let i = 0; i < 8; i++) {
    const z = 1.4 + i * 3.1;
    for (const side of [-1, 1]) {
      const x = side * 1.44;
      const isTallPost = i === 0 || i === 3 || i === 5 || i === 7;
      const topY = isTallPost ? deckY + 1.08 : deckY - 0.04;
      const pile = new THREE.Mesh(pilingGeo, pilingMat);
      pile.position.set(x, topY - 3.2, z);
      pile.rotation.set((rng() - 0.5) * 0.035, rng() * Math.PI, (rng() - 0.5) * 0.035);
      pile.castShadow = true;
      pile.receiveShadow = true;
      pile.layers.enable(1);
      pierGroup.add(pile);

      wTmp.set(x, 0, z).applyMatrix4(pierGroup.matrixWorld);
      pilingCoords.push({ x: wTmp.x, z: wTmp.z });

      if (isTallPost) {
        postPositions.push({ side, pos: new THREE.Vector3(x, topY - 0.14, z) });
      }
    }
  }

  // Draped catenary ropes
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x988466, roughness: 0.94 });
  disposables.push(ropeMat);
  for (const side of [-1, 1]) {
    const sidePosts = postPositions.filter((p) => p.side === side);
    for (let i = 0; i < sidePosts.length - 1; i++) {
      const a = sidePosts[i].pos;
      const b = sidePosts[i + 1].pos;
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= 0.44;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const ropeGeo = new THREE.TubeGeometry(curve, 14, 0.026, 8, false);
      disposables.push(ropeGeo);
      const rope = new THREE.Mesh(ropeGeo, ropeMat);
      rope.castShadow = true;
      pierGroup.add(rope);
    }
  }

  // Warm brass lanterns at outer pier end-posts (subtle warm glow, never blowing out bloom)
  const brassMat = new THREE.MeshStandardMaterial({ color: 0x7d5e36, metalness: 0.85, roughness: 0.34 });
  const lanternGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.45, 0.92, 0.38) });
  disposables.push(brassMat, lanternGlowMat);
  const lanternLights = [];
  for (const side of [-1, 1]) {
    const lx = side * 1.44;
    const lz = 1.4 + 7 * 3.1;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.08, 12), brassMat);
    base.position.set(lx, deckY + 1.12, lz);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.22, 12), lanternGlowMat);
    glass.position.set(lx, deckY + 1.26, lz);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.11, 12), brassMat);
    cap.position.set(lx, deckY + 1.42, lz);
    pierGroup.add(base, glass, cap);
    const pt = new THREE.PointLight(0xffad52, 0.7, 8, 1.8);
    pt.position.set(lx, deckY + 1.3, lz);
    pierGroup.add(pt);
    lanternLights.push(pt);
  }
  scene.add(pierGroup);

  // =========================================================================
  // 2. VOLCANIC BASALT MATERIAL (Domain-warped strata + dFdx/dFdy micro-bump + moss)
  // =========================================================================
  const rockMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a3632),
    roughness: 0.86,
    metalness: 0.02,
  });
  rockMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockW;\nvarying vec3 vRockN;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRockW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRockN = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRockW;
        varying vec3 vRockN;
        float rHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float rNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(rHash(i), rHash(i + vec2(1, 0)), u.x), mix(rHash(i + vec2(0, 1)), rHash(i + vec2(1, 1)), u.x), u.y);
        }
        float rFbm(vec2 p) {
          float s = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { s += a * rNoise(p); p *= 2.04; a *= 0.5; }
          return s;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 rp = vRockW;
        vec3 rn = normalize(vRockN);
        float warp = rFbm(rp.xz * 0.25 + rp.y * 0.20);
        float strata = rFbm(vec2(rp.x * 0.22 + rp.z * 0.22 + warp * 1.6, rp.y * 1.05 + warp * 1.3));
        float crack = rFbm(rp.xz * 0.95 + rp.y * 0.85);
        float micro = rNoise(rp.xz * 4.5 + rp.y * 3.8);
        vec3 dryCol = mix(vec3(0.08, 0.075, 0.078), vec3(0.22, 0.19, 0.16), strata * 0.65 + crack * 0.35);
        // Dark volcanic fissure crevice AO
        dryCol *= 0.72 + 0.42 * smoothstep(0.22, 0.78, crack) + 0.10 * micro;
        // Coastal lichen / moss on upward sun-catching shelves
        float moss = smoothstep(0.56, 0.84, rn.y) * smoothstep(2.2, 5.2, rp.y) * smoothstep(0.38, 0.72, strata);
        dryCol = mix(dryCol, vec3(0.11, 0.17, 0.07), moss * 0.78);
        // Glossy dark wet basalt near tide waterline
        float wetB = 1.0 - smoothstep(0.45, 1.85, rp.y);
        diffuseColor.rgb = mix(dryCol, dryCol * vec3(0.30, 0.33, 0.36), wetB);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rh = rFbm(vRockW.xz * 0.95 + vRockW.y * 0.85) * 0.34 + rNoise(vRockW.xz * 4.2 + vRockW.y * 3.6) * 0.09;
        vec3 dPdxR = dFdx(vRockW);
        vec3 dPdyR = dFdy(vRockW);
        vec3 gR = dPdxR * dFdx(rh) + dPdyR * dFdy(rh);
        vec3 bumpV = (viewMatrix * vec4(gR, 0.0)).xyz;
        normal = normalize(normal - bumpV * 3.2);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float wetBR = 1.0 - smoothstep(0.45, 1.85, vRockW.y);
        roughnessFactor = mix(0.86, 0.16, wetBR);`
      );
  };
  disposables.push(rockMat);

  // =========================================================================
  // 3. SCULPTED FLARED VOLCANIC SEA ARCH (Keyhole aligned with Golden Hour sun!)
  // =========================================================================
  const archCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(25.2, -2.5, 16.5),
    new THREE.Vector3(23.0, 5.8, 18.8),
    new THREE.Vector3(18.6, 10.1, 21.8),
    new THREE.Vector3(14.5, 6.2, 24.4),
    new THREE.Vector3(12.6, -2.8, 25.8),
  ]);
  const tubSegs = 64;
  const radSegs = 28;
  const archGeo = new THREE.TubeGeometry(archCurve, tubSegs, 1.0, radSegs, false);
  const apos = archGeo.attributes.position;
  for (let i = 0; i <= tubSegs; i++) {
    const t = i / tubSegs;
    const center = archCurve.getPointAt(t);
    // Massive flared basalt buttresses at submerged bases tapering to an organic craggy keystone
    const edgeFactor = Math.abs(t - 0.5) * 2.0; // 0 at keystone, 1 at base
    const baseRadius = 1.65 + Math.pow(edgeFactor, 1.65) * 2.75;
    for (let j = 0; j <= radSegs; j++) {
      const idx = i * (radSegs + 1) + j;
      const rx = apos.getX(idx) - center.x;
      const ry = apos.getY(idx) - center.y;
      const rz = apos.getZ(idx) - center.z;
      // Flatten keystone slightly into a natural stone lintel + ridged volcanic crag displacement
      const wx = center.x + rx * baseRadius * 1.18;
      const wy = center.y + ry * baseRadius * (0.78 + 0.25 * edgeFactor);
      const wz = center.z + rz * baseRadius * 1.18;
      const crag = ridged2(wx * 0.24 + 1.7, wz * 0.24 + wy * 0.22, 3);
      const fine = fbm2(wx * 0.52, wz * 0.52 + wy * 0.45, 2);
      const disp = 0.72 + 0.54 * crag + 0.18 * fine;
      apos.setXYZ(
        idx,
        center.x + rx * baseRadius * 1.18 * disp,
        center.y + ry * baseRadius * (0.78 + 0.25 * edgeFactor) * disp,
        center.z + rz * baseRadius * 1.18 * disp
      );
    }
  }
  archGeo.computeVertexNormals();
  disposables.push(archGeo);
  const seaArch = new THREE.Mesh(archGeo, rockMat);
  seaArch.castShadow = true;
  seaArch.receiveShadow = true;
  seaArch.layers.enable(1);
  scene.add(seaArch);

  // Welded buttress boulders anchoring both submerged legs of the sea arch + left cliff outcrops
  const buttressRocks = [
    { x: 25.4, z: 16.2, r: 4.2, h: 3.8, yOff: 0.4 },
    { x: 23.6, z: 14.5, r: 3.1, h: 2.6, yOff: 0.2 },
    { x: 12.2, z: 26.2, r: 3.9, h: 3.5, yOff: 0.5 },
    { x: 10.6, z: 27.6, r: 2.5, h: 2.1, yOff: 0.1 },
    // Left headland ridge basalt outcrops (breaks smooth terrain silhouette)
    { x: -34.0, z: 8.0, r: 5.5, h: 4.8, yOff: -0.6 },
    { x: -38.5, z: 14.0, r: 6.2, h: 5.6, yOff: -0.8 },
    { x: -29.0, z: 5.5, r: 3.8, h: 2.8, yOff: -0.4 },
  ];
  buttressRocks.forEach((b, idx) => {
    const g = createBoulderGeometry(b.r, b.h, idx * 11.7 + 5.3);
    disposables.push(g);
    const m = new THREE.Mesh(g, rockMat);
    const by = Math.max(-1.6, beachHeight(b.x, b.z));
    m.position.set(b.x, by + b.yOff, b.z);
    m.rotation.set(0.08 * (rng() - 0.5), rng() * Math.PI * 2, 0.08 * (rng() - 0.5));
    m.castShadow = true;
    m.receiveShadow = true;
    m.layers.enable(1);
    scene.add(m);
  });

  // Tide boulders seated firmly into wet sand & surf (never floating!)
  TIDE_BOULDERS.forEach((b, idx) => {
    const g = createBoulderGeometry(b.r, b.h, idx * 7.3 + 2.1);
    disposables.push(g);
    const m = new THREE.Mesh(g, rockMat);
    const by = beachHeight(b.x, b.z);
    m.position.set(b.x, by - b.h * 0.06, b.z);
    m.rotation.set(0.06 * (rng() - 0.5), rng() * Math.PI * 2, 0.06 * (rng() - 0.5));
    m.castShadow = true;
    m.receiveShadow = true;
    m.layers.enable(1);
    scene.add(m);
  });

  // =========================================================================
  // 4. HERO CURVED COCONUT PALMS (Horizontal Bark Rings + 16 Lush Layered Fronds)
  // =========================================================================
  const palmSpecs = [
    // Right sunward hero grove — directly silhouettes against the Golden Hour sun in View 2!
    { x: 11.8, z: -8.2, h: 9.2, leanX: -2.2, leanZ: 3.2, rot: 0.4 },
    { x: 14.5, z: -6.8, h: 10.6, leanX: -1.6, leanZ: 3.8, rot: 1.7 },
    { x: 17.4, z: -8.8, h: 9.0, leanX: -2.0, leanZ: 2.8, rot: 2.8 },
    { x: 8.6, z: -11.4, h: 8.4, leanX: -1.6, leanZ: 2.3, rot: 4.1 },
    { x: 20.2, z: -6.2, h: 11.4, leanX: -2.6, leanZ: 3.1, rot: 0.9 },
    { x: 15.6, z: -13.6, h: 10.2, leanX: -1.2, leanZ: 2.4, rot: 3.4 },
    { x: 23.5, z: -10.5, h: 9.6, leanX: -2.2, leanZ: 2.6, rot: 5.2 },
    { x: 26.4, z: -4.4, h: 10.0, leanX: -3.0, leanZ: 2.7, rot: 2.1 },
    { x: 4.6, z: -14.8, h: 8.8, leanX: 0.9, leanZ: 2.4, rot: 1.2 },
    // Left cove dune framing palms
    { x: -19.8, z: -11.5, h: 10.2, leanX: 2.5, leanZ: 2.8, rot: 0.5 },
    { x: -23.5, z: -9.2, h: 11.0, leanX: 3.1, leanZ: 2.2, rot: 2.6 },
    { x: -16.8, z: -15.2, h: 8.6, leanX: 1.8, leanZ: 2.0, rot: 4.8 },
    { x: -27.2, z: -13.6, h: 9.4, leanX: 2.1, leanZ: 1.9, rot: 3.9 },
  ];

  const trunkMat = new THREE.MeshStandardMaterial({
    map: barkMaps.map,
    bumpMap: barkMaps.bumpMap,
    bumpScale: 0.085,
    roughness: 0.88,
    metalness: 0.0,
    color: new THREE.Color(0xc4b5a2),
  });
  const frondMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.44,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  frondMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uSunDir = skyUniforms.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vTip;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTip = uv.x;
        float sway = sin(uTime * 1.4 + position.z * 0.65 + modelMatrix[3].x * 0.4) * 0.16 * uv.x * uv.x;
        float flutter = cos(uTime * 2.6 + position.x * 2.2 + modelMatrix[3].z * 0.5) * 0.045 * uv.x;
        transformed.y += sway * 0.55 + flutter;
        transformed.x += sway;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nvarying float vTip;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Rich deep tropical coconut frond green with warm sunlit leaf tips
        diffuseColor.rgb = mix(vec3(0.075, 0.20, 0.055), vec3(0.18, 0.34, 0.085), vTip);`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 leafV = normalize(vViewPosition);
        float backLit = pow(clamp(dot(-leafV, normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz)), 0.0, 1.0), 3.2);
        gl_FragColor.rgb += vec3(0.24, 0.32, 0.06) * backLit * (0.30 + 0.70 * vTip);
        #include <dithering_fragment>`
      );
  };

  // Identical wind-swaying black occlusion shader for God-Ray mask pass
  const frondOccludeMat = new THREE.ShaderMaterial({
    uniforms: { uTime: windUniforms.uTime },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      void main() {
        vec3 p = position;
        float sway = sin(uTime * 1.4 + p.z * 0.65 + modelMatrix[3].x * 0.4) * 0.16 * uv.x * uv.x;
        float flutter = cos(uTime * 2.6 + p.x * 2.2 + modelMatrix[3].z * 0.5) * 0.045 * uv.x;
        p.y += sway * 0.55 + flutter;
        p.x += sway;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }',
  });

  const cocoMat = new THREE.MeshStandardMaterial({ color: 0x4f3920, roughness: 0.72 });
  const cocoGeo = new THREE.SphereGeometry(0.18, 10, 8);
  const frondGeo = createPalmFrondGeometry(4.9, 28);
  disposables.push(trunkMat, frondMat, frondOccludeMat, cocoMat, cocoGeo, frondGeo);

  palmSpecs.forEach((p) => {
    const baseY = beachHeight(p.x, p.z) - 0.45;
    const p0 = new THREE.Vector3(0, 0, 0);
    const p1 = new THREE.Vector3(p.leanX * 0.24, p.h * 0.36, p.leanZ * 0.24);
    const p2 = new THREE.Vector3(p.leanX * 0.72, p.h * 0.74, p.leanZ * 0.72);
    const p3 = new THREE.Vector3(p.leanX, p.h, p.leanZ);
    const curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);

    const segs = 26;
    const trunkRadSegs = 16;
    const tGeo = new THREE.TubeGeometry(curve, segs, 0.23, trunkRadSegs, false);
    const tpos = tGeo.attributes.position;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const center = curve.getPointAt(t);
      // Flared root bole at bottom tapering smoothly to crown neck
      const rootFlare = Math.exp(-t * 10.0) * 0.72;
      const taper = 1.25 * Math.pow(1 - t, 1.45) + 0.54 + rootFlare;
      for (let j = 0; j <= trunkRadSegs; j++) {
        const idx = i * (trunkRadSegs + 1) + j;
        const vx = tpos.getX(idx) - center.x;
        const vy = tpos.getY(idx) - center.y;
        const vz = tpos.getZ(idx) - center.z;
        tpos.setXYZ(idx, center.x + vx * taper, center.y + vy * taper, center.z + vz * taper);
      }
    }
    tGeo.computeVertexNormals();
    disposables.push(tGeo);

    const palmGroup = new THREE.Group();
    palmGroup.position.set(p.x, baseY, p.z);

    const trunk = new THREE.Mesh(tGeo, trunkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    trunk.layers.enable(1);
    palmGroup.add(trunk);

    // 16 layered fronds across 3 natural tiers (upper shoots, arching mid crown, lower drooping fronds)
    const crown = new THREE.Group();
    crown.position.copy(p3);
    const tiers = [
      { count: 4, pitchBase: -0.58, pitchVar: 0.16, scale: 0.72, offset: 0.1 },
      { count: 6, pitchBase: -0.14, pitchVar: 0.18, scale: 1.02, offset: 0.55 },
      { count: 6, pitchBase: 0.28, pitchVar: 0.20, scale: 1.08, offset: 1.05 },
    ];
    tiers.forEach((tier) => {
      for (let f = 0; f < tier.count; f++) {
        const angle = p.rot + (f * Math.PI * 2) / tier.count + tier.offset + (rng() - 0.5) * 0.25;
        const fm = new THREE.Mesh(frondGeo, frondMat);
        fm.rotation.order = 'YXZ';
        fm.rotation.y = angle;
        fm.rotation.x = tier.pitchBase + (rng() - 0.5) * tier.pitchVar;
        fm.rotation.z = (rng() - 0.5) * 0.16;
        fm.scale.setScalar(tier.scale * (0.90 + rng() * 0.20));
        fm.castShadow = true;
        fm.receiveShadow = true;
        fm.layers.enable(1);
        fm.userData.occludeMaterial = frondOccludeMat;
        crown.add(fm);
      }
    });

    for (let c = 0; c < 5; c++) {
      const ca = (c / 5) * Math.PI * 2 + p.rot;
      const nut = new THREE.Mesh(cocoGeo, cocoMat);
      nut.position.set(Math.cos(ca) * 0.24, -0.26 - (c % 2) * 0.11, Math.sin(ca) * 0.24);
      nut.scale.set(0.88, 1.12, 0.88);
      crown.add(nut);
    }

    palmGroup.add(crown);
    scene.add(palmGroup);
  });

  // =========================================================================
  // 5. SUN-BLEACHED HALF-BURIED DRIFTWOOD LOGS
  // =========================================================================
  const driftwoodMat = new THREE.MeshStandardMaterial({
    map: woodMaps.map,
    bumpMap: woodMaps.bumpMap,
    bumpScale: 0.06,
    roughness: 0.92,
    metalness: 0.0,
    color: new THREE.Color(0xb8afa2),
  });
  disposables.push(driftwoodMat);

  const driftwoodSpecs = [
    { x: 2.6, z: -5.8, len: 3.1, rad: 0.16, rotY: 0.62 },
    { x: 9.8, z: -4.6, len: 2.6, rad: 0.14, rotY: 1.15 },
    { x: -16.5, z: -6.2, len: 2.8, rad: 0.15, rotY: -0.35 },
  ];
  driftwoodSpecs.forEach((dw) => {
    const dc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-dw.len * 0.5, -0.08, 0),
      new THREE.Vector3(-dw.len * 0.15, 0.05, 0.14),
      new THREE.Vector3(dw.len * 0.2, 0.02, -0.1),
      new THREE.Vector3(dw.len * 0.5, -0.06, 0.06),
    ]);
    const dg = new THREE.TubeGeometry(dc, 14, dw.rad, 10, false);
    disposables.push(dg);
    const dm = new THREE.Mesh(dg, driftwoodMat);
    // Half-buried organically into the sand berm
    dm.position.set(dw.x, beachHeight(dw.x, dw.z) + dw.rad * 0.05, dw.z);
    dm.rotation.y = dw.rotY;
    dm.castShadow = true;
    dm.receiveShadow = true;
    scene.add(dm);
  });

  // =========================================================================
  // 6. NATURAL CLUMPED COASTAL DUNE GRASS TUFTS (460 multi-blade tussocks)
  // =========================================================================
  const tuftGeo = createGrassTuftGeometry(888);
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vBladeT;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBladeT = uv.y;
        vec4 iPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float w = sin(uTime * 1.9 + iPos.x * 0.35 + iPos.z * 0.25) * 0.22 * uv.y * uv.y;
        transformed.x += w;
        transformed.z += w * 0.45;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBladeT;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Darker root shadow transitioning to sun-warmed coastal straw tips
        diffuseColor.rgb *= mix(0.58, 1.18, vBladeT);`
      );
  };
  disposables.push(tuftGeo, grassMat);

  const tuftCount = 460;
  const grassInst = new THREE.InstancedMesh(tuftGeo, grassMat, tuftCount);
  grassInst.receiveShadow = true;
  let gIdx = 0;
  for (let attempt = 0; attempt < 5000 && gIdx < tuftCount; attempt++) {
    const gx = (rng() - 0.5) * 74;
    const gz = -13.0 - rng() * 28;
    const gy = beachHeight(gx, gz);
    if (gy < 1.55 || gy > 9.0) continue;
    // Cluster naturally into coastal dune grass colonies
    const cl = fbm2(gx * 0.14 + 2.3, gz * 0.14 - 1.1, 2);
    if (cl < 0.02) continue;
    dummy.position.set(gx, gy - 0.06, gz);
    dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.16);
    const sc = 0.75 + rng() * 0.85;
    dummy.scale.set(sc, sc * (0.8 + rng() * 0.5), sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(gIdx, dummy.matrix);
    // Warm sea-oats straw + muted coastal olive palette
    const straw = rng();
    cTmp.setHSL(0.14 + straw * 0.10, 0.30 + rng() * 0.16, 0.24 + rng() * 0.16);
    grassInst.setColorAt(gIdx, cTmp);
    gIdx++;
  }
  grassInst.count = gIdx;
  grassInst.instanceMatrix.needsUpdate = true;
  grassInst.instanceColor.needsUpdate = true;
  scene.add(grassInst);

  // =========================================================================
  // 7. SOARING SEABIRDS
  // =========================================================================
  const birdMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d8, roughness: 0.65, side: THREE.DoubleSide });
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 0, 0.14,
        0, 0, -0.14,
        0.55, 0.05, -0.02,
        0.55, 0.05, -0.02,
        0, 0, -0.14,
        1.15, -0.06, -0.18,
      ],
      3
    )
  );
  wingGeo.computeVertexNormals();
  const bodyGeo = new THREE.ConeGeometry(0.08, 0.62, 6);
  bodyGeo.rotateX(Math.PI / 2);
  disposables.push(birdMat, wingGeo, bodyGeo);

  const birds = [];
  for (let i = 0; i < 10; i++) {
    const root = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, birdMat);
    const lw = new THREE.Mesh(wingGeo, birdMat);
    const rw = new THREE.Mesh(wingGeo, birdMat);
    rw.scale.x = -1;
    root.add(body, lw, rw);
    scene.add(root);
    birds.push({
      root,
      lw,
      rw,
      cx: 6 + (rng() - 0.5) * 26,
      cz: 10 + (rng() - 0.5) * 24,
      radius: 11 + rng() * 16,
      alt: 10.5 + rng() * 11,
      speed: 0.18 + rng() * 0.14,
      phase: rng() * Math.PI * 2,
      flapFreq: 4.4 + rng() * 1.4,
    });
  }

  // =========================================================================
  // 8. SUBTLE SUNLIT COASTAL MIST / SEA-SPRAY MOTES
  // =========================================================================
  const moteCount = 240;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = (rng() - 0.5) * 60;
    motePos[i * 3 + 1] = 0.6 + rng() * 11.0;
    motePos[i * 3 + 2] = -15 + rng() * 42;
    moteSeed[i] = rng();
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 1));

  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: windUniforms.uTime,
      uColor: { value: new THREE.Vector3(0.95, 0.72, 0.44) },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uPixelRatio;
      attribute float aSeed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.35 + aSeed * 18.0) * 1.5;
        p.y += cos(uTime * 0.28 + aSeed * 12.0) * 0.5;
        p.z += sin(uTime * 0.22 + aSeed * 9.0) * 1.1;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mv.z, 1.0);
        gl_PointSize = clamp((13.0 + 14.0 * aSeed) * uPixelRatio / dist, 1.2, 5.5);
        vAlpha = smoothstep(52.0, 10.0, dist) * (0.09 + 0.12 * sin(uTime * 1.1 + aSeed * 20.0) * 0.5 + 0.08);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        if (r > 0.5) discard;
        float soft = pow(1.0 - r * 2.0, 2.4);
        gl_FragColor = vec4(uColor, soft * vAlpha);
      }
    `,
  });
  disposables.push(moteGeo, moteMat);
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.userData.skipOcclude = true;
  scene.add(motes);

  return {
    windUniforms,
    lanternLights,
    moteMat,
    motes,
    pilingCoords,
    update(time, pixelRatio) {
      windUniforms.uTime.value = time;
      moteMat.uniforms.uPixelRatio.value = pixelRatio;
      for (let i = 0; i < birds.length; i++) {
        const b = birds[i];
        const ang = b.phase + time * b.speed;
        const x = b.cx + Math.cos(ang) * b.radius;
        const z = b.cz + Math.sin(ang) * b.radius;
        const y = b.alt + Math.sin(ang * 2.0 + b.phase) * 1.2;
        b.root.position.set(x, y, z);
        b.root.rotation.y = -ang;
        b.root.rotation.z = 0.24;
        const glideCycle = Math.sin(time * 0.55 + b.phase);
        const flap = glideCycle > -0.15 ? Math.sin(time * b.flapFreq + b.phase) * 0.58 : 0.12;
        b.lw.rotation.z = flap;
        b.rw.rotation.z = -flap;
      }
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}

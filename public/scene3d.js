// 빅딜 3D 테이블: 우주 한가운데 원목 책상과 게임 보드.
// 필요할 때만 다시 그린다(애니메이션·카메라 이동 중에만 연속 렌더링).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COMPANIES, COLS, ROWS, TILE_COUNT, tileLabel } from '/shared/constants.js';

const PLATE_TOP = 0.12;
const TILE_H = 0.26;
const TILE_Y = PLATE_TOP + TILE_H / 2;
const IVORY = new THREE.Color('#cdc3ae');
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const FONT = "'IBM Plex Sans KR', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";

const cellX = (t) => (t % COLS) - (COLS - 1) / 2;
const cellZ = (t) => Math.floor(t / COLS) - (ROWS - 1) / 2;

export const QUALITY_PRESETS = {
  high: { pixelRatio: 2, shadows: 2048, ao: true, bloom: true, samples: 4, stars: 7000 },
  medium: { pixelRatio: 1.5, shadows: 1024, ao: false, bloom: true, samples: 4, stars: 5000 },
  low: { pixelRatio: 1, shadows: 0, ao: false, bloom: false, samples: 0, stars: 3000 },
};

// ---------------------------------------------------------------- 텍스처
function rand(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function woodTextures() {
  const W = 2048, H = 1448, PLANKS = 6;
  const color = document.createElement('canvas'); color.width = W; color.height = H;
  const rough = document.createElement('canvas'); rough.width = W; rough.height = H;
  const c = color.getContext('2d'), r = rough.getContext('2d');
  const R = rand(7);
  r.fillStyle = '#6a6a6a'; r.fillRect(0, 0, W, H);
  const ph = H / PLANKS;
  for (let p = 0; p < PLANKS; p++) {
    const y0 = p * ph;
    const hue = 22 + R() * 6, light = 23 + R() * 7;
    const g = c.createLinearGradient(0, y0, 0, y0 + ph);
    g.addColorStop(0, `hsl(${hue} 48% ${light + 3}%)`);
    g.addColorStop(0.5, `hsl(${hue} 52% ${light}%)`);
    g.addColorStop(1, `hsl(${hue} 48% ${light - 3}%)`);
    c.fillStyle = g; c.fillRect(0, y0, W, ph);
    const shift = R() * W;
    // 나뭇결
    for (let i = 0; i < 150; i++) {
      const yy = y0 + R() * ph;
      const amp = 2 + R() * 10, f1 = 0.002 + R() * 0.004, f2 = 0.01 + R() * 0.02, phs = R() * 6.28;
      const dark = R() < 0.6;
      c.strokeStyle = dark ? `rgba(40,20,8,${0.06 + R() * 0.16})` : `rgba(255,210,160,${0.03 + R() * 0.06})`;
      c.lineWidth = 0.6 + R() * 2.4;
      r.strokeStyle = `rgba(${dark ? 200 : 60},${dark ? 200 : 60},${dark ? 200 : 60},0.25)`;
      r.lineWidth = c.lineWidth;
      for (const ctx of [c, r]) {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 16) {
          const y = yy + Math.sin((x + shift) * f1 + phs) * amp + Math.sin(x * f2) * amp * 0.25;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
    // 옹이
    if (R() < 0.7) {
      const kx = R() * W, ky = y0 + ph * (0.3 + R() * 0.4);
      for (let k = 12; k > 0; k--) {
        c.strokeStyle = `rgba(35,16,6,${0.05 + 0.03 * (12 - k) / 12})`;
        c.lineWidth = 2;
        c.beginPath(); c.ellipse(kx, ky, k * 9, k * 3.2, 0, 0, Math.PI * 2); c.stroke();
      }
      c.fillStyle = 'rgba(30,12,4,.5)'; c.beginPath(); c.ellipse(kx, ky, 12, 5, 0, 0, Math.PI * 2); c.fill();
    }
    // 판자 이음새
    c.fillStyle = 'rgba(15,7,2,.85)'; c.fillRect(0, y0, W, 3);
    r.fillStyle = '#ffffff'; r.fillRect(0, y0, W, 3);
  }
  // 미세 노이즈
  const img = c.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (R() - 0.5) * 10;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughMap = new THREE.CanvasTexture(rough);
  return { map, roughMap };
}

function boardTexture() {
  const U = 200, M = 0.4;
  const W = (COLS + 2 * M) * U, H = (ROWS + 2 * M) * U;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#1d242d'); g.addColorStop(1, '#161c23');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // 금색 테두리
  c.strokeStyle = 'rgba(214,176,92,.55)'; c.lineWidth = 6;
  c.strokeRect(M * U * 0.35, M * U * 0.35, W - M * U * 0.7, H - M * U * 0.7);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let r = 0; r < ROWS; r++) {
    for (let col = 0; col < COLS; col++) {
      const x = (M + col) * U, y = (M + r) * U, p = U * 0.05, s = U - 2 * p;
      c.fillStyle = '#0f1318';
      c.beginPath(); c.roundRect(x + p, y + p, s, s, 16); c.fill();
      c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 3;
      c.beginPath(); c.roundRect(x + p + 2, y + p + 2, s - 4, s - 4, 14); c.stroke();
      c.fillStyle = '#4f5c6a';
      c.font = `600 56px ${MONO}`;
      c.fillText(tileLabel(r * COLS + col), x + U / 2, y + U / 2 + 2);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 보드 바닥의 아주 고운 펠트 질감(범프맵) */
function feltBump() {
  const S = 512;
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const c = cv.getContext('2d');
  const img = c.createImageData(S, S);
  const R = rand(77);
  for (let i = 0; i < S * S; i++) {
    const v = 128 + (R() - 0.5) * 70;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  // 천의 결처럼 살짝 번지게
  c.globalAlpha = 0.5; c.filter = 'blur(1px)'; c.drawImage(cv, 0, 0); c.filter = 'none'; c.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 4.5);
  return t;
}

function labelAtlas() {
  const S = 128;
  const cv = document.createElement('canvas'); cv.width = COLS * S; cv.height = ROWS * S;
  const c = cv.getContext('2d');
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `600 46px ${MONO}`;
  c.fillStyle = 'rgba(20,18,15,.62)';
  for (let t = 0; t < TILE_COUNT; t++) {
    const col = t % COLS, r = Math.floor(t / COLS);
    c.fillText(tileLabel(t), col * S + S / 2, r * S + S / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// 회사 이름표: 배경 상자 없이 글씨만. 어두운 외곽선과 그림자로 어떤 배경 위에서도 읽히게 한다
function textSprite(text, { color = '#fff', accent }) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
  const c = cv.getContext('2d');
  c.font = `700 60px ${FONT}`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = c.measureText(text).width;
  const x = 256 + (accent ? 16 : 0);
  if (accent) {
    c.fillStyle = accent;
    c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 8;
    c.beginPath(); c.arc(x - w / 2 - 30, 66, 13, 0, Math.PI * 2); c.fill();
  }
  c.lineJoin = 'round';
  c.shadowColor = 'rgba(0,0,0,.75)'; c.shadowBlur = 14;
  c.strokeStyle = 'rgba(8,10,14,.85)'; c.lineWidth = 12;
  c.strokeText(text, x, 68);
  c.shadowBlur = 0;
  c.fillStyle = color;
  c.fillText(text, x, 68);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(1.5, 0.375, 1);
  return sp;
}

// ---------------------------------------------------------------- 우주
function makeSpace(scene, starCount) {
  const group = new THREE.Group();
  const nebula = new THREE.Mesh(
    new THREE.SphereGeometry(500, 64, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {},
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        varying vec3 vDir;
        float h(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        float n(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
          return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                     mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
        float fbm(vec3 p){ float a=.5, s=0.0; for(int i=0;i<6;i++){ s+=a*n(p); p*=2.03; a*=.5; } return s; }
        void main(){
          vec3 d = normalize(vDir);
          vec3 band = normalize(vec3(0.35, 0.55, -0.75));
          float b = exp(-pow(dot(d, band) / 0.28, 2.0));
          float f = fbm(d * 3.2);
          float f2 = fbm(d * 7.0 + 4.0);
          float dust = smoothstep(0.45, 0.85, fbm(d * 5.0 + 9.0));
          vec3 col = vec3(0.004, 0.006, 0.016);
          col += vec3(0.10, 0.06, 0.20) * pow(f, 3.0) * 1.4;
          col += vec3(0.03, 0.10, 0.16) * pow(f2, 4.0) * 1.6;
          col += vec3(0.26, 0.20, 0.30) * b * pow(f, 2.0) * (1.0 - dust * 0.85);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  group.add(nebula);

  const R = rand(42);
  const pos = new Float32Array(starCount * 3), col = new Float32Array(starCount * 3), size = new Float32Array(starCount);
  const band = new THREE.Vector3(0.35, 0.55, -0.75).normalize();
  for (let i = 0; i < starCount; i++) {
    let v;
    // 은하수 띠에 별을 더 많이
    for (;;) {
      v = new THREE.Vector3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1);
      if (v.lengthSq() > 1 || v.lengthSq() < 0.01) continue;
      v.normalize();
      if (R() < 0.35 + 0.65 * Math.exp(-((v.dot(band) / 0.3) ** 2))) break;
    }
    v.multiplyScalar(380 + R() * 60);
    pos.set([v.x, v.y, v.z], i * 3);
    const tint = R();
    const c = tint < 0.15 ? [1.0, 0.82, 0.65] : tint < 0.35 ? [0.7, 0.8, 1.0] : [1, 1, 1];
    const bright = R() < 0.015 ? 3.5 : 0.35 + R() ** 3 * 1.4;
    col.set(c.map((x) => x * bright), i * 3);
    size[i] = 1.0 + R() ** 4 * 3.0 + (bright > 3 ? 2 : 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const stars = new THREE.Points(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uPR: { value: 1 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float uPR;
      void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * uPR; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC;
      void main(){ vec2 p = gl_PointCoord - .5; float d = length(p); float a = smoothstep(.5, 0.0, d); a = a*a; gl_FragColor = vec4(vC * a, a); }`,
  }));
  group.add(stars);

  // 고리 달린 가스 행성 (오른쪽에서 빛을 받아 초승달처럼 보인다)
  const sun = new THREE.Vector3(1, 0.35, 0.25).normalize();
  const noiseGLSL = `
    float h3(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
    float n3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
      return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
    float fbm3(vec3 p){ float a=.5, s=0.0; for(int i=0;i<5;i++){ s+=a*n3(p); p*=2.1; a*=.5; } return s; }`;
  const R0 = 46;
  const planet = new THREE.Mesh(new THREE.SphereGeometry(R0, 96, 64), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun } },
    vertexShader: `varying vec3 vN; varying vec3 vObj; varying vec3 vW;
      void main(){ vObj = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uSun; varying vec3 vN; varying vec3 vObj; varying vec3 vW; ${noiseGLSL}
      void main(){
        vec3 p = normalize(vObj);
        float turb = fbm3(p * 3.0) * 0.35;
        float lat = p.y + turb * 0.25;
        float bands = 0.5 + 0.5 * sin(lat * 24.0 + fbm3(p * vec3(1.0, 6.0, 1.0)) * 4.0);
        float fine = fbm3(vec3(p.x * 2.0, lat * 40.0, p.z * 2.0));
        vec3 c1 = vec3(0.62, 0.42, 0.28), c2 = vec3(0.90, 0.78, 0.60), c3 = vec3(0.45, 0.30, 0.24);
        vec3 col = mix(c1, c2, bands);
        col = mix(col, c3, smoothstep(0.55, 0.8, fine) * 0.6);
        // 큰 폭풍 반점
        float spot = smoothstep(0.22, 0.0, length(vec2(atan(p.z, p.x) - 0.9, (p.y + 0.28) * 2.2)));
        col = mix(col, vec3(0.75, 0.36, 0.22), spot * 0.8);
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float d = dot(N, uSun);
        float lit = smoothstep(-0.12, 0.35, d);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 outc = col * lit * 1.15 + vec3(0.35, 0.55, 1.0) * rim * smoothstep(-0.3, 0.4, d) * 1.4;
        gl_FragColor = vec4(outc, 1.0);
      }`,
  }));
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(R0 * 1.07, 64, 32), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun } }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uSun; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 V = normalize(cameraPosition - vW); float f = pow(1.0 - abs(dot(normalize(vN), V)), 2.0);
        float l = smoothstep(-0.4, 0.5, dot(-normalize(vN), uSun));
        float a = smoothstep(0.0, 1.0, f) * (1.0 - f) * 4.0;
        gl_FragColor = vec4(vec3(0.35, 0.6, 1.0) * a * l * 0.9, 1.0); }`,
  }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(R0 * 1.35, R0 * 2.25, 160, 1), new THREE.ShaderMaterial({
    uniforms: { uIn: { value: R0 * 1.35 }, uOut: { value: R0 * 2.25 } },
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uIn; uniform float uOut; varying vec3 vP; ${noiseGLSL}
      void main(){ float r = (length(vP.xy) - uIn) / (uOut - uIn);
        float b = n3(vec3(r * 60.0, 0.0, 0.0)) * 0.6 + n3(vec3(r * 180.0, 3.0, 0.0)) * 0.4;
        float gap = smoothstep(0.02, 0.0, abs(r - 0.62));
        float a = smoothstep(0.0, 0.06, r) * smoothstep(1.0, 0.85, r) * (0.25 + 0.75 * b) * (1.0 - gap * 0.9);
        vec3 col = mix(vec3(0.78, 0.68, 0.55), vec3(0.95, 0.88, 0.74), b);
        gl_FragColor = vec4(col * 0.75, a * 0.75); }`,
  }));
  ring.rotation.x = Math.PI / 2 - 0.42;
  ring.rotation.y = 0.25;
  const pg = new THREE.Group();
  pg.add(planet, atmo, ring);
  pg.position.set(67, -148, -364);
  pg.scale.setScalar(0.62);
  pg.rotation.z = 0.35;
  group.add(pg);

  scene.add(group);
  return { group, stars };
}

// ---------------------------------------------------------------- 회사 본사 건물
function hqGeometry(i) {
  const parts = [];
  const add = (g, x, y, z) => { g.translate(x, y, z); parts.push(g); };
  switch (i) {
    case 0: // 둥근 탑 + 돔
      add(new THREE.CylinderGeometry(0.26, 0.3, 1.1, 32), 0, 0.55, 0);
      add(new THREE.SphereGeometry(0.26, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.1, 0);
      add(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 32), 0, 0.04, 0);
      break;
    case 1: // 계단식 블록
      add(new RoundedBoxGeometry(0.62, 0.45, 0.62, 2, 0.03), 0, 0.225, 0);
      add(new RoundedBoxGeometry(0.48, 0.4, 0.48, 2, 0.03), 0, 0.65, 0);
      add(new RoundedBoxGeometry(0.34, 0.35, 0.34, 2, 0.03), 0, 1.02, 0);
      break;
    case 2: // 가는 빌딩 + 첨탑
      add(new RoundedBoxGeometry(0.4, 1.25, 0.4, 2, 0.03), 0, 0.625, 0);
      add(new THREE.ConeGeometry(0.14, 0.45, 4), 0, 1.47, 0);
      add(new RoundedBoxGeometry(0.56, 0.1, 0.56, 2, 0.03), 0, 0.05, 0);
      break;
    case 3: // 원통 + 링
      add(new THREE.CylinderGeometry(0.22, 0.22, 1.3, 32), 0, 0.65, 0);
      for (const y of [0.35, 0.75, 1.15]) add(new THREE.TorusGeometry(0.27, 0.035, 12, 40).rotateX(Math.PI / 2), 0, y, 0);
      add(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 32), 0, 0.04, 0);
      break;
    case 4: // 피라미드 탑
      add(new THREE.CylinderGeometry(0.06, 0.42, 1.2, 4).rotateY(Math.PI / 4), 0, 0.6, 0);
      add(new RoundedBoxGeometry(0.62, 0.1, 0.62, 2, 0.03), 0, 0.05, 0);
      break;
    case 5: // 넓은 기단 + 높은 탑 + 안테나
      add(new RoundedBoxGeometry(0.66, 0.3, 0.5, 2, 0.04), 0, 0.15, 0);
      add(new RoundedBoxGeometry(0.32, 1.2, 0.32, 2, 0.03), 0, 0.9, 0);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), 0, 1.7, 0);
      break;
    default: // 쌍둥이 탑 + 연결 다리
      add(new RoundedBoxGeometry(0.24, 1.35, 0.3, 2, 0.03), -0.16, 0.675, 0);
      add(new RoundedBoxGeometry(0.24, 1.1, 0.3, 2, 0.03), 0.16, 0.55, 0);
      add(new RoundedBoxGeometry(0.2, 0.08, 0.2, 1, 0.02), 0, 0.78, 0);
      add(new RoundedBoxGeometry(0.62, 0.08, 0.42, 2, 0.03), 0, 0.04, 0);
  }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

function hqTopY(i) { return [1.36, 1.2, 1.7, 1.3, 1.2, 1.9, 1.35][i] ?? 1.4; }

// ---------------------------------------------------------------- 메인
export function createScene(container, { onCellClick, onCellHover, onEvent, quality: initialQuality = 'medium' } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'stage-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#010207');
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.22;

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
  const HOME_POS = new THREE.Vector3(0, 12.8, 18.5);
  const HOME_TARGET = new THREE.Vector3(0, -0.4, -1.6);
  camera.position.set(6, 34, 42);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 6;
  controls.maxDistance = 34;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.28;
  controls.screenSpacePanning = true;
  controls.enabled = false; // 인트로가 끝나면 켜짐

  // 조명: 머리 위 스포트라이트가 책상을 비추고 주변은 어둠 속으로
  const spot = new THREE.SpotLight('#ffe3c2', 1050, 0, 0.62, 0.6, 2);
  spot.position.set(2.5, 17, 7);
  spot.target.position.set(0, 0, -0.5);
  spot.shadow.bias = -0.00015;
  spot.shadow.normalBias = 0.02;
  spot.shadow.camera.near = 6;
  spot.shadow.camera.far = 40;
  scene.add(spot, spot.target);
  const rim = new THREE.DirectionalLight('#8fb0ff', 0.55);
  rim.position.set(-10, 6, -12);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight('#2a3a66', '#000000', 0.35));

  // 책상
  const wood = woodTextures();
  for (const t of [wood.map, wood.roughMap]) t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const tableMat = new THREE.MeshPhysicalMaterial({
    map: wood.map, roughnessMap: wood.roughMap, roughness: 0.78, clearcoat: 0.55, clearcoatRoughness: 0.28,
  });
  const table = new THREE.Mesh(new RoundedBoxGeometry(20.5, 0.9, 15, 6, 0.3), tableMat);
  table.position.y = -0.45;
  table.receiveShadow = true;
  table.castShadow = true;
  scene.add(table);
  // 실사 오크 판자 텍스처(Poly Haven oak_wood_planks, CC0). 다 불러오기 전에는 코드로 만든 나뭇결을 쓴다.
  {
    const loader = new THREE.TextureLoader();
    // WebP로 압축(원본 7.9MB → 약 0.95MB): 색·노멀 2K, 거칠기 1K
    const files = { diff: 'oak_diff_2k.webp', nor_gl: 'oak_nor_gl_2k.webp', rough: 'oak_rough_1k.webp' };
    const load = (name, srgb) => new Promise((res, rej) => loader.load(`/assets/oak/${files[name]}`, (t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1.7, 1.25); // 텍스처 한 장 ≈ 1.2m, 책상 ≈ 2m × 1.5m
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      res(t);
    }, undefined, rej));
    Promise.all([load('diff', true), load('nor_gl'), load('rough')]).then(([map, normalMap, roughnessMap]) => {
      Object.assign(tableMat, { map, normalMap, roughnessMap, roughness: 1 });
      tableMat.color.set('#b8865e'); // 진한 바니시 색조
      tableMat.normalScale.set(0.8, 0.8);
      tableMat.needsUpdate = true;
      invalidate();
    }).catch((e) => console.warn('오크 텍스처를 불러오지 못해 기본 나뭇결을 씁니다.', e));
  }
  const legMat = new THREE.MeshStandardMaterial({ color: '#2a170b', roughness: 0.6 });
  for (const [x, z] of [[-9.1, -6.2], [9.1, -6.2], [-9.1, 6.2], [9.1, 6.2]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.3, 14, 24), legMat);
    leg.position.set(x, -7.9, z);
    scene.add(leg);
  }

  // 보드 판
  const plateW = COLS + 0.8, plateD = ROWS + 0.8;
  const plateTopMat = new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.66, metalness: 0.05, bumpMap: feltBump(), bumpScale: 1.2 });
  const plateSideMat = new THREE.MeshStandardMaterial({ color: '#141a20', roughness: 0.5, metalness: 0.2 });
  // RoundedBox 면 순서: +x, -x, +y, -y, +z, -z
  const plate = new THREE.Mesh(new RoundedBoxGeometry(plateW, PLATE_TOP, plateD, 3, 0.04),
    [plateSideMat, plateSideMat, plateTopMat, plateSideMat, plateSideMat, plateSideMat]);
  plate.position.y = PLATE_TOP / 2;
  plate.receiveShadow = true;
  scene.add(plate);

  // 칸 사이의 솟은 칸막이: 칸마다 타일이 들어앉는 오목한 홈이 생긴다(그림자·AO가 진짜로 진다)
  {
    const RIDGE_H = 0.07, RIDGE_W = 0.1;
    const ridgeMat = new THREE.MeshStandardMaterial({ color: '#232a33', roughness: 0.38, metalness: 0.55 });
    const vGeo = new RoundedBoxGeometry(RIDGE_W, RIDGE_H, ROWS + 0.1, 2, 0.025);
    const hGeo = new RoundedBoxGeometry(COLS + 0.1, RIDGE_H, RIDGE_W, 2, 0.025);
    const vR = new THREE.InstancedMesh(vGeo, ridgeMat, COLS + 1);
    const hR = new THREE.InstancedMesh(hGeo, ridgeMat, ROWS + 1);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i <= COLS; i++) { m4.makeTranslation(i - COLS / 2, PLATE_TOP + RIDGE_H / 2, 0); vR.setMatrixAt(i, m4); }
    for (let j = 0; j <= ROWS; j++) { m4.makeTranslation(0, PLATE_TOP + RIDGE_H / 2, j - ROWS / 2); hR.setMatrixAt(j, m4); }
    for (const r of [vR, hR]) { r.castShadow = true; r.receiveShadow = true; scene.add(r); }
  }
  // 금속 테두리
  const rimMat = new THREE.MeshStandardMaterial({ color: '#b99355', metalness: 0.9, roughness: 0.3 });
  const frame = new THREE.Mesh(new RoundedBoxGeometry(plateW + 0.24, 0.1, plateD + 0.24, 3, 0.05), rimMat);
  frame.position.y = 0.04;
  frame.receiveShadow = true;
  scene.add(frame);

  // 타일 (인스턴싱)
  const tileMat = new THREE.MeshPhysicalMaterial({ roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.35 });
  const tiles = new THREE.InstancedMesh(new RoundedBoxGeometry(0.88, TILE_H, 0.88, 3, 0.06), tileMat, TILE_COUNT);
  tiles.castShadow = true;
  tiles.receiveShadow = true;
  tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let t = 0; t < TILE_COUNT; t++) { tiles.setMatrixAt(t, HIDDEN); tiles.setColorAt(t, IVORY); }
  scene.add(tiles);

  // 타일 윗면 글자 (아틀라스 + 인스턴스별 UV 오프셋)
  const atlas = labelAtlas();
  const labelMat = new THREE.MeshStandardMaterial({ map: atlas, transparent: true, roughness: 0.5, depthWrite: false });
  labelMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aOff;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv = vMapUv * vec2(${(1 / COLS).toFixed(6)}, ${(1 / ROWS).toFixed(6)}) + aOff;\n#endif`);
  };
  const labelGeo = new THREE.PlaneGeometry(0.8, 0.8).rotateX(-Math.PI / 2);
  const offs = new Float32Array(TILE_COUNT * 2);
  for (let t = 0; t < TILE_COUNT; t++) {
    offs[t * 2] = (t % COLS) / COLS;
    offs[t * 2 + 1] = 1 - (Math.floor(t / COLS) + 1) / ROWS;
  }
  labelGeo.setAttribute('aOff', new THREE.InstancedBufferAttribute(offs, 2));
  const labels = new THREE.InstancedMesh(labelGeo, labelMat, TILE_COUNT);
  labels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let t = 0; t < TILE_COUNT; t++) labels.setMatrixAt(t, HIDDEN);
  scene.add(labels);

  // 본사 건물 + 이름표
  // 이름표는 따로 그린다: 후처리(AO 등)가 투명한 이름표 사각형을 물체로 보고 까맣게 칠하는 것을 막기 위해
  const labelScene = new THREE.Scene();
  const hqs = COMPANIES.map((co, i) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(hqGeometry(i), new THREE.MeshPhysicalMaterial({
      color: co.color, roughness: 0.28, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.15,
    }));
    body.castShadow = true;
    body.receiveShadow = true;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 8),
      new THREE.MeshStandardMaterial({ color: '#000', emissive: co.color, emissiveIntensity: 6 }));
    beacon.position.y = hqTopY(i) + 0.05;
    const tag = textSprite(co.name, { accent: co.color });
    tag.material.toneMapped = false;
    tag.material.depthTest = false; // 후처리 뒤에 덧그리므로 깊이 비교 없이 항상 위에
    tag.visible = false;
    labelScene.add(tag);
    g.add(body, beacon);
    g.visible = false;
    g.scale.setScalar(0.0001);
    scene.add(g);
    return { g, tile: null, active: false, tag, top: hqTopY(i) + 0.4 };
  });

  // 은행 주식 더미 (보드 뒤쪽)
  const paperSide = (() => {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 256;
    const c = cv.getContext('2d');
    c.fillStyle = '#efe9dc'; c.fillRect(0, 0, 64, 256);
    for (let y = 0; y < 256; y += 6) { c.fillStyle = 'rgba(120,100,70,.25)'; c.fillRect(0, y, 64, 1); }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const stacks = COMPANIES.map((co, i) => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 220;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const side = new THREE.MeshStandardMaterial({ map: paperSide, roughness: 0.85 });
    const top = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1, 1.0), [side, side, top, side, side, side]);
    m.castShadow = true; m.receiveShadow = true;
    m.position.set((i - 3) * 1.85, 0, -6.55);
    m.rotation.y = (i - 3) * -0.02;
    scene.add(m);
    return { m, cv, tex, count: -1, active: null, co, side, top };
  });
  function drawCard(s, count, active) {
    const c = s.cv.getContext('2d');
    c.clearRect(0, 0, 320, 220);
    c.fillStyle = '#f6f1e6'; c.beginPath(); c.roundRect(4, 4, 312, 212, 14); c.fill();
    c.fillStyle = s.co.color; c.beginPath(); c.roundRect(4, 4, 312, 62, [14, 14, 0, 0]); c.fill();
    c.fillStyle = '#fff'; c.font = `700 38px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(s.co.name, 160, 37);
    c.fillStyle = '#2b2b2b'; c.font = `600 64px ${MONO}`;
    c.fillText(String(count), 160, 132);
    c.fillStyle = active ? '#6b7280' : '#9ca3af'; c.font = `500 26px ${FONT}`;
    c.fillText(active ? '남은 주식' : '미설립', 160, 186);
    s.tex.needsUpdate = true;
  }

  // 회사 타일 위 미니어처 빌딩 (창문에 불이 켜진다)
  const FLOORS_TEX = 8, FLOOR_H = 0.15;
  const facade = (() => {
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
    const em = document.createElement('canvas'); em.width = 128; em.height = 256;
    const c = cv.getContext('2d'), e = em.getContext('2d');
    const R = rand(99);
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, 128, 256);
    e.fillStyle = '#000000'; e.fillRect(0, 0, 128, 256);
    for (let f = 0; f < FLOORS_TEX; f++) {
      c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(0, f * 32, 128, 3);
      for (let w = 0; w < 4; w++) {
        const x = 7 + w * 30, y = f * 32 + 9, ww = 22, hh = 17;
        const lit = R() < 0.5;
        c.fillStyle = lit ? '#3a3a3a' : '#16191e';
        c.fillRect(x, y, ww, hh);
        if (lit) {
          const warm = R() < 0.75;
          e.fillStyle = warm ? `rgb(255,${(195 + R() * 45) | 0},${(120 + R() * 60) | 0})` : 'rgb(160,205,255)';
          e.fillRect(x + 1, y + 1, ww - 2, hh - 2);
        }
      }
    }
    const map = new THREE.CanvasTexture(cv), emap = new THREE.CanvasTexture(em);
    for (const t of [map, emap]) { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
    return { map, emap };
  })();
  const bMat = new THREE.MeshStandardMaterial({
    map: facade.map, emissiveMap: facade.emap, emissive: '#ffffff', emissiveIntensity: 1.25, roughness: 0.5, metalness: 0.1,
  });
  bMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aH;\nattribute vec2 aOff;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        float floors = aH / ${FLOOR_H.toFixed(3)} / ${FLOORS_TEX}.0;
        #ifdef USE_MAP
        vMapUv = vec2(vMapUv.x + aOff.x, vMapUv.y * floors + aOff.y);
        #endif
        #ifdef USE_EMISSIVEMAP
        vEmissiveMapUv = vec2(vEmissiveMapUv.x + aOff.x, vEmissiveMapUv.y * floors + aOff.y);
        #endif`);
  };
  const bGeo = new THREE.BoxGeometry(0.6, 1, 0.6).translate(0, 0.5, 0);
  const bHeight = new Float32Array(TILE_COUNT), bOff = new Float32Array(TILE_COUNT * 2);
  {
    const R = rand(1234);
    for (let t = 0; t < TILE_COUNT; t++) {
      const floors = 2 + Math.floor(R() * 5); // 2~6층
      bHeight[t] = floors * FLOOR_H;
      bOff[t * 2] = Math.floor(R() * 4) / 4;
      bOff[t * 2 + 1] = Math.floor(R() * FLOORS_TEX) / FLOORS_TEX;
    }
  }
  bGeo.setAttribute('aH', new THREE.InstancedBufferAttribute(bHeight, 1));
  bGeo.setAttribute('aOff', new THREE.InstancedBufferAttribute(bOff, 2));
  const buildings = new THREE.InstancedMesh(bGeo, bMat, TILE_COUNT);
  const roofs = new THREE.InstancedMesh(new RoundedBoxGeometry(0.68, 0.06, 0.68, 2, 0.02),
    new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.3 }), TILE_COUNT);
  const units = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.08, 0.14),
    new THREE.MeshStandardMaterial({ color: '#9aa3ad', roughness: 0.6, metalness: 0.4 }), TILE_COUNT);
  for (const m of [buildings, roofs, units]) {
    m.castShadow = true; m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let t = 0; t < TILE_COUNT; t++) m.setMatrixAt(t, HIDDEN);
    scene.add(m);
  }
  for (let t = 0; t < TILE_COUNT; t++) { buildings.setColorAt(t, IVORY); roofs.setColorAt(t, IVORY); }
  const unitPos = Array.from({ length: TILE_COUNT }, (_, t) => [((t * 37) % 7) / 7 * 0.3 - 0.15, ((t * 53) % 5) / 5 * 0.3 - 0.15]);
  const bShown = Array(TILE_COUNT).fill(false);
  const BASE_Y = PLATE_TOP + TILE_H;
  const bm = new THREE.Matrix4();
  const WHITE = new THREE.Color('#ffffff');
  function placeBuilding(t, rise) { // rise: 0(땅속) ~ 1(완성)
    const h = bHeight[t];
    const y = BASE_Y - h * (1 - rise) - 0.001;
    bm.compose(new THREE.Vector3(cellX(t), y, cellZ(t)), new THREE.Quaternion(), new THREE.Vector3(1, h, 1));
    buildings.setMatrixAt(t, bm);
    bm.makeTranslation(cellX(t), y + h + 0.03, cellZ(t));
    roofs.setMatrixAt(t, bm);
    const [ux, uz] = unitPos[t];
    bm.makeTranslation(cellX(t) + ux, y + h + 0.1, cellZ(t) + uz);
    units.setMatrixAt(t, bm);
    buildings.instanceMatrix.needsUpdate = roofs.instanceMatrix.needsUpdate = units.instanceMatrix.needsUpdate = true;
  }
  function hideBuilding(t) {
    for (const m of [buildings, roofs, units]) { m.setMatrixAt(t, HIDDEN); m.instanceMatrix.needsUpdate = true; }
  }
  function colorBuilding(t, col) {
    buildings.setColorAt(t, col.clone().lerp(WHITE, 0.12));
    roofs.setColorAt(t, col.clone().multiplyScalar(0.55));
    buildings.instanceColor.needsUpdate = roofs.instanceColor.needsUpdate = true;
  }

  // 타일이 떨어질 때 퍼지는 고리
  const rings = Array.from({ length: 6 }, () => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffe9b0', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.visible = false; scene.add(m); return m;
  });
  let ringIdx = 0;
  function pulseRing(t, color = '#ffe9b0') {
    const m = rings[ringIdx++ % rings.length];
    m.material.color.set(color);
    m.position.set(cellX(t), PLATE_TOP + 0.02, cellZ(t));
    m.visible = true;
    tween(600, (k) => { m.scale.setScalar(1 + k * 2.2); m.material.opacity = 0.9 * (1 - k) ** 2; }, () => { m.visible = false; });
  }

  // 주식 카드가 은행 더미에서 날아가거나(구매) 돌아오는(매각·교환) 연출
  const cardGeo = new THREE.BoxGeometry(1.5, 0.025, 1.0);
  function flyCards(s, delta) {
    const n = Math.min(3, Math.abs(delta));
    for (let k = 0; k < n; k++) {
      const card = new THREE.Mesh(cardGeo, [s.side, s.side, s.top, s.side, s.side, s.side].map((m) => {
        const c = m.clone(); c.transparent = true; return c;
      }));
      card.castShadow = true;
      const stackTop = new THREE.Vector3(s.m.position.x, s.m.scale.y + 0.02, s.m.position.z);
      // 카메라 앞쪽 아래(플레이어 손 쪽)
      const toward = camera.position.clone().lerp(controls.target, 0.35).add(new THREE.Vector3(-2.5, -2.5, 0));
      const from = delta < 0 ? stackTop : stackTop.clone().add(new THREE.Vector3(0, 3.5, 2));
      const to = delta < 0 ? toward : stackTop;
      scene.add(card);
      const spin = (Math.random() - 0.5) * 2;
      tween(delta < 0 ? 900 : 650, (k2) => {
        const e = delta < 0 ? easeInOut(k2) : easeOutCubic(k2);
        card.position.lerpVectors(from, to, e);
        card.position.y += Math.sin(Math.PI * e) * (delta < 0 ? 2.2 : 0.6);
        card.rotation.set(Math.sin(Math.PI * e) * 0.6, spin * e, Math.sin(Math.PI * e) * 0.3);
        const fade = delta < 0 ? 1 - Math.max(0, (e - 0.6) / 0.4) : Math.min(1, e * 3);
        for (const m of card.material) m.opacity = fade;
      }, () => {
        scene.remove(card);
        for (const m of card.material) m.dispose();
      }, k * 140);
    }
  }

  // 손패 표시(보드 위 빛나는 칸) + 선택 시 떠 있는 유령 타일
  const rrect = (path, x, y, w, h, r) => {
    path.moveTo(x + r, y); path.lineTo(x + w - r, y); path.quadraticCurveTo(x + w, y, x + w, y + r);
    path.lineTo(x + w, y + h - r); path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    path.lineTo(x + r, y + h); path.quadraticCurveTo(x, y + h, x, y + h - r);
    path.lineTo(x, y + r); path.quadraticCurveTo(x, y, x + r, y);
  };
  const frameGeo = (o, i) => {
    const sh = new THREE.Shape(); rrect(sh, -o / 2, -o / 2, o, o, 0.1);
    const hole = new THREE.Path(); rrect(hole, -i / 2, -i / 2, i, i, 0.07);
    sh.holes.push(hole);
    return new THREE.ShapeGeometry(sh, 6).rotateX(-Math.PI / 2);
  };
  const markGeo = frameGeo(0.96, 0.82);
  const markers = Array.from({ length: 8 }, () => {
    const m = new THREE.Mesh(markGeo, new THREE.MeshStandardMaterial({
      color: '#000', emissive: '#f5c84c', emissiveIntensity: 0.6, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide,
    }));
    m.visible = false;
    scene.add(m);
    return m;
  });
  const ghost = new THREE.Mesh(new RoundedBoxGeometry(0.88, TILE_H, 0.88, 3, 0.06),
    new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#f5c84c', emissiveIntensity: 0.5, transparent: true, opacity: 0.55 }));
  ghost.visible = false;
  scene.add(ghost);
  const hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.56, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }));
  hoverRing.visible = false;
  scene.add(hoverRing);

  // ---------------- 렌더링 / 품질
  let quality = initialQuality, preset = QUALITY_PRESETS[quality], composer = null, aoPass = null, bloomPass = null;
  let space = null;
  let W = 1, H = 1, viewOff = [0, 0];

  function buildPipeline() {
    preset = QUALITY_PRESETS[quality];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    renderer.shadowMap.enabled = preset.shadows > 0;
    spot.castShadow = preset.shadows > 0;
    if (preset.shadows) {
      spot.shadow.mapSize.set(preset.shadows, preset.shadows);
      spot.shadow.map?.dispose();
      spot.shadow.map = null;
    }
    tileMat.needsUpdate = true; tableMat.needsUpdate = true;
    composer?.dispose?.();
    composer = null; aoPass = null; bloomPass = null;
    if (preset.bloom || preset.ao) {
      const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: preset.samples });
      composer = new EffectComposer(renderer, rt);
      composer.addPass(new RenderPass(scene, camera));
      if (preset.ao) {
        aoPass = new GTAOPass(scene, camera, W, H);
        aoPass.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1, scale: 1.1 });
        aoPass.blendIntensity = 0.85;
        composer.addPass(aoPass);
      }
      if (preset.bloom) {
        bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), 0.55, 0.5, 1.05);
        composer.addPass(bloomPass);
      }
      composer.addPass(new OutputPass());
    }
    if (space) {
      scene.remove(space.group);
      space.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    }
    space = makeSpace(scene, preset.stars);
    resize();
  }

  function resize() {
    W = Math.max(1, container.clientWidth);
    H = Math.max(1, container.clientHeight);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    // 세로로 긴 화면에서는 시야를 넓혀 보드 좌우가 잘리지 않게(가로 시야를 일정하게 유지)
    const wideTan = Math.tan(THREE.MathUtils.degToRad(19)) * 1.6;
    camera.fov = camera.aspect < 1.6
      ? Math.min(68, THREE.MathUtils.radToDeg(2 * Math.atan(wideTan / camera.aspect)))
      : 38;
    if (viewOff[0] || viewOff[1]) camera.setViewOffset(W, H, viewOff[0], viewOff[1], W, H);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    composer?.setPixelRatio(renderer.getPixelRatio());
    composer?.setSize(W, H);
    space.stars.material.uniforms.uPR.value = renderer.getPixelRatio();
    invalidate();
  }
  new ResizeObserver(() => resize()).observe(container);

  // ---------------- 애니메이션
  const tweens = new Set();
  function tween(dur, update, done, delay = 0) {
    const tw = { t0: performance.now() + delay, dur, update, done };
    tweens.add(tw);
    invalidate();
    return tw;
  }
  const easeOutBack = (k) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2; };
  const easeOutCubic = (k) => 1 - (1 - k) ** 3;
  const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

  // 프레임 측정
  const stats = { fps: 0, frameMs: 0, samples: [], quality, auto: true };
  let frames = 0, raf = 0, lastT = 0, running = false, dragging = false, dragSamples = [];
  function invalidate(n = 2) {
    frames = Math.max(frames, n);
    if (!running) { running = true; lastT = 0; raf = requestAnimationFrame(tick); }
  }
  let showcaseMode = false, lastDraw = 0;
  function tick(now) {
    // 홈 화면 전시 모드: 초당 30프레임으로 제한해 전력 절약
    if (showcaseMode && now - lastDraw < 32) { raf = requestAnimationFrame(tick); return; }
    lastDraw = now;
    const dt = lastT ? now - lastT : 16;
    lastT = now;
    for (const tw of [...tweens]) {
      if (now < tw.t0) continue;
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      tw.update(k);
      if (k >= 1) { tweens.delete(tw); tw.done?.(); }
    }
    const moved = controls.update();
    if (composer) composer.render(); else renderer.render(scene, camera);
    // 이름표: 본사 건물을 따라가며 맨 위에 덧그린다
    for (const hq of hqs) {
      const k = hq.g.scale.y;
      hq.tag.visible = hq.g.visible && k > 0.05;
      hq.tag.position.set(hq.g.position.x, hq.g.position.y + hq.top * k, hq.g.position.z);
      hq.tag.scale.set(1.5 * k, 0.375 * k, 1);
    }
    renderer.autoClear = false;
    renderer.render(labelScene, camera);
    renderer.autoClear = true;
    // 연속 렌더링 중인 프레임만 측정
    if (tweens.size || moved) {
      stats.samples.push(dt);
      if (stats.samples.length > 90) stats.samples.shift();
      if (stats.samples.length >= 30) {
        const avg = stats.samples.reduce((a, b) => a + b, 0) / stats.samples.length;
        stats.frameMs = avg; stats.fps = 1000 / avg;
      }
    }
    // 자동 품질: 사용자가 카메라를 드래그하는 동안 계속 느리면 한 단계 낮춘다
    if (stats.auto && dragging && moved) {
      dragSamples.push(dt);
      if (dragSamples.length >= 60) {
        const avg = dragSamples.reduce((a, b) => a + b, 0) / dragSamples.length;
        dragSamples = [];
        if (avg > 30 && quality !== 'low') setQuality(quality === 'high' ? 'medium' : 'low', { auto: true });
      }
    }
    frames--;
    if (tweens.size || moved || frames > 0) raf = requestAnimationFrame(tick);
    else running = false;
  }

  function setQuality(q, { auto = false } = {}) {
    stats.auto = auto;
    if (q === quality) return;
    quality = q; stats.quality = q;
    buildPipeline();
    invalidate();
  }

  // 인트로: 멀리서 날아와 책상으로. 이때 프레임을 재서 품질을 정한다.
  function intro(autoQuality) {
    const from = camera.position.clone();
    stats.samples = [];
    tween(2600, (k) => {
      const e = easeInOut(k);
      camera.position.lerpVectors(from, HOME_POS, e);
      controls.target.copy(HOME_TARGET);
    }, () => {
      controls.enabled = true;
      // 인트로는 올리기만 한다(백그라운드 탭에서는 프레임이 느리게 잡히므로 내리지 않음)
      if (autoQuality && stats.samples.length > 20 && document.visibilityState === 'visible') {
        const avg = stats.samples.reduce((a, b) => a + b, 0) / stats.samples.length;
        if (avg < 12 && quality === 'medium') setQuality('high', { auto: true });
      }
    });
  }

  /** 홈·로비 배경용: 조작을 막고 테이블을 천천히 돌린다 */
  function showcase() {
    showcaseMode = true;
    controls.enabled = false;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.45;
    controls.target.set(0, -0.5, -0.5);
    camera.position.set(10, 9.5, 14);
    renderer.domElement.style.pointerEvents = 'none';
    invalidate();
  }

  function resetView() {
    const fromP = camera.position.clone(), fromT = controls.target.clone();
    tween(900, (k) => {
      const e = easeInOut(k);
      camera.position.lerpVectors(fromP, HOME_POS, e);
      controls.target.lerpVectors(fromT, HOME_TARGET, e);
    });
  }

  controls.addEventListener('change', () => invalidate());

  // ---------------- 타일 상태 동기화
  const tileState = Array(TILE_COUNT).fill(undefined); // undefined=비어 있음, -1=독립, c=회사
  const tileColor = Array.from({ length: TILE_COUNT }, () => IVORY.clone());
  const mtx = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const lblOffset = new THREE.Matrix4().makeTranslation(0, TILE_H / 2 + 0.002, 0);
  function placeTile(t, y, s = 1, rot = 0) {
    pos.set(cellX(t), y, cellZ(t));
    quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    scl.set(s, s, s);
    mtx.compose(pos, quat, scl);
    tiles.setMatrixAt(t, mtx);
    labels.setMatrixAt(t, mtx.clone().multiply(lblOffset));
    tiles.instanceMatrix.needsUpdate = true;
    labels.instanceMatrix.needsUpdate = true;
  }
  const chainColor = (c) => (c >= 0 ? new THREE.Color(COMPANIES[c].color) : IVORY.clone());

  let lastHq = Array(COMPANIES.length).fill(null);
  let firstSync = true;
  let current = null; // 최근 게임 화면 데이터

  function sync(g, ui) {
    current = { g, ui };
    const animate = !firstSync;
    for (let t = 0; t < TILE_COUNT; t++) {
      const v = g.board[t];
      const want = v === null ? undefined : v;
      const prev = tileState[t];
      if (want === prev) continue;
      tileState[t] = want;
      if (want === undefined) { tiles.setMatrixAt(t, HIDDEN); labels.setMatrixAt(t, HIDDEN); tiles.instanceMatrix.needsUpdate = labels.instanceMatrix.needsUpdate = true; continue; }
      const target = chainColor(want);
      if (prev === undefined) {
        tileColor[t].copy(target);
        tiles.setColorAt(t, target);
        tiles.instanceColor.needsUpdate = true;
        if (animate) {
          const spin = (Math.random() - 0.5) * 0.6;
          tween(520, (k) => {
            const e = easeOutCubic(k);
            placeTile(t, TILE_Y + (1 - e) * 2.6, 0.9 + 0.1 * easeOutBack(k), spin * (1 - e));
          }, () => { pulseRing(t); onEvent?.('land', t); });
        } else placeTile(t, TILE_Y);
      } else {
        // 회사 색으로 물들기 (합병·설립)
        const from = tileColor[t].clone();
        const origin = g.lastTile ?? t;
        const wave = Math.hypot(cellX(t) - cellX(origin), cellZ(t) - cellZ(origin)) * 70;
        if (animate) {
          tween(650, (k) => {
            const e = easeInOut(k);
            tileColor[t].copy(from).lerp(target, e);
            tiles.setColorAt(t, tileColor[t]);
            tiles.instanceColor.needsUpdate = true;
            placeTile(t, TILE_Y + Math.sin(Math.PI * k) * 0.18);
            if (bShown[t]) colorBuilding(t, tileColor[t]);
          }, null, wave);
        } else {
          tileColor[t].copy(target);
          tiles.setColorAt(t, target);
          tiles.instanceColor.needsUpdate = true;
        }
      }
    }

    // 본사 건물
    g.chains.forEach((ch, i) => {
      const h = hqs[i];
      if (ch.active && ch.hq !== null) {
        h.g.position.set(cellX(ch.hq), PLATE_TOP + TILE_H, cellZ(ch.hq));
        if (!h.active) {
          h.active = true; h.g.visible = true;
          if (animate) tween(700, (k) => h.g.scale.setScalar(Math.max(0.0001, easeOutBack(k))));
          else h.g.scale.setScalar(1);
        }
      } else if (h.active) {
        h.active = false;
        if (animate) tween(450, (k) => h.g.scale.setScalar(Math.max(0.0001, 1 - easeOutCubic(k))), () => { if (!h.active) h.g.visible = false; });
        else { h.g.visible = false; h.g.scale.setScalar(0.0001); }
      }
    });
    lastHq = g.chains.map((c) => c.hq);

    // 빌딩: 회사 타일마다(본사 칸 제외)
    const hqSet = new Set(g.chains.filter((c) => c.active && c.hq !== null).map((c) => c.hq));
    for (let t = 0; t < TILE_COUNT; t++) {
      const st = tileState[t];
      const want = st !== undefined && st >= 0 && !hqSet.has(t);
      if (want === bShown[t]) continue;
      bShown[t] = want;
      if (want) {
        colorBuilding(t, animate ? tileColor[t] : chainColor(st));
        if (animate) {
          const origin = g.lastTile ?? t;
          const delay = 250 + Math.hypot(cellX(t) - cellX(origin), cellZ(t) - cellZ(origin)) * 90;
          placeBuilding(t, 0);
          tween(700, (k) => placeBuilding(t, easeOutBack(k)), null, delay);
        } else placeBuilding(t, 1);
      } else if (animate) {
        tween(400, (k) => { if (!bShown[t]) placeBuilding(t, 1 - easeOutCubic(k)); }, () => { if (!bShown[t]) hideBuilding(t); });
      } else hideBuilding(t);
    }

    // 은행 주식 더미
    stacks.forEach((s, i) => {
      const n = g.chains[i].bank, active = g.chains[i].active;
      if (n !== s.count || active !== s.active) {
        if (animate && s.count >= 0 && n !== s.count) flyCards(s, n - s.count);
        s.count = n; s.active = active;
        drawCard(s, n, active);
        const hgt = 0.04 + n * 0.022;
        s.m.scale.y = hgt;
        s.m.position.y = hgt / 2;
      }
    });

    updateMarkers();
    firstSync = false;
    invalidate();
  }

  let hoverCell = null;
  function updateMarkers() {
    if (!current) return;
    const { g, ui } = current;
    const myTurnPlace = g.phase === 'place' && g.actor === g.you;
    const hand = g.you >= 0 ? g.hand : [];
    markers.forEach((m, i) => {
      const x = hand[i];
      if (!x) { m.visible = false; return; }
      m.visible = true;
      m.position.set(cellX(x.tile), PLATE_TOP + 0.012, cellZ(x.tile));
      const sel = ui.selected === x.tile, hov = hoverCell === x.tile;
      m.material.emissive.set(x.legal ? '#f5c84c' : '#ef4444');
      m.material.emissiveIntensity = sel ? 3.2 : hov ? 2.2 : myTurnPlace && x.legal ? 1.4 : 0.6;
      m.material.opacity = sel ? 1 : myTurnPlace ? 0.9 : 0.5;
    });
    const sel = ui.selected;
    ghost.visible = sel != null && myTurnPlace;
    if (ghost.visible) ghost.position.set(cellX(sel), TILE_Y + 0.55, cellZ(sel));
    const showRing = hoverCell != null && hand.some((x) => x.tile === hoverCell);
    hoverRing.visible = showRing;
    if (showRing) hoverRing.position.set(cellX(hoverCell), PLATE_TOP + 0.03, cellZ(hoverCell));
    // 설립/합병 진행 중인 타일 강조
    invalidate();
  }

  // ---------------- 포인터: 칸 고르기
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -PLATE_TOP);
  const hit = new THREE.Vector3();
  function cellAt(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const col = Math.round(hit.x + (COLS - 1) / 2), row = Math.round(hit.z + (ROWS - 1) / 2);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
    if (Math.abs(hit.x - cellX(row * COLS + col)) > 0.47 || Math.abs(hit.z - cellZ(row * COLS + col)) > 0.47) return null;
    return row * COLS + col;
  }
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; dragging = true; });
  addEventListener('pointerup', () => { dragging = false; dragSamples = []; });
  el.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 6) return;
    const c = cellAt(e);
    if (c != null) onCellClick?.(c);
  });
  el.addEventListener('pointerleave', () => { hoverCell = null; onCellHover?.(null); updateMarkers(); });
  el.addEventListener('pointermove', (e) => {
    if (e.buttons) { onCellHover?.(null); return; }
    const c = cellAt(e);
    if (c === hoverCell && c != null) onCellHover?.(c, e.clientX, e.clientY);
    if (c !== hoverCell) {
      hoverCell = c;
      const inHand = current?.g.hand?.some((x) => x.tile === c && x.legal) && current.g.phase === 'place' && current.g.actor === current.g.you;
      el.style.cursor = inHand ? 'pointer' : '';
      onCellHover?.(c, e.clientX, e.clientY);
      updateMarkers();
    }
  });

  function setHover(t) { hoverCell = t; updateMarkers(); }

  /** 화면 일부가 패널로 가려질 때 보드가 빈 영역 가운데 보이도록 */
  function setViewOffset(x, y) { viewOff = [x, y]; resize(); }

  function dispose() {
    cancelAnimationFrame(raf);
    tweens.clear();
    composer?.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss();
    if (window.__bd3d === api) delete window.__bd3d;
  }

  /** 성능 측정: 화면을 n번 바로 그려 프레임당 평균 ms (GPU 완료까지 기다림) */
  function benchmark(n = 60) {
    const gl = renderer.getContext();
    const draw = () => (composer ? composer.render() : renderer.render(scene, camera));
    for (let i = 0; i < 5; i++) draw();
    gl.finish();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.01);
      camera.lookAt(controls.target);
      draw();
      gl.finish();
    }
    return (performance.now() - t0) / n;
  }

  buildPipeline();
  const api = { scene, camera, controls, sync, benchmark, showcase, setQuality, setHover, setViewOffset, resetView, intro, dispose, stats, get quality() { return quality; }, invalidate, renderer };
  window.__bd3d = api; // 디버그·성능 측정용
  return api;
}

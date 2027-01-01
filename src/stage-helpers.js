import THREE from './three-runtime.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 松枝轮廓：锥面顶点按角度与高度错落，边缘不再是光滑玩具锥；
// 只改几何轮廓，不加贴图、不增加绘制批次。
function jaggedCone(radius, height, segments = 13, amp = 0.09) {
  const geo = new THREE.ConeGeometry(radius, height, segments, 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 0.01) continue;
    const a = Math.atan2(z, x);
    const k = 1 + Math.sin(a * 5 + y * 2.7) * amp + Math.sin(a * 9 - y * 4.1) * amp * 0.55;
    pos.setX(i, x * k); pos.setZ(i, z * k);
    pos.setY(i, y - Math.max(0, (height / 2 - y) / height) * Math.abs(Math.sin(a * 4)) * height * 0.035);
  }
  geo.computeVertexNormals();
  return geo;
}

// 点云材质注册表：统一更新时间与像素比例，让细尘在任何分辨率下都保持细腻
const SPLAT_MATS = new Set();

// 一团细尘：数量多、单点极小。尺寸按屏幕像素算，不按世界尺寸透视放大，
// 每点落在 0.5-1.2px 之间且绝大多数偏小，近处也不会糊成大圆珠；
// 颜色先降饱和，靠成千上万个微点叠出雾面质感，而不是靠大粒子撑场面。
function splatCloud(samples, { size = 0.16, opacity = 0.5, twinkle = 0.18, flow = 0.55 } = {}) {
  const n = samples.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const siz = new Float32Array(n);
  const alp = new Float32Array(n);
  const pha = new Float32Array(n);
  const c = new THREE.Color();
  const hsl = {};
  const colors = new Map();
  samples.forEach((sm, i) => {
    pos[i*3] = sm.x;
    pos[i*3+1] = sm.y;
    pos[i*3+2] = sm.z;
    if (!colors.has(sm.color)) {
      c.set(sm.color).getHSL(hsl);
      c.setHSL(hsl.h, hsl.s * 0.62, Math.min(hsl.l, 0.72));
      colors.set(sm.color, c.toArray());
    }
    col.set(colors.get(sm.color), i * 3);
    // size 只决定这一团尘的中位粗细（仍在 0.5-1.2px 内），逐点偏态抖动
    const basePx = Math.min(1.02, 0.52 + size * 3.6);
    siz[i] = Math.min(1.2, Math.max(0.5, basePx * (0.68 + Math.pow(Math.random(), 1.9) * 0.62)));
    alp[i] = 0.42 + Math.pow(Math.random(), 1.4) * 0.58;
    pha[i] = Math.random() * Math.PI * 2;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) },
      uTwinkle: { value: twinkle },
      uFlow: { value: flow },
    },
    vertexShader: `
      attribute float aSize; attribute float aAlpha; attribute float aPhase;
      uniform float uTime; uniform float uPixelRatio; uniform float uTwinkle; uniform float uFlow;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vColor = color;
        float tw = 1.0 - uTwinkle + uTwinkle * (0.5 + 0.5 * sin(uTime * 0.9 + aPhase));
        // 背景是活的：整团微尘沿相干流场缓慢漂移，相位主要由空间位置决定，
        // 相邻的点同向流动成股，而不是各自乱抖；再叠一层横扫的亮度波。
        vec3 p = position;
        float ph = aPhase * 0.35;
        p.x += (sin(p.y * 0.16 + uTime * 0.95 + ph) + 0.6 * sin(p.z * 0.11 - uTime * 0.62)) * uFlow * 1.7;
        p.y += (sin(p.x * 0.13 - uTime * 0.78 + ph * 1.7) + 0.5 * cos(p.z * 0.15 + uTime * 0.52)) * uFlow * 1.15;
        p.z += cos(p.x * 0.10 + uTime * 0.58 + ph) * uFlow * 1.35;
        float wave = 0.80 + 0.42 * sin(position.x * 0.17 - uTime * 1.9 + position.y * 0.12);
        vAlpha = aAlpha * tw * wave;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float depth = max(4.0, -mv.z);
        // 只留一点点景深感，最终尺寸硬钳在 0.5-1.2 个 CSS 像素
        float px = clamp(aSize * clamp(20.0 / depth, 0.78, 1.12), 0.5, 1.2);
        vAlpha *= clamp(30.0 / depth, 0.55, 1.0);
        gl_PointSize = px * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d) * 4.0;
        float fall = max(0.0, 1.0 - r2);
        float a = fall * fall * vAlpha * uOpacity;
        gl_FragColor = vec4(vColor, a);
      }`,
    vertexColors: true,
  });
  SPLAT_MATS.add(mat);
  const points = new THREE.Points(geo, mat);
  points.userData.splatCount = n;
  points.frustumCulled = false;
  return points;
}

function starField(count, radius, color, size = 0.065) {
  const samples = [];
  for (let i = 0; i < count; i++) {
    const th = rand(0, Math.PI * 2);
    const ph = Math.acos(rand(-0.15, 1));
    samples.push({
      x: radius * Math.sin(ph) * Math.cos(th),
      y: radius * Math.cos(ph) * 0.72 + 4,
      z: radius * Math.sin(ph) * Math.sin(th) - 18,
      color: pick(color),
    });
  }
  return splatCloud(samples, { size, opacity: 0.8, twinkle: 0.35, flow: 0.95 });
}

// 静态 Points + GPU 顶点着色器驱动飘雪：零每帧 CPU 数组遍历，零 BufferAttribute 重上传。
function snowfall(count, area = 46, height = 26, zMin = -34, zMax = 14) {
  const pos = new Float32Array(count * 3);
  const siz = new Float32Array(count);
  const alp = new Float32Array(count);
  const params = new Float32Array(count * 2); // (speed, swayPhase)
  const yMin = -2.5;
  const ySpan = Math.max(1, height - yMin);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rand(-area, area);
    pos[i * 3 + 1] = rand(-2, height);
    pos[i * 3 + 2] = rand(zMin, zMax);
    siz[i] = Math.min(1.2, Math.max(0.5, 0.772 * (0.68 + Math.pow(Math.random(), 1.9) * 0.62)));
    alp[i] = 0.42 + Math.pow(Math.random(), 1.4) * 0.58;
    params[i * 2] = rand(0.35, 1.1);
    params[i * 2 + 1] = rand(0, Math.PI * 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1));
  geo.setAttribute('aSnow', new THREE.BufferAttribute(params, 2));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uSnowTime: { value: 0 },
      uFall: { value: 0 },
      uOpacity: { value: 0.5 },
      uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) },
      uYMin: { value: yMin },
      uYSpan: { value: ySpan },
    },
    vertexShader: `
      attribute float aSize; attribute float aAlpha; attribute vec2 aSnow;
      uniform float uSnowTime; uniform float uFall; uniform float uPixelRatio; uniform float uYMin; uniform float uYSpan;
      varying float vAlpha;
      void main(){
        vec3 p = position;
        float speed = aSnow.x;
        float sway = aSnow.y;
        p.y = uYMin + mod((p.y - uYMin) - speed * uFall, uYSpan);
        p.x += sin(uSnowTime * 0.7 + sway) * 0.55;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float depth = max(4.0, -mv.z);
        float px = clamp(aSize * clamp(20.0 / depth, 0.78, 1.12), 0.5, 1.2);
        vAlpha = aAlpha * clamp(30.0 / depth, 0.55, 1.0);
        gl_PointSize = px * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      varying float vAlpha;
      void main(){
        vec2 d = gl_PointCoord - 0.5;
        float fall = max(0.0, 1.0 - dot(d, d) * 4.0);
        gl_FragColor = vec4(0.72, 0.72, 0.72, fall * fall * vAlpha * uOpacity);
      }`,
  });
  SPLAT_MATS.add(mat);
  const snow = new THREE.Points(geo, mat);
  snow.userData.splatCount = count;
  snow.userData.gpuAnimated = true;
  snow.frustumCulled = false;
  return snow;
}

// 静态 Points + GPU 推进速度流线：零每帧 CPU 重写 position 缓冲。
function streakField(samples, { size = 0.055, opacity = 0.58, zMin = -52, zMax = 11 } = {}) {
  const n = samples.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const siz = new Float32Array(n);
  const alp = new Float32Array(n);
  const c = new THREE.Color();
  const hsl = {};
  const colors = new Map();
  for (let i = 0; i < n; i++) {
    const sm = samples[i];
    pos[i * 3] = sm.x; pos[i * 3 + 1] = sm.y; pos[i * 3 + 2] = sm.z;
    if (!colors.has(sm.color)) {
      c.set(sm.color).getHSL(hsl);
      c.setHSL(hsl.h, hsl.s * 0.62, Math.min(hsl.l, 0.72));
      colors.set(sm.color, c.toArray());
    }
    col.set(colors.get(sm.color), i * 3);
    const basePx = Math.min(1.02, 0.52 + size * 3.6);
    siz[i] = Math.min(1.2, Math.max(0.5, basePx * (0.68 + Math.pow(Math.random(), 1.9) * 0.62)));
    alp[i] = 0.42 + Math.pow(Math.random(), 1.4) * 0.58;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: {
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uOpacity: { value: opacity },
      uPixelRatio: { value: Math.min(globalThis.devicePixelRatio || 1, 2) },
      uZMin: { value: zMin },
      uZSpan: { value: Math.max(1, zMax - zMin) },
    },
    vertexShader: `
      attribute float aSize; attribute float aAlpha;
      uniform float uTravel; uniform float uPixelRatio; uniform float uZMin; uniform float uZSpan;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vColor = color;
        vec3 p = position;
        p.z = uZMin + mod((p.z - uZMin) + uTravel, uZSpan);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float depth = max(4.0, -mv.z);
        float px = clamp(aSize * clamp(20.0 / depth, 0.78, 1.12), 0.5, 1.2);
        vAlpha = aAlpha * clamp(30.0 / depth, 0.55, 1.0);
        gl_PointSize = px * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vec2 d = gl_PointCoord - 0.5;
        float fall = max(0.0, 1.0 - dot(d, d) * 4.0);
        gl_FragColor = vec4(vColor, fall * fall * vAlpha * uOpacity);
      }`,
  });
  SPLAT_MATS.add(mat);
  const points = new THREE.Points(geo, mat);
  points.userData.splatCount = n;
  points.userData.gpuAnimated = true;
  points.frustumCulled = false;
  return points;
}

function tickSnow(snow, t, dt) {
  if (!snow?.material?.uniforms) return;
  snow.material.uniforms.uSnowTime.value = t;
  snow.material.uniforms.uFall.value += dt;
}

// ---------- 极光雪地 ----------
function auroraCurtain(width, height, hueShift) {
  const geo = new THREE.PlaneGeometry(width, height, 96, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uShift: { value: hueShift }, uBoost: { value: 0 } },
    vertexShader: `
      varying vec2 vUv; uniform float uTime;
      void main(){ vUv = uv; vec3 p = position;
        p.z += sin(uv.x * 14.0 + uTime * 0.35) * 2.4 * (1.0 - uv.y);
        p.x += sin(uv.x * 6.0 - uTime * 0.22) * 1.6 * (1.0 - uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `
      varying vec2 vUv; uniform float uTime; uniform float uShift; uniform float uBoost;
      void main(){
        float fine = .86+.14*sin(vUv.x*235.0+sin(vUv.x*35.0)*2.5);
        float rays = 0.82 + 0.12 * sin(vUv.x * 72.0 + sin(vUv.x * 14.0 + uTime * 0.35) * 2.0)
                          + 0.06 * sin(vUv.x * 37.0 - uTime * 0.18);
        float body = smoothstep(0.0, 0.25, vUv.y) * pow(max(1e-4, 1.0 - vUv.y), 1.35);
        float flow = 0.75 + 0.25 * sin(vUv.x * 9.0 - uTime * 0.6 + uShift);
        vec3 green = vec3(0.20, 0.68, 0.48);
        vec3 teal = vec3(0.18, 0.52, 0.66);
        vec3 violet = vec3(0.40, 0.33, 0.60);
        vec3 col = mix(green, teal, smoothstep(0.25, 0.65, vUv.y));
        col = mix(col, violet, smoothstep(0.6, 1.0, vUv.y));
        float edge = pow(max(1e-4, 1.0 - vUv.y), 3.2) * smoothstep(0.0, 0.10, vUv.y);
        gl_FragColor = vec4(col * (0.68 + edge * 0.8) * (1.0 + uBoost * 0.35), (body * rays * flow * fine * 0.32 + edge * rays * 0.28) * (1.0 + uBoost * 0.5) * smoothstep(0.0,.16,vUv.x)*smoothstep(0.0,.16,1.0-vUv.x)); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.mat = mat;
  return mesh;
}

function snowHeight(x, z) {
  // 右弯雪道：道面压平，两侧雪丘抬起，远处山口收口
  const bend = Math.sin(z * 0.045) * 7;
  const distToTrack = Math.abs(x - bend);
  const hills = Math.max(0, distToTrack - 5) * 0.34;
  const ripple = Math.sin(x * 0.55) * Math.cos(z * 0.42) * 0.35;
  const far = Math.max(0, -z - 34) * 0.22 + Math.max(0,z-35)*.09;
  // Wind-packed ridges along the route plus broad, irregular drifts on both shoulders.
  const shoulder=THREE.MathUtils.smoothstep(distToTrack,2.1,7);
  const hash=(a,b)=>{const n=Math.sin(a*127.1+b*311.7)*43758.5453;return n-Math.floor(n);};
  const noise=(a,b)=>{const i=Math.floor(a),j=Math.floor(b),u=a-i,v=b-j;
    const U=u*u*(3-2*u),V=v*v*(3-2*v);
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(hash(i,j),hash(i+1,j),U),THREE.MathUtils.lerp(hash(i,j+1),hash(i+1,j+1),U),V)-.5;};
  const wind=.21*noise(x*.59+z*.30,z*.83)+.115*noise(x*1.5,z*1.07)+.055*noise(x*2.8,z*2.1);
  const drift=(.42*Math.sin(x*.31+z*.22)+.31*Math.cos(z*.37-x*.15))*shoulder;
  const baseH = hills + ripple * Math.min(1, distToTrack / 6) + far - 2.6 + wind*(.36+.64*shoulder)+drift;
  // 门楼落点 (0.5, -30) 前广场局域压平至 -2.35，台基不悬空、不陷雪
  const dArch = Math.hypot(x - 0.5, z + 30);
  const flatT = THREE.MathUtils.smoothstep(dArch, 9.5, 15.5);
  return THREE.MathUtils.lerp(-2.35, baseH, flatT);
}


// Same grid and diagonal as stage PlaneGeometry(144,150,240,250), translated z=-18.
// Sampling the rendered triangle, not just the continuous height function,
// prevents tires, ground lights and trunks from penetrating tessellated drifts.
function snowSurfaceHeight(x,z,step=.6){
  const gx=(x+72)/step,gz=(z+93)/step,ix=Math.floor(gx),iz=Math.floor(gz);
  if(ix<0||ix>=144/step||iz<0||iz>=150/step)return snowHeight(x,z);
  const fx=gx-ix,fz=gz-iz,x0=-72+ix*step,z0=-93+iz*step;
  const a=snowHeight(x0,z0),b=snowHeight(x0+step,z0),c=snowHeight(x0,z0+step),d=snowHeight(x0+step,z0+step);
  return fx+fz<=1?a+(b-a)*fx+(c-a)*fz:d+(c-d)*(1-fx)+(b-d)*(1-fz);
}

export { snowSurfaceHeight, rand, pick, jaggedCone, SPLAT_MATS, splatCloud, starField, snowfall, streakField, tickSnow, auroraCurtain, snowHeight };

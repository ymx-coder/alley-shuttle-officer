import localOcclusion from './assets/v26/local-ao.js';
import {valleyLight, valleyMaps, needleCrowns} from './valley-light.js';
import boatmanPart from './assets/v26/boatman.js';
import boatmanHairPart from './assets/v26/boatman-hair.js';
import travellerHeadPart from './assets/v26/traveller-head.js';
import { decodePart, surface } from './craft-v26.js';
import THREE from './three-runtime.js';
import { applyTextureAnisotropy, loadTexture } from './stage-textures.js';

const { sin, cos, PI } = Math;
const TAU = 2 * PI;
const paper = '#eadcbe';

function loadLandscapeMap(file, mirrored = false) {
  const tint = file.endsWith('-ard.webp') ? '#ffc090' : file === 'silk-mineral.webp' ? '#808000' : (file === 'limestone.webp' || file === 'mountain-strata.webp') ? '#808080'
    : file === 'boat-craft.webp' ? '#8c7a96'
    : file === 'dry-brush.webp' ? '#808000cc' : '#8080d980';
  const tex = loadTexture('./src/assets/landscape/' + file, tint);
  tex.wrapS = tex.wrapT = mirrored ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
  return applyTextureAnisotropy(tex);
}

// 统一噪声与柔和侧光工具，供天空、群峦、水纹、云雾、古建与树林共用
const grain = `
  float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1137, .1251, .1795));
    q += dot(q, q.yzx + 19.19);
    return fract((q.x + q.y) * q.z);
  }
  float noise2d(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  float fbm3(vec2 p) {
    return noise2d(p)*.56 + noise2d(p*2.07 + 3.1)*.29 + noise2d(p*4.21 + 7.4)*.15;
  }
`;

function wash(geometry, uniforms, fragment, transparent = false) {
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    depthWrite: !transparent,
    transparent,
    forceSinglePass: true,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 world;
      varying vec2 st;
      void main(){
        st = uv;
        #ifdef USE_INSTANCING
          world=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
        #else
          world=(modelMatrix*vec4(position,1.)).xyz;
        #endif
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }
    `,
    fragmentShader: `
      varying vec3 world;
      varying vec2 st;
      uniform float flow, wind, surge, boatYaw;
      uniform sampler2D capillaryN,capillaryARD;
      uniform vec2 boat, boat2, poleTip;
      uniform sampler2D silkMineral;
      const vec3 sideLight = vec3(-.7403, .4602, .4902);
      const vec3 sun = vec3(-.3792, .2595, -.8882);
      ${grain}
      ${valleyLight}
      void main(){
        vec3 view = normalize(world-cameraPosition);
        ${fragment}
        #include <colorspace_fragment>
      }
    `
  }));
}

// 绢本天色：古绢天光渐变 + 三重淡墨远山层叠 + 晕开薄云带（保留宋画留白气韵但不空）
function sky(uniforms) {
  return wash(new THREE.SphereGeometry(192, 32, 20), uniforms, `
    float h = max(0., view.y);
    float az = atan(view.x, -view.z);
    vec2 silkUv = vec2(az * 2.4, view.y * 7.5);
    vec3 sm = texture2D(silkMineral, silkUv * 3.6).rgb;
    if (sm.r == 0. && sm.g == 0.) sm = vec3(.5, .5, 0.);
    float silkWeave = (sm.r - .5) * .072 + (sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1)) * .012;
    float patina = fbm3(silkUv * 1.3 + 2.1);

    // 1) 古绢天光渐变：地平暖金绢 -> 中空淡青碧绢 -> 上空雅石青 -> 天顶淡墨青，留白有古绢气韵不空板
    vec3 horizonSilk = vec3(.885, .812, .668);
    vec3 lowGlow     = vec3(.825, .792, .678);
    vec3 midSilk     = vec3(.615, .695, .662);
    vec3 upperCyan   = vec3(.415, .545, .562);
    vec3 zenithWash  = vec3(.295, .425, .475);
    vec3 skyCol = mix(horizonSilk, lowGlow, smoothstep(.00, .11, h));
    skyCol = mix(skyCol, midSilk, smoothstep(.09, .24, h));
    skyCol = mix(skyCol, upperCyan, smoothstep(.22, .40, h));
    skyCol = mix(skyCol, zenithWash, smoothstep(.38, .72, h));
    // 绢本氧化泛黄微晕与织纹肌理
    skyCol *= .935 + .110 * patina + silkWeave;

    // 柔和天光漫晕（左侧斜阳暖光晕染，保留自然明暗过渡，绝无硬边日盘）
    float d = length(view - sun);
    skyCol += vec3(.20, .14, .06) * exp(-3.4 * d) * (1. - h * .52);
    skyCol += vec3(.10, .07, .04) * exp(-12. * d);

    // 2) 高远淡墨远山重峦入画（含高远主峰远影，延伸至竖屏中上空并保留天顶舒朗留白）
    float ridgeHigh = .288 + .056 * sin(az * 2.35 + .42) + .038 * cos(az * 5.1 - .75)
                    + .022 * sin(az * 9.8 + 1.1) + .018 * (fbm3(vec2(az * 4.4, 2.2)) - .5);
    float highMask = (1. - smoothstep(ridgeHigh - .016, ridgeHigh + .012, h)) * smoothstep(.11, .21, h);
    float highSlope = clamp((ridgeHigh - h) / .13, 0., 1.);
    vec3 highInkCol = mix(vec3(.345, .465, .488), vec3(.695, .732, .668), smoothstep(.10, .88, highSlope));
    skyCol = mix(skyCol, highInkCol, highMask * .52);

    float ridgeFar = .232 + .064 * sin(az * 2.1 + .65) + .046 * cos(az * 4.7 - .9)
                   + .025 * sin(az * 8.9 + 1.4) + .016 * (fbm3(vec2(az * 3.8, 1.3)) - .5);
    float farMask = (1. - smoothstep(ridgeFar - .014, ridgeFar + .010, h)) * smoothstep(.02, .11, h);
    float farSlope = clamp((ridgeFar - h) / .14, 0., 1.);
    vec3 farInkCol = mix(vec3(.275, .405, .442), vec3(.755, .765, .692), smoothstep(.12, .90, farSlope));
    skyCol = mix(skyCol, farInkCol, farMask * .62);

    float ridgeMid = .162 + .056 * sin(az * 2.9 - 1.15) + .038 * cos(az * 6.1 + .45)
                   + .022 * sin(az * 11.4 - .6) + .016 * (fbm3(vec2(az * 5.2 + 2.7, 3.1)) - .5);
    float midMask = (1. - smoothstep(ridgeMid - .010, ridgeMid + .008, h)) * smoothstep(.00, .06, h);
    float midSlope = clamp((ridgeMid - h) / .12, 0., 1.);
    vec3 midInkCol = mix(vec3(.215, .362, .395), vec3(.725, .748, .668), smoothstep(.16, .92, midSlope));
    skyCol = mix(skyCol, midInkCol, midMask * .68);

    // 3) 宋画高远薄云带晕开（三层错落横斜长云入画：云顶暖绢金、云底淡墨青灰，上部仍留舒朗绢白呼吸感）
    vec2 cp1 = vec2(az * 2.1 - wind * .010, (h - .03 * sin(az * 1.8)) * 11.2);
    float w1 = fbm3(cp1 + vec2(fbm3(cp1 * .65 + 1.4) * 1.25, -.45 * fbm3(cp1 * .55)));
    float band1 = smoothstep(.36, .72, w1) * smoothstep(.15, .24, h) * (1. - smoothstep(.33, .44, h));

    vec2 cp2 = vec2(az * 2.8 + 3.6 - wind * .007, (h + .025 * cos(az * 2.2)) * 13.5 + 1.4);
    float w2 = fbm3(cp2 + fbm3(cp2 * .72) * 1.05);
    float band2 = smoothstep(.40, .75, w2) * smoothstep(.24, .32, h) * (1. - smoothstep(.39, .49, h));

    // 高空一抹清雅疏云，填补竖屏上三分之一空荡同时严守顶部留白
    vec2 cp3 = vec2(az * 2.4 - 2.1 - wind * .005, (h - .022 * sin(az * 2.6 + 1.1)) * 15.5 + 3.2);
    float w3 = fbm3(cp3 + fbm3(cp3 * .68 + .9) * .95);
    float band3 = smoothstep(.46, .78, w3) * smoothstep(.33, .38, h) * (1. - smoothstep(.43, .53, h));

    vec3 cloudWarm = vec3(.948, .902, .782);
    vec3 cloudInk  = vec3(.365, .455, .472);
    float under1 = smoothstep(.62, .30, w1 + (h - .24) * 1.6);
    float under2 = smoothstep(.64, .32, w2 + (h - .32) * 1.5);
    float under3 = smoothstep(.64, .34, w3 + (h - .39) * 1.6);
    skyCol = mix(skyCol, mix(cloudWarm, cloudInk, under1 * .64), band1 * .72);
    skyCol = mix(skyCol, mix(cloudWarm * .97, cloudInk * .92, under2 * .60), band2 * .58);
    skyCol = mix(skyCol, mix(cloudWarm * .94, cloudInk * .88, under3 * .54), band3 * .42);

    // 山腰横绕轻岚云带（柔化远山与近景3D峰峦衔接）
    float waistH = (h - .175) * 12.5;
    float waistCloud = smoothstep(.40, .72, fbm3(vec2(az * 3.6 - wind * .014, h * 18.0 + .8)))
                     * exp(-waistH * waistH);
    skyCol = mix(skyCol, vec3(.925, .886, .778), waistCloud * .62);

    vec2 curl = vec2(az*5.8 - wind*.013, h*27. + w1*1.4);
    float thin = fbm3(curl + vec2(w2*1.7,w3))*.68 + fbm3(curl*2.14)*.32;
    float veil = smoothstep(.36,.7,thin)*smoothstep(.05,.32,h);
    skyCol = mix(skyCol,vec3(.36,.52,.54),veil*.48);
    skyCol += vec3(.14,.11,.078)*smoothstep(.51,.76,thin)*band2;
    float silver = exp(-17.*length(view-vec3(-.10,.225,-.97)));
    // 电影级晴岚山口柔和霞光束（保留古绢留白通透感，不洗白）
    vec3 sunAnchor = normalize(vec3(-.10, .225, -.97));
    vec2 rayDelta = vec2(az - atan(sunAnchor.x, -sunAnchor.z), h - sunAnchor.y);
    float rayAng = atan(rayDelta.y, rayDelta.x);
    float rayRad = length(rayDelta);
    float shafts = (.5 + .5 * sin(rayAng * 14.0 + .6 + wind * .018)) * (.5 + .5 * cos(rayAng * 23.0 - 1.1));
    float godRay = pow(max(1e-4, shafts), 2.2) * exp(-rayRad * 4.4) * smoothstep(.01, .28, h) * (1. - smoothstep(.36, .62, h));
    vec2 horizon = vec2(az*4.+wind*.003,h*24.);
    float spill = fbm3(horizon+vec2(thin,w2))*.52 + fbm3(horizon*2.8+thin)*.32 + .16*fbm3(horizon*8.);
    skyCol = mix(skyCol*vec3(.635,.775,.843),vec3(.99,.817,.56),.47*exp(-h*5.7));
    skyCol = mix(skyCol,vec3(.173,.332,.392),smoothstep(.29,.7,spill)*smoothstep(.08,.41,h)*.65);
    skyCol += vec3(.93,.569,.223)*silver + vec3(.19,.142,.082)*smoothstep(.56,.73,spill);
    skyCol += vec3(.48,.35,.17) * godRay * .34;
    skyCol += (sm.g - .5)*.038 + (hash(floor(gl_FragCoord.xy))-.5)*.043;
    gl_FragColor = vec4(skyCol, 1.);
  `);
}

// 烟波江面：青绿矿物水色渐变、方向长短随机自然短波纹、精确对齐破碎倒影、加强近岸湿色与桥柱/亭基绕流
function river(uniforms) {
  const water = wash(new THREE.PlaneGeometry(250, 250).rotateX(-PI/2), uniforms, `
    float dist = length(cameraPosition - world);
    // 河道柔和蜿蜒中心线
    float channelCenter = sin(world.z * .058) * 1.15;
    float chanSlope = cos(world.z * .058) * .0667;
    float bankDist = abs(world.x - channelCenter);

    // 绢本经纬底纹（细微织理，不压平水色）
    vec3 smFine = texture2D(silkMineral, world.xz * 1.15 + .37).rgb;
    if (smFine.r == 0. && smFine.g == 0.) smFine = vec3(.5, .5, 0.);
    float silkWeave = (smFine.r - .5) * .045 + (sin(gl_FragCoord.x * 1.8) * sin(gl_FragCoord.y * 2.0)) * .008;

    // 多方向长短随机自然水波（三组交错偏转角 + 空间变尺幅域扭曲，彻底消除整齐平行横纹）
    vec2 flowUv = vec2((world.x - channelCenter) * .92 - world.z * chanSlope * .42, world.z);
    float warp = fbm3(flowUv * vec2(.32, .24) + vec2(0., flow * .16));
    float warp2 = fbm3(flowUv * vec2(.58, .46) + vec2(3.7, -flow * .13));
    float lenMod = .65 + .95 * noise2d(flowUv * vec2(.42, .38) + 5.1);

    // 三向随机偏转碎波（+18° / -22° / +6° 微偏流势，各具不同长宽比与断续包络）
    vec2 dirA = vec2(flowUv.x * .95 + flowUv.y * .31, -flowUv.x * .31 + flowUv.y * .95);
    vec2 dirB = vec2(flowUv.x * .93 - flowUv.y * .37,  flowUv.x * .37 + flowUv.y * .93);
    vec2 dirC = vec2(flowUv.x * .99 + flowUv.y * .10, -flowUv.x * .10 + flowUv.y * .99);

    vec2 rCoordA = vec2(dirA.x * (.85 + .65 * lenMod) + warp * 1.65, dirA.y * (3.6 + 1.8 * warp2) + flow * .78 + warp * 2.1);
    vec2 rCoordB = vec2(dirB.x * (1.25 + .55 * warp) + warp2 * 1.45, dirB.y * (5.4 - 1.4 * lenMod) + flow * .62 - warp * 1.7);
    vec2 rCoordC = vec2(dirC.x * (1.95 + .85 * warp2) + warp * 1.2,  dirC.y * (7.2 + 2.2 * warp) + flow * .95 + warp2 * 1.9);

    float envA = smoothstep(.28, .76, noise2d(dirA * vec2(.55, .95) + vec2(2.3, -flow * .18)));
    float envB = smoothstep(.32, .78, noise2d(dirB * vec2(.72, .82) + vec2(-4.1, flow * .14)));
    float envC = smoothstep(.36, .80, noise2d(dirC * vec2(.90, 1.15) + vec2(6.4, -flow * .21)));

    float ripCellA = noise2d(rCoordA);
    float ripCellB = noise2d(rCoordB);
    float ripCellC = noise2d(rCoordC);
    float inkWidth = max(fwidth(rCoordA.x), fwidth(rCoordA.y));
    float aaMask = 1. - smoothstep(.85, 2.35, inkWidth);
    float aaFine = 1. - smoothstep(.42, 1.50, inkWidth);

    float shortRipple = clamp((smoothstep(.46, .84, ripCellA) * envA * .62
                             + smoothstep(.48, .86, ripCellB) * envB * .54), 0., 1.) * aaMask;
    float fineRipple  = smoothstep(.54, .88, ripCellC) * envC * aaFine;
    float ripCell = ripCellA * .55 + ripCellB * .45;

    // 随机短波浪脊（以噪声脊线替代规则正弦横带，绝不排成百叶窗横条）
    float ridgeA = smoothstep(.62, .92, 1. - abs(ripCellA * 2. - 1.)) * envA;
    float ridgeB = smoothstep(.64, .93, 1. - abs(ripCellB * 2. - 1.)) * envB;
    float waveCrest = clamp((ridgeA * .58 + ridgeB * .50) * (.70 + .30 * warp2), 0., 1.) * aaMask;

    // 1) 青绿矿物水色渐变：前景深青碧 -> 江心澄明浅青绿 -> 中远江面适度绢本留白
    float farFade = smoothstep(18., 66., dist);
    float fgDepth = 1. - smoothstep(4., 19., dist);
    float centerOpen = 1. - smoothstep(1.0, 6.2, bankDist + (warp - .5) * 1.45);
    float silkVoid = smoothstep(9., 28., dist) * smoothstep(2.8, .35, bankDist) * (.62 + .38 * (1. - warp));
    vec3 deepJade = vec3(.175, .368, .362);      // 近景/深水石青碧
    vec3 midCeladon = vec3(.345, .545, .505);    // 河心青绿水色
    vec3 paleJadeWater = vec3(.555, .690, .615); // 顺光淡翠绿
    vec3 farSilkMist = vec3(.855, .832, .728);   // 绢本江面留白与远岚
    vec3 lake = mix(deepJade, midCeladon, .35 + .55 * centerOpen);
    lake = mix(lake, paleJadeWater, .24 * centerOpen * (1. - fgDepth * .55) + .18 * (warp - .35));
    lake = mix(lake, deepJade * .82, fgDepth * .30 * (1. - centerOpen * .35));
    lake = mix(lake, farSilkMist, clamp(.52 * farFade + .32 * silkVoid, 0., .84));
    lake *= .95 + .09 * warp + silkWeave;

    // 2) 加强近岸湿色浅滩：左岸山脚礁石带与右岸石堤皆显浓润深青墨湿水边，与淡青江心层次鲜明
    float nearBank = smoothstep(2.2, 6.4, bankDist + (warp - .5) * 1.65);
    float shoalNoise = fbm3(world.xz * vec2(.28, .20) + 2.7);
    float shoal = smoothstep(.30, .70, shoalNoise) * smoothstep(2.0, 4.8, bankDist) * (1. - smoothstep(5.8, 8.6, bankDist));
    lake = mix(lake, vec3(.435, .418, .295), shoal * .44);
    float wetEdge = smoothstep(2.9, 6.2, bankDist + (warp - .5) * 1.35);
    float leftPromD = length((world.xz - vec2(-6.2, -.4)) * vec2(.45, .35));
    float leftWet = exp(-max(0., leftPromD - .75) * 1.65) * smoothstep(3.2, .6, leftPromD);
    float wfD = (bankDist - 4.35 + (warp - .5) * 1.15) * 3.4;
    float wetFoam = exp(-wfD * wfD) * (.38 + .62 * shortRipple);
    lake = mix(lake, vec3(.088, .192, .184), clamp(wetEdge * .82 + leftWet * .64, 0., .88)); // 浓润近岸深青湿色
    lake = mix(lake, vec3(.74, .79, .71), wetFoam * .24 * (1. - farFade * .7));

    // 水榭石基入水湿痕与贴岸水浪涟漪（亭基位于 (4.58, -4.55)，阶梯石基入水半径 ~2.55）
    float pavD = length(world.xz - vec2(4.58, -4.55));
    float pavWet = exp(-max(0., pavD - 2.35) * 1.75) * smoothstep(5.0, 2.0, pavD);
    float pavUnder = smoothstep(2.70, 2.15, pavD);
    float pavRing = exp(-abs(pavD - 2.52) * 8.5) * (.55 + .45 * sin(pavD * 18. - flow * 2.1 + warp * 2.4));
    float pavRing2 = exp(-abs(pavD - 2.98) * 7.2) * (.45 + .55 * sin(pavD * 14. - flow * 1.8 - warp * 2.0));
    lake = mix(lake, vec3(.072, .155, .152), clamp(pavWet * .84 + pavUnder * .50, 0., .90));
    lake = mix(lake, vec3(.84, .85, .75), clamp(pavRing * .42 + pavRing2 * .22, 0., .60));

    // 3) 远山青绿倒影被随机碎波切碎
    float reflStretch = fbm3(vec2(world.x * 2.0 + (warp - .5) * 1.2, world.z * .28 + 1.9));
    float reflSlice = smoothstep(.22, .78, ripCell * .68 + ripCellC * .32);
    float mountainReflMask = smoothstep(1.2, 5.4, bankDist) * (1. - farFade * .70) * reflSlice;
    vec3 mountainReflCol = mix(vec3(.13, .29, .28), vec3(.34, .35, .23), smoothstep(.35, .72, reflStretch));
    lake = mix(lake, mountainReflCol, mountainReflMask * .54 * (.55 + .45 * reflStretch));

    // 自然随机断续波纹：青墨波谷暗笔 + 暖绢微芒短浪脊（无规则横杠）
    float ripFade = 1. - farFade * .52;
    lake = mix(lake, lake * .68 - vec3(.024, .018, .012), (shortRipple * (.46 + .20 * surge) + fineRipple * .16) * ripFade);
    lake = mix(lake, mix(lake, vec3(.88, .88, .77), .54), (waveCrest * .34 + fineRipple * .32) * (1. + .35 * surge) * ripFade);

    // 柔和侧光水波微芒（克制，不做强塑料镜面）
    float sideGlint = pow(max(0., 1. - abs(view.x - sun.x * .6)), 8.) * max(0., -view.z);
    lake += vec3(.20, .17, .10) * sideGlint * (.10 + fineRipple * .42 + waveCrest * .24) * (1. - farFade * .35);

    // 4) 渔船接触阴影、行波V形水痕与撑篙入水涟漪（按船体缩放 1.26 严格对齐）
    float bScale = 1.26;
    vec2 bDelta = (world.xz - boat) / bScale;
    float cy = cos(boatYaw), sy = sin(boatYaw);
    // 旋入船体局部坐标系：localX 沿船艏(-)/船艉(+)，localZ 沿船舷左右
    vec2 bLoc = vec2(bDelta.x * cy - bDelta.y * sy, bDelta.x * sy + bDelta.y * cy);
    float bxNorm = clamp(bLoc.x / 1.92, -1.2, 1.2);
    float hullHalfW = .47 * max(0., 1. - .84 * bxNorm * bxNorm - .12 * bxNorm * bxNorm * bxNorm * bxNorm);
    float dxHull = max(0., abs(bLoc.x) - 1.84);
    float dzHull = max(0., abs(bLoc.y) - hullHalfW);
    float hullEdgeDist = length(vec2(dxHull, dzHull));

    // 紧贴船壳水线的深青墨接触暗影（贴水无偏离，消除悬浮与错位感）
    float hullContact = exp(-hullEdgeDist * 5.8) * smoothstep(2.12, 1.38, abs(bLoc.x));
    float hullUnder = smoothstep(.14, -.04, hullEdgeDist);
    vec2 castLoc = bLoc - vec2(.10, -.06);
    float cNorm = clamp(castLoc.x / 1.92, -1.2, 1.2);
    float cHalfW = .46 * max(0., 1. - .82 * cNorm * cNorm);
    float castDist = length(vec2(max(0., abs(castLoc.x) - 1.72), max(0., abs(castLoc.y) - cHalfW)));
    float castShadow = exp(-castDist * 4.4) * smoothstep(2.08, 1.3, abs(castLoc.x)) * (.68 + .32 * shortRipple);
    lake = mix(lake, vec3(.065, .145, .142), clamp(hullContact * .78 + hullUnder * .42 + castShadow * .28, 0., .86));

    // 船舷贴水细浪、水线微光与艏艉破水 V 形水痕 + 艉后滑行拖痕
    float wake = length(vec2(bLoc.x * .50, bLoc.y + .18 * bLoc.x) + .06 * (warp - .5));
    float wakeRings = sin(24. * wake - flow * 2.4);
    float boatFoam = smoothstep(.48, 1., wakeRings) * (1. - smoothstep(.24, 1.55, wake));
    float hullTrim = exp(-abs(hullEdgeDist - .05) * 22.) * (.72 + .28 * shortRipple) * smoothstep(1.98, 1.48, abs(bLoc.x));
    float sternDist = max(0., bLoc.x + 1.52);
    float vArm = abs(abs(bLoc.y) - (.22 + sternDist * .28));
    float vWake = (1. - smoothstep(.04, .32, vArm)) * step(-1.52, bLoc.x) * (1. - smoothstep(.1, 4.8, sternDist));
    float vRip = .55 + .45 * sin(sternDist * 14. - flow * 2.6 + warp * 2.2);
    float dragRibbon = exp(-abs(bLoc.y) * 3.8) * step(.4, bLoc.x) * (1. - smoothstep(.5, 4.4, bLoc.x));
    lake = mix(lake, vec3(.90, .91, .82), (boatFoam * (.36 + .38 * surge) + hullTrim * .54 + vWake * vRip * (.34 + .32 * surge)) * (.65 + .35 * shortRipple));
    lake = mix(lake, vec3(.22, .36, .34), dragRibbon * (.26 + .16 * surge) * (.65 + .35 * reflSlice));

    // 竹篙入水点微暗接触影 + 随水波破碎调制的自然同心涟漪（柔化生硬白圈，保留清晰液态波纹层次）
    vec2 pDelta = world.xz - poleTip;
    float pR = length(pDelta);
    float pPhase1 = fract(flow * .46);
    float pPhase2 = fract(flow * .46 + .333);
    float pPhase3 = fract(flow * .46 + .667);
    float poleDimple = exp(-pR * 9.5);
    float pBreak = .55 + .45 * sin(atan(pDelta.y, pDelta.x) * 7.0 + warp * 4.5 - flow * 1.2);
    float pr1 = (pR - (.08 + pPhase1 * 1.18)) * 11.5;
    float pr2 = (pR - (.08 + pPhase2 * 1.24)) * 10.5;
    float pr3 = (pR - (.08 + pPhase3 * 1.32)) * 9.5;
    float pt1 = (pR - (.04 + pPhase1 * 1.18)) * 10.0;
    float pt2 = (pR - (.04 + pPhase2 * 1.24)) * 9.0;
    float poleRing1 = exp(-pr1 * pr1) * (1. - pPhase1 * .85);
    float poleRing2 = exp(-pr2 * pr2) * (1. - pPhase2 * .85);
    float poleRing3 = exp(-pr3 * pr3) * (1. - pPhase3 * .88);
    float poleTrough = exp(-pt1 * pt1) * (1. - pPhase1)
                     + exp(-pt2 * pt2) * (1. - pPhase2);
    float poleWave = smoothstep(.24, .92, sin(20. * pR - flow * 3.4)) * (1. - smoothstep(.08, 1.65, pR));
    float poleRim = exp(-abs(pR - .075) * 24.0);
    lake = mix(lake, vec3(.06, .18, .20), clamp(poleDimple * .78 + poleTrough * .56 + poleWave * .24 * (1. - smoothstep(.08, 1.35, pR)), 0., .84));
    lake = mix(lake, vec3(.90, .92, .85), clamp((poleRing1 * .52 + poleRing2 * .42 + poleRing3 * .32 + poleWave * .34 + poleRim * .64) * pBreak * (1. + .35 * surge), 0., .82));

    // 远舟微型接触阴影与轻澜
    vec2 b2Delta = world.xz - boat2;
    float b2R = length(vec2(b2Delta.x * .55, b2Delta.y * 1.35));
    lake = mix(lake, vec3(.12, .22, .21), exp(-b2R * 5.2) * .56);
    lake = mix(lake, vec3(.88, .87, .78), smoothstep(.55, 1., sin(22. * b2R - flow * 2.1)) * (1. - smoothstep(.15, .95, b2R)) * .30);

    // 5) 桥柱绕流：4 根桥柱迎水环形波 + 下游 V 形分流尾涡（加强迎水面亮浪与柱后青碧回涡）
    for (int i = 0; i < 4; i++) {
      vec2 pier = vec2(i < 2 ? -2.2 : 2.2, (i == 0 || i == 2) ? -6.15 : -5.25);
      vec2 d = world.xz - pier;
      float r = length(d);
      float ring = sin(18. * r - flow * 2.9);
      float ringMask = smoothstep(.38, .98, ring) * (1. - smoothstep(.16, 1.28, r));
      float bowFoam = exp(-abs(r - .26) * 16.0) * smoothstep(-.1, .35, d.y);
      float downstream = max(0., -d.y);
      float vSpread = abs(abs(d.x) - (.18 + downstream * .30));
      float wakeArm = (1. - smoothstep(.04, .34, vSpread)) * step(0., -d.y) * (1. - smoothstep(.1, 4.2, downstream));
      float eddy = (1. - smoothstep(0., .78, abs(d.x) + downstream * .20)) * step(0., -d.y) * (1. - smoothstep(0., 3.2, downstream));
      lake = mix(lake, vec3(.14, .28, .28), eddy * .46);
      lake = mix(lake, vec3(.93, .92, .82), clamp(ringMask * (.56 + .25 * surge) + bowFoam * .74, 0., .90));
      lake = mix(lake, vec3(.86, .87, .78), wakeArm * (.48 + .25 * surge) * (.62 + .38 * ripCell));
    }

    // 破碎倒影透明度调制：多向随机碎波遮挡倒影、波谷透出柔和衰减的船体倒影，无整齐横条
    float reflDist = length(vec2(bLoc.x * .44, (bLoc.y - .42) * .56));
    float reflZone = 1. - smoothstep(.22, 3.25, reflDist);
    float sliceA = noise2d(vec2(dirA.x * 1.9 + warp * 1.5, dirA.y * 8.4 + flow * 1.5));
    float sliceB = noise2d(vec2(dirB.x * 2.5 - warp2 * 1.4, dirB.y * 10.6 + flow * 1.25));
    float waterSlice = smoothstep(.22, .78, sliceA * .58 + sliceB * .48 + shortRipple * .28);
    float reflFadeOut = smoothstep(.25, 2.55, reflDist);
    float reflBreakAlpha = .72 + .12 * nearBank + .14 * waterSlice + .10 * farFade;
    reflBreakAlpha -= .28 * reflZone * (1. - reflFadeOut * .78) * (1. - waterSlice * .86);
    float bankShade = shadeAt(world);
    vec2 glossyUv=world.xz*vec2(2.21,8.43)+vec2(flow*.09,flow*.68);
    float facets=noise2d(glossyUv+vec2(warp,warp2)*3.)*.73+noise2d(glossyUv*2.75-flow*.2)*.27;
    float sunPath=exp(-abs(view.x+.17)*7.)*(1.-smoothstep(.06,.28,-view.y));
    float reflectionEdge=smoothstep(.18,.65,-view.y);
    lake *= vec3(.392,.602,.579)*(.62+.51*facets)*(1.-.49*bankShade);
    lake = mix(lake, vec3(.019,.116,.122),.12+.23*reflectionEdge);
    lake = mix(lake,vec3(.056,.155,.15),smoothstep(2.05,4.48,bankDist)*.57);
    lake += vec3(.83,.694,.433)*(.22+1.33*sunPath)*pow(max(1e-4,smoothstep(.54,.94,facets)),3.)*(1.-bankShade);
    lake += vec3(.3,.23,.138)*sunPath;
    float capillary = smoothstep(.54,.91,facets);
    lake += vec3(.24,.255,.207)*capillary*(1.-bankShade)*(.20+.48*poleWave+.36*reflZone);
    // Long grazing glints alternate with broken, dark reflection windows.
    vec2 ripUV=world.xz*vec2(3.87,33.)+vec2(flow*.43,flow*1.54);
    float corrugation=noise2d(ripUV+vec2(warp2,warp)*4.);
    float sheen=smoothstep(.58,.87,corrugation)*(.3+facets);
    lake *= .735+.39*corrugation;
    lake += vec3(.65,.71,.62)*sheen*(.098+.42*sunPath+.16*reflectionEdge)*(1.-bankShade);
    vec2 rippleDomain=vec2(world.x*1.9+world.z*.76,world.z*12.85)+vec2(warp*2.9-flow*.118,warp2*3.+flow*.73);
    float crestNoise=noise2d(rippleDomain*2.7)*.43+noise2d(rippleDomain)*.57;
    float angleF=pow(max(1e-4,1.-abs(view.y)),4.);
    float streak=smoothstep(.54,.72,crestNoise)*smoothstep(.17,.73,facets);
    float spark=pow(max(1e-4,smoothstep(.53,.96,corrugation)),4.)*streak;
    float sunLane=exp(-9.*abs(view.x+.13));
    lake*=vec3(.37,.525,.516)*(.62+.61*crestNoise)*(1.-.21*nearBank);
    lake+=vec3(.062,.101,.108)*angleF;
    lake+=vec3(.43,.40,.326)*streak*(.105+sunLane*.75+.17*angleF)*(1.-bankShade);
    lake+=vec3(1.2,.862,.417)*spark*(.42+sunLane*1.75);
    // Advect two distinct wave trains, with a reflected warm sky at grazing angles.
    vec2 span=world.xz*vec2(.274,.515)+vec2(flow*.032,-flow*.085);
    vec2 rippleN=texture2D(capillaryN,span).rg+texture2D(capillaryN,mat2(.98,.19,-.19,.98)*span*1.57+flow*.094).rg-1.;
    vec3 waterFinish=texture2D(capillaryARD,span).rgb;
    vec3 waterNormal=normalize(vec3(rippleN.x*.55,1.,rippleN.y*.48));
    float fresnel=pow(clamp(1.-abs(dot(waterNormal,view)),1e-4,1.),4.);
    float sunDot=max(1e-4,dot(reflect(view,waterNormal),sun));
    float hot=pow(sunDot, mix(116.,25.,waterFinish.g));
    lake=lake*(.76+.37*waterFinish.b)*(.76+.24*waterFinish.r);
    lake+=vec3(.16,.20,.203)*fresnel+vec3(1.32,.89,.41)*hot*(1.-bankShade);
    float surfaceFilm=clamp(reflBreakAlpha-.179+.13*(facets-.5)+.36*(corrugation-.4)+.26*(crestNoise-.38)+.25*streak,.32,.987);
    // Break up the silhouette of reflected objects with patches of opaque, sunlit water.
    float filmJitter=noise2d(vec2(world.x*8.5+warp*3.,world.z*52.+flow*1.2));
    surfaceFilm=mix(surfaceFilm,.988,.62*smoothstep(.27,.71,filmJitter));
    surfaceFilm=clamp(surfaceFilm-.028+.34*rippleN.y-.095*fresnel,.56,.997);
    // At steep viewing angles the river bed replaces the bright sky below the horizon.
    surfaceFilm=mix(surfaceFilm,.968,smoothstep(.08,.57,abs(view.y))*.84);
    lake*=1.+.17*(waterFinish.b-.5);
    lake+=vec3(.016,.044,.044)*(1.-streak);
    if(pR<1.52) {
      float radius = pR+.026*(facets-.5)+.014*(corrugation-.5);
      float rad = fract(2.54*radius-flow*.89);
      float front=abs(rad-.56), trough=abs(rad-.433);
      float softness=max(.024,min(.14,1.25*fwidth(pR)));
      float falloff=(1.-smoothstep(.05,1.45,pR))*(.45+.55*corrugation)*(.65+.35*pBreak);
      float lip=1.-smoothstep(.010,.048+softness,front);
      float contact=exp(-abs(radius-.057)*68.);
      lake=mix(lake,vec3(.009,.043,.051),.76*(1.-smoothstep(.01,.14,trough))*falloff);
      lake+=vec3(.92,.88,.74)*(.36*lip+.52*contact)*falloff*(.58+.52*corrugation);
      surfaceFilm=mix(surfaceFilm,.94,clamp(falloff*(contact+lip+.20),0.,1.));
    }
    gl_FragColor = vec4(stock(lake*.85,dist), surfaceFilm);
  `, true);
  water.renderOrder = 1;
  water.name = '烟波江面';
  return water;
}

// 群峦：宋代青绿山峦峰势（陡峭山脊 + 错落岩台 + 沟壑山涧 + 折带斧劈岩层皴法 + 石青石绿浓淡 + 苔色薄赭 + 远山淡墨岚雾）
function* peaks(economy, random, maps, uniforms) {
  const points = [], indices = [], uv = [], minerals = [];
  function mountain(x, z, width, height, depth, rocky = false) {
    const far = Math.hypot(x, z - 10) > 48 || z > 10;
    const sides = height < 1 ? (economy?8:10) : far ? (economy?13:16) : economy ? 24 : 47;
    const rows = height < 1 ? 4 : far ? (economy?7:8) : economy ? 13 : 26;
    const phase = random() * TAU;
    const lean = (random() - .5) * width * .76;
    const shoulder = .30 + random() * .36;
    const terraceFreq = 3.2 + random() * 2.2;
    const crestDirX = cos(phase), crestDirZ = sin(phase);
    const crestSpan = rocky ? width * .08 : width * (.14 + random() * .10);
    const start = points.length / 3;

    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      // 峭壁与折台交替的宋画山峰剖面：加强阶梯岩台与坡折转折，彻底告别光滑蓝锥
      const steepness = rocky ? .42 : .58 + .20 * sin(phase);
      const terracePhase = t * terraceFreq + phase * .32;
      const terraceStepWave = sin(terracePhase * TAU) + .42 * sin(terracePhase * TAU * 2.0 - .6);
      const terraceStep = (.051 * terraceStepWave + .022 * sin(t * PI * terraceFreq * 3.0 + phase)) * (1. - t * .36);
      const shoulderShelf = !rocky && !far ? .165 * Math.exp(-Math.pow((t - shoulder) * 5.4, 2))
        + .095 * Math.exp(-Math.pow((t - (shoulder * .48 + .08)) * 6.0, 2)) : 0;
      const crownFlat = !rocky ? .042 * Math.pow(t, 2.2) : 0;
      const size = Math.max(.032, (1 - t) ** steepness * (1 - .14 * sin(t * PI * 1.5 + .4) + terraceStep) + shoulderShelf + crownFlat);
      const offset = lean * (t ** 1.12) + .105 * width * sin(t * 5.6 + phase);

      for (let i = 0; i <= sides; i++) {
        const a = i % sides / sides * TAU;
        // 锐利主棱脊与次级折面支脉（方折坡折轮廓，绝不圆滑）
        const ridgeA = 1. - Math.abs(sin(a * 2.5 + phase + t * .92));
        const ridgeB = 1. - Math.abs(cos(a * 4.0 - t * 1.42 + phase * 1.3));
        const ridgeC = 1. - Math.abs(sin(a * 6.0 + phase * .6 + t * 2.1));
        const crag = .24 * (ridgeA - .5) + .15 * (ridgeB - .5) + .08 * (ridgeC - .5)
          + .055 * cos(a * 8 + phase) + .032 * sin(a * 12 - t * 2.6);
        // 纵切山涧沟壑与阶梯折台
        const gullyRaw = 1. - Math.abs(sin(a * 3.0 + phase * .75 - t * 1.05));
        const gully = THREE.MathUtils.smoothstep(gullyRaw, .52, .95) * sin(t * PI) * (1. - ridgeA * .46) * (rocky ? .48 : 1.);
        const terrace = terraceStepWave + .7*sin(3*a+phase+t*4.2);
        const foldStep = Math.sign(terrace)*Math.pow(Math.abs(terrace),.65);
        const r = Math.max(.022, size * (1 + 1.12 * crag - .21 * gully + .032 * foldStep * (.5 + .5 * ridgeA)));
        const spokes = .081*(ridgeA-.42)+.034*sin(a*9+t*5.8)-.11*gully;
        const outcrop = width*(.013*sin(18*a+phase+12*t)+.012*sin(39*a-18*t)+.01*cos(23*a+49*t))*size;
        const saddle = !rocky ? Math.pow(t, 1.95) * (cos(a - phase) * crestSpan) : 0;
        const crestWave = !rocky ? Math.pow(t, 2.15) * height * .062 * cos((a - phase) * 2.0) : 0;
        const y = (height + .18) * t - .18 + Math.min(1, t * 3.5) * height * size * spokes + crestWave;
        const px = x + offset + crestDirX * saddle + cos(a) * (width*r+outcrop);
        const pz = z + crestDirZ * saddle * .68 + sin(a) * (depth*r+outcrop);
        points.push(px, y, pz);
        uv.push(i / sides * 4.2 + t * .38, t * 1.85 + phase * .4);
        minerals.push(t, rocky ? 1 : 0, crag + .16 * (ridgeB - .5) + foldStep * .14, gully);
        if (i && j) {
          const k = start + j * (sides + 1) + i;
          indices.push(k - sides - 2, k - 1, k, k - sides - 2, k, k - sides - 1);
        }
      }
    }
    // The open last ring used to reveal the sky when looking down during the cruise.
    const rim = start+rows*(sides+1);
    const cap = points.length/3;
    points.push(x+lean+.105*width*sin(5.6+phase),height*1.035,z);
    uv.push(2.48,1.85+phase*.4);
    minerals.push(1,rocky?1:0,.1,0);
    for (let i=0;i<sides;i++) indices.push(rim+i,cap,rim+i+1);
  }

  for (let i = 0; i < 49; i++) {
    if (!(i % 12)) yield;
    const a = i * TAU / 49;
    const radius = 56 + random() * 31;
    const h = a < .28 || a > TAU - .22 ? 10.5 : 11.5 + random() * 19;
    mountain(sin(a) * radius, 10 - cos(a) * radius, 7.5 + random() * 9.5, h, 13);
  }
  for (let i = 3; i <= 21; i++) {
    if (!(i % 8)) yield;
    const a = i * TAU / 24;
    const radius = 27 + random() * 14;
    mountain(sin(a) * radius, 10 - cos(a) * radius, 7 + random() * 5, 5.5 + random() * 12.5, 9);
  }
  [
    [-14, -33, 11, 18.5, 11], [-22, -31, 8, 13.5, 10], [16, -32, 10, 16.5, 11],
    [-16, -22, 5, 11, 6], [-8, -26, 3.2, 10.5, 6], [-11, -19, 5, 7.5, 5], [-13, -27, 4.2, 16.5, 6],
    [10, -25, 4.2, 12.5, 5], [12, -26, 4.2, 14.5, 5], [10, -12, 4.2, 7.2, 6], [14, -22, 6, 13.5, 6],
    [9, -40, 7, 12.5, 10], [-6, -24, 5, 6.2, 7], [7, -18, 6, 7.2, 7],
    [-15, -17, 8, 11.2, 8], [-12, -12, 6, 8.2, 7], [15, -12, 8, 13.2, 9],
    [13, -7, 6, 9, 7], [-12, -4, 5, 6.2, 6], [16, 6, 6, 5.2, 9],
    [5.55, -5.9, 2.5, 1.18, 2.1, true], [7.9, -6.3, 3.7, 2.9, 3.4, true],
    [5.45, -4.4, 2.35, 1.32, 2.45, true], [3.65, -5.3, 1.35, .62, 1.45, true],
    [-5.4, -6, 3.1, 1.5, 3.2, true], [-10, 3, 4.3, 2.8, 3.4, true],
    [-7.6, 1, 2.6, 1.39, 2.4, true], [8.1, 2, 2.8, 1.28, 2.9, true],
    [9, 5, 3.1, 2.2, 4, true], [1, 32, 5, 1.5, 4, true]
  ].forEach(row => mountain(...row));
  yield;
  for (let i = 0; i < 48; i++) {
    const sign = i % 2 ? -1 : 1;
    const x = (2.9 + random() * 5.8) * sign;
    mountain(x, -2.35 - random() * 1.7, .38 + random() * .48, .18 + random() * .50, .46, true);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('mineral', new THREE.Float32BufferAttribute(minerals, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    uniforms: {
      sunMap:maps.sunMap, relief:maps.relief, reliefARD:maps.reliefARD,
      craftWeave:maps.craftWeave, craftWeaveARD:maps.craftWeaveARD,
      bluffN:{value:surface("rock-normal")}, bluff:{value:surface("rock-ard")},
      mineralARD: {value:surface('mineral-ard')},
      pigmentN: {value:surface('mineral-normal')},
      limestone: { value: maps.limestone },
      mountainStrata: { value: maps.mountainStrata },
      dryBrush: { value: maps.dryBrush },
      silkMineral: { value: maps.silkMineral },
      wind: uniforms.wind
    },
    side: THREE.FrontSide,
    vertexShader: `
      attribute vec4 mineral;
      varying vec3 n, world;
      varying vec4 v;
      varying vec2 st;
      void main() {
        n = normal;
        v = mineral;
        st = uv;
        world = (modelMatrix*vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }
    `,
    fragmentShader: `
      varying vec3 n, world;
      varying vec4 v;
      varying vec2 st;
      uniform sampler2D dryBrush;
      uniform sampler2D limestone;
      uniform sampler2D mineralARD, pigmentN, bluffN, bluff;
      ${riverRelief}
      uniform sampler2D mountainStrata;
      uniform sampler2D silkMineral;
      uniform float wind;
      const vec3 sideLight = vec3(-.7403, .4602, .4902);
      ${grain}
      ${valleyLight}
      void main() {
        // Blender Cycles 烘焙：RG 切线法线、B 矿物岩色+断续短皴、A 凹缝 AO
        vec4 rock = texture2D(limestone, st);
        if (rock.r == 0. && rock.g == 0.) rock = vec4(.5, .5, .5, 1.);

        // Blender 折带/斧劈岩层贴图（世界高度锚定防峰顶拉伸，RG 岩层法线，B 凹缝AO与岩台苔阶）
        vec2 strataUv = vec2(st.x * .86 + world.x * .022, world.y * .15 + st.y * .36);
        vec3 strata = texture2D(mountainStrata, strataUv).rgb;
        if (strata.r == 0. && strata.g == 0.) strata = vec3(.5, .5, .55);
        float strataAO = smoothstep(.04, .46, strata.b);
        float strataShelf = smoothstep(.52, .90, strata.b);

        // 绢本经纬(R) + 矿物颜料颗粒(G) + 断续短皴(B)
        vec3 smWorld = texture2D(silkMineral, st * 1.35).rgb;
        vec3 smFine  = texture2D(silkMineral, world.xy * .18 + world.zy * .14).rgb;
        vec3 smCun2  = texture2D(silkMineral, vec2(st.x * 2.15 + .37, st.y * 1.85 - .29)).rgb;
        if (smWorld.r == 0. && smWorld.g == 0.) { smWorld = vec3(.5, .5, 0.); smFine = smWorld; smCun2 = smWorld; }
        float silkWeave = (smFine.r - .5) * .085 + (sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1)) * .011;
        float mineralGrain = (smWorld.g - .5) * .34 + (smFine.g - .5) * .22;

        vec2 brushUV = vec2(st.x * 1.45, st.y * 2.25) + world.xz * .042;
        vec4 brush = texture2D(dryBrush, brushUV + .14 * smWorld.rg);
        // 柔化低模三角折痕，把岩壁方折留给 Blender Cycles 3D schist/rock 法线与斧劈皴笔触
        vec3 rawFaceN = cross(dFdx(world), dFdy(world));
        vec3 geoFaceN = length(rawFaceN) > 1e-5 ? normalize(rawFaceN) : normalize(n);
        vec3 baseN = normalize(mix(normalize(n), geoFaceN, .24));
        vec3 tangent = normalize(vec3(-baseN.z, .0001, baseN.x));
        vec3 bitangent = cross(tangent, baseN);

        // 非周期域扭曲斜向斧劈皴 + 纵斜披麻皴 + 水平方折岩台坡折节理
        float warpRock = fbm3(world.xz * .22 + vec2(world.y * .17, -world.y * .14));
        vec2 cliffUv = vec2(st.x * 6.8 + warpRock * 2.5, world.y * .42 - st.x * 1.55 + warpRock * 1.7);
        float cliffBlock = fbm3(cliffUv);
        float hempFib = fbm3(vec2(st.x * 14.5 + warpRock * 2.0, world.y * .26 + st.x * 1.05));
        float ledgeCoord = world.y * .82 + warpRock * 2.4 + sin(world.x * .35 + world.z * .28) * .55;
        float ledgeFrac = fract(ledgeCoord);
        float ledgeLip = smoothstep(.70, .96, ledgeFrac);
        float ledgeUnder = 1. - smoothstep(.02, .26, ledgeFrac);
        float fracture = smoothstep(.46, .82, fbm3(cliffUv * vec2(2.8, 1.15) + vec2(3.1, -1.7))) * (1. - smoothstep(.20, .84, baseN.y));
        float axeStroke = smoothstep(.42, .80, fbm3(vec2(st.x * 10.8 + world.y * .74 + warpRock * 2.9, world.y * .48 - st.x * 2.3)));
        float foldBelt = smoothstep(.52, .84, 1. - abs(sin(ledgeCoord * 3.14159 + (cliffBlock - .5) * 2.2)));
        float cragFacet = (cliffBlock - .5) * 1.38 + (hempFib - .5) * .52 + (ledgeLip - ledgeUnder) * .42;

        vec3 normal = normalize(baseN
          + .84 * ((rock.r - .5) * tangent + (rock.g - .5) * bitangent)
          + .94 * ((strata.r - .5) * tangent + (strata.g - .5) * bitangent)
          + .72 * ((brush.r - .5) * tangent + (brush.g - .5) * bitangent)
          + bitangent * ((fracture * -.66) + cragFacet * .54 - ledgeUnder * .48)
          + tangent * (cragFacet * .64 + (hempFib - .5) * .44));

        float terrace = clamp(smoothstep(.34, .76, normal.y) * .62 + strataShelf * .32 + ledgeLip * .24, 0., 1.);
        float slopeSteep = 1. - smoothstep(.18, .66, normal.y);
        float gully = v.w;
        float pigment = clamp(rock.b + mineralGrain * .56 + (strata.b - .5) * .36 + cragFacet * .42, 0., 1.);
        float washVar = fbm3(world.xz * .13 + world.y * .11);

        // 千里江山图矿物质感设色（线性空间校色防 sRGB 发灰发浅）：头青石青峰巅 -> 浓翠头绿/二绿山腹 -> 温厚山脚赭石
        float mineralHeight = clamp(v.x + v.z * .42 + (washVar - .5) * .28 - gully * .16, 0., 1.);
        vec3 deepAzurite = vec3(.018, .088, .248);   // 深浓头青石青（高饱和沉厚矿彩，绝不发粉塑料蓝）
        vec3 azurite     = vec3(.048, .185, .312);   // 二青石青
        vec3 malachite   = vec3(.062, .268, .178);   // 头绿石绿
        vec3 lightJade   = vec3(.148, .368, .225);   // 二绿明翠
        vec3 ochreRock   = vec3(.465, .268, .108);   // 山脚温厚赭石
        vec3 ochreDeep   = vec3(.315, .168, .062);   // 阴面沉赭石
        vec3 inkCrevice  = vec3(.024, .046, .054);   // 焦墨皴骨

        // 明确区分石绿中坡与石青高崖：石绿在坡面/岩台清晰显色，石青凝于陡脊与峰巅
        vec3 greenBlue = mix(lightJade, malachite, smoothstep(.10, .52, mineralHeight + mineralGrain * .28));
        greenBlue = mix(greenBlue, mix(azurite, deepAzurite, smoothstep(.28, .80, pigment)),
                        smoothstep(.46, .84, mineralHeight + slopeSteep * .22 - terrace * .22));

        // 岩台、崩石与坡脚自然显露温厚赭石底色（含左岸礁石与群山山腰岩台）
        float ochreMask = smoothstep(.28, .72,
          terrace * .48 + (1. - v.x) * .60 + v.y * .46 + (washVar - .44) * .34 - v.z * .26);
        vec3 ochreBase = mix(ochreDeep, ochreRock, smoothstep(.25, .82, cliffBlock * .65 + washVar * .35));
        vec3 albedo = mix(greenBlue, ochreBase, ochreMask * .88);

        // 强烈石青石绿皴纹 + 焦墨斧劈皴 + 折带岩台暗缝 + 披麻皴（全山高矮皆有笔墨肌理，彻底去塑料）
        float cunCluster = smoothstep(.20, .68, fbm3(st * 2.8 + 1.7));
        float brokenCun = clamp((smWorld.b * .96 + smCun2.b * .74) * (.45 + .90 * cunCluster), 0., 1.);
        float cunMask = brokenCun * (1. - terrace * .36) * (.28 + .72 * smoothstep(.01, .16, v.x));
        float dry = brush.b * (.54 + .62 * slopeSteep) * (.32 + .68 * smoothstep(.02, .18, v.x));
        float hempLine = smoothstep(.52, .86, hempFib) * (.45 + .55 * slopeSteep);
        float creviceInk = (1. - strataAO) * .62 + gully * .52 + fracture * .56 * slopeSteep
                         + axeStroke * .46 * slopeSteep + hempLine * .34 + ledgeUnder * .46 + foldBelt * .24;
        // 皴笔带深石青墨色而非单一黑灰，呼应青绿山水勾皴设色法
        vec3 cunInkCol = mix(inkCrevice, deepAzurite * .48, smoothstep(.30, .78, v.x) * .55);
        albedo = mix(albedo, cunInkCol, min(.92, cunMask * .64 + dry * .84 + creviceInk * .72));
        albedo *= 1. + (.8 - brush.a) * .46;

        // 岩台肩缘与湿润沟谷点染头绿石绿与焦墨苔点（宋画点苔层次）
        float mossNoise = smFine.g * .62 + washVar * .42;
        float mossDab = smoothstep(.46, .76, mossNoise) * (terrace * .84 + gully * .50) * (1. - v.x * .32);
        float inkDot = smoothstep(.66, .86, fbm3(world.xz * 1.65 + world.y * .95)) * (terrace + ledgeLip * .5) * smoothstep(.10, .82, v.x);
        albedo = mix(albedo, vec3(.085, .295, .155), mossDab * .66);
        albedo = mix(albedo, vec3(.032, .085, .078), inkDot * .62);

        // 强化宋画侧光岩台坡折明暗（阳面暖赭翠绿亮台 vs 阴面沉石青焦墨峭壁 + 深度 AO）
        float ndl = dot(normal, sideLight);
        float softSide = smoothstep(-.22, .64, ndl);
        float ridgeRim = smoothstep(.28, .82, ndl) * smoothstep(.22, .82, cliffBlock + ledgeLip * .35);
        float hemi = .5 + .5 * normal.y;
        float ao = (.32 + .68 * rock.a) * (.44 + .56 * strataAO) * (1. - gully * .32 - fracture * .26 - ledgeUnder * .20);
        vec3 lightTint = mix(vec3(.34, .46, .56), vec3(1.18, 1.00, .80), softSide);
        vec3 c = albedo * lightTint * (.30 + .82 * softSide + .10 * hemi) * ao;
        c += mix(vec3(.07, .18, .12), vec3(.20, .14, .05), ochreMask) * ridgeRim * .24 * ao;
        c += albedo * mineralGrain * .30;
        c *= 1. + silkWeave;

        // 山脚赭石过渡带显著加强（直贯山麓与近水坡脚，石青顶/石绿腰/赭石脚三段设色一目了然）
        float dist = length(cameraPosition - world);
        float footBand = (1. - smoothstep(.25, 4.35 + washVar * 1.95, world.y)) * (1. - smoothstep(28., 64., dist) * .48);
        float lowHeightOchre = (1. - smoothstep(.08, .38, v.x)) * (1. - smoothstep(32., 70., dist) * .55);
        float footOchre = clamp(max(footBand * (.78 + .38 * washVar), lowHeightOchre * .72) + exp(-abs(world.y - 1.25) * 1.05) * .30, 0., 1.);
        // 赭石山脚仍保留岩隙焦墨皴纹与石绿苔斑，绝不变成平光黄土块
        vec3 ochreFootCol = mix(vec3(.34, .19, .075), vec3(.52, .31, .135), softSide) * (.56 + .44 * ao) * (1. - creviceInk * .42);
        c = mix(c, ochreFootCol, footOchre * .78);
        float waterEdge = exp(-max(0., world.y) * 3.8);
        c = mix(c, vec3(.095, .185, .168), waterEdge * .68);

        // Broken mineral washes. World projection keeps brush size stable on narrow summits.
        vec2 sheet = vec2(world.x*.13 + world.z*.082, world.y*.106 + world.z*.018);
        sheet += vec2(smWorld.r-.5,smFine.g-.5)*.018;
        vec3 washA = texture2D(mineralARD,sheet).rgb;
        vec3 washB = texture2D(mineralARD,vec2(-sheet.x*.56,sheet.y*.67)+.13).rgb;
        vec2 grit = texture2D(pigmentN,sheet).rg-.5;
        float trace = clamp((.82-washA.b)*1.68 + (.83-washB.b)*.84,0.,1.);
        float azWeight = smoothstep(.18,.93,v.x+.1*(washB.b-.6)+.065*softSide);
        vec3 greenWash = mix(vec3(.019,.182,.118),vec3(.092,.46,.294),softSide);
        vec3 blueWash = mix(vec3(.016,.089,.152),vec3(.041,.27,.38),softSide);
        vec3 ink = mix(greenWash,blueWash,azWeight);
        ink = mix(ink,vec3(.41,.237,.091)*(.68+.42*softSide),footOchre*.84);
        float haze = smoothstep(30.,80.,dist);
        c = mix(c,ink*(.83+.24*ao),.49+.14*washB.g);
        c *= (.93+.09*washA.r)*(1.0-trace*(.48-.22*haze)+.20*grit.x-.16*grit.y);
        c += vec3(.045,.038,.017)*smoothstep(.89,.99,washA.b)*(.34+.66*washB.b);
        c *= 1.+.088*(hash(floor(gl_FragCoord.xy))-.5)+silkWeave;
        // 近/中/远三层青绿淡墨空气透视与谷间流动岚雾（近中景左山保持清晰矿彩皴纹，远山再入淡墨岚雾）
        // Alternating broken limestone beds and warm grazing light, independent of the radial mesh UV.
        vec2 wall = vec2(world.x*.19 + world.z*.157,world.y*.126 + world.z*.066 + world.x*.038);
        vec3 cragMat = texture2D(bluff,wall).rgb;
        vec3 fineMat = texture2D(bluff,wall*3.73+.52).rgb;
        vec3 slopeGrit = texture2D(bluffN,wall).rgb*2.-1.;
        vec2 splitSlope; vec3 stratum;
        sampleSurface(wall*1.67 + vec2(.037*washB.b,.064*washA.b),vec2(0.,1.),splitSlope,stratum);
        vec3 keyN = normalize(normal + vec3(splitSlope.x,splitSlope.y,splitSlope.x*.57)*.66 + vec3(.44*slopeGrit.x,.56*slopeGrit.y,.22*slopeGrit.z));
        float east = smoothstep(-.12,.9,dot(keyN,sunward));
        float sunStrength = (1.-shadeAt(world))*east;
        float chips = .45+.88*cragMat.b+.36*(fineMat.b-.5);
        float mottling = smoothstep(.22,.68,cragMat.b*.65+washB.b*.35);
        vec3 verdigris = mix(vec3(.032,.146,.10),vec3(.088,.238,.101),mottling);
        float ledge = fbm3(world.xz*.84+world.y*vec2(.75,2.8));
        float greenCover = smoothstep(.052,.51,keyN.y+gully*.24+ledge*.47-.19)*smoothstep(.18,.68,cragMat.b);
        verdigris*=.52+.74*ledge;
        float lichen=smoothstep(.44,.61,ledge+.1*trace-.1*azWeight);
        c=mix(c,vec3(.035,.105,.048)*(.6+.91*ledge),.62*lichen*greenCover);
        c = mix(c,verdigris,greenCover*(1.-.52*azWeight)*.82);
        c *= vec3(.235,.361,.459) + vec3(1.6,1.31,.86)*sunStrength;
        c *= clamp(chips*(.66+.34*cragMat.r),.34,1.46);
        c += vec3(.015,.029,.032)*(.37+.38*normal.y);
        c *= (.61+.71*stratum.b)*(.69+.31*stratum.r);
        c += vec3(.12,.13,.12)*sunStrength*response(keyN,normalize(cameraPosition-world),stratum.g);
        c = stock(c,dist);
        float midInk = smoothstep(27., 64., dist);
        float farInk = smoothstep(54., 98., dist);
        float farMist = smoothstep(66., 122., dist);
        vec3 midCeladon = mix(vec3(.12, .30, .34), vec3(.26, .44, .42), smoothstep(.1, .85, v.x));
        vec3 paleInkMountain = mix(vec3(.24, .37, .41), vec3(.48, .56, .53), smoothstep(.12, .85, v.x));
        c = mix(c, midCeladon * (1. + silkWeave * .6), midInk * .24);
        c = mix(c, paleInkMountain * (1. + silkWeave * .6), farInk * .46);
        float mistDrift = .75 + .25 * fbm3(world.xz * .06 - vec2(wind * .018, 0.));
        float valleyMist = exp(-max(0., world.y - .35) * (.34 - gully * .08)) * smoothstep(24., 56., dist) * (1. + gully * .40) * mistDrift;
        vec3 silkFog = vec3(.858, .828, .718) * (1. + silkWeave * .5);
        float layers = smoothstep(21.,69.,dist)*(.17+.16*mistDrift);
        float vaporNoise = fbm3(vec2(world.x*.17 + world.z*.026+wind*.011,world.y*.79 + .54*mistDrift));
        float valleyBank = 1.-smoothstep(.36,2.6,abs(world.y-3.9+.046*world.x-1.18*mistDrift));
        c=mix(c,vec3(.715,.755,.654),.43*valleyBank*smoothstep(.29,.73,vaporNoise)*smoothstep(16.,34.,dist));
        c = mix(c,vec3(.426,.564,.565), layers);
        c = mix(c, silkFog, min(.82, farMist * .45 + valleyMist * .44));

        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = '石青石绿 · 群峦';
  return mesh;
}

// 统一静态网格拼装器：自动写入法线、世界尺度 UV、材质类别 (0瓦垄 / 1木纹 / 2石基粉墙 / 3竹篷帆布)
// 与顶点色，使村屋、亭子、石桥、渔舟与主干叶簇全部具备真实材质颗粒、磨损与柔和侧光，彻底去塑料感
function workshop({ rigged = false } = {}) {
  const points = [], indices = [], colors = [], uvs = [], kinds = [], crowns=[];
  const rigs = rigged ? [] : null;
  let curRig = [0, 0, 0, 0];
  const pigments = new Map();

  function setRig(kind = 0, weight = 0, p1 = 0, p2 = 0) {
    curRig = [kind, weight, p1, p2];
  }

  function vertex([x, y, z], tint, value = 1, u = 0, v = 0, kind = 1, rigOverride = null) {
    if (!pigments.has(tint)) pigments.set(tint, new THREE.Color(tint));
    const { r, g, b } = pigments.get(tint);
    points.push(x, y, z);
    colors.push(r * value, g * value, b * value);
    uvs.push(u, v);
    kinds.push(kind);
    if (rigs) {
      const rg = rigOverride || curRig;
      rigs.push(rg[0], rg[1], rg[2], rg[3]);
    }
    return points.length / 3 - 1;
  }

  function quad(a, b, c, d, tint, shade = 1, kind = 2, uvScale = 1.1) {
    const w = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * uvScale;
    const h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]) * uvScale;
    const k = vertex(a, tint, shade, 0, 0, kind);
    vertex(b, tint, shade, w, 0, kind);
    vertex(c, tint, Math.min(1.12, shade * 1.06), w, h, kind);
    vertex(d, tint, Math.min(1.12, shade * 1.06), 0, h, kind);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  function pole(a, b, r, tint, end = r, sides = 5, kind = 1, uvScale = 1.4, rigA = null, rigB = null) {
    const dirVec = new THREE.Vector3().fromArray(b).sub(new THREE.Vector3().fromArray(a));
    const len = Math.max(1e-4, dirVec.length());
    dirVec.divideScalar(len);
    const u = new THREE.Vector3(Math.abs(dirVec.x) < .9 ? 1 : 0, 0, Math.abs(dirVec.x) < .9 ? 0 : 1)
      .cross(dirVec).normalize();
    const v = u.clone().cross(dirVec);
    const first = points.length / 3;
    for (let i = 0; i < sides; i++) {
      const angle = i * TAU / sides;
      const dir = u.clone().multiplyScalar(cos(angle)).addScaledVector(v, sin(angle));
      const shade = .86 + dir.y * .18 - dir.x * .12;
      const uu = (i / sides) * Math.max(1, r * 5 * uvScale);
      const k = vertex([a[0] + dir.x * r, a[1] + dir.y * r, a[2] + dir.z * r], tint, shade * .88, uu, 0, kind, rigA);
      vertex([b[0] + dir.x * end, b[1] + dir.y * end, b[2] + dir.z * end], tint, shade, uu, len * uvScale, kind, rigB);
      const next = first + ((i + 1) % sides) * 2;
      indices.push(k, k + 1, next + 1, k, next + 1, next);
      if (sides >= 6 && i > 0 && i < sides - 1) indices.push(first, k, next, first + 1, k + 1, next + 1);
    }
  }

  function ringLoft(rings, tint, kind = 3, uvScale = 1.6) {
    const start = points.length / 3;
    const segs = rings[0].pts.length;
    for (let r = 0; r < rings.length; r++) {
      const row = rings[r];
      const vCoord = (r / Math.max(1, rings.length - 1)) * uvScale;
      for (let s = 0; s <= segs; s++) {
        const pt = row.pts[s % segs];
        const shade = row.shades ? row.shades[s % segs] : (row.shade ?? 1);
        vertex(pt, row.tint || tint, shade, (s / segs) * uvScale, vCoord, kind, row.rig || null);
        if (r > 0 && s > 0) {
          const k = start + r * (segs + 1) + s;
          const prev = k - (segs + 1);
          indices.push(prev - 1, prev, k, prev - 1, k, k - 1);
        }
      }
    }
  }

  function ellipsoid([cx, cy, cz], rx, ry, rz, tint, kind = 5, segs = 8, ringsN = 5, rigOverride = null) {
    const start = points.length / 3;
    for (let j = 0; j <= ringsN; j++) {
      const phi = (j / ringsN) * PI;
      const sp = sin(phi), cp = cos(phi);
      for (let i = 0; i <= segs; i++) {
        const th = (i / segs) * TAU;
        const ct = cos(th), st = sin(th);
        const shade = .78 + .26 * cp - .08 * ct;
        vertex([cx + rx * sp * ct, cy + ry * cp, cz + rz * sp * st], tint, shade, i / segs, j / ringsN, kind, rigOverride);
        if (j > 0 && i > 0) {
          const k = start + j * (segs + 1) + i;
          const prev = k - (segs + 1);
          indices.push(prev - 1, prev, k, prev - 1, k, k - 1);
        }
      }
    }
  }

  function uvQuad(a, b, c, d, uvA, uvB, uvC, uvD, tint, shade = 1, kind = 2, shades = null, cornerRig = null) {
    const sh = shades || [shade, shade, Math.min(1.12, shade * 1.06), Math.min(1.12, shade * 1.06)];
    const k = vertex(a, tint, sh[0], uvA[0], uvA[1], kind, cornerRig?.[0]);
    vertex(b, tint, sh[1], uvB[0], uvB[1], kind, cornerRig?.[1]);
    vertex(c, tint, sh[2], uvC[0], uvC[1], kind, cornerRig?.[2]);
    vertex(d, tint, sh[3], uvD[0], uvD[1], kind, cornerRig?.[3]);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  // 体积感多层云朵状松针团簇：多瓣圆润层叠针垫 + 枝底深凹阴影 + 自然针缘起伏（彻底告别尖锐绿三角片）
  function foliageCluster(cx, cy, cz, rx, ry, rz, tint, random, segs = 7) {
    crowns.push([cx,cy,cz,rx,ry]);
    const subLobes = segs >= 7 ? 3 : segs >= 6 ? 2 : 1;
    const nSeg = segs >= 7 ? 8 : segs >= 5 ? 6 : 5;
    for (let lobe = 0; lobe < subLobes; lobe++) {
      const ang = lobe * 2.094 + random() * 1.1;
      const offR = lobe === 0 ? 0 : rx * (.34 + random() * .16);
      const lx = cx + cos(ang) * offR;
      const lz = cz + sin(ang) * offR * (rz / Math.max(.05, rx));
      const ly = cy + (lobe === 0 ? ry * .03 : lobe === 1 ? -.14 * ry : -.09 * ry);
      const sxy = lobe === 0 ? .76 : lobe === 1 ? .64 : .56;
      const sy = lobe === 0 ? .88 : lobe === 1 ? .74 : .68;
      const rX = rx * sxy * .72, rY = ry * sy * .57, rZ = rz * sxy * .72;
      const topIdx = vertex([lx + (random() - .5) * rX * .14, ly + rY * .96, lz + (random() - .5) * rZ * .14], tint, 1.24, .5, 1, 4);
      const botIdx = vertex([lx, ly - rY * .42, lz], tint, .24, .5, 0, 4);
      const upperStart = points.length / 3;
      for (let i = 0; i < nSeg; i++) {
        const a = i * TAU / nSeg + lobe * .45;
        const softWave = .88 + .16 * sin(a * 3.0 + lobe) + (random() - .5) * .12;
        const px = lx + cos(a) * rX * .82 * softWave;
        const pz = lz + sin(a) * rZ * .82 * softWave;
        const py = ly + rY * (.44 + .12 * cos(a * 2.0 + lobe) + (random() - .5) * .08);
        vertex([px, py, pz], tint, 1.04 + .10 * cos(a * 2.0) + random() * .08, i / nSeg * 2.4, .76, 4);
      }
      const lowerStart = points.length / 3;
      for (let i = 0; i < nSeg; i++) {
        const a = (i + .42) * TAU / nSeg + lobe * .45;
        const softWave = .92 + .18 * cos(a * 3.0 - lobe) + (random() - .5) * .12;
        const px = lx + cos(a) * rX * 1.04 * softWave;
        const pz = lz + sin(a) * rZ * 1.04 * softWave;
        const py = ly - rY * (.12 + .10 * sin(a * 2.0) + (random() - .5) * .08);
        vertex([px, py, pz], tint, .36 + random() * .14, i / nSeg * 2.4, .22, 4);
      }
      for (let i = 0; i < nSeg; i++) {
        const n = (i + 1) % nSeg;
        indices.push(topIdx, upperStart + n, upperStart + i);
        indices.push(upperStart + i, lowerStart + n, lowerStart + i);
        indices.push(upperStart + i, upperStart + n, lowerStart + n);
        indices.push(botIdx, lowerStart + i, lowerStart + n);
      }
    }
  }

  function geometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('matKind', new THREE.Float32BufferAttribute(kinds, 1));
    if (rigs) geo.setAttribute('aRig', new THREE.Float32BufferAttribute(rigs, 4));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function mesh(name, material) {
    const obj = new THREE.Mesh(geometry(), material);
    obj.name = name;
    return obj;
  }

  // Full Blender detail is reserved for the near boat.
  function ferryman(center, part = boatmanPart) {
    const start = points.length / 3;
    // The head faces slightly along the pole. Hands keep their original grip space.
    decodePart(part,(x,y,z,col,u,v,kind,w) => {
      const head = Math.abs(w-.9)<.001;
      const sinYaw = head ? .638 : .52, cosYaw=Math.sqrt(1-sinYaw*sinYaw);
      const cy = head ? .9995*y-.031*z : y;
      const cz = head ? .9995*z+.031*y : z;
      vertex([center[0]+cosYaw*x-sinYaw*cz, center[1]+cy,center[2]+sinYaw*x+cosYaw*cz],
        col,1,u,v,kind,[1,w,0,0]);
    },(a,b,c)=>indices.push(start+a,start+b,start+c));
  }
  // Blender sculpted Song-dynasty head for bridge travellers and distant boatman.
  function characterHead(center, scale, yaw = 0, slot = 0, kind = 5, rig = [0, 0, 0, 0]) {
    const start = points.length / 3;
    const sy = sin(yaw), cy = cos(yaw);
    const uShift = slot ? .5 : 0.;
    decodePart(travellerHeadPart, (x, y, z, col, u, v) => {
      const px = (cy * x + sy * z) * scale;
      const py = y * scale;
      const pz = (-sy * x + cy * z) * scale;
      vertex([center[0] + px, center[1] + py, center[2] + pz], col, 1, u + uShift, v, kind, rig);
    }, (a, b, c) => indices.push(start + a, start + b, start + c));
  }
  return { pole, quad, uvQuad, foliageCluster, ringLoft, ellipsoid, setRig, geometry, mesh, ferryman, characterHead, crowns };
}

// 古建/舟楫/树林共享材质着色器：接入 Blender 烘焙瓦垄、石基、木纹、竹篷与绢本矿物颗粒
// Two linear atlases. Use continuous derivatives across the repeating seam.
// Fade back to the existing wide-shot pigment layer before mips cross tiles.
const riverRelief = `
  uniform sampler2D relief, reliefARD, craftWeave, craftWeaveARD;
  void sampleSurface(vec2 coord,vec2 tile, out vec2 tilt,out vec3 ard){
    vec2 dx=dFdx(coord),dy=dFdy(coord);
    float fade=1.-smoothstep(.009,.045,max(length(dx),length(dy)));
    vec2 p=tile*.5+(8.+fract(coord)*512.)/1056.;
    tilt=(textureGrad(relief,p,dx*.484848,dy*.484848).rg*2.-1.)*fade;
    ard=mix(vec3(1.,.77,.55),textureGrad(reliefARD,p,dx*.484848,dy*.484848).rgb,fade);
  }
  void sampleCraftWeave(vec2 coord,float slot, out vec2 tilt,out vec3 ard){
    vec2 dx=dFdx(coord),dy=dFdy(coord);
    float fade=1.-smoothstep(.010,.052,max(length(dx),length(dy)));
    vec2 p=vec2(slot*.5+(8.+fract(coord.x)*512.)/1056., (8.+fract(coord.y)*512.)/528.);
    vec2 gradScale=vec2(.484848, .969697);
    tilt=(textureGrad(craftWeave,p,dx*gradScale,dy*gradScale).rg*2.-1.)*fade;
    ard=mix(vec3(1.,.82,.64),textureGrad(craftWeaveARD,p,dx*gradScale,dy*gradScale).rgb,fade);
  }
  float response(vec3 n,vec3 look,float rough){
    vec3 h=normalize(vec3(-.539457,.774382,-.330635)+look);
    return (1.-rough)*pow(max(1e-4,dot(n,h)),mix(76.,9.,rough));
  }
`;

function createCraftMaterial(maps, uniforms, { instanced = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      sunMap:maps.sunMap, relief:maps.relief, reliefARD:maps.reliefARD,
      craftWeave:maps.craftWeave, craftWeaveARD:maps.craftWeaveARD,
      roofTile: { value: maps.roofTile },
      stoneMasonry: { value: maps.stoneMasonry },
      woodBamboo: { value: maps.woodBamboo },
      dryBrush: { value: maps.dryBrush },
      silkMineral: { value: maps.silkMineral },
      travellerFace: { value: surface('traveller-face') },
      wind: uniforms.wind
    },
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float matKind;
      uniform float wind;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec2 vUv;
      varying float vKind;
      void main() {
        vColor = color;
        vUv = uv;
        vKind = matKind;
        vec3 pos = position;
        ${instanced ? `
          #ifdef USE_INSTANCING_COLOR
            vColor *= mix(vec3(1.), instanceColor, step(3.5, matKind) * step(matKind, 4.5));
          #endif
          vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.);
          // 叶簇随微风轻摆，主干与人物保持稳固
          float sway = step(3.5, matKind) * step(matKind, 4.5) * max(0., pos.y) * .045;
          wp.x += sin(wind * .85 + wp.z * .4 + wp.x * .3) * sway;
          vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        ` : `
          vec4 wp = modelMatrix * vec4(pos, 1.);
          float sway = step(3.5, matKind) * step(matKind, 4.5) * .028;
          wp.x += sin(wind * .95 + wp.z * .55 + wp.x * .4) * sway;
          vNormal = normalize(mat3(modelMatrix) * normal);
        `}
        // 镜像只在水下起伏，水线处与岸上轮廓相接。
        if (modelMatrix[1].y < 0.) {
          wp.y = min(wp.y,-.003);
          float depth = smoothstep(0., 1.8, -wp.y);
          wp.x += depth * (.09*sin(14.*wp.y+wind*1.6) + .045*sin(23.*wp.z+wind));
          wp.z += depth * .055*sin(32.*wp.y+wind*1.2);
        }
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D dryBrush;
      uniform sampler2D roofTile;
      uniform sampler2D stoneMasonry;
      uniform sampler2D woodBamboo;
      uniform sampler2D silkMineral;
      uniform sampler2D travellerFace;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec2 vUv;
      varying float vKind;
      const vec3 sideLight = vec3(-.7403, .4602, .4902);
      ${grain}
      ${valleyLight}
      ${riverRelief}
      mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
        vec3 dp1 = dFdx(p); vec3 dp2 = dFdy(p);
        vec2 duv1 = dFdx(uv); vec2 duv2 = dFdy(uv);
        vec3 dp2perp = cross(dp2, N); vec3 dp1perp = cross(N, dp1);
        vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
        vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
        float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
        return mat3(T * invmax, B * invmax, N);
      }
      void main() {
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 tangent = normalize(abs(n.y) < .92 ? cross(vec3(0., 1., 0.), n) : vec3(1., 0., 0.));
        vec3 bitangent = cross(n, tangent);

        // 绢本经纬与矿物颗粒
        vec3 sm = texture2D(silkMineral, vWorld.xy * .36 + vWorld.zy * .28).rgb;
        if (sm.r == 0. && sm.g == 0.) sm = vec3(.5, .5, 0.);
        float silkWeave = (sm.r - .5) * .072 + (sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1)) * .010;
        float mineralGrain = (sm.g - .5) * .26;
        vec4 brush = texture2D(dryBrush, (vWorld.xy + .66*vWorld.zy)*.63);
        float cunWear = min(1.,sm.b + brush.b*.64);
        n = normalize(n + .42*((brush.r-.5)*tangent + (brush.g-.5)*bitangent));

        vec3 base = vColor;
        float ao = 1.;
        float detailShade = 1. + (.8 - brush.a) * .34;

        if (vKind < .5) {
          // 0: 青瓦瓦垄与瓦当（Blender 3D 烘焙筒瓦法线+凹槽AO+风化磨损）
          vec4 tile = texture2D(roofTile, vUv * vec2(1.45, 1.25));
          if (tile.a == 0.) tile = vec4(.5, .5, .85, .5);
          n = normalize(n + .68 * ((tile.r - .5) * tangent + (tile.g - .5) * bitangent));
          ao = .55 + .45 * tile.b;
          float ridgeWear = (tile.a - .5) * .24;
          base = mix(base, vec3(.52, .56, .44), smoothstep(.62, .88, tile.a) * .28); // 瓦垄轻苔与风霜
          vec2 seams = vec2((vWorld.x+vWorld.z*.12)*5.2,vWorld.y*8.);
          float lip = smoothstep(.81,.99,fract(seams.y+.04*sin(seams.x*6.28)));
          float tileLight = hash(floor(seams));
          base *= (.84 + .21*tileLight + ridgeWear)*(1.-lip*.39);
        } else if (vKind < 1.5) {
          // 1: 古建风化木构/朱漆柱/窗棂/船板（木纹纤维+缝隙AO+磨损露木）
          vec4 wb = texture2D(woodBamboo, vUv * vec2(.85, .55));
          if (wb.a == 0.) wb = vec4(.55, .55, .85, .5);
          float grainH = wb.r - .5;
          n = normalize(n + .38 * grainH * tangent);
          ao = .64 + .36 * wb.b;
          base *= .84 + .34 * wb.r;
          // 边角漆面微磨损（按木色比例自然泛旧，杜绝深色门扇出现亮白闪电裂纹）
          float wear = smoothstep(.52, .86, wb.a * .75 + cunWear * .35);
          base *= mix(.68, 1., smoothstep(.02, .27, abs(vWorld.y) + brush.b * .15));
          base = mix(base, base * vec3(1.24, 1.14, 1.02) + vec3(.018, .014, .010), wear * .28);
        } else if (vKind < 2.5) {
          // 2: 区分江南白墙灰泥粉墙 (plaster Cycles 烘焙，线性色 R>0.46/G>0.40) vs 青石基座/石阶/拱桥砌石 (R<0.30)
          float isPlaster = smoothstep(.44, .58, vColor.r) * smoothstep(.38, .52, vColor.g) * (1. - smoothstep(.82, .94, abs(n.y)));
          vec4 st = texture2D(stoneMasonry, vUv * .82);
          if (st.a == 0.) st = vec4(.5, .5, .88, .5);
          vec2 plTilt; vec3 plFinish;
          sampleCraftWeave(vec2(vWorld.x + vWorld.z, vWorld.y) * .88, 1.0, plTilt, plFinish);
          vec3 nStone = normalize(n + .76 * ((st.r - .5) * tangent + (st.g - .5) * bitangent));
          vec3 nPlaster = normalize(n + .48 * (plTilt.x * tangent + plTilt.y * bitangent));
          n = normalize(mix(nStone, nPlaster, isPlaster));
          float aoStone = .50 + .50 * st.b;
          float aoPlaster = .72 + .28 * plFinish.r;
          ao = mix(aoStone, aoPlaster, isPlaster);
          base *= mix(.86 + .28 * st.a, .78 + .30 * plFinish.b, isPlaster);
          // 块石横纵砌缝仅作用于石基/石阶/石桥，白墙粉墙彻底去除瓷砖灰缝
          float courseY = 1. - smoothstep(.0, .14, min(fract(vWorld.y * 3.2), 1. - fract(vWorld.y * 3.2)));
          float brickRow = floor(vWorld.y*3.2);
          float joint = fract((vWorld.x+vWorld.z)*1.45+brickRow*.5);
          float mortar = 1.-smoothstep(.006,.038,min(joint,1.-joint));
          float stoneBand = (1.-smoothstep(1.02,1.78,abs(vWorld.y))) * (1.-abs(n.y)) * (1. - isPlaster);
          ao *= 1.-max(courseY*.31,mortar*.26)*stoneBand;
          base *= 1.+stoneBand*(hash(vec2(brickRow,floor((vWorld.x+vWorld.z)*1.45+brickRow*.5)))-.5)*.35;
          // 近水毛细湿暗浸痕 + 潮线青苔 + 水面泛白水碱细线（亭基/桥墩入水自然衔接）
          float wetH = max(0., abs(vWorld.y) - .04 - (brush.b - .3) * .24);
          float wetDeep = exp(-wetH * 2.4);
          float wetCapillary = exp(-wetH * 1.15);
          float tlD = (abs(vWorld.y) - .08) * 18.0;
          float tideLine = exp(-tlD * tlD);
          base = mix(base, base * vec3(.32, .44, .41), clamp(wetDeep * .72 + wetCapillary * .24, 0., .84) * (1. - isPlaster * .65));
          base = mix(base, vec3(.22, .38, .28), wetCapillary * smoothstep(.35, .75, brush.b + sm.g * .45) * .48 * (1. - isPlaster * .6));
          base = mix(base, vec3(.68, .72, .64), tideLine * .28 * (1. - isPlaster));
          // 粉墙微黄旧渍与底部淡淡返潮青苔痕
          float wallBottomDamp = exp(-max(0., abs(vWorld.y) - .95) * 2.2) * isPlaster;
          base = mix(base, vec3(.66, .64, .54), wallBottomDamp * .22);
          base = mix(base, vec3(.34, .42, .35), cunWear * .14 * (.4 + .6 * wetDeep) * (1. - isPlaster * .55));
        } else if (vKind < 3.5) {
          // 3: 编织竹篷与帆布（编织经纬压纹+竹篾阴影+日晒磨损）
          vec4 wb = texture2D(woodBamboo, vUv * vec2(1.85, 1.35));
          if (wb.a == 0.) wb = vec4(.55, .55, .85, .5);
          n = normalize(n + .52 * ((wb.g - .5) * tangent + (wb.b - .5) * bitangent));
          ao = .58 + .42 * wb.b;
          base *= .78 + .42 * wb.g;
          base = mix(base, vec3(.42, .33, .22), smoothstep(.60, .86, wb.a) * .24);
        } else if (vKind < 4.5) {
          // 4: 体积感松针叶簇（高频松针扇簇肌理 + 冠顶受光石绿 vs 枝底墨绿阴影，消除塑料绿饼）
          float clusterMacro = fbm3(vWorld.xz * 2.2 + vWorld.y * 2.1);
          float needleFan = fbm3(vWorld.xz * 7.8 + vWorld.y * 6.4);
          float needleRim = smoothstep(.36, .76, needleFan * .72 + sm.g * .45);
          n = normalize(n + .58 * ((needleFan - .5) * tangent + (clusterMacro - .5) * bitangent));
          float topDome = smoothstep(-.25, .75, n.y);
          vec3 shadowPine = base * vec3(.42, .52, .48);
          vec3 litPine = base * vec3(.81,.76,.63);
          base = mix(shadowPine, litPine, clamp(topDome * .68 + needleRim * .46, 0., 1.));
          base = mix(base, vec3(.031,.076,.05), (1. - needleRim) * .36 + cunWear * .24);
          ao = .46 + .54 * topDome * (.65 + .35 * clusterMacro);
        } else {
          // 5: 宋代桥上行人 Blender 雕刻五官面部（Cycles 烘焙 512px 双槽人像贴图 + 暖肤柔和透光）
          base = texture2D(travellerFace, vUv).rgb;
          detailShade = 1.0;
          ao = 1.0;
        }

        vec2 tilt; vec3 finish;
        vec2 course=vec2(vWorld.x+vWorld.z*.73,vWorld.y+.62*vWorld.z*abs(n.y));
        vec2 grainUV=vKind<.5?vUv*vec2(1.,1.62):vKind<1.5?course.yx*vec2(.72,2.35):course*1.07;
        sampleSurface(grainUV,vKind<.5?vec2(1.,0.):vKind<1.5?vec2(0.):vec2(0.,1.),tilt,finish);
        float isPlasterMask = step(1.5, vKind) * step(vKind, 2.5) * smoothstep(.44, .58, vColor.r) * smoothstep(.38, .52, vColor.g) * (1. - smoothstep(.82, .94, abs(n.y)));
        float amount=(1.-smoothstep(2.55,3.49,vKind)) * (1. - isPlasterMask);
        n=normalize(n+amount*(tilt.x*tangent+tilt.y*bitangent)*.74);
        base*=mix(1.,.54+.80*finish.b,amount);
        ao*=mix(1.,finish.r,.72*amount);
        // 柔和侧光 + 暖绢天光 + 轻微水面漫反射（全哑光宣绢矿物感，人物面部叠暖肤透光与正面柔补）
        float ndl = dot(n, sideLight);
        float softSide = smoothstep(-.48, .92, ndl);
        float hemi = .5 + .5 * n.y;
        float underEave = mix(.72, 1., hemi);
        vec3 lightTint = mix(vec3(.80, .85, .82), vec3(1.06, .98, .86), softSide);
        vec3 c = base * lightTint * (.54 + .52 * softSide + .14 * underEave) * ao * detailShade;
        float occlusion = shadeAt(vec3(vWorld.x,abs(vWorld.y),vWorld.z));
        float lightWrap = smoothstep(-.18,.86,dot(n,sunward))*(1.-occlusion);
        vec3 shadeLight = vec3(.36,.48,.55)*(.70+.30*hemi);
        c *= shadeLight + vec3(1.37,1.08,.66)*lightWrap;
        if (vKind > 4.5) {
          float sssTerm = exp(-ndl * ndl * 3.2);
          float riverUp = clamp(-n.y * .45 + .52, 0., 1.);
          c += base * (vec3(.13, .055, .028) * sssTerm + vec3(.055, .046, .036) * riverUp);
        }
        c += vec3(.008,.015,.013)*hemi;
        c += vec3(.19,.17,.135)*lightWrap*amount*response(n,normalize(cameraPosition-vWorld),finish.g);
        c = stock(c,length(cameraPosition-vWorld));
        c += base * mineralGrain * .20;
        c = mix(c, vec3(.14,.26,.23), smoothstep(.02,1.3,-vWorld.y)*.36);
        c *= 1. + silkWeave;

        // 远景淡墨空气透视与古绢岚雾
        float dist = length(cameraPosition - vWorld);
        float farInk = smoothstep(24., 66., dist);
        float farMist = smoothstep(42., 94., dist);
        c = mix(c, vec3(.48, .57, .55), farInk * .45);
        float valleyMist = exp(-max(0., vWorld.y - .3) * .30) * smoothstep(18., 44., dist);
        c = mix(c, vec3(.882, .842, .728), min(.90, farMist * .70 + valleyMist * .52));

        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }
    `
  });
}

// 宋画克制矿物色调（去高饱和糖果塑料色）
const bark = '#593e2e';
const darkWood = '#3d2c21';
const charcoal = '#2a3736';
const lacquer = '#8c3f2c';
const antGold = '#b59154';
const tileDeep = '#31504e';
const tileMid = '#3f625c';
const stoneLight = '#8b8f7e';
const stoneMid = '#6b7568';
const stoneWet = '#46544c';
const plaster = '#e2d4b5';
const bambooTone = '#9c7e4e';

// 苍松（近景英雄松与中景松）：苍劲盘根弯曲主干 + 递归分叉枝干(主枝->叉枝->梢枝) + 参差针叶团簇（去绿饼）
function pine({ pole, foliageCluster }, random, x, y, z, h, lean, close, economy = false) {
  const bend = t => [
    x + h * (t * lean + .075 * sin(t * 7.2 + x)),
    y + h * t,
    z + .070 * h * sin(t * 5.8 + z)
  ];
  // 深植岩岸的粗壮盘根树基与分段弯曲主干（杜绝树根悬空）
  pole([x, Math.min(y-.48,-.14), z], bend(0), h * .078, bark, h * .048, close ? 7 : 5, 1, 1.8);
  if (close) {
    // Upper rock ledges vary with hill tessellation. The root flare reaches the
    // measured contact height, with tapered roots disappearing into the bank.
    const contact = x===-8.15 ? (economy?1.28:2.54) : x===8.76 ? 1.58 :
      x===6.31?.9:x===-3.95?1.25:x===-8.45?2.05:.06;
    const trunk = bend(Math.max(.01,(contact-y+.285)/h));
    for (let i = 0; i < 7; i++) {
      const a = i * TAU / 7 + x, r = h * (.145 + .051 * cos(3 * a));
      const joint=[trunk[0]+.55*r*cos(a),contact+.048+.069*sin(a*3),trunk[2]+.55*r*sin(a)];
      pole(trunk,joint,h*.033,bark,h*.019,5,1,2.8);
      pole(joint,[trunk[0]+r*cos(a),contact-.47,trunk[2]+r*sin(a)],h*.021,bark,h*.004,4,1);
    }
  }
  const segs = close ? 8 : 5;
  for (let i = 1; i <= segs; i++) {
    const t0 = (i - 1) / segs, t1 = i / segs;
    pole(bend(t0), bend(t1), h * (.048 - .034 * t0), bark, h * (.048 - .034 * t1), close ? 6 : 5, 1, 1.8);
  }

  const tones = ['#1b4439', '#255847', '#326952', '#447a5b', '#1f4c41'];
  // 递归分叉枝干：按黄金角错落叉分，枝梢微微上挑托起锯齿针叶簇，枝下露苍劲枝骨
  function growBranch(origin, yaw, pitch, len, rad, depth) {
    const cp = cos(pitch), sp = sin(pitch);
    const mid = [
      origin[0] + cos(yaw) * cp * len * .52,
      origin[1] + sp * len * .46 - len * .06,
      origin[2] + sin(yaw) * cp * len * .52
    ];
    const tip = [
      origin[0] + cos(yaw) * cp * len,
      origin[1] + sp * len + len * .05,
      origin[2] + sin(yaw) * cp * len
    ];
    const rMid = rad * .76, rTip = rad * .48;
    const sides = depth >= 2 ? 5 : 4;
    if (close && depth >= 2) {
      pole(origin, mid, rad, bark, rMid, sides, 1, 1.5);
      pole(mid, tip, rMid, darkWood, rTip, sides, 1, 1.5);
    } else {
      pole(origin, tip, rad, depth === 1 ? darkWood : bark, rTip, sides, 1, 1.4);
    }

    if (depth <= 1) {
      const rx = Math.max(.06 * h, len * (.58 + .24 * random()));
      const ry = rx * (.34 + .14 * random());
      const rz = rx * (.68 + .22 * random());
      const tone = tones[Math.floor(random() * tones.length)];
      foliageCluster(tip[0], tip[1] + ry * .38, tip[2], rx, ry, rz, tone, random, close ? (economy ? 6 : 7) : (economy ? 4 : 5));
      return;
    }

    const forks = 2;
    for (let f = 0; f < forks; f++) {
      const sign = f === 0 ? -1 : 1;
      const childOrigin = f === 0 && depth === 3 ? mid : tip;
      const childYaw = yaw + sign * (.48 + .36 * random()) + (random() - .5) * .18;
      const childPitch = Math.min(.52, pitch + .10 + .16 * random());
      const childLen = len * (.62 + .18 * random());
      growBranch(childOrigin, childYaw, childPitch, childLen, rTip * 1.08, depth - 1);
    }
    if (depth === 2 && close) {
      // 中段侧梢补一簇错落小针团，让松冠虚实疏朗有枝干穿插
      const tone = tones[Math.floor(random() * tones.length)];
      foliageCluster(tip[0], tip[1] + .030 * h, tip[2], len * .36, len * .16, len * .34, tone, random, 5);
    }
  }

  const boughs = close ? 7 : 4;
  for (let i = 0; i < boughs; i++) {
    const k = i / boughs;
    const angle = i * 2.399 + x * .72;
    const origin = bend(.36 + Math.floor(k*3)*.21 + (i%3)*.043);
    const len = h * (.29 - k * .15) * (.82 + .36 * random());
    const pitch = -.08 + .26 * k + (random() - .5) * .10;
    const rad = h * (.021 - .010 * k);
    growBranch(origin, angle, pitch, len, rad, close ? (k < .65 ? 3 : 2) : 2);
  }
  // 冠顶分叉双梢 + 参差顶松簇
  const topOrigin = bend(.94);
  growBranch(topOrigin, x + .4, .42, h * .14, h * .011, 1);
  growBranch(topOrigin, x + 3.4, .34, h * .12, h * .010, 1);
}

// 实例化山林树木原型：弯曲主干 + 递归叉枝 + 立体锯齿叶簇，合批绘制 1 DrawCall 覆满山麓与沟谷
function buildGrovePrototype(economy) {
  let s = 419;
  const rnd = () => ((s = Math.imul(1664525, s) + 1013904223 >>> 0) / 4294967296);
  const kit = workshop();
  const { pole, foliageCluster } = kit;
  // 弯曲主干
  pole([0, -.26, 0], [.06, .58, .03], .098, bark, .062, 5, 1, 1.5);
  pole([.06, .58, .03], [-.04, 1.26, -.04], .062, bark, .030, 5, 1, 1.5);
  // 4 条主分枝 + 二级小叉枝 + 参差针叶簇
  const branchSpecs = [
    [0.0, .62, .54, .22, .38, .19, '#245544'],
    [2.1, .78, .48, .18, .35, .18, '#30664f'],
    [4.2, .94, .44, .16, .34, .17, '#1e493d'],
    [1.1, 1.12, .32, .18, .32, .16, '#3d7256']
  ];
  const segs = economy ? 5 : 6;
  for (const [ang, bh, reach, lift, cr, cy, col] of branchSpecs) {
    const bx = cos(ang) * reach, bz = sin(ang) * reach, by = bh + lift;
    const t = (bh - .58) / .66;
    const root = [.06 - .1 * t, bh, .03 - .07 * t];
    pole(root, [bx, by, bz], .032, bark, .013, 4, 1);
    const subA = ang + .55;
    const sx = bx + cos(subA) * reach * .42, sz = bz + sin(subA) * reach * .42, sy = by + lift * .35;
    pole([bx, by, bz], [sx, sy, sz], .014, darkWood, .007, 4, 1);
    foliageCluster(sx, sy + cy * .40, sz, cr * .92, cy, cr * .86, col, rnd, segs);
  }
  foliageCluster(0, 1.40, 0, .38, .21, .36, '#356b52', rnd, segs);
  foliageCluster(.12, 1.16, -.10, .30, .17, .28, '#235143', rnd, segs);
  return kit.geometry();
}

// 水榭亭台：入水阶梯抛石护岸 + 暖青石砌台基 + 临水石阶与岸线衔接 + 柱脚石础、朱漆木柱、厚檐瓦垄与暖绢灯笼
function pavilion({ pole, quad }, x, y, z, s, tiers, economy = false) {
  const pt = (a, b, c) => [x + a * s, y + b * s, z + c * s];
  const post = (a, b, r, color, kind = 1) => pole(a, b, r * s, color, r * s, 5, kind);
  // 宽厚入水抛石护基与阶梯青石护岸（直插水底 -0.82，杜绝任何缝隙与灰块悬空感）
  const waterBot = (-y - .82) / s;
  const waterBed = (-y + .06) / s;
  const wetBandY = (-y + .42) / s;
  const midTier = (-y + y * .68) / s;
  const baseSides = economy ? 8 : 10;
  const buttressCount = economy ? 6 : 8;
  // 1) 底层宽阔入水乱石护脚（圆润过渡，深潜江底）
  pole(pt(0, waterBot, 0), pt(0, waterBed, 0), 2.38 * s, '#344743', 2.16 * s, baseSides, 2);
  // 2) 水线湿暗青苔石砌层（y=0..0.42 显深青湿润水痕）
  pole(pt(0, waterBed, 0), pt(0, wetBandY, 0), 2.12 * s, '#41534a', 1.92 * s, baseSides, 2);
  // 3) 中层温润风化条石挡墙（赭灰暖青过渡，消除冷灰死板块感）
  pole(pt(0, wetBandY, 0), pt(0, midTier, 0), 1.88 * s, '#6d705f', 1.72 * s, baseSides, 2);
  pole(pt(0, midTier, 0), pt(0, -.12, 0), 1.68 * s, '#7b7865', 1.56 * s, baseSides, 2);
  // 4) 顶层挑沿青石压顶石板
  pole(pt(0, -.12, 0), pt(0, .03, 0), 1.58 * s, '#918d76', 1.50 * s, baseSides, 2);
  // 环周斜坡石扶壁与岸线乱石护坎（将亭基稳固锚接至水底与后侧山岸）
  for (let i = 0; i < buttressCount; i++) {
    const a = TAU * i / buttressCount + PI / buttressCount;
    const ca = cos(a), sa = sin(a);
    const rFoot = (2.28 + (i % 2) * .22) * s;
    pole(pt(ca * rFoot / s, waterBot, sa * rFoot / s), pt(ca * 1.56, -.08, sa * 1.56), .30 * s, '#485950', .18 * s, 5, 2);
    // 水边自然堆叠礁石护脚
    pole(pt(ca * (rFoot / s + .15), waterBot, sa * (rFoot / s + .15)), pt(ca * 1.98, wetBandY + (i % 2) * .12, sa * 1.98), .44 * s, i % 2 ? '#596356' : '#4a5a50', .24 * s, 5, 2);
  }
  // 临水亲水石阶（主亭面向河道方向由台基直踏入水，增强建筑落地与亲水衔接）
  if (tiers >= 2) {
    for (let st = 0; st < 5; st++) {
      const f = st / 4;
      const sy = -.06 - f * (y + .18) / s;
      const dist = 1.48 + st * .26;
      const wStep = (.52 + st * .06);
      const nx = -.78, nz = .62; // 朝向左前江面
      const tx = .62, tz = .78;
      const c0 = pt(nx * dist, sy, nz * dist);
      const c1 = pt(nx * (dist + .30), sy, nz * (dist + .30));
      const p00 = [c0[0] - tx * wStep * s, c0[1], c0[2] - tz * wStep * s];
      const p10 = [c0[0] + tx * wStep * s, c0[1], c0[2] + tz * wStep * s];
      const p11 = [c1[0] + tx * wStep * s, c1[1], c1[2] + tz * wStep * s];
      const p01 = [c1[0] - tx * wStep * s, c1[1], c1[2] - tz * wStep * s];
      quad(p00, p10, p11, p01, st >= 3 ? '#43554c' : '#85826d', .92 - st * .06, 2, 1.4);
      const botY = sy - .24;
      quad([p01[0], botY, p01[2]], [p11[0], botY, p11[2]], p11, p01, '#3e4e46', .74, 2, 1.4);
    }
    // 亭背侧宽石堤直接并入岸坡山脚，完全消除岸线断层
    pole(pt(1.15, waterBot, -.35), pt(2.55, .15, -.85), 1.05 * s, '#636858', .82 * s, 6, 2);
  }

  for (let l = 0; l < tiers; l++) {
    const base = l * 1.36, width = 1.09 - l * .2;
    const point = (i, t, r, h) => {
      const a = TAU * i / 6, b = a + TAU / 6;
      return pt(r * width * (cos(a) * (1 - t) + cos(b) * t), base + h, r * width * (sin(a) * (1 - t) + sin(b) * t));
    };
    for (let i = 0; i < 6; i++) {
      // 柱脚石础 + 木柱
      if (l === 0) pole(point(i, 0, .84, -.02), point(i, 0, .84, .16), .11 * s, stoneMid, .09 * s, 6, 2);
      post(point(i, 0, .84, l === 0 ? .14 : 0), point(i, 0, .84, 1.37), .062, lacquer, 1);
      for (const [h, r, w] of [[0, 1.14, .085], [.33, 1.09, .028], [1.18, .84, .080], [1.32, .95, .076]]) {
        post(point(i, 0, r, h), point(i, 1, r, h), w, h === 0 ? darkWood : lacquer, 1);
        post(point(i, 0, r, h + w), point(i, 1, r, h + w), w * .22, antGold, 1);
      }
      for (let j = 0; j < 6; j++) {
        post(point(i, j / 6, 1.09, .04), point(i, j / 6, 1.09, .35), .018, lacquer, 1);
        post(point(i, j / 6, .82, 1.08), point(i, j / 6, .82, 1.31), .024, antGold, 1);
      }
      if (l > 0) {
        quad(point(i, 0, .76, 0), point(i, 1, .76, 0), point(i, 1, .76, 1.21), point(i, 0, .76, 1.21), '#c9b086', .84, 2, 1.2);
        for (let j = 0; j < 5; j++) post(point(i, j / 5, .79, .22), point(i, j / 5, .79, 1.15), .026, darkWood, 1);
      }
      // 曲线攒尖厚檐（kind=0 青瓦瓦垄）+ 飞檐椽子 + 瓦当滴水
      const roof = (t, u) => point(i, t, 1.56 - u * (l === tiers - 1 ? 1.53 : .89),
        1.24 + .34 * Math.pow(2 * t - 1, 4) * (1 - u) + .12 * u + (l === tiers - 1 ? .85 : .28) * u * u);
      for (let j = 0; j < 8; j++) {
        const t = j / 8, b = (j + 1) / 8;
        // 檐口厚封檐板 + 瓦当圆头
        post(roof(t, 0), roof(b, 0), .038, darkWood, 1);
        const [wx, wy, wz] = roof((t + b) * .5, 0);
        pole([wx, wy - .025 * s, wz], [wx, wy + .022 * s, wz], .038 * s, '#294443', .032 * s, 5, 0);
        for (let k = 0; k < 4; k++) {
          const u = k / 4, v = (k + 1) / 4;
          quad(roof(t, u), roof(b, u), roof(b, v), roof(t, v), j % 2 ? tileDeep : tileMid, .92, 0, 1.8);
          if (!j) post(roof(0, u), roof(0, v), .044, antGold, 1);
        }
      }
      const [a, b, c] = roof(0, 0);
      post([a, b, c], [a, b - .24 * s, c], .012, darkWood, 1);
      post([a, b - .16 * s, c], [a, b - .37 * s, c], .076, '#d97a3a', 3);
      post([a, b - .37 * s, c], [a, b - .46 * s, c], .014, antGold, 1);
    }
  }
  const finial = (tiers - 1) * 1.36 + 2.15;
  pole(pt(0, finial, 0), pt(0, finial + .64, 0), .14 * s, antGold, .014 * s, 8, 1);
}

// 石拱桥：青石桥柱、拱券石块、风化石桥面、朱漆木栏杆
function bridge({ pole, quad }) {
  for (const px of [-2.2, 2.2]) for (const pz of [-6.15, -5.25]) {
    pole([px, -.55, pz], [px, 1.15, pz], .19, stoneMid, .16, 8, 2);
    pole([px, -.08, pz], [px, .34, pz], .23, stoneWet, .21, 8, 2);
  }
  const span = (t, d, h = 0) => [t * 4, .79 + 1.05 * (1 - t * t) + h, -5.7 + d];
  for (let i = -16; i < 16; i++) {
    const a = i / 16, b = (i + 1) / 16;
    quad(span(a, -.48), span(b, -.48), span(b, .48), span(a, .48), '#b29e7e', .92, 2, 1.6);
    const underside = (t,d) => [4*t, 1.49*Math.sqrt(Math.max(0,1-2.52*t*t))-.13, -5.7+d];
    quad(underside(a,-.48),underside(a,.48),underside(b,.48),underside(b,-.48),stoneWet,.68,2);
    for (const d of [-.48, .48]) {
      const arch = t => underside(t,d);
      quad(arch(a), arch(b), span(b, d), span(a, d), i % 2 ? '#8f8872' : '#9c937b', .84, 2, 1.5);
      pole(arch(a), arch(b), .082, '#b6a585', .082, 5, 2);
      pole(span(a, d, .32), span(b, d, .32), .032, lacquer, .032, 5, 1);
      pole(span(a, d), span(b, d), .060, darkWood, .060, 5, 1);
      if (i % 2 === 0) pole(span(a, d), span(a, d, .42), .046, lacquer, .046, 5, 1);
    }
  }
}

function traveller({ pole, ellipsoid, characterHead }, x, y, z, s, color, yaw = 0, slot = 0) {
  const p = (u, v, w = 0) => [x + s * u, y + s * v, z + s * w];
  // 宋代桥上行旅：长袍交领垂摆、拱手宽袖、Blender 雕刻五官头模（Cycles 烘焙面容）与微扬竹笠
  for (const side of [-1, 1]) {
    pole(p(.08 * side, 0), p(.05 * side, .28), s * .048, charcoal, s * .054, 6, 3);
    pole(p(.11 * side, .62), p(.14 * side, .45, .10), s * .062, color, s * .076, 6, 3);
    pole(p(.14 * side, .45, .10), p(.03 * side, .43, .14), s * .066, color, s * .054, 6, 3);
  }
  pole(p(0, .18), p(0, .48), s * .175, color, s * .135, 9, 3);
  pole(p(0, .48), p(0, .68), s * .135, color, s * .118, 9, 3);
  ellipsoid(p(0, .65, 0), s * .135, s * .052, s * .095, color, 3, 8, 4);
  pole(p(0, .46), p(0, .51), s * .142, darkWood, s * .142, 8, 1);
  // 浅麻内领 + 自然比例颈部 + Blender 5.3.1 雕刻五官头模
  pole(p(0, .66), p(0, .705), s * .068, '#dfd3b8', s * .058, 7, 3);
  pole(p(0, .69), p(0, .76), s * .044, '#a87b5a', s * .040, 6, 3);
  characterHead(p(0, .812, .012), s * .94, yaw, slot, 5);
  // 贴头微扬竹笠，坐实额际不显光额，桥头与漫游视角清晰可见五官
  pole(p(0, .834, -.005), p(0, .908, -.009), s * .244, '#c49d5e', s * .118, 12, 3);
  pole(p(0, .908, -.009), p(0, .962, -.011), s * .118, '#b3894c', s * .022, 10, 3);
}

// 临水村屋：厚檐、瓦当、窗棂、柱脚、石基、窄石院、错缝湿暗石阶，去塑料感
function villageHouse({ pole, quad }, x, y, z, s, flip = 1) {
  const P = (a, b, c) => [x + flip * a * s, y + b * s, z + c * s];

  // 1) 窄石院错缝青石板 + 低矮石院矮墙（近水更湿暗）
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
    const stagger = (j % 2) * .055;
    const wet = j === 2 ? .68 : .88 + ((i + j) % 2) * .08;
    quad(
      P(-1.74 + i * .70 + stagger, .34, .92 + j * .62),
      P(-1.06 + i * .70 + stagger, .34, .92 + j * .62),
      P(-1.06 + i * .70 + stagger, .34, 1.50 + j * .62),
      P(-1.74 + i * .70 + stagger, .34, 1.50 + j * .62),
      j === 2 ? stoneWet : stoneLight, wet, 2, 1.5
    );
  }
  // 院基延入水下，接通门槛和第一级石阶。
  const foot = (-y-.12)/s;
  quad(P(-1.76,foot,2.74),P(1.76,foot,2.74),P(1.76,.33,2.74),P(-1.76,.33,2.74),stoneMid,.78,2);
  quad(P(-1.76,.32,1.14),P(1.76,.32,1.14),P(1.76,.32,2.74),P(-1.76,.32,2.74),stoneWet,.76,2);
  // 窄石院两侧低矮石墙护坎
  for (const sideX of [-1.76, 1.76]) {
    quad(P(sideX, foot, .92), P(sideX, foot, 2.74), P(sideX, .58, 2.74), P(sideX, .58, .92), stoneMid, .86, 2, 1.3);
    pole(P(sideX, .60, .92), P(sideX, .60, 2.76), .068 * s, stoneLight, .068 * s, 5, 2);
  }

  // 2) 厚重青石基座（kind=2 石砌法线+灰缝）
  quad(P(-1.78, foot, -1.18), P(1.78, foot, -1.18), P(1.78, .36, -1.18), P(-1.78, .36, -1.18), stoneMid, .78, 2, 1.2);
  quad(P(-1.78, foot, 1.18), P(1.78, foot, 1.18), P(1.78, .36, 1.18), P(-1.78, .36, 1.18), stoneLight, .92, 2, 1.2);
  quad(P(-1.78, foot, -1.18), P(-1.78, foot, 1.18), P(-1.78, .36, 1.18), P(-1.78, .36, -1.18), stoneMid, .84, 2, 1.2);
  quad(P(1.78, foot, -1.18), P(1.78, foot, 1.18), P(1.78, .36, 1.18), P(1.78, .36, -1.18), stoneMid, .82, 2, 1.2);
  // 石基压顶条石
  quad(P(-1.82, .36, 1.20), P(1.82, .36, 1.20), P(1.82, .36, -1.20), P(-1.82, .36, -1.20), stoneLight, .94, 2, 1.4);

  // 3) 绢色灰泥粉墙与山墙（kind=2 含微颗粒与湿碱痕迹）
  quad(P(-1.55, .36, 1.02), P(1.55, .36, 1.02), P(1.55, 1.72, 1.02), P(-1.55, 1.72, 1.02), plaster, .96, 2, .55);
  quad(P(-1.55, .36, -1.02), P(1.55, .36, -1.02), P(1.55, 1.72, -1.02), P(-1.55, 1.72, -1.02), '#d4c4a2', .82, 2, .55);
  quad(P(-1.55, .36, -1.02), P(-1.55, .36, 1.02), P(-1.55, 1.72, 1.02), P(-1.55, 1.72, -1.02), '#dccca9', .90, 2, .55);
  quad(P(1.55, .36, -1.02), P(1.55, .36, 1.02), P(1.55, 1.72, 1.02), P(1.55, 1.72, -1.02), '#d5c5a3', .86, 2, .55);
  // 山墙三角与木构梁枋
  quad(P(-1.55, 1.72, -1.02), P(-1.55, 1.72, 1.02), P(-1.55, 2.66, 0), P(-1.55, 2.66, 0), '#dac9a6', .92, 2, .55);
  quad(P(1.55, 1.72, -1.02), P(1.55, 1.72, 1.02), P(1.55, 2.66, 0), P(1.55, 2.66, 0), '#d3c3a0', .86, 2, .55);
  pole(P(-1.58, 1.72, 1.05), P(1.58, 1.72, 1.05), .055 * s, darkWood, .055 * s, 5, 1);
  pole(P(-1.58, 1.72, -1.05), P(1.58, 1.72, -1.05), .055 * s, darkWood, .055 * s, 5, 1);

  // 4) 雕凿鼓形石柱脚 + 风化木柱 + 门框与精细木窗棂
  for (const a of [-1.46, -.52, .52, 1.46]) {
    // 柱脚石础（双层鼓形）
    pole(P(a, .34, 1.08), P(a, .48, 1.08), .155 * s, stoneMid, .140 * s, 7, 2);
    pole(P(a, .48, 1.08), P(a, .56, 1.08), .125 * s, stoneLight, .095 * s, 7, 2);
    pole(P(a, .54, 1.08), P(a, 1.78, 1.08), .058 * s, bark, .055 * s, 6, 1);
  }
  // 门扇与石门槛
  pole(P(-.40, .38, 1.05), P(.40, .38, 1.05), .052 * s, stoneMid, .052 * s, 5, 2);
  quad(P(-.36, .42, 1.04), P(.36, .42, 1.04), P(.36, 1.58, 1.04), P(-.36, 1.58, 1.04), '#453122', .88, 1, 1.6);
  pole(P(0, .42, 1.06), P(0, 1.58, 1.06), .018 * s, darkWood, .018 * s, 4, 1);
  // 前立面双窗 + 细密冰裂/直棂窗格与窗台
  for (const a of [-1.18, .66]) {
    quad(P(a, .90, 1.04), P(a + .54, .90, 1.04), P(a + .54, 1.54, 1.04), P(a, 1.54, 1.04), '#2b3835', .92, 1, 1.0);
    pole(P(a - .04, .89, 1.07), P(a + .58, .89, 1.07), .028 * s, darkWood, .028 * s, 5, 1);
    pole(P(a - .04, 1.55, 1.07), P(a + .58, 1.55, 1.07), .028 * s, darkWood, .028 * s, 5, 1);
    for (let i = 0; i <= 5; i++) {
      pole(P(a + i * .108, .90, 1.065), P(a + i * .108, 1.54, 1.065), .015 * s, bark, .015 * s, 4, 1);
    }
    for (const wy of [1.10, 1.34]) {
      pole(P(a, wy, 1.065), P(a + .54, wy, 1.065), .015 * s, bark, .015 * s, 4, 1);
    }
  }
  // 侧窗（绕屋视差先见侧窗棂）
  quad(P(-1.57, .92, -.44), P(-1.57, .92, .44), P(-1.57, 1.56, .44), P(-1.57, 1.56, -.44), '#2b3835', .92, 1, 1.0);
  pole(P(-1.60, .91, -.48), P(-1.60, .91, .48), .026 * s, darkWood, .026 * s, 5, 1);
  pole(P(-1.60, 1.57, -.48), P(-1.60, 1.57, .48), .026 * s, darkWood, .026 * s, 5, 1);
  for (let i = 0; i <= 5; i++) {
    pole(P(-1.595, .92, -.44 + i * .176), P(-1.595, 1.56, -.44 + i * .176), .015 * s, bark, .015 * s, 4, 1);
  }
  pole(P(-1.595, 1.24, -.44), P(-1.595, 1.24, .44), .015 * s, bark, .015 * s, 4, 1);

  // 5) 厚檐双坡青瓦顶：深挑厚檐、露椽、瓦垄、沿檐瓦当圆头、正脊与翘角
  for (const side of [1, -1]) {
    // 檐底木望板与厚檐封边
    quad(
      P(-2.10, 1.72, side * 1.48), P(2.10, 1.72, side * 1.48),
      P(1.86, 2.60, side * .06), P(-1.86, 2.60, side * .06),
      darkWood, .72, 1, 1.2
    );
    // 叠层瓦面（kind=0 Blender 3D 筒瓦瓦垄贴图）
    for (let layer = 0; layer < 2; layer++) {
      const lift = .08 + layer * .075;
      const inset = layer * .08;
      quad(
        P(-2.10 + inset, 1.74 + lift, side * (1.48 - inset * .6)),
        P(2.10 - inset, 1.74 + lift, side * (1.48 - inset * .6)),
        P(1.86 - inset, 2.66 + lift, side * .05),
        P(-1.86 + inset, 2.66 + lift, side * .05),
        layer ? tileMid : tileDeep, side > 0 ? .96 : .80, 0, 1.85
      );
    }
    quad(P(-2.10,1.72,side*1.48),P(2.10,1.72,side*1.48),
      P(2.02,1.895,side*1.432),P(-2.02,1.895,side*1.432),tileDeep,.74,0);
    for (const edge of [-1,1]) {
      quad(P(edge*2.10,1.72,side*1.48),P(edge*1.86,2.60,side*.06),
           P(edge*1.78,2.815,side*.05),P(edge*2.02,1.895,side*1.432),darkWood,.83,1);
    }
    // 立体凸起瓦垄与檐口圆形瓦当（沿檐 15 组）
    for (let i = 0; i <= 14; i++) {
      const a = -2.02 + i * (4.04 / 14);
      pole(P(a, 1.91, side * 1.43), P(a * .88, 2.82, side * .06), .024 * s, i % 2 ? tileMid : tileDeep, .022 * s, 4, 0);
      // 檐端瓦当滴水圆头
      pole(P(a, 1.90, side * 1.42), P(a, 1.84, side * 1.53), .052 * s, '#263f3f', .048 * s, 8, 0);
      pole(P(a, 1.84, side * 1.53), P(a, 1.836, side * 1.544), .027*s, stoneLight,.021*s,6,0);
      // 檐下露椽头
      if (i % 2 === 0) pole(P(a, 1.71, side * 1.12), P(a, 1.69, side * 1.44), .028 * s, darkWood, .025 * s, 4, 1);
    }
    // 厚檐封檐梁
    pole(P(-2.12, 1.76, side * 1.48), P(2.12, 1.76, side * 1.48), .058 * s, '#1f3636', .058 * s, 5, 0);
  }
  // 屋脊（全片核心视觉线索）：厚正脊 + 两端微翘脊吻
  pole(P(-1.98, 2.76, 0), P(1.98, 2.76, 0), .095 * s, '#9c8456', .095 * s, 7, 2);
  for (const a of [-2.08, 2.08]) for (const side of [1, -1]) {
    pole(P(a, 1.82, side * 1.46), P(a * 1.05, 2.10, side * 1.55), .048 * s, tileDeep, .018 * s, 5, 0);
  }
  for (const a of [-1.96, 1.96]) pole(P(a, 2.76, 0), P(a, 3.08, 0), .074 * s, '#365452', .022 * s, 6, 0);

  // 6) 错缝湿暗石阶直下水边（侧石坎 + 磨损错缝）
  for (let i = 0; i < 6; i++) {
    const top = .34 + i * (foot - .34) / 5, front = 2.705 + i * .42;
    const tone = i > 3 ? stoneWet : i > 1 ? stoneMid : stoneLight;
    quad(P(-.66, top, front), P(.66, top, front), P(.66, top, front + .44), P(-.66, top, front + .44),
      tone, .94 - i * .08, 2, 1.8);
    quad(P(-.66, top - (.34-foot)/5-.015, front + .44), P(.66, top - (.34-foot)/5-.015, front + .44), P(.66, top, front + .44), P(-.66, top, front + .44),
      stoneWet, .76 - i * .05, 2, 1.8);
    // 错缝石缝与磨损侧坎
    pole(P(i % 2 ? -.14 : .18, top + .010, front + .03), P(i % 2 ? -.14 : .18, top + .010, front + .41), .016 * s, '#303c36', .016 * s, 4, 2);
    for (const sx of [-.68, .68]) {
      quad(P(sx,foot,front),P(sx,foot,front+.44),P(sx,top,front+.44),P(sx,top,front),stoneMid,.7,2);
      pole(P(sx, top + .04, front), P(sx, top + .02, front + .44), .055 * s, stoneMid, .055 * s, 4, 2);
    }
  }
}

// 岸线：石嘴、凹湾、半浸湿暗岩石、立丛水草与灌木叶簇（严守航道净空，杜绝船体与竹篙穿模芦苇/礁石）
function shoreline({ pole, foliageCluster, ringLoft }, random, economy = false) {
  const rockCount = economy ? 32 : 44;
  for (let i = 0; i < rockCount; i++) {
    const side = i % 2 ? 1 : -1;
    const z = 7.5 - i * .64 - random() * .5;
    const bay = Math.sin(i * .83) * 1.15;
    const inBoatZone = z > 1.2 && z < 8.6;
    const minRockX = inBoatZone ? (side < 0 ? 4.85 : 4.35) : 3.95;
    const x = side * Math.max(minRockX, 4.45 + bay + random() * .8);
    const r = .32 + random() * .48;
    const dx=(random()-.5)*.28, dz=(random()-.5)*.28;
    const layers = [[1.32,-.52],[1.08,.095],[.62,.39],[.09,.49]];
    ringLoft(layers.map(([rad,Y],k)=>{
      const pts=[];
      for(let j=0;j<7;j++){
        const ang=TAU*j/7+i;
        const q=rad*r*(1+.24*sin(ang*4+i*1.42)+.096*cos(j*17+.1*k));
        pts.push([x+cos(ang)*q+dx*k/3,r*(Y+.075*sin(j*2.+i)),z+sin(ang)*q*.76+dz*k/3]);
      }
      return {pts,shade:.56+.12*k,tint:k===1?'#455346':'#646557'};
    }),stoneMid,2,1.25);
    if (i % 3 === 0) {
      foliageCluster(x - side * r * .65, .14, z, r * .68, r * .225, r * .56, '#3a6648', random, 5);
    }
    if (i % 4 === 1) {
      for (let j = 0; j < 5; j++) {
        const minReedX = inBoatZone ? (side < 0 ? 4.55 : 3.95) : 3.25;
        const gx = side * Math.max(minReedX, Math.abs(x) - (r + .18 + random() * .38));
        const gz = z + (random() - .5) * .62;
        pole([gx, -.06, gz], [gx + (random() - .5) * .18, .40 + random() * .26, gz + (random() - .5) * .18],
          .020, '#446d4c', .006, 3, 4);
      }
    }
  }
}

// 乌篷渔舟与梢公专用材质：接入 Blender 烘焙 boat-craft.webp（R 杉木鱼鳞船板 / G 江南人字竹篷 / B 光追凹缝 AO）
// 同步在顶点着色器中驱动自然撑篙韵律、衣摆蓑衣微风摆动与水中倒影破波变形，零额外 DrawCall
function createBoatMaterial(maps, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms: {
      sunMap:maps.sunMap, relief:maps.relief, reliefARD:maps.reliefARD,
      craftWeave:maps.craftWeave, craftWeaveARD:maps.craftWeaveARD,
      boatCraft: { value: maps.boatCraft },
      skin: {value:surface('face')},
      faceNormal: {value:surface('face-normal')},
      faceArm: {value:surface('face-arm')},
      eyeBrown: {value:surface('eye-brown')},
      travellerFace: {value:surface('traveller-face')},
      twill: {value:surface('hemp-ard')},
      twillN: {value:surface('hemp-normal')},
      boatmanDetail: { value: maps.boatmanDetail },
      silkMineral: { value: maps.silkMineral },
      dryBrush: { value: maps.dryBrush },
      flow: uniforms.flow,
      wind: uniforms.wind,
      surge: uniforms.surge
    },
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float matKind;
      attribute vec4 aRig;
      uniform float flow, wind, surge;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec2 vUv;
      varying float vKind;
      varying float vRefl;
      void main() {
        vColor = color;
        vUv = uv;
        vKind = matKind;
        vRefl = modelMatrix[1].y < 0. ? 1. : 0.;
        vec3 pos = position;
        vec3 nrm = normal;

        // 撑篙节奏：梢公弓步前倾发力推篙 -> 缓缓回身收势，双掌与竹篙严格同位移绑定不穿模
        float pCycle = flow * .88 + surge * 1.15;
        float push = sin(pCycle);
        float dip = .5 - .5 * cos(pCycle);
        float rk = aRig.x;
        float rw = aRig.y;
        if (rk > .5 && rk < 2.5) {
          float amp = 1. + .35 * surge;
          pos.x += -0.072 * push * rw * amp;
          pos.y += -0.026 * dip * rw * amp;
          pos.z +=  0.024 * push * rw * amp;
        } else if (rk > 2.5) {
          // 帆面、衣摆与蓑衣流苏随江风微扬
          float flutter = sin(wind * 1.35 + pos.y * 4.5 + pos.x * 2.4) * rw * (1. + .45 * surge);
          pos.z += flutter * .042;
          pos.x += flutter * .018 * aRig.z;
        }
        vLocal = pos;

        vec4 wp = modelMatrix * vec4(pos, 1.);
        vNormal = normalize(mat3(modelMatrix) * nrm);
        // 水下倒影：仅在镜像组生效，水线严格与船体1:1对齐不偏移，随水深产生更真实的横波扭曲打碎
        if (vRefl > .5) {
          wp.y = min(wp.y, -0.002);
          float depth = smoothstep(0.05, 1.65, -wp.y);
          wp.x += depth * (.062 * sin(30. * wp.y + flow * 2.45) + .028 * sin(46. * wp.z + wind * 1.3));
          wp.z += depth * .036 * sin(36. * wp.y + flow * 1.95);
        }
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D boatCraft;
      uniform sampler2D skin, faceNormal, faceArm, eyeBrown, travellerFace, twill, twillN;
      uniform sampler2D boatmanDetail;
      uniform sampler2D silkMineral;
      uniform sampler2D dryBrush;
      uniform float flow;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec2 vUv;
      varying float vKind;
      varying float vRefl;
      const vec3 sideLight = vec3(-.7403, .4602, .4902);
      ${grain}
      ${valleyLight}
      ${riverRelief}
      mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
        vec3 dp1 = dFdx(p); vec3 dp2 = dFdy(p);
        vec2 duv1 = dFdx(uv); vec2 duv2 = dFdy(uv);
        vec3 dp2perp = cross(dp2, N); vec3 dp1perp = cross(N, dp1);
        vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
        vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
        float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
        return mat3(T * invmax, B * invmax, N);
      }
      void main() {
        // 吃水线以下船底不参与水面倒影，防止倒影在水线处挤成错位暗块
        if (vRefl > .5 && vLocal.y < .01) discard;
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 tangent = normalize(abs(n.y) < .92 ? cross(vec3(0., 1., 0.), n) : vec3(1., 0., 0.));
        vec3 bitangent = cross(n, tangent);

        vec3 sm = texture2D(silkMineral, vWorld.xy * .42 + vWorld.zy * .34).rgb;
        if (sm.r == 0. && sm.g == 0.) sm = vec3(.5, .5, 0.);
        float silkWeave = (sm.r - .5) * .065 + (sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1)) * .009;
        float mineralGrain = (sm.g - .5) * .22;
        vec4 brush = texture2D(dryBrush, (vWorld.xy + .66 * vWorld.zy) * .72);

        vec3 base = vColor;
        float ao = 1.;
        float detailShade = 1. + (.8 - brush.a) * .28;

        float skinRough = .46;
        float skinSss = .28;
        if (vKind > 9.5) {
          // 10: MakeHuman CC0 真实 3D 眼球 + 写实棕眼贴图 + 曲球湿润角膜反光（不压黑！）
          base = texture2D(eyeBrown, vUv).rgb;
          float lidDrop = smoothstep(1.37, 1.43, vLocal.y);
          ao = 1.0 - .18 * lidDrop;
          detailShade = 1.0;
        } else if (vKind > 8.5) {
          vec3 fibre = texture2D(twill,vUv).rgb;
          vec2 weaveN = texture2D(twillN,vUv).xy * 2. - 1.;
          vec2 bamTilt; vec3 bamFinish;
          sampleCraftWeave(vUv * vec2(1.4, 1.4), 0.0, bamTilt, bamFinish);
          n = normalize(n + .44 * ((weaveN.x * .5 + bamTilt.x * .65)*tangent + (weaveN.y * .5 + bamTilt.y * .65)*bitangent));
          vec2 straw = vUv*vec2(76.,97.);
          float plait = sin(straw.x*3.14+sin(straw.y*3.14)*1.4)*cos(straw.y*3.14);
          float resolution=1.-smoothstep(.22,.9,length(fwidth(straw)));
          base *= (.40 + .58*fibre.b) * (.76 + .32*bamFinish.b) * (.84+.18*fibre.g) * (1.+.24*plait*resolution);
          ao = mix(.54,1.,fibre.r * (.45 + .55*bamFinish.r)) * (gl_FrontFacing ? 1. : .47);
        } else if (vKind > 5.5) {
          // 6: 远舟船夫 hm08 雕刻头模；7: 主舟船夫 hm08 摄影级 1024px 皮肤+切线法线+ARM；8: 发髻与双手
          if (vKind < 6.5) {
            base = texture2D(travellerFace, vUv).rgb;
            ao = 1.0;
            detailShade = 1.0;
          } else if (vKind < 7.5) {
            base = texture2D(skin, vUv).rgb;
            vec3 arm = texture2D(faceArm, vUv).rgb;
            vec3 fn = texture2D(faceNormal, vUv).xyz * 2.0 - 1.0;
            if (fn.z > 0.28) {
              mat3 tbn = cotangentFrame(n, vWorld, vUv);
              n = normalize(tbn * normalize(vec3(fn.xy * 0.96, fn.z)));
            }
            skinRough = clamp(arm.g, .26, .85);
            skinSss = clamp(arm.b, .06, 1.0);
            float hatCastOnHead = smoothstep(1.33, 1.44, vLocal.y);
            ao = (.58 + .42 * arm.r) * (1.0 - .26 * hatCastOnHead);
            base = mix(base, base * vec3(.78, .75, .74), hatCastOnHead * .30);
            detailShade = 1.0;
          } else {
            float hatCastOnHead = smoothstep(1.33, 1.44, vLocal.y);
            ao = 1.0 - .22 * hatCastOnHead;
            vec2 pores = vLocal.xy * 920. + vLocal.z * vec2(274., 55.);
            float visiblePore = 1. - smoothstep(.5, 2., length(fwidth(pores)));
            detailShade = 1. + .06 * (noise2d(pores) - .5) * visiblePore;
            base *= vec3(.98, .96, .94);
          }
        } else if (vKind < .5) {
          // 0: 杉木鱼鳞叠板船壳与船舱甲板（鱼鳞板缝 + 铆钉 + 水线湿痕青苔 + 甲板接触暗影）
          vec2 plankUv = vec2(vLocal.x * .72 + vUv.x * .22, vUv.y * 1.15 + vLocal.y * .65);
          vec3 bc = texture2D(boatCraft, plankUv).rgb;
          vec3 bcDx = texture2D(boatCraft, plankUv + vec2(.006, 0.)).rgb;
          vec3 bcDy = texture2D(boatCraft, plankUv + vec2(0., .006)).rgb;
          float strakePos = vLocal.y * 10.5 - vLocal.x * vLocal.x * .62;
          float strakeFrac = fract(strakePos);
          float seamGroove = 1. - smoothstep(.0, .14, strakeFrac) * (1. - smoothstep(.90, 1., strakeFrac));
          float buttJoint = smoothstep(.95, 1., abs(sin((vLocal.x * 2.6 + floor(strakePos) * 1.7) * 3.14159)));
          float woodGrain = .5 + .5 * sin(vLocal.x * 18. + brush.r * 5.2 + floor(strakePos) * 2.3);
          float plankStepShade = .84 + .28 * smoothstep(.08, .85, strakeFrac);
          n = normalize(n + 2.2 * ((bc.r - bcDx.r) * tangent + (bc.r - bcDy.r) * bitangent) + bitangent * (seamGroove * .45));
          ao = (.56 + .44 * bc.b) * (1. - seamGroove * .44 - buttJoint * .26);
          base *= (.78 + .32 * bc.r + .12 * woodGrain) * plankStepShade;
          float waveLine = .075 + .018 * sin(vLocal.x * 4.5 + brush.r * 2.4);
          float wetBand = 1. - smoothstep(waveLine - .02, waveLine + .10, vLocal.y);
          float tideRing = exp(-abs(vLocal.y - (waveLine + .04)) * 34.);
          base = mix(base, base * vec3(.34, .44, .38), wetBand * .78);
          base = mix(base, vec3(.22, .32, .25), tideRing * .38);
          float underCanopy = smoothstep(-1.22, -.92, vLocal.x) * (1. - smoothstep(-.02, .16, vLocal.x)) * smoothstep(.18, .36, vLocal.y) * (1. - smoothstep(.32, .56, vLocal.y));
          float footL = exp(-dot(vLocal.xz - vec2(.55, .14), vLocal.xz - vec2(.55, .14)) * 18.);
          float footR = exp(-dot(vLocal.xz - vec2(1.24, -.10), vLocal.xz - vec2(1.24, -.10)) * 18.);
          float boot = max(footL,footR);
          float deckContact = clamp(underCanopy*.67+.39*boot+.64*pow(max(1e-4,boot),11.),0.,.93);
          ao *= 1. - deckContact;
        } else if (vKind < 1.5) {
          // 1: 江南真拱形人字纹编织乌篷（接入 Blender Cycles 真实 3D 人字竹篾法线+AO+粗糙度）
          vec2 bamUv = vUv * vec2(1.4, 1.3);
          vec3 bc = texture2D(boatCraft, bamUv).rgb;
          vec2 bamTilt; vec3 bamFinish;
          sampleCraftWeave(vUv * vec2(2.0, 2.0), 0.0, bamTilt, bamFinish);
          float colIdx = floor(vUv.x * 8.5);
          float diag = fract(vUv.y * 8.0 + (mod(colIdx, 2.0) > .5 ? vUv.x * 8.5 : -vUv.x * 8.5));
          float herrStrip = smoothstep(.12, .36, diag) * (1. - smoothstep(.64, .88, diag));
          float herrEdge = 1. - smoothstep(.0, .16, min(diag, 1. - diag));
          float stripCol = 1. - smoothstep(.0, .14, min(fract(vUv.x * 8.5), 1. - fract(vUv.x * 8.5)));
          float weaveRelief = herrStrip * .45 + bamFinish.b * .55;
          n = normalize(n + .92 * (bamTilt.x * tangent + bamTilt.y * bitangent) + tangent * (herrEdge * .26));
          ao = (.56 + .44 * bc.b) * (.48 + .52 * bamFinish.r) * (1. - herrEdge * .22 - stripCol * .16);
          // 拱形圆肩暖竹高光 vs 熏油拱脊深褐层次
          float archShoulder = smoothstep(.35, .82, abs(n.y) * .65 + max(0., n.z) * .55);
          base = mix(base * vec3(.72, .68, .62), base * vec3(1.22, 1.12, .94), archShoulder * (.42 + .58 * weaveRelief));
          float crownSmoke = smoothstep(.62, 1.05, vLocal.y);
          base = mix(base, base * vec3(.62, .56, .48), crownSmoke * .42);
          if (!gl_FrontFacing) base *= .44;
        } else if (vKind < 2.5) {
          // 2: 鼓风粗麻竹骨风帆与渔灯绢罩（帆面明暗渐变 + 粗麻经纬布纹 + 鼓腹阴影 + 竹骨折影 + 边缘绳压暗）
          vec3 bc = texture2D(boatCraft, vUv * 2.2).rgb;
          vec3 cloth = texture2D(silkMineral, vUv * 5.2).rgb;
          vec3 yarn = texture2D(twill,vUv*vec2(1.5,2.)).rgb;
          base *= (.70+.53*yarn.b)*(.8+.2*yarn.r);
          float isSail = step(.84, vLocal.y) * step(-.98, vLocal.x);
          // 防锯齿麻布经纬织纹与手工拼幅针脚缝
          vec2 fw = max(fwidth(vUv), vec2(.0015));
          float weaveFade = 1. - smoothstep(.018, .075, max(fw.x, fw.y));
          float warpLine = .5 + .5 * sin(vUv.x * 165.0 + cloth.r * 2.2);
          float weftLine = .5 + .5 * sin(vUv.y * 195.0 + cloth.g * 2.2);
          float linenWeave = mix(.5, warpLine * .55 + weftLine * .45, weaveFade);
          float seamV = 1. - smoothstep(.0, .048, min(fract(vUv.x * 4.0), 1. - fract(vUv.x * 4.0)));
          // 6 道竹骨压痕与帆骨下方鼓腹阴影（每格上沿略暗、格腹鼓出受光、格底紧贴帆骨落深影）
          float panelV = fract(vUv.y * 6.0);
          float battenUnderShadow = exp(-panelV * 6.5) * .46;
          float battenTopCrease = exp(-(1. - panelV) * 14.0) * .24;
          float panelBelly = sin(panelV * 3.14159);
          // 边缘折边布与缘绳压边暗线（彻底告别白扁片）
          float edgeHem = (1. - smoothstep(.02, .09, vUv.x)) + (1. - smoothstep(.02, .08, 1. - vUv.x))
                        + (1. - smoothstep(.02, .06, vUv.y)) * .65 + (1. - smoothstep(.02, .06, 1. - vUv.y)) * .65;
          // 鼓风三维明暗渐变：近桅杆与下部沉暖赭影、受风鼓腹柔和温润透光、后缘微转冷青天光影
          float bellyCurve = sin(clamp(vUv.x, 0., 1.) * 3.14159);
          float heightGrad = smoothstep(0., 1., vUv.y);
          float sunSweep = smoothstep(.10, .78, vUv.x) * (1. - smoothstep(.78, 1.0, vUv.x) * .42);
          n = normalize(n + .58 * ((cloth.r - .5 + (warpLine - .5) * .35 * weaveFade) * tangent
                                 + (brush.g - .5 + (panelV - .5) * .42) * bitangent));
          ao = (.66 + .34 * bc.b) * (1. - seamV * .24 * isSail)
             * (1. - (battenUnderShadow + battenTopCrease) * isSail)
             * (1. - clamp(edgeHem, 0., 1.) * .26 * isSail);
          base *= .82 + .24 * cloth.r + .14 * (linenWeave - .5);
          // 帆面明暗色温渐变（阴凹温赭褐 -> 鼓腹暖绢米金）+ 逆光透光暖金次表面散射
          vec3 sailShadowCol = base * vec3(.66, .58, .48);
          vec3 sailBellyCol = base * vec3(1.04, .96, .82);
          float sailGrad = clamp(sunSweep * .58 + bellyCurve * panelBelly * .38 + heightGrad * .16 - battenUnderShadow * .65, 0., 1.);
          float sssBack = pow(clamp(bellyCurve * panelBelly, 1e-4, 1.), 1.5) * isSail * (.55 + .45 * (1. - battenUnderShadow));
          base = mix(base, mix(sailShadowCol, sailBellyCol, sailGrad), isSail);
          base += vec3(.20, .13, .05) * sssBack * .42;
          if (!gl_FrontFacing && isSail > .5) base *= .72;
        } else if (vKind < 3.5) {
          // 3: 梢公宋式手织粗麻青衫、绑腿与衣褶（接入 Blender Cycles 粗麻法线+ARD，消除塑料光滑衣袖）
          vec3 cloth = texture2D(silkMineral, vUv * 4.2 + vLocal.xy * 1.8).rgb;
          vec3 bc = texture2D(boatCraft, vUv * 1.4).rgb;
          vec3 linenArd = texture2D(twill, vUv * vec2(3.4, 3.4) + vLocal.xy * 2.2).rgb;
          vec2 linenN = texture2D(twillN, vUv * vec2(3.4, 3.4) + vLocal.xy * 2.2).xy * 2. - 1.;
          float foldInk = smoothstep(.28, .80, brush.b * .55 + (1. - bc.b) * .45);
          n = normalize(n + .52 * ((cloth.r - .5 + linenN.x * .62) * tangent + (brush.g - .5 + linenN.y * .62) * bitangent));
          ao = (.66 + .34 * bc.b) * (.76 + .24 * linenArd.r);
          float pleatEdge=abs(sin(37.*vLocal.x+18.*vLocal.z+vLocal.y*13.+.45*cloth.g));
          base *= (.72 + .26 * cloth.r) * (.78 + .32 * linenArd.b) * (.68 + .36 * smoothstep(.0, .81, pleatEdge));
          base = mix(base, base * vec3(.66, .66, .68), foldInk * .24);
          // 蓑衣下缘投射影 + 斗笠檐下眉眼须发自然阴影
          float brimShadow = smoothstep(.78, 1.02, vLocal.y) * smoothstep(.32, .08, length(vLocal.xz - vec2(.62, .06)));
          float headZone = smoothstep(.22, .05, length(vLocal.xz - vec2(.55, .09))) * smoothstep(1.26, 1.34, vLocal.y) * (1. - smoothstep(1.54, 1.62, vLocal.y));
          float hatCastOnHead = smoothstep(1.37, 1.46, vLocal.y) * headZone;
          ao *= 1. - brimShadow * .20 - hatCastOnHead * .44;
          base = mix(base, base * vec3(.66, .62, .58), hatCastOnHead * .38);
        } else if (vKind < 4.5) {
          // 4: 多层叠披棕榈丝蓑衣与弧面编织竹篾斗笠（接入 Cycles 竹棕编织法线，强化棕丝层次）
          vec2 wUv = vec2(vUv.x * 3.4, vUv.y * 2.4);
          vec3 bc = texture2D(boatCraft, wUv).rgb;
          vec2 bamTilt; vec3 bamFinish;
          sampleCraftWeave(vec2(vUv.x * 2.8, vUv.y * 1.4), 0.0, bamTilt, bamFinish);
          float strawStrand = .5+.5*sin(vUv.x*396.+brush.r*6.5+vUv.y*1.1);
          float strand=texture2D(twill,vec2(vUv.x*2.1,vUv.y*.11)).b;
          base*=.40+.50*strand;
          float strawClump = .5 + .5 * sin(vUv.x * 32. + vUv.y * 5.0);
          float tierRimShadow = smoothstep(.62, .98, fract(vUv.y * 1.0));
          n = normalize(n + .85 * (bamTilt.x * tangent + (bamTilt.y * .7 + (strawStrand - .5) * .35) * bitangent));
          vec4 bd = texture2D(boatmanDetail, wUv * vec2(.8, .7));
          ao = (.54 + .46 * bc.b) * (.62 + .38 * bamFinish.r) * (1. - tierRimShadow * .26) * (.72 + .28 * bd.b);
          base *= .60 + .30 * bd.g + .18 * bamFinish.b + .14 * strawStrand + .08 * strawClump;
          if (!gl_FrontFacing && vLocal.y > 1.04) base *= .52; // 斗笠底面柔和竹里暗影
        } else {
          // 5: 肤色脸手与带节长竹篙（五官收敛写实、清晰斗笠檐投射影，近水段竹篙浸湿变暗）
          vec3 bc = texture2D(boatCraft, vUv * vec2(.9, 2.4)).rgb;
          float nodeBand = smoothstep(.88, .99, abs(sin(vUv.y * 20.)));
          float wetShaft = exp(-max(0., vLocal.y + .02) * 3.8);
          float isPole = step(.18, vLocal.z) * (1. - smoothstep(.78, 1.04, vLocal.y) * smoothstep(.18, .06, length(vLocal.xz - vec2(.59, .08))));
          vec4 bd = texture2D(boatmanDetail, vUv * vec2(1.3, 1.8));
          ao = (.80 + .20 * bc.b) * (.78 + .22 * bd.b);
          base *= .84 + .26 * bd.r + .08 * bc.r;
          base = mix(base, base * vec3(.52, .44, .34), nodeBand * .44 * isPole);
          base = mix(base, base * vec3(.40, .48, .42), wetShaft * .68);
          // 真实宽檐斗笠投射影：额部与眉眼落入清晰柔和冷褐笠影，鼻梁下方与颧颊自然承接江面柔光
          float isFace = smoothstep(.24, .05, length(vLocal.xz - vec2(.55, .09))) * smoothstep(1.22, 1.30, vLocal.y) * (1. - smoothstep(1.50, 1.58, vLocal.y));
          float brimCast = smoothstep(1.36, 1.46, vLocal.y + (vLocal.z - .09) * .28) * isFace;
          float esD = (vLocal.y - 1.41) * 30.0;
          float eyeSocket = exp(-esD * esD) * smoothstep(.10, .02, abs(vLocal.x - .52)) * isFace;
          float cheekSculpt = smoothstep(-.10, .58, n.z) * (1. - brimCast * .72) * isFace;
          float jawShadow = smoothstep(1.35, 1.25, vLocal.y) * isFace;
          ao *= 1. - brimCast * .30 - eyeSocket * .14 - jawShadow * .16;
          base = mix(base, base * vec3(.74, .68, .64), brimCast * .40);
          base = mix(base, base * vec3(1.06, .95, .84), cheekSculpt * .20);
        }

        vec2 tilt; vec3 finish;
        vec2 plank=vec2(vLocal.x*.9,(vLocal.y+abs(n.y)*vLocal.z-vLocal.x*vLocal.x*.052)*2.35);
        sampleSurface(vKind<.5?plank:vUv*vec2(2.3,2.8),vKind<.5?vec2(0.):vec2(1.),tilt,finish);
        float gunwaleSoft = vKind < .5 ? (1. - smoothstep(.58, .92, abs(n.y)) * .42) : 1.0;
        float amount=vKind<.5?gunwaleSoft:vKind>1.5&&vKind<3.5?.88:0.;
        n=normalize(n+amount*(tilt.x*tangent+tilt.y*bitangent)*.62);
        base*=mix(1.,.54+.82*finish.b,amount);
        ao*=mix(1.,finish.r,.68*amount);
        // 柔和侧光 + 暖绢天光 + 渔灯微暖补光（哑光宋画矿物肌理，主体轮廓清晰可读）
        float ndl = dot(n, sideLight);
        float softSide = smoothstep(-.48, .92, ndl);
        float hemi = .5 + .5 * n.y;
        vec3 lightTint = mix(vec3(.84, .88, .86), vec3(1.07, .99, .88), softSide);
        vec3 c = base * lightTint * (.60 + .46 * softSide + .16 * hemi) * ao * detailShade;
        // 船头暖黄渔灯在船艏木板与篷沿上的柔和暖晕
        float lampD = length(vLocal - vec3(-1.46, .80, 0.));
        c += vec3(.56, .32, .11) * exp(-lampD * 2.0) * .38;
        float az = shadeAt(vec3(vWorld.x,abs(vWorld.y),vWorld.z));
        float edgeLight = pow(max(1e-4, 1.-abs(clamp(dot(normalize(cameraPosition-vWorld),n),-1.,1.))),3.);
        float sideKey = (.24+.76*smoothstep(-.34,.9,dot(n,sunward)))*(1.-az);
        float transmission = (1.-smoothstep(.1,.25,abs(vKind-2.)))*smoothstep(.34,1.5,vLocal.y);
        // Cooling fill in the shadow of the broad hat and sleeve overlap (only below chin, never double-crushing face!).
        float brim = 1.-smoothstep(.125,.315,length(vLocal.xz-vec2(.53,.084)));
        float bodyShade = (1.-smoothstep(1.18,1.28,vLocal.y))*smoothstep(.85,1.15,vLocal.y);
        c *= 1.-.42*bodyShade*brim;
        c *= vec3(.35,.48,.568) + vec3(1.16,.876,.51)*(sideKey+.20*transmission);
        // Pre-Integrated 写实皮肤次表面散射 + 双瓣表皮油润高光 + 真实 3D 湿润角膜双高光眼神点
        if (vKind > 9.5) {
          vec3 camDir = normalize(cameraPosition - vWorld);
          // 眼球在深眼窝中自然承接上下眼睑柔影，保留清澈暖白巩膜、深栗棕虹膜与精细湿润角膜双眼神光
          float upperLidShadow = 1.0 - .38 * smoothstep(.05, .58, n.y) - .14 * smoothstep(-.15, -.55, n.y);
          c = base * (vec3(.44, .47, .50) + vec3(.66, .61, .54) * (.40 + .60 * softSide)) * upperLidShadow;
          vec2 eCell = fract(vUv * 2.0) - vec2(0.5);
          vec3 corneaN = normalize(n + (tangent * eCell.x + bitangent * eCell.y) * 1.45);
          vec3 keyLightDir = normalize(camDir * .65 + vec3(-.55, .68, .48) * .55);
          vec3 eyeHalf = normalize(keyLightDir + camDir);
          vec3 skyHalf = normalize(normalize(vec3(.35, .75, .55)) + camDir);
          float glintMain = pow(max(1e-4, dot(corneaN, eyeHalf)), 135.0) * 1.35;
          float glintSky = pow(max(1e-4, dot(corneaN, skyHalf)), 36.0) * .16;
          c += vec3(1.0, .98, .93) * glintMain + vec3(.84, .92, 1.0) * glintSky;
        } else if (vKind > 5.5 && vKind < 8.5) {
          vec3 camDir = normalize(cameraPosition - vWorld);
          float sssWrap = exp(-ndl * ndl * 3.0);
          float riverBounce = clamp(-n.y * .52 + .55, 0., 1.);
          float skinMask = vKind < 7.5 ? 1.0 : .52;
          // MPFB2 sss.png 厚度驱动耳廓、鼻翼、眼睑与颧颊的真皮暖透光
          c += base * (vec3(.20, .068, .032) * sssWrap * (.40 + .82 * skinSss)
                     + vec3(.055, .046, .038) * riverBounce) * skinMask;
          // 双瓣表皮高光（鼻梁/颧骨/下唇自然微润，发际/阴影哑光）
          vec3 skinHalf = normalize(sunward + camDir);
          float ndh = max(1e-4, dot(n, skinHalf));
          float oilLobe = pow(ndh, mix(58.0, 12.0, skinRough)) * (1.0 - skinRough) * .22;
          float broadLobe = pow(ndh, 9.0) * (1.0 - skinRough * .7) * .055;
          float fres = pow(max(1e-4, 1.0 - clamp(dot(n, camDir), 0., 1.)), 3.8) * .075;
          c += vec3(1.0, .92, .83) * (oilLobe + broadLobe + fres) * (1. - az) * ao * skinMask;
        }
        c += vec3(.111,.068,.021)*edgeLight*max(0.,dot(n,sunward))*(1.-az);
        c += base * mineralGrain * (vKind > 5.5 ? .02 : .16);
        c += vec3(.19,.166,.14)*sideKey*amount*response(n,normalize(cameraPosition-vWorld),finish.g);
        c = stock(c*vec3(.746,.765,.776),length(cameraPosition-vWorld));
        // 水下倒影：强烈横波纹打碎 + 随深度柔和衰减融入青碧江水（彻底杜绝镜面锐利倒影）
        if (vRefl > .5) {
          float ripBand1 = sin(vWorld.y * 34.0 + flow * 2.6 + vWorld.x * 3.1);
          float ripBand2 = sin(vWorld.y * 58.0 - flow * 1.9 + vWorld.z * 4.4);
          float ripBreak = smoothstep(-.35, .52, ripBand1 * .65 + ripBand2 * .35);
          float depthFade = smoothstep(.02, 1.55, -vWorld.y);
          vec3 riverTint = vec3(.046,.126,.129);
          float chop=noise2d(vec2(vWorld.x*5.7+vWorld.z,vWorld.y*25.+flow*.85));
          c=mix(c*.54,riverTint,clamp(.16+depthFade*.58+(1.-ripBreak)*.36+.38*(chop-.5),0.,.97));
        }
        c *= 1. + silkWeave;

        // 远景淡墨空气透视与古绢岚雾
        float dist = length(cameraPosition - vWorld);
        float farInk = smoothstep(24., 66., dist);
        float farMist = smoothstep(42., 94., dist);
        c = mix(c, vec3(.48, .57, .55), farInk * .45);
        float valleyMist = exp(-max(0., vWorld.y - .3) * .30) * smoothstep(18., 44., dist);
        c = mix(c, vec3(.882, .842, .728), min(.90, farMist * .70 + valleyMist * .52));

        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }
    `
  });
}

// AAA 透明毛发卡材质（MakeHuman CC0 眉毛/睫毛 + Blender Cycles 700 发丝胡须/鬓发）：
// 与船夫共用同一撑篙骨骼顶点动画，片元执行柔边透明裁剪 + Kajiya-Kay 各向异性丝滑发泽
function createHairCardMaterial(maps, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms: {
      sunMap: maps.sunMap,
      hairCards: { value: surface('hair-cards') },
      flow: uniforms.flow,
      wind: uniforms.wind,
      surge: uniforms.surge
    },
    vertexColors: true,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 aRig;
      uniform float flow, wind, surge;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vColor = color;
        vUv = uv;
        vec3 pos = position;
        // 与 createBoatMaterial 严格一致的撑篙节奏位移（零相位差、零左右偏移！）
        float pCycle = flow * .88 + surge * 1.15;
        float push = sin(pCycle);
        float dip = .5 - .5 * cos(pCycle);
        float rw = aRig.y;
        float amp = 1. + .35 * surge;
        pos.x += -0.072 * push * rw * amp;
        pos.y += -0.026 * dip * rw * amp;
        pos.z +=  0.024 * push * rw * amp;
        // 仅下垂胡须发梢随江风轻拂，眉毛睫毛稳锁面部
        float tipSway = step(uv.y, .49) * (1. - clamp(uv.y * 2.1, 0., 1.));
        pos.x += sin(wind * 2.2 + pos.y * 12.) * .0032 * tipSway;
        vec4 wp = modelMatrix * vec4(pos, 1.);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D hairCards;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec2 vUv;
      const vec3 sideLight = vec3(-.7403, .4602, .4902);
      ${valleyLight}
      void main() {
        vec4 hc = texture2D(hairCards, vUv);
        if (hc.a < 0.08) discard;
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 base = hc.rgb * vColor;
        float ndl = dot(n, sideLight);
        float softSide = smoothstep(-.55, .95, ndl);
        float hemi = .5 + .5 * n.y;
        vec3 lightTint = mix(vec3(.84, .87, .86), vec3(1.05, .98, .88), softSide);
        vec3 c = base * lightTint * (.56 + .44 * softSide + .14 * hemi);
        float az = shadeAt(vec3(vWorld.x, abs(vWorld.y), vWorld.z));
        float sideKey = (.24 + .76 * smoothstep(-.36, .90, dot(n, sunward))) * (1. - az);
        c *= vec3(.38, .49, .56) + vec3(1.12, .86, .52) * sideKey;
        // Kajiya-Kay 各向异性发丝柔光高光（仅作用于垂须与鬓发，杜绝眉睫泛白光边）
        float isBrowLash = step(0.50, vUv.y);
        c *= mix(1.0, 0.56, isBrowLash);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 hDir = normalize(sunward + viewDir);
        vec3 hairTan = normalize(cross(n, vec3(1., 0., 0.)) + vec3(0., -1., 0.) * .35);
        float tdh = dot(hairTan, hDir);
        float sinTH = sqrt(max(1e-4, 1.0 - tdh * tdh));
        float hairSpec = pow(sinTH, 28.0) * (1. - az) * .14 * (1. - isBrowLash);
        c += vec3(.94, .90, .82) * hairSpec * base;
        c = stock(c * vec3(.746, .765, .776), length(cameraPosition - vWorld));
        float dist = length(cameraPosition - vWorld);
        float farMist = smoothstep(42., 94., dist);
        c = mix(c, vec3(.882, .842, .728), farMist * .65);
        float alpha = smoothstep(0.06, 0.68, hc.a);
        gl_FragColor = vec4(c, alpha);
        #include <colorspace_fragment>
      }
    `
  });
}

// 梢公雕塑造形：放大可读宋代渔翁弓步前倾撑篙剪影、双臂一高一低实握带节竹篙（严保篙不穿船帮、脚贴甲板）、
// 弧面宽檐竹斗笠下露脸与短须、三层流苏棕榈蓑衣与分色青灰布袍下摆、麻布绑腿草鞋可辨
const upperGrip = [.43,.9,.27], lowerGrip = [.79,.53,.355];
const hullSheer = x => .02 + .14*x*x + .28*Math.pow(Math.abs(x),3.4);
const deckAt = x => hullSheer(x/1.92)+.22;
const personPoint = (x,y,z) => [.88+(x-.88)*1.15, deckAt(.88)+1.15*y, 1.15*z];
function sculptedBoatman(kit, deckY) {
  const { pole, quad, ringLoft, ellipsoid, setRig } = kit;
  const H = 1.15, y0 = deckAt(.88), P = personPoint;
  const rigBody = w => [1, w, 0, 0];

  // 1) 弓步落脚草鞋、裸踝与麻布绑腿（双脚鞋底严格贴合曲率甲板 deckY，绝不悬空或沉板）
  const lFx = 0.55, rFx = 1.24;
  const lFoot = [lFx, deckY(lFx), 0.14];
  const rFoot = [rFx, deckY(rFx), -0.10];
  const lAnkle = [lFx + .006, lFoot[1] + .049, .14];
  const rAnkle = [rFx - .006, rFoot[1] + .048, -.095];
  const lKnee = P(0.55, 0.27, 0.13);
  const rKnee = P(1.06, 0.29, -0.07);
  const lHip  = P(0.76, 0.49, 0.06);
  const rHip  = P(0.89, 0.48, -0.05);

  // 编织草鞋（平底贴合 deckY + 鞋头草袢 + 露出脚踝肤色，与深色船板形成明确对比）
  for (const [ft, ang] of [[lFoot, 0.08], [rFoot, -0.12]]) {
    const footRings = [[.92,-.001,'#382619'],[1.,.016,'#946d3a'],[.91,.032,'#b79253'],[.42,.054,'#79522f']].map(([width,h,tint])=>{
      const pts=Array.from({length:10},(_,n)=>{
        const a=n*TAU/10,x=ft[0]-.023+width*.108*cos(a), z=ft[2]+width*.048*sin(a);
        return [x,deckY(x)+h,z];
      });
      return {pts,tint,rig:rigBody(0)};
    });
    ringLoft(footRings,'#987043',4,1.2);
    pole([ft[0] - 0.072, ft[1] + 0.028, ft[2] - 0.018], [ft[0] - 0.004, ft[1] + 0.042, ft[2] + 0.028], 0.010, '#7a592d', 0.010, 4, 4, 1.4, rigBody(0), rigBody(0));
    pole([ft[0] - 0.062, ft[1] + 0.028, ft[2] + 0.028], [ft[0] + 0.012, ft[1] + 0.040, ft[2] - 0.018], 0.010, '#7a592d', 0.010, 4, 4, 1.4, rigBody(0), rigBody(0));
    pole([ft[0], ft[1] + 0.008, ft[2]], [ft[0] + 0.01, ft[1] + 0.058, ft[2] + ang * 0.02], 0.037, '#936140', 0.036, 6, 5, 1.4, rigBody(0), rigBody(0.02));
  }
  // 浅麻布绑腿（带深褐缠绕绑带）+ 藏青布裤大腿，使双腿弓步剪影在布袍下清晰可见
  pole(lAnkle, lKnee, 0.041, '#aa9877', 0.051, 7, 3, 2.2, rigBody(0.02), rigBody(0.12));
  pole(rAnkle, rKnee, 0.040, '#a69271', 0.050, 7, 3, 2.2, rigBody(0.02), rigBody(0.12));
  for (const [aPt, kPt] of [[lAnkle, lKnee], [rAnkle, rKnee]]) {
    for (let b = 0; b < 3; b++) {
      const t0 = 0.18 + b * 0.28, t1 = t0 + 0.08;
      const p0 = [aPt[0] + (kPt[0] - aPt[0]) * t0, aPt[1] + (kPt[1] - aPt[1]) * t0, aPt[2] + (kPt[2] - aPt[2]) * t0];
      const p1 = [aPt[0] + (kPt[0] - aPt[0]) * t1, aPt[1] + (kPt[1] - aPt[1]) * t1, aPt[2] + (kPt[2] - aPt[2]) * t1];
      pole(p0, p1, 0.044 + .01*t0, '#88785e', 0.044 + .01*t1, 7, 3, 1.6, rigBody(0.03 + t0 * 0.09), rigBody(0.03 + t1 * 0.09));
    }
  }
  ellipsoid(lKnee,.061,.066,.058,'#283f49',3,7,4,rigBody(.12));
  ellipsoid(rKnee,.061,.066,.058,'#283f49',3,7,4,rigBody(.12));
  pole(lKnee, lHip, 0.058, '#2d444d', 0.072, 7, 3, 2.0, rigBody(0.12), rigBody(0.32));
  pole(rKnee, rHip, 0.058, '#2a3f48', 0.072, 7, 3, 2.0, rigBody(0.12), rigBody(0.32));

  // 2) 分色宋式青灰布袍下摆（细褶裙摆，前摆略提露弓步膝腿、后摆顺江风微扬、镶米白滚边）
  const robeCol = '#38565d';
  const robeInner = '#5d8893';
  const robeSegs = 26;
  const skirtRings = [
    { cx: 0.82, y: 0.52, cz: 0.015, rx: 0.114, rz: 0.122, fold: 0.008, rig: rigBody(0.38), tint: robeCol },
    { cx: 0.84, y: 0.42, cz: 0.016, rx: 0.154, rz: 0.152, fold: 0.022, rig: rigBody(0.24), tint: robeInner },
    { cx: 0.87, y: 0.32, cz: 0.016, rx: 0.196, rz: 0.174, fold: 0.034, rig: rigBody(0.14), tint: '#436873' },
    { cx: 0.90, y: 0.25, cz: 0.015, rx: 0.216, rz: 0.182, fold: 0.038, rig: [3, 0.52, 1, 0], tint: '#243f47' },
    { cx: 0.90, y: 0.243, cz: 0.015, rx: 0.216, rz: 0.182, fold: 0.038, rig: [3, 0.52, 1, 0], tint: '#a69777' },
  ].map((spec, ri) => {
    const pts = [], shades = [];
    for (let s = 0; s < robeSegs; s++) {
      const a = (s / robeSegs) * TAU;
      const ca = cos(a), sa = sin(a);
      const pleat = sin(a * 7.0 + 0.5) * 0.55 + cos(a * 4.0 - 0.8) * 0.35;
      const row = Math.min(3,ri);
      const tailFlare = ca > 0 ? 0.022 * row * ca : -0.018 * row * (-ca);
      const frontLift = ca < 0 ? 0.036 * (-ca) * (row / 3) : -0.012 * ca * (row / 3);
      const rX = spec.rx + spec.fold * pleat + tailFlare;
      const rZ = spec.rz + spec.fold * pleat * 0.82;
      const hemWave = row === 3 ? sin(a * 5.0 + 0.5) * 0.012 : 0;
      pts.push(P(spec.cx + ca * rX, spec.y + frontLift + hemWave, spec.cz + sa * rZ));
      shades.push(0.84 + 0.18 * pleat);
    }
    return { pts, shades, rig: spec.rig, tint: spec.tint };
  });
  ringLoft(skirtRings, robeCol, 3, 1.8);

  // 3) 大幅前倾发力躯干（前倾约26°压向前脚弓步）、米白交领中衣领口与赭红束腰布带
  const torsoSegs = 12;
  const torsoRings = [
    { cx: 0.645, y: 0.835, cz: 0.056, rx: 0.078, rz: 0.100, rig: rigBody(0.84), shade: 0.96, tint: '#e4d8bc' },
    { cx: 0.680, y: 0.760, cz: 0.048, rx: 0.124, rz: 0.150, rig: rigBody(0.75), shade: 1.00, tint: '#56808a' },
    { cx: 0.745, y: 0.640, cz: 0.032, rx: 0.118, rz: 0.134, rig: rigBody(0.56), shade: 0.95, tint: '#4c747f' },
    { cx: 0.815, y: 0.515, cz: 0.015, rx: 0.110, rz: 0.120, rig: rigBody(0.38), shade: 0.88, tint: '#436670' },
  ].map(spec => {
    const pts = [], shades = [];
    for (let s = 0; s < torsoSegs; s++) {
      const a = (s / torsoSegs) * TAU;
      const crease = sin(a * 4.0 + 1.1) * 0.009;
      pts.push(P(spec.cx + cos(a) * (spec.rx + crease), spec.y, spec.cz + sin(a) * (spec.rz + crease)));
      shades.push(spec.shade * (0.92 + 0.08 * sin(a * 4.0 + 1.1)));
    }
    return { pts, shades, rig: spec.rig, tint: spec.tint };
  });
  ringLoft(torsoRings, '#4c747f', 3, 1.6);

  ellipsoid(P(.65,.834,.055),.124,.049,.141,'#373c35',3,10,5,rigBody(.84));
  // 赭红束腰布带 + 腰侧结扣与飘带（清晰分隔上身蓑衣与下摆布袍）
  const sashRings = [0.558, 0.498].map((sy, idx) => {
    const pts = [];
    for (let s = 0; s < torsoSegs; s++) {
      const a = (s / torsoSegs) * TAU;
      pts.push(P(0.808 + cos(a) * 0.126, sy, 0.018 + sin(a) * 0.136));
    }
    return { pts, shade: idx ? 0.88 : 1.04, rig: rigBody(0.40) };
  });
  ringLoft(sashRings, '#a04832', 3, 1.4);
  pole(P(0.81, 0.51, 0.130), P(0.88, 0.34, 0.165), 0.022, '#a04832', 0.014, 4, 3, 1.5, rigBody(0.40), [3, 0.46, 1, 0]);
  pole(P(0.83, 0.51, 0.125), P(0.93, 0.38, 0.155), 0.019, '#b55a40', 0.012, 4, 3, 1.5, rigBody(0.40), [3, 0.42, 1, 0]);

  // 4) 四层阶梯叠披棕榈丝蓑衣（领披/肩层/中层/腰裙四阶鲜明外张 + 层间深暗缝影 + 清晰分束流苏穗子）
  const cloakSegs = 20;
  const cloakTiers = [
    { topY: 0.854, botY: 0.762, cx0: 0.652, cx1: 0.692, cz0: 0.054, cz1: 0.046, r0x: 0.104, r0z: 0.138, r1x: 0.194, r1z: 0.232, rig0: rigBody(0.84), rig1: rigBody(0.75), colTop: '#cdb083', colBot: '#b08642', colDark: '#5b421f', tassels: 12 },
    { topY: 0.772, botY: 0.672, cx0: 0.688, cx1: 0.742, cz0: 0.047, cz1: 0.036, r0x: 0.130, r0z: 0.168, r1x: 0.228, r1z: 0.256, rig0: rigBody(0.76), rig1: rigBody(0.64), colTop: '#bb9a68', colBot: '#946d34', colDark: '#4f381a', tassels: 14 },
    { topY: 0.680, botY: 0.580, cx0: 0.735, cx1: 0.794, cz0: 0.038, cz1: 0.026, r0x: 0.148, r0z: 0.178, r1x: 0.248, r1z: 0.258, rig0: rigBody(0.65), rig1: rigBody(0.54), colTop: '#a5875c', colBot: '#7d5a29', colDark: '#453016', tassels: 16 },
    { topY: 0.590, botY: 0.486, cx0: 0.782, cx1: 0.848, cz0: 0.028, cz1: 0.016, r0x: 0.162, r0z: 0.184, r1x: 0.268, r1z: 0.262, rig0: rigBody(0.55), rig1: [3, 0.50, 1, 0], colTop: '#93764e', colBot: '#6a4b22', colDark: '#3c2912', tassels: 16 },
  ];
  for (const [ti, tier] of cloakTiers.entries()) {
    const topPts = [], midPts = [], botPts = [], topSh = [], midSh = [], botSh = [];
    for (let s = 0; s < cloakSegs; s++) {
      const a = (s / cloakSegs) * TAU;
      const ca = cos(a), sa = sin(a);
      const backDrop = ca > 0 ? 0.056 * ca : -0.032 * (-ca);
      const frond = sin(a * 8.0 + ti * 1.9) * 0.022 + cos(a * 16.0 + ti) * 0.010;
      const pTop = P(tier.cx0 + ca * tier.r0x, tier.topY, tier.cz0 + sa * tier.r0z);
      const pBot = P(tier.cx1 + ca * (tier.r1x + frond * 0.9), tier.botY - backDrop + frond * 0.6, tier.cz1 + sa * (tier.r1z + frond * 0.9));
      const pMid = [(pTop[0] + pBot[0]) * .5 + ca * .014, (pTop[1] + pBot[1]) * .5, (pTop[2] + pBot[2]) * .5 + sa * .014];
      topPts.push(pTop);
      midPts.push(pMid);
      botPts.push(pBot);
      topSh.push(0.68 + 0.08 * sin(a * 8.0 + ti)); // 上沿压入上层阴影形成清晰阶梯分界
      midSh.push(1.08 + 0.10 * sin(a * 8.0 + ti));
      botSh.push(0.76 + 0.22 * sin(a * 8.0 + ti * 1.9));
    }
    ringLoft([
      { pts: topPts, shades: topSh, rig: tier.rig0, tint: tier.colDark },
      { pts: midPts, shades: midSh, rig: tier.rig0, tint: tier.colTop },
      { pts: botPts, shades: botSh, rig: tier.rig1, tint: tier.colBot }
    ], tier.colTop, 4, 2.6);
    // Matted bands of palm fibre attached at the shoulder with loose, uneven ends.
    const edge=(row,t)=> {
      const k=Math.floor(t), u=(k+cloakSegs)%cloakSegs, v=(u+1)%cloakSegs;
      return row[u].map((x,i)=>x+(row[v][i]-x)*(t-k));
    };
    for (let j=0;j<82;j++) {
      const t=(j+.28*sin(j*8.38+ti))*cloakSegs/82;
      const a=t*TAU/cloakSegs;
      const reach=.026+.017*cos(1.76*j+ti*2.4);
      const w=.068+.036*sin(j*14.8+ti);
      const lean=.043*cos(3.7*j+ti);
      function fibre(row,u,r,dy){
        const [x,y,z]=edge(row,u);
        return [x+r*cos(a),y-dy,z+r*sin(a)];
      }
      kit.uvQuad(fibre(midPts,t-w,.003,0),fibre(midPts,t+w,.003,0),
        fibre(botPts,t+lean+.012,.011,reach),fibre(botPts,t+lean-.012,.011,reach),
        [t,0],[t+.037,0],[t+.03,.85],[t+.012,.85],
        j%3===0?tier.colBot:tier.colTop,1,4,[.83,.99,.61,.53],
        [tier.rig0,tier.rig0,tier.rig1,tier.rig1]);
    }
    // Interpolate on the actual edge, including its folds and animation weights.
    for (let f = 0; f < tier.tassels+4; f++) {
      const a = ((f + (ti % 2) * 0.5) / (tier.tassels+4)) * TAU;
      const ca = cos(a), sa = sin(a);
      if (ca < -0.58 && sa > 0.06) continue;
      const index=(a/TAU)*cloakSegs, start=Math.floor(index), end=(start+1)%cloakSegs;
      const root = botPts[start].map((x,i)=>x+(botPts[end][i]-x)*(index-start));
      const lenDrop = 0.034 + (f % 3) * 0.010;
      const tip = [root[0] + ca * 0.048 + 0.018, root[1] - lenDrop, root[2] + sa * 0.038];
      pole(root, tip, 0.004, f % 2 ? tier.colBot : tier.colTop, 0.0015, 3, 4, 1.8, tier.rig1, [3, 0.56, 1, 0]);
    }
  }

  // 5) 双臂一高一低实握竹篙（微向外展，确保竹篙在任意撑篙帧与船帮保留 >6cm 净空不穿模）
  const rSh = P(0.66, 0.798, -0.085);
  const rEl = P(0.45, 0.713, 0.059);
  const handU = P(...upperGrip);   // 高位前手（权重 0.94）
  const lSh = P(0.67, 0.768, 0.142);
  const lEl = P(0.88, 0.686, 0.372);
  const handL = P(...lowerGrip);  // 低位后手（权重 0.68，让入水点稳落手机构图内且清离船帮）

  function sleeve(start,end,w0,w1,r0,r1) {
    const axis=new THREE.Vector3(...end).sub(new THREE.Vector3(...start)).normalize();
    const across=axis.clone().cross(new THREE.Vector3(0,1,0)).normalize();
    const up=across.clone().cross(axis);
    const rows=[0,.16,.31,.42,.51,.63,.78,.86,.94,1].map((u,j)=>{
      const pts=[],shades=[];
      const radius=(r0+(r1-r0)*u)*[.94,1.05,1,.93,1.06,1.04,.95,1.06,1.04,.92][j];
      for(let k=0;k<10;k++) {
        const a=k*TAU/10;
        const fold=sin(a*4+u*4.6)+.76*cos(a*3-2.1*u);
        const r=radius*(1+.064*fold);
        const pt=new THREE.Vector3(...start).lerp(new THREE.Vector3(...end),u);
        pt.addScaledVector(up,r*sin(a)).addScaledVector(across,r*cos(a));
        pt.y-=.024*sin(Math.PI*u)*Math.max(0,-sin(a));
        pts.push(pt.toArray());
        shades.push((.92+.12*fold)*(j===3||j===6 ? .74 : 1));
      }
      return {pts,shades,tint:j===9?'#756b4d':'#355962',rig:rigBody(w0+(w1-w0)*u)};
    });
    ringLoft(rows,'#354e54',3,1.2);
  }

  // The far sleeve tucks behind the staff. Round the joints between the sleeve panels.
  ellipsoid(rEl,.073,.076,.072,'#3d626b',3,8,4,rigBody(.86));
  ellipsoid(lEl,.075,.077,.074,'#416369',3,8,4,rigBody(.72));
  sleeve(rSh,rEl,.80,.86,.055,.078);
  sleeve(rEl,rEl.map((q,i)=>q+(handU[i]-q)*.76),.86,.92,.075,.044);
  pole([rEl[0] + (handU[0] - rEl[0]) * 0.72, rEl[1] + (handU[1] - rEl[1]) * 0.72, rEl[2] + (handU[2] - rEl[2]) * 0.72], handU,
    0.032, '#a56744', 0.029, 6, 5, 1.4, rigBody(0.92), rigBody(0.94));


  sleeve(lSh,lEl,.78,.72,.042,.072);
  sleeve(lEl,lEl.map((q,i)=>q+(handL[i]-q)*.74),.72,.69,.075,.044);
  pole([lEl[0] + (handL[0] - lEl[0]) * 0.70, lEl[1] + (handL[1] - lEl[1]) * 0.70, lEl[2] + (handL[2] - lEl[2]) * 0.70], handL,
    0.032, '#a56744', 0.029, 6, 5, 1.4, rigBody(0.69), rigBody(0.68));


  // The Cycles model includes the head, woven hat and both grips on the same pole axis.
  pole(P(.638,.822,.058),P(.604,.932,.072),.058,'#a87756',.050,10,5,1.4,rigBody(.84),rigBody(.90));

  // Shaft and palms share the same rest positions and longitudinal push weights.
  const poleAt = s => [
    handU[0] + (handL[0] - handU[0]) * s,
    handU[1] + (handL[1] - handU[1]) * s,
    handU[2] + (handL[2] - handU[2]) * s,
  ];
  const poleRig = s => [2, 0.94 + (0.68 - 0.94) * s, 0, 0];
  const sMin = -.62, sMax = 4.05;
  const segCount = 9;
  for (let i = 0; i < segCount; i++) {
    const s0 = sMin + (i / segCount) * (sMax - sMin);
    const s1 = sMin + ((i + 1) / segCount) * (sMax - sMin);
    const r0 = 0.023 + (i / segCount) * 0.007;
    const r1 = 0.023 + ((i + 1) / segCount) * 0.007;
    pole(poleAt(s0), poleAt(s1), r0, i > 6 ? '#474929' : '#92723e', r1, 6, 5, 2.0, poleRig(s0), poleRig(s1));
    if (i > 0) {
      const sN0 = s0 - .011, sN1 = s0 + .011;
      pole(poleAt(sN0), poleAt(sN1), r0 * 1.15, '#594123', r0 * 1.15, 6, 5, 1.5, poleRig(sN0), poleRig(sN1));
    }
  }
  setRig(0, 0, 0, 0);
}

// 乌篷渔舟：杉木鱼鳞叠板船壳(船头船尾上翘+水线湿痕) + 真拱形三节人字竹编乌篷与篷肋 +
// 鼓风弧面竹骨风帆与绳索 + 精雕弓步斗笠蓑衣撑篙梢公
function fishingBoat(boatMat) {
  const kit = workshop({ rigged: true });
  const { pole, quad, uvQuad, setRig } = kit;
  const sheerOf = hullSheer;
  const beamOf = x => Math.max(.04, 1 - .84 * x * x - .12 * x * x * x * x);
  const keel = (x, d, h) => [x * 1.92, sheerOf(x) + h, d * beamOf(x)];
  const deckY = deckAt;

  setRig(0, 0, 0, 0);
  // 1) 三层立体微阶鱼鳞叠板杉木船壳、船舷压木、上翘艏艉柱与舱板（kind=0）
  for (let i = -10; i < 10; i++) {
    const a = i / 10, b = (i + 1) / 10;
    for (const d of [-1, 1]) {
      // 底层吃水舭部湿板 + 中层微阶鱼鳞板 + 上层外张舷板（真实叠板物理错层）
      quad(keel(a, d * .20, -.12), keel(b, d * .20, -.12), keel(b, d * .35, .02), keel(a, d * .35, .02), '#442f20', .74, 0, 1.8);
      quad(keel(a, d * .37, .01), keel(b, d * .37, .01), keel(b, d * .44, .15), keel(a, d * .44, .15), '#61442c', .84, 0, 1.8);
      quad(keel(a, d * .46, .14), keel(b, d * .46, .14), keel(b, d * .49, .28), keel(a, d * .49, .28), '#7a5738', .92, 0, 1.8);
      // 船舷厚木压边、双道防撞护舷条与鱼鳞叠缝暗筋
      pole(keel(a, d * .49, .28), keel(b, d * .49, .28), .028, '#a68352', .028, 5, 0);
      pole(keel(a, d * .46, .14), keel(b, d * .46, .14), .013, '#3b281a', .013, 4, 0);
      pole(keel(a, d * .37, .01), keel(b, d * .37, .01), .012, '#302015', .012, 4, 0);
    }
    // 船舱甲板踏板（完整覆盖中心 (0, .24, 0)，确保桌面/手机点选命中渔舟）
    quad(keel(a, -.46, .22), keel(b, -.46, .22), keel(b, .46, .22), keel(a, .46, .22), '#755436', .90, 0, 2.0);
  }
  // 船头船尾上翘封头板与雕木龙骨首尾柱
  for (const tip of [-1, 1]) {
    quad(keel(tip, -.22, -.12), keel(tip, .22, -.12), keel(tip, .49, .28), keel(tip, -.49, .28), darkWood, .82, 0);
    const pLow = keel(tip, 0, -.04);
    const pHigh = keel(tip * 1.03, 0, .36);
    pole(pLow, pHigh, .036, '#4b3322', .022, 5, 0);
  }
  // 舱内横梁坐板与压舱肋木
  for (const tx of [-1.36, .34, 1.38]) {
    const f = tx / 1.92;
    pole(keel(f, -.43, .24), keel(f, .43, .24), .026, '#583c26', .026, 4, 0);
  }

  // 2) 江南真拱形三节叠套乌篷（中节隆起拱顶 + 前后拱檐优雅跌落，侧面与四分之三视角皆显圆拱轮廓）
  const bays = [
    { x0: -1.18, x1: -.78, lift: -.10, spread: .93, col: '#786242' },
    { x0: -.82,  x1: -.30, lift: .125, spread: 1.08, col: '#8a724d' },
    { x0: -.34,  x1: .04,  lift: -.08, spread: .95, col: '#735e3f' }
  ];
  const archSegs = 12;
  const bayPt = (bay, u, wx) => {
    const f = wx / 1.92;
    const midFrac = 1 - Math.pow((wx + .56) / .68, 2);
    const camber = Math.max(0, midFrac) * .20;
    const archH = .18 + (.54 + bay.lift + camber) * Math.pow(Math.max(0, sin(u * PI)), .64);
    const archZ = .48 * bay.spread * cos(u * PI) * (1 + .06 * (1 - sin(u * PI)));
    return [wx, sheerOf(f) + archH, archZ * beamOf(f)];
  };
  for (const bay of bays) {
    for (let j = 0; j < archSegs; j++) {
      const a = j / archSegs, b = (j + 1) / archSegs;
      quad(bayPt(bay, a, bay.x0), bayPt(bay, a, bay.x1), bayPt(bay, b, bay.x1), bayPt(bay, b, bay.x0), bay.col, .98, 1, 2.0);
    }
    // 每节乌篷两道显著熏黑竹骨圆拱篷肋 + 中肋压条
    for (const rx of [bay.x0 + .01, (bay.x0 + bay.x1) * .5, bay.x1 - .01]) {
      const thick = (rx === bay.x0 + .01 || rx === bay.x1 - .01) ? .028 : .017;
      for (let j = 0; j < archSegs; j++) {
        const a = j / archSegs, b = (j + 1) / archSegs;
        pole(bayPt(bay, a, rx), bayPt(bay, b, rx), thick, '#231b13', thick, 4, 0);
      }
    }
    // 两侧微翘飞檐竹边与顶部纵向脊骨（浅竹缘边强化圆拱剪影）
    pole(bayPt(bay, 0, bay.x0), bayPt(bay, 0, bay.x1), .022, '#3a2c1c', .022, 4, 0);
    pole(bayPt(bay, 1, bay.x0), bayPt(bay, 1, bay.x1), .022, '#3a2c1c', .022, 4, 0);
    pole(bayPt(bay, .5, bay.x0), bayPt(bay, .5, bay.x1), .021, '#261d14', .021, 4, 0);
  }
  // 乌篷前后深凹拱形舱口（内缩 0.22 显出真实圆拱门洞与暖木门框）
  for (const [endBay, endX, inset] of [[bays[0], -1.16, .20], [bays[2], .02, -.20]]) {
    const f = (endX + inset) / 1.92;
    const floorC = [endX + inset, sheerOf(f) + .23, 0];
    for (let j = 0; j < archSegs; j++) {
      const a = j / archSegs, b = (j + 1) / archSegs;
      const pA = bayPt(endBay, a, endX + inset);
      const pB = bayPt(endBay, b, endX + inset);
      quad(floorC, pA, pB, floorC, '#181410', .58, 0, 1.0);
      // 拱门外缘浅色竹编包边，从四分之三角度清楚勾勒圆拱轮廓
      pole(bayPt(endBay, a, endX), bayPt(endBay, b, endX), .020, '#b5935c', .020, 4, 0);
    }
  }

  // 3) 桅杆、鼓风弧面竹骨硬帆（纵横双曲鼓肚 + 格间弧面微鼓 + 帆骨 + 升帆/缭绳/前支索）与燕尾朱幡
  pole([.12, .22, 0], [.12, 2.68, 0], .038, bark, .018, 6, 0);
  // 桅顶滑轮木块
  pole([.12, 2.52, -.02], [.12, 2.62, .05], .024, darkWood, .024, 5, 0);
  const battenCount = 6;
  const sailCols = 7;
  // 鼓风三维弧面参数方程：u 沿桅杆(0)->后缘(1)，v 沿帆脚(0)->帆顶(1)
  const sailPt = (u, v) => {
    const panelF = (v * battenCount) % 1;
    const panelPuff = sin(panelF * PI);
    // 后缘微拱外扩 + 帆骨格间轻微内收弧边（消除死板笔直边线）
    const chord = (0.98 - 0.34 * v) + 0.085 * sin(v * PI) - 0.022 * panelPuff * u;
    const xRaw = 0.10 - u * chord + v * 0.075;
    // 顶部斜桁扬起、底部顺帆脚微弧、每格帆布向上鼓张
    const yBase = 0.94 + v * 1.48 + u * (0.14 * v - 0.16 * (1 - v)) + 0.032 * sin(u * PI) * (0.4 + 0.6 * v);
    // 饱满三维鼓风弧腹（横向 u 与纵向 v 双曲叠加 + 格间鼓风凸起）
    const macroBelly = 0.31 * sin(u * PI) * (0.28 + 0.72 * sin(v * PI));
    const microBelly = 0.044 * panelPuff * sin(u * PI);
    // 帆面整体微偏迎风角，让侧面镜头清楚读出立体受风弧面与阴面厚度
    const windTurn = u * 0.16;
    const zVal = macroBelly + microBelly + windTurn;
    return [xRaw - macroBelly * 0.12, yBase, zVal];
  };
  const sailRig = (u, v) => [3, sin(u * PI) * (0.22 + 0.32 * v), 0.65, 0];

  for (let b = 0; b < battenCount; b++) {
    const vA = b / battenCount, vB = (b + 1) / battenCount;
    const subRows = 2; // 每两根竹骨之间分两段细化鼓风曲面
    for (let sr = 0; sr < subRows; sr++) {
      const va = vA + (sr / subRows) * (vB - vA);
      const vb = vA + ((sr + 1) / subRows) * (vB - vA);
      for (let i = 0; i < sailCols; i++) {
        const u0 = i / sailCols, u1 = (i + 1) / sailCols;
        const p00 = sailPt(u0, va), p10 = sailPt(u1, va), p11 = sailPt(u1, vb), p01 = sailPt(u0, vb);
        // 帆布自然绢麻渐变（精确写入 0..1 帆面 UV 供布纹/竹骨折影/鼓腹明暗采样，绝非扁白片）
        const shadeAt = (u, v) => .72 + .26 * sin(u * PI) * (.45 + .55 * sin(v * PI)) + .08 * v - (u < .18 ? .10 : 0);
        uvQuad(
          p00, p10, p11, p01,
          [u0, va], [u1, va], [u1, vb], [u0, vb],
          b % 2 ? '#d2bc8e' : '#c7ae7e',
          1.0, 2,
          [shadeAt(u0, va), shadeAt(u1, va), shadeAt(u1, vb), shadeAt(u0, vb)],
          [sailRig(u0,va),sailRig(u1,va),sailRig(u1,vb),sailRig(u0,vb)]
        );
      }
    }
    // 弯曲竹骨帆肋（贴合鼓风弧面并与帆面同步微颤）+ 桅杆系竹绳圈
    const rad = b === 0 ? .021 : .014;
    const bCol = b === 0 ? '#4d351c' : '#6c4e2b';
    for (let i = 0; i < sailCols; i++) {
      const u0 = i / sailCols, u1 = (i + 1) / sailCols;
      pole(sailPt(u0, vA), sailPt(u1, vA), rad, bCol, rad, 4, 0, 1.4, sailRig(u0, vA), sailRig(u1, vA));
    }
    const mastPt = sailPt(0, vA);
    pole([.12, mastPt[1], -.035], [mastPt[0] - .03, mastPt[1], mastPt[2] + .02], .009, '#6e5636', .009, 4, 4, 1.2, [0, 0, 0, 0], sailRig(0, vA));
  }
  // 帆面四周边绳（前缘绳 + 后缘鼓弧绳，清晰勾勒古帆轮廓与手工缝边质感）
  for (let e = 0; e < battenCount * 2; e++) {
    const v0 = e / (battenCount * 2), v1 = (e + 1) / (battenCount * 2);
    pole(sailPt(0, v0), sailPt(0, v1), .010, '#6c5334', .010, 4, 4, 1.4, sailRig(0, v0), sailRig(0, v1));
    pole(sailPt(1, v0), sailPt(1, v1), .011, '#5e462b', .011, 4, 4, 1.4, sailRig(1, v0), sailRig(1, v1));
  }
  // 顶桁粗竹竿
  for (let i = 0; i < sailCols; i++) {
    const u0 = i / sailCols, u1 = (i + 1) / sailCols;
    pole(sailPt(u0, 1), sailPt(u1, 1), .022, '#5a3f22', .018, 5, 0, 1.4, sailRig(u0, 1), sailRig(u1, 1));
  }
  // 绳索系统：前支索、双道升帆索、多股帆脚缭绳收束至船舷羊角栓
  const cleat = [0.36, deckY(0.36) + 0.04, 0.36];
  pole([.12, 2.58, 0], keel(-.92, 0, .30), .007, '#8c7550', .007, 4, 4, 1.2, [0, 0, 0, 0], [0, 0, 0, 0]);
  pole([.12, 2.60, .02], sailPt(.52, 1), .0075, '#9b8359', .0075, 4, 4, 1.2, [0, 0, 0, 0], sailRig(.52, 1));
  pole([.12, 2.54, .02], sailPt(.96, 1), .0065, '#8f7850', .0065, 4, 4, 1.2, [0, 0, 0, 0], sailRig(.96, 1));
  for (const vb of [0, 2 / battenCount, 4 / battenCount]) {
    pole(sailPt(1, vb), cleat, .0065, '#957e55', .0065, 4, 4, 1.2, sailRig(1, vb), [0, 0, 0, 0]);
  }
  // 桅顶纤细暗朱小风幡（收敛尺寸与色度，两段微卷飘动融入古绢麻帆气韵，绝不突兀抢戏）
  const tied = [3,0,0,0], fold = [3,.55,.8,0], tipRig = [3,.92,1,0];
  uvQuad([.12,2.62,0],[-.02,2.60,.05],[-.02,2.54,.04],[.12,2.545,0],
    [0,0],[.164,0],[.164,.067],[0,.067],'#7a4536',.88,2,null,[tied,fold,fold,tied]);
  uvQuad([-.02,2.60,.05],[-.17,2.575,.10],[-.13,2.548,.08],[-.02,2.54,.04],
    [0,0],[.176,0],[.176,.052],[0,.052],'#6d3e32',.82,2,null,[fold,tipRig,tipRig,fold]);

  // 4) 船头缆绳盘与挂灯木架（暖橙渔灯）
  setRig(0, 0, 0, 0);
  for (let s = 0; s < 8; s++) {
    const a0 = s * TAU / 8, a1 = (s + 1) * TAU / 8;
    const ry = deckY(-1.38) + .022;
    pole([-1.38 + cos(a0) * .11, ry, sin(a0) * .11], [-1.38 + cos(a1) * .11, ry, sin(a1) * .11], .014, '#9a8052', .014, 4, 4);
  }
  const lampBaseY = deckY(-1.46);
  pole([-1.46, lampBaseY - .02, 0], [-1.46, lampBaseY + .52, 0], .024, darkWood, .024, 5, 0);
  pole([-1.46, lampBaseY + .51, 0], [-1.56, lampBaseY + .49, 0], .016, darkWood, .014, 4, 0);
  pole([-1.55, lampBaseY + .33, 0], [-1.55, lampBaseY + .50, 0], .082, '#e28436', .076, 6, 2);

  // 5) 精雕斗笠蓑衣撑篙梢公与带节长竹篙
  sculptedBoatman(kit, deckY);

  const vessel=kit.mesh('乌篷渔舟', boatMat);
  const color=vessel.geometry.attributes.color;
  const shade=atob(localOcclusion);
  // Allow editing the topology before rebaking (tools/v26/valley.mjs).
  if(color.count===shade.length) {
    for(let i=0;i<shade.length;i++) {
      const k=shade.charCodeAt(i)/255;
      color.setXYZ(i,color.getX(i)*k,color.getY(i)*k,color.getZ(i)*k);
    }
  }
  return vessel;
}

// 绢本岚雾云带：云顶暖绢白、云底淡墨青灰、云缘自然晕开、叠加绢丝微纹
function mist(uniforms) {
  const cloud = wash(new THREE.PlaneGeometry(1, 1), uniforms, `
    vec2 p = world.xy * vec2(.22, .95) + world.z * .12 - vec2(wind * .10, 0.);
    float w1 = fbm3(p);
    float w2 = fbm3(p * 2.15 + vec2(w1 * 1.15, -w1 * .7));
    float body = w1 * .62 + w2 * .38;
    // 有机晕开云缘（消除任何矩形片感）
    vec2 centered = (st - .5) * 2.;
    float radial = length(vec2(centered.x * .95, centered.y * 1.12)) + (w2 - .5) * .42;
    float edgeFeather = 1. - smoothstep(.24, 1.02, radial);
    float density = smoothstep(.28, .76, body) * edgeFeather;
    if (density < .004) discard;

    vec3 sm = texture2D(silkMineral, st * 2.8 + world.xz * .04).rgb;
    if (sm.r == 0. && sm.g == 0.) sm = vec3(.5, .5, 0.);
    float silkWeave = (sm.r - .5) * .06;
    // 云底淡墨（下半部染冷灰青墨），云顶柔和侧光暖绢白
    float bottomInk = smoothstep(.62, .12, st.y + (w1 - .5) * .22);
    vec3 cloudTop = vec3(.952, .916, .812);
    vec3 cloudBottom = vec3(.615, .658, .628);
    vec3 col = mix(cloudTop, cloudBottom, bottomInk * .62) * (1. + silkWeave);
    gl_FragColor = vec4(col, density * (.64 + .22 * surge));
  `, true);
  cloud.renderOrder = 2;
  return cloud;
}

// 自然飞鸟群动：11 只宋画水鸟基于 Boids 群动（纤细展翅拍打剪影 + 远近大小错落 + 空气淡墨透视，去黑团）
function flock() {
  const BIRD_COUNT = 11;
  // 每只鸟 6 个三角面：纤细流线身颈尾(2面) + 左右拱形内翼(2面) + 细长后掠外翼尖(2面)
  const wings = new THREE.BufferGeometry();
  const vertices = new THREE.BufferAttribute(new Float32Array(BIRD_COUNT * 6 * 3 * 3), 3);
  wings.setAttribute('position', vertices);
  const birdsMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    vertexShader: `
      varying float vDist;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDist = length(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying float vDist;
      void main() {
        float mist = smoothstep(26.0, 62.0, vDist);
        vec3 col = mix(vec3(.18, .25, .26), vec3(.52, .59, .57), mist * .68);
        gl_FragColor = vec4(col, mix(.94, .68, mist));
        #include <colorspace_fragment>
      }
    `
  });
  const birds = new THREE.Mesh(wings, birdsMat);
  birds.name = '飞鸟群';
  birds.frustumCulled = false;

  const scales = [1.42, 1.26, 1.12, .96, .88, .82, .74, .68, .62, .56, .52];
  const agents = Array.from({ length: BIRD_COUNT }, (_, i) => {
    const a = (i / BIRD_COUNT) * TAU;
    const tier = (i % 3) - 1;
    return {
      x: -1.6 + cos(a) * (2.6 + (i % 4) * 1.15),
      y: 8.8 + tier * 1.15 + sin(i * 1.7) * .55,
      z: -17.5 - i * .95 + sin(a) * 1.8,
      vx: .85 + .25 * cos(i),
      vy: .06 * sin(i * 2.1),
      vz: .22 * sin(i * 1.3),
      phase: i * 1.63,
      scale: scales[i],
      flapFreq: 3.6 + (1.45 - scales[i]) * 2.2,
      bank: 0
    };
  });

  let lastT = 0;
  function stepBoids(t, dt) {
    const goalX = 7.4 * sin(t * .095) - 1.0;
    const goalY = 9.2 + 1.05 * sin(t * .21) + .35 * cos(t * .37);
    const goalZ = -20.0 + 4.4 * cos(t * .11);

    for (let i = 0; i < BIRD_COUNT; i++) {
      const b = agents[i];
      let sepX = 0, sepY = 0, sepZ = 0;
      let aliX = 0, aliY = 0, aliZ = 0;
      let cohX = 0, cohY = 0, cohZ = 0;
      let nCount = 0;
      for (let j = 0; j < BIRD_COUNT; j++) {
        if (i === j) continue;
        const o = agents[j];
        const dx = b.x - o.x, dy = b.y - o.y, dz = b.z - o.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 26.0 && d2 > 1e-4) {
          nCount++;
          aliX += o.vx; aliY += o.vy; aliZ += o.vz;
          cohX += o.x; cohY += o.y; cohZ += o.z;
          if (d2 < 4.4) {
            const inv = 1 / Math.max(.35, d2);
            sepX += dx * inv; sepY += dy * inv; sepZ += dz * inv;
          }
        }
      }
      // 远小近大微层目标偏移，保持自然疏密队形绝不扎堆成黑团
      const depthBias = (i - 5) * .68;
      const altBias = ((i % 3) - 1) * .85;
      let ax = (goalX - b.x) * .20 + sepX * 1.45;
      let ay = (goalY + altBias - b.y) * .26 + sepY * 1.25 + sin(t * .7 + b.phase) * .12;
      let az = (goalZ + depthBias - b.z) * .20 + sepZ * 1.45;
      if (nCount > 0) {
        ax += (aliX / nCount - b.vx) * .60 + (cohX / nCount - b.x) * .18;
        ay += (aliY / nCount - b.vy) * .60 + (cohY / nCount - b.y) * .18;
        az += (aliZ / nCount - b.vz) * .60 + (cohZ / nCount - b.z) * .18;
      }
      const prevVx = b.vx, prevVz = b.vz;
      b.vx += ax * dt; b.vy += ay * dt; b.vz += az * dt;
      const spd = Math.hypot(b.vx, b.vy, b.vz) || 1;
      const targetSpd = Math.min(2.6, Math.max(1.25, spd));
      b.vx = (b.vx / spd) * targetSpd;
      b.vy = Math.max(-.65, Math.min(.65, (b.vy / spd) * targetSpd));
      b.vz = (b.vz / spd) * targetSpd;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const turn = (prevVx * b.vz - prevVz * b.vx);
      b.bank += (Math.max(-.45, Math.min(.45, turn * .55)) - b.bank) * Math.min(1, dt * 4);
    }
  }

  for (let k = 0; k < 44; k++) stepBoids(k * .08, .08);

  function fly(t) {
    const dt = t > lastT ? Math.min(.08, t - lastT) : .016;
    lastT = t;
    stepBoids(t, dt);
    let idx = 0;
    for (let j = 0; j < BIRD_COUNT; j++) {
      const b = agents[j];
      const horiz = Math.hypot(b.vx, b.vz) || 1;
      const fx = b.vx / horiz, fz = b.vz / horiz;
      const rx = -fz, rz = fx;
      const cb = cos(b.bank), sb = sin(b.bank);
      const glide = .42 + .58 * smoothstep(-.2, .65, sin(t * .58 + b.phase));
      const flapPhase = t * b.flapFreq + b.phase * 2.1;
      const innerFlap = sin(flapPhase) * .20 * glide;
      const outerFlap = sin(flapPhase - .72) * .32 * glide; // 翅尖相位滞后，呈现舒展波浪扇动
      const sc = b.scale;
      const put = (u, v, w) => {
        const su = u * sc, sv = v * sc;
        const rw = su * cb - sv * sb;
        const uw = su * sb + sv * cb;
        vertices.setXYZ(idx++, b.x + rx * rw + fx * w * sc, b.y + uw, b.z + rz * rw + fz * w * sc);
      };
      // 纤长鸟颈与燕尾剪影（2面）
      put(0, .01, .28); put(-.042, .015, -.02); put(.042, .015, -.02);
      put(-.042, .015, -.02); put(0, -.01, -.26); put(.042, .015, -.02);
      // 左右舒展双节拱形雁翼（纤细弧刃，绝非黑圆团）
      for (const side of [-1, 1]) {
        const s = side;
        // 内翼（肩 -> 翼肘微扬）
        put(s * .02, .01, .06);
        put(s * .30, .12 + innerFlap, .09);
        put(s * .26, .06 + innerFlap * .75, -.06);
        // 外翼（翼肘 -> 细长后掠翼尖）
        put(s * .26, .06 + innerFlap * .75, -.06);
        put(s * .30, .12 + innerFlap, .09);
        put(s * .76, .04 + innerFlap + outerFlap, -.16);
      }
    }
    vertices.needsUpdate = true;
  }
  function smoothstep(e0, e1, x) {
    const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return u * u * (3 - 2 * u);
  }
  return { birds, fly };
}

// 江面小鱼群（原创群游 Boids：鱼身潜游水下半透青墨影 + 仅露背鳍微脊与细小水波涟漪，色彩克制绝非橙色碎屑，仅 1 DrawCall）
function fishSchool(economy) {
  const count = economy ? 18 : 28;
  // 合并几何（单 InstancedMesh）：水下修长游鱼影(kind=0) + 贴水微露背鳍(kind=1) + 水面微型同心涟漪片(kind=2)
  const pts = [];
  const kinds = [];
  const uvs = [];
  const addTri = (a, b, c, k, ua, ub, uc) => {
    pts.push(...a, ...b, ...c);
    kinds.push(k, k, k);
    uvs.push(...ua, ...ub, ...uc);
  };
  // 1) 水下梭形鱼身（位于局部 y = -0.10..-0.055，柔和半透）
  const fy = -.085;
  addTri([0, fy, .22], [-.036, fy + .008, .06], [.036, fy + .008, .06], 0, [.5, 1], [0, .6], [1, .6]);
  addTri([-.036, fy + .008, .06], [0, fy - .004, -.16], [.036, fy + .008, .06], 0, [0, .6], [.5, .2], [1, .6]);
  addTri([0, fy - .004, -.14], [-.044, fy, -.27], [0, fy + .004, -.22], 0, [.5, .2], [0, 0], [.5, .05]);
  addTri([0, fy - .004, -.14], [0, fy + .004, -.22], [.044, fy, -.27], 0, [.5, .2], [.5, .05], [1, 0]);
  // 2) 仅微微划破水面的纤细背鳍脊（y = -0.02..+0.022）
  addTri([0, -.018, .08], [0, .022, .01], [0, -.014, -.07], 1, [.5, .8], [.5, 1], [.5, .2]);
  // 3) 围绕背鳍的水面微型椭圆涟漪圈（y = +0.008，程序化细水圈）
  const rw = .26, rl = .32, ry = .008;
  addTri([-rw, ry, -rl], [rw, ry, -rl], [rw, ry, rl], 2, [-1, -1], [1, -1], [1, 1]);
  addTri([-rw, ry, -rl], [rw, ry, rl], [-rw, ry, rl], 2, [-1, -1], [1, 1], [-1, 1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i++) phases[i] = i * 1.91;
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float aPhase;
      attribute float aKind;
      uniform float uTime;
      varying float vAlong;
      varying float vSeed;
      varying float vKind;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vec3 p = position;
        float tail = clamp((.20 - p.z) / .47, 0., 1.);
        if (aKind < 1.5) {
          p.x += sin(uTime * 7.8 + aPhase - p.z * 13.0) * .034 * tail * tail;
        }
        vAlong = tail;
        vKind = aKind;
        vUv = uv;
        vPhase = aPhase;
        vSeed = fract(sin(aPhase * 12.7) * 43758.5453);
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying float vAlong;
      varying float vSeed;
      varying float vKind;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        if (vKind > 1.5) {
          // 围绕鱼背的水面柔和扩散微涟漪（只在鱼背起伏露鳍时轻漾）
          float r = length(vec2(vUv.x * 1.15, vUv.y * .92));
          float pulse = fract(uTime * .62 + vPhase * .23);
          float fr1 = (r - (.12 + pulse * .72)) * 12.0;
          float fr2 = (r - (.08 + fract(pulse + .5) * .68)) * 11.0;
          float ring1 = exp(-fr1 * fr1) * (1. - pulse);
          float ring2 = exp(-fr2 * fr2) * (1. - fract(pulse + .5));
          float crest = (ring1 + ring2 * .72) * (1. - smoothstep(.62, .98, r));
          if (crest < .04) discard;
          gl_FragColor = vec4(vec3(.88, .90, .82), crest * .38);
          #include <colorspace_fragment>
          return;
        }
        if (vKind > .5) {
          // 破水微露背鳍：收敛墨青细脊
          vec3 finCol = vec3(.14, .24, .24);
          gl_FragColor = vec4(finCol, .54);
          #include <colorspace_fragment>
          return;
        }
        // 水下半透游鱼暗影：青墨/黛青/微带极淡古铜青（绝非水面橙色碎屑）
        vec3 deepInk  = vec3(.11, .24, .25);
        vec3 jadeBack = vec3(.19, .33, .31);
        vec3 muteBronze = vec3(.28, .31, .24);
        vec3 col = mix(deepInk, jadeBack, .45 + .35 * vSeed);
        col = mix(col, muteBronze, smoothstep(.70, .95, vSeed) * .45 * (1. - vAlong));
        float edgeSoft = 1. - abs(vUv.x - .5) * 1.35;
        float alpha = clamp((.26 - .13 * vAlong) * max(.25, edgeSoft), .05, .28);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = '江面小鱼群';
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;

  const fish = Array.from({ length: count }, (_, i) => {
    const cluster = i % 2 === 0 ? -1.4 : 1.5;
    const zBase = i % 2 === 0 ? 1.8 : 6.6;
    const a = (i / count) * TAU;
    return {
      x: cluster + cos(a) * .95,
      z: zBase + sin(a) * 1.15,
      vx: .32 * cos(a + 1.1),
      vz: .32 * sin(a + 1.1),
      scale: .78 + (i % 5) * .11,
      y: -.005
    };
  });

  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();
  function update(t, dt, boatX, boatZ, poleX, poleZ, surge = 0) {
    mat.uniforms.uTime.value = t;
    const stepDt = Math.min(.06, Math.max(.008, dt || .016));
    for (let i = 0; i < count; i++) {
      const f = fish[i];
      let sepX = 0, sepZ = 0, aliX = 0, aliZ = 0, cohX = 0, cohZ = 0, n = 0;
      for (let j = 0; j < count; j++) {
        if (i === j) continue;
        const o = fish[j];
        const dx = f.x - o.x, dz = f.z - o.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 3.6 && d2 > 1e-4) {
          n++;
          aliX += o.vx; aliZ += o.vz;
          cohX += o.x; cohZ += o.z;
          if (d2 < .42) {
            const inv = 1 / Math.max(.05, d2);
            sepX += dx * inv; sepZ += dz * inv;
          }
        }
      }
      let ax = sepX * .55, az = sepZ * .55;
      if (n > 0) {
        ax += (aliX / n - f.vx) * .85 + (cohX / n - f.x) * .42;
        az += (aliZ / n - f.vz) * .85 + (cohZ / n - f.z) * .42;
      }
      // 河道柔和边界回折，确保鱼群活跃在前景与桥前清澈水面内
      const chanX = sin(f.z * .058) * 1.15;
      if (Math.abs(f.x - chanX) > 2.6) ax += (chanX - f.x) * 1.3;
      if (f.z < -3.8) az += (-3.8 - f.z) * 1.4;
      if (f.z > 9.4) az += (9.4 - f.z) * 1.4;

      // 近船与竹篙入水点惊散力（鱼群遇舟/篙迅捷四散，远离后重新聚群）
      const bdx = f.x - boatX, bdz = f.z - boatZ;
      const bd2 = bdx * bdx + bdz * bdz;
      const fleeBoatR = 2.55 + surge * .9;
      if (bd2 < fleeBoatR * fleeBoatR && bd2 > 1e-4) {
        const bd = Math.sqrt(bd2);
        const fStr = (1 - bd / fleeBoatR) * (4.8 + surge * 3.2);
        ax += (bdx / bd) * fStr;
        az += (bdz / bd) * fStr;
      }
      const pdx = f.x - poleX, pdz = f.z - poleZ;
      const pd2 = pdx * pdx + pdz * pdz;
      const fleePoleR = 1.95 + surge * .8;
      if (pd2 < fleePoleR * fleePoleR && pd2 > 1e-4) {
        const pd = Math.sqrt(pd2);
        const fStr = (1 - pd / fleePoleR) * (6.2 + surge * 3.8);
        ax += (pdx / pd) * fStr;
        az += (pdz / pd) * fStr;
      }

      f.vx += ax * stepDt;
      f.vz += az * stepDt;
      const spd = Math.hypot(f.vx, f.vz) || .1;
      const maxSpd = (bd2 < 4.5 || pd2 < 3.2) ? 2.45 : .88;
      const minSpd = .32;
      const clamped = Math.min(maxSpd, Math.max(minSpd, spd));
      f.vx = (f.vx / spd) * clamped;
      f.vz = (f.vz / spd) * clamped;
      f.x += f.vx * stepDt;
      f.z += f.vz * stepDt;

      eul.set(0, Math.atan2(f.vx, f.vz), 0);
      quat.setFromEuler(eul);
      m4.compose(pos.set(f.x, f.y, f.z), quat, scl.setScalar(f.scale));
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return { mesh, update };
}

export function buildLandscape(options) {
  const steps = buildLandscapeSteps(options);
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

export function* buildLandscapeSteps({ economy = false } = {}) {
  let seed = 707;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
  const group = new THREE.Group();
  group.name = '千里江山图';

  // 全部由 tools/blender/ 无头烘焙并压缩的 WebP 资产
  const maps = {
    ...valleyMaps(),
    limestone: loadLandscapeMap('limestone.webp', true),
    mountainStrata: loadLandscapeMap('mountain-strata.webp', false),
    boatCraft: loadLandscapeMap('boat-craft.webp', false),
    boatmanDetail: loadLandscapeMap('boatman-detail.webp', false),
    dryBrush: loadLandscapeMap('dry-brush.webp'),
    silkMineral: loadLandscapeMap('silk-mineral.webp', false),
    relief: {value:loadLandscapeMap('riverbank-normal.webp')},
    reliefARD: {value:loadLandscapeMap('riverbank-ard.webp')},
    craftWeave: {value:loadLandscapeMap('craft-weave-normal.webp')},
    craftWeaveARD: {value:loadLandscapeMap('craft-weave-ard.webp')},
    roofTile: loadLandscapeMap('roof-tile.webp', false),
    stoneMasonry: loadLandscapeMap('stone-masonry.webp', false),
    woodBamboo: loadLandscapeMap('wood-bamboo.webp', false)
  };

  const uniforms = {
    sunMap:maps.sunMap,
    flow: { value: 0 },
    capillaryN:{value:loadLandscapeMap('capillary-normal.webp')},
    capillaryARD:{value:loadLandscapeMap('capillary-ard.webp')},
    wind: { value: 0 },
    surge: { value: 0 },
    boat: { value: new THREE.Vector2() },
    boatYaw: { value: 0 },
    boat2: { value: new THREE.Vector2() },
    poleTip: { value: new THREE.Vector2() },
    silkMineral: { value: maps.silkMineral }
  };

  const craftMat = createCraftMaterial(maps, uniforms, { instanced: false });
  const boatMat = createBoatMaterial(maps, uniforms);
  const groveMat = createCraftMaterial(maps, uniforms, { instanced: true });

  const hills = yield* peaks(economy, random, maps, uniforms);
  const water = river(uniforms);
  group.add(sky(uniforms), hills, water);

  // 临水村屋、双层水榭、亭台与石拱桥合批为单个着色器网格
  yield;
  const architecture = workshop();
  bridge(architecture);
  pavilion(architecture, 4.58, 1.3, -4.55, 1.12, 2, economy);
  pavilion(architecture, -5.57, 1.34, -6, .68, 1, economy);
  yield;
  pavilion(architecture, -.4, 1.12, 32, .96, 3, economy);
  traveller(architecture, -1.21, 1.74, -5.52, .74, lacquer, .28, 0);
  traveller(architecture, -.74, 1.80, -5.52, .63, '#e4d6b4', -.32, 1);
  yield;
  villageHouse(architecture, 5.7, .62, 4.6, .98, -1);
  villageHouse(architecture, -6.3, .78, -3.4, .72, 1);
  yield;
  const buildings = architecture.mesh('临水村屋 · 水榭 · 石拱桥', craftMat);
  group.add(buildings);

  // 近景苍松（递归枝干+体积针簇，左前景收退至岩岸边优雅框景绝不遮挡主体）与岸线礁石合批
  yield;
  const landscape = workshop();
  for (const p of [
    [-8.15, .75, -.45, 3.85, .26], [8.76, .7, 2.2, 4.2, -.05],
    [6.31, 1, -3.66, 3.9, .22], [-3.95, .82, -5.45, 2.32, .07],
    [-8.45, .95, -5.75, 3.5, -.24], [9.13, 1, -4, 4, -.24]
  ]) pine(landscape, random, ...p, true, economy);
  for (let i = 0; i < (economy ? 9 : 28); i++) {
    const sign = i % 2 ? -1 : 1;
    const x = 8.62 + random() * 4.25;
    pine(landscape, random, sign * x, .5 + random() * .95, -3 - random() * 2.1, 1.5 + random() * 2.5, (random() - .5) * .48, false, economy);
  }
  shoreline(landscape, random, economy);
  yield;
  const pines = landscape.mesh('苍松 · 岸线', craftMat);
  group.add(pines,needleCrowns(landscape.crowns,hills,uniforms,economy));

  // 实例化山林树群：山脚密、沟谷成簇、峰顶疏，全部具备主干分枝+立体叶簇，仅 1 DrawCall
  yield;
  const groveCount = economy ? 92 : 184;
  const groveGeom = buildGrovePrototype(economy);
  const groveMesh = new THREE.InstancedMesh(groveGeom, groveMat, groveCount);
  groveMesh.name = '山林树群';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), tint = new THREE.Color();
  const groveTints = ['#c2dac4', '#9ec7b0', '#b7cf9f', '#89b4a2', '#d2cfa0'];
  // 在已生成的朝上三角面内取重心坐标。以根部位置控制疏密，避免树群在江面悬空。
  const faces = hills.geometry.index.array;
  const points = hills.geometry.attributes.position.array;
  const roots = new Set();
  let placed = 0;
  for (let attempt=0; placed<groveCount && attempt<groveCount*90; attempt++) {
    if (attempt && !(attempt%800)) yield;
    const f = 3*Math.floor(random()*faces.length/3);
    const a=3*faces[f], b=3*faces[f+1], c=3*faces[f+2];
    const ux=points[b]-points[a], uz=points[b+2]-points[a+2];
    const vx=points[c]-points[a], vz=points[c+2]-points[a+2];
    const riseB=points[b+1]-points[a+1],riseC=points[c+1]-points[a+1];
    const area=uz*vx-ux*vz;
    if (area < .08 || area < .74*Math.hypot(riseB*vz-uz*riseC,ux*riseC-riseB*vx)) continue;
    const u=random(), v=random()*(1-u);
    const gx=points[a]+u*ux+v*vx, gz=points[a+2]+u*uz+v*vz;
    const gy=points[a+1]*(1-u-v)+points[b+1]*u+points[c+1]*v;
    if (gy<.42 || gy>9 || Math.abs(gx)<6.6 || Math.hypot(gx,gz-10)>46) continue;
    if (Math.abs(gx)<9 && gz>-9 && gz<10) continue;
    const cell=Math.floor(gx)*128+Math.floor(gz);
    if (roots.has(cell)) continue;
    roots.add(cell);
    const sc = (.8+random()*.95) * (1.14-gy*.055);
    e.set((random()-.5)*.12, random()*TAU, (random()-.5)*.14);
    q.setFromEuler(e);
    m4.compose(pos.set(gx,gy,gz),q,scl.set(sc*(.85+random()*.3), sc*(.9+random()*.35), sc*(.85+random()*.3)));
    groveMesh.setMatrixAt(placed,m4);
    groveMesh.setColorAt(placed,tint.set(groveTints[placed % groveTints.length]));
    placed++;
  }
  groveMesh.count = placed;
  groveMesh.instanceMatrix.needsUpdate = true;
  if (groveMesh.instanceColor) groveMesh.instanceColor.needsUpdate = true;
  group.add(groveMesh);

  // 乌篷渔舟（放大 1.26 倍并前移至赏景构图视觉主体区，远舟与倒影共享单几何）
  yield;
  const BOAT_SCALE = 1.26;
  const sail = fishingBoat(boatMat), distant = sail.clone();
  sail.scale.setScalar(BOAT_SCALE);
  distant.scale.setScalar(.42);
  distant.rotation.y = PI - .36;
  group.add(sail, distant);

  // 与水面严格 1:1 对齐的镜像倒影（同步缩放与姿态，由江面横波自然切碎）
  const reflections = new THREE.Group();
  reflections.scale.set(1, -1.0, 1);
  group.add(reflections);
  const reflection = sail.clone();
  reflection.scale.setScalar(BOAT_SCALE);
  const portraitKit=workshop({rigged:true});
  portraitKit.ferryman(personPoint(.592,.964,.078));
  sail.add(portraitKit.mesh('艄公 · 近景雕刻',boatMat));
  const hairKit=workshop({rigged:true});
  hairKit.ferryman(personPoint(.592,.964,.078), boatmanHairPart);
  const hairMat = createHairCardMaterial(maps, uniforms);
  const hairMesh = hairKit.mesh('艄公 · 透明毛发卡', hairMat);
  hairMesh.renderOrder = 2;
  sail.add(hairMesh);
  const farKit=workshop({rigged:true}), hp=personPoint(.592,.964,.078);
  const fixed=[1,.90,0,0];
  farKit.characterHead(hp, 1.0, -.69, 0, 6, fixed);
  farKit.pole([hp[0],hp[1]+.068,hp[2]],[hp[0],hp[1]+.152,hp[2]],.280,'#a67e43',.012,16,4,1.4,fixed,fixed);
  farKit.pole([hp[0]-.028,hp[1]-.062,hp[2]+.026],[hp[0]-.038,hp[1]-.122,hp[2]+.036],.028,'#7c766c',.007,7,3,1.4,fixed,fixed);
  for(const [pt,w] of [[upperGrip,.94],[lowerGrip,.68]]) {
    farKit.ellipsoid(personPoint(...pt),.044,.045,.043,'#a87756',5,6,4,[1,w,0,0]);
  }
  const simple=farKit.mesh('艄公 · 远舟和倒影',boatMat);
  distant.add(simple);
  reflection.add(simple.clone());
  const reflectedVillage = buildings.clone();
  // Reflect the silhouette, skip submerged footings and subpixel roof details.
  // Keep the attribute buffers shared. Only the list of visible faces differs.
  const villageMirror = new THREE.BufferGeometry();
  const original = buildings.geometry;
  for (const [key,attr] of Object.entries(original.attributes)) villageMirror.setAttribute(key,attr);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const facets = [], ids = original.index.array, xyz = original.attributes.position;
  for (let i=0; i<ids.length; i+=3) {
    a.fromBufferAttribute(xyz,ids[i]);
    b.fromBufferAttribute(xyz,ids[i+1]);
    c.fromBufferAttribute(xyz,ids[i+2]);
    if (Math.max(a.y,b.y,c.y) <= 0) continue;
    if (economy && b.sub(a).cross(c.sub(a)).lengthSq() < .000036) continue;
    facets.push(ids[i],ids[i+1],ids[i+2]);
  }
  villageMirror.setIndex(facets);
  reflectedVillage.geometry = villageMirror;
  reflections.add(reflectedVillage, reflection);

  const vapor = mist(uniforms);
  vapor.name = '江雾';
  const clouds = [
    [-14, 6.3, -16, 30, 5.4], [10, 4.6, -13, 28, 5.6], [1, 8.2, -38, 42, 7.6],
    [-12, 1.45, -14, 26, 3.4], [15, 1.2, -24, 44, 3.8], [3, 2.9, 34, 54, 5.4]
  ].map(([x, y, z, w, h]) => {
    const puff = vapor.clone();
    puff.position.set(x, y, z);
    puff.scale.set(w, h, 1);
    return { puff, x };
  });
  // The foreground fog moves independently. The five background banks share one draw.
  group.add(clouds[0].puff);
  const mistBanks=new THREE.InstancedMesh(vapor.geometry,vapor.material,clouds.length-1);
  mistBanks.name='江雾 · 远岚';
  mistBanks.frustumCulled=false;mistBanks.renderOrder=1;
  group.add(mistBanks);

  const { birds, fly } = flock();
  const fish = fishSchool(economy);
  group.add(birds, fish.mesh);

  const gripTop = new THREE.Vector3(...personPoint(...upperGrip));
  const gripBottom = new THREE.Vector3(...personPoint(...lowerGrip));
  const hitA = new THREE.Vector3(), hitB = new THREE.Vector3(), delta = new THREE.Vector3();
  let travel = 0, clockT = 0, birdTick = 0;
  function tick(t, dt, ride, pulse, opts) {
    clockT = t;
    const push = pulse?.kind === 'river' ? pulse.env ?? 0 : 0;
    const stride = push > 0.01 ? 1 : Math.max(1, (opts?.particleStride | 0) || 1);
    travel += dt * push;
    const flow = t + travel * 6;
    uniforms.flow.value = flow;
    uniforms.wind.value = t + travel * 12;
    uniforms.surge.value = push;
    clouds.forEach(({ puff, x }, i) => {
      puff.position.x = x + sin(uniforms.wind.value * .057 + i * 3) * 5;
      if (i) { puff.updateMatrix();mistBanks.setMatrixAt(i-1,puff.matrix); }
    });
    mistBanks.instanceMatrix.needsUpdate=true;
    sail.position.set(-.65 + .95 * sin(flow * .073), .032 * sin(flow * 1.61), 4.85 + .30 * cos(flow * .26));
    sail.rotation.set(.034 * sin(flow * 1.5), .30 + .14 * sin(flow * .17), .020 * cos(flow * 1.83));
    uniforms.boat.value.set(sail.position.x, sail.position.z);
    uniforms.boatYaw.value = sail.rotation.y;
    // Exact line / water-plane intersection after the same translation as the vertex shader.
    const cycle = flow*.88 + push*1.15, amp = 1+.35*push;
    delta.set(-.072*sin(cycle), -.013*(1-cos(cycle)), .024*sin(cycle)).multiplyScalar(amp);
    sail.updateMatrix();
    hitA.copy(gripTop).addScaledVector(delta,.94).applyMatrix4(sail.matrix);
    hitB.copy(gripBottom).addScaledVector(delta,.68).applyMatrix4(sail.matrix);
    hitA.lerp(hitB, hitA.y/(hitA.y-hitB.y));
    uniforms.poleTip.value.set(hitA.x,hitA.z);
    reflection.position.copy(sail.position);
    reflection.rotation.copy(sail.rotation);
    distant.position.set(.12 + .32 * sin(flow * .12), .034 * sin(flow * 2.2), -8.8);
    uniforms.boat2.value.set(distant.position.x, distant.position.z);
    if (birdTick === 0 || push > 0.01 || (birdTick % stride === 0)) {
      fly(t + travel);
      fish.update(t + travel, dt, sail.position.x, sail.position.z, uniforms.poleTip.value.x, uniforms.poleTip.value.y, push);
    }
    birdTick++;
  }
  tick(0, 0);

  const portrait = { position: [.55, 4.1, 17.8], target: [.35, 3.1, -10], fov: 56 };
  const wide = { position: [0, 4.17, 14], target: [0, 2.55, -12], fov: 48 };
  // 自动漫游（约50秒一循环）：原画起镜朝村屋放大→入画视差→绕屋遮挡
  // 接下游→沿江飞行绕山见峰→抬升回望。拖拽打断，停手4秒后恢复。
  const tourKeys = [
    [0,  [0, 4.17, 14],     [0, 2.55, -12],   48],
    [3.8,[0, 4.17, 14],     [0, 2.55, -12],   48],
    [7.5,[2.6, 3.4, 10.5],  [5.15, 2.9, 4.6], 46],
    [11, [4.1, 2.7, 8.6],   [5.0, 2.4, 2.5],  50],
    [16, [2.2, 2.1, 5.2],   [-1.5, 1.6, -6],  54],
    [24, [-.6, 2.4, -1.5],  [-3, 3.4, -18],   55],
    [36, [-2.8, 3.6, -9],   [2, 5.5, -30],    52],
    [43, [1.5, 7.5, -4],    [1, 2.2, 6],      50],
    [50, [0, 4.17, 14],     [0, 2.55, -12],   48]
  ];
  let tourT = 0, lastCamT = null, holdUntil = -1, selfDrag = false;
  if (typeof addEventListener === 'function') {
    const releaseDrag = () => { selfDrag = false; holdUntil = clockT + 4; };
    addEventListener('pointerdown', () => { selfDrag = true; });
    addEventListener('pointerup', releaseDrag);
    addEventListener('pointercancel', releaseDrag);
  }
  const smooth = u => u * u * (3 - 2 * u);
  function tourShot(aspect, state) {
    if (!state && tourT === 0) return aspect < .86 ? portrait : wide;
    const t = state?.t ?? clockT;
    if (lastCamT === null) lastCamT = t;
    const dt = Math.min(.1, Math.max(0, t - lastCamT));
    lastCamT = t;
    // Use the live boat transform for both ends of the sightline. A world-space
    // target would slide out of a portrait display as the hull rolls.
    if (state?.view==='portrait' || state?.view==='ferry') {
      const head=state.view==='portrait', mobile=aspect<.86;
      const frame=vec=>new THREE.Vector3(...vec).multiplyScalar(BOAT_SCALE)
        .applyQuaternion(sail.quaternion).add(sail.position).toArray();
      return {
        position:frame(head?[.095,1.48,.99]:[1.36,1.36,mobile?4.16:3.68]),
        target:frame(head?[.525,1.374,.096]:[.70,.98,.135]),
        fov:head?(mobile?49:35):(mobile?52:36)
      };
    }
    if(state?.view==='quay') return {position:[1.2,2.13,3.24],target:[-.7,1.74,-5.42],fov:aspect<.86?58:46};
    if (state?.dragging || selfDrag) holdUntil = t + 4;
    if (t >= holdUntil && !selfDrag) tourT = (tourT + dt) % 50;
    let i = 0;
    while (i < tourKeys.length - 2 && tourT >= tourKeys[i + 1][0]) i++;
    const a = tourKeys[i], b = tourKeys[i + 1];
    const u = smooth(Math.min(1, Math.max(0, (tourT - a[0]) / (b[0] - a[0]))));
    const p0 = tourKeys[Math.max(0, i - 1)], p3 = tourKeys[Math.min(tourKeys.length - 1, i + 2)];
    const cr = (v0, v1, v2, v3) => .5 * ((2 * v1) + (-v0 + v2) * u + (2 * v0 - 5 * v1 + 4 * v2 - v3) * u * u + (-v0 + 3 * v1 - 3 * v2 + v3) * u * u * u);
    const curve3 = k => [0, 1, 2].map(j => cr(p0[k][j], a[k][j], b[k][j], p3[k][j]));
    const shot = {
      position: curve3(1), target: curve3(2),
      fov: a[3] + (b[3] - a[3]) * u
    };
    if (aspect < .86) {
      shot.position[2] += 3.8; shot.position[1] += .15; shot.fov += 8;
      // Keep the hull inside a portrait frame during the opening, releasing to the village tour.
      const track = 1-THREE.MathUtils.smoothstep(Math.min(tourT,50-tourT),3.8,7.5);
      const lead = (sail.position.x+.06)*track;
      shot.target[0]+=1.77*lead;shot.position[0]+=.24*lead;
    }
    return shot;
  }

  // Strict star budget share: 800 subtle mineral-gold twilight sky specks blending with the Song scroll sky
  const landStarCount = 800;
  const lStarPos = new Float32Array(landStarCount * 3);
  const lStarCol = new Float32Array(landStarCount * 3);
  const lPalette = [new THREE.Color('#fff5d6'), new THREE.Color('#e8dfb8'), new THREE.Color('#cfe6df')];
  for (let i = 0; i < landStarCount; i++) {
    const s = Math.sin(i * 12.9898) * 43758.5453;
    const r1 = s - Math.floor(s);
    const s2 = Math.sin((i + 17) * 78.233) * 43758.5453;
    const r2 = s2 - Math.floor(s2);
    const s3 = Math.sin((i + 41) * 39.425) * 43758.5453;
    const r3 = s3 - Math.floor(s3);
    const theta = r1 * Math.PI * 2;
    const phi = 0.06 + r2 * 0.68;
    const rad = 148 + r3 * 38;
    lStarPos[i * 3] = Math.sin(phi) * Math.cos(theta) * rad;
    lStarPos[i * 3 + 1] = 26 + Math.cos(phi) * rad;
    lStarPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * rad;
    const lc = lPalette[i % lPalette.length];
    lStarCol[i * 3] = lc.r; lStarCol[i * 3 + 1] = lc.g; lStarCol[i * 3 + 2] = lc.b;
  }
  const lStarGeo = new THREE.BufferGeometry();
  lStarGeo.setAttribute('position', new THREE.BufferAttribute(lStarPos, 3));
  lStarGeo.setAttribute('color', new THREE.BufferAttribute(lStarCol, 3));
  const landStars = new THREE.Points(lStarGeo, new THREE.PointsMaterial({
    size: 0.62, vertexColors: true, transparent: true, opacity: 0.42, depthWrite: false, fog: false, sizeAttenuation: true
  }));
  landStars.name = 'landscape-stars';
  landStars.userData.starCount = landStarCount;
  group.add(landStars);
  group.userData.starCount = 800;

  return {
    group, tick, background: paper, fog: [paper, 20, 82], exposure: 1.0,
    hitTargets: [sail, distant, water, buildings, hills, pines, groveMesh, clouds[0].puff,mistBanks],
    camera: (aspect, state) => tourShot(aspect, state),
    tour: () => tourT
  };
}

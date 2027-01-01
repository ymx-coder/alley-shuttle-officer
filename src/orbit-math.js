// Keep the interpolation target continuous across ±π. Only presentation uses
// modulo; wrapping current and target independently would flip through a full
// turn at the seam. A camera reset follows the nearest equivalent front.
export const TAU=2*Math.PI;
export const wrappedYaw=(angle)=>((angle+Math.PI)%TAU+TAU)%TAU-Math.PI;
export const headingDegrees=(angle,offset=0)=>((angle*180/Math.PI+offset)%360+360)%360;
export const dragYaw=(yaw,dx,sensitivity)=>yaw-dx*sensitivity;
export const resetYaw=(yaw)=>Math.round(yaw/TAU)*TAU;
export const yawSensitivity=(portrait)=>portrait?.012:.0085;
export const POL_HOME=1.18;
export const POL_MIN=0.38; // 抬头上限约46度，不翻过头顶
export const POL_MAX=1.52; // 低头下限约19度，不钻地底
export const clampPol=(pol)=>Math.max(POL_MIN,Math.min(POL_MAX,pol));
export const pitchSensitivity=0.0055;
export const dragPitch=(pol,dy)=>clampPol(pol-dy*pitchSensitivity);
export const DIST_HOME=34;

export const pitchDelta = pol => POL_HOME - clampPol(pol);
export function viewDirection(yaw, pitch, reverse = false) {
  const p = Math.max(-1.24, Math.min(1.24, pitch));
  const horizontal = Math.cos(p) * (reverse ? -1 : 1);
  return [Math.sin(yaw) * horizontal, Math.sin(p), -Math.cos(yaw) * horizontal];
}

// 拖动跟手 + 惯性滑行 + 回正收敛的帧率无关步进：
// - 拖动中用高刚度阻尼（42/s）消除像素抖动且紧跟手指；
// - 松手惯性期保持高跟手（20/s）+ 自然指数衰减（3.0/s），到俯仰边界立即止停；
// - 双击回正/静止收敛平滑归位，接近目标时精确吸附不留残余偏角。
export function stepOrbit(orbit, dt, reduced = false) {
  const step = Math.max(0, dt || 0);
  const coasting = !orbit.dragging && (Math.abs(orbit.velAz) > 0.001 || Math.abs(orbit.velPol) > 0.001);
  if (!orbit.dragging) {
    if (coasting) {
      const decay = Math.exp(-step * 3.0);
      // Integrate exponentially decaying speed over the actual frame interval.
      const displacement = -Math.expm1(-step * 3.0) / 3.0;
      orbit.tAz += orbit.velAz * displacement;
      const nextPol = clampPol(orbit.tPol + orbit.velPol * displacement);
      if ((nextPol === POL_MAX && orbit.velPol > 0) || (nextPol === POL_MIN && orbit.velPol < 0)) orbit.velPol = 0;
      orbit.tPol = nextPol;
      orbit.velAz *= decay;
      orbit.velPol *= decay;
      if (Math.abs(orbit.velAz) <= 0.001) orbit.velAz = 0;
      if (Math.abs(orbit.velPol) <= 0.001) orbit.velPol = 0;
    } else if (orbit.auto && orbit.lastT - orbit.idleSince > 2.6) {
      orbit.tAz += step * 0.022;
    }
  }
  const rate = orbit.dragging ? 42 : coasting ? 20 : 10.5;
  const damp = reduced ? 1 : 1 - Math.exp(-step * rate);
  orbit.az += (orbit.tAz - orbit.az) * damp;
  orbit.pol += (orbit.tPol - orbit.pol) * damp;
  const distDamp = reduced ? 1 : 1 - Math.exp(-step * 8.5);
  orbit.dist += (orbit.tDist - orbit.dist) * distDamp;
  if (!orbit.dragging && orbit.velAz === 0 && Math.abs(orbit.tAz - orbit.az) < 0.0005) {
    orbit.az = orbit.tAz;
  }
  if (!orbit.dragging && orbit.velPol === 0 && Math.abs(orbit.tPol - orbit.pol) < 0.0005) {
    orbit.pol = orbit.tPol;
  }
  if (Math.abs(orbit.tDist - orbit.dist) < 0.002) {
    orbit.dist = orbit.tDist;
  }
  return orbit;
}

// 滑动时间窗速度估算（抗高刷/1ms事件突发与 60/120Hz 差异）
export function computeSwipeVelocity(samples, now, windowMs = 95) {
  if (!Array.isArray(samples) || samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  if (now - last.t >= 90) return { vx: 0, vy: 0 };
  let anchor = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    anchor = samples[i];
    if (last.t - anchor.t >= 28) break;
  }
  const spanMs = last.t - anchor.t;
  if (spanMs < 4 || now - anchor.t > windowMs * 2) return { vx: 0, vy: 0 };
  const dt = spanMs / 1000;
  return { vx: (last.x - anchor.x) / dt, vy: (last.y - anchor.y) / dt };
}

export function isDoubleTap(prevTap, x, y, now, maxGapMs = 340, maxDistPx = 32) {
  if (!prevTap) return false;
  const dt = now - prevTap.t;
  if (dt < 0 || dt > maxGapMs) return false;
  return Math.hypot(x - prevTap.x, y - prevTap.y) <= maxDistPx;
}

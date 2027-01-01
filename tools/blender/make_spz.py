# 生成真 .spz 高斯泼溅资产（SPZ v2，Niantic 开放格式）。
# 用法（在项目根目录）：
#   blender -b tools/blender/archway.blend --python tools/blender/make_spz.py
# 产物写到 src/assets/：
#   archway.spz    从 Blender 门楼网格表面按面积采样，各向异性椭球贴合表面
#   aurora.spz     极光雪地氛围：雪面、极光垂幕、雪松梢、星尘
#   spaceship.spz  圣诞飞船氛围：窗外星云、圣诞树暖光、地板与舱内尘
# 这些是程序化/建模采样生成的泼溅，不是实景扫描；文案按此口径写。
try:
    import bpy
except ImportError:
    bpy=None
import gzip
import math
import os
import random
import struct

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ASSETS = os.path.join(ROOT, "src", "assets")
random.seed(20261221)
SH_C0 = 0.28209479177387814


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def quat_from_basis(t, b, n):
    # 旋转矩阵列向量为 (t, b, n)，转四元数 (w, x, y, z)
    m00, m01, m02 = t[0], b[0], n[0]
    m10, m11, m12 = t[1], b[1], n[1]
    m20, m21, m22 = t[2], b[2], n[2]
    tr = m00 + m11 + m22
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        w, x, y, z = 0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s
    elif m00 > m11 and m00 > m22:
        s = math.sqrt(1.0 + m00 - m11 - m22) * 2
        w, x, y, z = (m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s
    elif m11 > m22:
        s = math.sqrt(1.0 + m11 - m00 - m22) * 2
        w, x, y, z = (m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s
    else:
        s = math.sqrt(1.0 + m22 - m00 - m11) * 2
        w, x, y, z = (m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s
    ln = math.sqrt(w * w + x * x + y * y + z * z) or 1.0
    return (w / ln, x / ln, y / ln, z / ln)


def quat_axis_angle(axis, angle):
    s = math.sin(angle / 2)
    return (math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s)


def basis_from_normal(n):
    # 任取与法线垂直的切线，椭球长轴躺在表面上、短轴沿法线
    a = (0.0, 1.0, 0.0) if abs(n[1]) < 0.9 else (1.0, 0.0, 0.0)
    t = (a[1] * n[2] - a[2] * n[1], a[2] * n[0] - a[0] * n[2], a[0] * n[1] - a[1] * n[0])
    ln = math.sqrt(sum(c * c for c in t)) or 1.0
    t = tuple(c / ln for c in t)
    b = (n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0])
    return t, b


def write_spz(path, splats):
    # splats: (pos, color01, scale, quat_wxyz, opacity)
    n = len(splats)
    frac = 12
    pos_b = bytearray()
    alpha_b = bytearray()
    color_b = bytearray()
    scale_b = bytearray()
    rot_b = bytearray()
    for pos, color, scale, quat, opacity in splats:
        for c in pos:
            v = int(round(clamp(c, -2047, 2047) * (1 << frac))) & 0xFFFFFF
            pos_b += bytes((v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF))
        alpha_b.append(int(round(clamp(opacity, 0, 1) * 255)))
        for c in color:
            f_dc = (clamp(c, 0, 1) - 0.5) / SH_C0
            color_b.append(int(round(clamp(f_dc * 0.15 + 0.5, 0, 1) * 255)))
        for s in scale:
            scale_b.append(int(round(clamp((math.log(max(s, 1e-5)) + 10) * 16, 0, 255))))
        w, x, y, z = quat
        if w < 0:
            x, y, z = -x, -y, -z
        for c in (x, y, z):
            rot_b.append(int(round(clamp((c + 1) * 127.5, 0, 255))))
    header = struct.pack("<III BBBB", 0x5053474E, 2, n, 0, frac, 1, 0)
    raw = header + bytes(pos_b) + bytes(alpha_b) + bytes(color_b) + bytes(scale_b) + bytes(rot_b)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(gzip.compress(raw, compresslevel=9, mtime=0))
    print(f"SPZ {os.path.basename(path)} splats={n} bytes={os.path.getsize(path)}")


def srgb(c):
    return tuple(clamp(v, 0, 1) ** (1 / 1.55) for v in c)


def hexcol(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def jitter(color, amt=0.08):
    return tuple(clamp(c * random.uniform(1 - amt, 1 + amt), 0, 1) for c in color)


# ---------- 门楼：Blender 网格表面采样 ----------
def archway_splats(target=85000):
    deps = bpy.context.evaluated_depsgraph_get()
    tris = []  # (a, b, c, normal, color, glow)
    total_area = 0.0
    for obj in bpy.data.objects:
        if obj.type != 'MESH':
            continue
        ev = obj.evaluated_get(deps)
        mesh = ev.to_mesh()
        mw = ev.matrix_world
        # 法线矩阵
        nm = mw.to_3x3().inverted().transposed()
        mats = []
        for slot in mesh.materials:
            color, glow = (0.5, 0.5, 0.5), 0.0
            if slot and slot.use_nodes:
                bsdf = slot.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    color = tuple(bsdf.inputs["Base Color"].default_value[:3])
                    key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
                    em = tuple(bsdf.inputs[key].default_value[:3])
                    strength = bsdf.inputs["Emission Strength"].default_value
                    if strength > 0:
                        color = tuple(clamp(color[i] + em[i] * strength * 0.55, 0, 1) for i in range(3))
                        glow = min(1.0, strength / 1.6)
            mats.append((srgb(color), glow))
        if not mats:
            mats = [((0.6, 0.6, 0.6), 0.0)]
        verts = [mw @ v.co for v in mesh.vertices]
        for poly in mesh.polygons:
            idx = list(poly.vertices)
            if len(idx) < 3:
                continue
            nrm = nm @ poly.normal
            nrm.normalize()
            color, glow = mats[min(poly.material_index, len(mats) - 1)]
            for k in range(1, len(idx) - 1):
                a, b, c = verts[idx[0]], verts[idx[k]], verts[idx[k + 1]]
                area = (b - a).cross(c - a).length / 2
                if area <= 1e-9:
                    continue
                tris.append((a, b, c, tuple(nrm), color, glow, area))
                total_area += area
        ev.to_mesh_clear()
    spacing = math.sqrt(total_area / target)
    splats = []
    halo = []
    # 按面积加权抽样：累积分布 + 二分
    cum = []
    acc = 0.0
    for t in tris:
        acc += t[6]
        cum.append(acc)
    import bisect
    for _ in range(target):
        t = tris[bisect.bisect_left(cum, random.random() * acc)]
        a, b, c, nrm, color, glow, _area = t
        r1, r2 = random.random(), random.random()
        if r1 + r2 > 1:
            r1, r2 = 1 - r1, 1 - r2
        p = a + (b - a) * r1 + (c - a) * r2
        # Blender (x, y前, z上) -> Three/SPZ RUB (x, z上, -y后)
        pos = (p.x + nrm[0] * 0.015, p.z + nrm[2] * 0.015, -p.y - nrm[1] * 0.015)
        n3 = (nrm[0], nrm[2], -nrm[1])
        tang, bitan = basis_from_normal(n3)
        quat = quat_from_basis(tang, bitan, n3)
        s = spacing * random.uniform(0.70, 0.95)
        col = jitter(color, 0.025)
        if glow > 0:
            col = tuple(clamp(col[i] * 1.15 + (0.14 if i == 0 else 0.03), 0, 1) for i in range(3))
        splats.append((pos, col, (s, s * random.uniform(0.7, 1.0), max(0.010, s * 0.20)), quat, 0.55))
        # 灯笼/描金等发光面再叠一层大而淡的光晕椭球，体积感来自这里
        if glow > 0.15 and random.random() < 0.35:
            halo.append((
                (pos[0] + n3[0] * 0.06, pos[1] + n3[1] * 0.06, pos[2] + n3[2] * 0.06),
                jitter((1.0, 0.55, 0.24), 0.12),
                (s * 1.15, s * 1.15, s * 0.6), quat, 0.05))
    print(f"ARCHWAY tris={len(tris)} area={total_area:.1f} spacing={spacing:.3f} halo={len(halo)}")
    return splats + halo


# ---------- 两世界氛围泼溅（与 stage3d.js 坐标系一致） ----------
def snow_height(x, z):
    bend = math.sin(z * 0.045) * 7
    d = abs(x - bend)
    return max(0, d - 5) * 0.34 + math.sin(x * 0.55) * math.cos(z * 0.42) * 0.35 * min(1, d / 6) \
        + max(0, -z - 34) * 0.22 - 2.6


def aurora_splats():
    out = []
    for _ in range(30000):  # 雪面：贴地扁椭球，小而密才有颗粒质感
        x, z = random.uniform(-52, 52), random.uniform(-64, 8)
        s = 0.04 + 0.07 * random.random() ** 2
        out.append(((x, snow_height(x, z) + random.uniform(0.03, 0.3), z),
                    jitter(hexcol(random.choice(['#aebfc8', '#829fab', '#6d9684', '#c3ced2'])), 0.05),
                    (s, s * 0.35, s), quat_axis_angle((0, 1, 0), random.uniform(0, 3.14)), 0.50))
    for _ in range(24000):  # 极光垂幕：细竖椭球成帘，绿->青->紫
        x = random.uniform(-58, 58)
        y = 9 + 25 * random.random() ** 1.4
        z = -52 + math.sin(x * 0.11) * 5 + random.gauss(0, 2.2)
        t = (y - 9) / 25
        col = hexcol('#4f9a7c') if t < 0.4 else hexcol('#4d84a0') if t < 0.75 else hexcol('#6f6396')
        out.append(((x, y, z), jitter(col, 0.08),
                    (random.uniform(0.03, 0.08), random.uniform(0.35, 0.9), 0.05),
                    quat_axis_angle((0, 0, 1), random.gauss(0, 0.10)), 0.30))
    for _ in range(9000):  # 两侧雪松梢积雪团
        side = random.choice([-1, 1])
        x = side * random.uniform(9, 50)
        z = random.uniform(-60, -8)
        y = snow_height(x, z) + random.uniform(1.5, 7.5)
        s = 0.06 + 0.10 * random.random() ** 2
        out.append(((x, y, z), jitter(hexcol(random.choice(['#d5e2e6', '#8fb8a4', '#16382f']))),
                    (s, s * 0.7, s), quat_axis_angle((0, 1, 0), random.uniform(0, 3.14)), 0.60))
    for _ in range(6000):  # 星尘
        out.append(((random.uniform(-70, 70), random.uniform(12, 46), random.uniform(-85, -55)),
                    jitter(hexcol('#dfe7ec'), 0.04), (0.035, 0.035, 0.035),
                    (1, 0, 0, 0), 0.8))
    return out


def spaceship_splats():
    out = []
    deep, slate, bronze = hexcol('#2e4a63'), hexcol('#4a4460'), hexcol('#7a5a38')
    for _ in range(38000):  # 窗外星云：细小暗颗粒，颜色是低频连续场，
        # 分档选色会成豹纹斑块，大而淡会糊成散景
        x, y, z = random.uniform(-58, 58), random.uniform(-8, 34), random.uniform(-72, -42)
        field = math.sin(x * 0.030 + 1.7) + math.cos(y * 0.045) + math.sin((x + y) * 0.012)
        t = clamp(0.5 + field * 0.22, 0, 1)
        lo, hi, u = (deep, slate, t * 2) if t < 0.5 else (slate, bronze, t * 2 - 1)
        depth = 0.75 + 0.25 * (z + 72) / 30
        col = tuple((lo[i] + (hi[i] - lo[i]) * u) * depth for i in range(3))
        s = 0.05 + 0.10 * random.random() ** 2
        out.append(((x, y, z), jitter(col, 0.05),
                    (s, s * random.uniform(0.5, 0.9), s * 0.6),
                    quat_axis_angle((0, 0, 1), random.uniform(0, 3.14)), 0.30))
    for _ in range(20000):  # 圣诞树暖光团（树在 17.2, -9.5）
        t = 1 - math.sqrt(random.random())
        y = -3.2 + t * 12.4
        r = 4.1 * (1 - t * 0.88) * math.sqrt(random.random())
        a = random.uniform(0, 6.283)
        s = 0.025 + 0.045 * random.random() ** 2
        out.append(((17.2 + math.cos(a) * r, y, -9.5 + math.sin(a) * r),
                    jitter(hexcol(random.choice(['#d9b47c', '#b9834e', '#e6d6ae', '#729a82'])), 0.06),
                    (s, s, s), (1, 0, 0, 0), 0.68))
    for _ in range(14000):  # 地板星尘 + 舱内暖尘
        if random.random() < 0.5:
            a, r = random.uniform(0, 6.283), math.sqrt(random.random()) * 27
            pos = (math.cos(a) * r, -3.3 + random.uniform(0, 0.6), min(-2.0, math.sin(a) * r - 6))
        else:
            pos = (random.uniform(-17, 17), random.uniform(-3, 9), random.uniform(-15, -2))
        s = 0.015 + 0.030 * random.random() ** 2
        out.append((pos, jitter(hexcol(random.choice(['#d9b47c', '#e6d6ae', '#b9834e'])), 0.06),
                    (s, s * 0.6, s), quat_axis_angle((0, 1, 0), random.uniform(0, 3.14)), 0.34))
    for _ in range(6000):  # 星尘
        out.append(((random.uniform(-75, 75), random.uniform(-6, 48), random.uniform(-90, -58)),
                    jitter(hexcol('#dde2e4'), 0.04), (0.04, 0.04, 0.04), (1, 0, 0, 0), 0.8))
    return out


if __name__ == "__main__":
    write_spz(os.path.join(ASSETS, "aurora.spz"), aurora_splats())
    write_spz(os.path.join(ASSETS, "spaceship.spz"), spaceship_splats())

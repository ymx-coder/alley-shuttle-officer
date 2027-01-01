# 《巷口接驳官》四场景本地 Blender 建模复现脚本包

> **环境说明（如实披露）**：当前沙盒 `/usr/bin/blender` 缺少动态库 `libtbb.so.12`（`error while loading shared libraries: libtbb.so.12: cannot open shared object file`），**未能在本沙盒实际执行 Blender 生成 `.blend` 或烘焙贴图**。线上网页端采用等效高精度程序化 Three.js WebGL2 建模 + 保留全部实拉 WebP PBR 贴图。

本目录提供与网页端四场景结构、比例及硬指标（38,000 星分配 / 27 架飞行器）严格一一对应的本地 Blender Python (`bpy`) 脚本，可在装有 Blender 3.6+/4.x 的本地环境一键生成 `.blend` 并导出 `.glb`：

```bash
blender --background --python build_all.py -- --out ./exports
```

单场景运行示例：

```bash
blender --background --python build_aurora.py
blender --background --python build_spaceship.py
blender --background --python build_landscape.py
blender --background --python build_tower.py
```

| 脚本 | 对应场景 | 主要几何与硬指标 |
|---|---|---|
| `build_aurora.py` | `aurora` 极光松林 | 起伏雪原、多层枝杈雪压松林、木屋观测站、弧形极光垂帘、4,800 星体占位 |
| `build_spaceship.py` | `spaceship` 圣诞飞船 | 倒角舱壁与框架、地球行星与云层壳、圣诞树/顶星/彩球/礼盒、32,000 星体占位 |
| `build_landscape.py` | `landscape` 千里江山图 | 青绿层峦山体、水面平面、双层飞檐亭台、拱桥、乌篷渔船、800 金粉微星占位 |
| `build_tower.py` | `tower` 复联大厦 | 玻璃幕墙主塔与停机坪、周边楼群、环形山月亮、**严格 27 架**飞行器（3 主穿梭机 + 8 巡航 + 16 编队）、400 星体占位 |

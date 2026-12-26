# BOOM FZU

基于真实福州大学旗山校区三维模型打造的 Web 端 3D 轰炸小游戏，使用 Three.js、React 19、TypeScript 与 Tailwind CSS v4 构建。

在线试玩：[https://blog.terraria.ink/boom-fzu/](https://blog.terraria.ink/boom-fzu/)

## 功能特性

- **真实校园分区流式场景**：基于开源项目 [`LYFshota/FZU-Campus-3D`](https://github.com/LYFshota/FZU-Campus-3D) 转换并经轻量化压缩（Draco），按中轴核心区、教学科研区、西区湖景与体育、生活与公寓 4 大分区异步加载，支持实时下载进度条、分帧离屏 GPU 预热与全校模式。
- **17 处可摧毁地标**：涵盖旗山图书馆、晋江楼、东区教学楼群、中楼与西区教学楼、邵武楼、行政北楼、行政南楼、福友阁、宏晖文体综合馆、风雨操场与田径场、大学生素质拓展中心、国家大学科技园、生活一/二/三区与食堂、研究生公寓、东门与卧龙桥等；摧毁建筑后自动淡入弹出任务清单 3 秒。
- **四种蹦蹦炸弹武器**：蹦蹦炸弹（11 米精准打击）、分裂蹦蹦弹（空中分裂为 7 枚四叶草诡雷）、特大蹦蹦弹（金色光环重弹）、蹦蹦齐射（沿航线连续投下 5 枚）。
- **三种视角模式**：
  - 战机视角（追尾跟飞 + CCIP 实时弹着点预测环）
  - 瞄准镜视角（光学俯视投弹准星）
  - 战术视角（`WASD`/方向键移动视角、`Q`/`E` 缩放、鼠标拖转/平移/单击投弹，触屏单指旋转/双指缩放/点击投弹）
- **手绘风格界面与移动端适配**：建筑笔记风 UI、虚拟摇杆、右侧爬升/下降与投弹布局、左上角航向雷达、安全区适配与高 DPR 抗锯齿渲染。
- **击杀反馈与合成音效**：战地5风格中心命中准星、30 秒连击窗口与多枚连续摧毁建筑印章叠加，配合 Web Audio API 实时合成引擎轰鸣、投弹哨音、集束分裂、爆炸冲击与摧毁提示音。
- **天空氛围与地表细节**：集成旗山校区 HDR 环境天空（`sky_qishan.hdr`）、昼夜光影切换、动态云层、程序化草地/沥青/水波纹贴图与实例化植被。

## 操作说明

| 平台 | 按键 / 手势 | 功能 |
| --- | --- | --- |
| 桌面端 | `W` / `S` 或 `↑` / `↓` | 飞行加减速（战术视角前后移动） |
| 桌面端 | `A` / `D` 或 `←` / `→` | 左右转向与横滚（战术视角左右移动） |
| 桌面端 | `Q` / `E`（或 `Shift` / `Ctrl`） | 爬升 / 俯冲（战术视角拉远 / 拉近） |
| 桌面端 | `Space` / 鼠标左键 | 投弹（战术视角左键拖转、右键平移、滚轮缩放、单击投弹） |
| 桌面端 | `1` - `4` | 切换武器 |
| 桌面端 | `V` / `R` / `M` / `Esc` | 切换视角 / 重置校园 / 静音 / 暂停 |
| 移动端 | 左手摇杆 / 右侧爬升下降 / 投弹 | 转向变速、升降与投弹（支持多指同时操作） |
| 移动端 | 单指旋转 · 双指缩放 · 点击投弹 | 战术视角操作 |

## 技术栈

- React 19 + TypeScript（严格模式）
- Vite 6 + Tailwind CSS v4
- Three.js + `three-mesh-bvh`（Worker 异步构建 BVH 加速射线与爆炸检测）
- Draco GLB 解码（自托管于 `public/draco/`）
- Lucide React 图标库与内联 SVG（全站无 emoji 图标）
- ESLint 9（Flat Config）

## 本地开发

```bash
npm install
npm run dev
```

构建生产包与代码检查：

```bash
npm run lint
npm run build
npm run preview
```

### 重新导出校园模型

如需从上游 `.blend` 工程重新导出轻量化 GLB 资源（需要 Blender 5.3.1）：

```bash
blender --background Qishan-Campus.blend --python scripts/export_campus.py -- --out-dir public/models
```

导出脚本会导出 `campus_terrain.glb`、`zone_center.glb`、`zone_academic.glb`、`zone_west_lake.glb`、`zone_dorms.glb`、`sky_qishan.hdr` 与 `campus_manifest.json`，并剥离高面数重复植被、采样树位供 Three.js `InstancedMesh` 渲染，保留 17 处地标建筑结构并经 Draco 压缩。

## 致谢与模型来源

本项目的三维校园场景来源并衍生自开源项目：

- **[LYFshota/FZU-Campus-3D](https://github.com/LYFshota/FZU-Campus-3D)** — 基于 Blender 的福州大学旗山校区三维写实还原项目（`Qishan-Campus.blend`）。

根据上游项目 `CREDITS.md` 的署名声明，一并致谢以下素材与数据来源：

- **场景素材与字体**：植被、材质和天空来自 [Poly Haven](https://polyhaven.com/)，人物模型参考 [Mint](https://mint.gg/free-3d-models/student-with-backpack)，均采用 [CC0](https://creativecommons.org/publicdomain/zero/1.0/)。
- **路网、水系与建筑轮廓**：[OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。
- **周边建筑高度**：Pesaresi, Martino & Politis, Panagiotis (2023), [GHS-BUILT-H R2023A](https://doi.org/10.2905/85005901-3a49-48dd-9d19-6261354f56fe), European Commission, JRC · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- **地表覆盖**：[ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)（© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium）。
- **地形高程**：[Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/)（produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.）。

## 免责声明

本项目仅为个人兴趣驱动的 Web 3D 渲染与互动娱乐小游戏演示，无任何现实破坏意图。

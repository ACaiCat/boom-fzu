# BOOM FZU

嘘嘘嘘~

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

## 模型来源

本项目的三维校园场景来源并衍生自开源项目：

- **[LYFshota/FZU-Campus-3D](https://github.com/LYFshota/FZU-Campus-3D)** — 基于 Blender 的福州大学旗山校区三维写实还原项目（`Qishan-Campus.blend`）。

## 免责声明

本项目仅为个人兴趣驱动的 Web 3D 渲染与互动娱乐小游戏演示，无任何现实破坏意图。

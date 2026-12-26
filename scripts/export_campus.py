"""Export FZU Qishan Campus (Qishan-Campus.blend) into intact terrain + 4 zone Draco GLBs (v3).

Fixes synthesized from visual inspection + Codex (gpt-6.3-astra) review:
- ZERO destructive DECIMATE (COLLAPSE) on buildings or landmarks.
- Excludes noisy micro-detail/plant/student collections embedded inside building/lake collections.
- Fixes water material misclassification (never matches generic '水'/'江' on 晋江楼/水泥/排水/闽江盆地).
- Uses opaque reflective glass (alpha=1.0) to eliminate transparent sorting artifacts.
- Preserves structural modifiers (MIRROR/ARRAY/SOLIDIFY/BOOLEAN) while stripping BEVEL/SUBSURF/NODES.
- Protects UV/material/normal seams in gentle_planar_cleanup and records true triangle counts.
- Guarantees every zone's bounds cleanly contain its spawn coordinates & removes far outlier sub-objects.
- Aggressive semantic palette quantization collapses 700+ materials into ~45-75 shared materials.

Usage:
    blender --background Qishan-Campus.blend --python scripts/export_campus.py -- --out-dir public/models
"""

from __future__ import annotations

import json
import math
import os
import sys
from datetime import datetime, timezone

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

DEFAULT_OUT_DIR = r"C:\Users\Cai\Desktop\boom-fzu\public\models"


def log(msg: str) -> None:
    print(msg, flush=True)


ZONE_DEFS = [
    {
        "id": "center",
        "name": "中轴核心区",
        "subtitle": "图书馆 · 卧龙桥 · 晋江楼 · 行政北楼",
        "glb": "zone_center.glb",
        "spawn": [20.0, 132.0, 395.0, 0.04],
        "focus": [0.0, 18.0, 20.0],
    },
    {
        "id": "academic",
        "name": "教学科研区",
        "subtitle": "东区教学楼 · 中楼西区 · 邵武楼 · 北部学院",
        "glb": "zone_academic.glb",
        "spawn": [265.0, 138.0, 205.0, 0.06],
        "focus": [220.0, 16.0, -135.0],
    },
    {
        "id": "west_lake",
        "name": "湖畔文体区",
        "subtitle": "福友阁 · 行政南楼 · 宏晖馆 · 风雨操场 · 素拓 · 科技园",
        "glb": "zone_west_lake.glb",
        "spawn": [-485.0, 142.0, 300.0, 0.05],
        "focus": [-520.0, 16.0, -140.0],
    },
    {
        "id": "dorms",
        "name": "生活公寓区",
        "subtitle": "生活一/二/三区 · 西区食堂 · 研究生公寓",
        "glb": "zone_dorms.glb",
        "spawn": [-215.0, 142.0, -520.0, 0.08],
        "focus": [-255.0, 16.0, -780.0],
    },
]

LANDMARK_DEFS = [
    {"id": "library", "zoneId": "center", "name": "旗山图书馆", "category": "core", "hp": 260, "score": 1500},
    {"id": "jinjiang", "zoneId": "center", "name": "晋江楼", "category": "landmark", "hp": 220, "score": 1200},
    {"id": "admin_north", "zoneId": "center", "name": "行政北楼", "category": "core", "hp": 180, "score": 950},
    {"id": "east_gate_wolong", "zoneId": "center", "name": "东门与卧龙桥", "category": "landmark", "hp": 150, "score": 900},
    {"id": "east_teaching", "zoneId": "academic", "name": "东区教学楼群", "category": "academic", "hp": 200, "score": 1000},
    {"id": "mid_west_teaching", "zoneId": "academic", "name": "中楼与西区教学楼", "category": "academic", "hp": 200, "score": 1000},
    {"id": "shaowu", "zoneId": "academic", "name": "邵武楼（综合实验楼）", "category": "academic", "hp": 200, "score": 1100},
    {"id": "north_colleges", "zoneId": "academic", "name": "北部学院与建筑学院", "category": "academic", "hp": 220, "score": 1100},
    {"id": "fuyou", "zoneId": "west_lake", "name": "福友阁", "category": "landmark", "hp": 140, "score": 1000},
    {"id": "admin_south", "zoneId": "west_lake", "name": "行政南楼", "category": "core", "hp": 180, "score": 950},
    {"id": "honghui", "zoneId": "west_lake", "name": "宏晖文体综合馆", "category": "sports", "hp": 220, "score": 1200},
    {"id": "sports_center", "zoneId": "west_lake", "name": "风雨操场与田径场", "category": "sports", "hp": 180, "score": 900},
    {"id": "sutuo", "zoneId": "west_lake", "name": "大学生素质拓展中心", "category": "landmark", "hp": 160, "score": 850},
    {"id": "science_park", "zoneId": "west_lake", "name": "国家大学科技园", "category": "landmark", "hp": 220, "score": 1100},
    {"id": "dorm_zone1", "zoneId": "dorms", "name": "生活一区与食堂", "category": "dorm", "hp": 200, "score": 950},
    {"id": "dorm_zone2_3", "zoneId": "dorms", "name": "生活二三区与西区食堂", "category": "dorm", "hp": 220, "score": 1000},
    {"id": "grad_dorms", "zoneId": "dorms", "name": "研究生公寓与生活西区", "category": "dorm", "hp": 220, "score": 1050},
]

EXCLUDE_COLLECTIONS = [
    "03b  采光顶",
    "06  校园生活",
    "06b  馆侧停车区",
    "06c  课间",
    "07  冠层",
    "07b  花坛",
    "07c  湖畔",
    "07f  入口与书屋",
    "07g  岸线",
    "08c4  荷塘",
    "45  林下与坪缘",
    "45  接岸步道",
    "45  一田旁",
    "45  居住庭院",
    "46  城区",
    "46  大学城 | 林网",
    "46  大学城南",
    "46  东门外",
    "46  东门与住区",
    "46  旗山与校内山林",
    "46  院落与运动区",
    "47  东门外",
    "47  大学城与旗山",
    "47  校内 • 林缘",
    "47  街巷和小区",
    "47  林水界面",
    "47  低层街区",
    "47  街屋与支巷",
    "47  道路远端",
    "48  庭院",
    "48  公寓庭院",
    "48  一田 | 林荫",
    "48  课间",
    "48  水边 | 一田北弯",
    "48  主路 | 绿篱",
    "48  学生大道 | 骑行",
    "49  宿舍庭院",
    "49  运动场 | 课余",
    "49  景观大道 | 花钵",
    "49  水际 | 完整湖岸",
    "49  福友阁 | 木格",
    "49  福友阁 | 荷带",
    "49  福友阁 | 檐瓦",
    "49  福友阁 | 近岸",
    "49  林下",
    "49  迎宾",
    "49  晋江楼 | 露台和机电层",
    "49  西区食堂",
    "50  初夏",
    "50  山前地块",
    "50  庭院",
    "50  西界",
    "50  阁后",
    "50  城镇",
    "50  溪源江",
    "50  西南水道",
    "50  大学城 | 闽江沿线交通",
    "50.3  学生大道 | 栾树",
    "50.3  学生大道 | 路侧",
    "50.3  学生大道 | 阳光",
    "50.3  学生大道 | 楼前绿带",
    "51  航拍 | 林隙",
    "51  地被",
    "51  西区食堂",
    "52  水际",
    "52  学生公寓",
    "52  西区食堂",
    "523  西北校界",
    "525  中楼前庭",
    "527  晋江楼",
    "529  福友阁 | 临水荷丛",
    "529  福友阁 | 木构",
    "529  荷塘",
    "529  塘畔",
    "529  福友阁 | 檐瓦",
    "529  福友阁 | 近岸",
    "530  图书馆 | 湖湾",
    "场地细化",
    "航拍近景",
    "教学区近景",
    "建筑实拍核对",
    "研究生公寓 | 窗廊",
    "福友阁 | 背坡",
    "生活三区 | 牡丹",
    "邵武周边 | 院路与树带",
    "体育区与校内山地",
    "12c  景观大道 | Open book",
    "16b  青春广场",
    "45  宏晖 • 附楼与广场",
    "49  街巷",
    "51  宿舍与教学",
]

MICRO_PROP_KEYWORDS = [
    "绿化",
    "晾晒与设备",
    "院门 • 进出",
    "短停",
    "植被",
    "林梢",
    "樟树",
    "乔木",
    "灌木",
    "植篱",
    "结缕草",
    "荷叶",
    "荷花",
    "芦苇",
    "鸢尾",
    "芦草",
    "苏铁",
    "盆景",
    "矮篱",
    "香樟",
    "树列",
    "芒草",
    "疏丛",
    "枯叶",
    "树荫",
    "饭点",
    "步行",
    "夏荷",
    "残梗",
    "混植",
    "筒瓦",
    "瓦唇",
    "外机",
    "空调",
    "管线",
    "落水",
    "泛水",
    "阳台竖梃",
    "窗间构造",
    "窗扇与幕墙节点",
    "进出",
    "课间",
    "机位",
    "题字",
    "题名",
    "瓦垄",
    "树",
    "草",
    "花",
    "tree",
    "student",
    "bike",
    "car",
    "bench",
    "lamp",
    "mesh.002",
    "Plane.00",
    "Cube.03",
    "单车",
    "两轮车",
    "栏杆",
    "排水",
]

FOLIAGE_SAMPLE_COLS = [
    "07  冠层",
    "46  院落与运动区",
    "47  校内 • 林缘",
    "48  一田 | 林荫",
    "49  林下",
    "50  初夏",
    "50.3  学生大道 | 栾树",
    "523  西北校界",
    "体育区与校内山地",
    "场地细化",
]

EXACT_WATER_MAT_NAMES = ["旗山湖", "荷塘", "水529", "水系"]


def parse_out_dir() -> str:
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1 :]
        if "--out-dir" in args:
            idx = args.index("--out-dir")
            if idx + 1 < len(args):
                return os.path.abspath(args[idx + 1])
    return DEFAULT_OUT_DIR


def world_bbox(obj: bpy.types.Object) -> tuple[Vector, Vector] | None:
    if not obj.bound_box:
        return None
    mw = obj.matrix_world
    pts = [mw @ Vector(corner) for corner in obj.bound_box]
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    return Vector((min(xs), min(ys), min(zs))), Vector((max(xs), max(ys), max(zs)))


def blender_to_three(v: Vector) -> list[float]:
    return [round(float(v.x), 2), round(float(v.z), 2), round(float(-v.y), 2)]


def build_excluded_collections(layer_col: bpy.types.LayerCollection, out: set[str]) -> None:
    if layer_col.exclude or layer_col.hide_viewport or layer_col.collection.hide_render:
        out.add(layer_col.collection.name)
    for ch in layer_col.children:
        build_excluded_collections(ch, out)


def is_excluded_collection(cols: list[str]) -> bool:
    for c in cols:
        for kw in EXCLUDE_COLLECTIONS:
            if kw in c:
                return True
    return False


def is_micro_prop_or_foliage(obj: bpy.types.Object, bb: tuple[Vector, Vector] | None) -> bool:
    name_combo = f"{obj.name} {obj.data.name if obj.data else ''}"
    lower = name_combo.lower()
    for kw in MICRO_PROP_KEYWORDS:
        if kw.lower() in lower:
            if kw == "花" and any(s in name_combo for s in ["花岗", "花格", "花池", "花窗", "花架", "花纹"]):
                continue
            if kw == "树" and "树池" in name_combo:
                continue
            if kw == "草" and any(s in name_combo for s in ["草甸", "草地", "草坪", "草坡"]):
                continue
            if kw == "栏杆" and "桥" in name_combo:
                continue
            if kw == "排水" and "屋面" in name_combo:
                continue
            return True
    if bb is not None and obj.data is not None:
        polys = len(obj.data.polygons)
        dx = bb[1].x - bb[0].x
        dy = bb[1].y - bb[0].y
        dz = bb[1].z - bb[0].z
        if polys > 3000 and max(dx, dy, dz) < 12.0:
            return True
        if polys > 16000 and max(dx, dy) < 28.0:
            return True
    return False


def classify_landmark(cols: list[str], center: Vector) -> str | None:
    def col_has(*subs: str) -> bool:
        return any(any(s in c for s in subs) for c in cols)

    if col_has(
        "01  馆舍",
        "01a",
        "01b",
        "02  塔楼",
        "03  中庭",
        "03a",
        "03c",
        "03d",
        "45  屋面排水",
        "45  桥侧复核",
        "524  图书馆",
        "530  图书馆 | 福万两侧入口",
    ):
        return "library"
    if col_has("晋江楼"):
        return "jinjiang"
    if col_has("东侧弧形连院", "东三穿堂", "45  教学楼"):
        return "east_teaching"
    if col_has("45  中楼", "西楼与中庭", "52  教学弧"):
        return "mid_west_teaching"
    if col_has("邵武楼", "邵武周边 | 实验楼"):
        return "shaowu"
    if col_has("08  北部学院", "建筑与城乡规划学院", "48  学院", "49  学院", "49  院系"):
        return "north_colleges"
    if col_has("08  山北行政楼"):
        return "admin_north"
    if col_has("08  山南行政楼"):
        return "admin_south"
    if col_has("48  行北与行南"):
        return "admin_north" if center.y < -100.0 else "admin_south"
    if col_has(
        "08c1",
        "08c2",
        "08c3",
        "49  福友阁 | 水际",
        "51  福友阁",
        "528b",
        "528c",
        "528d",
    ):
        return "fuyou"
    if col_has("45  宏晖", "49  体育馆"):
        return "honghui"
    if col_has("风雨操场", "第一田径场", "第二田径场", "48  田径场", "室外球场", "49  运动区"):
        return "sports_center"
    if col_has("素拓中心", "致知湖"):
        return "sutuo"
    if col_has("国家大学科技园"):
        return "science_park"
    if col_has("49  生活一区", "16a  生活一区", "52  生活一区", "生活一区 |", "一区 |"):
        return "dorm_zone1"
    if col_has("48  生活二区", "48  生活三区", "沿湖食堂", "生活二区 •", "生活三区 •"):
        return "dorm_zone2_3"
    if col_has(
        "研究生公寓",
        "08  生活西区",
        "08  生活配套",
        "45  生活区",
        "49  生活西区 | 宿舍",
        "生活西区 •",
    ):
        return "grad_dorms"
    if col_has(
        "12a  东门",
        "12b  福州大学",
        "12d  门亭",
        "05  卧龙桥",
        "530  卧龙桥",
        "524  旗台",
        "48  东门",
    ):
        return "east_gate_wolong"
    return None


def classify_terrain_group(obj: bpy.types.Object, cols: list[str]) -> str | None:
    if any("50  闽江与旗山 | Terrain" in c for c in cols):
        if "旗山 • 闽江盆地与山脊" in obj.name:
            return "mountains"
        return None
    if "水系 • 总图" in obj.name:
        return "water"
    if "校内山地" in obj.name or any("50  旗山 | 实地高差" in c for c in cols):
        return "hills"
    if any(
        any(k in c for k in ["46  大学城 • 路廊", "48  体育区 | 步道", "50  生活区 | 林荫道", "50.3  学府路", "50.3  学生大道 | 分车带", "52  北部院落", "校道 | 接坡"])
        for c in cols
    ):
        return "roads"
    if any("04  校园 | Landscape" in c for c in cols):
        return "campus_ground"
    return None


_IMAGE_COLOR_CACHE: dict[str, list[float]] = {}


def sample_image_avg_color(img: bpy.types.Image | None) -> list[float] | None:
    if img is None:
        return None
    if img.name in _IMAGE_COLOR_CACHE:
        return _IMAGE_COLOR_CACHE[img.name]
    try:
        w, h = img.size[0], img.size[1]
        if w <= 0 or h <= 0:
            return None
        total_px = w * h
        buf = np.empty(total_px * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        step = max(1, total_px // 512)
        arr = buf.reshape(-1, 4)[::step]
        mask = arr[:, 3] >= 0.15
        valid = arr[mask] if np.any(mask) else arr
        mean = valid[:, :3].mean(axis=0)
        # Convert sRGB-encoded diffuse image pixels to linear RGB for Principled BSDF Base Color
        cs_name = getattr(getattr(img, "colorspace_settings", None), "name", "sRGB")
        if cs_name == "sRGB":
            rgb = np.clip(mean, 0.0, 1.0) ** 2.2
        else:
            rgb = np.clip(mean, 0.0, 1.0)
        col = [float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0]
        _IMAGE_COLOR_CACHE[img.name] = col
        return col
    except Exception:
        return None


def lerp_color(a: list[float], b: list[float], t: float) -> list[float]:
    t = max(0.0, min(1.0, float(t)))
    return [a[i] * (1.0 - t) + b[i] * t for i in range(4)]


def eval_scalar(sock, default: float = 0.5, depth: int = 0) -> float:
    if sock is None or depth > 8:
        return default
    if not sock.is_linked:
        try:
            v = sock.default_value
            return float(v[0]) if hasattr(v, "__len__") else float(v)
        except Exception:
            return default
    node = sock.links[0].from_node
    t = node.bl_idname
    if t == "ShaderNodeMapRange":
        val = eval_scalar(node.inputs.get("Value"), 0.5, depth + 1)
        fmin = float(node.inputs["From Min"].default_value)
        fmax = float(node.inputs["From Max"].default_value)
        tmin = float(node.inputs["To Min"].default_value)
        tmax = float(node.inputs["To Max"].default_value)
        if abs(fmax - fmin) < 1e-6:
            return tmin
        r = max(0.0, min(1.0, (val - fmin) / (fmax - fmin)))
        return tmin + r * (tmax - tmin)
    if t == "ShaderNodeValToRGB":
        c = node.color_ramp.evaluate(0.5)
        return float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
    if t == "ShaderNodeMath":
        a = eval_scalar(node.inputs[0], 0.5, depth + 1)
        b = eval_scalar(node.inputs[1], 0.5, depth + 1) if len(node.inputs) > 1 else 0.0
        if node.operation == "MULTIPLY":
            return max(0.0, min(1.0, a * b))
        if node.operation == "ADD":
            return max(0.0, min(1.0, a + b))
        return a
    return default


def eval_color(sock, depth: int = 0) -> list[float]:
    if sock is None or depth > 10:
        return [0.58, 0.55, 0.51, 1.0]
    if not sock.is_linked:
        try:
            dv = sock.default_value
            if hasattr(dv, "__len__"):
                vals = list(dv)
                if len(vals) == 3:
                    return [float(vals[0]), float(vals[1]), float(vals[2]), 1.0]
                if len(vals) >= 4:
                    return [float(vals[0]), float(vals[1]), float(vals[2]), float(vals[3])]
            v = float(dv)
            return [v, v, v, 1.0]
        except Exception:
            return [0.58, 0.55, 0.51, 1.0]

    node = sock.links[0].from_node
    t = node.bl_idname
    if t == "ShaderNodeRGB":
        c = node.outputs[0].default_value
        return [float(c[0]), float(c[1]), float(c[2]), 1.0]
    if t == "ShaderNodeTexImage":
        col = sample_image_avg_color(node.image)
        return col if col is not None else [0.58, 0.55, 0.51, 1.0]
    if t == "ShaderNodeValToRGB":
        c = node.color_ramp.evaluate(0.5)
        return [float(c[0]), float(c[1]), float(c[2]), 1.0]
    if t == "ShaderNodeMixRGB":
        fac = eval_scalar(node.inputs[0], 0.5, depth + 1)
        return lerp_color(eval_color(node.inputs[1], depth + 1), eval_color(node.inputs[2], depth + 1), fac)
    if t == "ShaderNodeMix" and getattr(node, "data_type", "") == "RGBA":
        fac = eval_scalar(node.inputs[0], 0.5, depth + 1)
        c1 = eval_color(node.inputs[6], depth + 1) if len(node.inputs) > 6 else [0.58, 0.55, 0.51, 1.0]
        c2 = eval_color(node.inputs[7], depth + 1) if len(node.inputs) > 7 else [0.58, 0.55, 0.51, 1.0]
        return lerp_color(c1, c2, fac)
    if t == "ShaderNodeTexBrick":
        c1 = eval_color(node.inputs.get("Color1"), depth + 1)
        c2 = eval_color(node.inputs.get("Color2"), depth + 1)
        cm = eval_color(node.inputs.get("Mortar"), depth + 1)
        return [
            0.45 * c1[0] + 0.45 * c2[0] + 0.10 * cm[0],
            0.45 * c1[1] + 0.45 * c2[1] + 0.10 * cm[1],
            0.45 * c1[2] + 0.45 * c2[2] + 0.10 * cm[2],
            1.0,
        ]
    if t == "ShaderNodeAmbientOcclusion":
        return eval_color(node.inputs.get("Color"), depth + 1)
    if t == "ShaderNodeHueSaturation":
        c = eval_color(node.inputs.get("Color"), depth + 1)
        val = eval_scalar(node.inputs.get("Value"), 1.0, depth + 1)
        return [max(0.0, min(1.0, c[i] * val)) for i in range(3)] + [1.0]
    if t == "ShaderNodeBrightContrast":
        c = eval_color(node.inputs.get("Color"), depth + 1)
        br = eval_scalar(node.inputs.get("Bright"), 0.0, depth + 1)
        return [max(0.0, min(1.0, c[i] + br)) for i in range(3)] + [1.0]
    if t == "ShaderNodeGamma":
        c = eval_color(node.inputs.get("Color"), depth + 1)
        gm = max(0.3, min(3.0, eval_scalar(node.inputs.get("Gamma"), 1.0, depth + 1)))
        return [max(0.0, min(1.0, pow(max(0.0, c[i]), gm))) for i in range(3)] + [1.0]
    if t == "ShaderNodeTexNoise":
        return [0.52, 0.50, 0.46, 1.0]
    for inp in node.inputs:
        if inp.is_linked and inp.type in ("RGBA", "VALUE", "VECTOR"):
            return eval_color(inp, depth + 1)
    return [0.58, 0.55, 0.51, 1.0]


def find_image_node_by_name(sock, target_sub: str, depth: int = 0) -> bpy.types.Node | None:
    if sock is None or not sock.is_linked or depth > 8:
        return None
    node = sock.links[0].from_node
    if node.bl_idname == "ShaderNodeTexImage" and node.image and target_sub in node.image.name:
        return node
    for inp in node.inputs:
        if inp.is_linked:
            found = find_image_node_by_name(inp, target_sub, depth + 1)
            if found is not None:
                return found
    return None


def classify_semantic_material(mat_name: str, is_water_mat: bool) -> tuple[list[float], float, float, float] | None:
    """Return (linear RGBA, roughness, metallic, alpha) strictly scoped to prevent misclassifying buildings."""
    nl = mat_name.lower()
    if is_water_mat or any(k in mat_name for k in EXACT_WATER_MAT_NAMES):
        return ([0.038, 0.195, 0.265, 1.0], 0.14, 0.05, 1.0)
    if any(k in mat_name for k in ["闽江盆地", "山脊"]) or "terrain" in nl:
        return ([0.11, 0.21, 0.095, 1.0], 0.94, 0.0, 1.0)
    if any(k in mat_name for k in ["草甸", "草地", "草坪", "蕨丛", "绿带", "陆地", "复绿", "草坡"]):
        return ([0.18, 0.31, 0.085, 1.0], 0.94, 0.0, 1.0)
    if any(k in mat_name for k in ["校道", "机动车道", "沥青", "柏油", "车行", "停车"]):
        return ([0.09, 0.105, 0.115, 1.0], 0.88, 0.0, 1.0)
    if any(k in mat_name for k in ["跑道", "田径", "广场红带"]):
        return ([0.38, 0.10, 0.075, 1.0], 0.78, 0.0, 1.0)
    if any(k in mat_name for k in ["玻璃", "幕墙"]) or "glass" in nl or "curtain" in nl:
        # Deep glossy architectural glass matching upstream renders (reflects sky_qishan.hdr crisply)
        return ([0.015, 0.024, 0.036, 1.0], 0.08, 0.14, 1.0)
    if any(k in mat_name for k in ["花岗岩", "广场", "步道", "日晷石面", "石材腰线", "混凝土", "水泥", "台阶"]):
        return ([0.40, 0.39, 0.34, 1.0], 0.84, 0.0, 1.0)
    if "瓦" in mat_name:
        if "蓝" in mat_name:
            return ([0.08, 0.16, 0.30, 1.0], 0.48, 0.05, 1.0)
        return ([0.32, 0.14, 0.09, 1.0], 0.72, 0.0, 1.0)
    return None


def simplify_and_deduplicate_materials(surviving_objs: list[bpy.types.Object], water_obj_names: set[str]) -> None:
    used_mats: set[bpy.types.Material] = set()
    water_mats: set[bpy.types.Material] = set()
    for obj in surviving_objs:
        if obj.type == "MESH":
            is_w = obj.name in water_obj_names
            for slot in obj.material_slots:
                if slot.material is not None:
                    used_mats.add(slot.material)
                    if is_w:
                        water_mats.add(slot.material)

    log(f"[export] Calibrating {len(used_mats)} surviving materials (water mats: {len(water_mats)})...")

    land_img = bpy.data.images.get("land50.png")
    if land_img is not None:
        try:
            land_img.scale(1024, 1024)
            land_img.pack()
            log("[export] Resized land50.png to 1024x1024")
        except Exception as exc:
            log(f"[export] Warning resizing land50.png: {exc}")

    canonical_map: dict[tuple, bpy.types.Material] = {}
    remap: dict[bpy.types.Material, bpy.types.Material] = {}

    for mat in used_mats:
        nt = getattr(mat, "node_tree", None)
        if nt is None:
            continue
        bsdf = None
        out_node = None
        for n in nt.nodes:
            if n.bl_idname == "ShaderNodeBsdfPrincipled" and bsdf is None:
                bsdf = n
            elif n.bl_idname == "ShaderNodeOutputMaterial" and out_node is None:
                out_node = n
        if bsdf is None:
            continue

        base_sock = bsdf.inputs.get("Base Color")
        rough_sock = bsdf.inputs.get("Roughness")
        metal_sock = bsdf.inputs.get("Metallic")
        alpha_sock = bsdf.inputs.get("Alpha")
        normal_sock = bsdf.inputs.get("Normal")

        land_node = find_image_node_by_name(base_sock, "land50.png") if base_sock else None
        semantic = classify_semantic_material(mat.name, mat in water_mats)

        if semantic is not None:
            avg_col, rough_val, metal_val, alpha_val = semantic
        else:
            avg_col = eval_color(base_sock) if base_sock else [0.58, 0.55, 0.51, 1.0]
            lum = 0.2126 * avg_col[0] + 0.7152 * avg_col[1] + 0.0722 * avg_col[2]
            if lum < 0.05 and not any(k in mat.name for k in ["黑", "沥青", "影"]):
                avg_col = [0.16, 0.16, 0.18, 1.0]
            is_metal = any(k in mat.name for k in ["金属", "铝", "钢"]) or "metal" in mat.name.lower()
            rough_val = 0.38 if is_metal else max(0.38, min(0.92, eval_scalar(rough_sock, 0.74)))
            metal_val = 0.32 if is_metal else max(0.0, min(0.22, eval_scalar(metal_sock, 0.0)))
            alpha_val = 1.0

        # Clear all procedural links
        for inp in [base_sock, rough_sock, metal_sock, alpha_sock, normal_sock]:
            if inp is not None:
                for lk in list(inp.links):
                    nt.links.remove(lk)
        for extra_name in ["Specular IOR Level", "Coat Weight", "Emission Color", "Transmission Weight", "Subsurface Weight"]:
            inp = bsdf.inputs.get(extra_name)
            if inp is not None:
                for lk in list(inp.links):
                    nt.links.remove(lk)

        is_textured = land_node is not None and base_sock is not None and mat not in water_mats
        if is_textured:
            nt.links.new(land_node.outputs["Color"], base_sock)
        elif base_sock is not None:
            base_sock.default_value = (
                max(0.0, min(1.0, avg_col[0])),
                max(0.0, min(1.0, avg_col[1])),
                max(0.0, min(1.0, avg_col[2])),
                1.0,
            )

        if rough_sock is not None:
            rough_sock.default_value = rough_val
        if metal_sock is not None:
            metal_sock.default_value = metal_val
        if alpha_sock is not None:
            alpha_sock.default_value = alpha_val

        if out_node is not None:
            surf = out_node.inputs.get("Surface")
            if surf is not None:
                for lk in list(surf.links):
                    nt.links.remove(lk)
                nt.links.new(bsdf.outputs["BSDF"], surf)

        if not is_textured:
            # Stronger 12-step quantization collapses 700+ materials into ~45-75 shared palette mats
            key = (
                round(avg_col[0] * 12) / 12,
                round(avg_col[1] * 12) / 12,
                round(avg_col[2] * 12) / 12,
                round(rough_val * 5) / 5,
                round(metal_val * 5) / 5,
            )
            if key in canonical_map:
                remap[mat] = canonical_map[key]
            else:
                canonical_map[key] = mat

    remapped_slots = 0
    for obj in surviving_objs:
        if obj.type != "MESH" or obj.data is None:
            continue
        for slot in obj.material_slots:
            if slot.material in remap:
                slot.material = remap[slot.material]
                remapped_slots += 1
    log(f"[export] Deduplicated {len(used_mats)} -> {len(canonical_map)} palette materials (+ textured), remapped {remapped_slots} slots.")


def crop_terrain_mesh(obj: bpy.types.Object, limit: float = 3400.0) -> None:
    if obj.type != "MESH" or obj.data is None:
        return
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    mw = obj.matrix_world
    to_del = [v for v in bm.verts if abs((mw @ v.co).x) > limit or abs((mw @ v.co).y) > limit]
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="VERTS")
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()


def decimate_terrain_only(obj: bpy.types.Object, target_polys: int) -> None:
    if obj.type != "MESH" or obj.data is None:
        return
    polys = len(obj.data.polygons)
    if polys <= target_polys or polys == 0:
        return
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    mod = obj.modifiers.new(name="TerrainDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.03, min(0.95, target_polys / float(polys)))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception as exc:
        log(f"[export] Warning terrain decimate failed on {obj.name}: {exc}")
        if mod.name in obj.modifiers:
            obj.modifiers.remove(mod)


def gentle_planar_cleanup(obj: bpy.types.Object) -> None:
    if obj.type != "MESH" or obj.data is None:
        return
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    try:
        if len(obj.data.polygons) > 25000:
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            bmesh.ops.dissolve_limit(
                bm,
                angle_limit=math.radians(0.8),
                use_dissolve_boundaries=False,
                verts=list(bm.verts),
                edges=list(bm.edges),
                delimit={"NORMAL", "MATERIAL", "SEAM", "SHARP", "UV"},
            )
            bm.to_mesh(obj.data)
            bm.free()
        obj.data.validate(verbose=False)
        obj.data.update()
    except Exception as exc:
        log(f"[export] Warning cleanup skipped on {obj.name}: {exc}")


def remove_outlier_objects(objs: list[bpy.types.Object], max_dist: float = 420.0) -> list[bpy.types.Object]:
    """Filter extreme outlier sub-objects far from a landmark's median center."""
    if len(objs) <= 3:
        return objs
    centers = []
    for o in objs:
        bb = world_bbox(o)
        c = (bb[0] + bb[1]) * 0.5 if bb else o.location.copy()
        centers.append((o, c))
    xs = sorted(c.x for _, c in centers)
    ys = sorted(c.y for _, c in centers)
    mx = xs[len(xs) // 2]
    my = ys[len(ys) // 2]
    kept = [o for o, c in centers if math.hypot(c.x - mx, c.y - my) <= max_dist]
    return kept if kept else objs


def count_tris(obj: bpy.types.Object) -> int:
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def join_objects(objs: list[bpy.types.Object], name: str) -> bpy.types.Object | None:
    valid = [o for o in objs if o.name in bpy.data.objects and o.type == "MESH" and o.data is not None]
    if not valid:
        return None
    for o in valid:
        if o.data.users > 1:
            o.data = o.data.copy()
        # Preserve structural modifiers (MIRROR/ARRAY/SOLIDIFY/BOOLEAN); remove heavy cosmetic ones
        for m in list(o.modifiers):
            if m.type in ("BEVEL", "SUBSURF", "NODES", "PARTICLE_SYSTEM"):
                o.modifiers.remove(m)
            elif m.type in ("MIRROR", "ARRAY", "SOLIDIFY", "BOOLEAN"):
                bpy.ops.object.select_all(action="DESELECT")
                o.hide_set(False)
                o.hide_viewport = False
                o.select_set(True)
                bpy.context.view_layer.objects.active = o
                try:
                    bpy.ops.object.modifier_apply(modifier=m.name)
                except Exception:
                    if m.name in o.modifiers:
                        o.modifiers.remove(m)
            else:
                o.modifiers.remove(m)

    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        o.hide_set(False)
        o.hide_viewport = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    if len(valid) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    try:
        bpy.ops.object.material_slot_remove_unused()
    except Exception:
        pass
    return joined


def set_origin_bottom_center(obj: bpy.types.Object) -> tuple[Vector, Vector]:
    bb = world_bbox(obj)
    if bb is None:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    bmin, bmax = bb
    pivot = Vector(((bmin.x + bmax.x) * 0.5, (bmin.y + bmax.y) * 0.5, bmin.z))
    offset_local = pivot - obj.location
    obj.data.transform(Matrix.Translation(-offset_local))
    obj.data.update()
    obj.location = pivot
    bpy.context.view_layer.update()
    return bmin, bmax


def export_glb(objs: list[bpy.types.Object], filepath: str) -> int:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=72,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_cameras=False,
        export_lights=False,
        export_tangents=False,
    )
    return os.path.getsize(filepath)


def main() -> None:
    out_dir = parse_out_dir()
    os.makedirs(out_dir, exist_ok=True)
    log(f"[export] Output dir: {out_dir}")

    for old_name in ["campus_base.glb", "campus_landmarks.glb"]:
        old_p = os.path.join(out_dir, old_name)
        if os.path.exists(old_p):
            os.remove(old_p)

    excluded_cols: set[str] = set()
    build_excluded_collections(bpy.context.view_layer.layer_collection, excluded_cols)

    obj_to_cols: dict[str, list[str]] = {}
    for col in bpy.data.collections:
        for obj in col.objects:
            obj_to_cols.setdefault(obj.name, []).append(col.name)

    all_objs = list(bpy.data.objects)
    log(f"[export] Total objects in blend: {len(all_objs)}")

    to_remove: set[bpy.types.Object] = set()
    water_obj_names: set[str] = set()
    tree_grid: dict[tuple[int, int], list[float]] = {}
    landmark_buckets: dict[str, list[bpy.types.Object]] = {d["id"]: [] for d in LANDMARK_DEFS}
    terrain_buckets: dict[str, list[bpy.types.Object]] = {
        "mountains": [],
        "hills": [],
        "water": [],
        "roads": [],
        "campus_ground": [],
    }

    for obj in all_objs:
        if obj.type != "MESH" or obj.data is None or obj.name.startswith("GN •"):
            to_remove.add(obj)
            continue
        cols = obj_to_cols.get(obj.name, [])
        if obj.hide_render or (cols and all(c in excluded_cols for c in cols)):
            to_remove.add(obj)
            continue

        bb = world_bbox(obj)

        # Sample representative trees before culling foliage collections
        if bb is not None and len(tree_grid) < 2400 and any(any(k in c for k in FOLIAGE_SAMPLE_COLS) for c in cols):
            cx = (bb[0].x + bb[1].x) * 0.5
            cy = (bb[0].y + bb[1].y) * 0.5
            h = bb[1].z - bb[0].z
            r = max(bb[1].x - bb[0].x, bb[1].y - bb[0].y) * 0.5
            if -1080.0 <= cx <= 680.0 and -540.0 <= cy <= 1160.0 and 4.0 <= h <= 24.0 and 1.8 <= r <= 14.0:
                cell = (int(cx // 11.0), int(cy // 11.0))
                if cell not in tree_grid:
                    tree_grid[cell] = [round(cx, 1), round(max(-1.0, min(6.0, bb[0].z)), 1), round(-cy, 1), round(r, 1), round(h, 1)]

        tg = classify_terrain_group(obj, cols)
        if tg is not None and not is_micro_prop_or_foliage(obj, bb):
            terrain_buckets[tg].append(obj)
            if tg == "water":
                water_obj_names.add(obj.name)
            continue

        if is_excluded_collection(cols) or is_micro_prop_or_foliage(obj, bb):
            to_remove.add(obj)
            continue

        center = (bb[0] + bb[1]) * 0.5 if bb else obj.location.copy()
        lm_id = classify_landmark(cols, center)
        if lm_id is not None:
            landmark_buckets[lm_id].append(obj)
            continue

        to_remove.add(obj)

    log(f"[export] Sampled {len(tree_grid)} campus trees. Batch-removing {len(to_remove)} unused objects...")
    bpy.data.batch_remove(to_remove)
    try:
        bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    except Exception:
        pass

    simplify_and_deduplicate_materials(list(bpy.data.objects), water_obj_names)

    # Build intact landmarks grouped by zone
    zone_objs: dict[str, list[bpy.types.Object]] = {z["id"]: [] for z in ZONE_DEFS}
    zone_tris: dict[str, int] = {z["id"]: 0 for z in ZONE_DEFS}
    manifest_landmarks: list[dict] = []

    for d in LANDMARK_DEFS:
        lid = d["id"]
        zid = d["zoneId"]
        raw_objs = [o for o in landmark_buckets[lid] if o.name in bpy.data.objects]
        objs = remove_outlier_objects(raw_objs, 420.0)
        if not objs:
            log(f"[export] WARNING: Landmark '{lid}' ({d['name']}) has 0 objects!")
            continue
        joined = join_objects(objs, f"LM_{lid}")
        if joined is None:
            continue
        raw_p = len(joined.data.polygons)
        gentle_planar_cleanup(joined)
        final_p = len(joined.data.polygons)
        final_t = count_tris(joined)
        bmin, bmax = set_origin_bottom_center(joined)

        zone_objs[zid].append(joined)
        zone_tris[zid] += final_t

        center_bl = (bmin + bmax) * 0.5
        size_bl = bmax - bmin
        manifest_landmarks.append({
            "id": lid,
            "zoneId": zid,
            "name": d["name"],
            "category": d["category"],
            "hp": d["hp"],
            "score": d["score"],
            "pivot": [round(float(joined.location.x), 2), round(float(joined.location.z), 2), round(float(-joined.location.y), 2)],
            "center": blender_to_three(center_bl),
            "size": [round(float(size_bl.x), 2), round(float(size_bl.z), 2), round(float(size_bl.y), 2)],
            "radius": round(float(max(size_bl.x, size_bl.y) * 0.5), 2),
            "polys": final_p,
            "tris": final_t,
            "rawPolys": raw_p,
        })
        log(f"[export] [{zid}] LM_{lid}: {len(objs)}/{len(raw_objs)} objs | {raw_p:,}p -> {final_t:,}t | size={[round(size_bl.x), round(size_bl.z), round(size_bl.y)]}")

    # Build clean terrain base
    terrain_objs: list[bpy.types.Object] = []
    terrain_tris = 0
    for tg, objs in terrain_buckets.items():
        live = [o for o in objs if o.name in bpy.data.objects]
        if not live:
            continue
        if tg == "mountains":
            for o in live:
                crop_terrain_mesh(o, 3400.0)
        joined = join_objects(live, f"BASE_{tg}")
        if joined is None:
            continue
        raw_p = len(joined.data.polygons)
        if tg == "mountains":
            decimate_terrain_only(joined, 10000)
        elif tg == "hills":
            decimate_terrain_only(joined, 10000)
        elif tg == "water":
            decimate_terrain_only(joined, 8000)
        else:
            joined.data.validate(verbose=False)
        final_t = count_tris(joined)
        terrain_tris += final_t
        terrain_objs.append(joined)
        log(f"[export] BASE_{tg}: {len(live)} objs | {raw_p:,}p -> {final_t:,}t")

    terrain_path = os.path.join(out_dir, "campus_terrain.glb")
    terrain_bytes = export_glb(terrain_objs, terrain_path)
    log(f"[export] campus_terrain.glb: {terrain_bytes / (1024 * 1024):.2f} MB ({terrain_tris:,} tris)")

    manifest_zones: list[dict] = []
    total_lm_bytes = 0
    total_lm_tris = 0
    for z in ZONE_DEFS:
        zid = z["id"]
        objs = zone_objs[zid]
        zpath = os.path.join(out_dir, z["glb"])
        zbytes = export_glb(objs, zpath) if objs else 0
        total_lm_bytes += zbytes
        total_lm_tris += zone_tris[zid]
        z_lms = [l for l in manifest_landmarks if l["zoneId"] == zid]
        sx, _, sz, _ = z["spawn"]
        if z_lms:
            min_x = min(min(l["center"][0] - l["size"][0] * 0.5 for l in z_lms) - 120.0, sx - 120.0)
            max_x = max(max(l["center"][0] + l["size"][0] * 0.5 for l in z_lms) + 120.0, sx + 120.0)
            min_z = min(min(l["center"][2] - l["size"][2] * 0.5 for l in z_lms) - 120.0, sz - 120.0)
            max_z = max(max(l["center"][2] + l["size"][2] * 0.5 for l in z_lms) + 120.0, sz + 120.0)
            max_h = max(l["center"][1] + l["size"][1] * 0.5 for l in z_lms)
        else:
            min_x, max_x, min_z, max_z, max_h = -1100.0, 700.0, -1100.0, 600.0, 100.0
        manifest_zones.append({
            "id": zid,
            "name": z["name"],
            "subtitle": z["subtitle"],
            "glb": z["glb"],
            "bytes": zbytes,
            "tris": zone_tris[zid],
            "landmarkCount": len(z_lms),
            "bounds": {
                "minX": round(min_x, 1),
                "maxX": round(max_x, 1),
                "minZ": round(min_z, 1),
                "maxZ": round(max_z, 1),
                "maxHeight": round(max_h, 1),
            },
            "spawn": z["spawn"],
            "focus": z["focus"],
        })
        log(f"[export] {z['glb']}: {zbytes / (1024 * 1024):.2f} MB ({zone_tris[zid]:,} tris, {len(z_lms)} landmarks)")

    all_min_x = min(z["bounds"]["minX"] for z in manifest_zones)
    all_max_x = max(z["bounds"]["maxX"] for z in manifest_zones)
    all_min_z = min(z["bounds"]["minZ"] for z in manifest_zones)
    all_max_z = max(z["bounds"]["maxZ"] for z in manifest_zones)
    all_max_h = max(z["bounds"]["maxHeight"] for z in manifest_zones)

    # Export downscaled Poly Haven sky.hdr from upstream blend for authentic clouds & IBL
    sky_hdr_name: str | None = None
    sky_img = bpy.data.images.get("sky.hdr")
    if sky_img is not None:
        try:
            sky_copy = sky_img.copy()
            sky_copy.name = "sky_qishan_export"
            if sky_copy.packed_file is not None:
                sky_copy.unpack(method="USE_ORIGINAL")
            sky_copy.scale(1024, 512)
            sky_out = os.path.join(out_dir, "sky_qishan.hdr")
            sky_copy.filepath_raw = sky_out
            sky_copy.file_format = "HDR"
            sky_copy.save()
            bpy.data.images.remove(sky_copy)
            if os.path.exists(sky_out) and os.path.getsize(sky_out) > 1024:
                sky_hdr_name = "sky_qishan.hdr"
                log(f"[export] Exported sky_qishan.hdr ({os.path.getsize(sky_out) / 1024:.0f} KB)")
        except Exception as exc:
            log(f"[export] Warning exporting sky.hdr: {exc}")

    manifest = {
        "source": {
            "name": "FZU-Campus-3D",
            "url": "https://github.com/LYFshota/FZU-Campus-3D",
            "blenderVersion": bpy.app.version_string,
            "exportedAt": datetime.now(timezone.utc).isoformat(),
        },
        "skyHdr": sky_hdr_name,
        "terrain": {
            "glb": "campus_terrain.glb",
            "bytes": terrain_bytes,
            "tris": terrain_tris,
        },
        "bounds": {
            "minX": round(all_min_x, 1),
            "maxX": round(all_max_x, 1),
            "minZ": round(all_min_z, 1),
            "maxZ": round(all_max_z, 1),
            "maxHeight": round(all_max_h, 1),
        },
        "zones": manifest_zones,
        "stats": {
            "landmarkCount": len(manifest_landmarks),
            "landmarkTris": total_lm_tris,
            "terrainTris": terrain_tris,
            "treeCount": len(tree_grid),
            "landmarksGlbBytes": total_lm_bytes,
            "terrainGlbBytes": terrain_bytes,
        },
        "landmarks": manifest_landmarks,
        "trees": list(tree_grid.values()),
    }

    manifest_path = os.path.join(out_dir, "campus_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))

    log(f"[export] Wrote {manifest_path}")
    log("[export] DONE!")


if __name__ == "__main__":
    main()

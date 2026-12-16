"""
生成 HMClash 应用图标：盾牌 + 闪电（Clash / 代理主题），蓝紫渐变。

图形由代码中的矢量路径（贝塞尔采样多边形）描述，按目标尺寸 2 倍超采样后
降采样为 PNG，避免依赖生图模型。修改下方路径与配色即可重绘。

用法：
    python -X utf8 scripts/generate-icon.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUTPUTS = [
    (ROOT / "AppScope" / "resources" / "base" / "media" / "app_icon.png", 1024),
    (ROOT / "entry" / "src" / "main" / "resources" / "base" / "media" / "icon.png", 1024),
    (ROOT / "entry" / "src" / "main" / "resources" / "base" / "media" / "startIcon.png", 480),
]
SUPERSAMPLE = 2


def bezier(p0, p1, p2, p3, steps=48):
    t = np.linspace(0.0, 1.0, steps)[:, None]
    a, b, c, d = map(np.array, (p0, p1, p2, p3))
    return (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t**2 * c + t**3 * d


# 盾牌：顶部圆润、底部收为尖角，覆盖画面 x∈[0.20,0.80]、y∈[0.18,0.84]
SHIELD_SEGMENTS = [
    ((0.50, 0.18), (0.66, 0.205), (0.75, 0.245), (0.80, 0.30)),
    ((0.80, 0.30), (0.80, 0.36), (0.80, 0.45), (0.80, 0.52)),
    ((0.80, 0.52), (0.80, 0.69), (0.68, 0.78), (0.50, 0.84)),
    ((0.50, 0.84), (0.32, 0.78), (0.20, 0.69), (0.20, 0.52)),
    ((0.20, 0.52), (0.20, 0.45), (0.20, 0.36), (0.20, 0.30)),
    ((0.20, 0.30), (0.25, 0.245), (0.34, 0.205), (0.50, 0.18)),
]
# 闪电：置于盾牌内部，上右下折再向左下
BOLT = np.array([
    (0.585, 0.32),
    (0.440, 0.53),
    (0.515, 0.53),
    (0.470, 0.70),
    (0.615, 0.45),
    (0.540, 0.45),
])


def shield_points(n):
    pts = np.vstack([bezier(*seg) for seg in SHIELD_SEGMENTS])
    return np.round(pts * n).astype(int)


def gradient(size, start, end, axis):
    n = size * SUPERSAMPLE
    x = np.linspace(0.0, 1.0, n)
    y = np.linspace(0.0, 1.0, n)
    xx, yy = np.meshgrid(x, y)
    t = np.clip(xx * 0.55 + yy * 0.45 if axis == "diagonal" else yy, 0.0, 1.0)[..., None]
    arr = np.array(start)[None, None, :] * (1 - t) + np.array(end)[None, None, :] * t
    return Image.fromarray(arr.astype(np.uint8))


def render(size):
    n = size * SUPERSAMPLE

    # 背景：深靛蓝到亮紫的斜向渐变，中心叠一层柔光
    canvas = gradient(size, (22, 12, 56), (96, 44, 200), "diagonal")
    glow = Image.new("L", (n, n), 0)
    cx, cy, radius = 0.5 * n, 0.42 * n, 0.50 * n
    ImageDraw.Draw(glow).ellipse(
        [cx - radius, cy - radius, cx + radius, cy + radius], fill=90
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius * 0.28))
    canvas.paste(Image.new("RGB", (n, n), (150, 110, 255)), (0, 0), glow)

    shield = shield_points(n)
    polygon = shield.tolist()

    # 盾牌投影，制造与背景的层次
    shadow = Image.new("L", (n, n), 0)
    ImageDraw.Draw(shadow).polygon(
        [(x, y + int(n * 0.014)) for x, y in polygon], fill=110
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(n * 0.018))
    canvas.paste(Image.new("RGB", (n, n), (8, 4, 26)), (0, 0), shadow)

    # 盾牌主体：自上而下的白到浅紫渐变 + 细亮边
    shield_mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(shield_mask).polygon(polygon, fill=255)
    canvas.paste(gradient(size, (255, 255, 255), (214, 198, 255), "vertical"), (0, 0), shield_mask)
    ImageDraw.Draw(canvas).line(
        polygon + [polygon[0]], fill=(236, 226, 255), width=max(2, n // 256), joint="curve"
    )

    # 闪电：深紫渐变，在白色盾牌上保持高对比
    bolt = np.round(BOLT * n).astype(int).tolist()
    bolt_mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(bolt_mask).polygon(bolt, fill=255)
    canvas.paste(gradient(size, (30, 12, 80), (82, 38, 178), "vertical"), (0, 0), bolt_mask)

    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def main():
    for path, size in OUTPUTS:
        image = render(size)
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, "PNG")
        print(f"[icon] {path.relative_to(ROOT)} {size}x{size}")


if __name__ == "__main__":
    main()

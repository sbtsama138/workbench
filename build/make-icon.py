"""生成工作台应用图标与界面徽标（开发期一次性资源生成，不属于应用功能）

源图：build/emblem-source.png（红底黄锤镰，455×398）
产物：
  - assets/emblem.png   512×512，界面左上角徽标用（必须随包，放 assets/）
  - build/icon.ico      16–256 多尺寸，窗口与 exe 图标用（build/ 不进产物）
  - build/icon-256.png  预览用

做法：按图案（黄色部分）实测边界取正方形，四周留 8% 边距再缩放。
这样换源图尺寸也不用手工调偏移，图案重心始终在正中。
"""

from PIL import Image

SOURCE = "build/emblem-source.png"
EMBLEM_OUT = "assets/emblem.png"
ICO_OUT = "build/icon.ico"
PNG_OUT = "build/icon-256.png"

SIZE = 512
MARGIN = 0.08  # 图案外留白占正方形边长的比例


def is_emblem(pixel):
    r, g, b = pixel[:3]
    return r > 180 and g > 180 and b < 120


def emblem_box(img):
    """图案（黄色）的包围盒；找不到就退回整图"""
    w, h = img.size
    xs = []
    ys = []
    step = max(1, min(w, h) // 300)
    px = img.load()
    for y in range(0, h, step):
        for x in range(0, w, step):
            if is_emblem(px[x, y]):
                xs.append(x)
                ys.append(y)
    if not xs:
        return (0, 0, w, h)
    return (min(xs), min(ys), max(xs) + 1, max(ys) + 1)


def build():
    src = Image.open(SOURCE).convert("RGB")
    left, top, right, bottom = emblem_box(src)
    side = max(right - left, bottom - top) / (1 - MARGIN * 2)
    cx = (left + right) / 2
    cy = (top + bottom) / 2

    # 裁剪框允许超出原图：超出部分用底色补，保证图案始终居中且不被裁到
    bg = src.getpixel((2, 2))
    side_i = int(round(side))
    canvas = Image.new("RGB", (side_i, side_i), bg)
    box = (
        int(round(cx - side / 2)),
        int(round(cy - side / 2)),
        int(round(cx - side / 2)) + side_i,
        int(round(cy - side / 2)) + side_i,
    )
    canvas.paste(src.crop(box), (0, 0))

    square = canvas.resize((SIZE, SIZE), Image.LANCZOS)
    square.save(EMBLEM_OUT)
    square.resize((256, 256), Image.LANCZOS).save(PNG_OUT)
    square.save(
        ICO_OUT,
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("emblem + icon generated")


build()

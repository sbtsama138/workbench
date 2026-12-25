"""生成工作台应用图标（由 E2 主图标派生）

源图：icon-options/final/workbench-icon-e2.png（512×512 RGBA，暖米白圆角方砖 + 墨蓝 E2 记号；仅作设计存档）
产物：
  - build/icon.ico      多尺寸（16/24/32/48/64/128/256），窗口 / exe / 任务栏图标用，保留透明通道
  - build/icon-256.png  256×256 预览用（已被 .gitignore 忽略）

icon-options/ 被 scripts/pack.js 的 IGNORE 排除、不进产物；随包资源为
assets/app-icon.png（窗口托盘与侧栏徽标共用的主图标）与 assets/tray-orb.png（悬浮球）。
"""

from PIL import Image

SOURCE = "icon-options/final/workbench-icon-e2.png"
ICO_OUT = "build/icon.ico"
PNG_OUT = "build/icon-256.png"

SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def build():
    with Image.open(SOURCE) as im:
        src = im.convert("RGBA")
    if src.size != (512, 512):
        src = src.resize((512, 512), Image.LANCZOS)

    src.resize((256, 256), Image.LANCZOS).save(PNG_OUT)
    src.save(ICO_OUT, sizes=SIZES)
    print("icon.ico + icon-256.png generated from E2")


build()

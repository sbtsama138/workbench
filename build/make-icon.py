"""生成工作台应用图标（开发期一次性资源生成，不属于应用功能）"""

from PIL import Image, ImageDraw, ImageFont

SIZE = 256
TOP = (59, 130, 246)
BOTTOM = (29, 78, 216)

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

grad = Image.new("RGB", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / (SIZE - 1)
    color = tuple(int(a + (b - a) * t) for a, b in zip(TOP, BOTTOM))
    gd.line([(0, y), (SIZE, y)], fill=color)

mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, SIZE - 2, SIZE - 2], radius=58, fill=255)
img.paste(grad, (0, 0), mask)

draw = ImageDraw.Draw(img)
font = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", 148, index=0)
draw.text((SIZE / 2, SIZE / 2 - 4), "工", font=font, fill=(255, 255, 255, 255), anchor="mm")

img.save("build/icon-256.png")
img.save(
    "build/icon.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("icon generated")

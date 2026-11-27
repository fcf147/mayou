"""
生成码友图标。

设计：蓝色圆角方块 + 白色对话气泡 + 气泡内 < / > 代码符号 + 两个小圆点（对话双方）
      蓝色 = 科技/代码，气泡 = 交流（友），双点 = 对话双方

输出：
  build/icon.png        1024x1024
  build/icon.ico        多尺寸（16/24/32/48/64/128/256）
"""
import os
from PIL import Image, ImageDraw

SIZE = 1024
COLOR_A = (64, 140, 250)     # 亮蓝
COLOR_B = (26, 74, 200)      # 深蓝
WHITE = (255, 255, 255)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_base(size):
    """圆角方块 + 对角渐变。"""
    grad = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    gd = grad.load()
    for y in range(size):
        for x in range(size):
            t = min(1.0, x / size * 0.45 + y / size * 0.55)
            gd[x, y] = lerp(COLOR_A, COLOR_B, t) + (255,)

    mask = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask)
    radius = max(2, int(size * 30 / 128))
    md.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)

    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)
    return img


def draw_bubble(img, size):
    """
    对话气泡：圆角矩形 + 左下角小尾巴。
    在 128 网格上的坐标：
      主体   x 26..102, y 34..84, 圆角 12
      尾巴   从 (40,84) 向左下收成一个三角到 (30,100)
    """
    d = ImageDraw.Draw(img)
    s = size / 128.0

    def B(x, y):
        return (x * s, y * s)

    # 主体：圆角矩形
    x0, y0, x1, y1 = 26, 34, 102, 84
    r = 13
    d.rounded_rectangle([B(x0, y0), B(x1, y1)], radius=int(r * s), fill=WHITE + (255,))

    # 尾巴：左下角一个三角（贴着气泡底边）
    d.polygon([B(40, 80), B(54, 80), B(38, 101)], fill=WHITE + (255,))


def draw_code_and_dots(size):
    """
    气泡内的元素，用深蓝画在白色气泡上：
      < / > 以线条画，线宽适中
      底部两个小圆点代表对话双方
    """
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    s = size / 128.0
    ink = COLOR_B + (255,)

    def B(x, y):
        return (x * s, y * s)

    lw = max(1, int(4.5 * s))
    # <
    d.line([B(52, 48), B(44, 57), B(52, 66)], fill=ink, width=lw, joint='curve')
    # >
    d.line([B(76, 48), B(84, 57), B(76, 66)], fill=ink, width=lw, joint='curve')
    # /
    d.line([B(69, 45), B(59, 69)], fill=ink, width=lw)

    # 底部两个对话圆点（居中，作为独立一行，不与符号重叠）
    dot_r = 3.0
    for cx in (56, 72):
        cy = 75
        d.ellipse([B(cx - dot_r, cy - dot_r), B(cx + dot_r, cy + dot_r)], fill=ink)

    return layer


def build(size):
    img = make_base(size)
    d = ImageDraw.Draw(img)
    s = size / 128.0

    # 内描边（细一点，显得精致）
    inset = int(12 * s)
    d.rounded_rectangle(
        [inset, inset, size - 1 - inset, size - 1 - inset],
        radius=int(23 * s),
        outline=(232, 240, 254, 90),
        width=max(1, int(2.2 * s)),
    )

    draw_bubble(img, size)
    img = Image.alpha_composite(img, draw_code_and_dots(size))
    return img


def main():
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'build'))
    os.makedirs(out_dir, exist_ok=True)

    big = build(SIZE)
    png_path = os.path.join(out_dir, 'icon.png')
    big.save(png_path, 'PNG')
    print('[ok] ' + png_path)

    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [build(sz) for sz in sizes]
    ico_path = os.path.join(out_dir, 'icon.ico')
    frames[-1].save(ico_path, format='ICO', sizes=[(sz, sz) for sz in sizes])
    print('[ok] ' + ico_path + '  sizes=' + str(sizes))


if __name__ == '__main__':
    main()

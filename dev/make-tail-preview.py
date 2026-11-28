# 生成鲸尾候选 + 合成预览（只动临时文件，不覆盖 assets）
import os
from PIL import Image

APP = os.path.join(os.path.dirname(__file__), '..', 'app', 'assets', 'skin')
OUT = os.path.join(os.environ['TEMP'], 'dsh-tail')
os.makedirs(OUT, exist_ok=True)

fluke = Image.open(os.path.join(os.environ['TEMP'], 'fluke.png')).convert('RGBA')
bbox = fluke.getbbox()
fluke = fluke.crop(bbox)
print('fluke cropped:', fluke.size)

body = Image.open(os.path.join(APP, 'body.png')).convert('RGBA')
eyeL = Image.open(os.path.join(APP, 'eye-white-l.png')).convert('RGBA')
eyeR = Image.open(os.path.join(APP, 'eye-white-r.png')).convert('RGBA')
pupL = Image.open(os.path.join(APP, 'pupil-l.png')).convert('RGBA')
pupR = Image.open(os.path.join(APP, 'pupil-r.png')).convert('RGBA')

def make_tail(h):
    w = round(fluke.width * h / fluke.height)
    return fluke.resize((w, h), Image.LANCZOS)

def compose(tail, pos, name, bg=None, behind=False):
    layer = Image.new('RGBA', (600, 690), (0, 0, 0, 0))
    if behind and tail is not None:
        layer.alpha_composite(tail, pos)
        layer.alpha_composite(body)
    else:
        layer.alpha_composite(body)
        if tail is not None:
            layer.alpha_composite(tail, pos)
    layer.alpha_composite(eyeL)
    layer.alpha_composite(eyeR)
    layer.alpha_composite(pupL)
    layer.alpha_composite(pupR)
    layer.save(os.path.join(OUT, name + '.png'))
    if bg:
        flat = Image.new('RGBA', (600, 690), bg)
        flat.alpha_composite(layer)
        flat.save(os.path.join(OUT, name + '-bg.png'))

# 原来的鱼尾，做对比
old_tail = Image.open(os.path.join(APP, 'tail.png')).convert('RGBA')
compose(old_tail, (0, 0), 'old', (42, 46, 51, 255))

# 候选：不同尺寸与落点，尾巴根部要压在身体右下边缘
for tag, h, x, y in [
    ('a', 150, 452, 470),
    ('b', 170, 436, 448),
    ('c', 135, 468, 492),
]:
    t = make_tail(h)
    compose(t, (x, y), 'new-' + tag, (42, 46, 51, 255))
    print(tag, 'tail', t.size, 'at', (x, y))

# 尾巴藏在身体后面：只露出两瓣鳍，比"抱在胸前"自然
for tag, h, x, y in [
    ('d', 160, 430, 545),
    ('e', 185, 412, 520),
]:
    t = make_tail(h)
    compose(t, (x, y), 'behind-' + tag, (42, 46, 51, 255), behind=True)
    print('behind-' + tag, t.size, 'at', (x, y))

# 转一点角度：让两瓣鳍都露在轮廓外，鲸味更足
for tag, h, angle, x, y in [
    ('f', 175, -25, 452, 505),
    ('g', 190, -35, 444, 500),
    ('h', 200, -15, 438, 525),
]:
    t = make_tail(h).rotate(angle, resample=Image.BICUBIC, expand=True)
    compose(t, (x, y), 'rot-' + tag, (42, 46, 51, 255), behind=True)
    print('rot-' + tag, t.size, 'at', (x, y))

# 只让上半瓣从身体右下沿露出来：尾巴"藏在身后"的鲸鱼感
for tag, h, x, y in [
    ('i', 200, 470, 560),
    ('j', 220, 462, 545),
    ('k', 180, 492, 588),
]:
    t = make_tail(h)
    compose(t, (x, y), 'peek-' + tag, (42, 46, 51, 255), behind=True)
    print('peek-' + tag, t.size, 'at', (x, y))

# 画布只有 600 宽，尾鳍不能超出去：按老尾巴的尺度做小一号
for tag, h, x, y in [
    ('l', 118, 470, 520),
    ('m', 118, 478, 508),
]:
    t = make_tail(h)
    compose(t, (x, y), 'fit-' + tag, (42, 46, 51, 255), behind=True)
    print('fit-' + tag, t.size, 'at', (x, y))
print('out:', OUT)

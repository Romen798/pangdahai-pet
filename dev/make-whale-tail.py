# 生成鲸尾图层（600x690 全画布）与面板缩略图；不改 tail.png
import os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKIN = os.path.join(HERE, '..', 'app', 'assets', 'skin')
PREV = os.path.join(SKIN, 'preview')
os.makedirs(PREV, exist_ok=True)

fluke = Image.open(os.path.join(os.environ['TEMP'], 'fluke.png')).convert('RGBA')
fluke = fluke.crop(fluke.getbbox())

# 与候选 A 完全一致的落点：高 118，左上角 (470, 520)
h = 118
w = round(fluke.width * h / fluke.height)
tail = fluke.resize((w, h), Image.LANCZOS)

canvas = Image.new('RGBA', (600, 690), (0, 0, 0, 0))
canvas.alpha_composite(tail, (470, 520))
canvas.save(os.path.join(SKIN, 'tail-whale.png'))
print('tail-whale.png', canvas.getbbox())

body = Image.open(os.path.join(SKIN, 'body.png')).convert('RGBA')
eyes = [Image.open(os.path.join(SKIN, n)).convert('RGBA') for n in
        ('eye-white-l.png', 'eye-white-r.png', 'pupil-l.png', 'pupil-r.png')]
fish_tail = Image.open(os.path.join(SKIN, 'tail.png')).convert('RGBA')

def thumb(tail_layer, name):
    layer = Image.new('RGBA', (600, 690), (0, 0, 0, 0))
    layer.alpha_composite(tail_layer)
    layer.alpha_composite(body)
    for e in eyes:
        layer.alpha_composite(e)
    layer.resize((200, 230), Image.LANCZOS).save(os.path.join(PREV, name))

thumb(fish_tail, 'fish.png')
thumb(canvas, 'whale.png')
print('previews ok:', os.listdir(PREV))

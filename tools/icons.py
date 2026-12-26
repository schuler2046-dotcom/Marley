# Erzeugt die App-Symbole (gleiches Gesicht wie in der App).
from PIL import Image, ImageDraw
S = 1024
img = Image.new('RGB', (S, S), '#2c3352')
d = ImageDraw.Draw(img)
def e(cx, cy, rx, ry, c): d.ellipse([cx-rx, cy-ry, cx+rx, cy+ry], fill=c)
for x, a in ((250, 18), (774, -18)):
    ear = Image.new('RGBA', (S, S))
    ImageDraw.Draw(ear).ellipse([x-150, 270, x+150, 830], fill='#9a5d28')
    ear = ear.rotate(-a, center=(x, 420), resample=Image.BICUBIC)
    img.paste(ear, (0, 0), ear)
e(512, 500, 270, 320, '#c98a45')
e(512, 690, 175, 150, '#e9c393')
for x in (405, 619):
    e(x, 455, 40, 40, '#22160c'); e(x+13, 442, 12, 12, '#ffffff')
e(512, 635, 70, 48, '#22160c')
d.line([512, 670, 512, 735], fill='#22160c', width=18)
d.arc([440, 690, 584, 780], 20, 160, fill='#22160c', width=18)
for n in (180, 192, 512):
    img.resize((n, n), Image.LANCZOS).save(f'icons/icon-{n}.png')

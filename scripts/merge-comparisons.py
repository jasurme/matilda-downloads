#!/usr/bin/env python3
"""Crop supplied originals and join each pair; no generative image processing.
Run: python -m pip install Pillow && python scripts/merge-comparisons.py
"""
from pathlib import Path
import hashlib
import json
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / 'assets/images'
OUTPUT = ROOT / 'assets/comparisons'
# Bounds exclude screenshot chrome, retaining the actual photo and its labels.
PAIRS = [
    ('pair-1-7', 'Passing vehicle', '1.webp', None, '7.jpg', (30, 215, 560, 569)),
    ('pair-2-9', 'Parking lane', '2.jpg', None, '9.jpg', (30, 215, 560, 922)),
    ('pair-3-8', 'Wet road', '3.avif', None, '8.jpg', (30, 215, 560, 480)),
    ('pair-11-4', 'Street video', '11.jpg', (87, 315, 503, 1051), '4.jpg', (109, 498, 481, 1158)),
    ('pair-12-5', 'Drainage grate', '12.jpg', None, '5.jpg', (30, 215, 560, 613)),
]


def read(name, bounds):
    with Image.open(INPUT / name) as source:
        photo = ImageOps.exif_transpose(source).convert('RGB')
        if bounds:
            assert 0 <= bounds[0] < bounds[2] <= photo.width
            assert 0 <= bounds[1] < bounds[3] <= photo.height
            photo = photo.crop(bounds)
        return photo


def fit_width(photo, width):
    if photo.width == width:
        return photo.copy()
    return photo.resize((width, round(photo.height * width / photo.width)), Image.Resampling.LANCZOS)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    font_path = Path('/System/Library/Fonts/Supplemental/Arial.ttf')
    font = ImageFont.truetype(str(font_path), 20) if font_path.exists() else ImageFont.load_default(size=20)
    manifest = []
    for key, title, clean_file, clean_crop, predicted_file, predicted_crop in PAIRS:
        clean = read(clean_file, clean_crop)
        predicted = read(predicted_file, predicted_crop)
        # Equal-width halves without upscaling; resize only to match display size.
        width = min(clean.width, predicted.width)
        clean, predicted = fit_width(clean, width), fit_width(predicted, width)
        header, divider = 42, 4
        height = max(clean.height, predicted.height)
        merged = Image.new('RGB', (width * 2 + divider, height + header), 'white')
        draw = ImageDraw.Draw(merged)
        draw.text((width / 2, header / 2), 'Clean', anchor='mm', fill='#21252c', font=font)
        draw.text((width + divider + width / 2, header / 2), 'Predicted', anchor='mm', fill='#21252c', font=font)
        draw.rectangle((width, 0, width + divider - 1, merged.height - 1), fill='#d8dee5')
        left_at = (0, header + (height - clean.height) // 2)
        right_at = (width + divider, header + (height - predicted.height) // 2)
        merged.paste(clean, left_at)
        merged.paste(predicted, right_at)
        path = OUTPUT / (key + '.png')
        merged.save(path, optimize=True)
        # The lossless output must contain exactly the source crop/resized pixels.
        with Image.open(path) as saved:
            for panel, (x, y) in [(clean, left_at), (predicted, right_at)]:
                assert saved.crop((x, y, x + panel.width, y + panel.height)).tobytes() == panel.tobytes()
        manifest.append({'id': key, 'title': title, 'file': path.name, 'width': merged.width, 'height': merged.height, 'clean': {'file': clean_file, 'crop': clean_crop}, 'predicted': {'file': predicted_file, 'crop': predicted_crop}, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'method': 'Pillow crop, proportional resize and paste; no generative processing'})
        print('Merged', clean_file, '+', predicted_file, '->', path.name, merged.size)
    (OUTPUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    main()

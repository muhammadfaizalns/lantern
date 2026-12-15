#!/usr/bin/env python3
"""Draw the Lantern icon at 16/32/48/128 px (Pillow), supersampled for clean edges."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent.parent / "src" / "icons"
TEAL = (15, 118, 110, 255)
TEAL_DARK = (17, 94, 89, 255)
AMBER = (251, 191, 36, 255)
GLOW = (253, 230, 138, 255)
WHITE = (255, 255, 255, 255)


def draw(size: int) -> Image.Image:
    s = 1024
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([24, 24, s - 24, s - 24], radius=230, fill=TEAL)
    d.rounded_rectangle([24, 520, s - 24, s - 24], radius=230, fill=TEAL_DARK)
    d.rectangle([24, 520, s - 24, 760], fill=TEAL_DARK)
    # glow
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([292, 330, 732, 770], fill=(251, 191, 36, 140))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(60)))
    d = ImageDraw.Draw(img)
    # handle and cap
    d.arc([402, 140, 622, 330], start=180, end=360, fill=WHITE, width=44)
    d.rounded_rectangle([352, 250, 672, 320], radius=30, fill=WHITE)
    # glass body
    d.rounded_rectangle([372, 330, 652, 760], radius=70, fill=AMBER)
    d.rounded_rectangle([432, 390, 592, 700], radius=50, fill=GLOW)
    # flame
    d.polygon([(512, 450), (560, 560), (512, 640), (464, 560)], fill=(245, 158, 11, 255))
    # base
    d.rounded_rectangle([332, 760, 692, 830], radius=30, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        draw(size).save(OUT / f"icon-{size}.png")
    draw(512).save(OUT.parent.parent / "store" / "icon-512.png")
    print("icons written to", OUT)


if __name__ == "__main__":
    main()

"""Generate every app-icon and splash asset from the master brand SVG.

Run from the repo root:

    python3 scripts/generate-app-icons.py     # or: npm run app:icons

`public/favicon.svg` is the single source of truth (the stacked 3D boxes with
the ASCII-cat terminal). Everything else — web/PWA icons, the Electron master
PNG, the Android launcher mipmaps, the adaptive-icon foregrounds and the native
splash screens — is derived from it, so changing the brand mark is one file and
one command instead of a manual resize pass.

Requires `cairosvg` and `pillow`:

    pip install cairosvg pillow
"""

from __future__ import annotations

import math
import subprocess
import sys
from io import BytesIO
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "public" / "favicon.svg"
PUBLIC = ROOT / "public"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
ELECTRON_RES = ROOT / "electron" / "build-resources"

# The artwork inside the 800x800 viewBox spans this box; everything else is
# padding. Cropping to it lets each target pick its own art-to-canvas ratio.
ART_BOX = (104, 103, 696, 697)

# Brand background: near-black with a cold blue cast, matching the app shell.
BG_CENTER = (22, 32, 43)
BG_EDGE = (6, 9, 12)

# Legacy launcher icons per density (px).
LEGACY = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

# Native splash screens: (directory, width, height).
SPLASHES = [
    ("drawable", 480, 320),
    ("drawable-land-mdpi", 480, 320),
    ("drawable-land-hdpi", 800, 480),
    ("drawable-land-xhdpi", 1280, 720),
    ("drawable-land-xxhdpi", 1600, 960),
    ("drawable-land-xxxhdpi", 1920, 1280),
    ("drawable-port-mdpi", 320, 480),
    ("drawable-port-hdpi", 480, 800),
    ("drawable-port-xhdpi", 720, 1280),
    ("drawable-port-xxhdpi", 960, 1600),
    ("drawable-port-xxxhdpi", 1280, 1920),
]

ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]


def render_art(pixels: int) -> Image.Image:
    """Render the brand SVG so the artwork itself is `pixels` wide."""
    viewbox_art = (ART_BOX[2] - ART_BOX[0]) / 800
    canvas = math.ceil(pixels / viewbox_art)
    png = cairosvg.svg2png(
        url=str(SOURCE), output_width=canvas, output_height=canvas
    )
    if png is None:
        raise RuntimeError(f"could not render {SOURCE}")

    full = Image.open(BytesIO(png)).convert("RGBA")
    scale = canvas / 800
    art = full.crop(
        (
            round(ART_BOX[0] * scale),
            round(ART_BOX[1] * scale),
            round(ART_BOX[2] * scale),
            round(ART_BOX[3] * scale),
        )
    )
    return art.resize((pixels, pixels), Image.LANCZOS)


def radial_plate(size: int) -> Image.Image:
    """Dark radial-gradient square, brand background."""
    plate = Image.new("RGBA", (size, size), BG_EDGE + (255,))
    draw = ImageDraw.Draw(plate)
    centre = size / 2
    max_radius = math.hypot(centre, centre)
    for step in range(int(max_radius), 0, -2):
        t = step / max_radius
        colour = tuple(
            round(BG_CENTER[i] + (BG_EDGE[i] - BG_CENTER[i]) * t) for i in range(3)
        )
        draw.ellipse(
            (centre - step, centre - step, centre + step, centre + step),
            fill=colour + (255,),
        )
    return plate


def rounded_mask(size: int, radius_fraction: float = 0.22) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size - 1, size - 1),
        radius=round(size * radius_fraction),
        fill=255,
    )
    return mask


def compose(
    size: int,
    art_fraction: float,
    *,
    plate: bool = True,
    rounded: bool = False,
) -> Image.Image:
    """An icon of `size` px with the artwork at `art_fraction` of the canvas."""
    canvas = (
        radial_plate(size)
        if plate
        else Image.new("RGBA", (size, size), (0, 0, 0, 0))
    )
    art_px = max(1, round(size * art_fraction))
    art = render_art(art_px)
    canvas.alpha_composite(art, ((size - art_px) // 2, (size - art_px) // 2))
    if rounded:
        canvas.putalpha(rounded_mask(size))
    return canvas


def splash(width: int, height: int) -> Image.Image:
    """Full-bleed launch screen: brand plate with a centred mark."""
    short = min(width, height)
    canvas = Image.new("RGBA", (width, height), BG_EDGE + (255,))
    draw = ImageDraw.Draw(canvas)
    centre = (width / 2, height / 2)
    max_radius = math.hypot(*centre)
    for step in range(int(max_radius), 0, -4):
        t = step / max_radius
        colour = tuple(
            round(BG_CENTER[i] + (BG_EDGE[i] - BG_CENTER[i]) * t) for i in range(3)
        )
        draw.ellipse(
            (
                centre[0] - step,
                centre[1] - step,
                centre[0] + step,
                centre[1] + step,
            ),
            fill=colour + (255,),
        )

    art_px = round(short * 0.34)
    art = render_art(art_px)
    canvas.alpha_composite(
        art, (round(centre[0] - art_px / 2), round(centre[1] - art_px / 2))
    )
    return canvas.convert("RGB")


def save(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)
    print(f"  {path.relative_to(ROOT)} ({image.width}x{image.height})")


def main() -> int:
    if not SOURCE.exists():
        print(f"missing brand source: {SOURCE}", file=sys.stderr)
        return 1

    print("web icons")
    save(compose(512, 0.62, rounded=True), PUBLIC / "android-chrome-512x512.png")
    save(compose(192, 0.62, rounded=True), PUBLIC / "android-chrome-192x192.png")
    # iOS masks the corners itself, so this one stays a full-bleed square.
    save(compose(180, 0.66), PUBLIC / "apple-touch-icon.png")
    save(compose(32, 0.78, rounded=True), PUBLIC / "favicon-32x32.png")
    save(compose(16, 0.82, rounded=True), PUBLIC / "favicon-16x16.png")
    # Windows tiles are transparent and shown on the Start plate.
    save(compose(150, 0.72, plate=False), PUBLIC / "mstile-150x150.png")

    frames = [compose(size, 0.8, rounded=True) for size in ICO_SIZES]
    ico_path = PUBLIC / "favicon.ico"
    frames[-1].save(
        ico_path,
        format="ICO",
        sizes=[(size, size) for size in ICO_SIZES],
        append_images=frames[:-1],
    )
    print(f"  {ico_path.relative_to(ROOT)} ({len(ICO_SIZES)} frames)")

    print("desktop icon")
    save(compose(1024, 0.8), ELECTRON_RES / "icon.png")
    result = subprocess.run(
        ["node", str(ROOT / "scripts" / "generate-icons.mjs")],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        print(result.stdout + result.stderr, file=sys.stderr)
        return result.returncode
    print(result.stdout.strip())

    print("android launcher icons")
    for density, size in LEGACY.items():
        plate = compose(size, 0.8, rounded=True)
        save(plate, ANDROID_RES / density / "ic_launcher.png")
        save(plate, ANDROID_RES / density / "ic_launcher_round.png")
        # Adaptive foreground: 108dp canvas, artwork inside the 72dp safe zone.
        save(
            compose(round(size * 108 / 48), 0.64, plate=False),
            ANDROID_RES / density / "ic_launcher_foreground.png",
        )

    print("flutter app icons")
    flutter_web = ROOT / "flutter" / "web"
    save(compose(32, 0.78, rounded=True), flutter_web / "favicon.png")
    save(compose(192, 0.62, rounded=True), flutter_web / "icons" / "Icon-192.png")
    save(compose(512, 0.62, rounded=True), flutter_web / "icons" / "Icon-512.png")
    # Maskable variants keep the artwork inside the 80% safe circle.
    save(compose(192, 0.52), flutter_web / "icons" / "Icon-maskable-192.png")
    save(compose(512, 0.52), flutter_web / "icons" / "Icon-maskable-512.png")
    flutter_res = ROOT / "flutter" / "android" / "app" / "src" / "main" / "res"
    for density, size in LEGACY.items():
        plate = compose(size, 0.8, rounded=True)
        save(plate, flutter_res / density / "ic_launcher.png")
        save(
            compose(round(size * 108 / 48), 0.64, plate=False),
            flutter_res / density / "ic_launcher_foreground.png",
        )

    print("android splash screens")
    for directory, width, height in SPLASHES:
        save(splash(width, height), ANDROID_RES / directory / "splash.png")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

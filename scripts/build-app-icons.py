from collections import deque
from pathlib import Path
import sys

from PIL import Image


def remove_connected_light_background(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    pixels = rgba.load()
    width, height = rgba.size
    visited = set()
    queue = deque()

    for x in range(width):
        queue.append((x, 0))
        queue.append((x, height - 1))
    for y in range(height):
        queue.append((0, y))
        queue.append((width - 1, y))

    while queue:
        x, y = queue.popleft()
        if (x, y) in visited:
            continue
        visited.add((x, y))
        red, green, blue, alpha = pixels[x, y]
        if alpha == 0 or min(red, green, blue) >= 218:
            pixels[x, y] = (red, green, blue, 0)
            if x > 0:
                queue.append((x - 1, y))
            if x + 1 < width:
                queue.append((x + 1, y))
            if y > 0:
                queue.append((x, y - 1))
            if y + 1 < height:
                queue.append((x, y + 1))

    return rgba


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("Usage: build-app-icons.py INPUT.png OUTPUT.png OUTPUT.ico")

    source_path = Path(sys.argv[1])
    png_path = Path(sys.argv[2])
    ico_path = Path(sys.argv[3])
    png_path.parent.mkdir(parents=True, exist_ok=True)
    ico_path.parent.mkdir(parents=True, exist_ok=True)

    source = Image.open(source_path)
    icon = remove_connected_light_background(source)
    icon.thumbnail((512, 512), Image.Resampling.LANCZOS)
    icon.save(png_path, format="PNG", optimize=True)
    icon.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


if __name__ == "__main__":
    main()

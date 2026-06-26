from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


SOURCE = Path("option-3-secure-channel-j.png")
FULL_OUTPUT = Path("option-3-secure-channel-j-separated.png")
TRIMMED_OUTPUT = Path("option-3-secure-channel-j-separated-trimmed.png")


def largest_component(mask: np.ndarray) -> np.ndarray:
    height, width = mask.shape
    visited = np.zeros(mask.shape, dtype=bool)
    best: list[tuple[int, int]] = []

    for start_y, start_x in zip(*np.nonzero(mask & ~visited), strict=False):
        if visited[start_y, start_x]:
            continue

        stack = [(int(start_y), int(start_x))]
        visited[start_y, start_x] = True
        component: list[tuple[int, int]] = []

        while stack:
            y, x = stack.pop()
            component.append((y, x))

            for ny in (y - 1, y, y + 1):
                if ny < 0 or ny >= height:
                    continue
                for nx in (x - 1, x, x + 1):
                    if nx < 0 or nx >= width or visited[ny, nx] or not mask[ny, nx]:
                        continue
                    visited[ny, nx] = True
                    stack.append((ny, nx))

        if len(component) > len(best):
            best = component

    output = np.zeros(mask.shape, dtype=bool)
    if best:
        ys, xs = zip(*best, strict=False)
        output[np.array(ys), np.array(xs)] = True
    return output


def build_alpha(rgb: np.ndarray) -> Image.Image:
    pixels = rgb.astype(np.float32) / 255.0
    max_channel = pixels.max(axis=2)
    min_channel = pixels.min(axis=2)
    saturation = np.where(max_channel > 0, (max_channel - min_channel) / max_channel, 0)

    background = np.array([254, 249, 244], dtype=np.float32)
    color_distance = np.linalg.norm(rgb.astype(np.float32) - background, axis=2)

    # The card is low-chroma ivory. The logo is gold/cobalt, so chroma plus
    # distance cleanly isolates the mark without picking up the card shadow.
    hard_mask = (saturation > 0.105) & (color_distance > 26)
    hard_mask = largest_component(hard_mask)

    mask_image = Image.fromarray((hard_mask * 255).astype(np.uint8), mode="L")
    mask_image = mask_image.filter(ImageFilter.MaxFilter(5))
    mask_image = mask_image.filter(ImageFilter.GaussianBlur(1.2))

    alpha = np.array(mask_image).astype(np.float32)
    alpha[color_distance < 18] = 0
    alpha[(saturation < 0.055) & (color_distance < 34)] = 0

    return Image.fromarray(np.clip(alpha, 0, 255).astype(np.uint8), mode="L")


def trim_transparent(image: Image.Image, padding: int = 42) -> Image.Image:
    alpha = image.getchannel("A")
    bbox = alpha.getbbox()
    if bbox is None:
        return image

    left, top, right, bottom = bbox
    left = max(0, left - padding)
    top = max(0, top - padding)
    right = min(image.width, right + padding)
    bottom = min(image.height, bottom + padding)
    return image.crop((left, top, right, bottom))


def main() -> None:
    root = Path(__file__).resolve().parent
    source = root / SOURCE
    image = Image.open(source).convert("RGB")
    rgb = np.array(image)

    alpha = build_alpha(rgb)
    separated = image.convert("RGBA")
    separated.putalpha(alpha)

    separated.save(root / FULL_OUTPUT)
    trim_transparent(separated).save(root / TRIMMED_OUTPUT)

    print(root / FULL_OUTPUT)
    print(root / TRIMMED_OUTPUT)


if __name__ == "__main__":
    main()

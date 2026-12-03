"""Prepare a synthetic webcam stream from Google's public two-hand test photograph."""
import argparse
import math
from pathlib import Path

import cv2
import numpy as np


def prepare(source: Path, destination: Path) -> None:
    image = cv2.imread(str(source))
    if image is None:
        raise ValueError(f"Cannot read {source}")
    height, width = image.shape[:2]
    split = round(width * 0.49)
    palms = (image[:, :split], image[:, split:])
    with destination.open("wb") as video:
        video.write(b"YUV4MPEG2 W640 H480 F15:1 Ip A1:1 C420jpeg\n")
        for frame_number in range(330):
            time = frame_number / 15
            scale = np.interp(time, [0, 4, 4.8, 6.6, 7.5, 9.4, 10.3, 12.5, 13.4, 16, 17, 18.2, 19, 20, 21.2, 22],
                              [1, 1, 1.34, 1.34, 1, 1, 1.49, 1.49, 1.42, 1.48, 1, 1, 1.50, 1.50, 1, 1])
            travel = min(1, max(0, time - 9), max(0, 21.5 - time))
            canvas = np.full((480, 640, 3), 255, np.uint8)
            for side, palm in enumerate(palms):
                size = 410 * scale / width
                pw = max(1, round(palm.shape[1] * size))
                ph = max(1, round(height * size))
                horizontal = math.sin((time - 9) * 1.7 + side * 0.7) * 30 * travel
                vertical = math.sin((time - 9) * 1.5 + side) * 20 * travel
                center = 320 + (side * 2 - 1) * 119 + horizontal
                left = max(0, min(640 - pw, round(center - pw / 2)))
                top = round((480 - ph) / 2 + vertical)
                region = canvas[top:top + ph, left:left + pw]
                np.minimum(region, cv2.resize(palm, (pw, ph)), out=region)
            video.write(b"FRAME\n")
            video.write(cv2.cvtColor(canvas, cv2.COLOR_BGR2YUV_I420).tobytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    prepare(args.source, args.destination)

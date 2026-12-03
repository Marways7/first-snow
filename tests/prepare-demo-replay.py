"""Build the camera replay used for the README demo recording.

The pointing hand follows real glyph paths, so the app writes them on the snow: the index
fingertip traces the strokes of a character, and an open palm between strokes lifts the pen.

Usage:
    python tests/prepare-demo-replay.py tests/fixtures demo.y4m

The photos are the same ones the automated tests use (tests/fixtures/example_1.JPG for the
pointing hand, example_5.JPG for the open palm). --offset is where the index fingertip sits
inside the scaled photo, measured by holding the hand still at one position (--calib) and
reading the tracker's own fingertip landmark; it only changes when SIZE or the photos change.
"""
from argparse import ArgumentParser
from pathlib import Path
import json
import cv2
import numpy as np

# The fake camera is delivered at 960x720; the app maps the fingertip onto a 1280x720 viewport.
W, H, FPS = 960, 720, 30
SCREEN_W, SCREEN_H = 1280, 720
BG = 195
SIZE = 420


def aim01(x):
    """app/pointing.js aim(): normalised fingertip -> normalised screen position."""
    t = 2 * x - 1
    return 0.5 + 0.5 * t * (0.68 + 0.32 * t * t)


def aim01_inv(o):
    lo, hi = 0.0, 1.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if aim01(mid) < o:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def screen_to_tip(sx, sy):
    """Screen pixel -> fingertip pixel inside the camera frame."""
    u, v = sx / SCREEN_W, sy / SCREEN_H
    return (1 - aim01_inv(u)) * W, aim01_inv(v) * H


def load(folder, size=SIZE):
    return {
        k: cv2.resize(cv2.imread(str(folder / f'example_{k}.JPG')), (size, size))
        for k in (1, 5)
    }


def write_clip(destination, frames):
    with destination.open('wb') as clip:
        clip.write(f'YUV4MPEG2 W{W} H{H} F{FPS}:1 Ip A1:1 C420jpeg\n'.encode('ascii'))
        for canvas in frames:
            clip.write(b'FRAME\n' + cv2.cvtColor(canvas, cv2.COLOR_BGR2YUV_I420).tobytes())


def polyline_length(points):
    return sum(float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(points, points[1:]))


def resample(points, speed):
    """One point per frame along a polyline, at the given speed in screen px/s."""
    total = polyline_length(points)
    steps = max(2, int(round(total / speed * FPS)))
    out = []
    for i in range(steps + 1):
        target = total * i / steps
        acc = 0.0
        for a, b in zip(points, points[1:]):
            seg = float(np.hypot(b[0] - a[0], b[1] - a[1]))
            if acc + seg >= target or (a, b) == (points[-2], points[-1]):
                t = 0 if seg == 0 else min(1.0, (target - acc) / seg)
                out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
                break
            acc += seg
    return out


def heart(cx, cy, r):
    pts = []
    for i in range(73):
        t = 2 * np.pi * i / 72
        x = 16 * np.sin(t) ** 3
        y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
        pts.append((cx + x * r / 17, cy - y * r / 17))
    return pts


def glyphs():
    """Screen-space strokes for a 1280x720 viewport at 150% zoom."""
    box = lambda pts, ox, oy, s: [(ox + x * s, oy + y * s) for x, y in pts]
    winter = [
        [(46, 4), (40, 16), (26, 30)],
        [(34, 16), (68, 16), (58, 30), (40, 48), (16, 64)],
        [(40, 26), (58, 42), (88, 62)],
        [(42, 62), (56, 74)],
        [(32, 78), (50, 92)],
    ]
    return [[box(stroke, 430, 190, 2.7) for stroke in winter], [heart(880, 330, 92)]]


def build(lead=2.0, tail=1.0, speed=460, travel=0.18, settle=0.2, lift=0.12):
    chars = glyphs()
    seq_pose, seq_tip = [], []
    first = chars[0][0][0]
    seq_pose += ['point'] * int(lead * FPS)
    seq_tip += [screen_to_tip(*first)] * int(lead * FPS)
    prev = first
    for ci, char in enumerate(chars):
        for si, stroke in enumerate(char):
            start = stroke[0]
            if not (ci == 0 and si == 0):
                a, b = screen_to_tip(*prev), screen_to_tip(*start)
                n = max(2, int(travel * FPS))
                for i in range(1, n + 1):
                    t = i / n
                    seq_pose.append('open')
                    seq_tip.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
                seq_pose += ['open'] * int(lift * FPS)
                seq_tip += [b] * int(lift * FPS)
                seq_pose += ['point'] * int(settle * FPS)
                seq_tip += [b] * int(settle * FPS)
            for p in resample(stroke, speed):
                seq_pose.append('point')
                seq_tip.append(screen_to_tip(*p))
            prev = stroke[-1]
        if ci < len(chars) - 1:
            seq_pose += ['open'] * int(0.2 * FPS)
            seq_tip += [screen_to_tip(*prev)] * int(0.2 * FPS)
    end = screen_to_tip(*prev)
    seq_pose += ['open'] * int(tail * FPS)
    seq_tip += [end] * int(tail * FPS)
    return seq_pose, seq_tip


def render(poses, seq_pose, seq_tip, fx, fy):
    out = []
    for pose, tip in zip(seq_pose, seq_tip):
        canvas = np.full((H, W, 3), BG, np.uint8)
        x = int(round(tip[0] - fx))
        y = int(round(tip[1] - fy))
        x0, y0 = max(0, x), max(0, y)
        x1, y1 = min(W, x + SIZE), min(H, y + SIZE)
        if x1 > x0 and y1 > y0:
            canvas[y0:y1, x0:x1] = poses[1 if pose == 'point' else 5][y0 - y:y1 - y, x0 - x:x1 - x]
        out.append(canvas)
    return out


def main():
    args = ArgumentParser()
    args.add_argument('folder', type=Path)
    args.add_argument('output', type=Path)
    args.add_argument('--calib', action='store_true')
    args.add_argument('--offset', type=str, default='230.9,68.06')
    values = args.parse_args()
    poses = load(values.folder)
    if values.calib:
        x, y = 300, 150
        frames = []
        for _ in range(int(4.0 * FPS)):
            canvas = np.full((H, W, 3), BG, np.uint8)
            canvas[y:y + SIZE, x:x + SIZE] = poses[1]
            frames.append(canvas)
        write_clip(values.output, frames)
        print(json.dumps({'frames': len(frames), 'position': [x, y]}))
        return
    fx, fy = (float(v) for v in values.offset.split(','))
    seq_pose, seq_tip = build()
    frames = render(poses, seq_pose, seq_tip, fx, fy)
    write_clip(values.output, frames)
    print(json.dumps({'frames': len(frames), 'seconds': round(len(frames) / FPS, 2),
                      'point': seq_pose.count('point'), 'open': seq_pose.count('open')}))


if __name__ == '__main__':
    main()

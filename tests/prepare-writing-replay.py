"""Build a local test camera from the public single-index, open-palm and pinch photographs.
Pass the Examples directory of ardamavi/Sign-Language-Digits-Dataset and an output .y4m path.
The corner patch records the ground truth for the browser integration test.
"""
from argparse import ArgumentParser
from pathlib import Path
import cv2
import numpy as np

def prepare(folder, destination, fps=15):
    poses = {k: cv2.resize(cv2.imread(str(folder / f'example_{k}.JPG')), (315, 315)) for k in (1, 5, 9)}
    with destination.open('wb') as clip:
        clip.write(f'YUV4MPEG2 W640 H480 F{fps}:1 Ip A1:1 C420jpeg\n'.encode('ascii'))
        for i in range(25*fps):
            time = i / fps
            open_hand = time < 4 or 8 <= time < 11 or 16 <= time < 18 or time >= 21
            hidden = 11 <= time < 13
            tag = 40 if open_hand else 140 if hidden else 190 if 13 <= time < 16 else 90
            canvas = np.full((480, 640, 3), 195, np.uint8)
            if not hidden:
                x = 160 + round(64 * np.sin((time - 4) * 1.4))
                y = 76 + round(17 * np.sin(time * 1.9))
                canvas[y:y + 315, x:x + 315] = poses[5 if open_hand else 9 if tag == 190 else 1]
            if time >= 22:
                palm = cv2.resize(poses[5], (242, 242))
                canvas[:] = 195
                canvas[116:358, 42:284] = palm
                canvas[112:354, 351:593] = cv2.flip(palm, 1)
                tag = 230
            canvas[:24, :24] = tag
            clip.write(b'FRAME\n' + cv2.cvtColor(canvas, cv2.COLOR_BGR2YUV_I420).tobytes())

if __name__ == '__main__':
    args = ArgumentParser()
    args.add_argument('folder', type=Path)
    args.add_argument('output', type=Path)
    args.add_argument('--fps', type=int, choices=(15,30), default=15)
    values = args.parse_args()
    prepare(values.folder, values.output, values.fps)

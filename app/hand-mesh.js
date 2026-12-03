export function drawHand(ctx, pen, view, portrait, strength = 1) {
  if (!pen) return null;
  const x = pen.u * view.width,
    y = pen.v * view.height;
  let bounds = { x: x - 3, y: y - 3, w: 6, h: 6 };
  if (portrait) {
    // Use the fingertip from the actual cutout frame as its image anchor.
    // The position on the snow comes from the newest confirmed landmarks.
    const { cutout, aspect, size, tip } = portrait;
    const sy = (view.scale * 7.6) / size,
      sx = sy * aspect;
    const left = (cutout.left - tip.x) * sx,
      top = (cutout.top - tip.y) * sy,
      w = cutout.width * sx,
      h = cutout.height * sy;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-1, 1);
    const near = pen.down ? 1 : 0,
      ratio = ctx.canvas.width / view.width;
    ctx.shadowColor = 'rgba(37,50,66,0.22)';
    ctx.shadowBlur = (1.2 + (1 - near) * 4) * ratio;
    ctx.shadowOffsetX = -(0.8 + (1 - near) * 3) * ratio;
    ctx.shadowOffsetY = (0.7 + (1 - near) * 3.2) * ratio;
    ctx.globalAlpha = (pen.down ? 0.95 : 0.82) * strength;
    ctx.drawImage(cutout.image, left, top, w, h);
    ctx.restore();
    const pad = 22;
    bounds = { x: x - left - w - pad, y: y + top - pad, w: w + 2 * pad, h: h + 2 * pad };
  }
  if (!pen.down || !portrait) {
    ctx.fillStyle = '#474f56';
    ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
  }
  return bounds;
}

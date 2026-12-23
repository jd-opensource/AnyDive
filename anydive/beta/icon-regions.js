// Beta only. The bounds are the visible pixels of an isolated symbol,
// not a click target, application identity or permission to move the pointer.
function iconRegions(bgra, width, height) {
  if (
    !Buffer.isBuffer(bgra) ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 16 ||
    height < 16 ||
    width > 4096 ||
    height > 4096 ||
    width * height > 4096 * 2160 ||
    bgra.length !== width * height * 4
  )
    return [];

  const stride = width * 4;
  const contrast = (a, b) =>
    Math.max(
      Math.abs(bgra[a] - bgra[b]),
      Math.abs(bgra[a + 1] - bgra[b + 1]),
      Math.abs(bgra[a + 2] - bgra[b + 2]),
    );

  // Grow the envelope through gaps of up to two pixels in the artwork.
  // Stop only on three clear pixels around the entire perimeter.
  function region(x, y, background) {
    const ink = (i, j) => contrast(j * stride + i * 4, background) >= 36;
    let left = x,
      right = x,
      top = y,
      bottom = y;
    for (;;) {
      if (
        left < 3 ||
        right + 3 >= width ||
        top < 3 ||
        bottom + 3 >= height ||
        right - left >= 40 ||
        bottom - top >= 40
      )
        return;
      let changed = false;
      for (let d = 1; d <= 3 && !changed; d++) {
        for (let i = left - d; i <= right + d; i++) {
          if (ink(i, top - d)) {
            top -= d;
            changed = true;
            break;
          }
          if (ink(i, bottom + d)) {
            bottom += d;
            changed = true;
            break;
          }
        }
        for (let j = top; j <= bottom; j++) {
          if (ink(left - d, j)) {
            left -= d;
            changed = true;
            break;
          }
          if (ink(right + d, j)) {
            right += d;
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
    const w = right - left + 1,
      h = bottom - top + 1;
    if (Math.min(w, h) < 11 || Math.max(w, h) > 1.45 * Math.min(w, h)) return;
    let count = 0;
    for (let j = top; j <= bottom; j++) {
      for (let i = left; i <= right; i++) {
        if (ink(i, j)) count++;
      }
    }
    if (count >= 0.2 * w * h) return { x: left, y: top, width: w, height: h };
  }

  const boxes = [];
  // Sample sparse rows from both edges first. Cap region growth per row
  // and per frame to limit work on text, dense tables and striped images.
  let remaining = 384;
  for (let dy = 4; dy < height / 2 && boxes.length < 32 && remaining; dy += 6) {
    for (const y of [height - 1 - dy, dy]) {
      let budget = Math.min(64, remaining);
      for (
        let x = 6;
        x < width - 3 && budget > 0 && boxes.length < 32;
        x += 3
      ) {
        const p = y * stride + x * 4;
        let bg = p - 12;
        if (contrast(p, bg) < 56) continue;
        // A three-pixel stride can land two pixels inside the symbol.
        // Check the three adjacent background pixels, even on narrow fills.
        if (contrast(bg, p - 4) <= 16) bg = p - 4;
        else if (contrast(bg, p - 8) <= 16) bg = p - 8;
        if (contrast(bg, bg - 4) > 16 || contrast(bg, bg - 8) > 16) continue;
        if (
          boxes.some(
            (box) =>
              x >= box.x &&
              x < box.x + box.width &&
              y >= box.y &&
              y < box.y + box.height,
          )
        )
          continue;
        remaining--;
        budget--;
        const box = region(x, y, bg);
        if (
          box &&
          !boxes.some(
            (b) =>
              b.x < box.x + box.width &&
              b.x + b.width > box.x &&
              b.y < box.y + box.height &&
              b.y + b.height > box.y,
          )
        )
          boxes.push(box);
      }
    }
  }
  return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
}

module.exports = { iconRegions };

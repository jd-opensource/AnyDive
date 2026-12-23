const { iconRegions } = require("./icon-regions");

function iconRows(bgra, width, height) {
  const rows = [];
  for (const box of iconRegions(bgra, width, height)) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    let row = rows.find((r) => Math.abs(y - r[0].y) <= 3);
    if (!row) rows.push((row = []));
    row.push({
      x,
      y,
      box,
      center: [Math.round((1000 * x) / width), Math.round((1000 * y) / height)],
    });
  }
  const groups = [];
  for (const row of rows) {
    let group = [];
    for (const icon of row.sort((a, b) => a.x - b.x)) {
      if (!group.length || icon.x - group.at(-1).x > 88)
        groups.push((group = []));
      group.push(icon);
    }
  }
  return groups
    .filter((group) => group.length >= 3)
    .flat()
    .slice(0, 24);
}

// Draw directly in BGRA so the labels are independent of installed fonts and DPI.
const digits = [
  [14, 17, 19, 21, 25, 17, 14],
  [4, 12, 4, 4, 4, 4, 14],
  [14, 17, 1, 2, 4, 8, 31],
  [30, 1, 1, 14, 1, 1, 30],
  [2, 6, 10, 18, 31, 2, 2],
  [31, 16, 16, 30, 1, 1, 30],
  [14, 16, 16, 30, 17, 17, 14],
  [31, 1, 2, 4, 8, 8, 8],
  [14, 17, 17, 14, 17, 17, 14],
  [14, 17, 17, 15, 1, 1, 14],
  [0, 0, 0, 0, 0, 4, 8],
];
function iconDetail(bgra, width, height, nativeImage) {
  const icons = iconRows(bgra, width, height);
  if (!icons.length) return null;
  const cols = Math.min(8, icons.length);
  const w = cols * 100,
    h = Math.ceil(icons.length / cols) * 80;
  const out = Buffer.alloc(w * h * 4, 255);
  icons.forEach(({ x, y, box, center }, i) => {
    const left = (i % cols) * 100,
      top = Math.floor(i / cols) * 80;
    const size = Math.max(box.width, box.height) + 4;
    for (let j = 0; j < 48; j++) {
      const sy = Math.floor(y + ((j + 0.5) / 48 - 0.5) * size);
      for (let k = 0; k < 48; k++) {
        const sx = Math.floor(x + ((k + 0.5) / 48 - 0.5) * size);
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
        const src = (sy * width + sx) * 4;
        const dst = ((top + 4 + j) * w + left + 26 + k) * 4;
        out.writeUInt32LE(bgra.readUInt32LE(src), dst);
      }
    }
    const label = center.join(",");
    for (let n = 0; n < label.length; n++) {
      const glyph = digits[label[n] === "," ? 10 : Number(label[n])];
      for (let j = 0; j < 14; j++)
        for (let k = 0; k < 10; k++) {
          if (glyph[j >> 1] & (16 >> (k >> 1))) {
            const dst =
              ((top + 59 + j) * w + left + 51 - label.length * 6 + n * 12 + k) *
              4;
            out.writeUInt32LE(0xff101010, dst);
          }
        }
    }
  });
  const jpeg = nativeImage
    .createFromBitmap(out, { width: w, height: h })
    .toJPEG(92);
  return {
    url: "data:image/jpeg;base64," + jpeg.toString("base64"),
    centers: icons.map((i) => i.center),
  };
}
module.exports = { iconRows, iconDetail };

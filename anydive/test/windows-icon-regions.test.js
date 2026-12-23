const test = require("node:test");
const assert = require("node:assert/strict");
const { iconRegions } = require("../beta/icon-regions");

function picture(width, height, background) {
  const data = Buffer.alloc(width * height * 4, background);
  function paint(x, y, w, h, pixel) {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const color = typeof pixel === "function" ? pixel(i, j) : pixel;
        if (color === undefined) continue;
        const p = 4 * ((y + j) * width + x + i);
        for (let c = 0; c < 3; c++) data[p + c] = color[c] ?? color;
      }
  }
  return { data, paint, regions: () => iconRegions(data, width, height) };
}

test("Small taskbar icons stay distinct at 1080p and 1440p overview scales", () => {
  for (const source of [1920, 2560]) {
    for (const scale of [1, 1.25, 1.5]) {
      const size = Math.round((24 * scale * 1440) / source);
      const pitch = Math.round((44 * scale * 1440) / source);
      const top = 810 - Math.round((pitch + size) / 2);
      for (const bg of [23, 237]) {
        const img = picture(1440, 810, bg);
        const middle = (size - 1) / 2;
        img.paint(231, top, size, size, 255 - bg);
        img.paint(231 + pitch, top, size, size, (i, j) => {
          if ((i - middle) ** 2 + (j - middle) ** 2 <= (size / 2) ** 2)
            return i < middle ? [213, 58, 33] : [52, 185, 95];
        });
        img.paint(231 + pitch * 2, top, size, size, (i, j) => {
          if (i !== Math.floor(middle) && j !== Math.floor(middle))
            return [59, 100, 195];
        });
        for (let i = 4 * 1440 * (top - 5); i < img.data.length; i++)
          img.data[i] += ((i * 19) % 11) - 5;
        assert.deepEqual(
          img.regions(),
          [0, 1, 2].map((k) => ({
            x: 231 + pitch * k,
            y: top,
            width: size,
            height: size,
          })),
        );
      }
    }
  }
});

test("A narrow hover background preserves small icons at every sample offset", () => {
  for (const pad of [3, 4, 5]) {
    const img = picture(150, 60, 32);
    const expected = [];
    for (const x of [20, 51, 82]) {
      img.paint(x - pad, 20 - pad, 14 + 2 * pad, 14 + 2 * pad, 55);
      img.paint(x, 20, 14, 14, 192);
      expected.push({ x, y: 20, width: 14, height: 14 });
    }
    assert.deepEqual(img.regions(), expected);
  }
});

test("Irregular artwork and adjacent toolbar icons retain their own bounds", () => {
  const img = picture(600, 330, 239);
  img.paint(100, 25, 24, 22, (i, j) => {
    if ((i - 8) ** 2 + (j - 8) ** 2 <= 64) return [42, 170, 99];
    if ((i - 16) ** 2 + (j - 14) ** 2 <= 49) return [139, 12, 72];
  });
  img.paint(129, 26, 18, 18, 31);
  img.paint(154, 18, 34, 34, 159);
  assert.deepEqual(img.regions(), [
    { x: 154, y: 18, width: 34, height: 34 },
    { x: 100, y: 25, width: 24, height: 22 },
    { x: 129, y: 26, width: 18, height: 18 },
  ]);
});

test("Reject clipped, crowded, low contrast or non-icon geometry and texture", () => {
  const img = picture(500, 209, 148);
  img.paint(0, 4, 21, 21, 233);
  img.paint(31, 4, 20, 20, 33);
  img.paint(53, 4, 20, 20, 33);
  img.paint(91, 7, 21, 21, 155);
  img.paint(211, 9, 160, 30, 54);
  img.paint(96, 67, 92, 92, 54);
  img.paint(200, 100, 288, 1, 39);
  for (let i = 0; i < 30; i++) img.paint(15 * i + 5, 45, 8, 12, 244);
  let state = 1;
  for (let i = 4 * 500 * 165; i < img.data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    img.data[i] = state >>> 24;
  }
  assert.deepEqual(img.regions(), []);
});

test("Dense grids yield unique, bounded, deterministic regions", () => {
  const img = picture(500, 225, 246);
  for (let x = 10; x < 471; x += 29)
    for (let y = 10; y < 191; y += 30) img.paint(x, y, 20, 20, 43);
  const boxes = img.regions();
  assert.equal(boxes.length, 32);
  assert.equal(new Set(boxes.map((b) => b.x + "," + b.y)).size, 32);
  assert.deepEqual(img.regions(), boxes);
});

test("Invalid or oversized bitmaps yield no icon regions", () => {
  for (const args of [
    [null, 40, 40],
    [Buffer.alloc(80), 40, 40],
    [Buffer.alloc(6400), 40.5, 40],
    [Buffer.alloc(0), 0, 0],
    [Buffer.alloc(0), 8192, 8192],
  ])
    assert.deepEqual(iconRegions(...args), []);
});

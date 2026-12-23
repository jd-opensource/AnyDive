const test = require("node:test");
const assert = require("node:assert/strict");
const { visualCenters } = require("../app/windows/visual-centers");

function picture(width, height, background) {
  const data = Buffer.alloc(width * height * 4);
  function rect(x, y, w, h, color, radius = 0) {
    for (let j = 0; j < h; j++) {
      const dy = Math.max(0, radius - Math.min(j, h - j - 1));
      const inset = Math.round(radius - Math.sqrt(radius ** 2 - dy ** 2));
      for (let i = inset; i < w - inset; i++) {
        const p = ((y + j) * width + x + i) * 4;
        for (let c = 0; c < 3; c++) data[p + c] = color[c] ?? color;
        data[p + 3] = 255;
      }
    }
  }
  rect(0, 0, width, height, background);
  return {
    data,
    rect,
    centers: () => visualCenters(data, width, height),
    near(points, x, y) {
      assert(
        points.some(
          ([nx, ny]) =>
            Math.abs((nx * width) / 1000 - x) <= 2 &&
            Math.abs((ny * height) / 1000 - y) <= 2,
        ),
        JSON.stringify({ points, x, y }),
      );
    },
  };
}

test("Visual points use full-image coordinates for neighboring flat fills and outlined fields", () => {
  for (const [outer, border, fill, ink] of [
    [245, 183, 255, 35],
    [19, 73, 39, 218],
  ]) {
    const img = picture(900, 525, outer);
    img.rect(63, 101, 309, 29, border);
    img.rect(64, 102, 307, 27, fill);
    img.rect(91, 108, 90, 12, ink);
    img.rect(401, 96, 135, 40, [205, 101, 24], 8);
    img.rect(447, 109, 49, 12, 255);
    img.rect(543, 96, 121, 40, [24, 101, 205], 7);
    img.rect(757, 441, 102, 35, border);
    img.rect(758, 442, 100, 33, outer);
    // Perturb channels and tile brightness like compression noise.
    for (let i = 0; i < img.data.length; i++) {
      if (i % 4 === 3) continue;
      const jitter = ((i * 19) % 11) - 5 + (Math.floor(i / 32) % 4);
      img.data[i] = Math.min(255, Math.max(0, img.data[i] + jitter));
    }
    const points = img.centers();
    assert.equal(points.length, 4, JSON.stringify(points));
    img.near(points, 217.5, 115.5);
    img.near(points, 468.5, 116);
    img.near(points, 603.5, 116);
    img.near(points, 808, 458.5);
  }
});

test("A stack of outlined buttons has no points in the gaps", () => {
  const img = picture(870, 430, 245);
  for (const top of [41, 86, 131, 176]) {
    img.rect(611, top, 116, 34, 144);
    img.rect(612, top + 1, 114, 32, 250);
    img.rect(645, top + 10, 48, 12, 51);
  }
  const points = img.centers();
  assert.equal(points.length, 4);
  for (const y of [58, 103, 148, 193]) img.near(points, 669, y);
});

test("Low-contrast fills remain distinct and local verification ignores distant changes", () => {
  const { changedAt } = require("../app/windows/visual-centers");
  const img = picture(960, 540, 255);
  for (const y of [75, 135, 195]) img.rect(628, y, 229, 42, [248, 243, 238]);
  const points = img.centers();
  assert.equal(points.length, 3);
  for (const y of [96, 156, 216]) img.near(points, 742, y);
  const before = { centers: [[500, 500]], sample: Buffer.alloc(320 * 200 * 4) };
  const after = { centers: [[502, 501]], sample: Buffer.from(before.sample) };
  after.sample.fill(128, 0, 16000);
  assert(!changedAt(before, after, 500, 500));
  after.sample.fill(128, 320 * 4 * 99, 320 * 4 * 102);
  assert(changedAt(before, after, 500, 500));
  assert(
    changedAt({ ...before, centers: [] }, { ...after, centers: [] }, 500, 500),
  );
});
test("Empty frames, isolated lines, small glyphs and texture have no visual points", () => {
  const img = picture(500, 250, 128);
  assert.deepEqual(img.centers(), []);
  img.rect(10, 20, 466, 1, 45);
  img.rect(10, 54, 466, 1, 45);
  for (let i = 0; i < 32; i++) img.rect(23 + i * 14, 31, 9, 12, 36);
  let state = 1;
  for (let i = 500 * 4 * 90; i < img.data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    if (i % 4 !== 3) img.data[i] = state >>> 24;
  }
  assert.deepEqual(img.centers(), []);
});

test("Visual points are bounded, unique and deterministic even on dense tables", () => {
  const img = picture(1440, 810, 250);
  for (let y = 15; y < 780; y += 42)
    for (let x = 30; x < 1320; x += 120) img.rect(x, y, 95, 30, 60);
  const points = img.centers();
  assert.equal(points.length, 24);
  assert.equal(new Set(points.map(String)).size, 24);
  assert.deepEqual(img.centers(), points);
  assert(points.flat().every((x) => Number.isInteger(x) && x > 0 && x < 1000));
});

test("Visual points reject invalid or oversized bitmap geometry", () => {
  for (const args of [
    [null, 40, 40],
    [Buffer.alloc(80), 40, 40],
    [Buffer.alloc(6400), 40.5, 40],
    [Buffer.alloc(0), 0, 0],
    [Buffer.alloc(0), 8192, 8192],
  ])
    assert.deepEqual(visualCenters(...args), []);
});

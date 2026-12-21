const { test } = require("node:test");
const assert = require("node:assert/strict");
const { discover, launch } = require("../app/applications");
const { platformAccess } = require("../app/controls/platform");
test("Windows discovery never inspects the Start menu or system paths", async () => {
  const catalog = await discover(
    "win32",
    new Proxy({}, { get: assert.fail }),
    "",
  );
  assert.equal(catalog.names.size, 0);
});
test(
  "Windows has no control adapter or direct launch fallback",
  { skip: process.platform !== "win32" },
  async () => {
    const access = platformAccess();
    assert.equal(access.adapter, null);
    for (const action of ["snapshot", "press", "write"])
      assert.equal(await access.run(action), null);
    await assert.rejects(
      launch({
        get path() {
          assert.fail("read launcher path");
        },
      }),
      /visual input/,
    );
  },
);
test("The visual tool rejects local-only operations", () => {
  const { tool, validate } = require("../app/vision-desktop");
  for (const action of ["open", "create_text", "copy_region", "record"]) {
    assert(
      !tool.parameters.properties.steps.items.properties.action.enum.includes(
        action,
      ),
    );
    assert.throws(() => validate([{ action, text: "Example" }]));
  }
});

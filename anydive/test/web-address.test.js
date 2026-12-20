const test = require("node:test");
const assert = require("node:assert/strict");
const { webAddress, openWebsite } = require("../app/web-address");
const { plan } = require("../app/freefall/plan");
const { validateScope } = require("../app/windows/scope");

test("website actions only dispatch explicit HTTP(S) URLs to the OS default browser", async () => {
  const opened = [];
  const shell = { openExternal: async (url) => opened.push(url) };
  assert.equal(
    webAddress("HTTPS://SCHOLAR.GOOGLE.COM"),
    "https://scholar.google.com/",
  );
  await openWebsite("https://scholar.google.com/", shell);
  assert.deepEqual(opened, ["https://scholar.google.com/"]);
  for (const url of [
    "file:///tmp/secret",
    "javascript:alert(1)",
    "x-apple.systempreferences:any",
    "/tmp/file",
    "https://user:secret@example.com",
    "https://example.com/\nsecret",
    "https://example.com/\u200b",
    "https://example.com/\\secret",
    "example.com",
    "https://",
    null,
  ])
    await assert.rejects(openWebsite(url, shell));
  assert.equal(opened.length, 1);
  await assert.rejects(
    openWebsite("https://example.com/", {
      openExternal: async () => {
        throw Error("private vendor error");
      },
    }),
    { message: "Could not ask the default browser to open this page." },
  );
});

test("website previews never dispatch and cannot escape visual or window scope", () => {
  const steps = [{ action: "open_url", text: "https://scholar.google.com/" }];
  const preview = plan(steps, { tr: (s) => s, dryRun: true });
  assert.deepEqual(preview.marks, []);
  assert.equal(preview.direct, undefined);
  assert.match(preview.message, /Preview · No actions sent/);
  assert.match(
    preview.message,
    /Open website · https:\/\/scholar.google.com\//,
  );
  assert.throws(() => validateScope(steps), /leave the selected window/);
  assert.throws(() =>
    plan(steps, { tr: (s) => s, visual: true, dryRun: false }),
  );
});

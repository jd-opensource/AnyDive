const path = require("node:path").win32;
const { setTimeout: delay } = require("node:timers/promises");
const { normalize, launch } = require("../applications");

// Only the user's leading launch request can select a local shortcut. Do not
// infer applications from model output, quoted content or arbitrary mentions.
function requestedApp(input, language) {
  const text = input.trim();
  const english =
    /^(?:please\s+)?open\s+(?:the\s+)?(.+?)(?:,\s*|\s+and\s+)(?=\S)/i.exec(
      text,
    );
  if (english) return normalize(english[1]);
  if (!["auto", "zh", "zh-Hans", "zh-Hant", undefined].includes(language))
    return;
  const chinese =
    /^(?:请|請)?(?:帮我|幫我)?(?:打开|打開|启动|啟動)\s*(.+?)\s*(?=[，,。]|然后|然後|并|並|给|給|搜索|查找)/u.exec(
      text,
    );
  if (chinese) return normalize(chinese[1]);
}

function shortcutTarget(entry, shell) {
  if (!entry || !/\.lnk$/i.test(entry.path)) return;
  try {
    const { target, args } = shell.readShortcutLink(entry.path);
    if (!args && /^[a-z]:\\.*\.exe$/i.test(target))
      return path.normalize(target).toLowerCase();
  } catch {
    // Indirect and packaged Start entries cannot be matched by executable.
  }
}

async function activateApp(entry, target, shell, api, check) {
  const matches = (h) => {
    const pid = h && api.pid(h);
    if (!pid || pid === process.pid) return false;
    const file = api.executable(pid);
    return !!file && path.normalize(file).toLowerCase() === target;
  };
  const current = () => {
    const handle = api.active();
    if (matches(handle) && api.bounds(handle)) return handle;
  };
  await check();
  let handle = current();
  if (!handle) {
    await check();
    const existing = [...api.windows()].filter(matches);
    if (existing.length) {
      if (
        new Set(existing.map((h) => api.pid(h))).size !== 1 ||
        !matches(existing[0])
      )
        throw Error("Select the requested window before continuing.");
      api.restore(existing[0]);
      api.focus(existing[0]);
    } else {
      if (shortcutTarget(entry, shell) !== target)
        throw Error("Application changed. Try again.");
      await launch(entry, undefined, shell);
    }
    for (let i = 0; i < 60; i++) {
      await delay(50);
      await check();
      handle = current();
      if (handle) break;
    }
  }
  if (!handle)
    throw Error("Could not bring the requested app to the foreground.");
  const pid = api.pid(handle),
    bounds = api.bounds(handle);
  if (!bounds || !pid)
    throw Error("Could not bring the requested app to the foreground.");
  return {
    bounds,
    check(point) {
      const now = api.bounds(handle);
      if (
        handle !== api.active() ||
        api.pid(handle) !== pid ||
        !now ||
        Object.keys(bounds).some((key) => now[key] !== bounds[key]) ||
        (point && api.at(point) !== handle)
      )
        throw Error("The requested app lost focus or the target is covered.");
    },
  };
}

module.exports = { requestedApp, shortcutTarget, activateApp };

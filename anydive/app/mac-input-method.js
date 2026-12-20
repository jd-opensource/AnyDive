// Public macOS Text Input Source APIs. No vendor process, menu or private API.
const patterns = {
  wechat: /wechat|wetype|微信/i,
  sogou: /sogou|搜狗/i,
  iflytek: /iflytek|iflyinput|xunfei|讯飞/i,
  baidu: /baidu|百度/i,
};
let binding;
function nativeInputSources() {
  if (binding) return binding;
  const ffi = require("koffi");
  const carbon = ffi.load("/System/Library/Frameworks/Carbon.framework/Carbon");
  const cf = ffi.load(
    "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
  );
  const list = carbon.func("void *TISCreateInputSourceList(void *, bool)");
  const current = carbon.func("void *TISCopyCurrentKeyboardInputSource(void)");
  const property = carbon.func(
    "void *TISGetInputSourceProperty(void *, void *)",
  );
  const select = carbon.func("int32_t TISSelectInputSource(void *)");
  const release = cf.func("void CFRelease(void *)");
  const count = cf.func("long CFArrayGetCount(void *)");
  const at = cf.func("void *CFArrayGetValueAtIndex(void *, long)");
  const string = cf.func(
    "bool CFStringGetCString(void *, void *, long, uint32_t)",
  );
  const boolean = cf.func("bool CFBooleanGetValue(void *)");
  const equal = cf.func("bool CFEqual(void *, void *)");
  const keyboardCategory = ffi.decode(
    carbon.symbol("kTISCategoryKeyboardInputSource"),
    "void *",
  );
  const keys = Object.fromEntries(
    [
      "InputSourceID",
      "LocalizedName",
      "InputSourceCategory",
      "InputSourceIsSelectCapable",
      "InputSourceIsEnabled",
    ].map((key) => [
      key,
      ffi.decode(carbon.symbol("kTISProperty" + key), "void *"),
    ]),
  );
  const text = (source, key) => {
    const value = property(source, keys[key]);
    const buffer = Buffer.alloc(4096);
    if (!value || !string(value, buffer, buffer.length, 0x08000100)) return "";
    return buffer.toString("utf8", 0, buffer.indexOf(0));
  };
  const flag = (source, key) => {
    const value = property(source, keys[key]);
    return !!value && boolean(value);
  };
  const enumerate = (visit) => {
    const sources = list(null, false);
    if (!sources) throw Error("macOS input sources unavailable");
    try {
      const size = Math.min(count(sources), 512);
      for (let i = 0; i < size; i++) {
        const source = at(sources, i);
        const category = property(source, keys.InputSourceCategory);
        if (
          !category ||
          !equal(category, keyboardCategory) ||
          !flag(source, "InputSourceIsEnabled") ||
          !flag(source, "InputSourceIsSelectCapable")
        )
          continue;
        if (
          visit(source, {
            id: text(source, "InputSourceID"),
            name: text(source, "LocalizedName"),
          })
        )
          break;
      }
    } finally {
      release(sources);
    }
  };
  return (binding = {
    list() {
      const result = [];
      enumerate((_, source) => {
        result.push(source);
      });
      return result;
    },
    current() {
      const source = current();
      if (!source) return "";
      try {
        return text(source, "InputSourceID");
      } finally {
        release(source);
      }
    },
    select(id) {
      let selected = false;
      enumerate((source, entry) => {
        if (entry.id !== id) return false;
        selected = select(source) === 0;
        return true;
      });
      return selected;
    },
  });
}

function activateInputMethod(method, backend) {
  const pattern = Object.hasOwn(patterns, method) ? patterns[method] : null;
  // Standalone text tools and the generic choice do not change the keyboard.
  if (!pattern) return null;
  backend ??= nativeInputSources();
  const candidates = backend
    .list()
    .filter((source) => pattern.test(source.id + " " + source.name));
  const current = backend.current();
  const source =
    candidates.find((entry) => entry.id === current) || candidates[0];
  if (!source) return { available: false };
  if (source.id === current)
    return { available: true, changed: false, ...source };
  const selected = backend.select(source.id);
  const active = candidates.find((entry) => entry.id === backend.current());
  if (!selected || !active)
    throw Error(
      "Could not switch input method. Select it in the macOS menu bar, or disable automatic switching in AnyDive Settings.",
    );
  return { available: true, changed: true, ...active };
}

module.exports = { nativeInputSources, activateInputMethod };

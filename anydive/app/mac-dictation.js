// AppKit supplies the Dictation menu item and its target. Invoke that item,
// rather than synthesizing a user-configurable keyboard shortcut or sending
// startDictation: to a responder that may not implement it.
function nativeMenus() {
  const ffi = require("koffi");
  const objc = ffi.load("/usr/lib/libobjc.A.dylib");
  const getClass = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const selectorName = objc.func("const char *sel_getName(void *)");
  const object = objc.func("void *objc_msgSend(void *, void *)");
  const integer = objc.func("long objc_msgSend(void *, void *)");
  const bool = objc.func("bool objc_msgSend(void *, void *)");
  const itemAt = objc.func("void *objc_msgSend(void *, void *, long)");
  const perform = objc.func("void objc_msgSend(void *, void *, long)");
  const update = objc.func("void objc_msgSend(void *, void *)");
  const app = object(getClass("NSApplication"), selector("sharedApplication"));
  return {
    root: object(app, selector("mainMenu")),
    items(menu) {
      update(menu, selector("update"));
      const count = integer(menu, selector("numberOfItems"));
      return Array.from({ length: count }, (_, index) => {
        const item = itemAt(menu, selector("itemAtIndex:"), index);
        const action = object(item, selector("action"));
        return {
          action: action ? selectorName(action) : "",
          enabled: bool(item, selector("isEnabled")),
          submenu: object(item, selector("submenu")),
          perform: () =>
            perform(menu, selector("performActionForItemAtIndex:"), index),
        };
      });
    },
  };
}

function startMacDictation(menus = nativeMenus()) {
  function find(menu, depth = 0) {
    if (!menu || depth > 8) return false;
    for (const item of menus.items(menu)) {
      if (item.action === "startDictation:" && item.enabled) {
        item.perform();
        return true;
      }
      if (item.submenu && find(item.submenu, depth + 1)) return true;
    }
    return false;
  }
  return find(menus.root);
}

module.exports = { startMacDictation };

const test = require("node:test");
const assert = require("node:assert/strict");
const { activateInputMethod } = require("../app/mac-input-method");

test("selects only the requested enabled input method through the OS", () => {
  for (const [method, id, name] of [
    ["wechat", "com.tencent.inputmethod.wetype.pinyin", "微信输入法"],
    ["sogou", "com.sogou.inputmethod.sogou", "搜狗拼音"],
    ["iflytek", "example.inputmethod", "讯飞输入法"],
    ["baidu", "com.baidu.inputmethod.BaiduInput", "Baidu Pinyin"],
  ]) {
    let selected = "com.apple.keylayout.ABC";
    const backend = {
      list: () => [
        { id: selected, name: "ABC" },
        { id, name },
      ],
      current: () => selected,
      select(value) {
        selected = value;
        return true;
      },
    };
    assert.deepEqual(activateInputMethod(method, backend), {
      available: true,
      changed: true,
      id,
      name,
    });
    backend.select = assert.fail;
    assert.equal(activateInputMethod(method, backend).changed, false);
  }
});

test("missing or rejected input methods never fall back to another vendor", () => {
  const backend = {
    list: () => [{ id: "com.sogou.inputmethod.sogou", name: "搜狗" }],
    current: () => "com.apple.keylayout.ABC",
    select: assert.fail,
  };
  assert.deepEqual(activateInputMethod("wechat", backend), {
    available: false,
  });
  backend.select = () => false;
  assert.throws(
    () => activateInputMethod("sogou", backend),
    /Could not switch/,
  );
  backend.select = () => true;
  assert.throws(
    () => activateInputMethod("sogou", backend),
    /Could not switch/,
  );
  for (const method of ["system", "typeless", "windows", "constructor"])
    assert.equal(activateInputMethod(method, { list: assert.fail }), null);
});

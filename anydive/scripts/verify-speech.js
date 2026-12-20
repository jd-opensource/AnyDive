// Exercise the shipped C ABI on each macOS architecture without requesting
// privacy consent or using a runner's microphone.
const assert = require("node:assert/strict");
const ffi = require("koffi");
const lib = ffi.load(process.argv[2]);
const begin = lib.func("bool anydive_speech_begin(uint32_t, uint32_t)");
const audio = lib.func(
  "bool anydive_speech_audio(uint32_t, uint32_t, const void *, int32_t)",
);
const read = lib.func(
  "int32_t anydive_speech_read(uint32_t, _Out_ void *, int32_t)",
);
const end = lib.func("void anydive_speech_end(uint32_t, uint32_t)");
const cancel = lib.func("void anydive_speech_cancel(uint32_t)");
const close = lib.func("void anydive_speech_close(uint32_t)");
const context = lib.func(
  "int32_t anydive_speech_context(uint32_t, const char *)",
);
const romanize = lib.func(
  "int32_t anydive_speech_romanize(const char *, _Out_ void *, int32_t)",
);
lib.func("void anydive_speech_open(uint32_t, const char *, bool)");
const info = lib.func(
  "int32_t anydive_speech_info(const char *, _Out_ void *, int32_t)",
);
const infoBuffer = Buffer.alloc(65536);
const size = info("zh-CN", infoBuffer, infoBuffer.length);
assert.ok(size > 0 && size < infoBuffer.length);
const capability = JSON.parse(infoBuffer.toString("utf8", 0, size));
assert.equal(typeof capability.supported, "boolean");
assert.equal(typeof capability.onDeviceSupported, "boolean");
assert.ok(Array.isArray(capability.languages));
assert.equal(begin(1, 1), false);
assert.equal(context(1, '["Wenqi Shao","Google Scholar"]'), -1);
assert.equal(context(1, "invalid"), -1);
const romanBuffer = Buffer.alloc(2048);
const romanSize = romanize("邵文琪", romanBuffer, romanBuffer.length);
assert.ok(romanSize > 0 && romanSize < romanBuffer.length);
assert.deepEqual(JSON.parse(romanBuffer.toString("utf8", 0, romanSize)), [
  "shao",
  "wen",
  "qi",
]);
assert.equal(romanize("", romanBuffer, romanBuffer.length), -1);
assert.equal(audio(1, 1, Buffer.alloc(960), 480), false);
assert.equal(audio(1, 1, Buffer.alloc(960), 0), false);
assert.equal(read(1, Buffer.alloc(65536), 65536), 0);
end(1, 1);
cancel(1);
close(1);
close(1);
console.log("Speech native ABI verified · " + process.arch);

function webAddress(value) {
  if (
    typeof value !== "string" ||
    value.length > 5000 ||
    !/^https?:\/\//i.test(value) ||
    /[\s\\\p{Cc}\p{Cf}]/u.test(value)
  )
    throw Error("Use a complete HTTP or HTTPS website address.");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("Use a complete HTTP or HTTPS website address.");
  }
  if (!url.hostname || url.username || url.password)
    throw Error("Use a website address without embedded credentials.");
  return url.href;
}
async function openWebsite(value, shell) {
  const url = webAddress(value);
  try {
    await shell.openExternal(url);
  } catch {
    throw Error("Could not ask the default browser to open this page.");
  }
}
module.exports = { webAddress, openWebsite };

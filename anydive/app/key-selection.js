// Share selection rules between encrypted storage and the settings renderer.
function keyScope(provider, model = "", baseUrl = "") {
  return JSON.stringify([provider === "custom" ? baseUrl : "", model]);
}
function connectionKeys(credential, provider, baseUrl) {
  return (credential?.profiles || []).filter(
    (entry) => provider !== "custom" || entry.baseUrl === baseUrl,
  );
}
function rememberedKey(credential, provider, model, baseUrl) {
  const profiles = connectionKeys(credential, provider, baseUrl);
  for (const scope of [
    keyScope(provider, model, baseUrl),
    keyScope(provider, "", baseUrl),
  ]) {
    if (Object.hasOwn(credential?.selections || {}, scope)) {
      const id = credential.selections[scope];
      return profiles.some((entry) => entry.id === id) ? id : "";
    }
  }
  // An explicit empty selection must survive deletion and restart.
  if (credential?.active === "") return "";
  return profiles.some((entry) => entry.id === credential?.active)
    ? credential.active
    : profiles[0]?.id || "";
}
if (typeof module !== "undefined")
  module.exports = { keyScope, connectionKeys, rememberedKey };

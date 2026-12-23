// Renderer has public connection metadata only. Secrets stay in the main process.
const pilotAccountsUI = (() => {
  const word = (cn, en) => (pilotZh() ? cn : en);
  const saved = () => prefs.pilotAccounts || [];
  const host = (role) => $(role + "Host").value;
  const id = (role, h, root) => JSON.stringify([role, h, root]);
  const keyField = (role) =>
    role === "vision"
      ? visionHost() === "direct"
        ? "key"
        : "pilotKey"
      : customSpeech()
        ? "customPilotKey"
        : gatewaySelected()
          ? "gatewaySpeechKey"
          : "deepseekSpeechKey";
  function base(role) {
    const h = host(role);
    if (h === "gateway") return prefs.pilotLines[$("gatewayLine").value];
    if (h !== "compatible" && h !== "direct")
      return role === "vision"
        ? prefs.pilotPresets[h]?.base
        : h === "official"
          ? openAIBase
          : "";
    let value = $(role + "Base").value.trim();
    try {
      if (role === "voice")
        return normalizeBaseUrl(
          value.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:"),
        ).replace(/\/realtime$/, "");
      return normalizeBaseUrl(value);
    } catch {
      return "";
    }
  }
  function current(role) {
    const scope = id(role, host(role), base(role));
    return saved().find((r) => id(r.role, r.host, r.base) === scope);
  }
  function directEnv() {
    return (
      prefs.credentials.deepseek.officialEnv &&
      base("vision") === prefs.pilotPresets.direct.base
    );
  }
  function has(role) {
    if (current(role)?.saved) return true;
    if (role === "vision") {
      if (host(role) === "direct")
        return (
          directEnv() ||
          (directKeyMatchesBase() && prefs.credentials.deepseek.available)
        );
      return (
        prefs.pilotKeyReady &&
        host(role) === prefs.pilotVision.host &&
        base(role) === prefs.pilotVision.base
      );
    }
    if (customSpeech())
      return (
        prefs.customVoiceReady && base(role) === prefs.customPilotVoice?.base
      );
    if (gatewaySelected())
      return (
        prefs.gatewayVoiceReady && $("gatewayLine").value === prefs.gatewayLine
      );
    return prefs.deepseekVoiceReady;
  }
  function reset() {
    for (const role of ["vision", "voice"]) {
      const select = $(role + "Saved"),
        label = word("已存接口", "Saved endpoints");
      select.setAttribute("aria-label", label);
      const options = saved()
        .filter((r) => r.role === role && r.host === "compatible")
        .map((r) => {
          const option = new Option(
            r.model +
              " · " +
              new URL(r.base).host +
              " · " +
              r.base.split("/").slice(-2).join("/"),
            r.base,
          );
          option.title = r.base;
          return option;
        });
      select.replaceChildren(new Option(label + "…", ""), ...options);
      select.onchange = () => {
        if (!select.value) return;
        const target = select.value;
        select.value = "";
        $(role + "Base").value = target;
        changed(role);
        restore(role);
        renderPilotModels();
      };
      $(role + "Remember").dataset.scope = "";
      $(role + "Remember").onchange = () => render(role);
      $(role + "Forget").onclick = () => forget(role);
    }
  }
  function restore(role) {
    const h = host(role);
    if (h === "compatible" && !$(role + "Base").value.trim()) {
      const first = saved().find((r) => r.host === h && r.role === role);
      if (first) $(role + "Base").value = first.base;
    }
    const r = current(role);
    if (role === "vision") fillVision(r?.model);
    else {
      fillVoice();
      if (customSpeech()) $("voiceManual").value = r?.model || "";
      else if (
        r?.model &&
        Array.from($("voiceChoice").options).some((o) => o.value === r.model)
      )
        $("voiceChoice").value = r.model;
    }
  }
  function render(role) {
    const h = host(role),
      field = $(keyField(role)),
      remember = $(role + "Remember"),
      del = $(role + "Forget"),
      notice = $(role + "Notice");
    if (h === "direct") {
      field.disabled = !!directEnv();
      if (field.disabled)
        field.placeholder = tr("Using {variable}", {
          variable: "DEEPSEEK_API_KEY",
        });
    }
    if (h === "compatible" || h === "direct")
      $(role + "Base").dataset.endpoint = base(role);
    const active =
      !["apple", "off", "ollama"].includes(h) &&
      !(role === "vision" && h === "direct" && directEnv());
    $(role + "Saved").hidden =
      h !== "compatible" || $(role + "Saved").options.length < 2;
    $(role + "KeyOptions").hidden = !active;
    notice.hidden = true;
    if (!active) return;
    const scope = id(role, h, base(role)),
      row = current(role);
    if (remember.dataset.scope !== scope) {
      remember.dataset.scope = scope;
      remember.checked = row?.remember !== false;
      delete del.dataset.confirm;
    }
    $(role + "RememberText").textContent = word("记住密钥", "Remember key");
    del.hidden = !row?.saved;
    del.textContent =
      del.dataset.confirm === scope
        ? word("确认删除", "Confirm removal")
        : word("删除已存密钥", "Remove saved key");
    const text = row?.saved
      ? word("已加密保存，留空沿用", "Saved · leave blank to reuse")
      : has(role)
        ? word("已配置，留空沿用", "Configured · leave blank to reuse")
        : word("输入密钥", "Enter API key");
    if (field.placeholder !== text) field.placeholder = text;
    if (!remember.checked) {
      notice.hidden = false;
      notice.textContent = row?.saved
        ? word(
            "保存后删除此接口的已存密钥，仅本次使用。",
            "Saving removes this stored key and keeps it for this session only.",
          )
        : word("仅本次使用，退出后清除。", "For this session only.");
    }
  }
  function changed(role) {
    const field = $(role + "Base"),
      next = base(role);
    if (field.dataset.endpoint === next) return;
    $(keyField(role)).value = "";
    field.dataset.endpoint = next;
    if (host(role) === "direct") $("remove").hidden = true;
    render(role);
  }
  async function forget(role) {
    const row = current(role);
    if (!row?.saved) return;
    const button = $(role + "Forget"),
      scope = id(role, row.host, row.base);
    if (button.dataset.confirm !== scope) {
      button.dataset.confirm = scope;
      render(role);
      return;
    }
    button.disabled = true;
    try {
      prefs = await anydive.invoke("forgetPilotKey", scope);
      if ($(role + "Remember").dataset.scope === scope) {
        $(keyField(role)).value = "";
        $(role + "Remember").dataset.scope = "";
      }
      render(role);
      refresh();
    } catch (e) {
      warning(message(e));
    } finally {
      button.disabled = false;
    }
  }
  return { reset, restore, current, render, has, changed };
})();

const windowsBar = (() => {
  let expanded = sessionStorage.getItem("expanded") !== "false";
  const layout = () => {
    const mode = busy ? "activity" : expanded ? "composer" : "compact";
    panel.dataset.mode = mode;
    $("activity").hidden = !busy;
    $("expand").hidden = busy;
    $("expand").setAttribute("aria-expanded", String(expanded));
    $("runTask").hidden = $("targetRow").hidden = busy || !expanded;
    $("runTask").disabled = !input.value.trim();
    $("scope").disabled = voice;
    $("apps").disabled = voice || !!prefs.selectedWindow;
    $("apps").title = tr(
      prefs.selectedWindow
        ? "Select Entire desktop to open another app."
        : "Open an installed app",
    );
    if (!expanded || busy || voice) closeList();
    resizeBar();
  };
  let generation = 0;
  function closeList() {
    generation++;
    $("windowsList").hidden = true;
    $("windowsChoices").replaceChildren();
    $("apps").setAttribute("aria-expanded", "false");
    $("scope").setAttribute("aria-expanded", "false");
  }
  function toggle() {
    expanded = !expanded;
    sessionStorage.setItem("expanded", String(expanded));
    layout();
    input.focus();
  }
  async function choose(apps) {
    const trigger = $(apps ? "apps" : "scope");
    const visible = trigger.getAttribute("aria-expanded") === "true";
    closeList();
    if (visible) return;
    const id = generation;
    try {
      const entries = await anydive.invoke(
        apps ? "windows:apps" : "windows:list",
      );
      if (
        id !== generation ||
        busy ||
        voice ||
        !expanded ||
        !$("settings").hidden
      )
        return;
      const targets = apps
        ? entries.map((name) => ({ name }))
        : [{ id: null, name: tr("Entire desktop") }, ...entries];
      const search = $("findWindow"),
        list = $("windowsChoices");
      search.value = "";
      search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        list.replaceChildren();
        for (const item of targets) {
          if (!item.name.toLowerCase().includes(query)) continue;
          const entry = document.createElement("button");
          entry.textContent = entry.title = item.name;
          entry.onclick = async () => {
            closeList();
            if (apps) {
              input.value = "open " + item.name;
              refresh();
              input.focus();
              return;
            }
            try {
              setTarget(await anydive.invoke("windows:select", item.id));
            } catch (e) {
              fail(e);
            }
          };
          list.append(entry);
        }
      };
      search.onkeydown = (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter" || e.key === "ArrowDown") {
          e.preventDefault();
          if (e.key === "Enter") list.firstElementChild?.click();
          else list.firstElementChild?.focus();
        }
      };
      search.oninput();
      $("windowsList").hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      search.focus();
    } catch (e) {
      fail(e);
    }
  }
  function init() {
    if (panel.classList.contains("windows")) return;
    panel.classList.add("windows");
    $("vision").remove();
    document.addEventListener(
      "keydown",
      (event) => {
        if (
          !event.isComposing &&
          event.key === "Escape" &&
          !$("windowsList").hidden
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeList();
          input.focus();
        }
      },
      true,
    );
    $("expand").onclick = toggle;
    $("runTask").onclick = () => $("command").requestSubmit();
    // The native takeover guard sees Enter as held until keyup. Keep the
    // keystroke in the composer, including repeats, before handing off focus.
    let submitting = false;
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing || !input.value.trim()) return;
      e.preventDefault();
      if (!e.repeat) submitting = true;
    });
    input.addEventListener("keyup", (e) => {
      if (e.key !== "Enter" || !submitting) return;
      submitting = false;
      if (!e.isComposing && input.value.trim()) $("command").requestSubmit();
    });
    input.addEventListener("blur", () => (submitting = false));
    input.addEventListener("input", () => (submitting = false));
    $("scope").onclick = () => choose(false);
    $("apps").onclick = () => choose(true);
    input.addEventListener("focus", closeList);
    $("gear").addEventListener("click", closeList);
  }
  function setTarget(name) {
    prefs.selectedWindow = name;
    refresh();
    $("scope").classList.toggle("bound", !!name);
    input.focus();
  }
  function update() {
    $("scope").firstElementChild.textContent =
      prefs.selectedWindow || tr("Entire desktop");
    if (!busy) {
      $("verb").textContent = tr("Working");
      $("progress").textContent = "";
    }
    layout();
  }
  function action(name) {
    $("verb").textContent = tr(prefs.dryRun ? "Preview" : "Control");
    $("progress").textContent = tr(
      {
        click: "Click",
        double: "Double-click",
        double_click: "Double-click",
        right: "Right-click",
        right_click: "Right-click",
        type: "Type text",
        paste: "Type text",
        scroll: "Scroll",
        press: "Press keys",
        hotkey: "Press keys",
        move: "Move pointer",
        wait: "Wait",
        open: "Open",
      }[name] || "Working",
    );
  }
  function status(text) {
    if (!busy) return;
    $("verb").textContent = tr(prefs.dryRun ? "Preview" : "Control");
    $("progress").textContent = text || tr("Working");
  }
  return { init, update, action, status };
})();

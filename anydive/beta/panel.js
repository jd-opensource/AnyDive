(() => {
  const styles = document.createElement("link");
  styles.rel = "stylesheet";
  styles.href = "../beta/panel.css";
  document.head.append(styles);
  function add(parent, tag, cls, label = "") {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = label;
    parent.append(node);
    return node;
  }
  function button(parent, cls, label, action) {
    const node = add(parent, "button", cls, label);
    node.type = "button";
    node.onclick = action;
    // Do not hand a held Enter key to whichever app comes to the foreground.
    node.onkeydown = (e) => {
      if (e.key === "Enter") e.preventDefault();
    };
    node.onkeyup = (e) => {
      if (e.key === "Enter" && !e.isComposing) node.click();
    };
    return node;
  }
  const lab = add(panel, "section", "betaLab");
  lab.id = "betaPanel";
  const head = add(lab, "div", "betaHead");
  const fold = button(head, "betaFold", "真机测试", () => {
    expanded = !expanded;
    render();
  });
  const model = button(head, "betaModel", "", () => openSettings());
  model.title = "打开设置切换视觉模型";
  const body = add(lab, "div", "betaBody");
  const message = add(lab, "div", "betaMessage");
  message.setAttribute("role", "status");
  let expanded = true,
    data,
    paused,
    locked = false,
    wasReady = false,
    generation = 0,
    tab = "cases";
  const call = (op, arg) => anydive.invoke("windows:beta", op, arg);
  async function change(op, arg) {
    if (locked) return;
    const token = ++generation;
    if (op !== "read") locked = true;
    if (op === "start") {
      tab = "recent";
      body.scrollTop = 0;
    }
    try {
      const result = await call(op, arg);
      if (token !== generation) return;
      if (op !== "start") {
        data = result;
        if (!data.recent.length && !busy) tab = "cases";
      }
    } catch (e) {
      fail(e);
    } finally {
      locked = false;
      render();
      if (op === "start" && !busy) void change("read");
    }
  }
  function render() {
    const current =
      prefs.provider === "deepseek"
        ? prefs.pilotVision?.model
        : prefs.models?.[prefs.provider];
    const connection =
      prefs.provider === "deepseek"
        ? prefs.pilotVision?.host === "gateway"
          ? "OhMyGPT 网关"
          : "DeepSeek 官方"
        : prefs.provider === "custom"
          ? "自定义网关"
          : prefs.provider;
    fold.textContent = "BETA   ·   真机测试 " + (expanded ? "⌃" : "⌄");
    fold.setAttribute("aria-expanded", String(expanded));
    model.textContent = current ? `${current} · ${connection}` : "配置模型";
    model.title = `当前连接：${connection}，点击打开模型和连接设置`;
    model.setAttribute(
      "aria-label",
      `当前模型 ${current || "未配置"}，${connection}。打开模型和连接设置`,
    );
    body.hidden = !expanded;
    message.hidden = !expanded;
    if (!expanded || !data) return;
    message.textContent =
      "点击用例即向模型发送当前范围的截图并自动操作键鼠。Esc 暂停。" +
      (!data.enabled
        ? "记录已暂停。"
        : data.durable
          ? "轨迹仅存本机。"
          : "记录仅本次运行可见。");
    body.replaceChildren();
    if (paused) {
      add(
        body,
        "div",
        "betaHold",
        "点“继续”保留上下文。结束任务后才能换窗口或换题。",
      );
    } else if (input.value.trim())
      add(body, "div", "betaHold", "请先处理输入框中的文字。");
    const nav = add(body, "div", "betaNav");
    for (const [key, text] of [
      ["cases", "用例  " + data.deck.length],
      ["recent", "实测记录  " + data.recent.length],
    ]) {
      const t = button(nav, "", text, () => {
        tab = key;
        body.scrollTop = 0;
        render();
      });
      t.setAttribute("aria-pressed", String(tab === key));
    }
    add(
      nav,
      "span",
      "",
      tab === "cases" ? "按真实界面人工核对" : "以实际界面为准",
    );
    if (tab === "cases") {
      const deck = add(body, "div", "betaDeck");
      for (const item of data.deck) {
        const card = add(deck, "article", "betaCard");
        const line = add(card, "div", "betaLine");
        add(line, "strong", "", item.title);
        add(line, "span", "betaSkill", item.skill || "桌面任务");
        add(card, "p", "betaGoal", item.goal || item.prompt);
        add(card, "p", "betaCaseCheck", "验收 · " + item.check);
        if (item.participation)
          add(
            card,
            "p",
            "betaParticipation",
            "你需要参与 · " + item.participation,
          );
        const details = add(card, "details", "betaSteps");
        add(details, "summary", "", "查看步骤");
        const list = add(details, "ol", "betaStepList");
        for (const phase of item.phases || []) add(list, "li", "", phase);
        const blocked = prefs.selectedWindow && !item.scoped;
        const run = button(
          card,
          "betaRun",
          blocked ? "需先选择整个桌面" : "开始测试",
          () => change("start", { id: item.id, seed: item.seed }),
        );
        run.disabled = !!(
          busy ||
          voice ||
          waiting ||
          paused ||
          input.value.trim() ||
          blocked ||
          locked
        );
        if (blocked) run.title = "用例会切换不同应用，请先手动选择整个桌面范围";
        else if (paused) run.title = "先在上方继续当前任务，再开始用例";
        else if (input.value.trim()) run.title = "先处理输入框里的内容";
        run.setAttribute("aria-label", "开始测试：" + item.title);
      }
    } else {
      if (!data.recent.length)
        add(body, "p", "", "运行用例后可在这里标记结果。");
      for (const run of data.recent) {
        const row = add(body, "article", "betaResult");
        const line = add(row, "div", "betaLine");
        add(line, "strong", "", run.title);
        add(
          line,
          "span",
          "",
          run.model + " · " + new Date(run.time).toLocaleString(),
        );
        add(row, "div", "betaCheck", run.check);
        const actions = add(row, "div", "betaGrades");
        for (const grade of ["通过", "失败", "环境不符"]) {
          const btn = button(actions, "", grade, () =>
            change("grade", { runId: run.runId, grade }),
          );
          btn.disabled = !data.enabled || paused;
          btn.setAttribute("aria-pressed", String(grade === run.grade));
        }
        if (run.replayable !== false) {
          const again = button(actions, "betaAgain", "重新测试", () => {
            void change("start", { runId: run.runId });
          });
          const item = data.deck.find((c) => c.id === run.id);
          again.disabled = !!(
            busy ||
            voice ||
            waiting ||
            paused ||
            input.value.trim() ||
            locked ||
            (prefs.selectedWindow && !item?.scoped)
          );
        }
      }
    }
  }
  window.updateBetaPanel = (resumable) => {
    paused = resumable;
    const ready = !busy && !voice && !waiting && $("settings").hidden;
    lab.hidden = !ready;
    if (ready && !wasReady) void change("read");
    wasReady = ready;
    if (ready) render();
  };
  anydive.on("ui", (name) => {
    if (name === "reset" || name === "resumable") {
      if (!busy && !voice && !waiting && $("settings").hidden)
        void change("read");
    }
  });
  refresh();
})();

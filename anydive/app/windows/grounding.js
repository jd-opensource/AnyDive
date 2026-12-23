const { execFile } = require("node:child_process");
const { location } = require("../pilot/execute");
const roles =
  /^(Button|Edit|CheckBox|RadioButton|TabItem|MenuItem|Hyperlink|ComboBox|ListItem|TreeItem)$/;
function assistedModel(model, beta = false) {
  if (beta && /(?:^|[/:])gpt-6\.1-terra$/i.test(model)) return true;
  return /(?:^|[/:])(?:deepseek(?:[-_.]|$)|kimi(?:[-_.\d]|$)|dsv4)/i.test(
    model,
  );
}
function centers(stdout, bounds, screen, hit) {
  const rows = [];
  for (const line of stdout.trim().split(/\r?\n/)) {
    const [role, ...fields] = line.split(" ");
    if (!roles.test(role) || fields.length !== 4) continue;
    const rect = fields.map(Number);
    const [x, y, width, height] = rect;
    if (!rect.every(Number.isSafeInteger) || width < 8 || height < 8) continue;
    const point = screen.screenToDipPoint({
      x: Math.round(x + width / 2),
      y: Math.round(y + height / 2),
    });
    const nx = Math.round((1000 * (point.x - bounds.x)) / bounds.width);
    const ny = Math.round((1000 * (point.y - bounds.y)) / bounds.height);
    if (nx < 0 || nx > 1000 || ny < 0 || ny > 1000) continue;
    // Check where the real normalized command would land after DIP rounding.
    const p = screen.dipToScreenPoint(location({ x: nx, y: ny }, null, bounds));
    if (p.x < x || p.y < y || p.x >= x + width || p.y >= y + height || !hit(p))
      continue;
    rows.push([role, nx, ny]);
    if (rows.length === 48) break;
  }
  return rows;
}
async function controlHints(file, scope, display, signal, observed) {
  try {
    const { api, screen, target } = scope;
    const handle = api.active();
    if (
      !handle ||
      (observed !== undefined && observed !== handle) ||
      (target && target.handle !== handle)
    )
      return [];
    const pid = api.pid(handle);
    if (!pid || pid === process.pid || (target && target.pid !== pid))
      return [];
    const before = api.bounds(handle);
    if (!before) return [];
    const result = await new Promise((resolve) =>
      execFile(
        file,
        [String(handle), String(pid)],
        {
          signal,
          windowsHide: true,
          env: {
            SystemRoot: process.env.SystemRoot,
            WINDIR: process.env.WINDIR,
          },
          timeout: 750,
          maxBuffer: 8192,
          encoding: "utf8",
        },
        (error, out) => resolve(error ? "" : out),
      ),
    );
    if (
      signal.aborted ||
      !result ||
      target !== scope.target ||
      handle !== api.active() ||
      pid !== api.pid(handle) ||
      JSON.stringify(before) !== JSON.stringify(api.bounds(handle))
    )
      return [];
    return centers(result, display.bounds, screen, (p) => api.at(p) === handle);
  } catch {
    return [];
  }
}
module.exports = { assistedModel, centers, controlHints };

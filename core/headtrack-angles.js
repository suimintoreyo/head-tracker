const HEAD_ANGLE_AXES = {
  yaw: { label: "左右の向き", directions: ["左", "右"], input: "headYaw" },
  pitch: { label: "上下の向き", directions: ["下", "上"], input: "headPitch" },
  roll: { label: "首の傾き", directions: ["右傾き", "左傾き"], input: "headRoll" },
};
const headAngleKey = (axis, field) => field === "angleDeadzone" ? field : axis + field;
const clampHeadAngle = (value, min, max) => Math.max(min, Math.min(max, value));
const formatHeadAngle = (number) => Number(number.toFixed(2));

function headAngleBand(dead, head, width, center) {
  // 拡張機能の rangeAmount と同じ角度で、まず幅を収め、その幅のまま中心を動かす。
  const available = Math.max(0, head - dead);
  width = Math.min(width, available);
  const minCenter = dead + width / 2;
  const maxCenter = Math.max(minCenter, head - width / 2);
  center = clampHeadAngle(center, minCenter, maxCenter);
  return { available, width, center, minCenter, maxCenter, from: center - width / 2, to: center + width / 2 };
}

function headAngleMeterMarkup(key, label) {
  return `<div class="head-angle-meter" data-head-angle-meter="${key}">
    <div class="head-angle-caption"><strong>${label}</strong><span data-head-angle-reading="${key}">—</span></div>
    <svg viewBox="0 0 220 91" aria-hidden="true">
      <path class="head-angle-dead" data-dial="dead"></path>
      <path class="head-angle-ticks" data-dial="ticks"></path>
      <path class="head-angle-band" data-dial="band"></path>
      <path class="head-angle-limit" data-dial="limit"></path>
      <path class="head-angle-needle" data-dial="needle"></path>
      <circle class="head-angle-pivot" cx="110" cy="85" r="3"></circle>
    </svg>
    <div class="head-angle-directions" aria-hidden="true"><span></span><span>正面</span><span></span></div>
  </div>`;
}

function headAngleInputMarkup(key, label, type, unit = "") {
  if (type === "checkbox") return `<label class="swrow"><input type="checkbox" data-head-angle-field="${key}"><span>${label}</span></label>`;
  if (type === "number") return `<label class="head-angle-setting"><span>${label}</span>
    <span class="head-angle-number"><input type="number" data-head-angle-field="${key}">${unit}</span>
  </label>`;
  return `<div class="head-angle-setting">
    <div class="head-angle-caption"><label for="head-angle-${key}">${label}</label><output for="head-angle-${key}" data-head-angle-output="${key}"></output></div>
    <input id="head-angle-${key}" type="range" data-head-angle-field="${key}">
  </div>`;
}

function mountHeadtrackAngles(panel, fields, extension, save) {
  const fieldMarkup = headAngleInputMarkup;
  panel.innerHTML = `<div class="head-angle-content">
    <div class="segs" role="group" aria-label="設定する向き">${Object.entries(HEAD_ANGLE_AXES).map(([key, { label }]) =>
      `<button type="button" data-head-angle-axis="${key}" aria-pressed="false">${label}</button>`).join("")}</div>
    <div class="head-angle-pair">
      ${headAngleMeterMarkup("head", "頭の動き")}
      <span class="head-angle-arrow" aria-hidden="true">→</span>
      ${headAngleMeterMarkup("game", "ゲームの視点")}
    </div>
    <div class="head-angle-band-caption" data-head-angle-band hidden></div>
    <div class="help" data-head-angle-state></div>
    ${fieldMarkup("RangeEnabled", "この向きを角度で指定する", "checkbox")}
    <div class="head-angle-settings">
      ${fieldMarkup("angleDeadzone", "正面のあそび（全方向共通）", "range")}
      ${fieldMarkup("HeadAngle", "頭の回転範囲", "range")}
      ${fieldMarkup("GameAngle", "ゲーム視点の回転範囲", "range")}
    </div>
    <div class="head-angle-sensitivity">
      ${fieldMarkup("SensitivityEnabled", "区間ごとの感度を使う", "checkbox")}
      <div class="head-angle-settings">
        ${fieldMarkup("SensitivityWidth", "感度を変える幅", "number", "°")}
        ${fieldMarkup("SensitivityCenter", "区間の中心", "range")}
        ${fieldMarkup("SensitivityFactor", "感度倍率", "number", "倍")}
      </div>
      <div class="help">倍率は区間外との比です。感度を変えても、ゲーム視点の上限は保たれます。</div>
    </div>
    <div class="help warn" role="status" data-head-angle-error hidden></div>
  </div>`;

  const specs = new Map(fields.map((field) => [field.key, field]));
  const controls = [...panel.querySelectorAll("[data-head-angle-field]")];
  const outputs = Object.fromEntries([...panel.querySelectorAll("[data-head-angle-output]")]
    .map((node) => [node.dataset.headAngleOutput, node]));
  const axisButtons = [...panel.querySelectorAll("[data-head-angle-axis]")];
  const bandLabel = panel.querySelector("[data-head-angle-band]");
  const stateLabel = panel.querySelector("[data-head-angle-state]");
  const error = panel.querySelector("[data-head-angle-error]");
  const headMeter = prepareHeadAngleMeter(panel, "head");
  const gameMeter = prepareHeadAngleMeter(panel, "game");
  let axis = "yaw", editing = null, draft = null;
  const pending = new Set();

  const settings = () => Object.assign({}, extension.settings, ...pending);
  const fieldValue = (values, key) => {
    const { min, max } = specs.get(key);
    return clampHeadAngle(values[key], min, max);
  };
  const bandFor = (values, selectedAxis) => headAngleBand(
    fieldValue(values, "angleDeadzone"), fieldValue(values, selectedAxis + "HeadAngle"),
    fieldValue(values, selectedAxis + "SensitivityWidth"), fieldValue(values, selectedAxis + "SensitivityCenter"));

  function render() {
    const values = { ...settings(), ...draft };
    const dead = fieldValue(values, "angleDeadzone");
    const head = fieldValue(values, axis + "HeadAngle");
    const game = fieldValue(values, axis + "GameAngle");
    const ranged = values[axis + "RangeEnabled"] === true;
    const sensitive = values[axis + "SensitivityEnabled"] === true;
    const band = bandFor(values, axis);
    const activeBand = ranged && sensitive && band.width > 0;
    const { directions, input } = HEAD_ANGLE_AXES[axis];
    const readings = extension.on ? extension.status?.values || {} : {};
    const headReading = readings[input];
    updateHeadAngleMeter(headMeter, headReading, ranged ? head : null, directions);
    updateHeadAngleMeter(gameMeter, readings[axis], ranged ? game : null, directions);
    headMeter.dead.setAttribute("d", dead ? `${headAngleArc(-dead, dead, 67)} L 110 85 Z` : "");
    headMeter.band.setAttribute("d", activeBand ?
      `${headAngleArc(-band.to, -band.from, 79)} ${headAngleArc(band.from, band.to, 79)}` : "");
    bandLabel.hidden = !activeBand;
    bandLabel.textContent = activeBand ? `感度区間　両側 ${formatHeadAngle(band.from)}〜${formatHeadAngle(band.to)}°` : "";
    stateLabel.textContent = !ranged ? "角度の指定がオフの向きは「動きの調整」の倍率で動きます。" :
      head <= dead ? "頭の回転範囲が正面のあそび以下のため、この向きは止まります。" :
      !extension.on ? "姿勢を表示するにはヘッドトラッキングをオンにします。" :
      !Number.isFinite(headReading) ? "頭の動きを待っています。" : "";
    stateLabel.hidden = !stateLabel.textContent;

    for (const input of controls) {
      const field = input.dataset.headAngleField;
      const key = headAngleKey(axis, field);
      const spec = specs.get(key);
      if (spec.type === "checkbox") {
        input.checked = values[key] === true;
        continue;
      }
      let { min, max, step } = spec;
      let value = fieldValue(values, key);
      if (field === "SensitivityWidth") {
        max = band.available;
        value = band.width;
      } else if (field === "SensitivityCenter") {
        min = band.minCenter;
        max = band.maxCenter;
        value = band.center;
      }
      input.min = formatHeadAngle(min);
      input.max = formatHeadAngle(max);
      input.step = step;
      input.disabled = field.startsWith("Sensitivity") && (!sensitive || input.min === input.max);
      if (input !== editing) input.value = formatHeadAngle(value);
      if (outputs[field]) {
        const message = `${field === "SensitivityCenter" ? "" : "±"}${formatHeadAngle(value)}°`;
        outputs[field].textContent = message;
        input.setAttribute("aria-valuetext", message);
      }
    }
  }

  function editedValue(input, key) {
    if (input.type === "checkbox") return input.checked;
    const value = input.valueAsNumber;
    if (!Number.isFinite(value)) return;
    const { min, step } = specs.get(key);
    return clampHeadAngle(formatHeadAngle(min + Math.round((value - min) / step) * step), +input.min, +input.max);
  }

  for (const button of axisButtons) {
    button.setAttribute("aria-pressed", button.dataset.headAngleAxis === axis);
    button.addEventListener("click", () => {
      axis = button.dataset.headAngleAxis;
      for (const item of axisButtons) item.setAttribute("aria-pressed", item === button);
      draft = editing = null;
      render();
    });
  }
  panel.addEventListener("input", ({ target: input }) => {
    if (!input.dataset.headAngleField || input.type === "checkbox") return;
    const key = headAngleKey(axis, input.dataset.headAngleField);
    const value = editedValue(input, key);
    editing = input;
    draft = value === undefined ? null : { [key]: value };
    render();
  });
  panel.addEventListener("focusout", ({ target }) => {
    if (target !== editing) return;
    draft = editing = null;
    render();
  });
  panel.addEventListener("change", async ({ target: input }) => {
    const field = input.dataset.headAngleField;
    if (!field) return;
    const key = headAngleKey(axis, field);
    const value = editedValue(input, key);
    draft = editing = null;
    const current = settings();
    if (value === undefined || value === current[key]) return render();
    const patch = { [key]: value };
    const affected = field === "angleDeadzone" ? Object.keys(HEAD_ANGLE_AXES) :
      ["HeadAngle", "SensitivityEnabled", "SensitivityWidth", "SensitivityCenter"].includes(field) ? [axis] : [];
    const next = { ...current, ...patch };
    // オフや有効な区間を作れない間も設定を残し、使えるときに幅と中心を同時に収める。
    for (const selectedAxis of affected) {
      if (next[selectedAxis + "SensitivityEnabled"] !== true) continue;
      const band = bandFor(next, selectedAxis);
      if (!band.available) continue;
      patch[selectedAxis + "SensitivityWidth"] = formatHeadAngle(band.width);
      patch[selectedAxis + "SensitivityCenter"] = formatHeadAngle(band.center);
    }
    pending.add(patch);
    error.hidden = true;
    render();
    const result = await save(patch).catch(() => null);
    pending.delete(patch);
    if (result?.ok) extension = { ...extension, settings: { ...extension.settings, ...patch } };
    else {
      error.textContent = result?.error || "角度の設定を保存できませんでした。";
      error.hidden = false;
    }
    render();
  });

  render();
  return (next) => { extension = next; render(); };
}

// どちらの目盛りも同じ 180 度を使う。針と範囲の印は同じ座標に重ねる。
function headAnglePoint(angle, radius) {
  const radians = clampHeadAngle(angle, -180, 180) * 84 / 180 * Math.PI / 180;
  return `${(110 + Math.sin(radians) * radius).toFixed(2)} ${(85 - Math.cos(radians) * radius).toFixed(2)}`;
}

function headAngleMark(angle, inner, outer) {
  return `M ${headAnglePoint(angle, inner)} L ${headAnglePoint(angle, outer)}`;
}

function headAngleArc(start, end, radius) {
  return `M ${headAnglePoint(start, radius)} A ${radius} ${radius} 0 0 1 ${headAnglePoint(end, radius)}`;
}

function prepareHeadAngleMeter(panel, key) {
  const meter = panel.querySelector(`[data-head-angle-meter="${key}"]`);
  const dial = Object.fromEntries([...meter.querySelectorAll("[data-dial]")].map((path) => [path.dataset.dial, path]));
  const ticks = Array.from({ length: 13 }, (_, i) => headAngleMark((i - 6) * 30, 69, i % 3 === 0 ? 76 : 73));
  dial.ticks.setAttribute("d", [headAngleArc(-180, 180, 69), ...ticks].join(" "));
  return { ...dial, reading: meter.querySelector("[data-head-angle-reading]"),
    left: meter.querySelector(".head-angle-directions span:first-child"),
    right: meter.querySelector(".head-angle-directions span:last-child") };
}

function updateHeadAngleMeter(meter, reading, limit, directions) {
  meter.limit.setAttribute("d", limit === null ? "" : `${headAngleMark(-limit, 63, 82)} ${headAngleMark(limit, 63, 82)}`);
  const known = Number.isFinite(reading);
  meter.needle.setAttribute("d", known ? headAngleMark(reading, 0, 60) : "");
  const degrees = known ? Number(Math.abs(reading).toFixed(1)) : 0;
  meter.reading.textContent = !known ? "—" : !degrees ? "正面 0°" : `${directions[Number(reading > 0)]} ${degrees}°`;
  meter.left.textContent = `${directions[0]} 180°`;
  meter.right.textContent = `${directions[1]} 180°`;
}

"use strict";
const el = (id) => document.getElementById(id);
const baseline = [
  {
    label: "PR · Avatar Mini",
    frames: 241,
    clip_s: 10.04,
    wall_s: 152.9,
    context: "RTX 5090 · 主模型单卡，文本编码器使用第二张卡 · 768 × 1376",
  },
  {
    label: "PR · Avatar Pro",
    frames: 241,
    clip_s: 10.04,
    wall_s: 207,
    context: "4 × RTX 5090 · TP4 · 768 × 1376",
  },
];
const published = window.viduMeasurements || [];
const presets = published.concat(baseline);
let records = presets.slice();
function selectRecord(index) {
  const r = records[index];
  const x = r.clip_s / r.wall_s;
  el("context").textContent = r.context;
  el("speed").textContent = x.toFixed(3) + "×";
  el("fps").textContent = (r.frames / r.wall_s).toFixed(2);
  el("wall").textContent = r.wall_s.toFixed(2);
  el("gap").textContent =
    x >= 1
      ? "这次整片吞吐已达到 1× 实时。"
      : "同样输出要达到 1× 实时，还需要 " + (1 / x).toFixed(2) + " 倍提速。";
  const longest = Math.max(r.wall_s, r.clip_s);
  for (const [id, value] of [
    ["clip", r.clip_s],
    ["wall", r.wall_s],
  ]) {
    el(id + "Label").textContent = value.toFixed(2) + " s";
    el(id + "Bar").style.width = (100 * value) / longest + "%";
  }
  const link = el("credit").querySelector("a");
  el("credit").hidden = index >= presets.length;
  link.href = r.report || "https://github.com/vllm-project/vllm-omni/pull/11808";
  link.textContent = r.report ? "下载本次原始测速报告 ↗" : "查看 PR 作者的测试记录 ↗";
}
function options(selected) {
  el("record").replaceChildren(
    ...records.map((r, i) => new Option(r.label, String(i))),
  );
  el("record").selectedIndex = selected;
  selectRecord(selected);
}
function selectedSampleReport() {
  return "reports/" + el("sample-model").selectedOptions[0].dataset.report + ".json";
}
function sampleRecordIndex() {
  return Math.max(0, records.findIndex((record) => record.report === selectedSampleReport()));
}
options(sampleRecordIndex());
el("record").onchange = (e) => selectRecord(e.target.selectedIndex);
el("report").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2000000) throw Error();
    const data = JSON.parse(await file.text());
    if (
      data.schema !== "vidu-avatar-bench-v1" ||
      !Array.isArray(data.runs) ||
      !data.runs.length
    )
      throw Error();
    const rows = data.runs.map((r) => {
      if (
        ![r.frames, r.clip_s, r.wall_s].every(
          (v) => Number.isFinite(v) && v > 0,
        )
      )
        throw Error();
      const phase = r.phase === "first" ? "首次" : "热请求";
      return {
        ...r,
        label: "本机 · " + phase + " " + r.file,
        context: [
          data.gpu,
          data.variant === "avatar-pro" ? "Pro TP4" : "Mini SP" + data.sp,
          data.area + " 面积档",
          r.width + " × " + r.height,
        ].join(" · "),
      };
    });
    records = presets.concat(rows);
    options(presets.length + (rows.length > 1 ? 1 : 0));
    el("feedback").textContent =
      "已读取 " + rows.length + " 次请求，可在测试记录中切换。";
  } catch {
    el("feedback").textContent =
      "读取失败，请选择 bench.py 生成的完整 report.json。";
  }
};
let movieURL;
el("movie").onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (movieURL) URL.revokeObjectURL(movieURL);
  movieURL = URL.createObjectURL(file);
  el("player").src = movieURL;
  el("player").hidden = false;
  el("videoStatus").textContent = "本地播放 · " + file.name;
};
el("player").onerror = () => {
  el("videoStatus").textContent = "浏览器无法解码所选文件，请使用 H.264 MP4。";
};

for (const item of window.viduProfiles || []) {
  const row = el("profiles").insertRow();
  for (const value of [item.gpu, item.mode, item.area, item.seconds.toFixed(2) + " s", item.speed.toFixed(3) + "×"]) {
    row.insertCell().textContent = value;
  }
  const link = document.createElement("a");
  link.href = item.report;
  link.textContent = item.repeats + " 次热请求";
  row.insertCell().append(link);
}

el("sample-model").onchange = (event) => {
  const sample = el("sample");
  const option = event.target.selectedOptions[0];
  const report = selectedSampleReport();
  const index = sampleRecordIndex();
  el("record").selectedIndex = index;
  selectRecord(index);
  const profile = window.viduProfiles.find((p) => p.report === report);
  el("sample-format").textContent = profile.resolution;
  el("sample-report").href = report;
  sample.pause();
  sample.poster = "samples/" + option.value + ".jpg";
  sample.src = "samples/" + option.value + ".mp4";
  sample.load();
};

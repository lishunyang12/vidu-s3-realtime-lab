"""Build the static comparison table and run selector from the measured JSON reports."""
import json
from pathlib import Path
from statistics import median

site = Path(__file__).resolve().parent / "docs"
measurements = []
profiles = []
for report_path in sorted((site / "reports").glob("*.json")):
    report = json.loads(report_path.read_text())
    link = "reports/" + report_path.name
    gpu = report["gpu"].removeprefix("NVIDIA ").removesuffix(" Blackwell Server Edition")
    mode = "Pro TP4" if report["variant"] == "avatar-pro" else f"Mini SP{report['sp']}"
    if report.get("resident"):
        mode += " 常驻"
    if report.get("encode_mode") == "packed":
        mode += " · GPU 转帧"
    if report.get("encode_mode") == "ultrafast":
        mode += " · 快速编码"
    if report.get("logical_cpus"):
        mode += f" · {report['logical_cpus']} 逻辑核"
    area = report["area"]
    warm = [run for run in report["runs"] if run["phase"] == "warm"]
    if warm:
        profiles.append(dict(
            gpu=gpu, mode=mode, area=area,
            resolution=f"{warm[0]['width']} × {warm[0]['height']}", repeats=len(warm),
            seconds=median(run["wall_s"] for run in warm),
            speed=median(run["realtime_x"] for run in warm), report=link,
        ))
    group = []
    for index, run in enumerate(report["runs"]):
        phase = "首次" if index == 0 else f"热请求 {index}"
        group.append(dict(
            label=f"{gpu} · {mode} · {area} · {phase}", wall_s=run["wall_s"],
            clip_s=run["clip_s"], frames=run["frames"],
            context=f"{report['gpu']} · {mode} · 面积档 {area} · {run['width']} × {run['height']}",
            report=link,
        ))
    measurements.extend(group[1:] + group[:1])

with (site / "measurements.js").open("w") as output:
    for name, values in [("viduMeasurements", measurements), ("viduProfiles", profiles)]:
        output.write(f"window.{name} = {json.dumps(values, ensure_ascii=False, indent=2)};\n")

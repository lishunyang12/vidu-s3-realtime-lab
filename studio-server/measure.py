"""Measure a real Avatar stream through the Studio HTTP interface."""

import argparse
import asyncio
import base64
import json
import re
import time
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, FormData


async def measure(args):
    args.out.mkdir(parents=True, exist_ok=False)
    form = FormData()
    for name in ("portrait", "audio"):
        path = getattr(args, name)
        form.add_field(name, path.read_bytes(), filename=path.name)
    for name in ("area", "variant", "frames", "seed"):
        form.add_field(name, str(getattr(args, name)))
    if args.prompt:
        form.add_field("prompt", args.prompt.read_text())
    hdr = {"Authorization": "Bearer " + args.token_file.read_text().strip()}
    decoder = await asyncio.create_subprocess_exec(
        args.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror",
        "-probesize", "32", "-analyzeduration", "0", "-threads", "1", "-f", "mp4",
        "-i", "pipe:0", "-map", "0:v:0", "-vf", "showinfo", "-f", "null", "-",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    received, presented = [], []
    start = time.monotonic()

    async def read_decodes():
        async for line in decoder.stderr:
            if re.search(rb'Parsed_showinfo_.*\bn:\s*\d+\s+pts:', line):
                presented.append(time.monotonic()-start)

    reader = asyncio.create_task(read_decodes())
    final = None
    wire = args.out / "stream.mp4"
    url = f"http://127.0.0.1:{args.port}/api/generate"
    try:
        async with ClientSession(timeout=ClientTimeout(total=660)) as session:
            async with session.post(url, data=form, headers=hdr) as res:
                if res.status != 200:
                    raise RuntimeError(f"HTTP {res.status}: {(await res.text())[:600]}")
                pending = bytearray()
                with wire.open("wb") as fp:
                    async for block in res.content.iter_chunked(65536):
                        pending.extend(block)
                        while (end := pending.find(b"\n\n")) >= 0:
                            event, data = pending[:end].split(b"\n", 1)
                            del pending[:end+2]
                            value = json.loads(data.removeprefix(b"data: "))
                            if event == b"event: error":
                                raise RuntimeError(value["message"])
                            if event == b"event: media":
                                raw = base64.b64decode(value["base64"], validate=True)
                                received.append({"at_s": time.monotonic()-start, "bytes": len(raw),
                                                 "source_frames": value.get("num_frames")})
                                fp.write(raw)
                                decoder.stdin.write(raw)
                                await decoder.stdin.drain()
                            if event == b"event: done":
                                final = time.monotonic()-start
                if pending or final is None:
                    raise RuntimeError("Incomplete Studio event stream")
        decoder.stdin.close()
        await asyncio.wait_for(reader, 30)
        if await decoder.wait() or len(presented) != args.frames:
            raise RuntimeError(f"Decoded {len(presented)}/{args.frames} frames")
    finally:
        if decoder.returncode is None:
            decoder.kill()
            await decoder.wait()
        if not reader.done():
            reader.cancel()
    verify = await asyncio.create_subprocess_exec(
        args.ffprobe, "-v", "error", "-count_frames", "-show_streams", "-of", "json", str(wire),
        stdout=asyncio.subprocess.PIPE)
    output, _ = await verify.communicate()
    if verify.returncode:
        raise RuntimeError("Could not inspect final media")
    streams = json.loads(output)["streams"]
    video = next(s for s in streams if s["codec_type"] == "video")
    audio = next(s for s in streams if s["codec_type"] == "audio")
    if (video["codec_name"], audio["codec_name"], int(audio["sample_rate"])) != ("h264","aac",48000):
        raise RuntimeError("Unexpected stream codecs or sample rate")
    report = dict(variant=args.variant, area=args.area, requested_frames=args.frames,
                  width=video["width"], height=video["height"], decoded_frames=len(presented),
                  audio=audio["codec_name"], sample_rate=int(audio["sample_rate"]),
                  first_decoded_frame_s=presented[0], session_done_s=final,
                  submitted_request_to_done_realtime_x=args.frames / 24 / final,
                  extra_startup_buffer_for_gapless_s=max(max(0,t-presented[0]-i/24) for i,t in enumerate(presented)),
                  received_chunks=received, client_frame_decode_s=presented)
    (args.out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k:v for k,v in report.items() if not isinstance(v,list)}))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("portrait", "audio", "token-file", "out"):
        p.add_argument("--"+key, required=True, type=Path)
    p.add_argument("--prompt", type=Path)
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--variant", default="avatar-mini")
    p.add_argument("--area", default="384")
    p.add_argument("--frames", type=int, default=241)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--ffprobe", default="ffprobe")
    asyncio.run(measure(p.parse_args()))

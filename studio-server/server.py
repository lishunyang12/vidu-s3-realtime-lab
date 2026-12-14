"""Local Vidu Avatar bridge from multipart uploads to vLLM-Omni's fMP4 WebSocket."""

import argparse
import asyncio
import base64
import hmac
import json
import logging
import os
from pathlib import Path
import re
import stat
import tempfile
import time
import wave

from aiohttp import ClientError, ClientSession, ClientTimeout, WSMsgType, web
from PIL import Image, ImageOps, UnidentifiedImageError


PAGES_ORIGIN = "https://lishunyang12.github.io"
VARIANTS = {"avatar-mini": "Avatar Mini", "avatar-pro": "Avatar Pro"}
AREAS = ["384", "360p", "512"]
UPSTREAM_AREAS = {"384", "512", "768", "360p", "480p", "540p", "720p", "1080p"}
MIB = 1024 * 1024
FIELD_LIMITS = {"portrait": 10*MIB, "audio": 16*MIB, "prompt": 64*1024,
                "seed": 12, "variant": 32, "frames": 8, "area": 8}
MAX_UPLOAD = sum(FIELD_LIMITS.values()) + 128*1024
LOCAL_ORIGIN = re.compile(r"https?://(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?")
LOCAL_HOST = re.compile(r"(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?")


def error(message, status):
    return web.json_response({"message": message, "error": message}, status=status)


def cors_headers(origin):
    return {"Access-Control-Allow-Origin": origin, "Vary": "Origin",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Private-Network": "true"}


async def get_upload(request, directory):
    if request.content_type != "multipart/form-data":
        raise ValueError("Send a multipart form with a portrait and audio.")
    if not (0 < (request.content_length or 0) <= MAX_UPLOAD):
        raise ValueError("A bounded Content-Length is required; maximum upload is 26 MiB.")
    fields = {}
    reader = await request.multipart()
    async for part in reader:
        name = getattr(part, "name", None)
        if name not in FIELD_LIMITS or name in fields:
            raise ValueError("Unexpected or duplicate multipart field.")
        content = bytearray()
        while chunk := await part.read_chunk(64 * 1024):
            content.extend(chunk)
            if len(content) > FIELD_LIMITS[name]:
                raise ValueError(f"{name} exceeds its upload limit.")
        if name in {"portrait", "audio"}:
            dest = directory / (name + ".upload")
            dest.write_bytes(content)
            fields[name] = dest
        else:
            fields[name] = content.decode("utf-8").strip()
    if not {"portrait", "audio"} <= fields.keys():
        raise ValueError("Both a portrait and an audio recording are required.")
    return fields


def convert_portrait(source, dest):
    try:
        with Image.open(source, formats=("JPEG", "PNG", "WEBP")) as image:
            w, h = image.size
            if w*h > 16_000_000 or min(w, h) < 16 or max(w, h) > 8192 or max(w, h) > 8*min(w,h):
                raise ValueError("Portrait exceeds the supported image dimensions or aspect ratio.")
            if getattr(image, "is_animated", False):
                raise ValueError("Select a still portrait.")
            ImageOps.exif_transpose(image).convert("RGB").save(dest)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Select a valid JPEG, PNG, or WebP portrait.") from exc


async def convert_audio(source, dest, ffmpeg):
    # Stdin and the demuxer allowlist keep uploaded media self-contained.
    with source.open("rb") as inp:
        process = await asyncio.create_subprocess_exec(
            ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "pipe",
            "-format_whitelist", "wav,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,mp3,ogg,flac,aac",
            "-threads", "2", "-i", "pipe:0", "-map", "0:a:0", "-t", "61", "-ac", "1", "-ar", "48000",
            "-c:a", "pcm_s16le", "-f", "wav", str(dest), stdin=inp,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        try:
            await asyncio.wait_for(process.wait(), timeout=30)
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
    if process.returncode:
        raise ValueError("Audio could not be decoded. Try a WAV file or a browser microphone recording.")
    with wave.open(str(dest)) as wav:
        if not 0 < wav.getnframes() <= 60 * 48000:
            raise ValueError("Use a nonempty recording of at most 60 seconds.")


async def stream_inference(request, session, port, payload, frames, start, headers):
    url = f"http://127.0.0.1:{port}/v1/realtime/video"
    async with session.ws_connect(url, max_msg_size=32*MIB, compress=0) as ws:
        await ws.send_json(payload)
        resp = web.StreamResponse(headers={**headers, "Content-Type": "text/event-stream; charset=utf-8",
                                           "Cache-Control": "no-store", "X-Accel-Buffering": "no"})
        await resp.prepare(request)

        async def send(event, data):
            await resp.write(f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n".encode())

        metadata = None
        byte_count = frame_count = 0
        try:
            async with asyncio.timeout(600):
                while True:
                    packet = await ws.receive(timeout=180)
                    elapsed = time.monotonic() - start
                    if packet.type == WSMsgType.BINARY:
                        if metadata is None or metadata["byte_length"] != len(packet.data):
                            raise ValueError("GPU server returned an invalid media boundary.")
                        byte_count += len(packet.data)
                        frame_count += metadata.get("num_frames", 0)
                        if byte_count > 256*MIB:
                            raise ValueError("Generated stream exceeds this bridge's output limit.")
                        await send("media", {"base64": base64.b64encode(packet.data).decode("ascii"),
                                              "received_s": elapsed, "num_frames": metadata.get("num_frames", 0),
                                              "kind": metadata.get("kind")})
                        metadata = None
                        continue
                    if packet.type != WSMsgType.TEXT or metadata is not None:
                        raise ValueError("GPU stream closed before delivering a complete response.")
                    msg = json.loads(packet.data)
                    event = msg["type"]
                    if event == "error":
                        raise ValueError(str(msg.get("message", "GPU generation failed."))[:600])
                    if event == "video.start":
                        await send("started", {"request_id": msg.get("request_id"), "mime_type": "video/mp4",
                                               "received_s": elapsed})
                    elif event == "video.chunk_metadata":
                        metadata = msg
                    elif event == "session.done":
                        if msg.get("stopped") or not byte_count or frame_count != frames:
                            raise ValueError(f"Incomplete GPU generation ({frame_count}/{frames} submitted frames).")
                        await send("done", {"elapsed_s": elapsed, "bytes": byte_count, "num_frames": frame_count})
                        return resp
        except (TimeoutError, ClientError, ValueError, KeyError) as exc:
            await send("error", {"message": str(exc) or "GPU stream timed out."})
            return resp


def parse_area_overrides(values, engines):
    result = {}
    for spec in values:
        variant, separator, value = spec.partition("=")
        areas = value.split(",")
        if (not separator or variant not in engines or variant in result or
                len(set(areas)) != len(areas) or not set(areas) <= UPSTREAM_AREAS):
            raise ValueError("--areas requires VARIANT=PRESET[,PRESET...] for a configured engine. "
                             "Available upstream presets: " + ", ".join(sorted(UPSTREAM_AREAS)))
        result[variant] = areas
    return result


def application(engines, token, media_dir, ffmpeg, default_prompt, area_overrides=None):
    areas_by_variant = {key: (area_overrides or {}).get(key, AREAS) for key in engines}
    lock = asyncio.Lock()

    @web.middleware
    async def authorize(request, handler):
        if not LOCAL_HOST.fullmatch(request.host.lower()):
            return error("Use localhost or 127.0.0.1 to connect.", 403)
        origin = request.headers.get("Origin")
        if origin and not (origin == PAGES_ORIGIN or LOCAL_ORIGIN.fullmatch(origin)):
            return error("This origin is not permitted.", 403)
        if request.method == "OPTIONS":
            resp = web.Response(status=204)
        elif not hmac.compare_digest(request.headers.get("Authorization", "").encode(), ("Bearer " + token).encode()):
            resp = error("Enter a valid studio session token.", 401)
        else:
            resp = await handler(request)
        if origin and not resp.prepared:
            resp.headers.update(cors_headers(origin))
        return resp

    app = web.Application(middlewares=[authorize], client_max_size=MAX_UPLOAD)

    async def capabilities(request):
        async def healthy(session, port):
            try:
                async with session.get(f"http://127.0.0.1:{port}/health", allow_redirects=False) as res:
                    return res.status == 200
            except (OSError, ClientError, TimeoutError):
                return False

        async with ClientSession(timeout=ClientTimeout(total=3)) as ses:
            states = await asyncio.gather(*(healthy(ses, port) for port in engines.values()))
        variants = [{"id": key, "label": VARIANTS[key], "areas": areas_by_variant[key], "fps": 24, "max_frames": 1441}
                    for key, ready in zip(engines, states) if ready]
        return web.json_response({"ready": bool(variants), "variants": variants, "stream_format": "fmp4",
                                  "mime_type": "video/mp4", "audio": True, "busy": lock.locked(),
                                  "portrait_formats": ["jpeg", "png", "webp"],
                                  "audio_formats": ["wav", "webm", "ogg", "mp4", "mp3", "flac"]},
                                 headers={"Cache-Control": "no-store"})

    async def generate(request):
        if lock.locked():
            return error("Another generation is active.", 409)
        start = time.monotonic()
        async with lock:
            with tempfile.TemporaryDirectory(dir=media_dir, prefix="request-") as tmp:
                root = Path(tmp)
                try:
                    async with asyncio.timeout(60):
                        fields = await get_upload(request, root)
                        variant, area = fields.get("variant"), fields.get("area", "384")
                        if variant not in engines or area not in areas_by_variant[variant]:
                            raise ValueError("Select an advertised model and resolution.")
                        frames, seed = int(fields.get("frames", 241)), int(fields.get("seed", 42))
                        if not (25 <= frames <= 1441 and (frames-1) % 12 == 0 and 0 <= seed <= 2**31-1):
                            raise ValueError("Use 1+12*N frames (25..1441) and a nonnegative 31-bit seed.")
                        image, audio = root / "portrait.png", root / "speech.wav"
                        await asyncio.to_thread(convert_portrait, fields["portrait"], image)
                        await convert_audio(fields["audio"], audio, ffmpeg)
                    payload = {"type": "session.start", "format": "m4s", "fps": 24, "num_frames": frames,
                               "seed": seed, "prompt": fields.get("prompt") or default_prompt,
                               "extra_params": {"backbone_resolution": area, "image_path": str(image), "audio_path": str(audio)}}
                    headers = cors_headers(request.headers["Origin"]) if "Origin" in request.headers else {}
                    async with ClientSession(timeout=ClientTimeout(total=None, sock_connect=5)) as session:
                        return await stream_inference(request, session, engines[variant], payload, frames, start, headers)
                except (ValueError, UnicodeError, AssertionError) as exc:
                    return error(str(exc) or "Malformed upload.", 400)
                except TimeoutError:
                    return error("Input processing or GPU connection timed out.", 504)
                except (OSError, ClientError) as exc:
                    logging.warning("GPU or media service unavailable (%s)", type(exc).__name__)
                    return error("GPU or media service unavailable. Check the local server.", 503)

    app.router.add_get("/api/capabilities", capabilities)
    app.router.add_post("/api/generate", generate)
    return app


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--engine", action="append", required=True, metavar="VARIANT=PORT")
    p.add_argument("--areas", action="append", default=[], metavar="VARIANT=PRESET,PRESET",
                   help="Enable only these resolution presets on this configured engine")
    p.add_argument("--media-dir", type=Path, required=True, help="Private directory shared with local engine processes")
    p.add_argument("--token-file", type=Path, required=True)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--prompt-file", type=Path, help="Optional official Avatar prompt JSON")
    p.add_argument("--port", type=int, default=8765)
    args = p.parse_args()
    if args.token_file.stat().st_mode & 0o077 or not stat.S_ISREG(args.token_file.stat().st_mode):
        p.error("--token-file must be a private regular file (mode 0600).")
    token = args.token_file.read_text().strip()
    if not re.fullmatch(r"[A-Za-z0-9_+./=-]{24,256}", token):
        p.error("Use at least 24 random token characters.")
    engines = {}
    for spec in args.engine:
        variant, _, port = spec.partition("=")
        if variant not in VARIANTS or variant in engines or not port.isdigit() or not 0 < int(port) <= 65535:
            p.error("--engine requires a unique avatar-mini=PORT or avatar-pro=PORT.")
        engines[variant] = int(port)
    args.media_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    prompt = args.prompt_file.read_text() if args.prompt_file else "The presenter speaks naturally to the camera."
    try:
        area_overrides = parse_area_overrides(args.areas, engines)
    except ValueError as exc:
        p.error(str(exc))
    app = application(engines, token, args.media_dir.resolve(), args.ffmpeg, prompt, area_overrides)
    web.run_app(app, host="127.0.0.1", port=args.port, handler_cancellation=True, access_log=None)


if __name__ == "__main__":
    main()

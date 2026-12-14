# 在本地连接 Vidu 实时工作台

Pages 负责录音、上传与播放。此服务把浏览器上传的头像和声音送入本机 vLLM-Omni 的 `/v1/realtime/video`，将引擎返回的 H.264/AAC 分片按顺序送回浏览器。生成需要已下载的 Vidu 权重和 GPU。

单路八卡 Mini 的固定源码、补丁、实际启动参数与推理配置见[八卡部署说明](profiles/README.md)。

## 启动

以下命令在 GPU 主机上运行。先准备 PR #11999 对应的 vLLM-Omni 环境、模型权重和 FFmpeg，再设置本机路径。

```bash
export OMNI_ROOT=/path/to/vllm-omni
export MODEL_ROOT=/path/to/Vidu-S3
export STUDIO_DIR=/path/to/vidu-s3-realtime-lab/studio-server
export STUDIO_PRIVATE="$HOME/.local/share/vidu-studio"
umask 077
mkdir -p "$STUDIO_PRIVATE/media"
python -c 'import os,secrets; from pathlib import Path; p=Path(os.environ["STUDIO_PRIVATE"])/"token"; f=p.open("x"); f.write(secrets.token_urlsafe(32)+"\n"); f.close()'
```

创建令牌的命令只需执行一次。启动官方单卡 Avatar Mini 配置。部署多卡版本时使用对应 GPU 组已验证过的 AR 配置。

```bash
vllm serve "$MODEL_ROOT" --omni --host 127.0.0.1 --port 8765 \
  --deploy-config "$OMNI_ROOT/vllm_omni/deploy/vidu_s3_mini_realtime.yaml" \
  --allowed-local-media-path "$STUDIO_PRIVATE/media"
```

另开一个终端，在同一台 GPU 主机、同一个网络命名空间、同一绝对媒体目录下启动桥接服务。使用有 `aiohttp`、`Pillow` 的 Python 环境。

```bash
python -m pip install -r "$STUDIO_DIR/requirements.txt"
python "$STUDIO_DIR/server.py" --port 8766 --engine avatar-mini=8765 \
  --media-dir "$STUDIO_PRIVATE/media" --token-file "$STUDIO_PRIVATE/token"
```

通过 `--ffmpeg /path/to/ffmpeg` 指定转码程序。已有官方示例提示词时可加 `--prompt-file /path/to/avatar_example_prompt.json`。对于另行部署的 Pro 引擎，在同一命令中再加 `--engine avatar-pro=端口`。工作台列出已配置且通过健康检查的服务。

每个模型默认提供上游的 `384`、`360p`、`512` 预设。要分别限定两个引擎的列表，可加 `--areas avatar-mini=384,512 --areas avatar-pro=384`。针对更大的 `768`、`480p`、`540p`、`720p`、`1080p` 预设，请先根据目标人像比例配置引擎的 `ar_diffusion_max_grid_tokens`、验证显存和生成，再通过相应引擎的 `--areas` 显式开放。工作台根据接口返回的模型和预设生成下拉选项。

本机直接访问时在工作台填入 `http://127.0.0.1:8766`。如果 GPU 在远端，将浏览器所在机器的本地端口转发到远端回环端口，再填写本地地址。例如，在自己有 SSH 访问权限的机器上运行：

```bash
ssh -N -L 8765:127.0.0.1:8766 user@gpu-host
```

打开 [Pages 实时工作台](https://lishunyang12.github.io/vidu-s3-realtime-lab/studio/)，填写 `http://127.0.0.1:8765` 和私有令牌文件中的值。浏览器显示本地网络访问提示时允许连接。令牌仅用于本地服务。头像、音频由桥接服务写入每次请求私有的临时目录，请求结束后清理。

## 复现实测

```bash
python "$STUDIO_DIR/measure.py" --port 8766 --token-file "$STUDIO_PRIVATE/token" \
  --portrait portrait.png --audio speech.wav --prompt prompt.json \
  --variant avatar-mini --area 384 --frames 241 --seed 42 --out ./studio-measurement
```

该客户端使用工作台的同一个 HTTP 接口。它把接收到的字节持续送给 FFmpeg，并保存原始 fMP4 和解码时间戳。报告中的首帧时间从开始提交请求直到客户端解码出第一帧。全程时间止于接收服务端完成事件。`extra_startup_buffer_for_gapless_s` 依据实际解码时间估算从首帧立即播放时，连续 24 fps 播放尚需的额外起播缓冲。每次测量使用新的输出目录。可通过 `--ffmpeg`、`--ffprobe` 指定可执行文件。

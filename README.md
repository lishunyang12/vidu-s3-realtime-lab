# Vidu S3 Avatar Mini / Pro 实时测速 recipe

[打开测速工作台](https://lishunyang12.github.io/vidu-s3-realtime-lab/) · [官方实时 Avatar](https://www.vidu.com/vidu-stream/avatar)

给同一张人像和同一段音频，测一条完整带声视频多久能交付。GPU 上运行 `bench.py`，浏览器打开生成的 MP4 和 JSON 即可回看和比较。GitHub Pages 负责播放与读数，推理在自己的 GPU 上运行。页面包含本项目的带声实测样片、GPU 测试记录和 PR 作者基线。

**已达到 1× 整片吞吐**。使用 Avatar Mini，4 × B200、SP4、32 个逻辑 CPU，256 面积档输出 384 × 672。`--resident --encode-mode ultrafast`。10.04 秒成片的三次热请求分别为 9.61、9.66 和 9.73 秒，中位数 **1.039×**，约 **24.94 生成帧/秒**。首次请求用时 21.11 秒，另计引擎启动。这个接口在整片完成后返回 MP4。交互式首帧延迟需用下方 Studio 流式链路测量。[逐次原始结果](docs/reports/b200-mini4-256-ultrafast-32cpu.json) · [实际成片](docs/samples/b200-preview256.mp4)

## 选卡和目标

| 目标 | 配置 | 观察指标 |
| --- | --- | --- |
| 首次验证 | Avatar Mini，1 张大显存 GPU（例如 B200），512 面积档，25 帧 | 能交付 24 fps H.264、48 kHz AAC 的完整 MP4 |
| 测单路吞吐 | 同节点 1、2、4 卡，Ulysses SP，固定 241 帧、输入和 seed | 热请求的成片时长 / 请求耗时 ≥ 1× |
| 边说边播 | 官方 S3-Studio，发布的配置使用 8 卡，建议每卡至少 32 GB | 首帧延迟、稳态交付帧率、播放卡顿 |

PR 作者用 RTX 5090 跑 Mini Avatar，主模型一张卡、文本编码器另一张卡。生成 241 帧耗时 152.9 秒，约 1.58 帧/秒、0.066×。达到同画幅 1× 需约 15.2 倍提速。各卡型结果以原始测速报告为准。[作者的测试记录](https://github.com/vllm-project/vllm-omni/pull/11808)

## 实测记录

同一官方人像和语音，seed 42。各组先跑一次首次请求，再跑两次热请求。表中记录生成 241 帧带声 MP4 的热请求耗时中位数。各节点的 CPU 配额和 GPU 互联也会影响整片耗时。输出按 24 fps 播放，时长 10.04 秒。倍率按每次成片时长除以生成耗时后取中位数。

| GPU | Mini 单卡 · 512 | Mini 四卡 SP4 · 512 | Pro 四卡 TP4 · 512 |
| --- | ---: | ---: | ---: |
| B200 | 52.63 秒 | 32.84 秒 | 84.77 秒 |
| H200 | 139.28 秒 | 42.62 秒 | 100.77 秒 |
| RTX PRO 6000 Blackwell Server Edition，96 GB | 84.51 秒 | 53.56 秒 | 76.75 秒 |

512 面积档输出 768 × 1376。B200 四卡 Mini 切到 384 面积档，输出 576 × 1024，热请求为 23.90 秒。保持模型阶段常驻显存后，两次热请求分别为 18.84 和 18.41 秒，中位数 18.62 秒，约 0.539×。显存占用随常驻权重增加。每组的首次耗时与各次热请求见[原始报告](docs/reports)和[在线样片](https://lishunyang12.github.io/vidu-s3-realtime-lab/)。

## 环境与模型

在 Linux GPU 节点准备 CUDA 13 兼容驱动、Python 3.12、uv、Git、FFmpeg（含 ffprobe）及可容纳模型的本地 SSD。缓存和模型建议预留至少 150 GB，另留环境空间。先用有权限的 Hugging Face 账号获取 T5Gemma 访问权。Vidu 社区许可将美国、英国、欧盟及韩国列为排除地区。第二节的地域范围也适用于生成成片的使用和分发，排除地区所需的授权以许可方另行书面授权为准。[模型许可](https://huggingface.co/GensPI/Vidu-S3/blob/main/LICENSE) · [T5Gemma 权限](https://huggingface.co/google/t5gemma-9b-9b-prefixlm-it)

以下命令在同一个 Bash 会话执行。先进入本 recipe 仓库，再选择大容量磁盘。

```bash
git clone https://github.com/lishunyang12/vidu-s3-realtime-lab.git
cd vidu-s3-realtime-lab
export VIDU_WORK=/path/to/large-ssd/vidu
mkdir -p "$VIDU_WORK" .vendor
export HF_HOME="$VIDU_WORK/hf" UV_CACHE_DIR="$VIDU_WORK/uv-cache"
uv venv --python 3.12 "$VIDU_WORK/venv"
source "$VIDU_WORK/venv/bin/activate"
git clone --filter=blob:none --no-checkout https://github.com/vllm-project/vllm-omni.git .vendor/omni
git -C .vendor/omni fetch origin f19a3a8c0c6545e8cb95419c7d7a516895caf8e4
git -C .vendor/omni checkout --detach FETCH_HEAD
git -C .vendor/omni apply "$PWD/patches/vidu-release.patch"
uv pip install vllm==0.34.0 --torch-backend=cu130
uv pip install -e .vendor/omni av soundfile
export OMNI_CUDNN_RUNTIME_DIR="$VIRTUAL_ENV/omni-cudnn-runtime"
uv pip install --target "$OMNI_CUDNN_RUNTIME_DIR" --no-deps --only-binary=:all: \
    --require-hashes -r .vendor/omni/requirements/cudnn-runtime.txt
export LD_PRELOAD="$OMNI_CUDNN_RUNTIME_DIR/nvidia/cudnn/lib/libcudnn.so.9${LD_PRELOAD:+:$LD_PRELOAD}"
export LD_LIBRARY_PATH="$OMNI_CUDNN_RUNTIME_DIR/nvidia/cudnn/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
uv pip check
python -c 'import torch; print(torch.__version__, torch.cuda.get_device_name()); assert torch.backends.cudnn.version() == 92501'
ffprobe -version
hf auth login
bash prepare.sh "$VIDU_WORK/model"
```

`prepare.sh` 固定四个权重仓库的修订，先取受限的文本编码器，再取 Mini 的量化主干、Avatar refiner、两个 VAE 和语音编码器。已有完整目录可直接传给下文的 `--model`。重新登录终端后需恢复虚拟环境、HF_HOME 和 cuDNN 环境变量。[上游安装说明](https://github.com/vllm-project/vllm-omni/blob/f19a3a8c0c6545e8cb95419c7d7a516895caf8e4/docs/getting_started/installation/gpu/cuda.inc.md)

## 先拿一条输出，再测 10 秒

使用你有权使用的人像和至少 10 秒的 WAV，或下载官方公开输入。初次验证只生成 25 帧，比较时统一用 241 帧。每次用新的输出目录，以便保存前一次成绩。

```bash
mkdir -p inputs
assets=https://raw.githubusercontent.com/shengshu-ai/Vidu-S3/8bbc0e7fa769264212d85b4ab2eb1d3572b6bf85/assets
curl -fL "$assets/avatar_example_image.png" -o inputs/portrait.png
curl -fL "$assets/avatar_example_audio.wav" -o inputs/speech.wav
base=(--model "$VIDU_WORK/model" --image inputs/portrait.png --audio inputs/speech.wav --prompt "The presenter speaks to the camera.")
export HF_HUB_OFFLINE=1
python bench.py "${base[@]}" --sp 1 --frames 25 --warm-runs 0 --out runs/smoke
for sp in 1 2 4; do
    python bench.py "${base[@]}" --sp "$sp" --frames 241 --area 512 --warm-runs 2 --out "runs/512-sp$sp"
done
python bench.py "${base[@]}" --sp 4 --frames 241 --area 384 --warm-runs 2 --out runs/384-sp4
```

循环需要同一节点上可见的 4 张 GPU。只有一张卡就只跑 SP1。在 32 GB 卡上，给命令加 `--text-device cpu`；示例的大显存卡默认把文本编码器放在 rank 0。保留足够主机内存给编码器与输出帧。384 是单独的低分辨率实验，比较速度时同时检查口型、细节和最终宽高。

每组记录一次引擎启动、一次首次请求和指定次数的热请求（本表两次，脚本默认三次）。`wall_s` 从调用 generate 到取得完整 MP4 字节，包含模型各阶段、视频编码和音频封装；写盘、ffprobe 和启动单独处理。每个 MP4 经 ffprobe 检查帧数、帧率及音视频编码。`report.json` 给出每次的生成 fps 和实时倍率，以及热请求中位数。24 fps 是播放速率，`generated_fps` 是每秒墙钟时间产生的帧数。

```bash
ffprobe -v error -show_entries stream=codec_name,width,height,avg_frame_rate,nb_frames,duration,sample_rate \
    -of json runs/512-sp4/run-1.mp4
```

### B200 四卡重复请求

在上述固定 checkout 应用常驻补丁，使用同一个引擎连续跑三次。这个选项保留主干、refiner 和视频 VAE 的权重，每条请求都重置因果解码历史。已验证四张 B200 的 Mini、384 面积档，两次热请求的 241 帧和音频均已完整解码。服务流式首帧延迟需另外测试。

```bash
git -C .vendor/omni apply "$PWD/patches/resident-stages.patch"
python bench.py "${base[@]}" --variant avatar-mini --sp 4 --area 384 --frames 241 \
  --resident --warm-runs 2 --out runs/b200-mini4-resident-384
```

### 进一步缩短生成耗时

在常驻补丁上叠加下面的输出补丁。`packed` 在 GPU 上执行与默认实现相同的像素转换，以 uint8 传回 CPU。`ultrafast` 还将 H.264 编码器设为 ultrafast，保留 CRF 18 和原有水印。该预设会改变成片码率与文件大小。以下两条命令分别测 576 × 1024 标准档和 384 × 672 实验预览档。

```bash
git -C .vendor/omni apply "$PWD/patches/preview-output.patch"
python bench.py "${base[@]}" --sp 4 --resident --area 384 --encode-mode packed --warm-runs 2 --out runs/packed-384
python bench.py "${base[@]}" --sp 4 --resident --area 256 --encode-mode ultrafast --warm-runs 3 --out runs/preview-256
```

同样的四张 B200，给运行时 8 个逻辑 CPU 后，384 面积档的 GPU 转帧为 14.93 秒（0.672×），再用 ultrafast 为 13.73 秒（0.733×）。同一 ultrafast 配置限制为 2 个逻辑 CPU，耗时增至 34.15 秒。256 面积档在 8 个逻辑 CPU 下为 11.49 秒（0.874×）。复现时记录容器可见的 CPU 集合，并给模型进程和视频编码保留足够的 CPU 配额。

把容器的可见 CPU 提到 32 个逻辑核，在同一台四卡 B200 节点得到以下结果。测试保留相同的 241 帧和驱动音频。192 和 256 是这份 recipe 新增的低分辨率预览档。

| 面积档 | 成片宽 × 高 | 热请求中位数 | 实时倍率 | 报告 |
| --- | --- | ---: | ---: | --- |
| 192 | 288 × 512 | 8.90 秒 | 1.128× | [逐次耗时](docs/reports/b200-mini4-192-ultrafast-32cpu.json) |
| 256 | 384 × 672 | 9.66 秒 | 1.039× | [逐次耗时](docs/reports/b200-mini4-256-ultrafast-32cpu.json) |
| 384 | 576 × 1024 | 12.67 秒 | 0.793× | [逐次耗时](docs/reports/b200-mini4-384-ultrafast-32cpu.json) |

### 30 秒复测

同一 384 × 672 配置，使用完整 30 秒官方音频，生成 721 帧、30.04 秒的带声视频。两次热请求分别耗时 26.38 和 26.12 秒，中位数 26.25 秒，**1.144×**。首次请求 40.70 秒。全部 721 帧与 48 kHz 音轨均已解码校验。[实测报告](docs/long-runs/b200-mini4-256-ultrafast-32cpu.json) · [30 秒原始成片](docs/samples/b200-preview256-30s.mp4)

```bash
python bench.py "${base[@]}" --sp 4 --resident --area 256 --frames 721 \
  --encode-mode ultrafast --warm-runs 2 --out runs/preview-256-30s
```

### 用实测的 CUDA 容器运行

本项目的 GPU 结果使用 `vllm/vllm-omni:v0.34.0`，PyTorch 为 `2.14.0+cu130`。在四张已分配 GPU 的节点上，准备好上述固定 checkout、三个补丁、模型目录和 `inputs/` 后，可以直接使用镜像里的 vLLM、PyAV 和 FFmpeg。容器需要看见 32 个逻辑 CPU 才与上表的 32 核实验条件一致。

```bash
mkdir -p "$VIDU_WORK/cache" "$VIDU_WORK/runs"
docker run --rm --gpus all --shm-size=32g --user "$(id -u):$(id -g)" \
  -v "$PWD:/recipe:ro" -v "$VIDU_WORK/model:/model:ro" \
  -v "$VIDU_WORK/cache:/cache" -v "$VIDU_WORK/runs:/runs" \
  -e HOME=/cache -e HF_HOME=/cache/huggingface -e HF_HUB_OFFLINE=1 \
  -e OMP_NUM_THREADS=4 -e PYTHONPATH=/recipe/.vendor/omni -w /recipe/.vendor/omni \
  --entrypoint python3 \
  vllm/vllm-omni@sha256:9ebe23bf849e2cc2c0d474db6fbb964ca81ba0cee912b8c21b4bd38b5d1c0791 \
  /recipe/bench.py --model /model --image /recipe/inputs/portrait.png --audio /recipe/inputs/speech.wav \
  --variant avatar-mini --sp 4 --area 256 --resident --encode-mode ultrafast \
  --frames 241 --warm-runs 3 --out /runs/b200-mini-preview
```

复现基线 Pro 时，将最后两行推理选项改为 `--variant avatar-pro --area 512 --frames 241 --warm-runs 2 --out /runs/pro-512`，并事先按下文下载 Pro 主干。每次使用新的输出目录。

## 实时交互用官方 Studio

需要边说边播时，PR 的完整 MP4 接口测不到首帧。官方 Studio 已提供 H.264 流式引擎与浏览器客户端。另开干净的终端，新建 Python 3.14 环境，使用上游配套 attention wheels、8 张 GPU、有模型权限的 HF 登录和 Director 需要的 DashScope key。Key 只在 GPU 服务端输入。[固定版本的 Studio 快速启动](https://github.com/shengshu-ai/Vidu-S3/tree/8bbc0e7fa769264212d85b4ab2eb1d3572b6bf85#stream-in-real-time-with-s3-studio)

```bash
git clone https://github.com/shengshu-ai/Vidu-S3.git
cd Vidu-S3
git checkout --detach 8bbc0e7fa769264212d85b4ab2eb1d3572b6bf85
conda create -n vidu-studio python=3.14 pip -y
conda activate vidu-studio
python -m pip install -r requirements.txt
hf auth login
bash scripts/start-all.sh --local
```

在支持 WebCodecs H.264 的浏览器打开 `http://localhost:8000`。远程卡可用 `ssh -L 8000:127.0.0.1:8000 USER@GPU_HOST` 转发。在 Studio 的 Avatar 页面启动会话。单独记录提交输入到首个可播放画面的延迟，并记录连续 30 秒实际收到的帧数和卡顿次数。官方 Studio 与本 PR 的离线结果分开报告。

## Avatar Pro 与跨卡型测试

发布的量化权重使用 `gemm_backend` 标记 INT8 或 W4A8。附带的补丁让固定 PR 同时识别该字段和先前的 `precision` 字段，继续检查任务、模型类型、精度和分片索引。Mini 与 Pro 共用文本与音频编码器、视频编解码器及 Avatar refiner。要加入 Pro，只需另备约 89 GB 主干权重，总模型目录约 177 GB，环境与临时空间另计。

```bash
# 准备阶段需联网，生成阶段可以离线。
unset HF_HUB_OFFLINE
hf download GensPI/Vidu-S3 --revision 7c4b7ba85b3d9fad8e88eb46010ab4bd595ecaf6 \
  --include 'avatar-pro/model_index.json' 'avatar-pro/backbone/quantized/*' --local-dir "$VIDU_WORK/model"
export HF_HUB_OFFLINE=1
python bench.py "${base[@]}" --variant avatar-pro --frames 25 --warm-runs 0 --out runs/pro-smoke
python bench.py "${base[@]}" --variant avatar-pro --frames 241 --warm-runs 2 --out runs/pro-512
```

Pro 使用同节点四卡 TP4。对比 H200、B200 和 RTX PRO 6000 Blackwell Server Edition 时，保持 seed、音视频、帧数、面积档与输出检查一致。页面每组原始报告包含首次及热请求的墙钟时间，单位为秒。

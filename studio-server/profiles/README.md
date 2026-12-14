# 用八张 RTX PRO 6000 启动 Avatar Mini

该配置在同一台机器上用八个 Ulysses rank 生成一路视频。补丁基于 vLLM-Omni 的固定提交，开放 Mini 的 SP8，把音频 VAE 的 DAC 编码放到 CUDA，并复用已有的多卡空间分片 VAE。输出保留原来的 24 fps、音轨与水印。在相同输入和种子下，加速后的视频像素会有变化。[同输入实测与质量比较](https://lishunyang12.github.io/vidu-s3-realtime-lab/studio/benchmarks/)

先按工作台服务说明准备模型目录、私有媒体目录和 Python 环境。八张 GPU 需要对同一进程可见。将 `STUDIO_DIR` 设为本仓库的 `studio-server` 绝对路径，将 `OMNI_ROOT` 设为 vLLM-Omni 的 Git 仓库路径，选择一个尚未创建的目录作为 `STUDIO_SOURCE`。[服务设置](../README.md) · [模型运行环境](https://github.com/vllm-project/vllm-omni/pull/11999)

```bash
export STUDIO_SOURCE=/path/to/new/vidu-fast-sp8
git -C "$OMNI_ROOT" worktree add --detach "$STUDIO_SOURCE" 0b865e9c5e6d50ee660726ccdb7b76249eadf0ea
git -C "$STUDIO_SOURCE" apply --check "$STUDIO_DIR/profiles/mini-fast-sp8.patch"
git -C "$STUDIO_SOURCE" apply "$STUDIO_DIR/profiles/mini-fast-sp8.patch"
cd "$STUDIO_SOURCE"
export PYTHONPATH="$STUDIO_SOURCE${PYTHONPATH:+:$PYTHONPATH}"
vllm serve "$MODEL_ROOT" --omni --host 127.0.0.1 --port 8765 \
  --served-model-name vidu-s3-mini --ulysses-degree 8 \
  --deploy-config "$STUDIO_DIR/profiles/mini-fast-sp8.yaml" \
  --allowed-local-media-path "$STUDIO_PRIVATE/media"
```

在另一个终端启动桥接服务，使用 `--port 8766 --engine avatar-mini=8765` 以及相同的媒体目录。在工作台中选“自有 GPU · 实时流”，连接桥接服务后可上传自己的头像、语音和提示词。[连接与验证](../README.md)

## 同时提供 Mini 和 Pro

同节点的八张卡也可分为两个相互独立的四卡组。工作台会显示两个模型。此模式下单路 Mini 使用 SP4；单路八卡 SP8 的测量单列在实测页中。以下示例假设八张可用卡的物理序号为 0–7。在调度器分配的环境里，将这两个列表替换为实际获配的 GPU 序号或 UUID。

为两个引擎各开一个终端。Mini 使用上面的加速源码，Pro 使用原始源码及官方量化权重。让两个实例共享同一个私有媒体目录。

```bash
# 第一个终端
cd "$STUDIO_SOURCE"
CUDA_VISIBLE_DEVICES=0,1,2,3 PYTHONPATH="$STUDIO_SOURCE" \
  vllm serve "$MODEL_ROOT" --omni --host 127.0.0.1 --port 8765 \
  --served-model-name vidu-s3-mini --ulysses-degree 4 \
  --deploy-config "$STUDIO_DIR/profiles/mini-fast-sp4.yaml" \
  --allowed-local-media-path "$STUDIO_PRIVATE/media"
```

```bash
# 第二个终端
cd "$OMNI_ROOT"
CUDA_VISIBLE_DEVICES=4,5,6,7 PYTHONPATH="$OMNI_ROOT" \
  vllm serve "$MODEL_ROOT" --omni --host 127.0.0.1 --port 8767 \
  --served-model-name vidu-s3-pro \
  --deploy-config "$STUDIO_DIR/profiles/pro-tp4.yaml" \
  --allowed-local-media-path "$STUDIO_PRIVATE/media"
```

在第三个终端运行桥接服务。连接方法与八卡 Mini 相同。

```bash
python "$STUDIO_DIR/server.py" --port 8766 \
  --engine avatar-mini=8765 --engine avatar-pro=8767 \
  --media-dir "$STUDIO_PRIVATE/media" --token-file "$STUDIO_PRIVATE/token"
```

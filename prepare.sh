#!/usr/bin/env bash
set -euo pipefail
root=${1:?Usage: bash prepare.sh /large-disk/vidu-avatar-mini}
command -v hf >/dev/null
# Fetch the gated dependency first. The Hub CLI resumes interrupted transfers.
hf download google/t5gemma-9b-9b-prefixlm-it --revision b72b180286acafe42287e8287684dd49e0a7b846 \
  --include '*.json' '*.model' '*.safetensors' 'LICENSE*' --local-dir "$root/local/text_encoder"
hf download GensPI/Vidu-S3 --revision 7c4b7ba85b3d9fad8e88eb46010ab4bd595ecaf6 \
  --include 'model_index.json' 'avatar-mini/model_index.json' 'avatar-mini/backbone/quantized/*' \
  'refiner/avatar/quantized/*' 'audio_vae/*' 'lightvae/*' 'LICENSE' 'NOTICE' 'THIRD_PARTY_NOTICES.md' \
  --local-dir "$root"
hf download Wan-AI/Wan2.2-TI2V-5B Wan2.2_VAE.pth \
  --revision 921dbaf3f1674a56f47e83fb80a34bac8a8f203e --local-dir "$root/local/video_vae"
hf download facebook/wav2vec2-base-960h config.json preprocessor_config.json model.safetensors \
  --revision 22aad52d435eb6dbaf354bdad9b0da84ce7d6156 --local-dir "$root/local/wav2vec"

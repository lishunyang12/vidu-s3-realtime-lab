"use strict";

const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const info = document.querySelector("#info");
const level = document.querySelector("#level");
const stopButton = document.querySelector("#stop");
const portrait = new Image();
portrait.src = "../default-portrait.jpg";
portrait.onload = () => draw(0);
let session;
let generation = 0;

// Coordinates are for this specific original portrait, in the canvas's pixel space.
function draw(amount) {
  if (!portrait.naturalWidth) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.drawImage(portrait, 0, 0, w, h);
  if (amount < 0.015) return;
  const cx = w * 0.526;
  const seam = h * 0.511;
  const radius = w * 0.075;
  const depth = h * 0.072;
  const rise = h * 0.004 * amount;
  const drop = h * 0.021 * amount;
  const scaleX = portrait.naturalWidth / w;
  const scaleY = portrait.naturalHeight / h;
  for (let x = Math.floor(cx-radius); x < cx+radius; x += 2) {
    const normalized = (x + 1 - cx) / radius;
    const softness = Math.max(0, 1 - normalized * normalized) ** 1.4;
    const y = seam - normalized * normalized * h * 0.009;
    const up = softness * rise;
    const down = softness * drop;
    ctx.drawImage(portrait, x*scaleX, (y-depth)*scaleY, 2*scaleX, depth*scaleY, x, y-depth, 2, depth-up);
    ctx.fillStyle = "#442723";
    ctx.fillRect(x, y-up-0.4, 2, up+down+1);
    ctx.drawImage(portrait, x*scaleX, y*scaleY, 2*scaleX, depth*scaleY, x, y+down, 2, depth-down);
  }
}

function cleanup(s) {
  if (!s) return;
  cancelAnimationFrame(s.frame);
  if (s.media) {
    s.media.onended = null;
    s.media.pause();
    s.media.removeAttribute("src");
    s.media.load();
  }
  s.stream?.getTracks().forEach(track => track.stop());
  if (s.objectUrl) URL.revokeObjectURL(s.objectUrl);
  if (s.context && s.context.state !== "closed") s.context.close().catch(() => {});
}

function stop(message = "已停止。") {
  generation++;
  cleanup(session);
  session = null;
  level.value = 0;
  draw(0);
  info.textContent = message;
  stopButton.disabled = true;
}

async function start(mode, file) {
  stop("正在打开声音输入…");
  const serial = generation;
  const s = {};
  session = s;
  stopButton.disabled = false;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw Error("当前浏览器不支持音频分析。");
    s.context = new Audio();
    await s.context.resume();
    if (serial !== generation) return;
    const analyser = s.context.createAnalyser();
    analyser.fftSize = 1024;
    let source;
    if (mode === "mic") {
      if (!navigator.mediaDevices?.getUserMedia) throw Error("当前浏览器无法访问麦克风。");
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
      if (serial !== generation) {stream.getTracks().forEach(track => track.stop()); return;}
      s.stream = stream;
      source = s.context.createMediaStreamSource(stream);
    } else {
      s.media = document.createElement("audio");
      if (file) s.objectUrl = URL.createObjectURL(file);
      s.media.src = s.objectUrl || "../sample-voice.mp3";
      source = s.context.createMediaElementSource(s.media);
      source.connect(s.context.destination);
      s.media.onended = () => {if (generation === serial) stop("播放结束。");};
      await s.media.play();
      if (serial !== generation) return;
    }
    source.connect(analyser);
    const waveform = new Float32Array(analyser.fftSize);
    let envelope = 0;
    info.textContent = mode === "mic" ? "麦克风已连接，请说话。" : "正在根据音频驱动口型。";
    function animate() {
      if (serial !== generation) return;
      analyser.getFloatTimeDomainData(waveform);
      let power = 0;
      for (const x of waveform) power += x * x;
      const target = Math.min(1, Math.max(0, (Math.sqrt(power / waveform.length) - .006) * 8));
      envelope += (target - envelope) * (target > envelope ? .65 : .25);
      level.value = envelope;
      draw(envelope);
      s.frame = requestAnimationFrame(animate);
    }
    animate();
  } catch (e) {
    if (serial === generation) stop(e.name === "NotAllowedError" ? "麦克风权限未开启，可以试听示例或选择本机音频。" : "声音输入失败：" + e.message);
  }
}

document.querySelector("#demo").onclick = () => start("sample");
document.querySelector("#mic").onclick = () => start("mic");
document.querySelector("#file").onchange = e => {
  const file = e.target.files[0];
  if (file) start("file", file);
  e.target.value = "";
};
stopButton.onclick = () => stop();
window.addEventListener("pagehide", () => stop());

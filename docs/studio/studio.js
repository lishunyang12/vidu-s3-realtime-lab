'use strict';

const $ = id => document.getElementById(id);
let backend = null;
let connectionAttempt = null;
let activeJob = null;
let player = null;
let audioFile = null;
let audioDuration = null;
let audioVersion = 0;
let audioPending = false;
let framesEdited = false;
let mic = null;
let micGeneration = 0;
let audioUrl = '';
let imageUrl = '';
let recordedUrl = '';
const isPublicDemo = () => $('provider').value === 'cloud';

function networkPanel(open) {
  $('network').hidden = !open;
  $('network-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('endpoint').focus();
}

function render() {
  $('connection').textContent = isPublicDemo() ? '自有 GPU' : backend ? '已连接' : '未连接';
  $('light').className = 'light' + (activeJob ? ' busy' : backend ? ' on' : '');
  $('generate').firstElementChild.textContent = activeJob ? '停止接收' : isPublicDemo() ? '生成公开示例' : backend ? '生成数字人视频' : '连接推理服务';
  $('provider').disabled = !!activeJob;
  $('network-toggle').disabled = !!activeJob;
  $('generate').formNoValidate = isPublicDemo() || !!activeJob;
  $('variant').disabled = !backend || !!activeJob;
  $('resolution').disabled = !backend || !!activeJob;
  $('sample').disabled = !!activeJob;
  $('replay-model').disabled = !!activeJob;
  $('connect').disabled = !!activeJob || !!connectionAttempt;
}

function serviceUrl(value) {
  const u = new URL(value.trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw Error('请输入不含凭据、查询参数或片段的 HTTP 服务地址。');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw Error('远程服务需要 HTTPS。本机转发可使用 http://127.0.0.1。');
  return u.href.replace(/\/+$/, '');
}

function auth(token) {
  return token ? { Authorization: 'Bearer ' + token } : {};
}

async function requireOk(response) {
  if (response.ok) return response;
  let detail = '';
  try {
    const payload = await response.json();
    if (typeof payload.detail === 'string') detail = payload.detail.slice(0, 240);
  } catch { /* A proxy may return an HTML error. */ }
  throw Error('服务返回 HTTP ' + response.status + (detail ? ' · ' + detail : ''));
}

function options(element, rows) {
  element.replaceChildren(...rows.map(([value, label]) => new Option(label, value)));
}

function chosenVariant() {
  return backend?.variants.find(v => v.id === $('variant').value);
}

function setVariant() {
  const v = chosenVariant();
  options($('resolution'), (v?.areas || []).map(a => [String(a), String(a)]));
  updateFrames();
}

function setProvider() {
  const demo = isPublicDemo();
  $('community-demo').hidden = !demo;
  for (const id of ['private-input','private-model','private-settings']) $(id).hidden = demo;
  if (demo) stopMic(true);
  networkPanel(false);
  clearPlayback();
  $('portrait').src = !demo && imageUrl ? imageUrl : './default-portrait.jpg';
  $('backdrop').style.backgroundImage = !demo && imageUrl ? 'url("' + imageUrl + '")' : '';
  $('stage-note').textContent = demo ? '公开示例 · 就绪' : '等待生成';
  $('job-status').textContent = demo ? '使用公开素材即可试跑。社区 Space 将在生成完成后返回 MP4。' : backend ? '自有 GPU 服务已连接。' : '连接自有推理服务后即可开始实时生成。';
  $('progress').value = 0;
  $('progress-label').textContent = '就绪';
  $('event-list').replaceChildren();
  render();
}
$('provider').onchange = setProvider;
$('network-toggle').onclick = () => {
  if (isPublicDemo()) { $('provider').value = 'private'; setProvider(); }
  networkPanel($('network').hidden);
};
for (const id of ['endpoint', 'token']) $(id).oninput = () => {
  connectionAttempt?.abort();
  backend = null;
  render();
};
$('variant').onchange = setVariant;
$('connect-form').onsubmit = async event => {
  event.preventDefault();
  if (activeJob || connectionAttempt) return;
  const attempt = new AbortController();
  connectionAttempt = attempt;
  const timeout = setTimeout(() => attempt.abort(), 15000);
  backend = null;
  render();
  $('network-info').textContent = '正在查询服务可用模型…';
  try {
    const root = serviceUrl($('endpoint').value), token = $('token').value.trim();
    const response = await requireOk(await fetch(root + '/api/capabilities', { headers: auth(token), signal: attempt.signal, cache: 'no-store', redirect: 'error', credentials: 'omit' }));
    const caps = await response.json();
    const variants = (caps.variants || []).filter(v => typeof v.id === 'string' && Array.isArray(v.areas) && v.areas.length);
    if (!caps.ready || !variants.length) throw Error('服务尚未就绪，或没有可用模型。');
    if (attempt.signal.aborted) return;
    backend = { root, token, variants, caps };
    options($('variant'), variants.map(v => [v.id, v.label || v.id]));
    setVariant();
    $('network-info').textContent = '连接成功，可用模型 ' + variants.map(v => v.label || v.id).join('、');
    $('job-status').textContent = '服务已就绪。选择或录制驱动音频后即可生成。';
    networkPanel(false);
  } catch (error) {
    $('network-info').textContent = error.name === 'AbortError' ? '连接超时或地址已更改，请重新连接。' : error.message === 'Failed to fetch' ? '无法连接。请检查服务地址、端口转发和服务端允许的网页来源。' : error.message;
  } finally {
    clearTimeout(timeout);
    connectionAttempt = null;
    render();
  }
};

function revoke(url) { if (url) URL.revokeObjectURL(url); }
function showPortrait() {
  $('output').pause();
  $('output').hidden = true;
  $('portrait').hidden = false;
  $('stage').classList.remove('playing');
  $('stage-mode').textContent = '参考人像';
  $('show-portrait').hidden = !$('output').getAttribute('src');
  $('show-portrait').textContent = '返回视频';
}

function showVideo(label) {
  $('portrait').hidden = true;
  $('output').hidden = false;
  $('stage').classList.add('playing');
  $('stage-mode').textContent = label;
  $('show-portrait').hidden = false;
  $('show-portrait').textContent = '查看人像';
}

let videoLabel = '';
$('show-portrait').onclick = () => $('output').hidden ? showVideo(videoLabel) : showPortrait();
function playReplay() {
  if (activeJob) return;
  clearPlayback();
  const selected = $('replay-model').selectedOptions[0];
  $('output').src = selected.value;
  videoLabel = selected.dataset.label;
  showVideo(videoLabel);
  $('stage-note').textContent = '已录样片';
  $('output').play().catch(() => {});
}
$('sample').onclick = playReplay;
$('replay-model').onchange = playReplay;
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if ($('stage').requestFullscreen) await $('stage').requestFullscreen();
    else if (!$('output').hidden && $('output').webkitEnterFullscreen) $('output').webkitEnterFullscreen();
    else $('job-status').textContent = '当前浏览器不支持此预览的全屏模式。';
  } catch (e) { $('job-status').textContent = e.message; }
};

$('image-file').onchange = () => {
  const file = $('image-file').files[0];
  revoke(imageUrl);
  imageUrl = file ? URL.createObjectURL(file) : '';
  $('portrait').src = imageUrl || './default-portrait.jpg';
  $('backdrop').style.backgroundImage = imageUrl ? 'url("' + imageUrl + '")' : '';
  $('image-name').textContent = file?.name || '默认人像';
  if (!activeJob) showPortrait();
};

function updateFrames() {
  const frames = $('frames');
  const cap = Number(chosenVariant()?.max_frames) || 1441;
  frames.setCustomValidity('');
  if (audioDuration === null) {
    frames.max = String(cap);
    $('frames-help').textContent = audioPending ? '正在读取音频时长…' : audioFile ? '请按音频时长设置帧数，25 帧至少需要 1 秒。' : '选择音频后自动匹配帧数，可手动缩短。';
    return;
  }
  const limit = 1 + 12 * Math.min(Math.floor(audioDuration * 2), Math.floor((cap - 1) / 12));
  if (limit < 25) {
    frames.max = String(cap);
    frames.value = '25';
    const message = '音频不足 1 秒，请重新录制或选择较长音频。';
    $('frames-help').textContent = message;
    frames.setCustomValidity(message);
    return;
  }
  frames.max = String(limit);
  if (!framesEdited || Number(frames.value) > limit) frames.value = String(limit);
  $('frames-help').textContent = '音频 ' + audioDuration.toFixed(2) + ' 秒，可生成 25 至 ' + limit + ' 帧，每次增加 12 帧。';
}
$('frames').addEventListener('input', () => { framesEdited = true; });

async function setAudio(file) {
  const version = ++audioVersion;
  audioFile = file;
  audioDuration = null;
  audioPending = !!file;
  framesEdited = false;
  revoke(audioUrl);
  audioUrl = file ? URL.createObjectURL(file) : '';
  const audio = $('audio-preview');
  $('audio-name').textContent = file?.name || '尚未选择音频';
  audio.hidden = !file;
  audio.onloadedmetadata = null;
  if (audioUrl) audio.src = audioUrl;
  else audio.removeAttribute('src');
  updateFrames();
  if (!file) return;
  try {
    // Recorder WebM commonly omits duration. Decode its actual samples at the
    // server's sample rate, which also avoids MP3 container padding estimates.
    const Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const context = new Context(1, 1, 48000);
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (version === audioVersion) audioDuration = decoded.length / decoded.sampleRate;
  } catch {
    const useMetadata = () => {
      if (version !== audioVersion || !Number.isFinite(audio.duration)) return;
      audioDuration = audio.duration;
      updateFrames();
    };
    if (version === audioVersion) {
      audio.onloadedmetadata = useMetadata;
      useMetadata();
    }
  } finally {
    if (version === audioVersion) {
      audioPending = false;
      updateFrames();
    }
  }
}

$('use-sample-audio').onclick = async () => {
  stopMic(true);
  const selection = ++audioVersion;
  const button = $('use-sample-audio');
  button.disabled = true;
  try {
    const response = await requireOk(await fetch('./sample-voice.mp3'));
    const blob = await response.blob();
    if (selection !== audioVersion) return;
    $('audio-file').value = '';
    await setAudio(new File([blob], '示例语音.mp3', {type:'audio/mpeg'}));
  } catch (error) {
    if (selection === audioVersion) $('job-status').textContent = '读取示例语音失败。' + error.message;
  } finally { button.disabled = false; }
};

function stopMic(discard = false) {
  if (discard) micGeneration++;
  if (mic) {
    if (mic.recorder.state !== 'inactive') mic.recorder.stop();
    for (const track of mic.stream.getTracks()) track.stop();
    mic = null;
  }
  document.body.classList.remove('recording');
  $('record').textContent = '录音';
}
$('audio-file').onchange = () => { stopMic(true); setAudio($('audio-file').files[0] || null); };
$('record').onclick = async () => {
  if (mic) { stopMic(); return; }
  const generation = ++micGeneration;
  ++audioVersion;
  audioPending = false;
  let stream;
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw Error('当前浏览器不支持录音，请上传音频。');
    $('record').disabled = true;
    stream = await navigator.mediaDevices.getUserMedia({audio:true});
    if (generation !== micGeneration) { stream.getTracks().forEach(t => t.stop()); return; }
    const mimeType = ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, mimeType ? {mimeType} : {});
    const parts = [];
    mic = { stream, recorder };
    recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      if (generation !== micGeneration || !parts.length) return;
      const type = recorder.mimeType || parts[0].type;
      const extension = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      $('audio-file').value = '';
      setAudio(new File(parts, '麦克风录音.' + extension, {type}));
    };
    recorder.onerror = () => { stopMic(true); $('job-status').textContent = '录音失败，请重新录音或上传音频。'; };
    recorder.start();
    document.body.classList.add('recording');
    $('record').textContent = '停止录音';
    $('audio-name').textContent = '正在录音…';
  } catch (error) {
    stream?.getTracks().forEach(t => t.stop());
    $('job-status').textContent = error.name === 'NotAllowedError' ? '麦克风权限未授予。可上传音频或在浏览器中允许录音。' : error.message;
  } finally { $('record').disabled = false; }
};

function log(message) {
  const li = document.createElement('li');
  li.textContent = message;
  $('event-list').append(li);
  if ($('event-list').children.length > 100) $('event-list').firstChild.remove();
}
function clearPlayback() {
  if (player) player.dispose();
  player = null;
  const video = $('output');
  video.pause();
  video.removeAttribute('src');
  video.load();
  revoke(recordedUrl);
  recordedUrl = '';
  $('download').hidden = true;
  $('download').removeAttribute('href');
  showPortrait();
}

function streamMime(first) {
  const prefix = [97, 118, 99, 67]; // avcC contains the actual profile, constraints and level.
  for (let i = 0; i + 8 < first.length; i++) {
    if (prefix.every((byte, j) => first[i+j] === byte) && first[i+4] === 1) {
      const codec = Array.from(first.subarray(i+5, i+8), n => n.toString(16).padStart(2,'0')).join('');
      return 'video/mp4; codecs="avc1.' + codec + ', mp4a.40.2"';
    }
  }
  return null;
}

function livePlayer() {
  const video = $('output'), parts = [];
  let ms = null, sb = null, url = '', next = 0, ended = false, failed = false, disposed = false;
  function offline() {
    if (failed || disposed) return;
    failed = true;
    $('stage-note').textContent = '正在接收，完成后可播放';
  }
  function pump() {
    if (!ms || disposed || failed || ms.readyState !== 'open') return;
    try {
      if (!sb) {
        if (!parts.length) return;
        const mime = streamMime(parts[0]) || 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
        if (!MediaSource.isTypeSupported(mime)) { offline(); return; }
        sb = ms.addSourceBuffer(mime);
        sb.addEventListener('updateend', pump);
        sb.addEventListener('error', offline);
      }
      if (!sb.updating && next < parts.length) {
        sb.appendBuffer(parts[next++]);
      } else if (ended && !sb.updating) ms.endOfStream();
    } catch { offline(); }
  }
  return {
    append(bytes) {
      parts.push(bytes);
      if (parts.length === 1 && window.MediaSource) {
        try {
          ms = new MediaSource();
          ms.addEventListener('sourceopen', pump);
          url = URL.createObjectURL(ms);
          video.src = url;
          showVideo(videoLabel);
          video.play().catch(() => {});
        } catch { offline(); }
      } else if (!window.MediaSource) offline();
      pump();
    },
    finish() {
      if (!parts.length) throw Error('服务结束时未收到可播放的视频。');
      ended = true;
      pump();
      const blob = new Blob(parts, {type:'video/mp4'});
      recordedUrl = URL.createObjectURL(blob);
      if (!ms || failed || video.error) { video.src = recordedUrl; video.load(); }
      video.onerror = () => {
        if (video.getAttribute('src') !== recordedUrl && recordedUrl) { video.src = recordedUrl; video.load(); }
      };
      showVideo(videoLabel);
      $('download').href = recordedUrl;
      $('download').hidden = false;
    },
    dispose() {
      disposed = true;
      video.onerror = null;
      ms?.removeEventListener('sourceopen', pump);
      sb?.removeEventListener('updateend', pump);
      sb?.removeEventListener('error', offline);
      revoke(url);
    }
  };
}

async function readEvents(response, handle) {
  if (!response.body || !response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) throw Error('服务未返回任务事件流。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let text = '', event = '', data = [];
  function line(s) {
    if (s.endsWith('\r')) s = s.slice(0,-1);
    if (!s) {
      const payload = data.join('\n');
      if (payload.trim()) handle(event || 'message', JSON.parse(payload));
      event = ''; data = []; return;
    }
    const [key, ...rest] = s.split(':');
    const value = rest.join(':').replace(/^ /,'');
    if (key === 'event') event = value;
    else if (key === 'data') data.push(value);
  }
  try {
    while (true) {
      const part = await reader.read();
      text += part.done ? decoder.decode() : decoder.decode(part.value, {stream:true});
      let end;
      while ((end = text.indexOf('\n')) >= 0) { line(text.slice(0,end)); text = text.slice(end+1); }
      if (part.done) { if (text) line(text); line(''); break; }
    }
  } finally { reader.releaseLock(); }
}

async function generatePublicDemo() {
  const job = new AbortController();
  activeJob = job;
  clearPlayback();
  $('event-list').replaceChildren();
  $('progress').removeAttribute('value');
  render();
  try {
    // The adapter owns its fixed public references and never receives form values.
    const blob = await ViduCloudDemo.generate({signal:job.signal, readEvents, status(label,message) {
      $('progress-label').textContent = label;
      $('job-status').textContent = message;
      $('stage-note').textContent = '云端公开示例 · ' + label;
      log(message);
    }});
    recordedUrl = URL.createObjectURL(blob);
    $('output').src = recordedUrl;
    videoLabel = '云端生成 · Avatar Mini';
    showVideo(videoLabel);
    $('download').href = recordedUrl;
    $('download').hidden = false;
    $('progress').value = 100;
    $('progress-label').textContent = '已完成';
    $('stage-note').textContent = '云端示例生成完成';
    $('job-status').textContent = '社区 Space 已返回完整视频，可播放或下载。';
    log('完成 · ' + blob.size.toLocaleString() + ' 字节');
  } catch (error) {
    job.abort();
    const message = error.name === 'AbortError' ? '已停止接收。已提交的示例任务可能继续运行。' : error.message + ' 可打开社区工作台查看队列及配额。';
    $('job-status').textContent = message;
    $('progress').value = 0;
    $('progress-label').textContent = '已中断';
    $('stage-note').textContent = '云端任务已中断';
    log(message);
  } finally { activeJob = null; render(); }
}

$('job-form').onsubmit = async event => {
  event.preventDefault();
  if (activeJob) { activeJob.abort(); return; }
  if (isPublicDemo()) { await generatePublicDemo(); return; }
  if (!backend) { networkPanel(true); return; }
  if (mic) { $('job-status').textContent = '请先停止录音。'; return; }
  if (audioPending) { $('job-status').textContent = '正在读取音频时长，请稍候。'; return; }
  if (!audioFile) { $('job-status').textContent = '请选择示例语音、上传或录制驱动音频。'; $('audio-file').focus(); return; }
  const prompt = $('prompt').value.trim();
  if (/^[\[{]/.test(prompt)) {
    try { JSON.parse(prompt); } catch { $('job-status').textContent = '时间轴 JSON 格式有误。'; $('prompt').focus(); return; }
  }
  const job = new AbortController(), service = backend;
  activeJob = job;
  let finished = false, mediaBytes = 0;
  clearPlayback();
  $('event-list').replaceChildren();
  $('job-status').textContent = '正在提交素材…';
  $('stage-note').textContent = '等待服务输出';
  $('progress').removeAttribute('value');
  $('progress-label').textContent = '提交中';
  render();
  try {
    const form = new FormData();
    let portrait = $('image-file').files[0];
    if (!portrait) {
      const defaultImage = await requireOk(await fetch('./default-portrait.jpg', {signal:job.signal}));
      portrait = new File([await defaultImage.blob()], 'portrait.jpg', {type:'image/jpeg'});
    }
    for (const [name,value] of Object.entries({portrait, audio:audioFile, variant:$('variant').value, area:$('resolution').value, frames:$('frames').value, seed:$('seed').value})) form.append(name,value);
    if (prompt) form.append('prompt',prompt);
    const response = await requireOk(await fetch(service.root+'/api/generate', {method:'POST', headers:auth(service.token), body:form, signal:job.signal, redirect:'error', credentials:'omit'}));
    player = livePlayer();
    videoLabel = '实时生成';
    await readEvents(response, (type,payload) => {
      if (finished) return;
      if (type === 'error') throw Error(String(payload.message || '推理服务报告错误。'));
      if (type === 'started') {
        $('progress-label').textContent = '生成中';
        $('job-status').textContent = '推理服务已启动任务，等待首段视频。';
        log('服务已启动任务');
      } else if (type === 'media') {
        const binary = atob(payload.base64);
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        if (!bytes.length) return;
        mediaBytes += bytes.length;
        if ($('stage-note').textContent === '等待服务输出') $('stage-note').textContent = '正在接收视频';
        player.append(bytes);
        $('job-status').textContent = '已收到 ' + (mediaBytes/1048576).toFixed(2) + ' MiB 视频数据。';
        const time = Number.isFinite(payload.received_s) ? payload.received_s.toFixed(2) + ' 秒 · ' : '';
        log(time + '收到 ' + bytes.length.toLocaleString() + ' 字节');
      } else if (type === 'done') {
        videoLabel = '生成结果';
        player.finish();
        finished = true;
        $('progress').value = 100;
        $('progress-label').textContent = '已完成';
        $('stage-note').textContent = '生成完成';
        $('job-status').textContent = (Number.isFinite(payload.elapsed_s) ? '服务耗时 ' + payload.elapsed_s.toFixed(2) + ' 秒。' : '') + '可播放或下载完整视频。';
        log('完成 · ' + mediaBytes.toLocaleString() + ' 字节');
      } else if (payload.message) log(String(payload.message));
    });
    if (!finished) throw Error('连接已关闭，尚未收到任务完成事件。');
  } catch (error) {
    job.abort();
    const message = error.name === 'AbortError' ? '已停止接收。' : error.message;
    $('job-status').textContent = message;
    $('stage-note').textContent = '任务已中断';
    $('progress').value = 0;
    $('progress-label').textContent = '已中断';
    log(message);
  } finally { activeJob = null; render(); }
};

window.addEventListener('pagehide', () => {
  stopMic(true);
  activeJob?.abort();
  connectionAttempt?.abort();
  player?.dispose();
  revoke(imageUrl); revoke(audioUrl); revoke(recordedUrl);
});
setProvider();

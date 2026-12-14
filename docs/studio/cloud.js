'use strict';

// The public demonstration uses only these two previously published assets.
// It has no upload endpoint and takes no user-selected media, text or credentials.
window.ViduCloudDemo = (() => {
  const space = 'https://hugging-apps-vidu-s3-avatar.hf.space';
  const samples = 'https://lishunyang12.github.io/vidu-s3-realtime-lab/studio/';
  const publicFile = (name, mime) => ({
    path:samples + name, url:samples + name, orig_name:name, mime_type:mime, meta:{_type:'gradio.FileData'}
  });
  async function get(url, options, signal) {
    const response = await fetch(url, {...options, signal, credentials:'omit', referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error('社区 Space 返回 HTTP ' + response.status);
    return response;
  }
  function outputUrl(item) {
    const video = item?.video || item;
    if (video?.url) {
      const u = new URL(video.url, space);
      if (u.origin === space && !u.username && !u.password) return u.href;
    }
    if (typeof video?.path === 'string' && video.path.startsWith('/')) {
      return space + '/gradio_api/file=' + video.path.split('/').map(encodeURIComponent).join('/');
    }
    throw Error('社区 Space 未返回视频文件。');
  }
  async function generate({signal, readEvents, status}) {
    const data = [publicFile('default-portrait.jpg','image/jpeg'),publicFile('sample-voice.mp3','audio/mpeg'),
      'The presenter talks naturally to the camera.',1.5,42,null,null,null];
    const endpoint = space + '/gradio_api/call/generate';
    status('提交中','正在提交已发布的示例人像与语音链接。');
    const request = await get(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})},signal);
    const id = (await request.json()).event_id;
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw Error('社区 Space 未返回任务编号。');
    status('已提交','示例已提交至社区队列，视频将在任务完成后返回。');
    const events = await get(endpoint + '/' + encodeURIComponent(id),{},signal);
    let result = '';
    await readEvents(events,(type,value) => {
      if (type === 'error') {
        const message = typeof value === 'string' ? value : value?.error || value?.message;
        throw Error(typeof message === 'string' ? message.slice(0,420) : '社区 Space 任务失败，请检查 ZeroGPU 配额。');
      }
      if (type === 'generating') status('处理中','社区 Space 正在处理公开示例。');
      if (type === 'complete') result = outputUrl(Array.isArray(value) ? value[0] : value);
    });
    if (!result) throw Error('社区连接已结束，尚未收到视频。');
    status('接收视频','正在接收社区 Space 生成的完整 MP4。');
    const file = await get(result,{},signal);
    const dataBlob = await file.blob();
    if (!dataBlob.size || /text\/|json/i.test(dataBlob.type)) throw Error('社区 Space 返回的视频文件无效。');
    return new Blob([dataBlob], {type:'video/mp4'});
  }
  return Object.freeze({generate});
})();

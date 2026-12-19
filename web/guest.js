const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const room = (params.get('room') || '').toUpperCase();
let socket, pc, inputChannel, projectCopyChannel, remoteStream, pointerTimer;
let projectCopyHandle, projectCopyWriter, projectCopyChunks, projectCopyTransferId, projectCopyExpected = 0, projectCopyReceived = 0, projectCopyName = '';
const status = $('status');
const setStatus = (text, kind = '') => { status.textContent = text; status.className = `status-pill ${kind}`; };
const signalBase = params.get('signal') || location.origin;
const signalOrigin = new URL(signalBase, location.origin);
const signalUrl = `${signalOrigin.protocol === 'https:' ? 'wss:' : 'ws:'}//${signalOrigin.host}/signal?room=${encodeURIComponent(room)}&role=guest`;

function sendSignal(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
function sendInput(input) { if (inputChannel?.readyState === 'open') inputChannel.send(JSON.stringify({ type: 'input', input })); }

function setupInput() {
  const video = $('remote-screen');
  const point = (event) => {
    const rect = video.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    return { x, y };
  };
  video.addEventListener('pointermove', (event) => {
    const p = point(event); const cursor = $('local-cursor');
    cursor.style.left = `${p.x * video.clientWidth}px`; cursor.style.top = `${p.y * video.clientHeight}px`; cursor.classList.remove('hidden');
    if (inputChannel?.readyState === 'open') inputChannel.send(JSON.stringify({ type: 'pointer', ...p }));
    sendInput({ type: 'move', ...p });
    clearTimeout(pointerTimer); pointerTimer = setTimeout(() => cursor.classList.add('hidden'), 1500);
  });
  video.addEventListener('pointerdown', (event) => {
    event.preventDefault(); video.focus();
    sendInput({ type: 'button', button: event.button === 2 ? 'right' : event.button === 1 ? 'middle' : 'left', down: true });
  });
  video.addEventListener('pointerup', (event) => sendInput({ type: 'button', button: event.button === 2 ? 'right' : event.button === 1 ? 'middle' : 'left', down: false }));
  video.addEventListener('contextmenu', (event) => event.preventDefault());
  video.addEventListener('wheel', (event) => { event.preventDefault(); sendInput({ type: 'wheel', deltaY: event.deltaY }); }, { passive: false });
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) event.preventDefault();
    sendInput({ type: 'key', key: event.key === ' ' ? 'Space' : event.key, down: true, repeat: event.repeat });
  });
  window.addEventListener('keyup', (event) => sendInput({ type: 'key', key: event.key === ' ' ? 'Space' : event.key, down: false }));
  window.addEventListener('blur', () => {
    for (const button of ['left', 'right', 'middle']) sendInput({ type: 'button', button, down: false });
  });
}

function connect() {
  socket = new WebSocket(signalUrl);
  socket.onopen = () => setStatus('Connected to host', 'active');
  socket.onmessage = async ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'joined') { $('message').textContent = `Session ${room} · waiting for the host`; }
    if (message.type === 'peer-ready' && message.role === 'host') $('message').textContent = 'Host is online. Connecting video…';
    if (message.type === 'offer') {
      pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] });
      pc.onicecandidate = ({ candidate }) => candidate && sendSignal({ type: 'ice', candidate });
      pc.ontrack = ({ streams }) => {
        remoteStream = streams[0];
        const videoTrack = remoteStream.getVideoTracks()[0];
        const audioTrack = remoteStream.getAudioTracks()[0];
        if (videoTrack) $('remote-screen').srcObject = new MediaStream([videoTrack]);
        if (audioTrack) {
          const audio = $('remote-audio');
          audio.srcObject = new MediaStream([audioTrack]);
          $('enable-audio').disabled = false;
          $('audio-message').textContent = 'Host DAW audio';
          audio.play().then(() => {
            $('enable-audio').textContent = 'Mute audio';
            $('audio-message').textContent = 'Listening to host system audio';
          }).catch(() => {
            $('audio-message').textContent = 'Click Enable audio to hear the host';
          });
          audio.onplay = () => { $('enable-audio').textContent = 'Mute audio'; };
          audio.onpause = () => { $('enable-audio').textContent = 'Enable audio'; };
        }
        $('guest-placeholder').classList.add('hidden'); $('title').textContent = 'You’re in the DAW session';
        $('message').textContent = 'Your controls are active on the host computer.'; setStatus('Live', 'active');
      };
      pc.ondatachannel = ({ channel }) => {
        if (channel.label === 'project-copy') {
          projectCopyChannel = channel;
          channel.binaryType = 'arraybuffer';
          channel.onopen = () => { $('download-project').disabled = false; };
          channel.onmessage = handleProjectCopyMessage;
          channel.onclose = () => { $('download-project').disabled = true; abortProjectCopy(); };
          return;
        }
        inputChannel = channel; inputChannel.onopen = () => setupInput();
      };
      await pc.setRemoteDescription(message.sdp);
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); sendSignal({ type: 'answer', sdp: pc.localDescription });
    }
    if (message.type === 'ice' && pc) await pc.addIceCandidate(message.candidate).catch(() => {});
    if (message.type === 'peer-left') { setStatus('Host disconnected'); $('message').textContent = 'The host ended the session.'; }
  };
  socket.onclose = () => setStatus('Disconnected');
  socket.onerror = () => { setStatus('Connection failed'); $('message').textContent = 'Could not reach the host service.'; };
}

function sendProjectCopy(message) {
  if (projectCopyChannel?.readyState === 'open') projectCopyChannel.send(JSON.stringify(message));
}

async function handleProjectCopyMessage({ data }) {
  if (typeof data === 'string') {
    const message = JSON.parse(data);
    if (message.type === 'start') {
      projectCopyExpected = message.size;
      projectCopyReceived = 0;
      projectCopyTransferId = message.transferId;
      projectCopyName = projectCopyHandle?.name || message.fileName;
      projectCopyChunks = [];
      try {
        if (projectCopyHandle) projectCopyWriter = await projectCopyHandle.createWritable();
        else if (projectCopyExpected > 512 * 1024 * 1024) throw new Error('This browser cannot save large copies directly. Use Chrome or Edge for this project.');
        $('project-copy-status').textContent = `Receiving ${projectCopyName} · 0%`;
        sendProjectCopy({ type: 'ready', transferId: message.transferId, size: projectCopyExpected });
      } catch (error) {
        $('project-copy-status').textContent = error.message;
        sendProjectCopy({ type: 'cancel', transferId: message.transferId });
        $('download-project').disabled = false;
      }
      return;
    }
    if (message.type === 'complete') {
      if (projectCopyReceived !== projectCopyExpected) {
        $('project-copy-status').textContent = 'Project copy was incomplete. Please try again.';
        abortProjectCopy();
        $('download-project').disabled = false;
      } else {
        try {
          if (projectCopyWriter) { await projectCopyWriter.close(); projectCopyWriter = null; }
          else {
            const blob = new Blob(projectCopyChunks, { type: 'application/zip' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a'); link.href = url; link.download = projectCopyName; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }
        } catch (error) {
          $('project-copy-status').textContent = error.message;
          abortProjectCopy();
          $('download-project').disabled = false;
          return;
        }
        $('project-copy-status').textContent = `Saved ${projectCopyName}`;
        $('download-project').disabled = false;
        projectCopyHandle = null; projectCopyChunks = null; projectCopyTransferId = null;
      }
      return;
    }
    if (message.type === 'error') {
      $('project-copy-status').textContent = message.message;
      $('download-project').disabled = false;
      abortProjectCopy(); projectCopyTransferId = null;
    }
    return;
  }
  try {
    const chunk = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    if (projectCopyWriter) await projectCopyWriter.write(chunk);
    else projectCopyChunks.push(chunk);
    projectCopyReceived += chunk.byteLength;
    $('project-copy-status').textContent = `Receiving project copy · ${Math.floor(projectCopyReceived / projectCopyExpected * 100)}%`;
  } catch (error) {
    $('project-copy-status').textContent = error.message;
    if (projectCopyTransferId) sendProjectCopy({ type: 'cancel', transferId: projectCopyTransferId });
    abortProjectCopy();
    $('download-project').disabled = false;
  }
}

function abortProjectCopy() {
  if (projectCopyWriter) projectCopyWriter.abort().catch(() => {});
  projectCopyWriter = null; projectCopyHandle = null; projectCopyChunks = null;
}

$('leave').addEventListener('click', () => { if (projectCopyTransferId) sendProjectCopy({ type: 'cancel', transferId: projectCopyTransferId }); abortProjectCopy(); if (pc) pc.close(); if (socket) socket.close(); setStatus('Left session'); $('message').textContent = 'You left the session.'; });
$('download-project').addEventListener('click', async () => {
  if (projectCopyChannel?.readyState !== 'open') return;
  $('download-project').disabled = true;
  try {
    if (window.showSaveFilePicker) {
      projectCopyHandle = await window.showSaveFilePicker({
        suggestedName: 'DAW-project-copy.zip',
        types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }]
      });
    }
    $('project-copy-status').textContent = 'Asking host to prepare a project copy';
    sendProjectCopy({ type: 'request' });
  } catch (error) {
    $('download-project').disabled = false;
    if (error.name !== 'AbortError') $('project-copy-status').textContent = error.message;
  }
});
$('enable-audio').addEventListener('click', async () => {
  const audio = $('remote-audio');
  if (audio.paused || audio.muted) {
    audio.muted = false;
    await audio.play().catch(() => {});
    $('enable-audio').textContent = 'Mute audio';
    $('audio-message').textContent = 'Listening to host system audio';
  } else {
    audio.pause();
    $('audio-message').textContent = 'Host audio muted';
  }
});
if (!/^[A-Z0-9]{6,12}$/.test(room)) { setStatus('Invalid invite'); $('title').textContent = 'Invalid invite link'; $('message').textContent = 'Ask the host for a new invite link.'; }
else connect();

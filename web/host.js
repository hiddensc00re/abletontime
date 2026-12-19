const $ = (id) => document.getElementById(id);
const status = $('status');
const video = $('host-preview');
let roomCode, socket, pc, inputChannel, projectCopyChannel, projectTransferId, projectCopyPreparing = false, projectCopySession = 0, stream, selectedFolder;
let sourceMap = new Map();
let remotePoint = null;

const setStatus = (text, kind = '') => { status.textContent = text; status.className = `status-pill ${kind}`; };
const newRoomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
const socketUrl = (base, code, role) => `${base.replace(/^http/, 'ws').replace(/\/$/, '')}/signal?room=${code}&role=${role}`;

async function refreshScreens() {
  const screens = await window.hostBridge.listScreens();
  sourceMap = new Map(screens.map((screen) => [screen.id, screen]));
  const select = $('screen-select');
  select.innerHTML = '<option value="">Choose a screen…</option>';
  for (const screen of screens) {
    const option = document.createElement('option'); option.value = screen.id; option.textContent = screen.name; select.append(option);
  }
  if (screens.length) select.value = screens[0].id;
}

function sendSignal(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }

async function connectToGuest() {
  const projectSession = ++projectCopySession;
  const config = await window.hostBridge.screenSize();
  const pcConfig = { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] };
  pc = new RTCPeerConnection(pcConfig);
  pc.onicecandidate = ({ candidate }) => candidate && sendSignal({ type: 'ice', candidate });
  pc.onconnectionstatechange = () => {
    $('guest-status').textContent = pc.connectionState === 'connected' ? 'Guest connected' : `Guest ${pc.connectionState}`;
  };
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  inputChannel = pc.createDataChannel('remote-input', { ordered: true });
  inputChannel.onmessage = async ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'pointer') { remotePoint = message; drawGuestCursor(); return; }
    if (message.type === 'input') {
      const bounds = config[0]?.bounds || { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight };
      const scaled = message.input.type === 'move'
        ? { ...message.input, x: bounds.x + message.input.x * bounds.width, y: bounds.y + message.input.y * bounds.height }
        : message.input;
      await window.hostBridge.remoteInput(scaled).catch(() => {});
    }
  };
  projectCopyChannel = pc.createDataChannel('project-copy', { ordered: true });
  const copyChannel = projectCopyChannel;
  projectCopyChannel.bufferedAmountLowThreshold = 256 * 1024;
  projectCopyChannel.onmessage = async ({ data }) => {
    if (typeof data !== 'string') return;
    const message = JSON.parse(data);
    if (message.type === 'request') {
      if (projectTransferId || projectCopyPreparing) { copyChannel.send(JSON.stringify({ type: 'error', message: 'A project copy is already being prepared.' })); return; }
      projectCopyPreparing = true;
      $('project-copy-status').textContent = 'Preparing project copy';
      try {
        const archive = await window.hostBridge.createProjectArchive();
        if (projectSession !== projectCopySession || copyChannel.readyState !== 'open') { await window.hostBridge.deleteProjectArchive(archive.transferId); return; }
        projectTransferId = archive.transferId;
        copyChannel.send(JSON.stringify({ type: 'start', ...archive }));
      } catch (error) {
        $('project-copy-status').textContent = error.message;
        if (copyChannel.readyState === 'open') copyChannel.send(JSON.stringify({ type: 'error', message: error.message }));
      } finally {
        if (projectSession === projectCopySession) projectCopyPreparing = false;
      }
      return;
    }
    if (message.type === 'ready' && message.transferId === projectTransferId) {
      await sendProjectArchive(projectTransferId, message.size, copyChannel, projectSession);
      return;
    }
    if (message.type === 'cancel' && message.transferId === projectTransferId) {
      await window.hostBridge.deleteProjectArchive(projectTransferId);
      projectTransferId = null;
      $('project-copy-status').textContent = 'Project copy cancelled';
    }
  };
  projectCopyChannel.onopen = () => { $('download-project').disabled = false; };
  projectCopyChannel.onclose = () => {
    if (projectSession !== projectCopySession) return;
    $('download-project').disabled = true;
    if (projectTransferId) {
      window.hostBridge.deleteProjectArchive(projectTransferId).catch(() => {});
      projectTransferId = null;
    }
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  sendSignal({ type: 'offer', sdp: pc.localDescription });
}

function waitForProjectCopyBuffer(channel) {
  if (!channel || channel.bufferedAmount <= channel.bufferedAmountLowThreshold) return Promise.resolve();
  return new Promise((resolve) => {
    const ready = () => {
      channel.removeEventListener('bufferedamountlow', ready);
      channel.removeEventListener('close', ready);
      resolve();
    };
    channel.addEventListener('bufferedamountlow', ready, { once: true });
    channel.addEventListener('close', ready, { once: true });
    if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) ready();
  });
}

async function sendProjectArchive(transferId, size, channel, projectSession) {
  try {
    let offset = 0;
    while (offset < size && channel.readyState === 'open' && projectSession === projectCopySession) {
      await waitForProjectCopyBuffer(channel);
      if (channel.readyState !== 'open' || projectSession !== projectCopySession) break;
      const chunk = await window.hostBridge.readProjectArchiveChunk(transferId, offset, 32 * 1024);
      channel.send(chunk);
      offset += chunk.byteLength;
      $('project-copy-status').textContent = `Sending project copy · ${Math.floor(offset / size * 100)}%`;
    }
    if (offset === size && channel.readyState === 'open' && projectSession === projectCopySession) {
      channel.send(JSON.stringify({ type: 'complete', transferId }));
      $('project-copy-status').textContent = 'Project copy sent';
    }
  } catch (error) {
    if (channel.readyState === 'open') channel.send(JSON.stringify({ type: 'error', message: error.message }));
  } finally {
    await window.hostBridge.deleteProjectArchive(transferId).catch(() => {});
    if (projectTransferId === transferId) projectTransferId = null;
  }
}

function drawGuestCursor() {
  const cursor = $('guest-cursor');
  if (!remotePoint || !video.videoWidth) return;
  const frame = $('host-frame').getBoundingClientRect();
  const rect = video.getBoundingClientRect();
  cursor.style.left = `${rect.left - frame.left + remotePoint.x * rect.width}px`;
  cursor.style.top = `${rect.top - frame.top + remotePoint.y * rect.height}px`;
  cursor.classList.remove('hidden');
}

function cleanup() {
  if (inputChannel) inputChannel.close();
  projectCopySession += 1; projectCopyPreparing = false;
  if (projectCopyChannel) projectCopyChannel.close();
  if (projectTransferId) window.hostBridge.deleteProjectArchive(projectTransferId).catch(() => {});
  if (pc) pc.close();
  if (socket) socket.close();
  if (stream) stream.getTracks().forEach((track) => track.stop());
  inputChannel = projectCopyChannel = pc = socket = stream = null;
  projectTransferId = null;
  video.srcObject = null;
  $('invite').classList.add('hidden'); $('host-placeholder').classList.remove('hidden');
  $('guest-cursor').classList.add('hidden'); $('guest-status').textContent = 'Waiting for guest';
  $('audio-status').textContent = 'System audio off'; $('project-copy-status').textContent = 'Host can share a copy while session is live';
  $('start-session').disabled = false; $('stop-session').disabled = true;
  setStatus('Not sharing');
}

$('choose-project').addEventListener('click', async () => {
  selectedFolder = await window.hostBridge.chooseProject();
  $('project-name').textContent = selectedFolder || 'No folder selected';
  $('project-name').title = selectedFolder || '';
});
$('refresh-screens').addEventListener('click', refreshScreens);
$('start-session').addEventListener('click', async () => {
  try {
    if (!selectedFolder) { alert('Choose the DAW project folder first.'); return; }
    if (!$('screen-select').value) { alert('Choose a screen to share.'); return; }
    const selected = sourceMap.get($('screen-select').value);
    // Share system loopback (including DAW output), not a guest-selected source.
    const constraints = {
      audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: selected.id } },
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: selected.id } }
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      // Keep screen sharing available if this OS or its audio permission does
      // not support system loopback capture.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: constraints.video
      });
    }
    const audioTrack = stream.getAudioTracks()[0];
    $('audio-status').textContent = audioTrack && audioTrack.readyState === 'live' ? 'System audio shared' : 'System audio unavailable';
    if (audioTrack) audioTrack.onended = () => { $('audio-status').textContent = 'System audio stopped'; };
    video.srcObject = stream;
    $('host-placeholder').classList.add('hidden'); $('preview-label').textContent = selected.name;
    roomCode = newRoomCode();
    const base = $('server-url').value.trim().replace(/\/$/, '');
    socket = new WebSocket(socketUrl(base, roomCode, 'host'));
    socket.onopen = () => {
      const guestBase = $('guest-url').value.trim().replace(/\/$/, '');
      const guestUrl = `${guestBase}/?room=${roomCode}&signal=${encodeURIComponent(base)}`;
      $('invite-link').value = guestUrl; $('invite').classList.remove('hidden');
      setStatus('Waiting for guest', 'active'); $('start-session').disabled = true; $('stop-session').disabled = false;
    };
    socket.onmessage = async ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'peer-ready' && message.role === 'guest') await connectToGuest();
      if (message.type === 'answer' && pc) await pc.setRemoteDescription(message.sdp);
      if (message.type === 'ice' && pc) await pc.addIceCandidate(message.candidate).catch(() => {});
      if (message.type === 'peer-left') { $('guest-status').textContent = 'Guest disconnected'; $('guest-cursor').classList.add('hidden'); }
    };
    socket.onerror = () => { alert('Could not connect to the signaling service. Check the service URL.'); cleanup(); };
    socket.onclose = () => { if (stream) cleanup(); };
  } catch (error) { alert(`Could not start sharing: ${error.message}`); cleanup(); }
});
$('stop-session').addEventListener('click', cleanup);
$('copy-link').addEventListener('click', async () => { await navigator.clipboard.writeText($('invite-link').value); $('copy-link').textContent = 'Copied'; setTimeout(() => $('copy-link').textContent = 'Copy', 1500); });
$('download-project').addEventListener('click', () => {
  if (projectCopyChannel?.readyState !== 'open') return;
  $('download-project').disabled = true;
  $('project-copy-status').textContent = 'Asking host to prepare a project copy';
  projectCopyChannel.send(JSON.stringify({ type: 'request' }));
});
video.addEventListener('loadedmetadata', drawGuestCursor);
window.addEventListener('resize', drawGuestCursor);
refreshScreens().catch(() => {});

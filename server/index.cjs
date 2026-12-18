const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/signal' });
const rooms = new Map();

app.use(express.static(path.join(__dirname, '..', 'web')));
app.get('/health', (_req, res) => res.json({ ok: true }));

wss.on('connection', (socket, request) => {
  const url = new URL(request.url, 'http://localhost');
  const roomId = (url.searchParams.get('room') || '').toUpperCase();
  const role = url.searchParams.get('role');
  if (!/^[A-Z0-9]{6,12}$/.test(roomId) || !['host', 'guest'].includes(role)) {
    socket.close(1008, 'Invalid room or role');
    return;
  }

  let room = rooms.get(roomId);
  if (!room) {
    room = { host: null, guest: null };
    rooms.set(roomId, room);
  }
  if (room[role] && room[role].readyState === WebSocket.OPEN) {
    socket.close(1008, `Room already has a ${role}`);
    return;
  }
  room[role] = socket;
  socket.roomId = roomId;
  socket.role = role;
  socket.send(JSON.stringify({ type: 'joined', role }));

  const other = room[role === 'host' ? 'guest' : 'host'];
  if (other?.readyState === WebSocket.OPEN) other.send(JSON.stringify({ type: 'peer-ready', role }));

  socket.on('message', (raw) => {
    if (raw.length > 64 * 1024) return socket.close(1009, 'Message too large');
    const peer = room[role === 'host' ? 'guest' : 'host'];
    if (peer?.readyState === WebSocket.OPEN) peer.send(raw);
  });

  socket.on('close', () => {
    const current = rooms.get(roomId);
    if (!current) return;
    if (current[role] === socket) current[role] = null;
    const peer = current[role === 'host' ? 'guest' : 'host'];
    if (peer?.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ type: 'peer-left' }));
    if (!current.host && !current.guest) rooms.delete(roomId);
  });
});

const port = Number(process.env.PORT || 8787);
server.listen(port, '0.0.0.0', () => console.log(`Collab signaling and guest client listening on :${port}`));

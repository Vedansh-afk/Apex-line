import http from 'http';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

interface PlayerRecord {
  id: string;
  name: string;
  color: string;
  chassis: string;
  car: Record<string, unknown>;
  ready: boolean;
  isHost: boolean;
  ws: WebSocket;
  lastState: Record<string, unknown> | null;
}

interface RoomRecord {
  code: string;
  trackId: string;
  laps: number;
  phase: 'lobby' | 'countdown' | 'racing' | 'finished';
  hostId: string;
  players: Map<string, PlayerRecord>;
  countdownTimer: ReturnType<typeof setInterval> | null;
  countdownSec: number;
}

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map<string, RoomRecord>();

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `R${Math.floor(Math.random() * 900 + 100)}`;
}

function makePlayerId(): string {
  return `p_${Math.random().toString(36).slice(2, 10)}`;
}

function serializeRoom(room: RoomRecord) {
  return {
    code: room.code,
    trackId: room.trackId,
    laps: room.laps,
    phase: room.phase,
    hostId: room.hostId,
    countdownSec: room.countdownSec,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      chassis: p.chassis,
      car: p.car,
      ready: p.ready,
      isHost: p.isHost,
    })),
  };
}

function broadcast(room: RoomRecord, payload: Record<string, unknown>, excludeId?: string): void {
  const raw = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (excludeId && player.id === excludeId) continue;
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(raw);
    }
  }
}

function send(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function cleanupPlayer(playerId: string, roomCode: string | null): void {
  if (!roomCode) return;
  const room = rooms.get(roomCode);
  if (!room) return;
  room.players.delete(playerId);
  if (room.players.size === 0) {
    if (room.countdownTimer) clearInterval(room.countdownTimer);
    rooms.delete(roomCode);
    return;
  }
  if (room.hostId === playerId) {
    const first = room.players.values().next().value as PlayerRecord | undefined;
    if (first) {
      room.hostId = first.id;
      first.isHost = true;
    }
  }
  broadcast(room, { type: 'room_state', room: serializeRoom(room) });
}

function startCountdown(room: RoomRecord): void {
  if (room.countdownTimer) clearInterval(room.countdownTimer);
  room.phase = 'countdown';
  room.countdownSec = 3;
  broadcast(room, { type: 'race_countdown', room: serializeRoom(room), countdownSec: room.countdownSec });
  room.countdownTimer = setInterval(() => {
    room.countdownSec -= 1;
    if (room.countdownSec <= 0) {
      if (room.countdownTimer) clearInterval(room.countdownTimer);
      room.countdownTimer = null;
      room.phase = 'racing';
      broadcast(room, { type: 'race_go', room: serializeRoom(room) });
    } else {
      broadcast(room, { type: 'race_countdown', room: serializeRoom(room), countdownSec: room.countdownSec });
    }
  }, 1000);
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .filter((r) => r.phase === 'lobby' && r.players.size < 6)
      .map((r) => ({
        code: r.code,
        trackId: r.trackId,
        laps: r.laps,
        players: r.players.size,
      }));
    res.json({ rooms: list });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    const playerId = makePlayerId();
    let currentRoomCode: string | null = null;
    send(ws, { type: 'connected', playerId });

    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      const type = String(msg.type || '');

      if (type === 'create_room') {
        cleanupPlayer(playerId, currentRoomCode);
        const code = generateRoomCode();
        const car = (typeof msg.car === 'object' && msg.car !== null ? msg.car : {}) as Record<string, unknown>;
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : 'coastal';
        const laps = Math.min(5, Math.max(1, Number(msg.laps) || 3));
        const name = String(msg.name || 'Driver 1').slice(0, 18);
        const room: RoomRecord = {
          code,
          trackId,
          laps,
          phase: 'lobby',
          hostId: playerId,
          players: new Map(),
          countdownTimer: null,
          countdownSec: 3,
        };
        room.players.set(playerId, {
          id: playerId,
          name,
          color: String(car.paintColor || '#b91c1c'),
          chassis: String(car.chassis || 'valkyrie'),
          car,
          ready: true,
          isHost: true,
          ws,
          lastState: null,
        });
        rooms.set(code, room);
        currentRoomCode = code;
        send(ws, { type: 'room_joined', playerId, room: serializeRoom(room) });
      } else if (type === 'join_room') {
        const code = String(msg.code || '').toUpperCase().trim();
        const room = rooms.get(code);
        if (!room) {
          send(ws, { type: 'error', message: `Room ${code || '?'} not found.` });
          return;
        }
        if (room.players.size >= 6) {
          send(ws, { type: 'error', message: 'Room is full (max 6 drivers).' });
          return;
        }
        if (room.phase !== 'lobby') {
          send(ws, { type: 'error', message: 'Race already in progress.' });
          return;
        }
        cleanupPlayer(playerId, currentRoomCode);
        const car = (typeof msg.car === 'object' && msg.car !== null ? msg.car : {}) as Record<string, unknown>;
        const name = String(msg.name || `Driver ${room.players.size + 1}`).slice(0, 18);
        room.players.set(playerId, {
          id: playerId,
          name,
          color: String(car.paintColor || '#1d4ed8'),
          chassis: String(car.chassis || 'stradale'),
          car,
          ready: true,
          isHost: false,
          ws,
          lastState: null,
        });
        currentRoomCode = code;
        send(ws, { type: 'room_joined', playerId, room: serializeRoom(room) });
        broadcast(room, { type: 'room_state', room: serializeRoom(room) }, playerId);
      } else if (type === 'leave_room') {
        cleanupPlayer(playerId, currentRoomCode);
        currentRoomCode = null;
      } else if (type === 'set_track' && currentRoomCode) {
        const room = rooms.get(currentRoomCode);
        if (room && room.hostId === playerId && room.phase === 'lobby') {
          if (typeof msg.trackId === 'string') room.trackId = msg.trackId;
          if (msg.laps !== undefined) room.laps = Math.min(5, Math.max(1, Number(msg.laps) || 3));
          broadcast(room, { type: 'room_state', room: serializeRoom(room) });
        }
      } else if (type === 'update_car' && currentRoomCode) {
        const room = rooms.get(currentRoomCode);
        const player = room?.players.get(playerId);
        if (room && player && typeof msg.car === 'object' && msg.car !== null) {
          const car = msg.car as Record<string, unknown>;
          player.car = car;
          player.color = String(car.paintColor || player.color);
          player.chassis = String(car.chassis || player.chassis);
          broadcast(room, { type: 'room_state', room: serializeRoom(room) });
        }
      } else if (type === 'start_race' && currentRoomCode) {
        const room = rooms.get(currentRoomCode);
        if (room && room.hostId === playerId && room.phase === 'lobby') {
          startCountdown(room);
        }
      } else if (type === 'car_state' && currentRoomCode) {
        const room = rooms.get(currentRoomCode);
        const player = room?.players.get(playerId);
        if (room && player && typeof msg.state === 'object' && msg.state !== null) {
          const st = { ...(msg.state as Record<string, unknown>), id: playerId };
          player.lastState = st;
          broadcast(room, { type: 'peer_state', state: st }, playerId);
        }
      } else if (type === 'rematch' && currentRoomCode) {
        const room = rooms.get(currentRoomCode);
        if (room && room.hostId === playerId) {
          room.phase = 'lobby';
          for (const p of room.players.values()) p.lastState = null;
          broadcast(room, { type: 'room_state', room: serializeRoom(room) });
        }
      }
    });

    ws.on('close', () => {
      cleanupPlayer(playerId, currentRoomCode);
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const idx = path.join(distPath, 'index.html');
      if (fs.existsSync(idx)) {
        res.sendFile(idx);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Apex Line server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

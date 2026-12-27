import type { CarCustomization, NetCarState, RoomStatePayload, TrackId } from './types';

export interface NetClientCallbacks {
  onConnected: (playerId: string) => void;
  onRoomState: (room: RoomStatePayload) => void;
  onCountdown: (room: RoomStatePayload, sec: number) => void;
  onRaceGo: (room: RoomStatePayload) => void;
  onPeerState: (state: NetCarState) => void;
  onError: (msg: string) => void;
  onDisconnect: () => void;
}

export function resolveWsUrl(
  locationHost: string,
  locationProtocol: string,
  envWsUrl?: string
): string {
  const custom = envWsUrl?.trim();
  if (custom) {
    return custom;
  }
  const protocol = locationProtocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${locationHost}/ws`;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private cb: NetClientCallbacks;
  public playerId: string | null = null;

  constructor(callbacks: NetClientCallbacks) {
    this.cb = callbacks;
  }

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const envWs = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
      const url = resolveWsUrl(window.location.host, window.location.protocol, envWs);
      const socket = new WebSocket(url);
      this.ws = socket;

      const timer = setTimeout(() => {
        if (socket.readyState !== WebSocket.OPEN) {
          reject(new Error('Multiplayer server connection timed out.'));
        }
      }, 5000);

      socket.onopen = () => {
        clearTimeout(timer);
        resolve();
      };

      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Unable to connect to multiplayer server.'));
      };

      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const type = String(msg.type || '');
          if (type === 'connected') {
            this.playerId = String(msg.playerId || '');
            this.cb.onConnected(this.playerId);
          } else if (type === 'room_joined' || type === 'room_state') {
            if (msg.playerId) this.playerId = String(msg.playerId);
            this.cb.onRoomState(msg.room as RoomStatePayload);
          } else if (type === 'race_countdown') {
            this.cb.onCountdown(msg.room as RoomStatePayload, Number(msg.countdownSec) || 0);
          } else if (type === 'race_go') {
            this.cb.onRaceGo(msg.room as RoomStatePayload);
          } else if (type === 'peer_state') {
            this.cb.onPeerState(msg.state as NetCarState);
          } else if (type === 'error') {
            this.cb.onError(String(msg.message || 'Unknown room error'));
          }
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = () => {
        this.cb.onDisconnect();
      };
    });
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  createRoom(name: string, trackId: TrackId, laps: number, car: CarCustomization): void {
    this.send({ type: 'create_room', name, trackId, laps, car });
  }

  joinRoom(code: string, name: string, car: CarCustomization): void {
    this.send({ type: 'join_room', code: code.toUpperCase(), name, car });
  }

  leaveRoom(): void {
    this.send({ type: 'leave_room' });
  }

  setTrack(trackId: TrackId, laps: number): void {
    this.send({ type: 'set_track', trackId, laps });
  }

  updateCar(car: CarCustomization): void {
    this.send({ type: 'update_car', car });
  }

  startRace(): void {
    this.send({ type: 'start_race' });
  }

  rematch(): void {
    this.send({ type: 'rematch' });
  }

  sendCarState(state: NetCarState): void {
    this.send({ type: 'car_state', state });
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export async function fetchOpenRooms(): Promise<Array<{ code: string; trackId: TrackId; laps: number; players: number }>> {
  try {
    const res = await fetch('/api/rooms');
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.rooms) ? data.rooms : [];
  } catch {
    return [];
  }
}

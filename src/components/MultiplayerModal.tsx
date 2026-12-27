import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';
import { TRACK_LIST } from '../game/tracks';
import type { RoomStatePayload, TrackId } from '../game/types';
import { fetchOpenRooms } from '../game/netClient';

interface MultiplayerModalProps {
  connected: boolean;
  playerId: string | null;
  room: RoomStatePayload | null;
  error: string | null;
  playerName: string;
  selectedTrack: TrackId;
  laps: number;
  countdownSec: number | null;
  onChangeName: (name: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onSetTrack: (trackId: TrackId, laps: number) => void;
  onStartRace: () => void;
  onClose: () => void;
}

export function MultiplayerModal({
  connected,
  playerId,
  room,
  error,
  playerName,
  selectedTrack,
  laps,
  countdownSec,
  onChangeName,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSetTrack,
  onStartRace,
  onClose,
}: MultiplayerModalProps) {
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [openRooms, setOpenRooms] = useState<Array<{ code: string; trackId: TrackId; laps: number; players: number }>>([]);

  const refreshRooms = () => {
    fetchOpenRooms().then(setOpenRooms);
  };

  useEffect(() => {
    refreshRooms();
    if (room) return;
    const timer = window.setInterval(refreshRooms, 3000);
    return () => window.clearInterval(timer);
  }, [room]);

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked in sandboxed iframe
    }
  };

  const isHost = room ? room.hostId === playerId : false;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-4">
      <div className="w-full max-w-xl border border-white/20 bg-[#0d1118] p-6 text-slate-100">
        <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-white">
              Online Multiplayer
            </h2>
            <p className="text-xs text-slate-400">
              {connected ? 'WebSocket relay connected' : 'Connecting to room server...'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close multiplayer lobby"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center border border-white/15 text-slate-300 hover:border-white/50 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 border border-red-500/50 bg-red-950/50 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        {!room ? (
          <div className="flex flex-col gap-5">
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Driver Name</span>
              <input
                type="text"
                maxLength={18}
                value={playerName}
                onChange={(e) => onChangeName(e.target.value)}
                className="border border-white/20 bg-black/45 px-3 py-2 text-sm text-white"
                placeholder="Driver 1"
              />
            </label>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="border border-white/12 bg-white/[0.03] p-4">
                <div className="font-display text-base font-bold text-white">Host a Room</div>
                <p className="mt-1 text-xs text-slate-400">
                  Pick a circuit and share the 4-letter code with friends.
                </p>
                <button
                  type="button"
                  disabled={!connected}
                  onClick={onCreateRoom}
                  className="mt-4 w-full bg-amber-500 py-2.5 text-xs font-bold tracking-wider text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  Create Room
                </button>
              </div>

              <div className="border border-white/12 bg-white/[0.03] p-4">
                <div className="font-display text-base font-bold text-white">Join by Code</div>
                <input
                  type="text"
                  maxLength={4}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="ABCD"
                  className="mt-2 w-full border border-white/20 bg-black/45 px-3 py-2 text-center font-mono text-base font-bold tracking-[0.3em] text-white"
                />
                <button
                  type="button"
                  disabled={!connected || joinCode.trim().length < 4}
                  onClick={() => onJoinRoom(joinCode.trim())}
                  className="mt-2.5 w-full border border-white/25 bg-white/10 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                >
                  Join Room
                </button>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                <span>Open Lobbies</span>
                <button
                  type="button"
                  onClick={refreshRooms}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" /> Refresh
                </button>
              </div>
              {openRooms.length === 0 ? (
                <div className="border border-white/10 py-4 text-center text-xs text-slate-500">
                  No open rooms right now. Create one above to race.
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {openRooms.map((r) => (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => onJoinRoom(r.code)}
                      className="flex items-center justify-between border border-white/12 bg-black/40 px-3 py-2 text-xs hover:border-amber-500"
                    >
                      <span className="font-mono font-bold text-amber-400">{r.code}</span>
                      <span className="text-slate-300">{TRACK_LIST.find((t) => t.id === r.trackId)?.name || r.trackId}</span>
                      <span className="font-mono text-slate-400 tabular-nums">{r.players}/6</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between border border-amber-500/40 bg-amber-500/10 px-4 py-3">
              <div>
                <div className="text-[11px] font-semibold tracking-wider text-amber-300">
                  ROOM CODE
                </div>
                <div className="flex items-center gap-3">
                  <div className="font-mono text-3xl font-bold tracking-[0.25em] text-white">
                    {room.code}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex items-center gap-1 border border-amber-400/50 bg-black/40 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <div className="text-right text-xs text-slate-300">
                <div>{TRACK_LIST.find((t) => t.id === room.trackId)?.name || room.trackId}</div>
                <div className="text-slate-400">{room.laps} Laps · {room.players.length}/6 Drivers</div>
              </div>
            </div>

            {isHost && room.phase === 'lobby' && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap gap-1.5">
                  {TRACK_LIST.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSetTrack(t.id, laps)}
                      className={`border px-2.5 py-1.5 ${
                        selectedTrack === t.id
                          ? 'border-amber-500 bg-amber-500/20 text-white'
                          : 'border-white/15 text-slate-300 hover:border-white/40'
                      }`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  {[2, 3, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onSetTrack(selectedTrack, n)}
                      className={`h-7 w-7 border font-mono ${
                        room.laps === n
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-white/15 text-slate-300'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              {room.players.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between border border-white/10 bg-black/40 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 border border-white/30"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="font-semibold text-white">{p.name}</span>
                    {p.isHost && <span className="text-[10px] font-mono text-amber-400">HOST</span>}
                  </div>
                  <span className="text-slate-400 capitalize">{p.chassis}</span>
                </div>
              ))}
            </div>

            {countdownSec !== null && countdownSec > 0 && (
              <div className="border border-amber-500 bg-amber-500/20 py-2 text-center font-display text-xl font-bold text-amber-300">
                Starting in {countdownSec}...
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={onLeaveRoom}
                className="border border-white/20 px-4 py-2 text-xs font-semibold text-slate-300 hover:border-white/50 hover:text-white"
              >
                Leave Room
              </button>
              {isHost ? (
                <button
                  type="button"
                  onClick={onStartRace}
                  disabled={room.phase !== 'lobby'}
                  className="font-display bg-amber-500 px-6 py-2.5 text-sm font-bold tracking-wider text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  Start Race
                </button>
              ) : (
                <span className="text-xs text-slate-400">Waiting for host to start...</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

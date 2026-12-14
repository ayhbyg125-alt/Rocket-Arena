import type { OfflineFreeplayRoom } from './offline-freeplay.js';

export function isOfflineFreeplayRoom(room: unknown): room is OfflineFreeplayRoom {
  return typeof room === 'object' && room !== null
    && 'offline' in room && room.offline === true;
}

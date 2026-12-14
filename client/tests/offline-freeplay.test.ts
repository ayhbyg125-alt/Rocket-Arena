import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INPUT_PROTOCOL_VERSION,
  parseSnapshotEnvelopeV2,
  type InputCommandV2,
} from '@rocket-arena/shared';
import { OfflineFreeplayRoom } from '../src/offline/offline-freeplay.js';

function command(throttle: number): InputCommandV2 {
  return {
    protocolVersion: INPUT_PROTOCOL_VERSION,
    throttle,
    steer: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    jumpHeld: false,
    jumpSequence: 0,
    boostHeld: false,
    powerslideHeld: false,
    cameraToggleSequence: 0,
  };
}

test('offline Freeplay simulates locally and publishes valid training snapshots', async () => {
  const room = await OfflineFreeplayRoom.create();
  const snapshots: ReturnType<typeof parseSnapshotEnvelopeV2>[] = [];
  room.onMessage('state-sync', (payload) => {
    snapshots.push(parseSnapshotEnvelopeV2(payload));
  });

  room.send('input', command(1));
  for (let frame = 0; frame < 90; frame += 1) room.update(1000 / 60);

  assert.ok(snapshots.length >= 20);
  const latest = snapshots.at(-1)!;
  assert.equal(latest.roomMode, 'training');
  assert.equal(latest.phase, 'overtime');
  assert.ok(latest.cars[0]!.position[2] > -6);
  assert.ok(latest.ball.position.every(Number.isFinite));

  let left = false;
  room.onLeave(() => { left = true; });
  room.leave();
  assert.equal(room.connection.isOpen, false);
  assert.equal(left, true);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseSnapshotEnvelopeV2,
} from '@rocket-arena/shared';
import { InputController } from '../src/input/input-controller.js';
import { resolveTouchThrottle } from '../src/input/touch-controls.js';
import { OfflineFreeplayRoom } from '../src/offline/offline-freeplay.js';

test('touch drive and reverse buttons override the virtual joystick', () => {
  assert.equal(resolveTouchThrottle(0, true, false), 1);
  assert.equal(resolveTouchThrottle(0, false, true), -1);
  assert.equal(resolveTouchThrottle(0.7, false, false), 0.65);
});

test('offline Freeplay accepts keyboard and touch driving and publishes valid snapshots', async () => {
  const room = await OfflineFreeplayRoom.create();
  const snapshots: ReturnType<typeof parseSnapshotEnvelopeV2>[] = [];
  room.onMessage('state-sync', (payload) => {
    snapshots.push(parseSnapshotEnvelopeV2(payload));
  });

  const keyboard = new InputController();
  keyboard.handleKeyDown('KeyW');
  keyboard.send(room, 0, true);
  for (let frame = 0; frame < 60; frame += 1) room.update(1000 / 60);
  const keyboardPosition = snapshots.at(-1)!.cars[0]!.position[2];

  keyboard.handleKeyUp('KeyW');
  keyboard.setGamepad({
    stickX: 0,
    stickY: 1,
    throttle: resolveTouchThrottle(0, true, false),
    jump: false,
    boost: false,
    powerslide: false,
    camera: false,
    rollLeft: false,
    rollRight: false,
  });
  keyboard.send(room, 1000, true);
  for (let frame = 0; frame < 60; frame += 1) room.update(1000 / 60);

  assert.ok(snapshots.length >= 20);
  const latest = snapshots.at(-1)!;
  assert.equal(latest.roomMode, 'training');
  assert.equal(latest.phase, 'overtime');
  assert.ok(keyboardPosition > -5, 'W should move the car forward');
  assert.ok(latest.cars[0]!.position[2] > keyboardPosition + 5, 'touch throttle should move the car');
  assert.ok(latest.ball.position.every(Number.isFinite));

  let left = false;
  room.onLeave(() => { left = true; });
  room.leave();
  assert.equal(room.connection.isOpen, false);
  assert.equal(left, true);
});

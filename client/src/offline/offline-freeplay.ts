import RAPIER from '@dimforge/rapier3d-compat';
import {
  ARENA_HALF_LENGTH_METERS,
  ARENA_HALF_WIDTH_METERS,
  BALL,
  ROOM_POLICIES,
  SNAPSHOT_PROTOCOL_VERSION,
  createSnapshotEnvelopeV2,
  resolveBoostPadDescriptors,
  type InputCommandV2,
  type SnapshotEnvelopeV2,
} from '@rocket-arena/shared';

const SESSION_ID = 'offline-player';
const FIXED_STEP_SECONDS = 1 / 60;
const SNAPSHOT_INTERVAL_MS = 50;
const MAX_CAR_SPEED = 22;
const MAX_BALL_SPEED = 58;
const CAR_HALF_EXTENTS = { x: 1.05, y: 0.55, z: 1.55 };
const ARENA_WALL_HEIGHT = 12;
let rapierInitialization: Promise<void> | null = null;

export interface SnapshotSource {
  readonly sessionId: string;
  onMessage(type: string, callback: (payload: unknown) => void): unknown;
  onLeave(callback: (code?: number, reason?: string) => void): unknown;
}

function clampMagnitude(
  vector: { x: number; y: number; z: number },
  maximum: number,
): { x: number; y: number; z: number } {
  const magnitude = Math.hypot(vector.x, vector.y, vector.z);
  if (magnitude <= maximum) return vector;
  const scale = maximum / magnitude;
  return { x: vector.x * scale, y: vector.y * scale, z: vector.z * scale };
}

function capVelocity(body: RAPIER.RigidBody, maximum: number): void {
  const velocity = clampMagnitude(body.linvel(), maximum);
  body.setLinvel(velocity, true);
}

function makeWall(
  world: RAPIER.World,
  x: number,
  y: number,
  z: number,
  halfX: number,
  halfY: number,
  halfZ: number,
): void {
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(halfX, halfY, halfZ)
      .setFriction(0.9)
      .setRestitution(0.45),
    body,
  );
}

function quaternionArray(body: RAPIER.RigidBody): readonly [number, number, number, number] {
  const rotation = body.rotation();
  return [rotation.x, rotation.y, rotation.z, rotation.w];
}

/** A server-free, single-player practice room that shares the normal snapshot path. */
export class OfflineFreeplayRoom implements SnapshotSource {
  readonly id = 'offline-freeplay';
  readonly sessionId = SESSION_ID;
  readonly offline = true;
  readonly connection = { isOpen: true };

  private readonly world: RAPIER.World;
  private readonly car: RAPIER.RigidBody;
  private readonly ball: RAPIER.RigidBody;
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  private readonly leaveListeners = new Set<(code?: number, reason?: string) => void>();
  private readonly boostPadDescriptors = resolveBoostPadDescriptors();
  private readonly boostPadCooldowns = this.boostPadDescriptors.map(() => 0);
  private input: Readonly<InputCommandV2> | null = null;
  private boostAmount = 100;
  private lastJumpSequence = 0;
  private airJumpsUsed = 0;
  private fixedStepAccumulatorMs = 0;
  private snapshotAccumulatorMs = SNAPSHOT_INTERVAL_MS;
  private simulationTimeMs = 0;
  private snapshotSequence = 0;
  private disposed = false;

  private constructor(
    world: RAPIER.World,
    car: RAPIER.RigidBody,
    ball: RAPIER.RigidBody,
    private readonly playerName: string,
  ) {
    this.world = world;
    this.car = car;
    this.ball = ball;
  }

  static async create(playerName = 'Player'): Promise<OfflineFreeplayRoom> {
    rapierInitialization ??= RAPIER.init();
    await rapierInitialization;
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    try {
      world.timestep = FIXED_STEP_SECONDS;

      const floor = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.3, 0),
      );
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          ARENA_HALF_WIDTH_METERS,
          0.3,
          ARENA_HALF_LENGTH_METERS,
        ).setFriction(1),
        floor,
      );

      const halfWidth = ARENA_HALF_WIDTH_METERS;
      const halfLength = ARENA_HALF_LENGTH_METERS;
      const wallY = ARENA_WALL_HEIGHT / 2;
      makeWall(world, -halfWidth - 0.4, wallY, 0, 0.4, wallY, halfLength);
      makeWall(world, halfWidth + 0.4, wallY, 0, 0.4, wallY, halfLength);
      makeWall(world, 0, wallY, -halfLength - 0.4, halfWidth, wallY, 0.4);
      makeWall(world, 0, wallY, halfLength + 0.4, halfWidth, wallY, 0.4);
      makeWall(world, 0, ARENA_WALL_HEIGHT + 0.4, 0, halfWidth, 0.4, halfLength);

      const car = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(0, CAR_HALF_EXTENTS.y + 0.04, -7)
          .setCanSleep(false)
          .setLinearDamping(0.08)
          .setAngularDamping(3),
      );
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          CAR_HALF_EXTENTS.x,
          CAR_HALF_EXTENTS.y,
          CAR_HALF_EXTENTS.z,
        ).setMass(180).setFriction(1).setRestitution(0.05),
        car,
      );

      const ball = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(0, BALL.RADIUS + 0.03, 0)
          .setCanSleep(false)
          .setLinearDamping(0.12)
          .setAngularDamping(0.12),
      );
      world.createCollider(
        RAPIER.ColliderDesc.ball(BALL.RADIUS)
          .setMass(15)
          .setFriction(0.65)
          .setRestitution(0.68),
        ball,
      );

      return new OfflineFreeplayRoom(world, car, ball, playerName);
    } catch (cause) {
      world.free();
      throw cause;
    }
  }
  onMessage(type: string, callback: (payload: unknown) => void): void {
    const callbacks = this.listeners.get(type) ?? new Set();
    callbacks.add(callback);
    this.listeners.set(type, callbacks);
  }

  onLeave(callback: (code?: number, reason?: string) => void): void {
    if (this.disposed) {
      callback(1000, 'Offline session ended');
      return;
    }
    this.leaveListeners.add(callback);
  }

  send(type: string, payload?: unknown): void {
    if (this.disposed) throw new Error('Offline Freeplay is no longer active.');
    if (type !== 'input') return;
    if (typeof payload !== 'object' || payload === null) {
      throw new TypeError('Offline input must be an input command.');
    }
    this.input = payload as InputCommandV2;
  }

  update(deltaMs: number): void {
    if (this.disposed) return;
    const elapsed = Math.min(Math.max(deltaMs, 0), 100);
    this.fixedStepAccumulatorMs += elapsed;
    this.snapshotAccumulatorMs += elapsed;
    while (this.fixedStepAccumulatorMs >= FIXED_STEP_SECONDS * 1000) {
      this.stepPhysics();
      this.fixedStepAccumulatorMs -= FIXED_STEP_SECONDS * 1000;
      this.simulationTimeMs += FIXED_STEP_SECONDS * 1000;
    }
    if (this.snapshotAccumulatorMs >= SNAPSHOT_INTERVAL_MS) {
      this.snapshotAccumulatorMs %= SNAPSHOT_INTERVAL_MS;
      this.publishSnapshot();
    }
  }

  leave(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.connection.isOpen = false;
    this.world.free();
    for (const listener of this.leaveListeners) listener(1000, 'Offline session ended');
    this.leaveListeners.clear();
    this.listeners.clear();
  }

  private stepPhysics(): void {
    const command = this.input;
    if (command) {
      const rotation = this.car.rotation();
      const forwardX = 2 * (rotation.x * rotation.z + rotation.w * rotation.y);
      const forwardZ = 1 - 2 * (rotation.x * rotation.x + rotation.y * rotation.y);
      const driveForce = command.throttle * 1900;
      this.car.addForce(
        { x: forwardX * driveForce, y: 0, z: forwardZ * driveForce },
        true,
      );

      const velocity = this.car.linvel();
      const forwardSpeed = velocity.x * forwardX + velocity.z * forwardZ;
      const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 5);
      const steerRate = command.steer * (0.45 + speedFactor * 1.25);
      const carPosition = this.car.translation();
      const grounded = carPosition.y <= CAR_HALF_EXTENTS.y + 0.22
        && Math.abs(velocity.y) < 1.5;
      if (grounded) this.airJumpsUsed = 0;
      this.car.setAngvel(grounded
        ? { x: 0, y: steerRate, z: 0 }
        : {
          x: command.pitch * 2.2,
          y: command.yaw * 2,
          z: command.roll * 2.2,
        }, true);
      if (command.powerslideHeld && Math.abs(command.steer) > 0) {
        this.car.applyImpulse(
          { x: -velocity.x * 0.025, y: 0, z: -velocity.z * 0.025 },
          true,
        );
      }

      if (command.jumpSequence > this.lastJumpSequence) {
        this.lastJumpSequence = command.jumpSequence;
        if (grounded && this.airJumpsUsed === 0) {
          this.car.applyImpulse({ x: 0, y: 310, z: 0 }, true);
          this.airJumpsUsed = 1;
        } else if (!grounded && this.airJumpsUsed === 1) {
          this.car.applyImpulse({
            x: forwardX * command.pitch * 170,
            y: 190,
            z: forwardZ * command.pitch * 170,
          }, true);
          this.airJumpsUsed = 2;
        }
      }

      if (command.boostHeld && this.boostAmount > 0) {
        this.car.addForce(
          { x: forwardX * 4200, y: 0, z: forwardZ * 4200 },
          true,
        );
        this.boostAmount = Math.max(0, this.boostAmount - 30 * FIXED_STEP_SECONDS);
      } else {
        this.boostAmount = Math.min(100, this.boostAmount + 8 * FIXED_STEP_SECONDS);
      }
    }

    this.world.step();
    capVelocity(this.car, MAX_CAR_SPEED);
    capVelocity(this.ball, MAX_BALL_SPEED);
    this.recoverOutOfBounds(this.car, 7, CAR_HALF_EXTENTS.y);
    this.recoverOutOfBounds(this.ball, 0, BALL.RADIUS + 0.05);

    const carPosition = this.car.translation();
    for (let index = 0; index < this.boostPadDescriptors.length; index += 1) {
      const pad = this.boostPadDescriptors[index]!;
      this.boostPadCooldowns[index] = Math.max(
        0,
        this.boostPadCooldowns[index]! - FIXED_STEP_SECONDS,
      );
      if (this.boostPadCooldowns[index]! > 0) continue;
      const [x, y, z] = pad.position;
      const [halfX, halfY, halfZ] = pad.halfExtents;
      if (
        Math.abs(carPosition.x - x) > halfX + CAR_HALF_EXTENTS.x
        || Math.abs(carPosition.y - y) > pad.pickupHeight
        || Math.abs(carPosition.z - z) > halfZ + CAR_HALF_EXTENTS.z
      ) continue;
      const amount = Math.min(pad.boostAmount, 100 - this.boostAmount);
      if (amount <= 0) continue;
      this.boostAmount += amount;
      this.boostPadCooldowns[index] = pad.respawnSeconds;
    }
  }

  private recoverOutOfBounds(body: RAPIER.RigidBody, z: number, y: number): void {
    const position = body.translation();
    if (
      Math.abs(position.x) <= ARENA_HALF_WIDTH_METERS + 5
      && Math.abs(position.z) <= ARENA_HALF_LENGTH_METERS + 5
      && position.y <= ARENA_WALL_HEIGHT + 3
    ) return;
    body.setTranslation({ x: 0, y, z }, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  private publishSnapshot(): void {
    if (this.disposed) return;
    const carPosition = this.car.translation();
    const carVelocity = this.car.linvel();
    const ballPosition = this.ball.translation();
    const ballVelocity = this.ball.linvel();
    const snapshot: Readonly<SnapshotEnvelopeV2> = createSnapshotEnvelopeV2({
      protocolVersion: SNAPSHOT_PROTOCOL_VERSION,
      policyVersion: ROOM_POLICIES.training.version,
      roomMode: 'training',
      totalCapacity: ROOM_POLICIES.training.totalCapacity,
      teamCapacity: ROOM_POLICIES.training.teamCapacity,
      sequence: this.snapshotSequence,
      serverTime: Date.now(),
      simulationTime: this.simulationTimeMs,
      phase: 'overtime',
      countdownKind: null,
      phaseSecondsRemaining: 0,
      regulationSecondsRemaining: 0,
      kickoffEpoch: 0,
      blueScore: 0,
      orangeScore: 0,
      winner: null,
      terminalResult: null,
      latestTransition: null,
      cars: [{
        sessionId: SESSION_ID,
        team: 'blue',
        name: this.playerName,
        isHost: false,
        position: [carPosition.x, carPosition.y, carPosition.z],
        rotation: quaternionArray(this.car),
        linearVelocity: [carVelocity.x, carVelocity.y, carVelocity.z],
        boost: this.boostAmount,
      }],
      ball: {
        position: [ballPosition.x, ballPosition.y, ballPosition.z],
        rotation: quaternionArray(this.ball),
        linearVelocity: [ballVelocity.x, ballVelocity.y, ballVelocity.z],
      },
      boostPadCooldowns: this.boostPadCooldowns.flatMap((secondsRemaining, index) => (
        secondsRemaining > 0 ? [{ index, secondsRemaining }] : []
      )),
    });
    this.snapshotSequence += 1;
    for (const callback of this.listeners.get('state-sync') ?? []) callback(snapshot);
  }
}

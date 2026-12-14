import colyseus from 'colyseus';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  ARENA_COLLISION_GEOMETRY,
  ROOM_POLICIES,
  TUNING_IDS,
  getScalarTuningValue,
  type RoomPinnedTuningSnapshot,
  type RosterEntry,
} from '@rocket-arena/shared';
import { GameState } from '@rocket-arena/shared/schema';
import { PHYSICS, getConstant } from '@rocket-arena/shared/constants';
import {
  initializeAuthoritativeRapierWorld,
  type AuthoritativeRapierCar,
} from './rapier-room-world.js';
import {
  AuthoritativeRoomCore,
  type AuthoritativeRoomCoreOptions,
  type AuthoritativeRoomMutationFailure,
  type AuthoritativeRoomProjection,
  type AuthoritativeRoomWorldBundle,
} from './authoritative-room-core.js';
import { broadcastDueV2Snapshot } from './room-snapshot-transport.js';
import { sanitizePlayerName } from './client-request-policy.js';

const { Room } = colyseus;
export const TRAINING_ROOM_POLICY = ROOM_POLICIES.training;

type TrainingCar = AuthoritativeRapierCar;
type TrainingRoomCore = AuthoritativeRoomCore<
  RAPIER.World,
  TrainingCar,
  RAPIER.RigidBody
>;
type TrainingRoomCoreOptions<TWorld, TCar, TBall> = Omit<
  AuthoritativeRoomCoreOptions<TWorld, TCar, TBall>,
  'mode' | 'policy'
>;

export function createTrainingRoomCore<TWorld, TCar, TBall>(
  options: TrainingRoomCoreOptions<TWorld, TCar, TBall>,
): AuthoritativeRoomCore<TWorld, TCar, TBall> {
  return new AuthoritativeRoomCore({
    ...options,
    mode: TRAINING_ROOM_POLICY.mode,
    policy: TRAINING_ROOM_POLICY,
  });
}

function initialCarPosition(
  entry: Pick<RosterEntry, 'team'>,
  tuning: RoomPinnedTuningSnapshot,
): { readonly x: number; readonly y: number; readonly z: number } {
  const y = getScalarTuningValue(tuning, TUNING_IDS.car.collider.height) / 2
    + getConstant('ARENA.KICKOFF.SPAWN_CLEARANCE');
  const z = entry.team === 'blue'
    ? getConstant('ARENA.KICKOFF.BLUE_Z_OFFSET')
    : getConstant('ARENA.KICKOFF.ORANGE_Z_OFFSET');
  return { x: 0, y, z };
}

async function initializeTrainingWorld(
  context: { readonly tuning: RoomPinnedTuningSnapshot },
): Promise<AuthoritativeRoomWorldBundle<RAPIER.World, TrainingCar, RAPIER.RigidBody>> {
  return initializeAuthoritativeRapierWorld(context, {
    resolvedGeometry: ARENA_COLLISION_GEOMETRY,
    initialCarPosition,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One private authoritative world; it starts in endless free play on join. */
export class TrainingRoom extends Room<GameState> {
  private core!: TrainingRoomCore;

  onCreate(): void {
    this.setState(new GameState());
    this.state.policyVersion = TRAINING_ROOM_POLICY.version;
    this.state.roomMode = TRAINING_ROOM_POLICY.mode;
    this.state.totalCapacity = TRAINING_ROOM_POLICY.totalCapacity;
    this.state.teamCapacity = TRAINING_ROOM_POLICY.teamCapacity;
    this.maxClients = TRAINING_ROOM_POLICY.totalCapacity;
    this.setPatchRate(getConstant('NETCODE.PATCH_RATE_MS'));

    this.core = createTrainingRoomCore({
      roomId: this.roomId,
      initializeWorld: initializeTrainingWorld,
      onFatal: (error) => {
        console.error(`[TrainingRoom] Authoritative core failed: ${error.message}`, error);
      },
    });

    this.onMessage('input', (client, candidate: unknown) => {
      const result = this.core.submitInput(client.sessionId, candidate);
      if (!result.ok) {
        client.send('input-rejection', { code: result.code, message: result.message });
      }
    });

    void this.core.initialize()
      .then(() => { this.synchronizeState(); })
      .catch((error: unknown) => {
        console.error('[TrainingRoom] Physics initialization failed', error);
      });

    this.setSimulationInterval((deltaTimeMs) => {
      this.advanceSimulation(deltaTimeMs);
    }, PHYSICS.TIMESTEP * 1000);
  }

  async onJoin(client: colyseus.Client, options: unknown): Promise<void> {
    const requested = isRecord(options) ? options : {};
    const result = await this.core.queueMutation({
      kind: 'join',
      sessionId: client.sessionId,
      name: sanitizePlayerName(requested.name, 'Player'),
    });
    if (!result.ok) {
      this.sendMutationRejection(client, result);
      throw new Error(`Freeplay join rejected (${result.code}): ${result.message}`);
    }
    this.synchronizeState();
  }

  async onLeave(client: colyseus.Client): Promise<void> {
    const result = await this.core.queueMutation({
      kind: 'leave',
      sessionId: client.sessionId,
    });
    if (!result.ok && result.code !== 'not-represented') {
      console.warn(`[TrainingRoom] Leave rejected (${result.code}): ${result.message}`);
    }
    this.synchronizeState();
  }

  onDispose(): void {
    this.core?.dispose();
  }

  private advanceSimulation(deltaTimeMs: number): void {
    const frame = this.core.advanceSimulation(deltaTimeMs);
    const projection = this.synchronizeState();
    broadcastDueV2Snapshot(
      frame.snapshotDue,
      projection,
      this.core,
      Date.now(),
      (type, snapshot) => { this.broadcast(type, snapshot); },
    );
  }

  private synchronizeState(): Readonly<AuthoritativeRoomProjection> | null {
    const projection = this.core.projectAuthoritativeState();
    if (projection === null) {
      if (this.core.lifecycle === 'disposed' || this.core.lifecycle === 'fatal') {
        for (const sessionId of [...this.state.players.keys()]) {
          this.state.players.delete(sessionId);
        }
        this.state.totalOccupancy = 0;
        this.state.blueOccupancy = 0;
        this.state.orangeOccupancy = 0;
        this.state.hostSessionId = '';
      }
      return null;
    }

    this.state.applyAuthoritativeProjection(projection);
    return projection;
  }

  private sendMutationRejection(
    client: colyseus.Client,
    result: AuthoritativeRoomMutationFailure,
  ): void {
    client.send('room-rejection', { code: result.code, message: result.message });
  }
}

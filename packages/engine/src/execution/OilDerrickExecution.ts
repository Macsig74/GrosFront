// GrosFront: an oil derrick is a train station that sends oil trains (see
// TrainStationExecution and TrainStation: they pay more at every stop).
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { zInt, zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { TrainStationExecution } from "./TrainStationExecution";

export class OilDerrickExecution implements Execution {
  private active: boolean = true;
  private game: Game;
  private stationCreated = false;
  /** Level the rails were last planned for (0: not known yet). */
  private lastLevel = 0;
  /** Ticks until the rails are re-planned after an upgrade (0: none). */
  private reconnectIn = 0;

  constructor(private derrick: Unit) {}

  init(mg: Game, ticks: number): void {
    this.game = mg;
  }

  tick(ticks: number): void {
    if (!this.stationCreated) {
      this.createStation();
      this.stationCreated = true;
    }
    if (!this.derrick.isActive()) {
      this.active = false;
      return;
    }
    const level = this.derrick.level();
    if (this.lastLevel === 0) {
      this.lastLevel = level;
    } else if (level > this.lastLevel) {
      // Stacked: the reach grew, so bring in what is now in range and
      // re-plan the rails once those new stations exist.
      this.lastLevel = level;
      this.promoteNearby();
      this.reconnectIn = 2;
    }
    if (this.reconnectIn > 0 && --this.reconnectIn === 0) {
      this.game.railNetwork().reconnectStation(this.derrick);
    }
  }

  private promoteNearby(): void {
    const structures = this.game.nearbyUnits(
      this.derrick.tile()!,
      this.game.config().oilDerrickRange(this.derrick.level()),
      [UnitType.City, UnitType.Port, UnitType.Factory, UnitType.OilDerrick],
    );
    for (const { unit } of structures) {
      if (!unit.hasTrainStation()) {
        this.game.addExecution(new TrainStationExecution(unit));
      }
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  private createStation(): void {
    this.lastLevel = this.derrick.level();
    this.game.addExecution(new TrainStationExecution(this.derrick, true));
    this.promoteNearby();
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return OilDerrickExecutionSnapshot.write({
      active: this.active,
      initialized: this.game !== undefined,
      stationCreated: this.stationCreated,
      lastLevel: this.lastLevel,
      reconnectIn: this.reconnectIn,
      derrick: w.unit(this.derrick),
    });
  }

  restoreSnapshot(s: OilDerrickState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.game = r.game;
    this.stationCreated = s.stationCreated;
    this.lastLevel = s.lastLevel;
    this.reconnectIn = s.reconnectIn;
    this.derrick = r.unit(s.derrick);
  }
}

const OilDerrickStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  stationCreated: z.boolean(),
  lastLevel: zInt(),
  reconnectIn: zInt(),
  derrick: zRef(),
});
type OilDerrickState = z.infer<typeof OilDerrickStateSchema>;

export const OilDerrickExecutionSnapshot = execSnapshotType({
  name: "OilDerrick",
  version: 2,
  schema: OilDerrickStateSchema,
  cls: () => OilDerrickExecution,
  migrations: {
    1: (d) => ({ ...d, lastLevel: 0, reconnectIn: 0 }),
  },
});

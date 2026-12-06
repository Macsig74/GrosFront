// GrosFront: oil deposits, derricks and oil trains.
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { generateOilDeposits } from "@openfront/engine-lib/game/OilDeposits";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { OilDerrickExecution } from "@openfront/engine/execution/OilDerrickExecution";
import { TrainStationExecution } from "@openfront/engine/execution/TrainStationExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { createTrainStopHandlers } from "@openfront/engine/game/TrainStation";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

let game: Game;
let p1: Player;
let p2: Player;

function claim(player: Player, cx: number, cy: number, r: number): void {
  for (let x = cx - r; x <= cx + r; x++) {
    for (let y = cy - r; y <= cy + r; y++) {
      player.conquer(game.ref(x, y));
    }
  }
}

describe("Oil deposits", () => {
  beforeEach(async () => {
    game = await setup("big_plains", { instantBuild: true }, [
      new PlayerInfo("one", PlayerType.Human, null, "p1"),
      new PlayerInfo("two", PlayerType.Human, null, "p2"),
    ]);
    p1 = game.player("p1");
    p2 = game.player("p2");
  });

  test("the same seed gives the same deposits, another seed other ones", () => {
    const map = game.map();
    const a = generateOilDeposits(map, 12345);
    expect(generateOilDeposits(map, 12345)).toEqual(a);
    expect(generateOilDeposits(map, 54321)).not.toEqual(a);
    expect(a.length).toBeGreaterThanOrEqual(4);
  });

  test("deposits are on land and far from each other", () => {
    const deposits = generateOilDeposits(game.map(), 7);
    for (const d of deposits) {
      expect(game.isLand(d)).toBe(true);
      expect(game.isImpassable(d)).toBe(false);
    }
    for (let i = 0; i < deposits.length; i++) {
      for (let j = i + 1; j < deposits.length; j++) {
        expect(
          game.euclideanDistSquared(deposits[i], deposits[j]),
        ).toBeGreaterThanOrEqual(40 * 40);
      }
    }
  });

  test("a derrick goes on a deposit of its owner, once", () => {
    const deposit = game.oilDeposits()[0];
    const x = game.x(deposit);
    const y = game.y(deposit);
    claim(p1, x, y, 6);
    p1.addGold(10_000_000n);
    expect(p1.canBuild(UnitType.OilDerrick, game.ref(x + 2, y))).toBe(deposit);
    expect(p1.canBuild(UnitType.OilDerrick, game.ref(x + 8, y))).toBe(false);
    // Not the player's own land.
    expect(p2.canBuild(UnitType.OilDerrick, deposit)).toBe(false);

    const derrick = p1.buildUnit(UnitType.OilDerrick, deposit, {});
    game.addExecution(new OilDerrickExecution(derrick));
    executeTicks(game, 3);
    expect(p1.canBuild(UnitType.OilDerrick, deposit)).toBe(false);
  });

  test("a derrick previews its rails like a factory", () => {
    claim(p1, 60, 60, 30);
    p1.buildUnit(UnitType.City, game.ref(60, 85), {});
    const paths = game
      .railNetwork()
      .computeGhostRailPaths(UnitType.OilDerrick, game.ref(60, 60));
    expect(paths.length).toBeGreaterThan(0);
  });

  test("stacked derricks reach farther", () => {
    const config = game.config();
    expect(config.oilDerrickRange(2)).toBeGreaterThan(
      config.oilDerrickRange(1),
    );
    expect(config.oilDerrickRange(1)).toBe(config.trainStationMaxRange());
  });

  test("an oil train takes the route through the most cities", () => {
    claim(p1, 60, 60, 60);
    const derrick = p1.buildUnit(UnitType.OilDerrick, game.ref(60, 60), {});
    const exec = new TrainStationExecution(derrick, true);
    game.addExecution(exec);
    // A chain of cities, each within reach of the derrick.
    for (const x of [30, 90, 120]) {
      const city = p1.buildUnit(UnitType.City, game.ref(x, 60), {});
      game.addExecution(new TrainStationExecution(city));
    }
    executeTicks(game, 20);
    const station = (exec as never as { station: unknown }).station;
    const route = (
      exec as never as {
        bestOilRoute: (st: unknown, p: Player) => { unit: unknown }[] | null;
      }
    ).bestOilRoute(station, p1);
    expect(route).not.toBeNull();
    const cities = route!.filter(
      (st) => (st.unit as { type(): UnitType }).type() === UnitType.City,
    );
    expect(cities.length).toBeGreaterThanOrEqual(2);
  });

  test("a derrick sends trains on a steady beat", () => {
    const config = game.config();
    expect(config.oilTrainInterval(1)).toBe(50);
    expect(config.oilTrainInterval(2)).toBeLessThan(config.oilTrainInterval(1));
    expect(config.oilTrainInterval(1)).toBeLessThan(
      config.trainSpawnRate(1, 0),
    );
  });

  test("a derrick survives a snapshot", async () => {
    const deposit = game.oilDeposits()[0];
    claim(p1, game.x(deposit), game.y(deposit), 6);
    const derrick = p1.buildUnit(UnitType.OilDerrick, deposit, {});
    game.addExecution(new OilDerrickExecution(derrick));
    executeTicks(game, 5);
    await expectSnapshotRoundTrip(game, "big_plains", 30);
  });
});

describe("Oil trains", () => {
  test("an oil train pays more at a stop than a plain one", async () => {
    game = await setup("big_plains", { instantBuild: true }, [
      new PlayerInfo("one", PlayerType.Human, null, "p1"),
    ]);
    p1 = game.player("p1");
    claim(p1, 30, 30, 5);
    const city = p1.buildUnit(UnitType.City, game.ref(30, 30), {});
    const handler = createTrainStopHandlers(new PseudoRandom(1))[
      UnitType.City
    ]!;
    const station = { unit: city, tile: () => city.tile() } as never;
    const train = (oil: boolean) =>
      ({
        owner: () => p1,
        tradeStopsVisited: () => 0,
        isOil: () => oil,
      }) as never;

    const before = p1.gold();
    handler.onStop(game, station, train(false));
    const plain = p1.gold() - before;
    const mid = p1.gold();
    handler.onStop(game, station, train(true));
    const oil = p1.gold() - mid;
    expect(plain).toBeGreaterThan(0n);
    expect(oil).toBeGreaterThan(plain * 2n);
    // Even in our own city oil pays as with a foreign country.
    const foreign = game.config().trainGold("other", 0, p1);
    expect(oil).toBe((foreign * 250n) / 100n);
  });
});

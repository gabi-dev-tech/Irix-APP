import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand,
  defaultSnapshot,
  frameCommand,
  parseCommand,
  parseInbound,
  reduceInbound,
  serializeCommand,
  takeLines,
  tickSecond,
} from "./glassesProtocol.ts";

test("street frames keep the documented shape", () => {
  const clean = serializeCommand({
    type: "street",
    state: { heading: 0, distanceM: 420, weather: 0, weatherTag: "", event: "NONE", eventMin: 255 },
  });
  assert.equal(clean, "S:0:420:0::NONE:255");

  const rain = serializeCommand({
    type: "street",
    state: { heading: 2, distanceM: 180, weather: 1, weatherTag: "18m", event: "BUS", eventMin: 4 },
  });
  assert.equal(rain, "S:2:180:1:18m:BUS:4");

  const thermal = serializeCommand({
    type: "street",
    state: { heading: 6, distanceM: 95, weather: 2, weatherTag: "32>19", event: "CAL", eventMin: 12 },
  });
  assert.equal(thermal, "S:6:95:2:32>19:CAL:12");
  assert.equal(parseCommand(thermal).ok, true);
});

test("mode, home, stealth and battery commands", () => {
  assert.equal(serializeCommand({ type: "mode", mode: 1 }), "M:1");
  assert.equal(serializeCommand({ type: "mode", mode: 2 }), "M:2");
  assert.equal(serializeCommand({ type: "mode", mode: 3 }), "M:3");
  assert.equal(serializeCommand({ type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "RUN" }), "H:T:FOC:25:0:RUN");
  assert.equal(serializeCommand({ type: "homeEnv", alert: "" }), "H:E:");
  assert.equal(serializeCommand({ type: "homeEnv", alert: "CAM ON" }), "H:E:CAM ON");
  assert.equal(serializeCommand({ type: "homeEnv", alert: "BAT 15%" }), "H:E:BAT 15%");
  assert.equal(serializeCommand({ type: "homeWater", current: 1, goal: 8 }), "H:W:1:8");
  assert.equal(serializeCommand({ type: "pulse" }), "F:P");
  assert.equal(serializeCommand({ type: "stealthAlert", on: true }), "F:A:1");
  assert.equal(serializeCommand({ type: "stealthAlert", on: false }), "F:A:0");
  assert.equal(serializeCommand({ type: "battery", pct: 86 }), "B:86");
  assert.equal(serializeCommand({ type: "query" }), "Q");
  assert.equal(frameCommand({ type: "query" }), "Q\n");
});

test("parser accepts lowercase heads and preserves alert text", () => {
  const mode = parseCommand(" m:2 ");
  assert.equal(mode.ok, true);
  if (mode.ok) assert.deepEqual(mode.command, { type: "mode", mode: 2 });

  const env = parseCommand("h:e:Puerta");
  assert.equal(env.ok, true);
  if (env.ok) assert.deepEqual(env.command, { type: "homeEnv", alert: "Puerta" });

  const missing = parseCommand("NOPE");
  assert.equal(missing.ok, false);
});

test("timer run, resume, subtract and reset", () => {
  let state = defaultSnapshot();
  state = { ...state, mode: 2 };
  const started = applyCommand(state, { type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "RUN" });
  assert.equal(started.state.home.phase, "RUN");
  assert.equal(started.state.home.remainingSec, 1500);
  assert.deepEqual(started.lines, ["OK|H:T:FOC:25:0:RUN"]);

  const ticked = tickSecond(started.state);
  assert.equal(ticked.state.home.remainingSec, 1499);
  assert.deepEqual(ticked.lines, []);

  const again = applyCommand(ticked.state, { type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "RUN" });
  assert.equal(again.state.home.remainingSec, 1499);

  const paused = applyCommand(again.state, { type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "PAUSE" });
  assert.equal(paused.state.home.phase, "PAUSE");
  assert.equal(paused.state.home.remainingSec, 1499);

  const resumed = applyCommand(paused.state, { type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "RUN" });
  assert.equal(resumed.state.home.phase, "RUN");
  assert.equal(resumed.state.home.remainingSec, 1499);

  const cut = applyCommand(
    { ...resumed.state, home: { ...resumed.state.home, remainingSec: 50 } },
    { type: "homeTimer", timerKind: "FOC", minutes: 25, seconds: 0, action: "SUB" },
  );
  assert.equal(cut.state.home.remainingSec, 0);
  assert.equal(cut.state.home.phase, "IDLE");
  assert.equal(cut.lines[1], "EVT:TIMER_DONE|FOC|00:00");

  const reset = applyCommand(cut.state, { type: "homeTimer", timerKind: "HOR", minutes: 5, seconds: 30, action: "RESET" });
  assert.equal(reset.state.home.remainingSec, 330);
  assert.equal(reset.state.home.phase, "PAUSE");
  assert.equal(reset.lines[0], "OK|H:T:HOR:5:30:RESET");
});

test("a running timer reaches EVT:TIMER_DONE at zero", () => {
  const running = {
    ...defaultSnapshot(),
    home: { ...defaultSnapshot().home, phase: "RUN" as const, remainingSec: 1 },
  };
  const done = tickSecond(running);
  assert.equal(done.state.home.remainingSec, 0);
  assert.equal(done.state.home.phase, "IDLE");
  assert.deepEqual(done.lines, ["EVT:TIMER_DONE|FOC|00:00"]);
  const parsed = parseInbound(done.lines[0] ?? "");
  assert.equal(parsed.type, "timerDone");
});

test("query snapshot roundtrips, including an empty tag and a > tag", () => {
  const thermal = applyCommand(defaultSnapshot(), {
    type: "street",
    state: { heading: 6, distanceM: 95, weather: 2, weatherTag: "32>19", event: "CAL", eventMin: 12 },
  }).state;
  const withAlert = applyCommand(thermal, { type: "homeEnv", alert: "" }).state;
  const queried = applyCommand(withAlert, { type: "query" });
  const inbound = parseInbound(queried.lines[0] ?? "");
  assert.equal(inbound.type, "snapshot");
  if (inbound.type === "snapshot") {
    assert.deepEqual(inbound.snapshot, withAlert);
    assert.equal(inbound.snapshot.street.weatherTag, "32>19");
    assert.equal(inbound.snapshot.home.envAlert, "");
  }
});

test("events cycle mode, increment water and ignore a bare ack", () => {
  let state = defaultSnapshot();
  state = reduceInbound(state, parseInbound("EVT:MODE_NEXT"));
  assert.equal(state.mode, 2);
  state = reduceInbound(state, parseInbound("EVT:MODE_NEXT"));
  assert.equal(state.mode, 3);
  state = reduceInbound(state, parseInbound("EVT:MODE_NEXT"));
  assert.equal(state.mode, 1);

  state = reduceInbound(state, parseInbound("EVT:WATER_INC"));
  assert.equal(state.home.waterCurrent, 1);
  const full = { ...state, home: { ...state.home, waterCurrent: 99 } };
  assert.equal(reduceInbound(full, parseInbound("EVT:WATER_INC")), full);

  assert.equal(reduceInbound(state, parseInbound("OK|M:1")), state);
  assert.equal(parseInbound("EVT:PULSE").type, "pulse");
  assert.equal(parseInbound("OK|F:P").type, "ack");
});

test("BLE buffers split frames on newlines", () => {
  const first = takeLines("OK|M:1\nEV");
  assert.deepEqual(first.lines, ["OK|M:1"]);
  assert.equal(first.rest, "EV");
  const second = takeLines(`${first.rest}T:PULSE\r\n`);
  assert.deepEqual(second.lines, ["EVT:PULSE"]);
  assert.equal(second.rest, "");
});

test("pulse command echoes OK and EVT:PULSE without changing state", () => {
  const state = defaultSnapshot();
  const result = applyCommand(state, { type: "pulse" });
  assert.equal(result.state, state);
  assert.deepEqual(result.lines, ["OK|F:P", "EVT:PULSE"]);
});

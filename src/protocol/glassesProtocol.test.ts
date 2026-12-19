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
  serializeForLegacyFirmware,
  takeLines,
  takeNotificationFrames,
  tickSecond,
} from "./glassesProtocol.ts";
import { calculateNavigation, parseCoordinates } from "../navigation/streetNavigation.ts";
import {
  fetchOpenMeteoCurrent,
  HEAT_ALERT_THRESHOLD_C,
  mapOpenMeteoCurrent,
} from "../weather/openMeteo.ts";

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

test("legacy firmware receives street fields in its pipe-delimited format", () => {
  const clean = serializeForLegacyFirmware({
    type: "street",
    state: { heading: 2, distanceM: 640, weather: 0, weatherTag: "", event: "NONE", eventMin: 255 },
  });
  assert.equal(clean, "S:2|640|0:|NONE:255");

  const rain = serializeForLegacyFirmware({
    type: "street",
    state: { heading: 2, distanceM: 180, weather: 1, weatherTag: "18m", event: "BUS", eventMin: 4 },
  });
  assert.equal(rain, "S:2|180|1:18m|BUS:4");
});

test("legacy firmware timer commands carry remaining seconds and a run flag", () => {
  const idle = defaultSnapshot();
  const start = serializeForLegacyFirmware({
    type: "homeTimer",
    timerKind: "FOC",
    minutes: 25,
    seconds: 0,
    action: "RUN",
  }, idle);
  assert.equal(start, "H:T:FOC|1500|1");

  const running = {
    ...idle,
    home: { ...idle.home, phase: "RUN" as const, remainingSec: 1490 },
  };
  assert.equal(serializeForLegacyFirmware({
    type: "homeTimer",
    timerKind: "FOC",
    minutes: 25,
    seconds: 0,
    action: "PAUSE",
  }, running), "H:T:FOC|1490|0");
  assert.equal(serializeForLegacyFirmware({
    type: "homeTimer",
    timerKind: "HOR",
    minutes: 5,
    seconds: 30,
    action: "RESET",
  }, running), "H:T:HOR|330|0");
  assert.equal(serializeForLegacyFirmware({
    type: "homeTimer",
    timerKind: "FOC",
    minutes: 25,
    seconds: 0,
    action: "SUB",
  }, running), "H:T:FOC|1430|1");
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

test("legacy firmware snapshots update reported fields without replacing local street data", () => {
  const message = parseInbound("OK|M:2|B:85|T:1500|W:4/8");
  assert.deepEqual(message, {
    type: "legacySnapshot",
    mode: 2,
    batteryPct: 85,
    timerSeconds: 1500,
    waterCurrent: 4,
    waterGoal: 8,
    raw: "OK|M:2|B:85|T:1500|W:4/8",
  });

  const before = defaultSnapshot();
  const after = reduceInbound(before, message);
  assert.equal(after.mode, 2);
  assert.equal(after.batteryPct, 85);
  assert.equal(after.home.remainingSec, 1500);
  assert.equal(after.home.waterCurrent, 4);
  assert.equal(after.street, before.street);
  assert.equal(parseInbound("OK|M:2|B:999|T:1500|W:4/8").type, "unknown");
});

test("BLE buffers split frames on newlines", () => {
  const first = takeLines("OK|M:1\nEV");
  assert.deepEqual(first.lines, ["OK|M:1"]);
  assert.equal(first.rest, "EV");
  const second = takeLines(`${first.rest}T:PULSE\r\n`);
  assert.deepEqual(second.lines, ["EVT:PULSE"]);
  assert.equal(second.rest, "");
});

test("legacy BLE notifications are buffered and split without newline delimiters", () => {
  const first = takeNotificationFrames("OK|M:2|B:85|T:1500|W:4");
  assert.deepEqual(first.lines, []);
  assert.equal(first.rest, "OK|M:2|B:85|T:1500|W:4");

  const second = takeNotificationFrames(`${first.rest}/8EVT:MODE_NEXT`);
  assert.deepEqual(second.lines, ["OK|M:2|B:85|T:1500|W:4/8"]);
  assert.equal(second.rest, "EVT:MODE_NEXT");

  const flushed = takeNotificationFrames(second.rest, true);
  assert.deepEqual(flushed.lines, ["EVT:MODE_NEXT"]);
  assert.equal(flushed.rest, "");
});

test("pulse command echoes OK and EVT:PULSE without changing state", () => {
  const state = defaultSnapshot();
  const result = applyCommand(state, { type: "pulse" });
  assert.equal(result.state, state);
  assert.deepEqual(result.lines, ["OK|F:P", "EVT:PULSE"]);
});

test("navigation calculates eight-way headings and rejects out-of-range destinations", () => {
  const north = calculateNavigation(
    { latitude: -34.6037, longitude: -58.3816 },
    { latitude: -34.5937, longitude: -58.3816 },
  );
  assert.equal(north.heading, 0);
  assert.ok(north.distanceM > 1_000 && north.distanceM < 1_200);

  const east = calculateNavigation(
    { latitude: -34.6037, longitude: -58.3816 },
    { latitude: -34.6037, longitude: -58.3716 },
  );
  assert.equal(east.heading, 2);
  assert.deepEqual(parseCoordinates("-34,6037", "-58,3816"), {
    latitude: -34.6037,
    longitude: -58.3816,
  });
  assert.throws(() => parseCoordinates("", "-58.3816"), /latitud entre -90 y 90/);
  assert.throws(() => parseCoordinates("91", "0"), /latitud entre -90 y 90/);

  assert.throws(
    () => calculateNavigation(
      { latitude: -34.6037, longitude: -58.3816 },
      { latitude: -34.4037, longitude: -58.3816 },
    ),
    /más de 9999 m/,
  );
});

test("Open-Meteo current conditions map into supported street alerts", () => {
  const rain = mapOpenMeteoCurrent({
    temperature_2m: 21,
    apparent_temperature: 20,
    precipitation: 0.4,
    weather_code: 61,
    time: "2026-12-17T10:00",
  });
  assert.equal(rain.weather, 1);
  assert.equal(rain.weatherTag, "0.4MM");

  const heat = mapOpenMeteoCurrent({
    temperature_2m: HEAT_ALERT_THRESHOLD_C,
    apparent_temperature: HEAT_ALERT_THRESHOLD_C,
    precipitation: 0,
    weather_code: 0,
    time: "2026-12-17T10:00",
  });
  assert.equal(heat.weather, 2);
  assert.equal(heat.weatherTag, "32>32");

  const clear = mapOpenMeteoCurrent({
    temperature_2m: 18,
    apparent_temperature: 17,
    precipitation: 0,
    weather_code: 1,
    time: "2026-12-17T10:00",
  });
  assert.equal(clear.weather, 0);
  assert.equal(clear.weatherTag, "");
});

test("Open-Meteo request uses the current location and rejects malformed data", async () => {
  let requestedUrl = "";
  const fetcher: typeof fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      current: {
        temperature_2m: 21,
        apparent_temperature: 20,
        precipitation: 0,
        weather_code: 1,
        time: "2026-12-17T10:00",
      },
    }), { status: 200 });
  };
  await fetchOpenMeteoCurrent({ latitude: -34.6, longitude: -58.38 }, fetcher);
  const request = new URL(requestedUrl);
  assert.equal(request.searchParams.get("latitude"), "-34.6");
  assert.equal(request.searchParams.get("longitude"), "-58.38");
  assert.equal(request.searchParams.get("current"), "temperature_2m,apparent_temperature,precipitation,weather_code");

  await assert.rejects(
    fetchOpenMeteoCurrent({ latitude: -34.6, longitude: -58.38 }, async () => new Response("{}", { status: 200 })),
    /condiciones actuales/,
  );
});

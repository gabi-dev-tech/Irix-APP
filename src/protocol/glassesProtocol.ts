/**
 * Wire protocol for IRIX-01.
 *
 * ASCII lines ending in `\n`. No DOM, no React: the same module can run in a
 * browser or in React Native. The phone writes commands to the RX
 * characteristic and reads these lines from TX notifications.
 *
 * Phone -> glasses
 *   M:<1|2|3>
 *   S:<hdg>:<meters>:<wx>:<tag>:<evt>:<min>
 *   H:T:<FOC|HOR>:<mm>:<ss>:<RUN|PAUSE|RESET|SUB>
 *   H:E:<text>                 text may be empty; may contain spaces
 *   H:W:<current>:<goal>       water / pause counter (absolute)
 *   F:P
 *   F:A:<0|1>
 *   B:<0-100>
 *   Q
 *
 * Glasses -> phone
 *   OK|<command echo>
 *   OK|Q|<17 snapshot fields separated by |>
 *   EVT:MODE_NEXT
 *   EVT:WATER_INC
 *   EVT:PULSE
 *   EVT:TIMER_DONE|<FOC|HOR>|MM:SS
 *
 * Snapshot fields, in order:
 *   mode, heading, distanceM, weather, weatherTag, event, eventMin,
 *   timerKind, timerMin, timerSec, remainingSec, phase, envAlert,
 *   waterCurrent, waterGoal, stealthAlert, batteryPct
 *
 * Street weather tags cannot contain `:` or `|` (the tag sits between colons).
 * Free text cannot contain `|` or newlines (the snapshot is pipe-separated).
 * MODE_STREET keeps the 1 cm glass clean: weather and the next event travel
 * in S:..., but the HUD preview does not draw them.
 */

export const MODE_STREET = 1 as const;
export const MODE_HOME = 2 as const;
export const MODE_STEALTH = 3 as const;

export type OperatingMode = typeof MODE_STREET | typeof MODE_HOME | typeof MODE_STEALTH;

export const HEADING_SHORT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export const HEADING_HUD = ["NORTE", "NOR-E", "ESTE", "SUR-E", "SUR", "SUR-O", "OESTE", "NOR-O"] as const;

export type HeadingIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type WeatherKind = 0 | 1 | 2;
export type StreetEventKind = "BUS" | "CAL" | "NONE";
export type TimerKind = "FOC" | "HOR";
export type TimerAction = "RUN" | "PAUSE" | "RESET" | "SUB";
export type TimerPhase = "IDLE" | "RUN" | "PAUSE";

export const MODE_LABEL: Record<OperatingMode, string> = {
  [MODE_STREET]: "Calle",
  [MODE_HOME]: "Casa",
  [MODE_STEALTH]: "Furtivo",
};

export const TIMER_HUD: Record<TimerKind, string> = {
  FOC: "FOCO",
  HOR: "HORA",
};

export const LIMITS = {
  distanceM: { min: 0, max: 9999 },
  eventMinute: { min: 0, max: 20 },
  eventNone: 255,
  timerMinute: { min: 0, max: 180 },
  timerSecond: { min: 0, max: 59 },
  tag: 8,
  alert: 12,
  water: { min: 0, max: 99 },
  goal: { min: 1, max: 99 },
  battery: { min: 0, max: 100 },
  line: 180,
} as const;

export interface StreetState {
  heading: HeadingIndex;
  distanceM: number;
  weather: WeatherKind;
  /** Empty when weather is 0. Examples: `18m`, `32>19`. */
  weatherTag: string;
  event: StreetEventKind;
  /** 0..20, or 255 when event is NONE. */
  eventMin: number;
}

export interface HomeState {
  timerKind: TimerKind;
  timerMin: number;
  timerSec: number;
  remainingSec: number;
  phase: TimerPhase;
  /** Empty, `CAM ON`, `BAT 15%`, or a short custom label. */
  envAlert: string;
  waterCurrent: number;
  waterGoal: number;
}

export interface StealthState {
  /** 1 = silent critical alert armed. */
  alert: 0 | 1;
}

export interface GlassesSnapshot {
  mode: OperatingMode;
  street: StreetState;
  home: HomeState;
  stealth: StealthState;
  batteryPct: number;
}

export type GlassesCommand =
  | { type: "mode"; mode: OperatingMode }
  | { type: "street"; state: StreetState }
  | { type: "homeTimer"; timerKind: TimerKind; minutes: number; seconds: number; action: TimerAction }
  | { type: "homeEnv"; alert: string }
  | { type: "homeWater"; current: number; goal: number }
  | { type: "pulse" }
  | { type: "stealthAlert"; on: boolean }
  | { type: "battery"; pct: number }
  | { type: "query" };

export interface ApplyResult {
  state: GlassesSnapshot;
  /** Lines the firmware would emit, without the trailing newline. */
  lines: string[];
}

export type InboundMessage =
  | { type: "ack"; subject: string; raw: string }
  | { type: "snapshot"; snapshot: GlassesSnapshot; raw: string }
  | {
    type: "legacySnapshot";
    mode: OperatingMode;
    batteryPct: number;
    timerSeconds: number;
    waterCurrent: number;
    waterGoal: number;
    raw: string;
  }
  | { type: "modeNext"; raw: string }
  | { type: "waterInc"; raw: string }
  | { type: "pulse"; raw: string }
  | { type: "timerDone"; timerKind: TimerKind; raw: string }
  | { type: "unknown"; raw: string };

export type ParseResult =
  | { ok: true; command: GlassesCommand }
  | { ok: false; error: string };

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

export function defaultSnapshot(): GlassesSnapshot {
  return {
    mode: MODE_STREET,
    street: {
      heading: 0,
      distanceM: 420,
      weather: 0,
      weatherTag: "",
      event: "NONE",
      eventMin: LIMITS.eventNone,
    },
    home: {
      timerKind: "FOC",
      timerMin: 25,
      timerSec: 0,
      remainingSec: 25 * 60,
      phase: "IDLE",
      envAlert: "",
      waterCurrent: 0,
      waterGoal: 8,
    },
    stealth: { alert: 0 },
    batteryPct: 86,
  };
}

export function nextMode(mode: OperatingMode): OperatingMode {
  if (mode === MODE_STREET) return MODE_HOME;
  if (mode === MODE_HOME) return MODE_STEALTH;
  return MODE_STREET;
}

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function timerDoneLine(timerKind: TimerKind): string {
  return `EVT:TIMER_DONE|${timerKind}|00:00`;
}

export function isOperatingMode(value: number): value is OperatingMode {
  return value === MODE_STREET || value === MODE_HOME || value === MODE_STEALTH;
}

export function isHeadingIndex(value: number): value is HeadingIndex {
  return Number.isInteger(value) && value >= 0 && value <= 7;
}

function fail(message: string): never {
  throw new ProtocolError(message);
}

function sanitizeTag(tag: string): string {
  return tag.trim().replace(/[|\r\n:]/g, "").slice(0, LIMITS.tag);
}

function sanitizeAlert(alert: string): string {
  return alert.trim().replace(/[|\r\n]/g, "").slice(0, LIMITS.alert);
}

export function validateStreet(state: StreetState): string | null {
  if (!isHeadingIndex(state.heading)) return "El rumbo tiene que ser un entero de 0 a 7.";
  if (!Number.isInteger(state.distanceM) || state.distanceM < LIMITS.distanceM.min || state.distanceM > LIMITS.distanceM.max) {
    return `La distancia tiene que ser un entero de ${LIMITS.distanceM.min} a ${LIMITS.distanceM.max} m.`;
  }
  if (state.weather !== 0 && state.weather !== 1 && state.weather !== 2) {
    return "La alerta climática tiene que ser 0, 1 o 2.";
  }
  const tag = sanitizeTag(state.weatherTag);
  if (state.weather === 0 && tag.length > 0) return "Sin alerta climática el tag va vacío.";
  if (state.weather !== 0 && tag.length === 0) return "La alerta climática necesita un tag, por ejemplo 18m o 32>19.";
  if (tag.length > 0 && !/^[A-Za-z0-9>.]+$/.test(tag)) {
    return "El tag climático solo admite letras, números, punto y >.";
  }
  if (state.event !== "BUS" && state.event !== "CAL" && state.event !== "NONE") {
    return "El evento tiene que ser BUS, CAL o NONE.";
  }
  if (state.event === "NONE" && state.eventMin !== LIMITS.eventNone) {
    return "Sin evento próximo los minutos tienen que ser 255.";
  }
  if (state.event !== "NONE" && (!Number.isInteger(state.eventMin) || state.eventMin < LIMITS.eventMinute.min || state.eventMin > LIMITS.eventMinute.max)) {
    return "BUS y CAL usan minutos de 0 a 20.";
  }
  return null;
}

export function validateTimer(minutes: number, seconds: number): string | null {
  if (!Number.isInteger(minutes) || minutes < LIMITS.timerMinute.min || minutes > LIMITS.timerMinute.max) {
    return `Los minutos tienen que ser un entero de ${LIMITS.timerMinute.min} a ${LIMITS.timerMinute.max}.`;
  }
  if (!Number.isInteger(seconds) || seconds < LIMITS.timerSecond.min || seconds > LIMITS.timerSecond.max) {
    return `Los segundos tienen que ser un entero de ${LIMITS.timerSecond.min} a ${LIMITS.timerSecond.max}.`;
  }
  return null;
}

export function validateAlert(alert: string): string | null {
  const clean = sanitizeAlert(alert);
  if (clean.length !== alert.trim().length) return "La alerta no puede incluir | ni saltos de línea.";
  if (clean.length > LIMITS.alert) return `La alerta admite hasta ${LIMITS.alert} caracteres.`;
  return null;
}

export function validateWater(current: number, goal: number): string | null {
  if (!Number.isInteger(current) || current < LIMITS.water.min || current > LIMITS.water.max) {
    return `El contador de agua tiene que estar entre ${LIMITS.water.min} y ${LIMITS.water.max}.`;
  }
  if (!Number.isInteger(goal) || goal < LIMITS.goal.min || goal > LIMITS.goal.max) {
    return `El objetivo de agua tiene que estar entre ${LIMITS.goal.min} y ${LIMITS.goal.max}.`;
  }
  return null;
}

export function validateBattery(pct: number): string | null {
  if (!Number.isInteger(pct) || pct < LIMITS.battery.min || pct > LIMITS.battery.max) {
    return "La batería tiene que ser un entero de 0 a 100.";
  }
  return null;
}

function assertStreet(state: StreetState): StreetState {
  const issue = validateStreet(state);
  if (issue) fail(issue);
  return {
    heading: state.heading,
    distanceM: state.distanceM,
    weather: state.weather,
    weatherTag: state.weather === 0 ? "" : sanitizeTag(state.weatherTag),
    event: state.event,
    eventMin: state.event === "NONE" ? LIMITS.eventNone : state.eventMin,
  };
}

function serializeStreet(state: StreetState): string {
  const street = assertStreet(state);
  return `S:${street.heading}:${street.distanceM}:${street.weather}:${street.weatherTag}:${street.event}:${street.eventMin}`;
}

export function serializeCommand(command: GlassesCommand): string {
  switch (command.type) {
    case "mode":
      if (!isOperatingMode(command.mode)) fail("El modo tiene que ser 1, 2 o 3.");
      return `M:${command.mode}`;
    case "street":
      return serializeStreet(command.state);
    case "homeTimer": {
      const issue = validateTimer(command.minutes, command.seconds);
      if (issue) fail(issue);
      if (command.timerKind !== "FOC" && command.timerKind !== "HOR") fail("El temporizador tiene que ser FOC o HOR.");
      if (command.action !== "RUN" && command.action !== "PAUSE" && command.action !== "RESET" && command.action !== "SUB") {
        fail("La acción tiene que ser RUN, PAUSE, RESET o SUB.");
      }
      return `H:T:${command.timerKind}:${command.minutes}:${command.seconds}:${command.action}`;
    }
    case "homeEnv": {
      const issue = validateAlert(command.alert);
      if (issue) fail(issue);
      return `H:E:${sanitizeAlert(command.alert)}`;
    }
    case "homeWater": {
      const issue = validateWater(command.current, command.goal);
      if (issue) fail(issue);
      return `H:W:${command.current}:${command.goal}`;
    }
    case "pulse":
      return "F:P";
    case "stealthAlert":
      return `F:A:${command.on ? 1 : 0}`;
    case "battery": {
      const issue = validateBattery(command.pct);
      if (issue) fail(issue);
      return `B:${command.pct}`;
    }
    case "query":
      return "Q";
    default: {
      const neverCommand: never = command;
      return neverCommand;
    }
  }
}

export function serializeForLegacyFirmware(
  command: GlassesCommand,
  snapshot: GlassesSnapshot = defaultSnapshot(),
): string {
  const line = serializeCommand(command);
  if (command.type === "street") {
    const street = assertStreet(command.state);
    return `S:${street.heading}|${street.distanceM}|${street.weather}:${street.weatherTag}|${street.event}:${street.eventMin}`;
  }
  if (command.type !== "homeTimer") return line;

  const setpoint = command.minutes * 60 + command.seconds;
  const sameSetpoint = command.timerKind === snapshot.home.timerKind
    && command.minutes === snapshot.home.timerMin
    && command.seconds === snapshot.home.timerSec;
  let seconds = setpoint;
  let running = false;

  if (command.action === "RUN") {
    seconds = sameSetpoint && snapshot.home.phase !== "IDLE"
      ? snapshot.home.remainingSec
      : setpoint;
    running = seconds > 0;
  } else if (command.action === "PAUSE") {
    seconds = snapshot.home.remainingSec;
  } else if (command.action === "SUB") {
    seconds = Math.max(0, snapshot.home.remainingSec - 60);
    running = snapshot.home.phase === "RUN" && seconds > 0;
  }

  return `H:T:${command.timerKind}|${seconds}|${running ? 1 : 0}`;
}

export function withNewline(line: string): string {
  return line.endsWith("\n") ? line : `${line}\n`;
}

export function frameCommand(command: GlassesCommand): string {
  return withNewline(serializeCommand(command));
}

function parseIntToken(token: string): number | null {
  if (!/^-?\d+$/.test(token)) return null;
  const value = Number(token);
  return Number.isInteger(value) ? value : null;
}

function invalid(error: string): ParseResult {
  return { ok: false, error };
}

export function parseCommand(input: string): ParseResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) return invalid("Comando vacío.");
  if (trimmed.length > LIMITS.line) return invalid(`La línea supera ${LIMITS.line} caracteres.`);
  const upper = trimmed.toUpperCase();

  if (upper === "Q") return { ok: true, command: { type: "query" } };
  if (upper === "F:P") return { ok: true, command: { type: "pulse" } };

  const mode = /^M:([123])$/.exec(upper);
  if (mode) {
    const value = Number(mode[1]);
    if (!isOperatingMode(value)) return invalid("El modo tiene que ser 1, 2 o 3.");
    return { ok: true, command: { type: "mode", mode: value } };
  }

  const alert = /^F:A:([01])$/.exec(upper);
  if (alert) return { ok: true, command: { type: "stealthAlert", on: alert[1] === "1" } };

  const battery = /^B:(\d{1,3})$/.exec(upper);
  if (battery) {
    const pct = Number(battery[1]);
    const issue = validateBattery(pct);
    if (issue) return invalid(issue);
    return { ok: true, command: { type: "battery", pct } };
  }

  if (upper.startsWith("H:E:")) {
    const text = trimmed.slice(4);
    const issue = validateAlert(text);
    if (issue) return invalid(issue);
    return { ok: true, command: { type: "homeEnv", alert: sanitizeAlert(text) } };
  }

  if (upper.startsWith("H:W:")) {
    const parts = upper.split(":");
    if (parts.length !== 4) return invalid("H:W espera actual:objetivo.");
    const current = parseIntToken(parts[2] ?? "");
    const goal = parseIntToken(parts[3] ?? "");
    if (current === null || goal === null) return invalid("H:W espera enteros.");
    const issue = validateWater(current, goal);
    if (issue) return invalid(issue);
    return { ok: true, command: { type: "homeWater", current, goal } };
  }

  if (upper.startsWith("H:T:")) {
    const parts = upper.split(":");
    if (parts.length !== 6) return invalid("H:T espera tipo:minutos:segundos:acción.");
    const timerKind = parts[2];
    const minutes = parseIntToken(parts[3] ?? "");
    const seconds = parseIntToken(parts[4] ?? "");
    const action = parts[5];
    if (timerKind !== "FOC" && timerKind !== "HOR") return invalid("El temporizador tiene que ser FOC o HOR.");
    if (minutes === null || seconds === null) return invalid("H:T espera minutos y segundos enteros.");
    if (action !== "RUN" && action !== "PAUSE" && action !== "RESET" && action !== "SUB") {
      return invalid("La acción tiene que ser RUN, PAUSE, RESET o SUB.");
    }
    const issue = validateTimer(minutes, seconds);
    if (issue) return invalid(issue);
    return { ok: true, command: { type: "homeTimer", timerKind, minutes, seconds, action } };
  }

  if (upper.startsWith("S:")) {
    const parts = trimmed.split(":");
    if (parts.length !== 7) return invalid("S espera rumbo:metros:clima:tag:evento:minutos.");
    const heading = parseIntToken(parts[1] ?? "");
    const distanceM = parseIntToken(parts[2] ?? "");
    const weather = parseIntToken(parts[3] ?? "");
    const weatherTag = parts[4] ?? "";
    const event = (parts[5] ?? "").toUpperCase();
    const eventMin = parseIntToken(parts[6] ?? "");
    if (heading === null || distanceM === null || weather === null || eventMin === null) {
      return invalid("S espera enteros en rumbo, metros, clima y minutos.");
    }
    if (!isHeadingIndex(heading)) return invalid("El rumbo tiene que ser un entero de 0 a 7.");
    if (weather !== 0 && weather !== 1 && weather !== 2) return invalid("La alerta climática tiene que ser 0, 1 o 2.");
    if (event !== "BUS" && event !== "CAL" && event !== "NONE") return invalid("El evento tiene que ser BUS, CAL o NONE.");
    const state: StreetState = {
      heading,
      distanceM,
      weather,
      weatherTag,
      event,
      eventMin,
    };
    const issue = validateStreet(state);
    if (issue) return invalid(issue);
    return { ok: true, command: { type: "street", state: assertStreet(state) } };
  }

  return invalid("Comando desconocido. Probá Q, M:1, S:..., H:T:..., H:E:..., H:W:..., F:P, F:A:1 o B:80.");
}

function encodeSnapshot(state: GlassesSnapshot): string {
  return [
    state.mode,
    state.street.heading,
    state.street.distanceM,
    state.street.weather,
    state.street.weatherTag,
    state.street.event,
    state.street.eventMin,
    state.home.timerKind,
    state.home.timerMin,
    state.home.timerSec,
    state.home.remainingSec,
    state.home.phase,
    state.home.envAlert,
    state.home.waterCurrent,
    state.home.waterGoal,
    state.stealth.alert,
    state.batteryPct,
  ].join("|");
}

function decodeSnapshot(payload: string): GlassesSnapshot | null {
  const parts = payload.split("|");
  if (parts.length !== 17) return null;
  const mode = parseIntToken(parts[0] ?? "");
  const heading = parseIntToken(parts[1] ?? "");
  const distanceM = parseIntToken(parts[2] ?? "");
  const weather = parseIntToken(parts[3] ?? "");
  const weatherTag = parts[4] ?? "";
  const event = parts[5] ?? "";
  const eventMin = parseIntToken(parts[6] ?? "");
  const timerKind = parts[7] ?? "";
  const timerMin = parseIntToken(parts[8] ?? "");
  const timerSec = parseIntToken(parts[9] ?? "");
  const remainingSec = parseIntToken(parts[10] ?? "");
  const phase = parts[11] ?? "";
  const envAlert = parts[12] ?? "";
  const waterCurrent = parseIntToken(parts[13] ?? "");
  const waterGoal = parseIntToken(parts[14] ?? "");
  const stealthAlert = parseIntToken(parts[15] ?? "");
  const batteryPct = parseIntToken(parts[16] ?? "");

  if (mode === null || !isOperatingMode(mode)) return null;
  if (heading === null || !isHeadingIndex(heading)) return null;
  if (distanceM === null || weather === null || eventMin === null) return null;
  if (weather !== 0 && weather !== 1 && weather !== 2) return null;
  if (event !== "BUS" && event !== "CAL" && event !== "NONE") return null;
  if (timerKind !== "FOC" && timerKind !== "HOR") return null;
  if (timerMin === null || timerSec === null || remainingSec === null) return null;
  if (phase !== "IDLE" && phase !== "RUN" && phase !== "PAUSE") return null;
  if (waterCurrent === null || waterGoal === null || stealthAlert === null || batteryPct === null) return null;
  if (stealthAlert !== 0 && stealthAlert !== 1) return null;

  const street: StreetState = { heading, distanceM, weather, weatherTag, event, eventMin };
  if (validateStreet(street)) return null;
  if (validateTimer(timerMin, timerSec)) return null;
  if (remainingSec < 0 || remainingSec > LIMITS.timerMinute.max * 60 + LIMITS.timerSecond.max) return null;
  if (validateAlert(envAlert)) return null;
  if (validateWater(waterCurrent, waterGoal)) return null;
  if (validateBattery(batteryPct)) return null;

  return {
    mode,
    street: assertStreet(street),
    home: {
      timerKind,
      timerMin,
      timerSec,
      remainingSec,
      phase,
      envAlert: sanitizeAlert(envAlert),
      waterCurrent,
      waterGoal,
    },
    stealth: { alert: stealthAlert },
    batteryPct,
  };
}

export function parseInbound(input: string): InboundMessage {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > LIMITS.line) return { type: "unknown", raw };
  if (raw === "EVT:MODE_NEXT") return { type: "modeNext", raw };
  if (raw === "EVT:WATER_INC") return { type: "waterInc", raw };
  if (raw === "EVT:PULSE") return { type: "pulse", raw };
  if (raw.startsWith("EVT:TIMER_DONE")) {
    const parts = raw.split("|");
    const timerKind = parts[1];
    if (parts[0] === "EVT:TIMER_DONE" && (timerKind === "FOC" || timerKind === "HOR")) {
      return { type: "timerDone", timerKind, raw };
    }
    return { type: "unknown", raw };
  }
  if (raw.startsWith("OK|Q|")) {
    const snapshot = decodeSnapshot(raw.slice(5));
    if (!snapshot) return { type: "unknown", raw };
    return { type: "snapshot", snapshot, raw };
  }
  const legacySnapshot = /^OK\|M:([123])\|B:(\d{1,3})\|T:(\d{1,5})\|W:(\d{1,2})\/(\d{1,2})$/.exec(raw);
  if (legacySnapshot) {
    const mode = Number(legacySnapshot[1]);
    const batteryPct = Number(legacySnapshot[2]);
    const timerSeconds = Number(legacySnapshot[3]);
    const waterCurrent = Number(legacySnapshot[4]);
    const waterGoal = Number(legacySnapshot[5]);
    if (!isOperatingMode(mode)
      || validateBattery(batteryPct)
      || timerSeconds > LIMITS.timerMinute.max * 60 + LIMITS.timerSecond.max
      || validateWater(waterCurrent, waterGoal)) {
      return { type: "unknown", raw };
    }
    return {
      type: "legacySnapshot",
      mode,
      batteryPct,
      timerSeconds,
      waterCurrent,
      waterGoal,
      raw,
    };
  }
  if (raw.startsWith("OK|")) return { type: "ack", subject: raw.slice(3), raw };
  return { type: "unknown", raw };
}

export function reduceInbound(state: GlassesSnapshot, message: InboundMessage): GlassesSnapshot {
  switch (message.type) {
    case "snapshot":
      return message.snapshot;
    case "legacySnapshot":
      return {
        ...state,
        mode: message.mode,
        batteryPct: message.batteryPct,
        home: {
          ...state.home,
          remainingSec: message.timerSeconds,
          waterCurrent: message.waterCurrent,
          waterGoal: message.waterGoal,
        },
      };
    case "modeNext":
      return { ...state, mode: nextMode(state.mode) };
    case "waterInc": {
      const waterCurrent = Math.min(LIMITS.water.max, state.home.waterCurrent + 1);
      if (waterCurrent === state.home.waterCurrent) return state;
      return { ...state, home: { ...state.home, waterCurrent } };
    }
    case "timerDone":
      return {
        ...state,
        home: {
          ...state.home,
          timerKind: message.timerKind,
          remainingSec: 0,
          phase: "IDLE",
        },
      };
    case "ack":
    case "pulse":
    case "unknown":
      return state;
    default: {
      const neverMessage: never = message;
      return neverMessage;
    }
  }
}

function withHome(state: GlassesSnapshot, home: HomeState): GlassesSnapshot {
  return { ...state, home };
}

export function applyCommand(state: GlassesSnapshot, command: GlassesCommand): ApplyResult {
  const line = serializeCommand(command);
  switch (command.type) {
    case "mode":
      return { state: { ...state, mode: command.mode }, lines: [`OK|${line}`] };
    case "street":
      return { state: { ...state, street: assertStreet(command.state) }, lines: [`OK|${line}`] };
    case "homeEnv":
      return {
        state: withHome(state, { ...state.home, envAlert: sanitizeAlert(command.alert) }),
        lines: [`OK|${line}`],
      };
    case "homeWater":
      return {
        state: withHome(state, { ...state.home, waterCurrent: command.current, waterGoal: command.goal }),
        lines: [`OK|${line}`],
      };
    case "stealthAlert":
      return {
        state: { ...state, stealth: { alert: command.on ? 1 : 0 } },
        lines: [`OK|${line}`],
      };
    case "battery":
      return { state: { ...state, batteryPct: command.pct }, lines: [`OK|${line}`] };
    case "pulse":
      return { state, lines: [`OK|${line}`, "EVT:PULSE"] };
    case "query":
      return { state, lines: [`OK|Q|${encodeSnapshot(state)}`] };
    case "homeTimer": {
      const home: HomeState = {
        ...state.home,
        timerKind: command.timerKind,
        timerMin: command.minutes,
        timerSec: command.seconds,
      };
      const setpoint = command.minutes * 60 + command.seconds;
      const sameSetpoint = command.minutes === state.home.timerMin
        && command.seconds === state.home.timerSec
        && command.timerKind === state.home.timerKind;
      const lines = [`OK|${line}`];
      if (command.action === "RUN") {
        if (sameSetpoint && state.home.phase !== "IDLE") {
          home.phase = "RUN";
        } else {
          home.remainingSec = setpoint;
          home.phase = setpoint === 0 ? "IDLE" : "RUN";
          if (setpoint === 0) lines.push(timerDoneLine(command.timerKind));
        }
      } else if (command.action === "PAUSE") {
        home.phase = state.home.phase === "RUN" ? "PAUSE" : state.home.phase;
        home.remainingSec = state.home.remainingSec;
      } else if (command.action === "RESET") {
        home.remainingSec = setpoint;
        home.phase = "PAUSE";
      } else {
        const remaining = Math.max(0, state.home.remainingSec - 60);
        home.remainingSec = remaining;
        home.phase = remaining === 0 ? "IDLE" : state.home.phase;
        if (remaining === 0 && state.home.remainingSec > 0) lines.push(timerDoneLine(command.timerKind));
      }
      return { state: withHome(state, home), lines };
    }
    default: {
      const neverCommand: never = command;
      return neverCommand;
    }
  }
}

export function tickSecond(state: GlassesSnapshot): ApplyResult {
  if (state.home.phase !== "RUN") return { state, lines: [] };
  const remaining = state.home.remainingSec - 1;
  if (remaining > 0) {
    return { state: withHome(state, { ...state.home, remainingSec: remaining }), lines: [] };
  }
  return {
    state: withHome(state, { ...state.home, remainingSec: 0, phase: "IDLE" }),
    lines: [timerDoneLine(state.home.timerKind)],
  };
}

export interface FrameSplit {
  lines: string[];
  rest: string;
}

/** Pull complete `\n` frames out of a BLE notification buffer. */
export function takeLines(buffer: string): FrameSplit {
  const lines: string[] = [];
  let rest = buffer;
  let index = rest.indexOf("\n");
  while (index >= 0) {
    let line = rest.slice(0, index);
    rest = rest.slice(index + 1);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line.length > 0) lines.push(line);
    index = rest.indexOf("\n");
  }
  return { lines, rest };
}

const LEGACY_FRAME_PREFIXES = [
  "OK|M:",
  "EVT:MODE_NEXT",
  "EVT:WATER_INC",
  "EVT:PULSE",
  "EVT:TIMER_DONE|FOC",
  "EVT:TIMER_DONE|HOR",
] as const;

function startsLegacyFrame(value: string): boolean {
  return LEGACY_FRAME_PREFIXES.some((prefix) => prefix.startsWith(value) || value.startsWith(prefix));
}

/** Also extracts old firmware notifications, which have neither LF nor an echo protocol. */
export function takeNotificationFrames(buffer: string, flushLegacyTail = false): FrameSplit {
  const split = takeLines(buffer);
  const lines = split.lines;
  let rest = split.rest;
  const legacySnapshotPattern = /^OK\|M:[123]\|B:\d{1,3}\|T:\d{1,5}\|W:\d{1,2}\/\d{1,2}/;
  const legacyEventPatterns = [
    /^EVT:MODE_NEXT/,
    /^EVT:WATER_INC/,
    /^EVT:PULSE/,
    /^EVT:TIMER_DONE\|(?:FOC|HOR)(?:\|00:00)?/,
  ];

  while (rest.length > 0) {
    const snapshot = legacySnapshotPattern.exec(rest);
    const event = snapshot ? null : legacyEventPatterns
      .map((pattern) => pattern.exec(rest))
      .find((match) => match !== null) ?? null;
    const frame = snapshot?.[0] ?? event?.[0];
    if (!frame) break;

    const remainder = rest.slice(frame.length);
    if (remainder.length === 0 && !flushLegacyTail) break;
    if (remainder.length > 0 && !startsLegacyFrame(remainder)) break;

    lines.push(frame);
    rest = remainder;
  }

  if (flushLegacyTail && rest.length > 0) {
    lines.push(rest);
    rest = "";
  }
  return { lines, rest };
}

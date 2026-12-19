import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyCommand,
  defaultSnapshot,
  parseCommand,
  parseInbound,
  reduceInbound,
  serializeCommand,
  serializeForLegacyFirmware,
  takeNotificationFrames,
  tickSecond,
  type GlassesCommand,
  type GlassesSnapshot,
  ProtocolError,
} from "../protocol/glassesProtocol.ts";
import {
  readBluetooth,
  type BleCharacteristic,
  type BleDevice,
} from "./webBluetooth.ts";

/**
 * Nordic-UART style link used by the IRIX-01 ESP32.
 * RX is written by the phone. TX notifies lines from the glasses.
 */
export const GLASSES_BLE = {
  service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
  tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e",
} as const;

export type LinkStatus = "disconnected" | "connecting" | "connected" | "error";
export type LogDir = "TX" | "RX" | "SYS";

export interface GlassesLogEntry {
  id: number;
  dir: LogDir;
  text: string;
  at: number;
}

interface PendingAck {
  command: string;
  timeoutId: number;
}

export interface GlassesBle {
  status: LinkStatus;
  error: string | null;
  hint: string | null;
  mock: boolean;
  bluetoothAvailable: boolean;
  peer: string | null;
  snapshot: GlassesSnapshot;
  log: GlassesLogEntry[];
  pendingAcks: string[];
  pulse: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  setUseMock: (next: boolean) => void;
  sendCommand: (command: GlassesCommand | ((state: GlassesSnapshot) => GlassesCommand)) => Promise<boolean>;
  sendLine: (line: string) => Promise<boolean>;
  clearLog: () => void;
  simulateModeButton: () => void;
  simulateWaterButton: () => void;
}

const MOCK_PEER = "IRIX-01 · simulador";
const LOG_LIMIT = 200;

function bluetoothAvailableNow(): boolean {
  return readBluetooth() !== null;
}

function bleErrorMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotFoundError") return "No se eligió un dispositivo.";
    if (err.name === "SecurityError") return "Web Bluetooth pide localhost o HTTPS, en Chrome o Edge.";
    if (err.name === "NotAllowedError") return "El navegador bloqueó la solicitud Bluetooth.";
  }
  if (err instanceof ProtocolError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "No se pudo abrir el enlace BLE.";
}

function notificationText(characteristic: BleCharacteristic): string {
  const value = characteristic.value;
  if (!value) return "";
  return new TextDecoder("utf-8").decode(value);
}

export function useGlassesBle(): GlassesBle {
  const bleAtStart = bluetoothAvailableNow();
  const [mock, setMock] = useState(() => !bleAtStart);
  const [status, setStatus] = useState<LinkStatus>(() => (!bleAtStart ? "connected" : "disconnected"));
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [peer, setPeer] = useState<string | null>(() => (!bleAtStart ? MOCK_PEER : null));
  const [snapshot, setSnapshot] = useState<GlassesSnapshot>(() => defaultSnapshot());
  const [log, setLog] = useState<GlassesLogEntry[]>([]);
  const [pendingAcks, setPendingAcks] = useState<string[]>([]);
  const [pulse, setPulse] = useState(false);

  const snapshotRef = useRef(snapshot);
  const mockRef = useRef(mock);
  const statusRef = useRef(status);
  const wantRef = useRef(false);
  const deviceRef = useRef<BleDevice | null>(null);
  const rxRef = useRef<BleCharacteristic | null>(null);
  const txRef = useRef<BleCharacteristic | null>(null);
  const onValueRef = useRef<((event: Event) => void) | null>(null);
  const onDisconnectRef = useRef<(() => void) | null>(null);
  const bufferRef = useRef("");
  const rxFlushTimerRef = useRef<number | null>(null);
  const legacyModeSyncRef = useRef<{ mode: GlassesSnapshot["mode"]; at: number } | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const logIdRef = useRef(1);
  const pulseTimerRef = useRef<number | null>(null);
  const pendingAcksRef = useRef<PendingAck[]>([]);
  const legacyTimerExpectedRef = useRef(new Map<string, number>());
  const lastTickAtRef = useRef<number | null>(null);
  const reconnectingRef = useRef(false);
  const bootRef = useRef(false);

  const pushLog = useCallback((dir: LogDir, text: string) => {
    console.info(`[IRIX ${dir}]`, text);
    const id = logIdRef.current;
    logIdRef.current += 1;
    setLog((prev) => {
      const entry: GlassesLogEntry = { id, dir, text, at: Date.now() };
      const base = prev.length >= LOG_LIMIT ? prev.slice(prev.length - (LOG_LIMIT - 1)) : prev.slice();
      base.push(entry);
      return base;
    });
  }, []);

  const commit = useCallback((next: GlassesSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const armPulse = useCallback(() => {
    setPulse(true);
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulse(false);
      pulseTimerRef.current = null;
    }, 2000);
  }, []);

  const updatePendingAcks = useCallback(() => {
    setPendingAcks(pendingAcksRef.current.map((pending) => pending.command));
  }, []);

  const addPendingAck = useCallback((command: string) => {
    const pending: PendingAck = {
      command,
      timeoutId: window.setTimeout(() => {
        pendingAcksRef.current = pendingAcksRef.current.filter((item) => item !== pending);
        legacyTimerExpectedRef.current.delete(command);
        updatePendingAcks();
        pushLog("SYS", `Sin confirmación del dispositivo para ${command}. Revisá RX o consultá Q.`);
      }, 3000),
    };
    pendingAcksRef.current.push(pending);
    updatePendingAcks();
    return () => {
      window.clearTimeout(pending.timeoutId);
      pendingAcksRef.current = pendingAcksRef.current.filter((item) => item !== pending);
      updatePendingAcks();
    };
  }, [pushLog, updatePendingAcks]);

  const settlePendingAck = useCallback((command: string, notice?: string) => {
    const index = pendingAcksRef.current.findIndex((pending) => pending.command === command);
    if (index < 0) return false;
    const [pending] = pendingAcksRef.current.splice(index, 1);
    if (pending) window.clearTimeout(pending.timeoutId);
    legacyTimerExpectedRef.current.delete(command);
    updatePendingAcks();
    pushLog("SYS", notice ?? `Confirmado por el dispositivo: ${command}`);
    return true;
  }, [pushLog, updatePendingAcks]);

  const clearPendingAcks = useCallback(() => {
    for (const pending of pendingAcksRef.current) window.clearTimeout(pending.timeoutId);
    pendingAcksRef.current = [];
    legacyTimerExpectedRef.current.clear();
    updatePendingAcks();
  }, [updatePendingAcks]);

  const ingestRx = useCallback((line: string) => {
    pushLog("RX", line);
    const message = parseInbound(line);
    let duplicateLegacyModeEvent = false;
    let acknowledgedLegacyTimer: string | null = null;
    if (message.type === "ack") settlePendingAck(message.subject);
    else if (message.type === "snapshot") {
      settlePendingAck("Q");
      lastTickAtRef.current = Date.now();
      legacyModeSyncRef.current = null;
    } else if (message.type === "legacySnapshot") {
      settlePendingAck("Q");
      settlePendingAck(`M:${message.mode}`);
      lastTickAtRef.current = Date.now();
      const timerAck = pendingAcksRef.current.find(
        (pending) => legacyTimerExpectedRef.current.get(pending.command) === message.timerSeconds,
      );
      if (timerAck) {
        acknowledgedLegacyTimer = timerAck.command;
        settlePendingAck(
          timerAck.command,
          `El firmware devolvió ${message.timerSeconds}s; no informa si el temporizador está corriendo. Verificá el cristal.`,
        );
      }
      legacyModeSyncRef.current = { mode: message.mode, at: Date.now() };
      pushLog("SYS", "El resumen legado no incluye el estado RUN/PAUSE ni rumbo/distancia de Calle.");
    } else if (message.type === "timerDone") {
      lastTickAtRef.current = null;
    } else if (message.type === "unknown") {
      pushLog("SYS", `Respuesta no reconocida: ${message.raw || "(vacía)"}`);
    }
    if (message.type === "modeNext") {
      const recentSync = legacyModeSyncRef.current;
      duplicateLegacyModeEvent = recentSync !== null
        && Date.now() - recentSync.at < 250
        && snapshotRef.current.mode === recentSync.mode;
      legacyModeSyncRef.current = null;
    } else if (message.type !== "legacySnapshot" && message.type !== "snapshot") {
      legacyModeSyncRef.current = null;
    }
    if (message.type === "pulse") armPulse();
    const stateMessage = message.type === "legacySnapshot" && acknowledgedLegacyTimer !== null
      ? { ...message, timerSeconds: snapshotRef.current.home.remainingSec }
      : message;
    const next = duplicateLegacyModeEvent
      ? snapshotRef.current
      : reduceInbound(snapshotRef.current, stateMessage);
    if (next !== snapshotRef.current) commit(next);
  }, [armPulse, commit, pushLog, settlePendingAck]);

  const clearCharacteristic = useCallback(() => {
    const tx = txRef.current;
    const onValue = onValueRef.current;
    if (tx && onValue) tx.removeEventListener("characteristicvaluechanged", onValue);
    if (rxFlushTimerRef.current !== null) window.clearTimeout(rxFlushTimerRef.current);
    rxFlushTimerRef.current = null;
    txRef.current = null;
    rxRef.current = null;
    onValueRef.current = null;
    bufferRef.current = "";
  }, []);

  const enqueueWrite = useCallback((payload: string) => {
    const task = async () => {
      const rx = rxRef.current;
      if (!rx) throw new Error("La característica RX no está lista.");
      const bytes = new TextEncoder().encode(payload);
      if (rx.properties.writeWithoutResponse) await rx.writeValueWithoutResponse(bytes);
      else await rx.writeValue(bytes);
    };
    const run = queueRef.current.then(task, task);
    queueRef.current = run.then(() => undefined, () => undefined);
    return run;
  }, []);

  const openGatt = useCallback(async (device: BleDevice) => {
    const server = device.gatt;
    if (!server) throw new Error("El dispositivo no expone GATT.");
    const gatt = server.connected ? server : await server.connect();
    const service = await gatt.getPrimaryService(GLASSES_BLE.service);
    const rx = await service.getCharacteristic(GLASSES_BLE.rx);
    const tx = await service.getCharacteristic(GLASSES_BLE.tx);
    clearCharacteristic();
    const onValue = (event: Event) => {
      const target = event.target;
      if (!target || !("value" in target)) return;
      const text = notificationText(target as BleCharacteristic);
      if (!text) return;
      if (rxFlushTimerRef.current !== null) window.clearTimeout(rxFlushTimerRef.current);
      rxFlushTimerRef.current = null;
      bufferRef.current += text;
      const split = takeNotificationFrames(bufferRef.current);
      bufferRef.current = split.rest;
      for (const line of split.lines) ingestRx(line);
      if (bufferRef.current.startsWith("OK|M:") || bufferRef.current.startsWith("EVT:")) {
        rxFlushTimerRef.current = window.setTimeout(() => {
          rxFlushTimerRef.current = null;
          const flushed = takeNotificationFrames(bufferRef.current, true);
          bufferRef.current = flushed.rest;
          for (const line of flushed.lines) ingestRx(line);
        }, 80);
      }
    };
    tx.addEventListener("characteristicvaluechanged", onValue);
    onValueRef.current = onValue;
    txRef.current = tx;
    await tx.startNotifications();
    rxRef.current = rx;
  }, [clearCharacteristic, ingestRx]);

  const handleDisconnect = useCallback(async () => {
    clearCharacteristic();
    clearPendingAcks();
    if (!wantRef.current || mockRef.current) {
      if (!mockRef.current) {
        setStatus("disconnected");
        setPeer(null);
      }
      return;
    }
    if (reconnectingRef.current) return;
    reconnectingRef.current = true;
    setStatus("connecting");
    setError(null);
    pushLog("SYS", "Enlace cortado. Reintentando una vez…");
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      const device = deviceRef.current;
      if (!wantRef.current || !device) return;
      await openGatt(device);
      setStatus("connected");
      setPeer(device.name || "IRIX-01");
      pushLog("SYS", "Enlace recuperado.");
      pushLog("TX", "Q");
      const cancelPending = addPendingAck("Q");
      try {
        await enqueueWrite("Q\n");
      } catch (err) {
        cancelPending();
        throw err;
      }
    } catch (err) {
      wantRef.current = false;
      clearCharacteristic();
      const message = "Se cortó el enlace con IRIX-01. Volvé a conectar.";
      setStatus("error");
      setError(message);
      pushLog("SYS", `${message} ${bleErrorMessage(err)}`);
    } finally {
      reconnectingRef.current = false;
    }
  }, [addPendingAck, clearCharacteristic, clearPendingAcks, enqueueWrite, openGatt, pushLog]);

  const bindDevice = useCallback((device: BleDevice) => {
    const previous = deviceRef.current;
    const previousListener = onDisconnectRef.current;
    if (previous && previousListener) previous.removeEventListener("gattserverdisconnected", previousListener);
    deviceRef.current = device;
    const onDisconnect = () => {
      void handleDisconnect();
    };
    onDisconnectRef.current = onDisconnect;
    device.addEventListener("gattserverdisconnected", onDisconnect);
  }, [handleDisconnect]);

  const releaseDevice = useCallback((disconnectGatt: boolean) => {
    const device = deviceRef.current;
    const listener = onDisconnectRef.current;
    if (device && listener) device.removeEventListener("gattserverdisconnected", listener);
    onDisconnectRef.current = null;
    clearCharacteristic();
    clearPendingAcks();
    if (disconnectGatt) device?.gatt?.disconnect();
    deviceRef.current = null;
  }, [clearCharacteristic, clearPendingAcks]);

  const disconnect = useCallback(() => {
    wantRef.current = false;
    releaseDevice(true);
    if (mockRef.current) {
      setStatus("disconnected");
      setPeer(null);
      setError(null);
      pushLog("SYS", "Simulador desconectado.");
      return;
    }
    setStatus("disconnected");
    setPeer(null);
    setError(null);
    pushLog("SYS", "Enlace cerrado.");
  }, [pushLog, releaseDevice]);

  const connect = useCallback(async () => {
    setError(null);
    if (mockRef.current) {
      setStatus("connected");
      setPeer(MOCK_PEER);
      pushLog("SYS", "Simulador conectado.");
      return;
    }
    const bluetooth = readBluetooth();
    if (!bluetooth) {
      setStatus("error");
      setError("Este navegador no tiene Web Bluetooth. Activá el simulador.");
      return;
    }
    setStatus("connecting");
    try {
      let device = deviceRef.current;
      if (!device) {
        device = await bluetooth.requestDevice({
          filters: [
            { namePrefix: "IRIX" },
            { services: [GLASSES_BLE.service] },
          ],
          optionalServices: [GLASSES_BLE.service],
        });
        bindDevice(device);
      }
      wantRef.current = true;
      await openGatt(device);
      const name = device.name || "IRIX-01";
      setPeer(name);
      setStatus("connected");
      pushLog("SYS", `Enlace listo con ${name}.`);
      pushLog("TX", "Q");
      const cancelPending = addPendingAck("Q");
      try {
        await enqueueWrite("Q\n");
      } catch (err) {
        cancelPending();
        throw err;
      }
    } catch (err) {
      wantRef.current = false;
      releaseDevice(true);
      const message = bleErrorMessage(err);
      setStatus("error");
      setError(message);
      pushLog("SYS", message);
    }
  }, [addPendingAck, bindDevice, enqueueWrite, openGatt, pushLog, releaseDevice]);

  const applyLocal = useCallback((command: GlassesCommand, echoRx: boolean) => {
    const result = applyCommand(snapshotRef.current, command);
    commit(result.state);
    if (command.type === "pulse") armPulse();
    if (!echoRx) return;
    for (const line of result.lines) {
      pushLog("RX", line);
      if (parseInbound(line).type === "pulse") armPulse();
    }
  }, [armPulse, commit, pushLog]);

  const sendCommand = useCallback(async (
    command: GlassesCommand | ((state: GlassesSnapshot) => GlassesCommand),
  ): Promise<boolean> => {
    const resolved = typeof command === "function" ? command(snapshotRef.current) : command;
    let line: string;
    try {
      line = serializeCommand(resolved);
    } catch (err) {
      pushLog("SYS", bleErrorMessage(err));
      return false;
    }
    if (statusRef.current !== "connected") {
      pushLog("SYS", "Sin enlace. Conectá el simulador o IRIX-01.");
      return false;
    }
    if (mockRef.current) {
      pushLog("TX", line);
      applyLocal(resolved, true);
      return true;
    }
    const stateBeforeSend = snapshotRef.current;
    const expectedLegacyTimerSeconds = resolved.type === "homeTimer"
      ? applyCommand(stateBeforeSend, resolved).state.home.remainingSec
      : null;
    const wireLine = serializeForLegacyFirmware(resolved, stateBeforeSend);
    pushLog("TX", wireLine);
    const cancelPending = resolved.type === "street"
      ? () => undefined
      : addPendingAck(resolved.type === "query" ? "Q" : line);
    if (expectedLegacyTimerSeconds !== null) {
      legacyTimerExpectedRef.current.set(line, expectedLegacyTimerSeconds);
    }
    try {
      await enqueueWrite(wireLine);
    } catch (err) {
      cancelPending();
      legacyTimerExpectedRef.current.delete(line);
      const message = bleErrorMessage(err);
      setError(message);
      pushLog("SYS", message);
      return false;
    }
    if (resolved.type === "homeTimer") lastTickAtRef.current = Date.now();
    applyLocal(resolved, false);
    return true;
  }, [addPendingAck, applyLocal, enqueueWrite, pushLog]);

  const sendLine = useCallback(async (raw: string): Promise<boolean> => {
    const parsed = parseCommand(raw);
    if (!parsed.ok) {
      pushLog("SYS", parsed.error);
      return false;
    }
    return sendCommand(parsed.command);
  }, [pushLog, sendCommand]);

  const setUseMock = useCallback((next: boolean) => {
    if (next === mockRef.current) {
      if (next && statusRef.current !== "connected") {
        setStatus("connected");
        setPeer(MOCK_PEER);
        setError(null);
      }
      return;
    }
    wantRef.current = false;
    releaseDevice(true);
    mockRef.current = next;
    setMock(next);
    setError(null);
    if (next) {
      setStatus("connected");
      setPeer(MOCK_PEER);
      pushLog("SYS", "Simulador activo. Los comandos no salen por la radio.");
      return;
    }
    setStatus("disconnected");
    setPeer(null);
    pushLog("SYS", "Simulador apagado. Conectá IRIX-01 por Web Bluetooth.");
  }, [pushLog, releaseDevice]);

  const emitHardware = useCallback((line: string) => {
    if (!mockRef.current || statusRef.current !== "connected") {
      pushLog("SYS", "Ese botón se simula con el enlace mock conectado.");
      return;
    }
    pushLog("RX", line);
    const next = reduceInbound(snapshotRef.current, parseInbound(line));
    if (next !== snapshotRef.current) commit(next);
  }, [commit, pushLog]);

  const simulateModeButton = useCallback(() => {
    emitHardware("EVT:MODE_NEXT");
  }, [emitHardware]);

  const simulateWaterButton = useCallback(() => {
    emitHardware("EVT:WATER_INC");
  }, [emitHardware]);

  const clearLog = useCallback(() => {
    setLog([]);
  }, []);

  useEffect(() => {
    snapshotRef.current = snapshot;
    mockRef.current = mock;
    statusRef.current = status;
  }, [mock, snapshot, status]);

  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    if (!bleAtStart) {
      pushLog("SYS", "Web Bluetooth no está en este navegador. Simulador conectado.");
      return;
    }
    const bluetooth = readBluetooth();
    void bluetooth?.getAvailability?.().then((available) => {
      if (!available) setHint("No hay radio Bluetooth en este equipo. El simulador sigue usable.");
    }).catch(() => undefined);
  }, [bleAtStart, pushLog]);

  useEffect(() => {
    if (status !== "connected" || snapshot.home.phase !== "RUN") return;
    lastTickAtRef.current = Date.now();
    const id = window.setInterval(() => {
      const lastTickAt = lastTickAtRef.current;
      if (lastTickAt === null) return;
      const now = Date.now();
      const elapsedSeconds = Math.floor((now - lastTickAt) / 1000);
      if (elapsedSeconds < 1) return;
      lastTickAtRef.current = lastTickAt + elapsedSeconds * 1000;
      let next = snapshotRef.current;
      const lines: string[] = [];
      for (let second = 0; second < elapsedSeconds && next.home.phase === "RUN"; second += 1) {
        const result = tickSecond(next);
        next = result.state;
        lines.push(...result.lines);
      }
      if (next === snapshotRef.current) return;
      commit(next);
      for (const line of lines) {
        if (mockRef.current) pushLog("RX", line);
        else pushLog("SYS", `Predictor local: ${line}. Las gafas confirman con el mismo evento.`);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [commit, pushLog, snapshot.home.phase, status]);

  useEffect(() => {
    if (status !== "connected" || mock || snapshot.home.phase !== "RUN") return;
    const id = window.setInterval(() => {
      void sendCommand({ type: "query" });
    }, 15_000);
    return () => window.clearInterval(id);
  }, [mock, sendCommand, snapshot.home.phase, status]);

  useEffect(() => {
    return () => {
      wantRef.current = false;
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
      releaseDevice(true);
    };
  }, [releaseDevice]);

  return {
    status,
    error,
    hint,
    mock,
    bluetoothAvailable: bleAtStart,
    peer,
    snapshot,
    log,
    pendingAcks,
    pulse,
    connect,
    disconnect,
    setUseMock,
    sendCommand,
    sendLine,
    clearLog,
    simulateModeButton,
    simulateWaterButton,
  };
}

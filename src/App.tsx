import { ConnectionBar } from "./components/ConnectionBar.tsx";
import { HudPreviewCard } from "./components/HudPreviewCard.tsx";
import { ModeHomePanel } from "./components/ModeHomePanel.tsx";
import { ModeStealthPanel } from "./components/ModeStealthPanel.tsx";
import { ModeStreetPanel } from "./components/ModeStreetPanel.tsx";
import { ModeSwitch } from "./components/ModeSwitch.tsx";
import { ProtocolConsole } from "./components/ProtocolConsole.tsx";
import { useGlassesBle } from "./ble/useGlassesBle.ts";
import { MODE_HOME, MODE_STEALTH, MODE_STREET } from "./protocol/glassesProtocol.ts";

export default function App() {
  const ble = useGlassesBle();
  const linked = ble.status === "connected";
  const modeName = ble.snapshot.mode === MODE_STREET ? "street" : ble.snapshot.mode === MODE_HOME ? "home" : "stealth";

  return (
    <div className="app" data-mode={modeName}>
      <header className="top">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>Irix-APP</h1>
            <p>Puente de datos · IRIX-01</p>
          </div>
        </div>
        <ConnectionBar
          status={ble.status}
          error={ble.error}
          hint={ble.hint}
          mock={ble.mock}
          bluetoothAvailable={ble.bluetoothAvailable}
          peer={ble.peer}
          batteryPct={ble.snapshot.batteryPct}
          onConnect={() => void ble.connect()}
          onDisconnect={ble.disconnect}
          onToggleMock={ble.setUseMock}
          onResync={() => void ble.sendCommand({ type: "query" })}
        />
        <ModeSwitch
          mode={ble.snapshot.mode}
          disabled={!linked}
          onChange={(mode) => void ble.sendCommand({ type: "mode", mode })}
        />
      </header>

      <main className="workspace">
        <div className="panels">
          {!linked ? <p className="banner">Conectá el simulador o las gafas para enviar tramas.</p> : null}
          {ble.snapshot.mode === MODE_STREET ? (
            <ModeStreetPanel
              street={ble.snapshot.street}
              disabled={!linked}
              mock={ble.mock}
              onSubmit={(street) => ble.sendCommand({ type: "street", state: street })}
            />
          ) : null}
          {ble.snapshot.mode === MODE_HOME ? (
            <ModeHomePanel
              home={ble.snapshot.home}
              disabled={!linked}
              onTimer={(input) => void ble.sendCommand({ type: "homeTimer", ...input })}
              onEnv={(alert) => void ble.sendCommand({ type: "homeEnv", alert })}
              onWaterInc={() => void ble.sendCommand((state) => ({
                type: "homeWater",
                current: Math.min(99, state.home.waterCurrent + 1),
                goal: state.home.waterGoal,
              }))}
              onWaterReset={() => void ble.sendCommand((state) => ({
                type: "homeWater",
                current: 0,
                goal: state.home.waterGoal,
              }))}
              onWaterGoal={(goal) => void ble.sendCommand((state) => ({
                type: "homeWater",
                current: state.home.waterCurrent,
                goal,
              }))}
            />
          ) : null}
          {ble.snapshot.mode === MODE_STEALTH ? (
            <ModeStealthPanel
              alert={ble.snapshot.stealth.alert}
              batteryPct={ble.snapshot.batteryPct}
              pulse={ble.pulse}
              disabled={!linked}
              onPulse={() => void ble.sendCommand({ type: "pulse" })}
              onAlert={(on) => void ble.sendCommand({ type: "stealthAlert", on })}
              onBattery={(pct) => void ble.sendCommand({ type: "battery", pct })}
            />
          ) : null}
        </div>
        <HudPreviewCard snapshot={ble.snapshot} pulse={ble.pulse} />
      </main>

      <ProtocolConsole
        log={ble.log}
        pendingAcks={ble.pendingAcks}
        disabled={!linked}
        mock={ble.mock}
        onSend={(line) => void ble.sendLine(line)}
        onClear={ble.clearLog}
        onModeButton={ble.simulateModeButton}
        onWaterButton={ble.simulateWaterButton}
      />
    </div>
  );
}

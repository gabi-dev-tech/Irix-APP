import { useState } from "react";
import { serializeCommand, validateBattery } from "../protocol/glassesProtocol.ts";

interface ModeStealthPanelProps {
  alert: 0 | 1;
  batteryPct: number;
  pulse: boolean;
  disabled: boolean;
  onPulse: () => void;
  onAlert: (on: boolean) => void;
  onBattery: (pct: number) => void;
}

export function ModeStealthPanel({
  alert,
  batteryPct,
  pulse,
  disabled,
  onPulse,
  onAlert,
  onBattery,
}: ModeStealthPanelProps) {
  const [pct, setPct] = useState(String(batteryPct));
  const [issue, setIssue] = useState<string | null>(null);
  const [pctSource, setPctSource] = useState(batteryPct);

  if (batteryPct !== pctSource) {
    setPctSource(batteryPct);
    setPct(String(batteryPct));
  }

  function syncBattery() {
    const parsed = Number(pct);
    const problem = validateBattery(parsed);
    setIssue(problem);
    if (problem) return;
    onBattery(parsed);
  }

  return (
    <fieldset className="panel" disabled={disabled} data-mode="stealth">
      <div className="panel-head">
        <p className="kicker">Modo 3</p>
        <h2>Furtivo</h2>
      </div>
      <p className="panel-lead">Mínima firma. En el cristal, un trazo de 1 px o un pulso de 2 s. Sin texto de alerta.</p>

      <button type="button" className="btn btn-primary pulse-btn" aria-pressed={pulse} onClick={onPulse}>
        {pulse ? "Pulso en curso" : "Pulso 2s"}
      </button>
      <p className="frame">{serializeCommand({ type: "pulse" })}</p>

      <div className="block">
        <p className="label">Alerta crítica silenciosa</p>
        <button
          type="button"
          className="btn btn-wide"
          aria-pressed={alert === 1}
          onClick={() => onAlert(alert !== 1)}
        >
          {alert === 1 ? "Armada · F:A:1" : "Apagada · F:A:0"}
        </button>
      </div>

      <div className="block">
        <p className="label">Batería</p>
        <label className="field">
          <span>{pct || "0"}%</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Number(pct) || 0}
            onChange={(event) => setPct(event.target.value)}
            onPointerUp={syncBattery}
            onKeyUp={syncBattery}
            onBlur={syncBattery}
          />
        </label>
        <button type="button" className="btn" onClick={syncBattery}>Sincronizar batería</button>
        <p className="frame">{issue ? "B:…" : serializeCommand({ type: "battery", pct: Number(pct) || 0 })}</p>
      </div>

      {issue ? <p className="banner banner-error">{issue}</p> : null}
    </fieldset>
  );
}

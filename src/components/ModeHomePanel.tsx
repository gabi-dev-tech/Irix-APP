import { useState } from "react";
import {
  formatClock,
  LIMITS,
  serializeCommand,
  validateAlert,
  validateTimer,
  validateWater,
  type HomeState,
  type TimerAction,
  type TimerKind,
} from "../protocol/glassesProtocol.ts";

const ENV_PRESETS = [
  { id: "clear", label: "Sin alerta", value: "" },
  { id: "cam", label: "CAM ON", value: "CAM ON" },
  { id: "bat", label: "BAT 15%", value: "BAT 15%" },
] as const;

const PHASE_LABEL: Record<HomeState["phase"], string> = {
  IDLE: "Detenido",
  RUN: "En marcha",
  PAUSE: "En pausa",
};

interface ModeHomePanelProps {
  home: HomeState;
  disabled: boolean;
  onTimer: (input: { timerKind: TimerKind; minutes: number; seconds: number; action: TimerAction }) => void;
  onEnv: (alert: string) => void;
  onWaterInc: () => void;
  onWaterReset: () => void;
  onWaterGoal: (goal: number) => void;
}

export function ModeHomePanel({ home, disabled, onTimer, onEnv, onWaterInc, onWaterReset, onWaterGoal }: ModeHomePanelProps) {
  const [kind, setKind] = useState<TimerKind>(home.timerKind);
  const [minutes, setMinutes] = useState(String(home.timerMin));
  const [seconds, setSeconds] = useState(String(home.timerSec));
  const [custom, setCustom] = useState(home.envAlert);
  const [goal, setGoal] = useState(String(home.waterGoal));
  const [issue, setIssue] = useState<string | null>(null);
  const timerKey = `${home.timerKind}|${home.timerMin}|${home.timerSec}`;
  const [timerSource, setTimerSource] = useState(timerKey);
  const [envSource, setEnvSource] = useState(home.envAlert);
  const [goalSource, setGoalSource] = useState(home.waterGoal);

  if (timerKey !== timerSource) {
    setTimerSource(timerKey);
    setKind(home.timerKind);
    setMinutes(String(home.timerMin));
    setSeconds(String(home.timerSec));
  }
  if (home.envAlert !== envSource) {
    setEnvSource(home.envAlert);
    setCustom(home.envAlert);
  }
  if (home.waterGoal !== goalSource) {
    setGoalSource(home.waterGoal);
    setGoal(String(home.waterGoal));
  }

  function readClock(): { minutes: number; seconds: number } | null {
    if (!/^\d+$/.test(minutes) || !/^\d+$/.test(seconds)) return null;
    const parsedMin = Number(minutes);
    const parsedSec = Number(seconds);
    if (validateTimer(parsedMin, parsedSec)) return null;
    return { minutes: parsedMin, seconds: parsedSec };
  }

  function sendTimer(action: TimerAction) {
    const clock = readClock();
    setIssue(clock ? null : "Minutos 0–180 y segundos 0–59.");
    if (!clock) return;
    onTimer({ timerKind: kind, minutes: clock.minutes, seconds: clock.seconds, action });
  }

  function sendEnv(alert: string) {
    const problem = validateAlert(alert);
    setIssue(problem);
    if (problem) return;
    onEnv(alert.trim());
  }

  function sendGoal() {
    if (!/^\d+$/.test(goal)) {
      setIssue("El objetivo de agua tiene que ser un entero.");
      return;
    }
    const parsed = Number(goal);
    const problem = validateWater(home.waterCurrent, parsed);
    setIssue(problem);
    if (problem) return;
    onWaterGoal(parsed);
  }

  const timerFrame = (() => {
    const clock = readClock();
    if (!clock) return "H:T:…";
    return serializeCommand({
      type: "homeTimer",
      timerKind: kind,
      minutes: clock.minutes,
      seconds: clock.seconds,
      action: "RUN",
    }).replace(/:RUN$/, ":<acción>");
  })();

  return (
    <fieldset className="panel" disabled={disabled} data-mode="home">
      <div className="panel-head">
        <p className="kicker">Modo 2</p>
        <h2>Casa</h2>
      </div>
      <p className="panel-lead">Foco y doméstico. El cristal queda en negro con una sola cifra en alto contraste.</p>

      <div className="timer-readout" aria-live="polite">
        <span>{kind === "FOC" ? "FOCO" : "HORA"}</span>
        <strong>{formatClock(home.remainingSec)}</strong>
        <em>{PHASE_LABEL[home.phase]}</em>
      </div>

      <div className="block">
        <p className="label">Temporizador</p>
        <div className="seg">
          {(["FOC", "HOR"] as const).map((item) => (
            <button key={item} type="button" aria-pressed={kind === item} onClick={() => setKind(item)}>
              {item === "FOC" ? "FOC · foco" : "HOR · hora"}
            </button>
          ))}
        </div>
        <div className="field-row">
          <label className="field">
            <span>Minutos</span>
            <input
              inputMode="numeric"
              value={minutes}
              onChange={(event) => setMinutes(event.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            />
          </label>
          <label className="field">
            <span>Segundos</span>
            <input
              inputMode="numeric"
              value={seconds}
              onChange={(event) => setSeconds(event.target.value.replace(/[^\d]/g, "").slice(0, 2))}
            />
          </label>
        </div>
        <div className="action-grid">
          <button type="button" className="btn btn-primary" onClick={() => sendTimer("RUN")}>Iniciar</button>
          <button type="button" className="btn" onClick={() => sendTimer("PAUSE")}>Pausar</button>
          <button type="button" className="btn" onClick={() => sendTimer("RESET")}>Resetear</button>
          <button type="button" className="btn" onClick={() => sendTimer("SUB")}>Restar 1 min</button>
        </div>
        <p className="frame">{timerFrame}</p>
      </div>

      <div className="block">
        <p className="label">Alerta de entorno</p>
        <div className="seg">
          {ENV_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={home.envAlert === preset.value}
              onClick={() => sendEnv(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Personalizada</span>
          <input
            value={custom}
            maxLength={LIMITS.alert}
            spellCheck={false}
            onChange={(event) => setCustom(event.target.value)}
          />
        </label>
        <button type="button" className="btn" onClick={() => sendEnv(custom)}>Enviar alerta</button>
      </div>

      <div className="block">
        <p className="label">Agua / pausa</p>
        <p className="water-count">
          <strong>{home.waterCurrent}</strong>
          <span>/ {home.waterGoal}</span>
        </p>
        <div className="action-grid">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onWaterInc}
            disabled={home.waterCurrent >= LIMITS.water.max}
          >
            +1
          </button>
          <button type="button" className="btn" onClick={onWaterReset}>Reset</button>
        </div>
        <label className="field">
          <span>Objetivo</span>
          <input
            inputMode="numeric"
            value={goal}
            onChange={(event) => setGoal(event.target.value.replace(/[^\d]/g, "").slice(0, 2))}
            onBlur={sendGoal}
          />
        </label>
      </div>

      {issue ? <p className="banner banner-error">{issue}</p> : null}
    </fieldset>
  );
}

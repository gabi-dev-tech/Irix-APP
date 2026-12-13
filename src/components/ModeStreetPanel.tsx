import { useState } from "react";
import {
  HEADING_SHORT,
  LIMITS,
  serializeCommand,
  validateStreet,
  type HeadingIndex,
  type StreetEventKind,
  type StreetState,
  type WeatherKind,
} from "../protocol/glassesProtocol.ts";

const HEADINGS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

const PRESETS: { label: string; hint: string; street: StreetState }[] = [
  {
    label: "Camino limpio",
    hint: "N · 420 m",
    street: { heading: 0, distanceM: 420, weather: 0, weatherTag: "", event: "NONE", eventMin: 255 },
  },
  {
    label: "Lluvia 18m + BUS 4m",
    hint: "E · la alerta queda en el teléfono",
    street: { heading: 2, distanceM: 180, weather: 1, weatherTag: "18m", event: "BUS", eventMin: 4 },
  },
  {
    label: "Térmico 32>19 + CAL 12m",
    hint: "W · la alerta queda en el teléfono",
    street: { heading: 6, distanceM: 95, weather: 2, weatherTag: "32>19", event: "CAL", eventMin: 12 },
  },
];

interface ModeStreetPanelProps {
  street: StreetState;
  disabled: boolean;
  onSubmit: (street: StreetState) => void;
}

export function ModeStreetPanel({ street, disabled, onSubmit }: ModeStreetPanelProps) {
  const [draft, setDraft] = useState(street);
  const [distance, setDistance] = useState(String(street.distanceM));
  const [tag, setTag] = useState(street.weatherTag);
  const [issue, setIssue] = useState<string | null>(null);
  const [source, setSource] = useState(street);

  if (street !== source) {
    setSource(street);
    setDraft(street);
    setDistance(String(street.distanceM));
    setTag(street.weatherTag);
  }

  function merged(patch?: Partial<StreetState>): StreetState {
    const parsed = distance === "" ? Number.NaN : Number(distance);
    return {
      ...draft,
      distanceM: parsed,
      weatherTag: draft.weather === 0 ? "" : tag,
      ...patch,
    };
  }

  function emit(next: StreetState) {
    setDraft(next);
    setDistance(String(next.distanceM));
    setTag(next.weatherTag);
    const problem = validateStreet(next);
    setIssue(problem);
    if (!problem) onSubmit(next);
  }

  const view = merged();
  let frame = "";
  try {
    frame = serializeCommand({ type: "street", state: view });
  } catch (err) {
    frame = err instanceof Error ? err.message : "Trama inválida";
  }

  return (
    <fieldset className="panel" disabled={disabled} data-mode="street">
      <div className="panel-head">
        <p className="kicker">Modo 1</p>
        <h2>Calle</h2>
      </div>
      <p className="panel-lead">Movilidad. En el cristal entra una sola cifra: la distancia. Clima y próximo evento se quedan en el teléfono.</p>

      <div className="block">
        <p className="label">Rumbo</p>
        <div className="heading-grid">
          {HEADINGS.map((heading) => (
            <button
              key={heading}
              type="button"
              className="btn heading-btn"
              aria-pressed={draft.heading === heading}
              onClick={() => emit(merged({ heading: heading satisfies HeadingIndex }))}
            >
              <span>{HEADING_SHORT[heading]}</span>
              <small>{heading}</small>
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Distancia (m)</span>
        <input
          inputMode="numeric"
          value={distance}
          onChange={(event) => setDistance(event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          onBlur={() => emit(merged())}
        />
      </label>

      <div className="block">
        <p className="label">Alerta climática</p>
        <div className="seg">
          {([0, 1, 2] as const).map((weather) => (
            <button
              key={weather}
              type="button"
              aria-pressed={draft.weather === weather}
              onClick={() => chooseWeather(weather)}
            >
              {weather === 0 ? "Ninguno" : weather === 1 ? "Lluvia" : "Térmico"}
            </button>
          ))}
        </div>
        {draft.weather !== 0 ? (
          <label className="field">
            <span>{draft.weather === 1 ? "Tag de lluvia, ej. 18m" : "Tag térmico, ej. 32>19"}</span>
            <input
              value={tag}
              maxLength={LIMITS.tag}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(event) => setTag(event.target.value)}
              onBlur={() => emit(merged())}
            />
          </label>
        ) : null}
      </div>

      <div className="block">
        <p className="label">Próximo evento</p>
        <div className="seg">
          {(["NONE", "BUS", "CAL"] as const).map((eventKind) => (
            <button
              key={eventKind}
              type="button"
              aria-pressed={draft.event === eventKind}
              onClick={() => chooseEvent(eventKind)}
            >
              {eventKind === "NONE" ? "Ninguno" : eventKind}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Minutos (0–20, o 255 si no hay evento)</span>
          <select
            value={draft.event === "NONE" ? "255" : String(draft.eventMin)}
            disabled={draft.event === "NONE"}
            onChange={(event) => emit(merged({ eventMin: Number(event.target.value) }))}
          >
            {draft.event === "NONE" ? <option value="255">255 · sin evento</option> : null}
            {Array.from({ length: 21 }, (_item, minute) => (
              <option key={minute} value={minute}>{minute} min</option>
            ))}
          </select>
        </label>
      </div>

      <div className="preset-list">
        {PRESETS.map((preset) => (
          <button key={preset.label} type="button" className="preset" onClick={() => emit(preset.street)}>
            <strong>{preset.label}</strong>
            <span>{preset.hint}</span>
          </button>
        ))}
      </div>

      {issue ? <p className="banner banner-error">{issue}</p> : null}
      <p className="frame">{frame}</p>
      <button type="button" className="btn btn-primary btn-wide" onClick={() => emit(merged())}>
        Enviar calle
      </button>
    </fieldset>
  );

  function chooseWeather(weather: WeatherKind) {
    const next = merged({ weather, weatherTag: weather === 0 ? "" : tag });
    if (weather === 0) next.weatherTag = "";
    emit(next);
  }

  function chooseEvent(eventKind: StreetEventKind) {
    const eventMin = eventKind === "NONE" ? LIMITS.eventNone : (draft.eventMin === LIMITS.eventNone ? 5 : draft.eventMin);
    emit(merged({ event: eventKind, eventMin }));
  }
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  HEADING_SHORT,
  LIMITS,
  serializeForLegacyFirmware,
  validateStreet,
  type HeadingIndex,
  type StreetEventKind,
  type StreetState,
  type WeatherKind,
} from "../protocol/glassesProtocol.ts";
import {
  navigationStreetState,
  parseCoordinates,
  type Coordinates,
} from "../navigation/streetNavigation.ts";
import { fetchOpenMeteoCurrent, type OpenMeteoUpdate } from "../weather/openMeteo.ts";

const HEADINGS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

const PRESETS: { label: string; hint: string; street: StreetState }[] = [
  {
    label: "Camino limpio",
    hint: "N · 420 m",
    street: { heading: 0, distanceM: 420, weather: 0, weatherTag: "", event: "NONE", eventMin: 255 },
  },
  {
    label: "Lluvia 18m + BUS 4m",
    hint: "E · lluvia enviada por BLE; HUD con distancia",
    street: { heading: 2, distanceM: 180, weather: 1, weatherTag: "18m", event: "BUS", eventMin: 4 },
  },
  {
    label: "Térmico 32>19 + CAL 12m",
    hint: "W · aviso enviado por BLE; HUD con distancia",
    street: { heading: 6, distanceM: 95, weather: 2, weatherTag: "32>19", event: "CAL", eventMin: 12 },
  },
];

function getCurrentCoordinates(): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (result) => resolve({
        latitude: result.coords.latitude,
        longitude: result.coords.longitude,
      }),
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED
        ? "El permiso de ubicación fue denegado. Habilitalo en los ajustes del navegador."
        : error.code === error.POSITION_UNAVAILABLE
          ? "El dispositivo no pudo determinar la ubicación. Revisá que los servicios de ubicación estén activos."
          : "La ubicación tardó demasiado. Probá nuevamente o ingresá el origen manualmente.")),
      { enableHighAccuracy: false, maximumAge: 15_000, timeout: 30_000 },
    );
  });
}

type OriginMode = "device" | "manual";
type LocationStatus = "idle" | "searching" | "active" | "timeout" | "unavailable" | "denied";

interface ModeStreetPanelProps {
  street: StreetState;
  disabled: boolean;
  mock: boolean;
  onSubmit: (street: StreetState) => Promise<boolean>;
}

export function ModeStreetPanel({ street, disabled, mock, onSubmit }: ModeStreetPanelProps) {
  const [draft, setDraft] = useState(street);
  const [distance, setDistance] = useState(String(street.distanceM));
  const [tag, setTag] = useState(street.weatherTag);
  const [issue, setIssue] = useState<string | null>(null);
  const [source, setSource] = useState(street);
  const [destinationLat, setDestinationLat] = useState("");
  const [destinationLon, setDestinationLon] = useState("");
  const [destination, setDestination] = useState<Coordinates | null>(null);
  const [originMode, setOriginMode] = useState<OriginMode>("device");
  const [originLat, setOriginLat] = useState("");
  const [originLon, setOriginLon] = useState("");
  const [tracking, setTracking] = useState(false);
  const [position, setPosition] = useState<Coordinates | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [positionAt, setPositionAt] = useState<number | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("idle");
  const [gpsIssue, setGpsIssue] = useState<string | null>(null);
  const [navigationReadout, setNavigationReadout] = useState<string | null>(null);
  const [transmissionStatus, setTransmissionStatus] = useState<string | null>(null);
  const [gpsRetry, setGpsRetry] = useState(0);
  const [weatherConsent, setWeatherConsent] = useState(false);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherIssue, setWeatherIssue] = useState<string | null>(null);
  const [weatherUpdate, setWeatherUpdate] = useState<OpenMeteoUpdate | null>(null);
  const hasPosition = position !== null;
  const lastAutoSentRef = useRef({ key: "", at: 0 });
  const navigationSendInFlightRef = useRef(false);
  const streetRef = useRef(street);
  const onSubmitRef = useRef(onSubmit);
  const positionRef = useRef<Coordinates | null>(null);

  useEffect(() => {
    streetRef.current = street;
    onSubmitRef.current = onSubmit;
  }, [onSubmit, street]);

  const updateWeatherAt = useCallback(async (coordinates: Coordinates) => {
    if (!weatherConsent) return;
    setWeatherLoading(true);
    setWeatherIssue(null);
    try {
      const update = await fetchOpenMeteoCurrent(coordinates);
      setWeatherUpdate(update);
      const next = {
        ...streetRef.current,
        weather: update.weather,
        weatherTag: update.weatherTag,
      };
      const sent = await onSubmitRef.current(next);
      if (!sent) setWeatherIssue("Clima recibido, pero no se pudo enviar la actualización por BLE.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo consultar Open-Meteo.";
      setWeatherIssue(message);
    } finally {
      setWeatherLoading(false);
    }
  }, [weatherConsent]);

  const sendNavigation = useCallback(async (next: StreetState): Promise<boolean> => {
    const problem = validateStreet(next);
    if (problem) {
      setGpsIssue(problem);
      setTransmissionStatus(null);
      return false;
    }

    setDraft(next);
    setDistance(String(next.distanceM));
    setTag(next.weatherTag);
    const line = serializeForLegacyFirmware({ type: "street", state: next });
    setTransmissionStatus(`Enviando ${line}…`);
    try {
      const sent = await onSubmitRef.current(next);
      setTransmissionStatus(sent
        ? mock
          ? `Simulador actualizado con ${line}; no se transmitió por BLE.`
          : `BLE escribió ${line}; el estado del firmware no incluye rumbo ni distancia para confirmar el valor.`
        : `No se pudo escribir ${line} por BLE. Revisá la conexión y la Consola.`);
      return sent;
    } catch (error) {
      setTransmissionStatus(error instanceof Error
        ? `Error al enviar por BLE: ${error.message}`
        : "Error al enviar la trama por BLE. Revisá la Consola.");
      return false;
    }
  }, [mock]);

  useEffect(() => {
    if (!tracking || originMode !== "device" || !destination) return;

    const watchId = navigator.geolocation.watchPosition(
      (result) => {
        const current = {
          latitude: result.coords.latitude,
          longitude: result.coords.longitude,
        };
        positionRef.current = current;
        setPosition(current);
        setAccuracy(result.coords.accuracy);
        setPositionAt(result.timestamp);
        setLocationStatus("active");
        setGpsIssue(null);
        try {
          const next = navigationStreetState(current, destination, streetRef.current);
          const key = `${next.heading}:${next.distanceM}:${next.weather}:${next.weatherTag}:${next.event}:${next.eventMin}`;
          const now = Date.now();
          setNavigationReadout(`${next.distanceM} m · rumbo ${HEADING_SHORT[next.heading]}`);
          if (key !== lastAutoSentRef.current.key
            && now - lastAutoSentRef.current.at >= 1500
            && !navigationSendInFlightRef.current) {
            lastAutoSentRef.current = { key, at: now };
            navigationSendInFlightRef.current = true;
            void sendNavigation(next).then((sent) => {
              if (!sent && lastAutoSentRef.current.key === key) {
                lastAutoSentRef.current = { key: "", at: 0 };
              }
            }).finally(() => {
              navigationSendInFlightRef.current = false;
            });
          }
        } catch (error) {
          setGpsIssue(error instanceof Error ? error.message : "No se pudo calcular la navegación.");
          setNavigationReadout(null);
        }
      },
      (error) => {
        const status = error.code === error.PERMISSION_DENIED
          ? "denied"
          : error.code === error.POSITION_UNAVAILABLE
            ? "unavailable"
            : "timeout";
        const message = status === "denied"
          ? "El permiso de ubicación fue denegado. Habilitalo en los ajustes del navegador y reintentá."
          : status === "unavailable"
            ? "El dispositivo no pudo determinar la ubicación. Revisá los servicios de ubicación o usá origen manual."
            : "La ubicación tardó más de 30 s. La búsqueda sigue activa; reintentá o usá origen manual.";
        setLocationStatus(status);
        setGpsIssue(`${message} (error de geolocalización ${error.code})`);
        if (status === "denied") setTracking(false);
      },
      { enableHighAccuracy: false, maximumAge: 15_000, timeout: 30_000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [destination, gpsRetry, originMode, sendNavigation, tracking]);

  useEffect(() => {
    const current = positionRef.current;
    if (!weatherConsent || !tracking || !hasPosition || !current) return;
    void updateWeatherAt(current);
    const id = window.setInterval(() => {
      const latestPosition = positionRef.current;
      if (latestPosition) void updateWeatherAt(latestPosition);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [hasPosition, tracking, updateWeatherAt, weatherConsent]);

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
    if (!problem) void onSubmit(next);
  }

  const view = merged();
  let frame = "";
  try {
    frame = serializeForLegacyFirmware({ type: "street", state: view });
  } catch (err) {
    frame = err instanceof Error ? err.message : "Trama inválida";
  }

  return (
    <fieldset className="panel" disabled={disabled} data-mode="street">
      <div className="panel-head">
        <p className="kicker">Modo 1</p>
        <h2>Calle</h2>
      </div>
      <p className="panel-lead">Movilidad. El clima se muestra en el teléfono y se transmite; el cristal conserva una sola cifra: la distancia.</p>

      <div className="block">
        <p className="label">GPS y navegación</p>
        <p className="panel-lead">
          Ingresá las coordenadas del destino. Elegí el origen GPS del teléfono o
          ingresalo manualmente para probar sin señal. Se calcula distancia directa,
          no una ruta por calles.
        </p>
        <div className="seg" role="group" aria-label="Origen de navegación">
          <button
            type="button"
            aria-pressed={originMode === "device"}
            onClick={() => {
              setOriginMode("device");
              setLocationStatus("idle");
              setGpsIssue(null);
            }}
          >
            GPS del teléfono
          </button>
          <button
            type="button"
            aria-pressed={originMode === "manual"}
            onClick={() => {
              setOriginMode("manual");
              setTracking(false);
              setLocationStatus("idle");
              setGpsIssue(null);
              positionRef.current = null;
              setPosition(null);
            }}
          >
            Origen manual
          </button>
        </div>
        {originMode === "manual" ? (
          <div className="field-row">
            <label className="field">
              <span>Latitud del origen</span>
              <input
                inputMode="decimal"
                value={originLat}
                placeholder="-34.6037"
                onChange={(event) => setOriginLat(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Longitud del origen</span>
              <input
                inputMode="decimal"
                value={originLon}
                placeholder="-58.3816"
                onChange={(event) => setOriginLon(event.target.value)}
              />
            </label>
          </div>
        ) : null}
        <div className="field-row">
          <label className="field">
            <span>Latitud del destino</span>
            <input
              inputMode="decimal"
              value={destinationLat}
              placeholder="-34.6037"
              onChange={(event) => setDestinationLat(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Longitud del destino</span>
            <input
              inputMode="decimal"
              value={destinationLon}
              placeholder="-58.3816"
              onChange={(event) => setDestinationLon(event.target.value)}
            />
          </label>
        </div>
        <button
          type="button"
          className="btn"
          onClick={originMode === "device" ? startNavigation : calculateManualNavigation}
        >
          {originMode === "manual"
            ? "Calcular y enviar desde origen manual"
            : tracking
              ? "Actualizar destino y seguir"
              : "Iniciar GPS hacia el destino"}
        </button>
        {originMode === "device" && tracking ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setGpsIssue(null);
              setLocationStatus("searching");
              setGpsRetry((retry) => retry + 1);
            }}
          >
            Reintentar ubicación
          </button>
        ) : null}
        {originMode === "device" && tracking ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTracking(false);
              setLocationStatus("idle");
            }}
          >
            Detener GPS
          </button>
        ) : null}
        {originMode === "device" && locationStatus !== "idle" ? (
          <p className="panel-lead" role="status">
            Estado: {locationStatus === "searching"
              ? "buscando ubicación del dispositivo…"
              : locationStatus === "active"
                ? "ubicación recibida"
                : locationStatus === "timeout"
                  ? "sin respuesta a tiempo"
                  : locationStatus === "unavailable"
                    ? "ubicación no disponible"
                    : "permiso denegado"}
            {positionAt !== null ? ` · última posición ${new Date(positionAt).toLocaleTimeString()}` : ""}
          </p>
        ) : null}
        {originMode === "device" && position ? (
          <p className="panel-lead">
            Ubicación: {position.latitude.toFixed(5)}, {position.longitude.toFixed(5)}
            {accuracy !== null ? ` · precisión ±${Math.round(accuracy)} m` : ""}
          </p>
        ) : null}
        {navigationReadout ? <p className="frame">{navigationReadout}</p> : null}
        {gpsIssue ? <p className="banner banner-error" role="status">{gpsIssue}</p> : null}
        {transmissionStatus ? <p className="banner" role="status">{transmissionStatus}</p> : null}
      </div>

      <div className="block">
        <p className="label">Clima real · Open-Meteo</p>
        <label className="consent-toggle">
          <input
            type="checkbox"
            checked={weatherConsent}
            onChange={(event) => setWeatherConsent(event.target.checked)}
          />
          <span>
            Autorizo enviar mi ubicación a Open-Meteo para consultar el clima.
            Con GPS activo se actualiza cada 15 minutos.
          </span>
        </label>
        <button
          type="button"
          className="btn"
          disabled={!weatherConsent || weatherLoading}
          onClick={refreshWeather}
        >
          {weatherLoading ? "Consultando clima…" : "Actualizar clima ahora"}
        </button>
        {weatherUpdate ? (
          <p className="panel-lead" role="status">
            Open-Meteo · {Math.round(weatherUpdate.temperatureC)}°C,
            sensación {Math.round(weatherUpdate.apparentTemperatureC)}°C,
            lluvia {weatherUpdate.precipitationMm} mm ·{" "}
            {new Date(weatherUpdate.observedAt).toLocaleString()}
          </p>
        ) : null}
        {weatherIssue ? <p className="banner banner-error" role="status">{weatherIssue}</p> : null}
      </div>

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

  function startNavigation() {
    let nextDestination: Coordinates;
    try {
      nextDestination = parseCoordinates(destinationLat, destinationLon);
    } catch (error) {
      setGpsIssue(error instanceof Error ? error.message : "El destino no es válido.");
      return;
    }
    if (!navigator.geolocation) {
      setGpsIssue("Este navegador no ofrece geolocalización.");
      return;
    }
    if (!window.isSecureContext) {
      setGpsIssue("La ubicación requiere HTTPS o localhost.");
      return;
    }
    lastAutoSentRef.current = { key: "", at: 0 };
    setDestination(nextDestination);
    setGpsIssue(null);
    setTransmissionStatus(null);
    setLocationStatus("searching");
    setTracking(true);
  }

  function calculateManualNavigation() {
    try {
      const nextDestination = parseCoordinates(destinationLat, destinationLon);
      const origin = parseCoordinates(originLat, originLon);
      const next = navigationStreetState(origin, nextDestination, streetRef.current);
      setDestination(nextDestination);
      setNavigationReadout(`${next.distanceM} m · rumbo ${HEADING_SHORT[next.heading]}`);
      setGpsIssue(null);
      lastAutoSentRef.current = { key: "", at: 0 };
      void sendNavigation(next);
    } catch (error) {
      setGpsIssue(error instanceof Error ? error.message : "No se pudo calcular la navegación.");
    }
  }

  async function refreshWeather() {
    if (!weatherConsent) {
      setWeatherIssue("Aceptá compartir la ubicación para consultar el clima.");
      return;
    }
    if (!window.isSecureContext) {
      setWeatherIssue("La ubicación requiere HTTPS o localhost.");
      return;
    }
    if (!navigator.geolocation) {
      setWeatherIssue("Este navegador no ofrece geolocalización.");
      return;
    }
    try {
      const hadPosition = positionRef.current !== null;
      const current = positionRef.current ?? await getCurrentCoordinates();
      positionRef.current = current;
      setPosition(current);
      if (tracking && !hadPosition) return;
      await updateWeatherAt(current);
    } catch (error) {
      setWeatherIssue(error instanceof Error ? error.message : "No se pudo obtener la ubicación.");
    }
  }
}

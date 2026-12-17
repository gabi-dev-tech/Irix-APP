import { LIMITS, type WeatherKind } from "../protocol/glassesProtocol.ts";
import type { Coordinates } from "../navigation/streetNavigation.ts";

export const HEAT_ALERT_THRESHOLD_C = 32;

export interface OpenMeteoUpdate {
  weather: WeatherKind;
  weatherTag: string;
  temperatureC: number;
  apparentTemperatureC: number;
  precipitationMm: number;
  weatherCode: number;
  observedAt: string;
}

interface CurrentConditions {
  temperature_2m: number;
  apparent_temperature: number;
  precipitation: number;
  weather_code: number;
  time: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readCurrentConditions(value: unknown): CurrentConditions {
  if (!isRecord(value) || !isRecord(value.current)) {
    throw new Error("Open-Meteo no devolvió condiciones actuales.");
  }
  const current = value.current;
  if (!isFiniteNumber(current.temperature_2m)
    || !isFiniteNumber(current.apparent_temperature)
    || !isFiniteNumber(current.precipitation)
    || !isFiniteNumber(current.weather_code)
    || !Number.isInteger(current.weather_code)
    || typeof current.time !== "string"
    || !Number.isFinite(Date.parse(current.time))) {
    throw new Error("La respuesta de Open-Meteo está incompleta o tiene datos inválidos.");
  }
  return {
    temperature_2m: current.temperature_2m,
    apparent_temperature: current.apparent_temperature,
    precipitation: current.precipitation,
    weather_code: current.weather_code,
    time: current.time,
  };
}

function isPrecipitationCode(code: number): boolean {
  return (code >= 51 && code <= 67)
    || (code >= 80 && code <= 82)
    || (code >= 85 && code <= 86)
    || (code >= 95 && code <= 99);
}

export function mapOpenMeteoCurrent(current: CurrentConditions): OpenMeteoUpdate {
  let weather: WeatherKind = 0;
  let weatherTag = "";
  if (current.precipitation > 0 || isPrecipitationCode(current.weather_code)) {
    weather = 1;
    weatherTag = current.precipitation > 0
      ? `${Math.round(current.precipitation * 10) / 10}MM`
      : "LLUVIA";
  } else if (current.apparent_temperature >= HEAT_ALERT_THRESHOLD_C) {
    weather = 2;
    weatherTag = `${Math.round(current.temperature_2m)}>${Math.round(current.apparent_temperature)}`;
  }

  return {
    weather,
    weatherTag: weatherTag.slice(0, LIMITS.tag),
    temperatureC: current.temperature_2m,
    apparentTemperatureC: current.apparent_temperature,
    precipitationMm: current.precipitation,
    weatherCode: current.weather_code,
    observedAt: current.time,
  };
}

export async function fetchOpenMeteoCurrent(
  coordinates: Coordinates,
  fetcher: typeof fetch = fetch,
): Promise<OpenMeteoUpdate> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    current: "temperature_2m,apparent_temperature,precipitation,weather_code",
    timezone: "auto",
  }).toString();

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    let response: Response;
    try {
      response = await fetcher(url, { signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("La consulta a Open-Meteo superó los 10 segundos.");
      }
      throw new Error(error instanceof Error
        ? `No se pudo conectar con Open-Meteo: ${error.message}`
        : "No se pudo conectar con Open-Meteo.");
    }
    if (!response.ok) {
      throw new Error(`Open-Meteo respondió con HTTP ${response.status}.`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Open-Meteo devolvió una respuesta JSON inválida.");
    }
    return mapOpenMeteoCurrent(readCurrentConditions(payload));
  } finally {
    clearTimeout(timeoutId);
  }
}

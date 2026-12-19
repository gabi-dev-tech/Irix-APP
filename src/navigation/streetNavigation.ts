import {
  LIMITS,
  type HeadingIndex,
  type StreetState,
} from "../protocol/glassesProtocol.ts";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface NavigationResult {
  heading: HeadingIndex;
  distanceM: number;
  bearingDeg: number;
}

const EARTH_RADIUS_M = 6_371_000;

export function parseCoordinates(latitudeText: string, longitudeText: string): Coordinates {
  const latitudeValue = latitudeText.trim().replace(",", ".");
  const longitudeValue = longitudeText.trim().replace(",", ".");
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  const coordinates = { latitude, longitude };
  if (!latitudeText.trim() || !longitudeText.trim() || !isValidCoordinates(coordinates)) {
    throw new RangeError("Ingresá una latitud entre -90 y 90 y una longitud entre -180 y 180.");
  }
  return coordinates;
}

function isValidCoordinates(point: Coordinates): boolean {
  return Number.isFinite(point.latitude)
    && point.latitude >= -90
    && point.latitude <= 90
    && Number.isFinite(point.longitude)
    && point.longitude >= -180
    && point.longitude <= 180;
}

export function calculateNavigation(
  current: Coordinates,
  destination: Coordinates,
): NavigationResult {
  if (!isValidCoordinates(current) || !isValidCoordinates(destination)) {
    throw new RangeError("Las coordenadas deben tener latitud y longitud válidas.");
  }

  const toRadians = (degrees: number) => degrees * Math.PI / 180;
  const currentLat = toRadians(current.latitude);
  const destinationLat = toRadians(destination.latitude);
  const latitudeDelta = destinationLat - currentLat;
  const longitudeDelta = toRadians(destination.longitude - current.longitude);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(currentLat) * Math.cos(destinationLat) * Math.sin(longitudeDelta / 2) ** 2;
  const distanceM = Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(haversine)));

  const y = Math.sin(longitudeDelta) * Math.cos(destinationLat);
  const x = Math.cos(currentLat) * Math.sin(destinationLat)
    - Math.sin(currentLat) * Math.cos(destinationLat) * Math.cos(longitudeDelta);
  const bearingDeg = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  const heading = (Math.round(bearingDeg / 45) % 8) as HeadingIndex;

  if (distanceM > LIMITS.distanceM.max) {
    throw new RangeError(`El destino está a más de ${LIMITS.distanceM.max} m, el máximo del protocolo.`);
  }

  return { heading, distanceM, bearingDeg };
}

export function navigationStreetState(
  current: Coordinates,
  destination: Coordinates,
  base: StreetState,
): StreetState {
  const navigation = calculateNavigation(current, destination);
  return {
    ...base,
    heading: navigation.heading,
    distanceM: navigation.distanceM,
  };
}


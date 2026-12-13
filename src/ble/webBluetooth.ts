/**
 * Narrow Web Bluetooth surface used by the glasses link.
 * TypeScript's DOM lib does not ship these types, and the app does not need
 * the rest of the specification.
 */

export interface BleCharacteristicProperties {
  write: boolean;
  writeWithoutResponse: boolean;
  notify: boolean;
}

export interface BleCharacteristic extends EventTarget {
  properties: BleCharacteristicProperties;
  value: DataView | null;
  startNotifications(): Promise<BleCharacteristic>;
  writeValue(data: BufferSource): Promise<void>;
  writeValueWithoutResponse(data: BufferSource): Promise<void>;
}

export interface BleService {
  getCharacteristic(uuid: string): Promise<BleCharacteristic>;
}

export interface BleServer {
  connected: boolean;
  connect(): Promise<BleServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<BleService>;
}

export interface BleDevice extends EventTarget {
  name?: string;
  gatt?: BleServer;
}

export interface BluetoothRequestDeviceFilter {
  namePrefix?: string;
  services?: string[];
}

export interface Bluetooth {
  requestDevice(options: {
    filters: BluetoothRequestDeviceFilter[];
    optionalServices?: string[];
  }): Promise<BleDevice>;
  getAvailability?: () => Promise<boolean>;
}

export function readBluetooth(): Bluetooth | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth;
  return candidate ?? null;
}

import type { LinkStatus } from "../ble/useGlassesBle.ts";

const STATUS_LABEL: Record<LinkStatus, string> = {
  disconnected: "Desconectado",
  connecting: "Conectando",
  connected: "Conectado",
  error: "Error",
};

interface ConnectionBarProps {
  status: LinkStatus;
  error: string | null;
  hint: string | null;
  mock: boolean;
  bluetoothAvailable: boolean;
  peer: string | null;
  batteryPct: number;
  onConnect: () => void;
  onDisconnect: () => void;
  onToggleMock: (next: boolean) => void;
  onResync: () => void;
}

export function ConnectionBar({
  status,
  error,
  hint,
  mock,
  bluetoothAvailable,
  peer,
  batteryPct,
  onConnect,
  onDisconnect,
  onToggleMock,
  onResync,
}: ConnectionBarProps) {
  const linked = status === "connected";
  return (
    <div className="connection">
      <div className="conn-row">
        <p className="status-pill" data-status={status} role="status">
          <span className="status-dot" aria-hidden="true" />
          {STATUS_LABEL[status]}
          {peer ? <span className="status-peer">{peer}</span> : null}
        </p>
        <p className="battery" aria-label={`Batería ${batteryPct}%`}>
          <span>BAT</span>
          {batteryPct}%
        </p>
      </div>
      <div className="conn-actions">
        {linked ? (
          <button type="button" className="btn" onClick={onDisconnect}>Desconectar</button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={onConnect} disabled={status === "connecting"}>
            {mock ? "Conectar simulador" : "Conectar IRIX-01"}
          </button>
        )}
        <button
          type="button"
          className="btn"
          aria-pressed={mock}
          onClick={() => onToggleMock(!mock)}
        >
          {mock ? "Simulador" : "Usar simulador"}
        </button>
        <button type="button" className="btn" onClick={onResync} disabled={!linked}>
          Preguntar Q
        </button>
      </div>
      {error ? <p className="banner banner-error">{error}</p> : null}
      {!error && hint ? <p className="banner">{hint}</p> : null}
      {!bluetoothAvailable && !error ? (
        <p className="banner">Web Bluetooth no está en este navegador. El simulador queda activo.</p>
      ) : null}
    </div>
  );
}

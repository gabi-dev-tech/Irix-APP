import { useEffect, useRef, useState } from "react";
import type { GlassesLogEntry } from "../ble/useGlassesBle.ts";

const CLOCK = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Buenos_Aires",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const QUICK = ["Q", "M:1", "M:2", "M:3", "F:P", "B:86"] as const;

interface ProtocolConsoleProps {
  log: GlassesLogEntry[];
  pendingAcks: string[];
  disabled: boolean;
  mock: boolean;
  onSend: (line: string) => void;
  onClear: () => void;
  onModeButton: () => void;
  onWaterButton: () => void;
}

export function ProtocolConsole({
  log,
  pendingAcks,
  disabled,
  mock,
  onSend,
  onClear,
  onModeButton,
  onWaterButton,
}: ProtocolConsoleProps) {
  const [line, setLine] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [log]);

  return (
    <section className="console" aria-label="Consola del protocolo">
      <div className="console-head">
        <div>
          <p className="kicker">UART</p>
          <h2>Consola</h2>
        </div>
        <button type="button" className="btn" onClick={onClear}>Limpiar</button>
      </div>
      <div className="log" ref={listRef}>
        {log.length === 0 ? <p className="log-empty">Todavía no hay tramas.</p> : null}
        {pendingAcks.length > 0 ? (
          <p className="log-empty" role="status">
            Esperando confirmación: {pendingAcks.join(", ")}
          </p>
        ) : null}
        {log.map((entry) => (
          <p key={entry.id} className="log-line" data-dir={entry.dir}>
            <time dateTime={new Date(entry.at).toISOString()}>{CLOCK.format(entry.at)}</time>
            <span>{entry.dir}</span>
            <code>{entry.text}</code>
          </p>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          const next = line.trim();
          if (!next) return;
          onSend(next);
          setLine("");
        }}
      >
        <label className="sr-only" htmlFor="manual-command">Comando manual</label>
        <input
          id="manual-command"
          value={line}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          placeholder="Q, M:1, S:0:420:0::NONE:255"
          onChange={(event) => setLine(event.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={disabled || line.trim().length === 0}>
          Enviar
        </button>
      </form>
      <div className="quick-row">
        {QUICK.map((command) => (
          <button key={command} type="button" className="chip" disabled={disabled} onClick={() => onSend(command)}>
            {command}
          </button>
        ))}
      </div>
      {mock ? (
        <div className="quick-row">
          <button type="button" className="chip" disabled={disabled} onClick={onModeButton}>Botón modo</button>
          <button type="button" className="chip" disabled={disabled} onClick={onWaterButton}>Botón agua</button>
        </div>
      ) : null}
    </section>
  );
}

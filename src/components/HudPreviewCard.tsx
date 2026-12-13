import {
  HEADING_HUD,
  MODE_LABEL,
  TIMER_HUD,
  formatClock,
  type GlassesSnapshot,
} from "../protocol/glassesProtocol.ts";

interface HudPreviewCardProps {
  snapshot: GlassesSnapshot;
  pulse: boolean;
}

export function HudPreviewCard({ snapshot, pulse }: HudPreviewCardProps) {
  const mode = snapshot.mode;
  const ticks = Math.round(snapshot.batteryPct / 10);
  return (
    <aside className="hud-card">
      <div className="panel-head">
        <p className="kicker">SSD1306 · 128×64</p>
        <h2>Vista HUD</h2>
      </div>
      <div className="glass-wrap">
        <div className="glass" data-mode={mode === 1 ? "street" : mode === 2 ? "home" : "stealth"} aria-hidden="true">
          {mode === 1 ? <StreetGlass snapshot={snapshot} /> : null}
          {mode === 2 ? <HomeGlass snapshot={snapshot} /> : null}
          {mode === 3 ? <StealthGlass snapshot={snapshot} pulse={pulse} ticks={ticks} /> : null}
        </div>
        <p className="glass-scale">Ventana óptica 1 cm × 1 cm · escala de lectura</p>
      </div>
      <p className="hud-rule">{ruleFor(snapshot, pulse)}</p>
      <p className="hud-mode">Modo activo: {MODE_LABEL[mode]}</p>
    </aside>
  );
}

function StreetGlass({ snapshot }: { snapshot: GlassesSnapshot }) {
  return (
    <div className="glass-copy">
      <span className="hud-label">{HEADING_HUD[snapshot.street.heading]}</span>
      <strong className="hud-metric">{snapshot.street.distanceM}</strong>
      <span className="hud-unit">m</span>
    </div>
  );
}

function HomeGlass({ snapshot }: { snapshot: GlassesSnapshot }) {
  const alert = snapshot.home.envAlert;
  if (alert) {
    return (
      <div className="glass-copy">
        <span className="hud-label">AVISO</span>
        <strong className="hud-metric hud-metric-alert">{alert}</strong>
      </div>
    );
  }
  return (
    <div className="glass-copy">
      <span className="hud-label">{TIMER_HUD[snapshot.home.timerKind]}</span>
      <strong className="hud-metric">{formatClock(snapshot.home.remainingSec)}</strong>
    </div>
  );
}

function StealthGlass({ snapshot, pulse, ticks }: { snapshot: GlassesSnapshot; pulse: boolean; ticks: number }) {
  return (
    <div className="stealth-glass">
      <span className="stealth-stroke" />
      {pulse ? <span className="pulse-pixel" /> : null}
      {snapshot.stealth.alert === 1 && !pulse ? <span className="alert-pixel" /> : null}
      <span className="batt-ticks" aria-hidden="true">
        {Array.from({ length: 10 }, (_item, index) => (
          <i key={index} data-on={index < ticks ? "yes" : "no"} />
        ))}
      </span>
    </div>
  );
}

function ruleFor(snapshot: GlassesSnapshot, pulse: boolean): string {
  if (snapshot.mode === 1) {
    const busy = snapshot.street.weather !== 0 || snapshot.street.event !== "NONE";
    return busy
      ? "Calle limpia: la distancia manda en el cristal. La alerta activa sigue solo en el panel."
      : "Calle limpia: una métrica, etiqueta de 3 a 5 letras, sin alertas en el cristal.";
  }
  if (snapshot.mode === 2) {
    return snapshot.home.envAlert
      ? "Casa: la alerta de entorno ocupa el cristal. Fondo negro, una sola lectura."
      : "Casa: fondo negro y alto contraste. El temporizador es la única cifra.";
  }
  if (pulse) return "Furtivo: pulso breve de 2 s. Sin texto.";
  if (snapshot.stealth.alert === 1) return "Furtivo: la alerta crítica es un píxel. Sin leyenda.";
  return "Furtivo: trazo de 1 px y la batería en diez marcas. Casi nada más.";
}

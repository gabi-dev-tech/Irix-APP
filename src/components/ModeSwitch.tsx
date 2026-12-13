import { MODE_HOME, MODE_LABEL, MODE_STEALTH, MODE_STREET, type OperatingMode } from "../protocol/glassesProtocol.ts";

const MODES = [MODE_STREET, MODE_HOME, MODE_STEALTH] as const;

interface ModeSwitchProps {
  mode: OperatingMode;
  disabled: boolean;
  onChange: (mode: OperatingMode) => void;
}

export function ModeSwitch({ mode, disabled, onChange }: ModeSwitchProps) {
  return (
    <div className="modes" role="radiogroup" aria-label="Modo operativo">
      {MODES.map((item) => (
        <button
          key={item}
          type="button"
          role="radio"
          aria-checked={mode === item}
          className="mode-btn"
          disabled={disabled}
          onClick={() => onChange(item)}
        >
          <span className="mode-index">0{item}</span>
          {MODE_LABEL[item]}
        </button>
      ))}
    </div>
  );
}

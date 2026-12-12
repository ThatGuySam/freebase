import { Icon } from "../primitives/Icon";
import styles from "./ViewModeToggle.module.css";

export interface ViewModeOption<T extends string = string> {
  value: T;
  label: string;
  icon: string;
}

export interface ViewModeToggleProps<T extends string = string> {
  options: readonly ViewModeOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
}

export function ViewModeToggle<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
}: ViewModeToggleProps<T>) {
  return (
    <div
      className={styles.group}
      role="group"
      aria-label={ariaLabel ?? "View mode"}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            className={`${styles.button} ${active ? styles.active : ""}`}
            aria-label={opt.label}
            aria-pressed={active}
            title={opt.label}
            onClick={() => onChange(opt.value)}
          >
            <Icon name={opt.icon} size={15} />
          </button>
        );
      })}
    </div>
  );
}

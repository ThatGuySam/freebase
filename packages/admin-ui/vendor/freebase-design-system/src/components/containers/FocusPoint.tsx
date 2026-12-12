import { useEffect, type ReactNode } from "react";
import { Icon } from "../primitives/Icon";
import styles from "./FocusPoint.module.css";

export interface FocusPointProps {
  children: ReactNode;
  overlay?: ReactNode;
}

export function FocusPoint({ children, overlay }: FocusPointProps) {
  return (
    <main className={styles.root} role="main">
      <div className={styles.scroll}>{children}</div>
      {overlay}
    </main>
  );
}

export interface FocusPointOverlayProps {
  open: boolean;
  onClose: () => void;
  backLabel?: string;
  headerActions?: ReactNode;
  fullWidth?: boolean;
  ariaLabel?: string;
  children: ReactNode;
}

export function FocusPointOverlay({
  open,
  onClose,
  backLabel = "Back",
  headerActions,
  fullWidth = false,
  ariaLabel,
  children,
}: FocusPointOverlayProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      // Don't hijack Escape when a nested dialog or popover is open
      if (
        document.querySelector('[role="dialog"][aria-modal="true"]') ||
        document.querySelector('[data-ds-popover-panel="true"]')
      ) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className={styles.overlay} role="region" aria-label={ariaLabel ?? backLabel}>
      <div
        className={styles.scrimZone}
        onClick={onClose}
        aria-label={`Close ${ariaLabel ?? "overlay"}`}
      />
      <div className={styles.stackContainer}>
        <div className={styles.panel}>
          <div className={styles.overlayHeader}>
            <button type="button" className={styles.backBtn} onClick={onClose}>
              <Icon name="arrow-left" size={14} />
              <span>{backLabel}</span>
            </button>
            {headerActions ? (
              <div className={styles.overlayHeaderActions}>{headerActions}</div>
            ) : null}
          </div>
          <div className={fullWidth ? styles.panelContentFull : styles.panelContent}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

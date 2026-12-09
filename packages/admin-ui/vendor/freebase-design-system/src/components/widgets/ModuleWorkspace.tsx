import type { ReactNode } from "react";
import styles from "./ModuleWorkspace.module.css";

export type ModuleWorkspaceLayout = "bleed" | "padded";

export interface ModuleWorkspaceProps {
  icon?: ReactNode;
  title: string;
  subtitle?: ReactNode;
  count?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  toolbarEnd?: ReactNode;
  notices?: ReactNode;
  layout?: ModuleWorkspaceLayout;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function ModuleWorkspace({
  icon,
  title,
  subtitle,
  count,
  badges,
  actions,
  toolbar,
  toolbarEnd,
  notices,
  layout = "padded",
  footer,
  children,
  className,
}: ModuleWorkspaceProps) {
  const isBleed = layout === "bleed";
  const rootClassName = [
    styles.root,
    isBleed ? styles.rootBleed : null,
    className ?? null,
  ]
    .filter(Boolean)
    .join(" ");

  const hasToolbar = toolbar != null || toolbarEnd != null;

  return (
    <section className={rootClassName}>
      <header className={styles.header}>
        <div className={styles.headerStart}>
          {icon != null ? <span className={styles.iconWrap}>{icon}</span> : null}
          <div className={styles.titleBlock}>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>{title}</h1>
              {badges != null ? <div className={styles.badges}>{badges}</div> : null}
              {count != null ? <span className={styles.count}>{count}</span> : null}
            </div>
            {subtitle != null ? <div className={styles.subtitle}>{subtitle}</div> : null}
          </div>
        </div>
        {actions != null ? <div className={styles.actions}>{actions}</div> : null}
      </header>

      {hasToolbar ? (
        <div className={styles.toolbar}>
          {toolbar != null ? <div className={styles.toolbarStart}>{toolbar}</div> : null}
          {toolbarEnd != null ? <div className={styles.toolbarEnd}>{toolbarEnd}</div> : null}
        </div>
      ) : null}

      {notices != null ? <div className={styles.notices}>{notices}</div> : null}

      <div className={isBleed ? styles.bodyBleed : styles.bodyPadded}>{children}</div>

      {footer != null ? <footer className={styles.footer}>{footer}</footer> : null}
    </section>
  );
}

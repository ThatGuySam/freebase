import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import styles from "./AppShell.module.css";

const DEFAULT_SIDEBAR_WIDTH = 260;
const DEFAULT_SIDEBAR_MIN_WIDTH = 180;
const DEFAULT_SIDEBAR_MAX_WIDTH = 520;

export interface AppShellProps {
  topBar?: ReactNode;
  navigator: ReactNode;
  sideBar?: ReactNode;
  sideBarWidth?: number;
  sideBarResizable?: boolean;
  sideBarMinWidth?: number;
  sideBarMaxWidth?: number;
  onSideBarWidthChange?: (width: number) => void;
  children: ReactNode;
  /** Right-hand companion slot. */
  brainZone?: ReactNode;
  /** @deprecated Use brainZone. */
  studyBuddy?: ReactNode;
  width?: number;
  height?: number;
}

function clampWidth(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function AppShell({
  topBar,
  navigator: navigatorNode,
  sideBar,
  sideBarWidth,
  sideBarResizable = false,
  sideBarMinWidth = DEFAULT_SIDEBAR_MIN_WIDTH,
  sideBarMaxWidth = DEFAULT_SIDEBAR_MAX_WIDTH,
  onSideBarWidthChange,
  children,
  brainZone,
  studyBuddy,
  width,
  height,
}: AppShellProps) {
  const rightSlot = brainZone ?? studyBuddy;
  const [uncontrolledWidth, setUncontrolledWidth] = useState(
    sideBarWidth ?? DEFAULT_SIDEBAR_WIDTH,
  );
  const [isResizing, setIsResizing] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const resolvedSideWidth = clampWidth(
    sideBarWidth ?? uncontrolledWidth,
    sideBarMinWidth,
    sideBarMaxWidth,
  );

  const commitWidth = useCallback(
    (nextWidth: number) => {
      const clamped = clampWidth(nextWidth, sideBarMinWidth, sideBarMaxWidth);
      if (sideBarWidth === undefined) {
        setUncontrolledWidth(clamped);
      }
      onSideBarWidthChange?.(clamped);
    },
    [onSideBarWidthChange, sideBarMaxWidth, sideBarMinWidth, sideBarWidth],
  );

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleResizePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!sideBarResizable || event.button !== 0) {
        return;
      }
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = resolvedSideWidth;
      const containerWidth = contentRef.current?.getBoundingClientRect().width;
      const dynamicMax =
        containerWidth != null
          ? Math.min(sideBarMaxWidth, Math.max(sideBarMinWidth, Math.floor(containerWidth * 0.6)))
          : sideBarMaxWidth;

      setIsResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const handlePointerMove = (moveEvent: globalThis.PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        commitWidth(clampWidth(startWidth + delta, sideBarMinWidth, dynamicMax));
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setIsResizing(false);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current?.();
      dragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    },
    [commitWidth, resolvedSideWidth, sideBarMaxWidth, sideBarMinWidth, sideBarResizable],
  );

  const handleResizeKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!sideBarResizable) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        commitWidth(resolvedSideWidth - 16);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        commitWidth(resolvedSideWidth + 16);
      } else if (event.key === "Home") {
        event.preventDefault();
        commitWidth(sideBarMinWidth);
      } else if (event.key === "End") {
        event.preventDefault();
        commitWidth(sideBarMaxWidth);
      }
    },
    [commitWidth, resolvedSideWidth, sideBarMaxWidth, sideBarMinWidth, sideBarResizable],
  );

  const contentCls = [
    styles.content,
    sideBar != null ? styles.withSide : styles.withoutSide,
    rightSlot != null ? styles.withBrainZone : styles.withoutBrainZone,
  ].join(" ");

  const contentStyle = {
    "--app-shell-side-width": `${resolvedSideWidth}px`,
  } as CSSProperties;

  return (
    <div className={styles.shell} style={{ width, height }}>
      <div className={styles.nav}>{navigatorNode}</div>
      <div className={styles.right}>
        {topBar != null ? <div className={styles.topBar}>{topBar}</div> : null}
        <div ref={contentRef} className={contentCls} style={contentStyle}>
          {sideBar != null ? (
            <div className={styles.sideSlot}>
              <div className={styles.side}>{sideBar}</div>
              {sideBarResizable ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize sidebar"
                  aria-valuemin={sideBarMinWidth}
                  aria-valuemax={sideBarMaxWidth}
                  aria-valuenow={resolvedSideWidth}
                  tabIndex={0}
                  data-resizing={isResizing ? "true" : undefined}
                  className={styles.sideResizeHandle}
                  onPointerDown={handleResizePointerDown}
                  onDoubleClick={() => commitWidth(DEFAULT_SIDEBAR_WIDTH)}
                  onKeyDown={handleResizeKeyDown}
                />
              ) : null}
            </div>
          ) : null}
          <div className={styles.main}>{children}</div>
          {rightSlot != null ? <div className={styles.brainZone}>{rightSlot}</div> : null}
        </div>
      </div>
    </div>
  );
}

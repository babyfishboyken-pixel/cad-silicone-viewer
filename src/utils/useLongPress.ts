import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export interface LongPressOptions {
  /** Hold duration in ms before triggering (default 450ms) */
  durationMs?: number;
  /** Visual progress feedback start delay in ms (default 150ms) */
  feedbackDelayMs?: number;
  /** Movement tolerance in px before cancelling (default 8px) */
  moveTolerancePx?: number;
  /** Whether long-press is currently enabled */
  enabled?: boolean;
}

/**
 * Reusable anti-accidental long-press manager for list rows, table rows, and SVG markers.
 * - Requires holding >= 450ms with movement < 8px and strictly 1 active pointer (cancels on 2-finger pinch/pan)
 * - Shows subtle progress ring state (`pressingKey`) after 150ms
 * - Fires `navigator.vibrate?.(30)` on trigger
 * - Desktop mouse also supports double-click (`onDoubleClick`)
 */
export function useLongPressManager<T>(
  onTrigger: (item: T) => void,
  options?: LongPressOptions
) {
  const durationMs = options?.durationMs ?? 450;
  const feedbackDelayMs = options?.feedbackDelayMs ?? 150;
  const moveTolerancePx = options?.moveTolerancePx ?? 8;
  const enabled = options?.enabled ?? true;

  const [pressingKey, setPressingKey] = useState<string | null>(null);

  const stateRef = useRef<{
    activePointers: Set<number>;
    pointerId: number | null;
    startX: number;
    startY: number;
    feedbackTimer: number | null;
    triggerTimer: number | null;
    triggered: boolean;
    key: string | null;
  }>({
    activePointers: new Set(),
    pointerId: null,
    startX: 0,
    startY: 0,
    feedbackTimer: null,
    triggerTimer: null,
    triggered: false,
    key: null,
  });

  const cancel = useCallback(() => {
    const s = stateRef.current;
    if (s.feedbackTimer !== null) {
      window.clearTimeout(s.feedbackTimer);
      s.feedbackTimer = null;
    }
    if (s.triggerTimer !== null) {
      window.clearTimeout(s.triggerTimer);
      s.triggerTimer = null;
    }
    s.pointerId = null;
    s.key = null;
    setPressingKey(null);
  }, []);

  useEffect(() => cancel, [cancel]);

  const bindLongPress = useCallback(
    (key: string, item: T, onShortClick?: () => void) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (!enabled) return;
        // Ignore right-click
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        const s = stateRef.current;
        s.activePointers.add(e.pointerId);

        // Multi-touch detected -> cancel any long-press immediately
        if (s.activePointers.size >= 2) {
          cancel();
          return;
        }

        cancel();
        s.pointerId = e.pointerId;
        s.startX = e.clientX;
        s.startY = e.clientY;
        s.triggered = false;
        s.key = key;

        s.feedbackTimer = window.setTimeout(() => {
          if (stateRef.current.pointerId === e.pointerId && stateRef.current.activePointers.size === 1) {
            setPressingKey(key);
          }
        }, feedbackDelayMs);

        s.triggerTimer = window.setTimeout(() => {
          if (stateRef.current.pointerId === e.pointerId && stateRef.current.activePointers.size === 1) {
            stateRef.current.triggered = true;
            setPressingKey(null);
            try {
              if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                navigator.vibrate(30);
              }
            } catch {
              // ignore unsupported vibration API
            }
            onTrigger(item);
          }
        }, durationMs);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = stateRef.current;
        if (s.pointerId !== e.pointerId) return;
        const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
        if (dist >= moveTolerancePx) {
          cancel();
        }
      },
      onPointerUp: (e: React.PointerEvent) => {
        const s = stateRef.current;
        s.activePointers.delete(e.pointerId);
        const wasTriggered = s.triggered;
        if (s.pointerId === e.pointerId) {
          cancel();
        }
        if (wasTriggered) {
          e.stopPropagation();
        }
      },
      onPointerCancel: (e: React.PointerEvent) => {
        stateRef.current.activePointers.delete(e.pointerId);
        cancel();
      },
      onPointerLeave: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && stateRef.current.pointerId === e.pointerId) {
          stateRef.current.activePointers.delete(e.pointerId);
          cancel();
        }
      },
      onTouchStart: (e: React.TouchEvent) => {
        if (e.touches.length >= 2) {
          cancel();
        }
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (enabled) {
          e.preventDefault();
        }
      },
      onClick: (e: React.MouseEvent) => {
        if (stateRef.current.triggered) {
          stateRef.current.triggered = false;
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (onShortClick) {
          onShortClick();
        }
      },
      onDoubleClick: (e: React.MouseEvent) => {
        if (!enabled) return;
        e.stopPropagation();
        cancel();
        onTrigger(item);
      },
    }),
    [enabled, cancel, feedbackDelayMs, durationMs, moveTolerancePx, onTrigger]
  );

  return {
    pressingKey,
    bindLongPress,
    cancelLongPress: cancel,
  };
}

import React, { useEffect, useState } from 'react';

interface AnchoredSpeechBubbleProps {
  /** Target point X in viewport coordinates (px) */
  anchorX: number;
  /** Target point Y in viewport coordinates (px) */
  anchorY: number;
  /** Vertical clearance gap between anchor center and bubble edge (default 18px) */
  offsetY?: number;
  /** Preferred bubble width on wide screens (default 320px; shrinks gracefully on 360px phones) */
  preferredWidth?: number;
  /** Accent border color variant */
  accent?: 'sky' | 'amber';
  /** Called when clicking outside the bubble or pressing Escape */
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Compact speech-bubble popover anchored directly next to a 2D map marker or table row:
 * - Zero full-screen dark backdrop so surrounding walls/labels remain clearly visible
 * - Smart viewport edge-avoidance (opens below if anchor is in upper half, above if lower half)
 * - Crisp rotated-square triangle tail accurately aligned to `anchorX`
 * - Max height 46vh with internal scroll; blocks pointer/wheel propagation to underlying canvas
 */
export const AnchoredSpeechBubble: React.FC<AnchoredSpeechBubbleProps> = ({
  anchorX,
  anchorY,
  offsetY = 18,
  preferredWidth = 320,
  accent = 'sky',
  onClose,
  children,
}) => {
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const margin = 8;
  const bubbleWidth = Math.min(preferredWidth, Math.max(260, viewport.w - margin * 2));

  // Clamp anchor cleanly within viewport bounds
  const safeAnchorX = Math.max(margin + 12, Math.min(viewport.w - margin - 12, anchorX));
  const safeAnchorY = Math.max(56, Math.min(viewport.h - 24, anchorY));

  // Place below if anchor is in upper half, above if anchor is in lower half
  const placeBelow = safeAnchorY < viewport.h * 0.48;

  // Horizontal position centered on anchorX, clamped to viewport edges
  const left = Math.max(
    margin,
    Math.min(viewport.w - bubbleWidth - margin, safeAnchorX - bubbleWidth / 2)
  );

  // Exact horizontal offset of the triangle tail inside the bubble card
  const tailLeft = Math.max(22, Math.min(bubbleWidth - 22, safeAnchorX - left));

  const borderClass =
    accent === 'amber'
      ? 'border-amber-400/70 shadow-amber-950/50'
      : 'border-sky-400/75 shadow-sky-950/60';
  const tailBorderClass =
    accent === 'amber' ? 'border-amber-400/70' : 'border-sky-400/75';

  const positionStyle: React.CSSProperties = placeBelow
    ? {
        position: 'fixed',
        top: Math.min(viewport.h - 160, safeAnchorY + offsetY),
        left,
        width: bubbleWidth,
      }
    : {
        position: 'fixed',
        bottom: Math.min(viewport.h - 160, Math.max(margin, viewport.h - safeAnchorY + offsetY)),
        left,
        width: bubbleWidth,
      };

  return (
    <>
      {/* Transparent click-outside catcher (NO dark backdrop so 2D map stays 100% clear) */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-40 bg-transparent"
        onPointerDown={(e) => {
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      />

      {/* Anchored Speech-Bubble Floating Card */}
      <div
        role="dialog"
        aria-modal="false"
        style={positionStyle}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`z-50 rounded-2xl bg-slate-900/96 backdrop-blur-md border ${borderClass} shadow-2xl flex flex-col max-h-[46vh] overflow-visible`}
      >
        {/* Directional Triangle Tail pointing straight at the target marker/row */}
        {placeBelow ? (
          <div
            data-bubble-tail="top"
            style={{ left: tailLeft - 7 }}
            className={`absolute -top-[7px] w-3.5 h-3.5 rotate-45 bg-slate-900 border-t border-l ${tailBorderClass} pointer-events-none z-10`}
          />
        ) : (
          <div
            data-bubble-tail="bottom"
            style={{ left: tailLeft - 7 }}
            className={`absolute -bottom-[7px] w-3.5 h-3.5 rotate-45 bg-slate-900 border-b border-r ${tailBorderClass} pointer-events-none z-10`}
          />
        )}

        {/* Scrollable Inner Content */}
        <div className="relative z-20 overflow-y-auto overscroll-contain rounded-2xl p-3.5 space-y-3">
          {children}
        </div>
      </div>
    </>
  );
};

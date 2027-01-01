import React, { useEffect, useState } from 'react';

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'
  > {
  value: number | null;
  onValueChange: (next: number) => void;
  onClear?: () => void;
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  allowNegative?: boolean;
  emptyFallback?: number;
}

function normalizeNumericRaw(raw: string): string {
  return raw
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[。．]/g, '.')
    .replace(/[－−—–]/g, '-');
}

function sanitizeNumericString(
  raw: string,
  integer: boolean,
  allowNegative: boolean
): string {
  const normalized = normalizeNumericRaw(raw);
  let out = '';
  let hasDot = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch >= '0' && ch <= '9') {
      out += ch;
    } else if (ch === '-' && allowNegative && out.length === 0) {
      out += '-';
    } else if (ch === '.' && !integer && !hasDot) {
      hasDot = true;
      out += '.';
    }
  }
  return out;
}

function formatPropValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  return String(value);
}

/**
 * Controlled-friendly numeric input that lets users fully delete / clear the
 * cell while editing (never snaps back to `0` or the old number mid-keystroke).
 * Commits valid in-range numbers live while typing, and clamps or reverts on blur.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onValueChange,
  onClear,
  allowEmpty = false,
  min,
  max,
  integer = false,
  allowNegative: allowNegativeProp,
  emptyFallback,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const allowNegative = allowNegativeProp ?? (min !== undefined && min < 0);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatPropValue(value));
  const cancelledRef = React.useRef(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatPropValue(value));
    }
  }, [value, focused]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    cancelledRef.current = false;
    setFocused(true);
    setDraft(formatPropValue(value));
    onFocus?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sanitized = sanitizeNumericString(e.target.value, integer, allowNegative);
    setDraft(sanitized);

    if (sanitized === '' || /^-?\.?$/.test(sanitized)) {
      return;
    }
    const parsed = integer ? parseInt(sanitized, 10) : parseFloat(sanitized);
    if (!Number.isFinite(parsed)) return;
    const minOk = min === undefined || parsed >= min;
    const maxOk = max === undefined || parsed <= max;
    if (minOk && maxOk) {
      onValueChange(parsed);
    }
  };

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === '' || /^-?\.?$/.test(trimmed)) {
      if (allowEmpty && onClear) {
        onClear();
      } else if (emptyFallback !== undefined && emptyFallback !== value) {
        onValueChange(emptyFallback);
      } else {
        setDraft(formatPropValue(value));
      }
      return;
    }

    const parsed = integer ? parseInt(trimmed, 10) : parseFloat(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatPropValue(value));
      return;
    }

    let next = integer ? Math.trunc(parsed) : parsed;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    if (next !== value) {
      onValueChange(next);
    } else {
      setDraft(formatPropValue(next));
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(false);
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(formatPropValue(value));
    } else {
      commitDraft();
    }
    onBlur?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelledRef.current = true;
      setFocused(false);
      setDraft(formatPropValue(value));
      e.currentTarget.blur();
    }
    onKeyDown?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={allowNegative ? 'text' : integer ? 'numeric' : 'decimal'}
      value={focused ? draft : formatPropValue(value)}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
};

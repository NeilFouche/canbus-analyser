import { useId, useState, type ReactNode } from "react";

/**
 * Form fields for the Properties panel. A typed value is stored on Enter or
 * when the field loses focus, so one edit is one undo step. Escape restores
 * the stored value. Invalid input is never stored; the field says why.
 * Hints are tooltips, so the panel itself shows only labels and values.
 */

type Parsed<T> = { value: T } | { error: string };

type InputProps<T> = {
  label: string;
  value: T;
  format: (value: T) => string;
  parse: (text: string) => Parsed<T>;
  onCommit: (value: T) => void;
  hint?: string;
  unit?: string;
  placeholder?: string;
  mono?: boolean;
};

function InputField<T>({ label, value, format, parse, onCommit, hint, unit, placeholder, mono }: InputProps<T>) {
  const id = useId();
  // Text being typed, or null when the field simply shows the stored value.
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = draft === null ? null : parse(draft);
  const error = parsed && "error" in parsed ? parsed.error : null;

  function commit() {
    if (!parsed || "error" in parsed) return;
    if (parsed.value !== value) onCommit(parsed.value);
    setDraft(null);
  }

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-input">
        <input
          id={id}
          className={mono ? "mono" : undefined}
          value={draft ?? format(value)}
          placeholder={placeholder}
          spellCheck={false}
          aria-invalid={error !== null}
          title={hint}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") setDraft(null);
          }}
        />
        {unit && <span className="field-unit">{unit}</span>}
      </div>
      {error && (
        <div id={`${id}-error`} className="field-error">
          Not saved: {error}
        </div>
      )}
    </div>
  );
}

type Common = { label: string; hint?: string; placeholder?: string };

export function TextField(props: Common & { value: string; required?: boolean; onCommit: (value: string) => void }) {
  return (
    <InputField
      {...props}
      format={(value) => value}
      parse={(text) => {
        const value = text.trim();
        return props.required && !value ? { error: "enter a name" } : { value };
      }}
    />
  );
}

type NumberFieldProps = Common & {
  value: number;
  min: number;
  max: number;
  /** Smallest step, 1 for whole numbers. */
  step?: number;
  unit?: string;
  /** Extra rule: returns why the value is not allowed, or null. */
  check?: (value: number) => string | null;
  onCommit: (value: number) => void;
};

type NumberRules = Pick<NumberFieldProps, "min" | "max" | "step" | "check">;

function parseNumber(text: string, { min, max, step = 1, check }: NumberRules): Parsed<number> {
  // Accept a decimal comma as well as a point.
  const typed = text.trim() === "" ? NaN : Number(text.trim().replace(",", "."));
  const steps = Math.round(typed / step);
  const isWholeSteps = Math.abs(typed / step - steps) < 1e-6;
  if (!(typed >= min && typed <= max) || !isWholeSteps) {
    return { error: `enter ${step === 1 ? "a whole number" : `a multiple of ${step}`} from ${min} to ${max}` };
  }
  // Rounding removes floating-point noise such as 0.30000000000000004.
  const value = Number((steps * step).toFixed(3));
  const problem = check?.(value);
  return problem ? { error: problem } : { value };
}

export function NumberField({ min, max, step, check, ...props }: NumberFieldProps) {
  return <InputField {...props} format={String} parse={(text) => parseNumber(text, { min, max, step, check })} />;
}

type OptionalNumberFieldProps = Omit<NumberFieldProps, "value" | "onCommit"> & {
  value: number | null;
  onCommit: (value: number | null) => void;
};

/** Can be left empty, which stores null. The placeholder shows what applies then. */
export function OptionalNumberField({ min, max, step, check, ...props }: OptionalNumberFieldProps) {
  return (
    <InputField<number | null>
      {...props}
      format={(value) => (value === null ? "" : String(value))}
      parse={(text) => (text.trim() === "" ? { value: null } : parseNumber(text, { min, max, step, check }))}
    />
  );
}

type CobIdFieldProps = {
  value: number | null;
  defaultText: string | null;
  hint?: string;
  onCommit: (value: number | null) => void;
};

/** Hexadecimal, with or without 0x. Empty means the default COB-ID. */
export function CobIdField({ value, defaultText, hint, onCommit }: CobIdFieldProps) {
  return (
    <InputField
      label="COB-ID (hex)"
      mono
      value={value}
      placeholder={defaultText ?? "Required"}
      hint={hint}
      onCommit={onCommit}
      format={(id) => (id === null ? "" : `0x${id.toString(16).toUpperCase().padStart(3, "0")}`)}
      parse={(text) => {
        // 16# is how CODESYS writes hexadecimal.
        const digits = text.trim().replace(/^(0x|16#)/i, "");
        if (digits === "") return { value: null };
        const id = /^[0-9a-f]+$/i.test(digits) ? parseInt(digits, 16) : NaN;
        return id >= 0x001 && id <= 0x7ff ? { value: id } : { error: "enter a hex value from 0x001 to 0x7FF" };
      }}
    />
  );
}

type SelectFieldProps<T extends string | number> = {
  label: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  hint?: string;
  disabled?: boolean;
  onCommit: (value: T) => void;
};

export function SelectField<T extends string | number>(props: SelectFieldProps<T>) {
  const { label, value, options, hint, disabled, onCommit } = props;
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        title={hint}
        onChange={(event) => onCommit(options[event.target.selectedIndex].value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

type CheckboxFieldProps = { label: string; value: boolean; onCommit: (value: boolean) => void };

export function CheckboxField({ label, value, onCommit }: CheckboxFieldProps) {
  return (
    <label className="field checkbox">
      <input type="checkbox" checked={value} onChange={(event) => onCommit(event.target.checked)} />
      {label}
    </label>
  );
}

/** Information that can't be edited, kept together above the input fields. */
export function Details({ children }: { children: ReactNode }) {
  return (
    <section className="details" aria-label="Details">
      <h2>Details</h2>
      <dl>{children}</dl>
    </section>
  );
}

/** One line of Details. Left out when there is nothing to show. */
export function Detail({ label, children, mono, hint }: { label: string; children: ReactNode; mono?: boolean; hint?: string }) {
  if (!children) return null;
  return (
    <div className="detail" title={hint}>
      <dt>{label}</dt>
      <dd className={mono ? "mono" : undefined}>{children}</dd>
    </div>
  );
}

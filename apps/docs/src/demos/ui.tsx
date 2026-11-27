import type { ReactNode } from 'react';

export function DemoFrame({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`demo${className ? ` ${className}` : ''}`}>
      <header className="demo-header">
        <div>
          <p className="demo-title">{title}</p>
          {description && <p className="demo-description">{description}</p>}
        </div>
        <span className="demo-badge" title="Runs the real permission-kit engine in your browser">
          <span className="pulse" aria-hidden="true" /> Live
        </span>
      </header>
      <div className="demo-body">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  labels,
}: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  labels?: Partial<Record<T, ReactNode>>;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          className={option === value ? 'active' : ''}
          onClick={() => onChange(option)}
        >
          {labels?.[option] ?? option}
        </button>
      ))}
    </div>
  );
}

export function Verdict({ allowed, compact }: { allowed: boolean; compact?: boolean }) {
  return (
    <span className={`verdict ${allowed ? 'allowed' : 'denied'}`}>
      <span aria-hidden="true">{allowed ? '✓' : '✕'}</span>
      {compact ? null : allowed ? ' Allowed' : ' Denied'}
    </span>
  );
}

export function Reason({ reason }: { reason: string }) {
  return <code className={`reason reason-${reason}`}>{reason}</code>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
    </div>
  );
}

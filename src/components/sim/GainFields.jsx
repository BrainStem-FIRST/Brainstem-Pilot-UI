import React, { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';

export function Hint({ text }) {
  if (!text) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex text-muted-foreground hover:text-foreground"
          aria-label={text}
          onClick={e => e.preventDefault()}
        >
          <Info className="w-3 h-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-[240px] bg-card text-foreground border border-border shadow-md">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

export function GainField({ label, value, unit, hint, step = 'any', onChange }) {
  const [local, setLocal] = useState(String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setLocal(String(value));
  }, [value]);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <span className="text-[11px] text-muted-foreground font-medium">{label}</span>
        <Hint text={hint} />
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          step={step}
          value={local}
          onFocus={e => {
            focused.current = true;
            e.target.select();
          }}
          onBlur={() => {
            focused.current = false;
            setLocal(String(value));
          }}
          onChange={e => {
            setLocal(e.target.value);
            const parsed = parseFloat(e.target.value);
            if (!Number.isNaN(parsed)) onChange(parsed);
          }}
          className="w-full bg-secondary/50 border border-border rounded px-2 py-1.5 text-xs font-num text-foreground focus:outline-none focus:border-primary"
        />
        {unit ? <span className="text-[11px] text-muted-foreground shrink-0 w-10">{unit}</span> : null}
      </div>
    </div>
  );
}

export function FlagToggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="accent-primary w-3.5 h-3.5"
      />
      <span className="text-xs text-muted-foreground">{label}</span>
      <Hint text={hint} />
    </label>
  );
}

export function Readout({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="text-xs font-num text-foreground">{value}</span>
    </div>
  );
}

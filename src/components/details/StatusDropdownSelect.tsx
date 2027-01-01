import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { WatchlistStatus } from '../../types';

export interface StatusDropdownOption<T extends string = WatchlistStatus> {
  value: T;
  label: string;
}

interface StatusDropdownSelectProps<T extends string = WatchlistStatus> {
  id: string;
  ariaLabel: string;
  dataTestId?: string;
  value: T;
  options: StatusDropdownOption<T>[];
  onChange: (nextStatus: T) => void;
  className?: string;
  menuAlign?: 'left' | 'right';
}

export function StatusDropdownSelect<T extends string = WatchlistStatus>({
  id,
  ariaLabel,
  dataTestId,
  value,
  options,
  onChange,
  className = '',
  menuAlign = 'left',
}: StatusDropdownSelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeOption = options.find((opt) => opt.value === value) || options[0];

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      const currentIdx = Math.max(
        0,
        options.findIndex((opt) => opt.value === value)
      );
      const nextIdx =
        event.key === 'ArrowDown'
          ? (currentIdx + 1) % options.length
          : (currentIdx - 1 + options.length) % options.length;
      onChange(options[nextIdx].value);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={`${id}-listbox`}
        data-testid={dataTestId}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className="w-full min-h-[42px] px-3.5 py-2 rounded-[var(--radius-control)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 text-[12.5px] font-semibold text-[var(--text-primary)] flex items-center justify-between gap-2 transition-colors duration-180 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/60"
      >
        <span className="truncate">{activeOption?.label || value}</span>
        <ChevronDown
          className={`w-4 h-4 text-[var(--text-secondary)] shrink-0 transition-transform duration-180 ${
            isOpen ? 'rotate-180 text-[var(--accent-primary)]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <ul
          id={`${id}-listbox`}
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute z-40 mt-1.5 min-w-[180px] w-full rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl p-1 space-y-0.5 ${
            menuAlign === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li key={opt.value} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setIsOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`w-full min-h-[38px] px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

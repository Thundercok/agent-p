import { Check, FileEdit, ShieldAlert } from 'lucide-react';

export type RubberStampVariant = 'verified' | 'draft' | 'rejected';

interface RubberStampProps {
  variant: RubberStampVariant;
  label?: string;
  compact?: boolean;
  className?: string;
}

const DEFAULT_LABELS: Record<RubberStampVariant, string> = {
  verified: 'verified',
  draft: 'draft',
  rejected: 'rejected',
};

/**
 * Handcrafted editorial ink-pad rubber stamp for ConversationView slips.
 * Keyed on variant+label so transitions (e.g. draft -> verified) replay the
 * tactile slide-in and scale-down stamp press animation cleanly.
 */
export function RubberStamp({
  variant,
  label,
  compact = false,
  className = '',
}: RubberStampProps) {
  const displayLabel = (label?.trim() || DEFAULT_LABELS[variant]).toUpperCase();

  return (
    <span
      key={`${variant}-${displayLabel}`}
      role="status"
      aria-label={`Message status: ${displayLabel.toLowerCase()}`}
      data-testid={`rubber-stamp-${variant}`}
      data-stamp-variant={variant}
      className={`rat-rubber-stamp rat-rubber-stamp--${variant} ${
        compact ? 'rat-rubber-stamp--compact' : ''
      } ${className}`.trim()}
    >
      <span className="rat-rubber-stamp__inner">
        {variant === 'verified' ? (
          <Check className="h-2.5 w-2.5 shrink-0 stroke-[2.6]" aria-hidden="true" />
        ) : variant === 'rejected' ? (
          <ShieldAlert className="h-2.5 w-2.5 shrink-0 stroke-[2.2]" aria-hidden="true" />
        ) : (
          <FileEdit className="h-2.5 w-2.5 shrink-0 stroke-[2.1]" aria-hidden="true" />
        )}
        <span className="font-hand leading-none">{displayLabel}</span>
      </span>
    </span>
  );
}

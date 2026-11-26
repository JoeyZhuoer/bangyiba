// Adapted from csgofriberg client/src/components/MenuCard.tsx at 4ef158e (AGPL-3.0).
import type { CSSProperties, ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';

interface Props {
  title: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  color: string;
  onClick: () => void;
  disabled?: boolean;
}

export default function MenuCard({ title, subtitle, icon, color, onClick, disabled }: Props) {
  return (
    <button
      type="button"
      className="menu-card"
      style={{ '--menu-color': color, textAlign: 'start' } as CSSProperties}
      disabled={disabled}
      onClick={onClick}
    >
      {icon && <span className="menu-icon" aria-hidden="true">{icon}</span>}
      <span className="menu-copy">
        <span className="menu-label">{title}</span>
        {subtitle && <span className="menu-description">{subtitle}</span>}
      </span>
      <ArrowUpRight className="menu-arrow" size={18} aria-hidden="true" />
    </button>
  );
}

// Adapted from csgofriberg client/src/components/MenuCard.tsx at 4ef158e (AGPL-3.0).
import type { CSSProperties, ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';

interface Props {
  title: string;
  description: ReactNode;
  href: string;
  icon: ReactNode;
  color: string;
  tags?: readonly string[];
  meta?: ReactNode;
}

export default function MenuCard({ title, description, href, icon, color, tags, meta }: Props) {
  return (
    <a className="mode-card" href={href} style={{ '--mode-color': color } as CSSProperties}>
      <span className="mode-card-watermark" aria-hidden="true">{icon}</span>
      <span className="mode-card-top">
        <span className="mode-card-icon" aria-hidden="true">{icon}</span>
        {meta && <span className="mode-card-meta">{meta}</span>}
      </span>
      <span className="mode-card-title">{title}</span>
      <span className="mode-card-desc">{description}</span>
      <span className="mode-card-foot">
        {tags && <span className="mode-card-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</span>}
        <ArrowRight className="mode-card-arrow" size={20} aria-hidden="true" />
      </span>
    </a>
  );
}

// Adapted from csgofriberg client/src/components/MenuCard.tsx at 4ef158e (AGPL-3.0).
import type { CSSProperties, ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';

interface Props {
  title: string;
  href: string;
  icon: ReactNode;
  color: string;
  /** 半透明的角色立绘，铺在卡片背景右侧。 */
  art?: string | null;
}

export default function MenuCard({ title, href, icon, color, art }: Props) {
  return (
    <a className="mode-card" href={href} style={{ '--mode-color': color } as CSSProperties}>
      {art && <img key={art} className="mode-card-art" src={art} alt="" aria-hidden="true" decoding="async" />}
      <span className="mode-card-icon" aria-hidden="true">{icon}</span>
      <span className="mode-card-foot">
        <span className="mode-card-title">{title}</span>
        <ArrowRight className="mode-card-arrow" size={22} aria-hidden="true" />
      </span>
    </a>
  );
}

// Adapted from csgofriberg client/src/components/Page.tsx at 4ef158e (AGPL-3.0).
import { type ReactNode, useEffect, useRef } from 'react';
import { Home } from 'lucide-react';

interface Props {
  title: string;
  className?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  statusBar?: ReactNode;
  children?: ReactNode;
  dock?: ReactNode;
  nav?: ReactNode;
  showHome?: boolean;
}

export default function Page({
  title,
  className,
  icon,
  actions,
  statusBar,
  children,
  dock,
  nav,
  showHome = true,
}: Props) {
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = title === '邦一把' ? title : `${title} · 邦一把`;
  }, [title]);

  return (
    <div className={`page${className ? ` ${className}` : ''}`}>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        main.current?.focus();
      }}>
        跳转到主要内容
      </a>
      <div className="header-bar">
        <span className="title">
          {icon}
          {title}
        </span>
        <span className="btns">
          {actions}
          {nav}
          {showHome && (
            <a href="#home" className="btn btn-ghost btn-sm" aria-label="首页">
              <Home size={15} aria-hidden="true" />
              <span className="btn-text">首页</span>
            </a>
          )}
        </span>
      </div>
      {statusBar && <div className="status-bar">{statusBar}</div>}
      <main className="page-scroll" id="main-content" ref={main} tabIndex={-1}>
        {children}
      </main>
      {dock && <div className="input-dock">{dock}</div>}
    </div>
  );
}

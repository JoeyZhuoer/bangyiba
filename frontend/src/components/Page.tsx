// Adapted from csgofriberg client/src/components/Page.tsx at 4ef158e (AGPL-3.0).
import { type ReactNode, useEffect, useRef } from 'react';
import { BrandMark } from '../BandArtwork';

interface Props {
  title: string;
  className?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  statusBar?: ReactNode;
  children?: ReactNode;
  dock?: ReactNode;
  nav?: ReactNode;
  /** 首页自己渲染大标题，顶部栏只显示品牌。 */
  isHome?: boolean;
}

export default function Page({ title, className, icon, actions, statusBar, children, dock, nav, isHome = false }: Props) {
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = isHome ? '邦一把' : `${title} · 邦一把`;
  }, [title, isHome]);

  const brand = <><BrandMark /><span className="app-brand-text">邦一把</span></>;

  return (
    <div className={`page${className ? ` ${className}` : ''}`}>
      <a className="skip-link" href="#main-content" onClick={event => {
        event.preventDefault();
        main.current?.focus();
      }}>
        跳转到主要内容
      </a>
      <header className="app-header">
        <div className="app-header-start">
          {isHome ? <span className="app-brand">{brand}</span>
            : <a className="app-brand" href="#home" aria-label="邦一把首页" title="返回首页">{brand}</a>}
          {!isHome && <>
            <span className="app-header-divider" aria-hidden="true" />
            <h1 className="app-title">{icon}<span>{title}</span></h1>
          </>}
        </div>
        <div className="app-header-actions">
          {actions}
          {nav}
        </div>
      </header>
      {statusBar && <div className="status-bar"><div className="status-bar-inner">{statusBar}</div></div>}
      <main className="page-scroll" id="main-content" ref={main} tabIndex={-1}>
        {children}
      </main>
      {dock && <div className="page-dock"><div className="page-dock-inner">{dock}</div></div>}
    </div>
  );
}

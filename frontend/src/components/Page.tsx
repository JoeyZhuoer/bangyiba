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
  /** 软键盘弹出：收起顶部栏与状态栏，把 dockStatus 显示在输入框上方，并滚到最新内容。 */
  keyboard?: boolean;
  dockStatus?: ReactNode;
}

export default function Page({ title, className, icon, actions, statusBar, children, dock, nav, isHome = false, keyboard = false, dockStatus }: Props) {
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = isHome ? '邦一把' : `${title} · 邦一把`;
  }, [title, isHome]);

  useEffect(() => {
    if (!keyboard) return;
    // 等键盘动画和可视区缩小完成后，把最新一行猜测滚到输入框上方。
    const timer = window.setTimeout(() => {
      const scroller = main.current;
      if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [keyboard]);

  const brand = <><BrandMark /><span className="app-brand-text">邦一把</span></>;

  return (
    <div className={`page${className ? ` ${className}` : ''}${keyboard ? ' keyboard-active' : ''}`}>
      <a className="skip-link" href="#main-content" onClick={event => {
        event.preventDefault();
        main.current?.focus();
      }}>
        跳转到主要内容
      </a>
      <header className="app-header">
        <div className="app-header-start">
          {isHome ? <span className="app-brand">{brand}</span>
            : <a className="app-brand" href="#home" aria-label="邦一把首页" data-tip="返回首页">{brand}</a>}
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
      {dock && <div className="page-dock"><div className="page-dock-inner">
        {dockStatus && <div className="dock-status" aria-hidden={!keyboard}>{dockStatus}</div>}
        {dock}
      </div></div>}
    </div>
  );
}

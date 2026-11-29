import { Check, Globe2, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { LANGUAGES, useI18n, type Language, type Messages } from '../i18n';

const messages: Messages = { '语言': ['言語', 'Language'] };
const languages = Object.keys(LANGUAGES) as Language[];

export default function LanguageMenu() {
  const { t, language, setLanguage } = useI18n(messages);
  const picker = useRef<HTMLDialogElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const headingId = useId();

  return <>
    <button type="button" className="btn btn-ghost btn-sm language-toggle"
      aria-label={t('语言')} aria-haspopup="dialog" onClick={() => {
        picker.current?.showModal();
        selected.current?.focus({ preventScroll: true });
      }}>
      <Globe2 size={16} aria-hidden="true" />
      <span className="btn-text" lang={language}>{LANGUAGES[language]}</span>
    </button>
    <dialog ref={picker} className="dialog language-dialog" aria-labelledby={headingId}
      onClick={event => { if (event.target === event.currentTarget) picker.current?.close(); }}>
      <header className="dialog-header">
        <h2 id={headingId}>{t('语言')}</h2>
        <form method="dialog">
          <button type="submit" className="btn btn-ghost btn-sm btn-icon" aria-label={t('关闭')}><X size={18} aria-hidden="true" /></button>
        </form>
      </header>
      <div className="dialog-body">
        {languages.map(option => <button type="button" className="theme-option" key={option}
          aria-pressed={language === option} ref={language === option ? selected : undefined}
          onClick={() => { setLanguage(option); picker.current?.close(); }}>
          <span lang={option}>{LANGUAGES[option]}</span>
          {language === option && <Check size={16} aria-hidden="true" />}
        </button>)}
      </div>
    </dialog>
  </>;
}

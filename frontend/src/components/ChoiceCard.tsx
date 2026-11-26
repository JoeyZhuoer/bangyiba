// Selection card layout adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Check } from 'lucide-react';
import { type CSSProperties, type ReactNode, useId } from 'react';

interface Props {
  type: 'checkbox' | 'radio';
  name: string;
  value: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  meta?: ReactNode;
  media?: ReactNode;
  extra?: ReactNode;
  disabled?: boolean;
  size?: 'md' | 'sm';
  /** row：图标在左的横条；tile：标志在上的方块，用于乐队和曲池。 */
  layout?: 'row' | 'tile';
  style?: CSSProperties;
}

/** 选择卡：内部是真实的复选框或单选框，键盘、读屏和表单语义都由原生控件提供。 */
export default function ChoiceCard({ type, name, value, checked, onChange, title, meta, media, extra, disabled, size = 'md', layout = 'row', style }: Props) {
  const id = useId();
  return (
    <label className="choice" data-size={size} data-type={type} data-layout={layout} style={style}>
      <input className="choice-input" type={type} name={name} value={value} checked={checked} disabled={disabled}
        aria-labelledby={id + '-title'} aria-describedby={meta ? id + '-meta' : undefined}
        onChange={event => onChange(event.target.checked)} />
      {media && <span className="choice-media" aria-hidden="true">{media}</span>}
      <span className="choice-body">
        <span className="choice-title" id={id + '-title'}>{title}</span>
        {(meta || extra) && <span className="choice-meta"><span id={id + '-meta'}>{meta}</span>{extra}</span>}
      </span>
      <span className="choice-mark" aria-hidden="true"><Check size={14} strokeWidth={3} /></span>
    </label>
  );
}

// From csgofriberg client/src/components/ModalPortal.tsx at 4ef158e (AGPL-3.0).
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export default function ModalPortal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

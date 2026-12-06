import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function ScrollFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = frame.current;
    const content = root?.querySelector<HTMLElement>('.inspector');
    if (!root || !content) return;
    const update = () => {
      root.dataset.scrollMore = String(content.clientHeight > 0 &&
        content.scrollHeight - content.scrollTop - content.clientHeight > 2);
    };
    const resize = new ResizeObserver(update);
    resize.observe(content);
    const changes = new MutationObserver(update);
    changes.observe(content, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['open', 'hidden'],
    });
    content.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      resize.disconnect();
      changes.disconnect();
      content.removeEventListener('scroll', update);
    };
  }, []);
  return <div ref={frame} className="inspector-frame">{children}</div>;
}

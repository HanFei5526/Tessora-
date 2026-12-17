import { useCallback, useEffect, useState } from 'react';

export type ProductPage = 'home' | 'projects' | 'assets' | 'materials' | 'renders' | 'studio';

function readPage(): ProductPage {
  const page = window.location.hash.slice(1);
  return ['home', 'projects', 'assets', 'materials', 'renders', 'studio'].includes(page)
    ? page as ProductPage : 'home';
}

export function useProductNavigation() {
  const [page, setPage] = useState<ProductPage>(readPage);
  useEffect(() => {
    if (window.location.hash.slice(1) !== readPage()) {
      window.history.replaceState(null, '', '#home');
    }
    const restore = () => setPage(readPage());
    window.addEventListener('hashchange', restore);
    return () => window.removeEventListener('hashchange', restore);
  }, []);
  const navigate = useCallback((next: ProductPage) => {
    if (window.location.hash !== '#' + next) window.location.hash = next;
    setPage(next);
  }, []);
  return [page, navigate] as const;
}

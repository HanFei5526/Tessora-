const paths: Readonly<Record<string, string>> = {
  select: 'M5 3.5 19 12l-7 1.5-3.5 6.8L5 3.5Z',
  pan: 'M8 12V6.5a1.5 1.5 0 0 1 3 0V11 5a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v5-2a1.5 1.5 0 0 1 3 0v5a6 6 0 0 1-6 6h-1.3a5 5 0 0 1-3.9-1.9l-4.1-5a1.6 1.6 0 0 1 2.4-2L8 13',
  wall: 'M4 20V4h16M8 20V8h12',
  door: 'M5 20V4h14v16M9 20V8l10-4M15 13h1',
  column: 'M5 5h14v14H5zM5 11l6-6m-6 13L18 5m-5 14 6-6',
  rectangle: 'M4 4h16v16H4z',
  polygon: 'M4 18V9l7-5h9v14z',
  exclude: 'M5 5h14v14H5zM8 8l8 8M16 8l-8 8',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  undo: 'm8 5-4 4 4 4M4 9h9a5 5 0 0 1 0 10h-2',
  redo: 'm16 5 4 4-4 4m4-4h-9a5 5 0 0 0 0 10h2',
  plus: 'M12 5v14M5 12h14',
  settings: 'M4 7h16M4 17h16M8 4v6M16 14v6',
  arrow: 'M12 19V5M6 11l6-6 6 6',
};
export function StudioIcon({ name }: { readonly name: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths.settings} /></svg>;
}

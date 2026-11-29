const paths: Readonly<Record<string, string>> = {
  select: 'M5 3l14 9-7 1-3 7z',
  pan: 'M8 12V7a2 2 0 014 0v4-5a2 2 0 014 0v6-3a2 2 0 014 0v6c0 4-3 6-7 6h-1c-2 0-3-1-4-3l-4-5a2 2 0 013-2l2 2',
  wall: 'M4 20V4h16M8 20V8h12',
  door: 'M5 20V4h14v16M9 20V8l10-4M15 13h1',
  rectangle: 'M4 4h16v16H4z',
  polygon: 'M4 18V9l7-5h9v14z',
  exclude: 'M5 5h14v14H5zM8 8l8 8M16 8l-8 8',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  undo: 'M8 4L3 9l5 5M3 9h10a6 6 0 010 12',
  redo: 'M16 4l5 5-5 5M21 9H11a6 6 0 000 12',
  plus: 'M12 5v14M5 12h14',
  settings: 'M4 7h16M4 17h16M8 4v6M16 14v6',
  arrow: 'M12 19V5M6 11l6-6 6 6',
};
export function StudioIcon({ name }: { readonly name: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths.settings} /></svg>;
}

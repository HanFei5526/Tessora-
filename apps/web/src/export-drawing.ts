// Only authored paper paths enter the SVG. No editor DOM, image URLs or project metadata.
export function exportDrawing() {
  const source = document.querySelector<SVGSVGElement>('svg.plan.paper');
  const sheet = source?.querySelector<SVGGElement>('.paper-lines');
  if (!source || !sheet || sheet.hasAttribute('data-invalid')) return false;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const style = document.createElementNS(ns, 'style');
  style.textContent =
    'svg{background:white;font-family:sans-serif}path,rect,circle,line,text{vector-effect:non-scaling-stroke;stroke-width:.16mm}.cut,.element{fill:#5e6268;stroke:#4a4e54;stroke-width:.32mm}.room{fill:#ffffff;stroke:none}.furnish *,.plan-fixtures *{stroke-width:.16mm}.dim-arrow{fill:#3d424a;stroke:none}text{fill:#1f2329;stroke:white;stroke-width:.65mm;paint-order:stroke}.room-label-name{font-weight:600}';
  svg.append(style);
  const boxes = [sheet.getBBox()];
  for (const path of Array.from(source.querySelectorAll<SVGPathElement>('path.room,path.element'))) {
    const node = document.createElementNS(ns, 'path');
    node.setAttribute('class', path.classList.contains('room') ? 'room' : 'element');
    node.setAttribute('fill-rule', 'evenodd');
    node.setAttribute('d', path.getAttribute('d')!);
    svg.append(node);
    boxes.push(path.getBBox());
  }
  svg.append(sheet.cloneNode(true));
  const scale = 50;
  const x = Math.min(...boxes.map((b) => b.x)) - 400,
    y = Math.min(...boxes.map((b) => b.y)) - 400;
  const width = Math.max(...boxes.map((b) => b.x + b.width)) - x + 400,
    height = Math.max(...boxes.map((b) => b.y + b.height)) - y + 400;
  svg.setAttribute('viewBox', [x, y, width, height].join(' '));
  svg.setAttribute('width', width / scale + 'mm');
  svg.setAttribute('height', height / scale + 'mm');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
  );
  a.download = 'Tessora-1-50.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return true;
}

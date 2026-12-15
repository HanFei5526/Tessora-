import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { writeFileSync, mkdirSync } from 'node:fs';
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
const folder = 'apps/web/public/studio/';
mkdirSync(folder, { recursive: true });
const catalog = [];
for (const [id, name, w, d, h] of [
  ['sofa', '沙发', 2240, 920, 835],
  ['club', '休闲椅', 850, 850, 800],
  ['coffee', '茶几', 1100, 580, 390],
  ['table', '餐桌', 1580, 850, 750],
  ['chair', '餐椅', 480, 530, 825],
  ['bed', '双人床', 1840, 2150, 1050],
  ['night', '床头柜', 490, 420, 510],
  ['case', '衣柜', 1600, 600, 2300],
  ['desk', '书桌', 1350, 630, 750],
  ['lamp', '落地灯', 460, 460, 1590],
]) {
  const root = new T.Group();
  root.scale.setScalar(0.001);
  const slots = ['frame', 'upholstery', 'cushion', 'trim'].map((name, i) =>
    Object.assign(new T.MeshStandardMaterial({ color: [0xa69c8c, 0xcac5b4, 0xeae6da, 0x777777][i] }), {
      name,
    }),
  );
  function mesh(g, x, y, z, i = 0) {
    const m = new T.Mesh(g, slots[i]);
    m.position.set(x, y, z);
    root.add(m);
    return m;
  }
  function pad(x, y, z, a, b, c, r = 12, i = 0) {
    return mesh(new RoundedBoxGeometry(a, b, c, 3, r), x, y, z, i);
  }
  function feet(height, r = 24) {
    for (const x of [-1, 1])
      for (const z of [-1, 1]) {
        const leg = mesh(
          new T.CylinderGeometry(r, r * 0.63, height, 24),
          x * (w / 2 - 62),
          height / 2,
          z * (d / 2 - 62),
        );
        leg.rotation.z = x * 0.055;
        leg.rotation.x = -z * 0.055;
      }
  }
  if (['sofa', 'club'].includes(id)) {
    feet(125, 34);
    pad(0, 180, 0, w, 150, d, 65, 1);
    pad(0, 458, -d / 2 + 90, w, 535, 180, 75, 1);
    for (const i of [-1, 1]) pad(i * (w / 2 - 82), 395, 48, 164, 406, d - 100, 76, 1);
    const n = id === 'club' ? 1 : 3,
      a = (w - 334) / n;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * a;
      pad(x, 337, 90, a - 5, 180, d - 180, 80, 2);
      pad(x, (h + 410) / 2, -d / 2 + 255, a - 5, h - 410, 196, 88, 2).rotation.x = -0.16;
    }
  } else if (id === 'chair') {
    feet(425, 21);
    pad(0, 420, 25, w, 74, d - 50, 36, 1);
    for (const i of [-1, 1]) pad(i * 195, 590, -204, 35, 380, 35).rotation.x = -0.14;
    const curve = new T.CatmullRomCurve3(
      Array.from({ length: 17 }, (_, i) => new T.Vector3((i - 8) * 27, 765, -235 + 1.6 * (i - 8) ** 2)),
    );
    mesh(new T.TubeGeometry(curve, 48, 31, 24), 0, 0, 0, 1).scale.y = 1.035;
  } else if (id === 'bed') {
    feet(120, 40);
    pad(0, 203, 0, w, 232, d, 54, 1);
    pad(0, 570, -d / 2 + 76, w, 960, 152, 69, 1);
    pad(0, 417, 70, w - 58, 245, d - 165, 68, 2);
    pad(0, 538, 372, w - 12, 138, 1404, 64, 1);
    pad(0, 608, -206, w - 15, 76, 258, 37, 2);
    for (const i of [-1, 1]) pad(i * 431, 586, -647, 790, 196, 450, 96, 2).rotation.x = 0.15;
  } else if (id === 'lamp') {
    const profile = [
      [0, 0],
      [164, 0],
      [164, 12],
      [153, 24],
      [32, 28],
      [14, 54],
      [11, 55],
      [11, 1340],
      [0, 1340],
    ];
    mesh(
      new T.LatheGeometry(
        profile.map((a) => new T.Vector2(...a)),
        64,
      ),
      0,
      0,
      0,
      3,
    );
    mesh(new T.CylinderGeometry(153, 230, 340, 64, 1, true), 0, h - 170, 0, 1).material.side = T.DoubleSide;
    mesh(new T.SphereGeometry(72, 40, 24), 0, 1340, 0, 2);
  } else if (['night', 'case'].includes(id)) {
    const n = id === 'case' ? 4 : 1,
      k = n === 1 ? 2 : 1;
    pad(0, 38, 0, w - 60, 76, d - 64);
    pad(0, h / 2 + 35, -15, w, h - 70, d - 30);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < k; j++) {
        const x = ((i - (n - 1) / 2) * w) / n,
          b = (h - 82) / k;
        pad(x, 74 + b * (j + 0.5), d / 2 - 15, w / n - 5, b - 5, 30, 6, 1);
        pad(x, 74 + b * (j + 0.5), d / 2 + 10, 100, 12, 24, 5, 3);
      }
  } else {
    feet(h - 38, id === 'coffee' ? 34 : 29);
    pad(0, h - 21, 0, w, 42, d, 20, 1);
    pad(0, h - 58, 0, w - 118, 40, d - 118, 16);
    if (id === 'desk') pad(-306, 640, 0, 584, 120, d - 152, 12, 2);
  }
  const box = new T.Box3().setFromObject(root),
    v = box.getSize(new T.Vector3()),
    c = box.getCenter(new T.Vector3());
  root.position.set(-c.x, -box.min.y, -c.z);
  const data = await new GLTFExporter().parseAsync(root, { binary: true });
  writeFileSync(folder + id + '.glb', new Uint8Array(data));
  catalog.push({ id, name, w: v.x * 1000, d: v.z * 1000, h: v.y * 1000 });
}
writeFileSync('apps/web/src/catalog.ts', 'export const catalog=' + JSON.stringify(catalog, null, 2) + '\n');

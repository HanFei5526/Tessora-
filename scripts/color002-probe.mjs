import { createServer } from 'vite';
import fs from 'node:fs';
const vite = await createServer({
  server: { middlewareMode: true, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { recognizeWallRooms } = await vite.ssrLoadModule('/core/spatial/src/hybrid.ts');
  const { parseProjectFile } = await vite.ssrLoadModule('/apps/web/src/project-file.ts');
  const { recommend } = await vite.ssrLoadModule('/apps/web/src/composition.ts');
  const { valid } = await vite.ssrLoadModule('/apps/web/src/lens.ts');
  const dir = 'evidence/color002/';
  fs.mkdirSync(dir, { recursive: true });
  const home = parseProjectFile(JSON.parse(fs.readFileSync('evidence/home.tessora.json')));
  const report = [];
  function probe(file) {
    const { plan: p, details = {}, scene } = file.draft;
    const result = recommend(p, scene?.items ?? [], details);
    for (const r of p.rooms) {
      const c = result.get(r.id)[0];
      if (!c || !valid(c.lens, p, scene?.items ?? [], details) || c.lens.pitch !== 0)
        throw Error(r.name + ' has no valid main');
      report.push({ name: r.name, ...c });
    }
  }
  probe(home);
  let n = 0;
  const id = () => String(++n);
  const origin = JSON.parse(fs.readFileSync('tests/fixtures/COLOR-001.tessora.json'));
  for (const [key, name, points, assets] of [
    [
      'ell',
      'L 形起居室',
      [
        [0, 0],
        [6500, 0],
        [6500, 3100],
        [4000, 3100],
        [4000, 5400],
        [0, 5400],
      ],
      [
        ['sofa', 2000, 4600],
        ['coffee', 2000, 3350],
      ],
    ],
    [
      'angled',
      '斜墙书房',
      [
        [0, 0],
        [4500, 0],
        [4500, 2400],
        [2900, 4000],
        [0, 4000],
      ],
      [
        ['desk', 1600, 3410],
        ['chair', 1600, 2660, 180],
      ],
    ],
    [
      'rotated',
      '旋转卧室',
      [
        [0, 0],
        [3600, 2700],
        [1500, 5500],
        [-2100, 2800],
      ],
      [['bed', 420, 3190, 36]],
    ],
    [
      'corridor',
      '狭长走廊',
      [
        [0, 0],
        [6800, 0],
        [6800, 1440],
        [0, 1440],
      ],
      [],
    ],
    [
      'dense',
      '紧凑卧室',
      [
        [0, 0],
        [3300, 0],
        [3300, 3300],
        [0, 3300],
      ],
      [
        ['bed', 1650, 2090],
        ['night', 435, 2800],
        ['night', 2850, 2800],
        ['desk', 1150, 445, 180],
        ['lamp', 2840, 550],
      ],
    ],
  ]) {
    const file = structuredClone(origin),
      d = file.draft;
    d.plan = recognizeWallRooms(
      {
        ...d.plan,
        id: key,
        rooms: [],
        openings: [],
        windows: [],
        elements: [],
        connections: [],
        walls: points.map((a, i) => ({
          id: id(),
          axis: [a, points[(i + 1) % points.length]],
          thickness: 180,
        })),
      },
      id(),
      id,
    );
    if (d.plan.rooms.length !== 1) throw Error(name);
    d.plan.rooms[0].name = name;
    d.scene.items = assets.map(([asset, x, y, angle = 0]) => ({ asset, id: id(), x, y, angle, scale: 1 }));
    d.scene.lens.room = d.plan.rooms[0].id;
    probe(parseProjectFile(file));
    fs.writeFileSync(dir + key + '.tessora.json', JSON.stringify(file, null, 2));
  }
  console.table(
    report.map(({ name, lens, front, sides, visible, blocked, axis }) => ({
      name,
      x: lens.x,
      y: lens.y,
      yaw: (lens.yaw * 180) / Math.PI,
      fov: lens.fov,
      front,
      sides,
      visible,
      blocked,
      axis,
    })),
  );
  fs.writeFileSync(dir + 'composition.json', JSON.stringify(report, null, 2));
} finally {
  await vite.close();
}

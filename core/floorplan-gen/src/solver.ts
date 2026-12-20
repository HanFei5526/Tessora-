import type { ArchetypeRoom, AxiomMatchPlan, FloorPlanProposal, PlanArchetype, Polygon, RoomBudgetKey, RoomRole, WingBox } from '@tessora/contracts';

export const exteriorMm = 200;
export const partitionMm = 120;
const labels: Record<string, [RoomRole, string]> = {
  L: ['living', '客餐厅'],
  M: ['dining', '餐厅'],
  K: ['kitchen', '厨房'],
  H: ['hall', '玄关'],
  G: ['hall', '走廊'],
  I: ['hall', '西走廊'],
  J: ['hall', '东走廊'],
  A: ['bedroom', '主卧'],
  B: ['bedroom', '次卧'],
  C: ['bedroom', '卧室三'],
  F: ['bedroom', '卧室四'],
  W: ['study', '工作室'],
  S: ['bathroom', '客卫'],
  D: ['bathroom', '主卫'],
  T: ['bathroom', '东套卫'],
  R: ['utility', '衣帽间'],
  P: ['utility', '家政间'],
  N: ['study', '阅读室'],
};

// Use the audited net rooms as the reference, including each flexible room's
// actual use. Living, dining and entry form one open public hall (and merge
// with kitchen in open-kitchen mode) partitioned by furniture, not interior walls.
export function budgetFit(plan: FloorPlanProposal) {
  const targets = plan.axiomPlan.program.designReasoning?.roomBudgetsM2;
  const bias: Record<string, number> = {};
  let error = 0;
  if (targets) for (const room of plan.metrics.rooms) {
    const { id, role, areaM2 } = room;
    if (role === 'hall' || role === 'utility') continue;
    const key: RoomBudgetKey = role === 'bedroom' ? (id === 'A' ? 'master' : 'secondaryBedroom') : role;
    const openKitchen = id === 'L' && plan.axiomPlan.constraints.kitchen === 'open';
    let target: number | undefined;
    let reference = areaM2;
    if (id === 'L') {
      const hasLiving = targets.living !== undefined;
      const hasDining = targets.dining !== undefined;
      const hasKitchen = openKitchen && targets.kitchen !== undefined;
      if (!hasLiving && !hasDining && !hasKitchen) continue;
      target = (targets.living ?? 0) + (targets.dining ?? 0) + (hasKitchen ? targets.kitchen! : 0);
      const full = hasLiving && hasDining && (!openKitchen || hasKitchen);
      if (!full) {
        const share =
          (hasLiving ? 0.5 : 0) + (hasDining ? 0.35 : 0) + (hasKitchen ? 0.15 : 0);
        reference = areaM2 * Math.max(0.2, share);
      }
    } else {
      target = targets[key];
      if (!target) continue;
    }
    error += Math.abs(reference - target) / target;
    bias[id] = Math.max(-0.09, Math.min(0.12, 0.55 * (target / reference - 1)));
    if (id === 'L') {
      bias.M = bias.L;
      if (openKitchen) bias.K = bias.L;
    }
  }
  return { bias, error };
}

// Local spans follow the same similarity factor until a room hits its own
// furniture or circulation limit. Entry, dining and living form one open
// public space divided by furniture; dedicated corridors connect all private
// bedrooms, bathrooms and studies via open portal archways.
export function sizeWings(
  seed: PlanArchetype,
  match: Pick<AxiomMatchPlan, 'constraints' | 'program'>,
  scale: number,
  dayScale = scale,
  bias: Readonly<Record<string, number>> = {},
) {
  const { program: p, constraints: c } = match;
  const { areaM2: area, bedrooms, bathrooms } = p;
  const small = seed.id === 'apt-compact-home';
  const flat = seed.id === 'apt-balanced-through';
  const u = seed.id === 'detached-u-courtyard';
  const l = seed.id === 'detached-l-garden';
  const compactVilla = seed.id === 'detached-compact-villa';
  const rooms: ArchetypeRoom[] = [];
  const gardens: Polygon[] = [];
  const openings: PlanArchetype['openings'][number][] = [{ id: 'door-L', between: ['L', null], anchor: 'center' }];
  const factor = (id: string, weight = 1) => 1 + weight * (bias[id] ?? 0);
  const snap = (n: number) => Math.round(n / seed.moduleMm) * seed.moduleMm;
  const span = (base: number, low: number, high: number) => Math.max(low, Math.min(high, snap(base * scale)));
  const daySpan = (base: number, low: number, high: number) =>
    Math.max(low, Math.min(high, snap(base * dayScale)));
  const avoidSliver = (value: number, target: number, minVal = -Infinity) =>
    value !== target && Math.abs(value - target) < 300 && target >= minVal ? target : value;
  const addDoor = (from: string, to: string, portal = false) => {
    openings.push({ id: (portal ? 'portal-' : 'door-') + from + to, between: [from, to], anchor: 'center' });
  };
  const add = (id: string, boxes: WingBox | readonly WingBox[], from?: string, portal = false) => {
    let [role, name] = labels[id];
    if (id === 'L' && c.kitchen === 'open') name = '客餐厨厅';
    if (id === 'D' && bathrooms === 1) [role, name] = labels.R;
    if (id === 'B' && c.splitSuites) name = '长辈房';
    if (['A', 'B', 'C', 'F'].indexOf(id) >= bedrooms) [role, name] = ['study', c.study ? '工作室' : '书房'];
    const list: WingBox[] = Array.isArray(boxes[0]) ? [...(boxes as readonly WingBox[])] : [boxes as WingBox];
    rooms.push({ id, role, name, boxes: list });
    if (from) addDoor(from, id, portal);
  };

  const corrW = c.accessible ? 1650 : 1400;
  const door = c.accessible ? 1950 : 1850;
  const doorSlack = door + 50;
  const extra = c.study && bedrooms === seed.bedroomRange[1];
  const library = !extra && (u ? area >= 185 : l ? area >= 180 : false);
  const hasStudio = extra || library;
  const studioId = extra ? 'W' : 'N';

  if (small) {
    // Compact through apartment (50–85 m², 1–2 beds, 1 bath, N/S windows only).
    // East through bay = open Entry + Dining + Living (+ Kitchen if open); West = private Corridor G + A + S (+ B).
    const second = bedrooms === 2 || c.study || area >= 72;
    const need4000 = area >= 85;
    const bathW = span(1950 * factor('S'), c.accessible ? 1850 : 1750, 2300);
    const west = Math.max(bathW + (area < 55 ? door : doorSlack), span(3900, 3650, bathW + 2150));
    const master = span(4000 * factor('A'), need4000 ? 4200 : 3800, 4800);
    const bathH = Math.max(c.accessible ? 2150 : 2050, span(2250 * factor('S'), 2050, 2550));
    const mid = master + bathH;
    const entryW = span(1650, c.accessible ? 1650 : 1550, 1900);
    const kitW = daySpan(2650 * factor('K'), area < 58 ? 2050 : 2300, 3450);
    const pubW = Math.max(entryW + kitW, daySpan(4250 * factor('L'), need4000 ? 4200 : 3650, 5200));
    const east = west + pubW;
    const hallD = daySpan(7150 * factor('L'), need4000 ? 7400 : area < 60 ? 5900 : 6650, 9100);
    const kitD = daySpan(2250 * factor('K'), area < 58 ? 1550 : 2000, 2900);
    const top = hallD + kitD;
    const mainBox: WingBox = [west, 0, east, hallD];
    const entryBox: WingBox = [west, hallD, west + entryW, top];
    const kitBox: WingBox = [west + entryW, hallD, east, top];

    if (c.kitchen === 'open') {
      add('L', [mainBox, entryBox, kitBox]);
    } else {
      add('L', [mainBox, entryBox]);
      add('K', kitBox, 'L');
    }
    add('A', [0, 0, west, master], 'G');
    add('S', [0, master, bathW, mid], 'G');
    add('G', [bathW, master, west, mid], 'L', true);
    if (second) {
      const minBedD = bedrooms === 2 ? 3200 : 2800;
      const bedD = span(3250 * factor('B'), minBedD, 4100);
      const bTop = avoidSliver(mid + bedD, top, mid + minBedD);
      add('B', [0, mid, west, bTop], 'G');
    }
  } else if (flat) {
    // Balanced through apartment (82–145 m², 2–3 beds, 1–2 baths, N/S windows only, 3 south bays).
    // East through bay = open Entry + Dining + Living (+ Kitchen if open); West = private Corridor G + A + B + C + D + S.
    const tight = area < 88;
    const bathW = span(2150 * factor('D'), 2100, 2450);
    const west = Math.max(bathW + doorSlack, span(4150, 4000, bathW + 2150));
    const master = span(4150 * factor('A'), area >= 90 ? 4050 : 3650, 4850);
    const guestW = span(2100 * factor('S'), doorSlack, 2400);
    const bedBW = Math.max(guestW + 1350, span(3600 * factor('B'), 3200, 4200));
    const studyW = extra ? span(3200 * factor('W'), 3100, 3900) : 0;
    const pubX = west + bedBW + studyW;
    const entryW = span(1750, c.accessible ? 1700 : 1600, 2000);
    const kitW = daySpan(2950 * factor('K'), tight ? 2200 : 2550, 3950);
    const pubW = Math.max(entryW + kitW, daySpan(4650 * factor('L'), area < 85 ? 3900 : 4250, 5800));
    const east = pubX + pubW;
    const bathH = Math.max(doorSlack, span(2350 * factor('D'), 2350, 2600));
    const mid = master + bathH;
    const corrTop = master + corrW;
    const hallD = Math.max(corrTop + 300, daySpan(7500 * factor('L'), area < 85 ? 6100 : 7200, 9400));
    const kitD = daySpan(2350 * factor('K'), tight ? 1650 : 2100, 3050);
    const top = hallD + kitD;
    const bedCD = span(3300 * factor('C'), bedrooms < 3 ? 2800 : 3200, 4100);
    const mainBox: WingBox = [pubX, 0, east, hallD];
    const entryBox: WingBox = [pubX, hallD, pubX + entryW, top];
    const kitBox: WingBox = [pubX + entryW, hallD, east, top];

    if (c.kitchen === 'open') {
      add('L', [mainBox, entryBox, kitBox]);
    } else {
      add('L', [mainBox, entryBox]);
      add('K', kitBox, 'L');
    }
    add('A', [0, 0, west, master], 'G');
    add('B', [west, 0, west + bedBW, master], 'G');
    if (extra) add('W', [west + bedBW, 0, pubX, master], 'G');
    add('D', [0, master, bathW, mid], bathrooms > 1 ? 'A' : 'G');
    add('G', [
      [bathW, master, west, Math.max(mid, corrTop)],
      [west, master, pubX, corrTop],
    ], 'L', true);
    const guestMinD = tight ? (c.accessible ? 1800 : 1750) : 2150;
    const guestTop = avoidSliver(corrTop + span(2250 * factor('S'), guestMinD, 2650), top, corrTop + guestMinD);
    add('S', [west, corrTop, west + guestW, guestTop], 'G');
    const needC = bedrooms === 3 || c.study || area >= 105;
    if (needC) {
      const cBot = Math.max(mid, corrTop);
      const minCD = bedrooms < 3 ? 2800 : 3200;
      const cTop = avoidSliver(cBot + bedCD, guestTop, cBot + minCD);
      add('C', [0, cBot, west, cTop], 'G');
    }
  } else if (compactVilla) {
    // Compact detached villa (85–145 m², 2–3 beds, 1–2 baths).
    // South-East = ONE open sunny Living-Dining-Entry hall (no walls/doors between them);
    // West/North = dedicated private Corridor(s) via open portal archways.
    const tight = area < 92;
    const bathW = span(2150 * factor('D'), tight ? 2050 : 2150, 2550);
    const west = Math.max(bathW + (tight ? door : doorSlack), Math.min(bathW + 2250, span(4150, 4000, 4800)));
    const master = span(4100 * factor('A'), tight ? 3500 : 3900, 5650);
    const bathH = Math.max(tight ? door : doorSlack, span(2350 * factor('D'), 2350, 2650));
    const mid = master + bathH;
    const pubW = daySpan((7800 + (c.hosting ? 300 : 0)) * factor('L'), tight ? 6300 : 7400, 10800);
    const livY = daySpan(4350 * factor('L'), 4200, 5800);
    const mealEnd = west + pubW;
    const kitW = daySpan(2650 * factor('K'), tight ? 1750 : 2200, 3850);
    const kitEnd = mealEnd + kitW;
    const kitD = Math.min(livY, Math.max(tight ? door : doorSlack + 50, daySpan(3200 * factor('K'), 2150, 4300)));

    const corrBot = livY;
    const corrTop = corrBot + corrW;
    const gWestTop = Math.max(mid, corrTop);
    const guestW = span(2150 * factor('S'), c.accessible ? 2150 : door, 2450);
    const entryW = span(1750, c.accessible ? 1700 : 1650, 2100);
    const guestD = span(2250 * factor('S'), tight ? (c.accessible ? 1850 : 1800) : 2050, 2700);
    const bedBD = span(3350 * factor('B'), 3200, 4800);
    const sLeft = west;
    const sRight = sLeft + guestW;
    const hRight = sRight + entryW;
    const entryTop = corrTop + guestD;
    const mainBox: WingBox = [west, 0, mealEnd, livY];
    const entryBox: WingBox = [sRight, livY, hRight, entryTop];
    const kitBox: WingBox = [mealEnd, livY - kitD, kitEnd, livY];

    if (c.kitchen === 'open') {
      add('L', [mainBox, entryBox, kitBox]);
    } else {
      add('L', [mainBox, entryBox]);
      add('K', kitBox, 'L');
    }
    add('A', [0, 0, west, master], 'I');
    const rGap = gWestTop - mid;
    const addR = area >= 115 && rGap >= 1500;
    const dTop = !addR && rGap < 300 ? gWestTop : mid;
    add('D', [0, master, bathW, dTop], bathrooms > 1 ? 'A' : 'I');
    if (addR) add('R', [0, mid, bathW, gWestTop], 'I');

    // West private corridor I connects via open portal to open Entry-Living-Dining L.
    add('I', [
      [bathW, master, west, gWestTop],
      [west, corrBot, sRight, corrTop],
    ], 'L', true);
    add('B', [0, gWestTop, west, gWestTop + bedBD], 'I');
    add('S', [sLeft, corrTop, sRight, entryTop], 'I');

    const needExtra = bedrooms === 3 || c.study || area >= 132;
    if (needExtra) {
      const eastRoomW = span(3400 * factor(bedrooms === 3 ? 'C' : 'W'), 3100, 4600);
      const rRight = hRight + eastRoomW;
      const wW = extra ? span(3150 * factor('W'), 3100, 3950) : 0;
      const rawEastCorr = extra ? rRight + doorSlack : hRight + (tight ? door : doorSlack);
      const eastCorr = avoidSliver(avoidSliver(rawEastCorr, mealEnd, hRight + door), rRight, hRight + door);
      add('J', [hRight, corrBot, eastCorr, corrTop], 'L', true);
      const minRD = bedrooms === 3 ? 3200 : 2800;
      const rD = avoidSliver(span(3150 * factor(bedrooms === 3 ? 'C' : 'W'), minRD, 4150), guestD, minRD);
      add('C', [hRight, corrTop, rRight, corrTop + rD], 'J');
      if (extra) {
        const wD = avoidSliver(span(2950 * factor('W'), 2800, 3700), rD, 2800);
        add('W', [rRight, corrTop, rRight + wW, corrTop + wD], 'J');
      }
    }
  } else {
    // Detached L-Garden (115–210 m²) and Detached U-Courtyard (125–240 m²): 3–4 beds, 2–3 baths.
    // Center = ONE open Entry + Dining + Living pavilion (0 interior walls/doors between them!) overlooking Garden;
    // West Corridor I serves Master Suite + Bed 3 + Guest Bath; East Corridor J serves Bed 4 + Bed 2 (+ Studio/Suite Bath).
    const tight = area < 118;
    const bathW = span(2200 * factor('D'), 2150, 2450);
    const west = Math.max(bathW + (tight ? door : doorSlack), Math.min(bathW + 2100, span(4350, 4100, 4600)));
    const master = span(4550 * factor('A'), u ? 4200 : 3950, 5600);
    const bathH = Math.max(tight ? door : doorSlack, span(2350 * factor('D'), 2300, 2600));
    const mid = master + bathH;
    const rawHallD = daySpan((8250 + (c.hosting ? 300 : 0)) * factor('L'), area < 138 ? 6700 : 7400, 10800);
    const corrBot = Math.max(mid, rawHallD);
    const corrTop = corrBot + corrW;
    const pubW = daySpan(4900 * factor('L'), 4300, 6500);
    const pubX = west + pubW;
    const kitW = daySpan(2900 * factor('K'), area < 138 ? 2050 : 2300, 3900);
    const kitEnd = pubX + kitW;
    const kitD = Math.min(corrBot - 4150, Math.max(doorSlack, daySpan(3350 * factor('K'), area < 138 ? 2250 : 2500, 4200)));

    const guestW = span(2150 * factor('S'), door, 2450);
    const entryW = span(1850, c.accessible ? 1750 : 1650, 2100);
    const guestD = span(2400 * factor('S'), 2100, 2700);
    const northBedD = span(3400 * factor('C'), 3200, 4350);
    const fW = span(3550 * factor('F'), 3150, 4500);
    const sLeft = west;
    const sRight = sLeft + guestW;
    const hRight = sRight + entryW;
    const fRight = avoidSliver(hRight + fW, kitEnd, hRight + 3150);
    const entryTop = corrTop + guestD;
    const mainBox: WingBox = [west, 0, pubX, corrBot];
    const entryBox: WingBox = [sRight, corrBot, hRight, entryTop];
    const kitBox: WingBox = [pubX, corrBot - kitD, kitEnd, corrBot];

    if (c.kitchen === 'open') {
      add('L', [mainBox, entryBox, kitBox]);
    } else {
      add('L', [mainBox, entryBox]);
      add('K', kitBox, 'L');
    }
    add('A', [0, 0, west, master], 'I');
    const rGap = corrTop - mid;
    const addR = area >= 135 && rGap >= 1500;
    const dTop = !addR && rGap < 300 ? corrTop : mid;
    add('D', [0, master, bathW, dTop], 'A');
    if (addR) add('R', [0, mid, bathW, corrTop], 'I');

    // West private corridor I connects via open portal to open Entry-Living-Dining L.
    add('I', [
      [bathW, master, west, corrTop],
      [west, corrBot, sRight, corrTop],
    ], 'L', true);
    add('C', [0, corrTop, west, corrTop + northBedD], 'I');
    add('S', [sLeft, corrTop, sRight, entryTop], 'I');

    if (l) {
      // L-Garden: Open SE corner garden framed by Open Living-Dining (W), Kitchen (N), and Garden Bedroom B (NE-South).
      const bW = span(3700 * factor('B'), 3200, 4600);
      const bD = span(3500 * factor('B'), 3200, 4350);
      const bLeft = kitEnd;
      const bRight = bLeft + bW;
      const bBot = corrBot - bD;
      const wW = hasStudio ? span(3450 * factor(studioId), 3100, 4250) : 0;
      const wRight = hasStudio ? fRight + wW : fRight;
      const rawEastCorr = Math.max(bLeft + (tight ? door : doorSlack), hasStudio ? fRight + doorSlack : fRight);
      const eastCorr = avoidSliver(avoidSliver(rawEastCorr, bRight, bLeft + door), wRight, bLeft + door);

      // East private corridor J connects via open portal to open Entry-Living-Dining L.
      add('J', [hRight, corrBot, eastCorr, corrTop], 'L', true);
      add('F', [hRight, corrTop, fRight, corrTop + northBedD], 'J');
      if (hasStudio) {
        const wD = avoidSliver(span(3250 * factor(studioId), 2900, 4050), northBedD, 2900);
        add(studioId, [fRight, corrTop, wRight, corrTop + wD], 'J');
      }
      add('B', [bLeft, bBot, bRight, corrBot], 'J');
      if (bathrooms === 3) {
        const tW = span(2150 * factor('T'), 2000, 2400);
        const tD = avoidSliver(span(2400 * factor('T'), 2150, 2650), bD, 2150);
        add('T', [bRight, corrBot - tD, bRight + tW, corrBot], 'B');
      }
      const gRight = Math.max(bRight, kitEnd + 3500);
      const kBot = corrBot - kitD;
      const gPoly: [number, number][] = [
        [pubX, 0],
        [gRight, 0],
        [gRight, bBot],
        [bLeft, bBot],
      ];
      if (kBot !== bBot) gPoly.push([bLeft, kBot]);
      gPoly.push([pubX, kBot]);
      gardens.push({ outer: gPoly, holes: [] });
    } else {
      // U-Courtyard: West Master + Central Open Living-Dining + East Elders Wing (J + B + optional T) wrapping South Courtyard.
      const tW = bathrooms === 3 ? span(2100 * factor('T'), 2000, 2350) : 0;
      const jW = Math.max(tight ? door : doorSlack, corrW);
      const bW = Math.min(west - 150, Math.max(jW + tW, span(3850 * factor('B'), 3300, 4500)));
      const minJ = bathrooms === 3 ? 2350 : 2000;
      const bD = Math.min(master - 100, Math.max(corrBot - minJ, span(4500 * factor('B'), 3550, 5050)));
      const courtW = Math.max(kitW + (area < 140 ? 450 : 1200), span(3900, area < 140 ? 2750 : 4300, 6000));
      const jLeft = pubX + courtW;
      const jRight = jLeft + jW;
      const eastEnd = jLeft + bW;
      const wW = hasStudio ? span(3450 * factor(studioId), 3100, 4250) : 0;
      const wRight = hasStudio ? fRight + wW : fRight;
      const rawEastCorr = Math.max(jRight, hasStudio ? fRight + doorSlack : fRight);
      const eastCorr = avoidSliver(avoidSliver(rawEastCorr, eastEnd, jRight), wRight, jRight);

      // East private corridor J (2-box L-corridor) connects via open portal to open Entry-Living-Dining L.
      add('J', [
        [hRight, corrBot, eastCorr, corrTop],
        [jLeft, bD, jRight, corrBot],
      ], 'L', true);
      add('F', [hRight, corrTop, fRight, corrTop + northBedD], 'J');
      if (hasStudio) {
        const wD = avoidSliver(span(3250 * factor(studioId), 2900, 4050), northBedD, 2900);
        add(studioId, [fRight, corrTop, wRight, corrTop + wD], 'J');
      }
      add('B', [jLeft, 0, eastEnd, bD], 'J');
      if (bathrooms === 3) {
        const tTop = avoidSliver(Math.min(corrBot, bD + span(2350 * factor('T'), 2150, 2600)), corrBot, bD + 2150);
        add('T', [jRight, bD, eastEnd, tTop], 'B');
      } else if (area >= 185 && eastEnd - jRight >= 1700) {
        const pTop = avoidSliver(Math.min(corrBot, bD + span(2200, 1950, 2550)), corrBot, bD + 1950);
        add('P', [jRight, bD, eastEnd, pTop], 'J');
      }
      const kBot = corrBot - kitD;
      gardens.push({
        outer: [
          [pubX, 0],
          [jLeft, 0],
          [jLeft, corrBot],
          [kitEnd, corrBot],
          [kitEnd, kBot],
          [pubX, kBot],
        ],
        holes: [],
      });
    }
  }

  const archetype: PlanArchetype = {
    ...seed,
    rooms,
    gardens,
    openings,
  };
  const boxes = rooms.flatMap((r) => r.boxes);
  const grossAreaM2 = boxes.reduce((s, [x, y, u, v]) => s + (u - x) * (v - y), 0) / 1e6;
  const estimate = boxes.reduce((s, [x, y, u, v]) => s + (u - x - 160) * (v - y - 160), 0) / 1e6;
  return { archetype, grossAreaM2, estimate };
}

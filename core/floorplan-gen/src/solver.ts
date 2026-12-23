import type { ArchetypeRoom, AxiomMatchPlan, FloorPlanProposal, PlanArchetype, Polygon, RoomBudgetKey, RoomRole, WingBox } from '@tessora/contracts';

export const exteriorMm = 200;
export const partitionMm = 120;
export const labels: Record<string, [RoomRole, string]> = {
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
  P2: ['utility', '储藏间'],
  N: ['study', '阅读室'],
  ST: ['stair', '楼梯间'],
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
    if (role === 'hall' || role === 'utility' || role === 'stair') continue;
    const key: RoomBudgetKey = role === 'bedroom' ? (id === 'A' ? 'master' : 'secondaryBedroom') : role;
    const openKitchen = id === 'L' && plan.axiomPlan.constraints.kitchen === 'open';
    let target: number | undefined;
    // Exclude unwalled corridor-arm footprint from L's living+dining reference area.
    let reference =
      id === 'L' && plan.archetype.corridorBoxes?.length
        ? Math.max(12, areaM2 - plan.metrics.corridorRatio * plan.metrics.netAreaM2)
        : areaM2;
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
// bedrooms, bathrooms and studies via open portal archways; master closet (R)
// and master bath (D) ALWAYS open exclusively inside the Master Suite (A).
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
  const corridorBoxes: WingBox[] = [];
  const gardens: Polygon[] = [];
  const openings: PlanArchetype['openings'][number][] = [{ id: 'door-L', between: ['L', null], anchor: 'center' }];
  const factor = (id: string, weight = 1) => 1 + weight * (bias[id] ?? 0);
  const snap = (n: number) => Math.round(n / seed.moduleMm) * seed.moduleMm;
  const span = (base: number, low: number, high: number) => Math.max(low, Math.min(high, snap(base * scale)));
  const daySpan = (base: number, low: number, high: number) =>
    Math.max(low, Math.min(high, snap(base * dayScale)));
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

  // Gently bias width vs depth when the user explicitly requests a target rectangular footprint (e.g. 10m x 10m).
  const targetRatio = p.footprintM ? p.footprintM.widthM / p.footprintM.depthM : undefined;
  const wBias = targetRatio ? Math.max(0.86, Math.min(1.16, Math.sqrt(targetRatio / 1.15))) : 1;
  const dBias = 1 / wBias;

  const sideEntry = ['east','west'].includes(p.entryFacade ?? p.topologyGraph?.entryFacade ?? '');
  const corrW = c.accessible ? 1650 : sideEntry && (l || u) ? 1450 : 1400;
  const door = c.accessible ? 1950 : 1850;
  const doorSlack = door + 50;
  const extra = c.study && bedrooms === seed.bedroomRange[1];
  const library = !extra && (u ? area >= 185 : l ? area >= 180 : false);
  const hasStudio = extra || library;
  const studioId = extra ? 'W' : 'N';

  if (small) {
    // 100% FLUSH RECTANGULAR compact through apartment (50–85 m², 1–2 beds, 1 bath, N/S windows only).
    const second = bedrooms === 2 || c.study || area >= 72;
    const need4000 = area >= 85;
    const bathW = span(1950 * factor('S') * wBias, c.accessible ? 1850 : 1750, 2300);
    const west = Math.max(bathW + (area < 55 ? door : doorSlack), span(3900 * wBias, 3650, bathW + 2150));
    const master = span(4000 * factor('A') * dBias, need4000 ? 4200 : 3800, 4800);
    const bathH = Math.max(c.accessible ? 2150 : 2050, span(2250 * factor('S') * dBias, 2050, 2550));
    const mid = master + bathH;
    const entryW = span(1650, c.accessible ? 1650 : 1550, 1900);
    const kitW = daySpan(2650 * factor('K') * wBias, area < 58 ? (c.kitchen === 'open' ? 2050 : 2200) : 2300, 3450);
    const pubW = Math.max(entryW + kitW, daySpan(4250 * factor('L') * wBias, need4000 ? 4200 : 3650, 5200));
    const east = west + pubW;
    const minBedD = bedrooms === 2 ? 3200 : 2800;
    const kitD = daySpan(2250 * factor('K') * dBias, p.entryFacade ? doorSlack : area < 58 ? (c.kitchen === 'open' ? 1550 : c.accessible ? 2000 : 1750) : 2000, 2900);
    const rawHallD = daySpan(7100 * factor('L') * dBias, need4000 ? 7400 : area < 60 ? (second || c.kitchen === 'open' ? 5700 : 5250) : 6200, 9100);
    // Align total north facade cleanly at `top` so the outer footprint is a 100% flush rectangle!
    const top = second
      ? Math.max(mid + span(3250 * factor('B') * dBias, minBedD, 4100), rawHallD + kitD)
      : Math.max(mid, rawHallD + kitD);
    const hallD = Math.max(need4000 ? 7400 : area < 60 ? (second || c.kitchen === 'open' ? 5600 : 5200) : 6000, top - kitD);
    const mainBox: WingBox = [west, 0, east, hallD];
    const entryBox: WingBox = [west, hallD, west + entryW, top];
    const kitBox: WingBox = [west + entryW, hallD, east, top];
    const corrBox: WingBox = second ? [bathW, master, west, mid] : [bathW, master, west, top];
    corridorBoxes.push(corrBox);

    if (c.kitchen === 'open') {
      add('L', [mainBox, entryBox, kitBox, corrBox]);
    } else {
      add('L', [mainBox, entryBox, corrBox]);
      add('K', kitBox, 'L');
      if (p.entryFacade && kitD >= door && kitW >= door) addDoor('K', 'L');
    }
    add('A', [0, 0, west, master], 'L');
    if (second) {
      add('S', [0, master, bathW, mid], 'L');
      add('B', [0, mid, west, top], 'L');
    } else {
      // Flush 1-bedroom rectangle: S and unwalled corridor run cleanly up to the flush North facade `top`!
      add('S', [0, master, bathW, top], 'L');
    }
  } else if (flat || compactVilla) {
    // 100% FLUSH RECTANGULAR balanced apartment (82–145 m²) & square detached villa (85–145 m²).
    // Supports exact rectangular footprints (e.g. 10m×10m square!), with Master Closet / Master Bath
    // ALWAYS opening exclusively into Master Bedroom A (portal-AD for closet, door-AD for bath).
    const needThird = bedrooms === 3 || c.study;
    const tight = area < (flat ? 88 : 92);
    const narrowDeep = !needThird && compactVilla && !!targetRatio && targetRatio <= 0.72;

    if (narrowDeep) {
      // NARROW-DEEP LINEAR DETACHED SELF-BUILT HOUSE (e.g. 6m × 15m = 90 m², entry on narrow 6m North facade!):
      // 100% FLUSH 4-CORNER RECTANGLE (~6.25m × 15.5m) with 4 clean stacked architectural bands:
      // Band 1 (South): Unified Pure-Rectangular Master Suite [0..totalW, 0..master] (A + private R / D + R);
      // Band 2 (Mid-South): Straight West Daylight Gallery + East Secondary Bedroom B;
      // Band 3 (Mid-North): Straight West Daylight Gallery + Consolidated Service & Stair Core (Guest Bath S + Double-Flight Staircase ST);
      // Band 4 (North): Narrow 6m-Facade Entry + Open Living-Dining Pavilion L + Dual-Door 360° Ring-Loop Kitchen K!
      const westCorrW = doorSlack;
      const reqW = p.footprintM ? Math.round((p.footprintM.widthM * 1000) / seed.moduleMm) * seed.moduleMm : 6250;
      const minTotalW = c.accessible ? 6300 : 6250;
      const totalW = Math.max(minTotalW, Math.min(8400, snap(reqW * Math.sqrt(scale))));
      const minBathW = bathrooms >= 2 ? 2250 : 2150;
      const bathW = span(2250 * factor('D'), minBathW, Math.min(2650, totalW - 3950));
      const aW = totalW - bathW;
      const minMaster = Math.max(
        bathrooms >= 2 ? 4350 : 3850,
        Math.ceil(((area >= 90 ? 14 : 12.5) / ((aW - 160) / 1000) + 0.16) * 20) * 50,
      );
      const master = span((bathrooms >= 2 ? 4400 : 3950) * factor('A'), minMaster, 5400);
      const bathD = bathrooms >= 2 ? span(2200 * factor('D'), 2200, Math.min(2600, master - 2050)) : 0;
      const bW = totalW - westCorrW;
      const minBedBD = Math.max(
        3200,
        Math.ceil(((bW - 160) / 1.495 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const bedBD = span(3250 * factor('B'), minBedBD, 4300);
      const bTop = master + bedBD;
      const stW = span(2200, 2150, Math.min(2600, totalW - westCorrW - 2050));
      const sRight = totalW - stW;
      const coreD = span(3100, 3050, 3700);
      const coreTop = bTop + coreD;
      const maxKitW = Math.max(c.accessible ? 2100 : 2050, totalW - 4200);
      const kitW = daySpan((c.accessible ? 2100 : 2050) * factor('K'), c.accessible ? 2050 : 2000, maxKitW);
      const kitD = daySpan(2700 * factor('K'), 2300, 3300);
      const pubD = daySpan(5250 * factor('L'), Math.max(4300, kitD + 1650), 8200);
      const top = coreTop + pubD;

      const corrBox: WingBox = [0, master, westCorrW, coreTop];
      const mainBox: WingBox = [kitW, coreTop, totalW, top];
      const foyerBox: WingBox = [0, coreTop, kitW, top - kitD];
      const kitBox: WingBox = [0, top - kitD, kitW, top];
      corridorBoxes.push(corrBox);
      if (c.kitchen === 'open') {
        add('L', [mainBox, foyerBox, kitBox, corrBox]);
      } else {
        add('L', [mainBox, foyerBox, corrBox]);
        add('K', kitBox, 'L');
        addDoor('K', 'L');
      }
      // Band 1: Unified Pure-Rectangular Master Suite [0, 0, totalW, master]
      add('A', [0, 0, aW, master], 'L');
      if (bathrooms >= 2) {
        add('D', [aW, 0, totalW, bathD], 'A');
        add('R', [aW, bathD, totalW, master], 'A', true);
      } else {
        add('R', [aW, 0, totalW, master], 'A', true);
      }
      // Band 2: Secondary Bedroom B opening West onto straight Gallery
      add('B', [westCorrW, master, totalW, bTop], 'L');
      // Band 3: Consolidated Service + Stair Core (Guest Bath S + Double-Flight Staircase ST)
      add('S', [westCorrW, bTop, sRight, coreTop], 'L');
      add('ST', [sRight, bTop, totalW, coreTop], 'L', true);
    } else if (!needThird && compactVilla && area >= (c.accessible ? 106 : bathrooms >= 2 && !p.entryFacade ? 102 : 99)) {
      // 2-BEDROOM SELF-BUILT DETACHED VILLA (99–145 m², e.g. 10m×10m square!):
      // 100% FLUSH 4-CORNER RECTANGLE + UNIFIED PURE-RECTANGULAR MASTER SUITE [0..west, 0..masterTop] +
      // CONSOLIDATED CENTRAL SERVICE & STAIR CORE (Kitchen K + Guest Bath S + Double-Flight Staircase ST!) +
      // 100% PURE RECTANGULAR EAST LIVING-DINING PAVILION + 360° RING CIRCULATION!
      const bathW = span(2250 * factor('D') * wBias, 2250, 2450);
      const west = Math.max(bathW + doorSlack, span(4300 * factor('A', 0.5) * wBias, 4250, 4650));
      const coreW = span(2250 * factor('K', 0.5) * wBias, 2200, 2600);
      const midX = west + coreW;
      const minBedD = Math.max(
        3350,
        Math.ceil(((area >= 90 ? 14 : 12.5) / ((west - 160) / 1000) + 0.16) * 20) * 50,
      );
      const bedD = span(3650 * factor('A') * dBias, minBedD, 4500);
      const suiteSvcD = bathrooms >= 2 ? span(2200 * factor('D') * dBias, 2150, 2500) : span(2100 * dBias, 2050, 2350);
      const masterTop = bedD + suiteSvcD;
      // Align stairD === bedD so x = west forms a clean 4-way cross with zero sliver wall!
      const stairD = bedD;
      const corrTop = masterTop + corrW;
      const minBedBD = Math.max(
        3200,
        Math.ceil(((west - 160) / 1.495 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const bedBD = Math.min(bedD, span(3500 * factor('B') * dBias, minBedBD, 4400));
      const top = corrTop + bedBD;
      const minPubW = Math.max(
        4200,
        Math.ceil(((top - 200) / 2.38 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const pubW = daySpan(4350 * factor('L') * wBias, minPubW, 6200);
      const totalW = midX + pubW;

      const mainBox: WingBox = [midX, 0, totalW, top];
      const kitBox: WingBox = [west, corrTop, midX, top];
      const corrBox: WingBox = [0, masterTop, midX, corrTop];
      corridorBoxes.push(corrBox);
      if (c.kitchen === 'open') {
        add('L', [mainBox, kitBox, corrBox]);
      } else {
        add('L', [mainBox, corrBox]);
        add('K', kitBox, 'L');
        addDoor('K', 'L');
      }
      // UNIFIED PURE-RECTANGULAR MASTER SUITE [0, 0, west, masterTop]:
      // Hotel/villa dressing-vestibule entry (corridor → R → 1200mm portal → A), D opens strictly south into A!
      add('A', [0, 0, west, bedD]);
      if (bathrooms >= 2) {
        add('D', [0, bedD, bathW, masterTop], 'A');
        add('R', [bathW, bedD, west, masterTop], 'L');
        addDoor('A', 'R', true);
      } else {
        add('R', [0, bedD, west, masterTop], 'L');
        addDoor('A', 'R', true);
      }
      add('S', [west, stairD, midX, masterTop], 'L');
      // Real dedicated double-flight staircase (ST) with South stairwell window, open archway to Living-Dining!
      add('ST', [west, 0, midX, stairD], 'L', true);
      add('B', [0, corrTop, west, top], 'L');
    } else if (!needThird) {
      // 2-BEDROOM 3-BAND PURE-RECTANGLE PLAN WITH CONSOLIDATED SERVICE CORE & 360° RING CIRCULATION!
      // West Band [0..west]: Master A (SW, pure rect) + Secondary B (NW, pure rect);
      // Center Band [west..midX]: Consolidated Rectangular Service Core — Kitchen K (N, dual-door ring loop!) +
      //   Guest Bath S (Mid, opens N to gallery) + Master Closet/Bath D (S, opens strictly W into Master A!);
      // East Band [midX..totalW]: 100% Pure Rectangular North-South Living-Dining Pavilion (ZERO entry chimney!),
      //   with 10m framed N-S vista axis + straight E-W cross-axis gallery [0..midX, master..corrTop]!
      const coreW = span(2300 * factor('K', 0.5) * factor('D', 0.5) * wBias, 2250, 2750);
      const west = span(3900 * factor('A', 0.6) * wBias, 3550, 4550);
      const midX = west + coreW;
      const bathD = span(2200 * factor('D') * dBias, 2150, 2500);
      const guestD = span(2150 * factor('S') * dBias, 2050, 2450);
      const minMaster = Math.max(
        bathD + guestD,
        Math.ceil(((area >= 90 ? 14 : 12.5) / ((west - 160) / 1000) + 0.16) * 20) * 50,
      );
      const master = span(4400 * factor('A') * dBias, minMaster, 5200);
      const corrTop = master + corrW;
      const minBedBD = Math.max(
        3200,
        Math.ceil(((west - 160) / 1.495 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const bedBD = Math.min(master, span(3800 * factor('B') * dBias, minBedBD, 4600));
      const top = corrTop + bedBD;
      const minPubW = Math.max(
        area < 85 ? 3600 : 4200,
        Math.ceil(((top - 200) / 2.38 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const pubW = daySpan(4450 * factor('L') * wBias, minPubW, 6400);
      const totalW = midX + pubW;

      const mainBox: WingBox = [midX, 0, totalW, top];
      const kitBox: WingBox = [west, corrTop, midX, top];
      const corrBox: WingBox = [0, master, midX, corrTop];
      corridorBoxes.push(corrBox);
      if (c.kitchen === 'open') {
        add('L', [mainBox, kitBox, corrBox]);
      } else {
        add('L', [mainBox, corrBox]);
        add('K', kitBox, 'L');
        // Second loop doorway (South wall of K → Gallery) creates a true 360° Ring Circulation around the Service Core!
        addDoor('K', 'L');
      }
      add('A', [0, 0, west, master], 'L');
      // Master Bath (2 baths) or Master Walk-in Closet (1 bath) opens STRICTLY West into Master Bedroom A!
      add('D', [west, 0, midX, bathD], 'A', bathrooms === 1);
      add('S', [west, bathD, midX, master], 'L');
      add('B', [0, corrTop, west, top], 'L');
    } else {
      // 3-BEDROOM OR 2-BED + STUDIO 100% FLUSH RECTANGLE (3 south bays + North wing, ALL flush at y = top!).
      const bathW = span(2350 * factor('D') * wBias, 2350, 2500);
      const west = Math.max(bathW + (area < 90 ? door : doorSlack), Math.min(bathW + 2150, span(4300 * wBias, 4150, 4600)));
      const minMaster = Math.max(
        3200,
        Math.ceil(((area >= 90 ? 14 : 12.5) / ((west - 160) / 1000) + 0.16) * 20) * 50,
      );
      const master = span(4000 * factor('A') * dBias, minMaster, 4950);
      const bedBW = span(3450 * factor('B') * wBias, 3050, 4450);
      const guestW = Math.min(bedBW - 600, span(2100 * factor('S') * wBias, c.accessible ? 2000 : 1900, 2450));
      const entryW = span(1700, c.accessible ? 1650 : 1550, 2000);
      const studyW = extra ? span(3200 * factor('W') * wBias, 3100, 3950) : 0;
      const pubX = west + bedBW + studyW;
      const pubW = daySpan(4450 * factor('L') * wBias, area < 85 ? 3600 : 4200, 6000);
      const sRight = west + guestW;
      const bathH = Math.max(2050, span(2250 * factor('D') * dBias, 2050, 2600));
      const cBot = master + bathH;
      const corrTop = master + corrW;
      const minCD = Math.max(
        bedrooms < 3 ? 2800 : 3200,
        Math.ceil(((west - 160) / 1.495 + 160) / seed.moduleMm) * seed.moduleMm,
      );
      const bedCD = span(3250 * factor('C') * dBias, minCD, 4200);
      const kitW = daySpan(2450 * factor('K') * wBias, 2050, 3550);
      const kitD = daySpan(2400 * factor('K') * dBias, tight ? 1750 : 2100, 3150);
      const rawTop = extra
        ? Math.max(cBot + bedCD, corrTop + 1650 + kitD)
        : Math.max(cBot + bedCD, corrTop + Math.max(2200, kitD));
      const top = rawTop;

      const corrArm: readonly WingBox[] = [
        [bathW, master, west, cBot],
        [west, master, pubX, corrTop],
      ];
      corridorBoxes.push(...corrArm);
      if (extra) {
        const totalW = pubX + pubW;
        const hallD = Math.max(corrTop + 1650, top - kitD);
        const mainBox: WingBox = [pubX, 0, totalW, hallD];
        const entryBox: WingBox = [sRight, corrTop, pubX, top];
        const kitBox: WingBox = [pubX, hallD, totalW, top];
        if (c.kitchen === 'open') {
          add('L', [mainBox, entryBox, kitBox, ...corrArm]);
        } else {
          add('L', [mainBox, entryBox, ...corrArm]);
          add('K', kitBox, 'L');
        }
      } else {
        const hRight = Math.max(sRight + entryW, pubX + 1650);
        const totalW = Math.max(pubX + pubW, hRight + kitW);
        const mainBox: WingBox = [pubX, 0, totalW, corrTop];
        const entryBox: WingBox = [sRight, corrTop, hRight, top];
        const kitBox: WingBox = [hRight, corrTop, totalW, top];
        if (c.kitchen === 'open') {
          add('L', [mainBox, [sRight, corrTop, totalW, top], ...corrArm]);
        } else {
          add('L', [mainBox, entryBox, ...corrArm]);
          add('K', kitBox, 'L');
        }
      }
      add('A', [0, 0, west, master], 'L');
      add('B', [west, 0, west + bedBW, master], 'L');
      if (extra) add('W', [west + bedBW, 0, pubX, master], 'L');
      // Master Bath (2 baths) or Master Closet (1 bath) opens STRICTLY south into Master Bedroom A!
      add('D', [0, master, bathW, cBot], 'A', bathrooms === 1);
      add('S', [west, corrTop, sRight, top], 'L');
      add('C', [0, cBot, west, top], 'L');
    }
  } else {
    // Detached L-Garden (115–210 m², EXACT 6-CORNER FLUSH L-SHAPE) and Detached U-Courtyard (125–240 m², FLUSH U-SHAPE):
    // - 100% FLUSH North, West, East, and Garden edges (ZERO jagged step-ins/step-outs!)
    // - UNIFIED PURE-RECTANGULAR MASTER SUITE [0, 0, west, corrBot]: Master A + Master Bath D + Walk-in Closet R
    // - DEDICATED DOUBLE-FLIGHT STAIRCASE (ST) flush on North facade with North stairwell window
    // - Dual-door Kitchen 360° Ring Loop + straight horizontal gallery with ZERO stub walls!
    const flush = !!p.entryFacade || !!p.topologyGraph;
    const tight = area < 120;
    const bathW = span(2250 * factor('D'), 2250, 2450);
    const west = Math.max(bathW + (tight ? door : doorSlack), Math.min(bathW + 2150, span(4350, flush && u && area < 130 ? 4150:4200, 4650)));
    const minMaster = Math.max(
      l && area >= 135 ? 4550 : flush && u ? 3950:3600,
      Math.ceil((14 / ((west - 160) / 1000) + 0.16) * 20) * 50,
    );
    const master = span(5000 * factor('A'), minMaster, 5200);
    const suiteSvcD = Math.max(l && area >= 135 ? 2600 : 2150, span(2650 * factor('D'), 2150, 2750));
    const corrBot = master + suiteSvcD;
    const corrTop = corrBot + corrW;
    const pubW = daySpan((flush && u && area<155 ? 4250:4850) * factor('L'), flush && u && area<155 ? 2850 : area < 122 ? 4200 : 4300, 6500);
    const pubX = west + pubW;

    const guestW = span(2050 * factor('S'), c.accessible ? 2000 : 1900, 2300);
    const entryW = span(1750, c.accessible ? 1650 : 1550, 1950);
    const stairW = span(2200, 2100, 2500);
    const northBedD = span(3350 * factor('C'), 3200, 4150);
    const top = corrTop + northBedD;
    const sLeft = west;
    const sRight = sLeft + guestW;
    const hRight = sRight + entryW;
    let stRight = hRight + stairW;

    const kitW = daySpan(2850 * factor('K'), area < 138 ? (c.kitchen === 'open' ? 2050 : 2200) : 2300, 3800);
    const kitEnd = pubX + kitW;
    const fW = span(3450 * factor('F'), 3100, 4350);
    const wW = hasStudio ? span(3250 * factor(studioId), 3100, 4100) : 0;

    // Straight unified West-Center-East horizontal gallery band [0..eastEnd, corrBot..corrTop]
    // plus flush North entry bay (or covered porch below 122 m²) — ZERO jagged corners!
    const mainBox: WingBox = [west, 0, pubX, corrBot];
    const entryBox: WingBox = [sRight, corrTop, hRight, top];
    const westCorr: WingBox = [0, corrBot, sRight, corrTop];
    const centerCorr: WingBox = [sRight, corrBot, hRight, corrTop];
    corridorBoxes.push(westCorr);
    const lBoxes: WingBox[] = !flush && area < 130 ? [mainBox, westCorr, centerCorr] : [mainBox, entryBox, westCorr, centerCorr];

    // UNIFIED PURE-RECTANGULAR MASTER SUITE [0, 0, west, corrBot]:
    // Master A (SW) + Master Bath D (NW of suite, West window, opens S into A) + Walk-in Closet R (NE of suite, corridor → R → 1200mm portal → A)!
    add('A', [0, 0, west, master]);
    add('D', [0, master, bathW, corrBot], 'A');
    add('R', [bathW, master, west, corrBot], 'L');
    addDoor('A', 'R', true);

    // Flush North Wing (ALL aligned 100% flush at y = top!):
    add('C', [0, corrTop, west, top], 'L');
    add('S', [sLeft, corrTop, sRight, top], 'L');

    let kitBox: WingBox;
    if (l) {
      // EXACT 6-CORNER FLUSH L-GARDEN:
      // North-East (F [+ W/P]) and South-East (K + B [+ T]) align 100% FLUSH at x = eastEnd,
      // and K + B [+ T] align 100% FLUSH at y = gardenTop to frame a crisp rectangular SE garden!
      const bW = span(3650 * factor('B'), 3100, 4550);
      const tW = bathrooms === 3 ? span(2100 * factor('T'), 2000, 2350) : 0;
      const seDepth = Math.max(3200, Math.min(corrBot - 3200, span(3400 * factor('B', 0.7) * factor('K', 0.4), 3200, 4200)));
      const gardenTop = corrBot - seDepth;
      const maxFW = Math.min(4350, Math.floor(((northBedD - 160) * 1.45 + 160) / seed.moduleMm) * seed.moduleMm);
      const rawSouthEnd = kitEnd + bW + tW;
      const rawNorthEnd = stRight + fW + wW;
      const eastEnd = Math.max(rawSouthEnd, rawNorthEnd);
      const bRight = eastEnd - tW;
      const maxBW = Math.min(4500, Math.floor(((seDepth - 160) * 1.45 + 160) / seed.moduleMm) * seed.moduleMm);
      const actualKitEnd = Math.max(kitEnd, bRight - Math.min(maxBW, Math.max(bW, 3150)));
      // Keep F within 3100..maxFW; add utility room P when north-east spans >= 3100 + doorSlack, else widen stair cleanly.
      const needP = !hasStudio && eastEnd - stRight >= 3100 + doorSlack && eastEnd - stRight > maxFW;
      if (!hasStudio && !needP && eastEnd - stRight > maxFW) stRight = eastEnd - maxFW;
      if (hasStudio && eastEnd - stRight > 2 * maxFW) stRight = eastEnd - 2 * maxFW;
      const actualFRight = hasStudio
        ? Math.max(stRight + 3100, Math.min(stRight + maxFW, eastEnd - Math.min(maxFW, Math.max(wW, 3100))))
        : needP
          ? Math.min(stRight + maxFW, eastEnd - doorSlack)
          : eastEnd;
      // A single-storey court needs no stair. Extend the entry bay into a daylit lobby.
      if(p.singleStorey)lBoxes.push([hRight,corrTop,stRight,top]);
      else add('ST', [hRight, corrTop, stRight, top], 'L', true);
      kitBox = [pubX, gardenTop, actualKitEnd, corrBot];
      const eastStart = Math.min(pubX, stRight);
      const eastArm: WingBox = [eastStart, corrBot, eastEnd, corrTop];
      corridorBoxes.push(eastArm);
      lBoxes.push([hRight, corrBot, eastEnd, corrTop]);
      if (c.kitchen === 'open') lBoxes.push(kitBox);

      add('F', [stRight, corrTop, actualFRight, top], 'L');
      if (hasStudio) add(studioId, [actualFRight, corrTop, eastEnd, top], 'L');
      else if (needP) add('P', [actualFRight, corrTop, eastEnd, top], 'L');
      add('B', [actualKitEnd, gardenTop, bRight, corrBot], 'L');
      if (bathrooms === 3) add('T', [bRight, gardenTop, eastEnd, corrBot], 'B');
      gardens.push({
        outer: [
          [pubX, 0],
          [eastEnd, 0],
          [eastEnd, gardenTop],
          [pubX, gardenTop],
        ],
        holes: [],
      });
    } else {
      // FLUSH U-COURTYARD:
      // North facade 100% flush at y = top; West flush at x = 0; East flush at x = eastEnd!
      const tW = bathrooms === 3 ? span(2100 * factor('T'), 2000, 2350) : 0;
      const jW = Math.max(tight ? door : doorSlack, corrW);
      const bW = Math.min(west - 150, Math.max(jW + tW, span(3800 * factor('B'), 3300, 4450)));
      const minJ = bathrooms === 3 ? 2350 : area < 135 ? 1750 : 2000;
      const bD = Math.min(master - 100, Math.max(corrBot - minJ, span(4400 * factor('B'), 3550, 4950)));
      const kitD = Math.max(c.accessible ? 2000 : 1750, Math.min(corrBot - (flush ? 4200:3800), Math.max(doorSlack, daySpan(3100 * factor('K'), area < 138 ? 2250 : 2450, 3900))));
      const courtW = Math.max(kitW + (area < 140 ? 450 : 1200), span(4950, area < 140 ? 2550 : 5150, 6400));
      const maxFW = Math.min(4350, Math.floor(((northBedD - 160) * 1.45 + 160) / seed.moduleMm) * seed.moduleMm);
      const rawNorthEnd = stRight + fW + wW;
      const jLeft = Math.max(pubX + courtW, rawNorthEnd - bW);
      const jRight = jLeft + jW;
      const eastEnd = jLeft + bW;
      const needNorthP = !hasStudio && eastEnd - stRight >= 3100 + doorSlack && eastEnd - stRight > maxFW;
      if (!hasStudio && !needNorthP && eastEnd - stRight > maxFW) stRight = eastEnd - maxFW;
      if (hasStudio && eastEnd - stRight > 2 * maxFW) stRight = eastEnd - 2 * maxFW;
      const actualFRight = hasStudio
        ? Math.max(stRight + 3100, Math.min(stRight + maxFW, eastEnd - Math.min(maxFW, Math.max(wW, 3100))))
        : needNorthP
          ? Math.min(stRight + maxFW, eastEnd - doorSlack)
          : eastEnd;
      // A single-storey court needs no stair. Extend the entry bay into a daylit lobby.
      if(p.singleStorey)lBoxes.push([hRight,corrTop,stRight,top]);
      else add('ST', [hRight, corrTop, stRight, top], 'L', true);
      kitBox = [pubX, corrBot - kitD, kitEnd, corrBot];
      const eastArms: readonly WingBox[] = [
        [hRight, corrBot, eastEnd, corrTop],
        [jLeft, bD, jRight, corrBot],
      ];
      corridorBoxes.push(...eastArms);
      lBoxes.push(...eastArms);
      if (c.kitchen === 'open') lBoxes.push(kitBox);

      add('F', [stRight, corrTop, actualFRight, top], 'L');
      if (hasStudio) add(studioId, [actualFRight, corrTop, eastEnd, top], 'L');
      else if (needNorthP) add('P', [actualFRight, corrTop, eastEnd, top], 'L');
      add('B', [jLeft, 0, eastEnd, bD], 'L');
      if (bathrooms === 3) {
        add('T', [jRight, bD, eastEnd, corrBot], 'B');
      } else if (flush && eastEnd > jRight) {
        add('P2', [jRight, bD, eastEnd, corrBot], 'L');
      } else if (!needNorthP && area >= 185 && eastEnd - jRight >= 1700) {
        add('P', [jRight, bD, eastEnd, corrBot], 'L');
      }
      const kBot = corrBot - kitD;
      if (flush) {
        lBoxes.push([pubX,0,kitEnd,kBot]);
        gardens.push({outer:[[kitEnd,0],[jLeft,0],[jLeft,corrBot],[kitEnd,corrBot]],holes:[]});
      } else gardens.push({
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
    rooms.unshift({ id: 'L', role: 'living', name: c.kitchen === 'open' ? '客餐厨厅' : '客餐厅', boxes: lBoxes });
    if (c.kitchen !== 'open') {
      add('K', kitBox, 'L');
      // Dual-door kitchen service core (West to Dining + North to East Gallery) creates a true 360° Ring Circulation!
      addDoor('K', 'L');
    }
  }

  const mirror = (p.entryFacade ?? p.topologyGraph?.entryFacade) === 'west' && !l && !u;
  const outerX = Math.max(...rooms.flatMap(r => r.boxes.map(b => b[2])));
  const reflect = ([x,y,u,v]:WingBox):WingBox => [outerX-u,y,outerX-x,v];
  const archetype: PlanArchetype = {
    ...seed,
    entryFacade: p.entryFacade ?? p.topologyGraph?.entryFacade,
    rooms: mirror ? rooms.map(r => ({...r,boxes:r.boxes.map(reflect)})) : rooms,
    corridorBoxes: mirror ? corridorBoxes.map(reflect) : corridorBoxes,
    gardens,
    openings,
  };
  const boxes = rooms.flatMap((r) => r.boxes);
  const grossAreaM2 = boxes.reduce((s, [x, y, u, v]) => s + (u - x) * (v - y), 0) / 1e6;
  const estimate = boxes.reduce((s, [x, y, u, v]) => s + (u - x - 160) * (v - y - 160), 0) / 1e6;
  return { archetype, grossAreaM2, estimate };
}

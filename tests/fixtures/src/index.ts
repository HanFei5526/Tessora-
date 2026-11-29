import type { DomainInput, FloorPlan, LayoutParameters, Point, Polygon, Ring, TileSpec } from '@tessora/contracts';

export interface Fixture {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly input: DomainInput;
  readonly zones?: readonly DomainInput['zone'][];
  readonly layout: LayoutParameters;
  readonly tile: TileSpec;
  readonly additionalTiles?: readonly TileSpec[];
  readonly expected: {
    readonly roomAreaMm2: number;
    readonly exclusionAreaMm2: number;
    readonly thresholdAreaMm2: number;
  };
  readonly modules: readonly string[];
  readonly pending: string;
}

function rect(x: number, y: number, width: number, height: number): Ring {
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
}
function polygon(outer: Ring): Polygon {
  return { outer, holes: [] };
}
function room(id: string, outer: Ring) {
  return { id, boundary: polygon(outer) };
}

type PlanParts = Pick<FloorPlan, 'rooms'> & Partial<Pick<FloorPlan, 'walls' | 'openings' | 'elements' | 'connections'>>;
function fixture(id: string, name: string, description: string, parts: PlanParts,
  expected: Fixture['expected'], pending: string): Fixture {
  return {
    id, name, description, expected, pending,
    modules: parts.connections ? ['空间建模', '几何验证', '应用展示'] : ['空间建模', '铺贴几何', '评价输入', '应用展示'],
    input: {
      plan: {
        id: id + '-plan', revision: 'fixture-1',
        frame: { unit: 'mm', origin: [0, 0], axes: 'x-right-y-up', angle: 'degrees-counterclockwise' },
        walls: [], openings: [], elements: [], connections: [], ...parts,
      },
      zone: { id: id + '-zone', roomIds: parts.rooms.map(room => room.id), tileId: 'tile-600x300', mode: 'independent' },
      designRevision: 'fixture-design-1',
      policyId: 'fixture-unquantized',
    },
    layout: { pattern: 'straight', angleDegrees: 0, offsetMm: [0, 0], jointMm: 3 },
    tile: { id: 'tile-600x300', widthMm: 600, heightMm: 300 },
  };
}

const west = room('west', rect(0, 0, 4000, 3000));
const east = room('east', rect(4200, 0, 3800, 3000));
const hall = room('hall', rect(0, 3200, 8000, 1300));
const verticalAxis: readonly [Point, Point] = [[4100, 0], [4100, 3000]];

export const fixtures: readonly Fixture[] = [
  fixture('F01', '标准矩形', '单个矩形房间，作为正铺输入基准。',
    { rooms: [west] }, { roomAreaMm2: 12000000, exclusionAreaMm2: 0, thresholdAreaMm2: 0 }, '格位和裁切结果由 GEO-002 验证。'),
  fixture('F02', 'L 形凹房间', '轮廓包含一个内凹角。',
    { rooms: [room('l-room', [[0, 0], [5000, 0], [5000, 2000], [3000, 2000], [3000, 4000], [0, 4000]])] },
    { roomAreaMm2: 16000000, exclusionAreaMm2: 0, thresholdAreaMm2: 0 }, '凹角裁切与分离组件由 GEO-002 验证。'),
  fixture('F03', '斜墙房间', '一条斜边形成梯形轮廓。',
    { rooms: [room('trapezoid', [[0, 0], [4000, 0], [3000, 3000], [0, 3000]])] },
    { roomAreaMm2: 10500000, exclusionAreaMm2: 0, thresholdAreaMm2: 0 }, '斜边交点精度和允许角度待验证。'),
  fixture('F04', '含柱孔房间', '柱子作为已确认物理排除区。',
    { rooms: [west], elements: [{ id: 'column', kind: 'column', footprint: polygon(rect(1700, 1200, 600, 600)), role: 'confirmed-exclusion' }] },
    { roomAreaMm2: 12000000, exclusionAreaMm2: 360000, thresholdAreaMm2: 0 }, '参考排除后面积为 11,640,000 mm²，生产布尔运算与孔规则待验证。'),
  fixture('F05', '门洞连接双房间', '门槛跨越 200 mm 隔墙。',
    {
      rooms: [west, east],
      walls: [{ id: 'divider', axis: verticalAxis, thickness: 200 }],
      openings: [{ id: 'door', wallId: 'divider', spanMm: [1200, 2100] }],
      connections: [{ openingId: 'door', rooms: ['west', 'east'], threshold: polygon(rect(4000, 1200, 200, 900)) }],
    },
    { roomAreaMm2: 23400000, exclusionAreaMm2: 0, thresholdAreaMm2: 180000 }, '独立输入夹具，通铺域组合规则留待完整户型里程碑。'),
  {
    ...fixture('F06', '住宅与走廊', '两间房各通过门槛连接走廊。',
      {
        rooms: [west, east, hall],
        walls: [{ id: 'divider', axis: verticalAxis, thickness: 200 },
          { id: 'hall-wall', axis: [[0, 3100], [8000, 3100]], thickness: 200 }],
        openings: [{ id: 'west-door', wallId: 'hall-wall', spanMm: [800, 1700] },
          { id: 'east-door', wallId: 'hall-wall', spanMm: [5300, 6200] }],
        connections: [{ openingId: 'west-door', rooms: ['west', 'hall'], threshold: polygon(rect(800, 3000, 900, 200)) },
          { openingId: 'east-door', rooms: ['east', 'hall'], threshold: polygon(rect(5300, 3000, 900, 200)) }],
      },
      { roomAreaMm2: 33800000, exclusionAreaMm2: 0, thresholdAreaMm2: 360000 }, '分区选择、过渡及通铺域组合留待完整户型里程碑。'),
    additionalTiles: [{ id: 'tile-400x400', widthMm: 400, heightMm: 400 }],
    zones: [
      { id: 'F06-living', roomIds: ['west', 'east'], tileId: 'tile-600x300', mode: 'independent' },
      { id: 'F06-hall', roomIds: ['hall'], tileId: 'tile-400x400', mode: 'independent' },
    ] satisfies readonly DomainInput['zone'][],
  },
];

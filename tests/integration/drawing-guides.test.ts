import { expect, it } from 'vitest';
import { snapPoint } from '../../apps/web/src/snap';
import { fixtures } from '@tessora/fixtures';

it('guides parallel and perpendicular directions relative to an arbitrary existing edge', () => {
  const plan = { ...fixtures[0].input.plan, rooms: [], walls: [
    { id: 'slope', axis: [[0, 0], [4000, 2000]] as const, thickness: 200 },
  ] };
  const options = { endpoint: true, edge: true, ortho: true };
  const parallel = snapPoint([2100, 2004], plan, [[100, 1000]], 15, options);
  expect(parallel.guides[0].label).toBe('平行');
  expect(parallel.point[1] - 1000).toBeCloseTo((parallel.point[0] - 100) / 2, 8);
  const normal = snapPoint([-900, 3005], plan, [[100, 1000]], 15, options);
  expect(normal.guides[0].label).toBe('垂直');
  expect((normal.point[0] - 100) * 4000 + (normal.point[1] - 1000) * 2000).toBeCloseTo(0, 6);
  expect(snapPoint([4002, 2001], plan, [], 15, options).kind).toBe('endpoint');
});


it('projects the first vertex to the third rectangle corner without losing the current horizontal edge', () => {
  const plan = { ...fixtures[0].input.plan, rooms: [], walls: [], elements: [] };
  const options = { endpoint: true, edge: true, ortho: true };
  const draft = [[500, 500], [4500, 500], [4500, 3500]] as const;
  const corner = snapPoint([507, 3506], plan, draft, 15, options);
  expect(corner.point).toEqual([500, 3500]);
  expect(corner.guides).toContainEqual({kind: 'ortho', point: [500, 3500], segment: [[500, 500], [500, 3500]], label: '与顶点垂直对齐'});
  expect(snapPoint([507, 3506], plan, draft, 15, {...options, ortho: false}).guides).toEqual([]);
  expect(snapPoint([504, 503], plan, draft, 15, options).kind).toBe('endpoint');
});

it('uses interior corners rather than nearer wall axes when selecting a tiling boundary', () => {
  const plan = {...fixtures[0].input.plan, elements: [], walls:[{id:'w',axis:[[0,0],[4000,0]] as const,thickness:200}],
    rooms:[{...fixtures[0].input.plan.rooms[0],boundary:{outer:[[100.25,100.25],[3900,100.25],[3900,2900],[100.25,2900]] as const,holes:[]}}]};
  const options = {endpoint:true,edge:true,ortho:true};
  expect(snapPoint([8,8],plan,[],180,options).point).toEqual([0,0]);
  const inside = snapPoint([8,8],plan,[],180,options,'interior');
  expect(inside.point).toEqual([100.25,100.25]);
  expect(inside.guides[0].label).toBe('墙内角点');
  const edge = snapPoint([2000,5],plan,[],180,options,'interior');
  expect(edge.point[1]).toBeCloseTo(100.25);
  expect(edge.guides[0].label).toBe('墙内边线');
});

it('allows visible outer wall corners while excluding the hidden wall axis', () => {
  const plan = {...fixtures[0].input.plan, rooms:[], elements:[], walls:[{id:'w',axis:[[0,0],[4000,0]] as const,thickness:200}]};
  const wall = {outer:[[0,-100],[4000,-100],[4000,100],[0,100]] as const,holes:[]};
  const options = {endpoint:true,edge:true,ortho:true};
  const result = snapPoint([2,-95],plan,[],150,options,'interior',[wall]);
  expect(result.point).toEqual([0,-100]);
  expect(result.guides[0].label).toBe('墙边角点');
  expect(snapPoint([2000,5],plan,[],150,options,'interior',[wall]).point).toEqual([2000,100]);
});

it('recognizes a right-angle continuation of a slanted wall independently of general alignment', () => {
  const plan = {...fixtures[0].input.plan,rooms:[],walls:[],elements:[]};
  const options = {endpoint:false,edge:false,ortho:false,perpendicular:true};
  const points = [[1000,1000],[3000,2000]] as const;
  const result = snapPoint([2504,3002],plan,points,15,options);
  expect(result.guides[0].label).toBe('垂直 · 90°');
  expect((result.point[0]-3000)*2000+(result.point[1]-2000)*1000).toBeCloseTo(0,6);
  expect(snapPoint([2504,3002],plan,points,15,{...options,perpendicular:false}).guides).toEqual([]);
  expect(snapPoint([2500,2700],plan,points,15,options).guides).toEqual([]);
});

it('captures a perpendicular meeting point on another wall before generic edge snapping', () => {
  const plan = {...fixtures[0].input.plan,rooms:[],elements:[],walls:[{id:'target',axis:[[0,3000],[5000,3000]] as const,thickness:200}]};
  const options = {endpoint:true,edge:true,ortho:true,perpendicular:true};
  const hit = snapPoint([2010,2995],plan,[[2000,1000]],20,options);
  expect(hit.point).toEqual([2000,3000]);
  expect(hit.guides[0].label).toBe('垂直交汇 · 90°');
  expect(snapPoint([2010,2995],plan,[[2000,1000]],20,{...options,perpendicular:false}).guides[0].label).toBe('边线');
  expect(snapPoint([5500,3000],plan,[[5500,1000]],20,options).guides.some(g=>g.label?.includes('交汇'))).toBe(false);
});
it('captures the true perpendicular foot on a slanted target wall', () => {
  const plan = {...fixtures[0].input.plan,rooms:[],elements:[],walls:[{id:'slope',axis:[[0,0],[4000,2000]] as const,thickness:200}]};
  const hit = snapPoint([2004,1002],plan,[[1000,3000]],15,{endpoint:true,edge:true,ortho:true});
  expect(hit.point).toEqual([2000,1000]);
  expect(hit.guides[0].label).toBe('垂直交汇 · 90°');
});

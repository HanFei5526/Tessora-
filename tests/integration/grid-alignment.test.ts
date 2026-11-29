import { expect, it } from 'vitest';
import type { Polygon, TileInstance } from '@tessora/contracts';
import { fixtures } from '@tessora/fixtures';
import { gridWallAlignment } from '../../apps/web/src/grid-alignment';
const nominal: Polygon = {outer:[[0,0],[600,0],[600,600],[0,600]],holes:[]};
const tile: TileInstance = {id:'t', grid:[0,0], tileId:'t', localOrigin:[0,0],angleDegrees:0,nominal,components:[]};
const room = {...fixtures[0].input.plan.rooms[0], boundary:{outer:[[0,0],[4000,0],[4000,3000],[0,3000]] as const,holes:[]}};
it('aligns original tile edges to interior boundaries using a normal correction',()=>{
  const hit = gridWallAlignment([tile],[room],[6,100],8)[0];
  expect(hit.distance).toBe(6);
  expect(hit.correction[0]).toBe(-6);
  expect(gridWallAlignment([tile],[room],[0,100],0.1)[0].distance).toBe(0);
  expect(gridWallAlignment([tile],[room],[20,100],8)).toEqual([]);
});
it('does not mistake clipped edges or distant collinear extensions for original tile alignment',()=>{
  const cut = {...tile, nominal:{...nominal,outer:nominal.outer.map(([x,y])=>[x+20,y+100] as const)},components:[{id:'cut',shape:room.boundary}]};
  expect(gridWallAlignment([cut],[room],[0,0],0.1)).toEqual([]);
  expect(gridWallAlignment([tile],[room],[0,4000],8)).toEqual([]);
});

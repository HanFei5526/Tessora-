import { expect, test } from 'vitest';
import { recognizeWallRooms } from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';
import type { Point, Wall } from '@tessora/contracts';

for (const angle of [0, 0.17, 0.63, 1.2]) {
  for (const reverse of [false, true]) {
    test(`crossing grid yields 16 rooms at angle ${angle}, reverse ${reverse}`, () => {
      const transform = ([x,y]: Point): Point => [x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle)];
      const walls: Wall[] = [];
      for (let i=0;i<=4;i++) {
        walls.push({id:'v'+i,axis:[transform([i*2000,0]),transform([i*2000,8000])],thickness:120});
        walls.push({id:'h'+i,axis:[transform([0,i*2000]),transform([8000,i*2000])],thickness:120});
      }
      let counter=0;
      const result=recognizeWallRooms({...fixtures[0].input.plan,rooms:[],walls:reverse?walls.reverse():walls,openings:[],connections:[]},'grid',()=> 'g'+counter++);
      expect(result.rooms).toHaveLength(16);
    });
  }
}

for (const reverse of [false, true]) {
  test(`rough T junctions and diagonal crossing form four rooms, reverse ${reverse}`, () => {
    const axes: readonly (readonly [Point,Point])[] = [
      [[0,0],[8000,0]],[[8000,0],[8000,6000]],[[8000,6000],[0,6000]],[[0,6000],[0,0]],
      [[4000,80],[4000,5920]],[[80,80],[7920,5920]],
    ];
    const walls: Wall[]=axes.map((axis,index)=>({id:'t'+index,axis,thickness:200}));
    let counter=0;
    const result=recognizeWallRooms({...fixtures[0].input.plan,rooms:[],walls:reverse?walls.reverse():walls,openings:[],connections:[]},'rough',()=> 'r'+counter++);
    expect(result.rooms).toHaveLength(4);
  });
}

import { expect, it } from 'vitest';
import { createSpikeAdapter, spikePolicy } from '@tessora/geometry-adapter/experimental';
import { createMaterialCalculator, createStraightCoverageEngine } from '@tessora/geometry';
import { createSpatialEngine } from '@tessora/spatial';
import { fixtures } from '@tessora/fixtures';
import type { Point } from '@tessora/contracts';

it('accounts for fractional L-shaped layouts without interpreting extra stock as imbalance', async () => {
  const adapter = await createSpikeAdapter();
  const calculator = createMaterialCalculator(adapter,spikePolicy);
  for (let i=0;i<12;i++) {
    const x=.1234567+i*.013579, y=.7654321;
    const outer: Point[]=[[x,y],[x+5400.12345,y],[x+5400.12345,y+4200.76543],
      [x+2350.34567,y+4200.76543],[x+2350.34567,y+2100.45678],[x,y+2100.45678]];
    const plan={...fixtures[0].input.plan,id:'precision-room',walls:[],openings:[],connections:[],elements:[],rooms:[{id:'room',boundary:{outer,holes:[]}}]};
    const zone={id:'precision-zone',roomIds:['room'],tileId:'tile',mode:'independent' as const};
    const domain=await createSpatialEngine(adapter).buildDomain({plan,zone,policyId:spikePolicy,designRevision:'test'});
    if (!domain.ok) throw Error(JSON.stringify(domain.issues));
    const tile={id:'tile',widthMm:600,heightMm:300};
    const coverage=await createStraightCoverageEngine(adapter,4000).calculateCoverage({domain:domain.value,tile,
      layout:{pattern:'straight',angleDegrees:i%2?90:0,offsetMm:[.333333+i*17.171717,.777777+i*11.111111],jointMm:3}});
    if (!coverage.ok) throw Error(JSON.stringify(coverage.issues));
    for (const kerfMm of [0,3]) {
      const input={tile,tiles:coverage.value.tiles,kerfMm,allowRotation:true};
      const frozen=JSON.stringify(input);
      const result=calculator.calculate(input,0);
      const gap=result.stockCount*600*300-result.installedAreaMm2-result.remainingAreaMm2-result.kerfAreaMm2;
      expect(result.stockCount*600*300).toBeGreaterThan(result.installedAreaMm2);
      expect(Math.abs(gap)).toBeLessThanOrEqual(result.numericalAreaToleranceMm2);
      expect(result.numericalAreaErrorMm2).toBeCloseTo(gap,8);
      expect(result.numericalAreaToleranceMm2).toBeLessThan(180);
      expect(result.allocations.length).toBe(coverage.value.tiles.reduce((n,t)=>n+t.components.length,0));
      expect(JSON.stringify(input)).toBe(frozen);
      const forged=structuredClone(result.allocations);
      const available=forged.find(a=>a.residuals.length);
      if (available) {
        const bad=available.residuals[0].shape as {outer:Point[];holes:Point[][]};
        bad.outer=[[0,0],[600,0],[600,300],[0,300]];
        expect(()=>calculator.verify(input,forged)).toThrow();
      }
    }
  }
});

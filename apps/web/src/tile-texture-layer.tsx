import type { MaterialEstimate } from '@tessora/geometry';
import { useId } from 'react';
import type { TileInstance, TileSpec, Polygon } from '@tessora/contracts';
import { textureMappingForTile,textureMappingForAllocation } from '@tessora/geometry';
import { matchingSurfaces } from './tile-surfaces';
import type { SurfaceProject } from './tile-surfaces';
export interface TextureAssignment {readonly tileInstanceId:string;readonly faceId:string}
const shapePath=(shape:Polygon)=>[shape.outer,...shape.holes].map(ring=>'M '+ring.map(([x,y])=>`${x},${-y}`).join(' L ')+' Z').join(' ');
export function TileTextureLayer({zoneId,tiles,tile,surfaces,assignments,estimate}:{readonly zoneId:string;readonly tiles:readonly TileInstance[];readonly tile:TileSpec;readonly surfaces:SurfaceProject|undefined;readonly assignments?:readonly TextureAssignment[];readonly estimate?:MaterialEstimate}){
  const prefix=useId().replace(/:/g,'');
  const faces=matchingSurfaces(surfaces,tile,zoneId);
  if(!surfaces?.enabled||!faces.length)return null;
  return <g className="tile-texture-layer" pointerEvents="none" aria-hidden="true">
    {tiles.map((instance,index)=>{
      const assignment=assignments?.find(item=>item.tileInstanceId===instance.id);
      const face=faces.find(item=>item.id===assignment?.faceId)??faces[index%faces.length];
      return instance.components.map((component,pieceIndex)=>{
        const clipId=`${prefix}-${index}-${pieceIndex}`;
        const allocation=estimate?.allocations.find(item=>item.demandId===JSON.stringify([instance.id,component.id]));
        const actualFace=faces.find(item=>item.id===allocation?.faceId)??face;
        let mapping;
        try{
          if(allocation?.faceId&&!faces.some(item=>item.id===allocation.faceId))throw Error('砖面来源已失效');
          mapping=allocation?textureMappingForAllocation(allocation,component.shape,tile):textureMappingForTile(instance,tile,component.shape);
        }catch{
          const p=component.shape.outer[0];
          return <text key={component.id} className="texture-error" x={p[0]} y={-p[1]} fontSize={Math.max(tile.widthMm,tile.heightMm)*.055}>纹理来源失效，请重新核算</text>;
        }
        const [a,b,c,d,e,f]=mapping.imageToWorld;
        const transform=`matrix(${a} ${-b} ${c} ${-d} ${e} ${-f})`;
        return <g key={component.id} data-face-id={actualFace.id} data-source-tile={allocation?.rootId??instance.id} data-reused={allocation?allocation.sourceId!==allocation.rootId:false} data-component={component.id}>
          <defs><clipPath id={clipId} clipPathUnits="userSpaceOnUse"><path d={shapePath(component.shape)} clipRule="evenodd" fillRule="evenodd"/></clipPath></defs>
          <g clipPath={`url(#${clipId})`}><image href={actualFace.imageUrl} x={0} y={0} width={tile.widthMm} height={tile.heightMm} transform={transform} preserveAspectRatio="none"/></g>
          <path className="texture-tile-outline" d={shapePath(component.shape)} fill="none" fillRule="evenodd" vectorEffect="non-scaling-stroke"/>
        </g>;
      });
    })}
  </g>;
}

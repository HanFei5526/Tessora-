import type { PatternMetric,DesignStrategy } from '@tessora/design';
import type { MaterialEstimate } from '@tessora/geometry';
import type { TileSurface } from './tile-surfaces';
import type { DoorwayFloorTarget } from '@tessora/spatial';
export interface PatternSearchInput {
 readonly faces:readonly Omit<TileSurface,'originalUrl'|'imageUrl'>[];
 readonly strategy:DesignStrategy;readonly kerfMm:number;readonly allowMaterialRotation:boolean;
 readonly referenceDirectionDeg?:number;readonly allowedDirections?:readonly number[];readonly maxLayouts?:number;
 readonly doorways?: readonly DoorwayFloorTarget[];
 readonly includeAlternatives?: boolean;
 readonly goals?: readonly string[];
 readonly limits?: {
   readonly maxStockCount?: number;
   readonly minFullTileCoverage?: number;
   readonly minEdgeWidthMm?: number;
 };
}
export interface PatternLayoutView {
 readonly materialOptions?:{readonly kerfMm:number;readonly allowRotation:boolean};
 readonly surfaceRevision:string;readonly strategy:DesignStrategy;
 readonly assignments:readonly {readonly tileInstanceId:string;readonly faceId:string}[];
 readonly metrics:readonly PatternMetric[];
 readonly values:Readonly<Record<string,number|null>>;
 readonly material?:MaterialEstimate;
 readonly unavailableObjectives:readonly string[];
}

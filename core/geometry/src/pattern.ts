import type { PatternEdge, PatternFaceFeatures, PatternRGB, QuarterTurn, TileSpec } from '@tessora/contracts';

export interface PatternPixelImage { readonly faceId: string; readonly width: number; readonly height: number; readonly data: ArrayLike<number> }
export const patternAnalysisVersion = 'geo-009-gst-rgb-1';
const angles: readonly QuarterTurn[] = [0,90,180,270];
const unit = (n: number) => Math.max(0,Math.min(1,n));
const axisAngle = (n: number) => ((n%180)+180)%180;
function sourceUV(u:number,v:number,rotation:QuarterTurn):readonly [number,number] {
 return rotation===90?[1-v,u]:rotation===180?[1-u,1-v]:rotation===270?[v,1-u]:[u,v];
}
function pixel(image:PatternPixelImage,u:number,v:number):PatternRGB {
 const x=Math.max(0,Math.min(image.width-1,Math.round(u*(image.width-1))));
 const y=Math.max(0,Math.min(image.height-1,Math.round(v*(image.height-1))));
 const index=(y*image.width+x)*4;
 return [image.data[index]/255,image.data[index+1]/255,image.data[index+2]/255];
}
function validateImage(image:PatternPixelImage) {
 if(!image.faceId.trim()||!Number.isSafeInteger(image.width)||!Number.isSafeInteger(image.height)||image.width<3||image.height<3
  ||image.width*image.height>4_194_304||image.data.length!==image.width*image.height*4)throw Error('花纹图片须为3像素以上、最多4194304像素的完整RGBA数据。');
 // No DOM, no color-profile or perspective inference: the app must confirm the face rectangle.
 for(let i=0;i<image.data.length;i++){const n=image.data[i];if(!Number.isFinite(n)||n<0||n>255)throw Error('图片像素无效。');if(i%4===3&&n<250)throw Error('请先确认不含透明背景的完整砖面。');}
}
/** Global gradient structure tensor; direction is an image-plane axis (X right / Y down). */
export function analyzePatternPixels(image:PatternPixelImage):PatternFaceFeatures {
 validateImage(image);
 const grey=(x:number,y:number)=>{const i=(y*image.width+x)*4;return (.2126*image.data[i]+.7152*image.data[i+1]+.0722*image.data[i+2])/255;};
 let xx=0,xy=0,yy=0,count=0;
 const stride=Math.max(1,Math.ceil(Math.sqrt(image.width*image.height/65_536)));
 for(let y=1;y<image.height-1;y+=stride)for(let x=1;x<image.width-1;x+=stride){
  // Reject transparent neighborhoods, which have no verified face color.
  if([[x,y],[x-1,y],[x+1,y],[x,y-1],[x,y+1]].some(([a,b])=>image.data[(b*image.width+a)*4+3]<250))continue;
  const gx=(grey(x+1,y)-grey(x-1,y))/2,gy=(grey(x,y+1)-grey(x,y-1))/2;
  xx+=gx*gx;xy+=gx*gy;yy+=gy*gy;count++;
 }
 const trace=xx+yy,gradientEnergy=count?trace/count:0;
 const directionStrength=trace>1e-12?unit(Math.hypot(xx-yy,2*xy)/trace):0;
 const dominantDirectionDeg=gradientEnergy>1e-10&&directionStrength>=.15?axisAngle(Math.atan2(2*xy,xx-yy)*90/Math.PI+90):null;
 const confidence=dominantDirectionDeg===null?0:unit(directionStrength*Math.min(1,Math.sqrt(gradientEnergy)*8));
 const edge=(name:PatternEdge)=>Array.from({length:32},(_,i)=>{const t=i/31;return pixel(image,name==='left'?0:name==='right'?1:t,name==='top'?0:name==='bottom'?1:t);});
 const rotationSimilarity={} as Record<QuarterTurn,number>;
 for(const angle of angles){let error=0;for(let y=0;y<24;y++)for(let x=0;x<24;x++){
  const u=(x+.5)/24,v=(y+.5)/24,p=pixel(image,u,v),[a,b]=sourceUV(u,v,angle),q=pixel(image,a,b);
  error+=(p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2;
 }rotationSimilarity[angle]=unit(1-Math.sqrt(error/(24*24*3)));}
 return {faceId:image.faceId,analysisVersion:patternAnalysisVersion,widthPx:image.width,heightPx:image.height,
  dominantDirectionDeg,directionStrength,gradientEnergy,confidence,source:'image-inferred',
  edgeSamples:{top:edge('top'),right:edge('right'),bottom:edge('bottom'),left:edge('left')},rotationSimilarity,continuity:'unknown'};
}
function sampleEdge(features:PatternFaceFeatures,u:number,v:number):PatternRGB {
 const edge:PatternEdge=u===0?'left':u===1?'right':v===0?'top':'bottom';
 const values=features.edgeSamples[edge],t=edge==='left'||edge==='right'?v:u;
 if(!values.length||values.length>1024||values.some(rgb=>rgb.length!==3||rgb.some(n=>!Number.isFinite(n)||n<0||n>1)))throw Error('缺少有效的砖面边缘数据。');
 return values[Math.min(values.length-1,Math.round(t*(values.length-1)))];
}
/** Samples run left-to-right for top/bottom and top-to-bottom for left/right. */
export function rotatedPatternEdge(features:PatternFaceFeatures,rotation:QuarterTurn,edge:PatternEdge):readonly PatternRGB[] {
 if(!angles.includes(rotation))throw Error('纹理旋转须为直角。');
 return Array.from({length:32},(_,i)=>{const t=i/31,[u,v]=sourceUV(edge==='left'?0:edge==='right'?1:t,edge==='top'?0:edge==='bottom'?1:t,rotation);return sampleEdge(features,u,v);});
}
/** An observed RGB edge discrepancy, NOT a declared factory seamless relationship. */
export function comparePatternEdges(first:PatternFaceFeatures,firstRotation:QuarterTurn,firstEdge:PatternEdge,
 second:PatternFaceFeatures,secondRotation:QuarterTurn,secondEdge:PatternEdge):{state:'measured';meanAbsoluteDifference:number;similarity:number;relationship:'unknown'} {
 const a=rotatedPatternEdge(first,firstRotation,firstEdge),b=rotatedPatternEdge(second,secondRotation,secondEdge);
 let error=0;for(let i=0;i<a.length;i++)for(let c=0;c<3;c++)error+=Math.abs(a[i][c]-b[i][c]);
 const meanAbsoluteDifference=error/(a.length*3);
 return {state:'measured',meanAbsoluteDifference,similarity:unit(1-meanAbsoluteDifference),relationship:'unknown'};
}
/** Image-plane angle -> material X-right/Y-up, respecting physical/pixel aspect ratio. */
export function patternDirectionInMaterial(features:PatternFaceFeatures,tile:TileSpec):number|null {
 if(features.dominantDirectionDeg===null)return null;
 if(![tile.widthMm,tile.heightMm,features.widthPx,features.heightPx].every(n=>Number.isFinite(n)&&n>0))throw Error('砖面尺寸无效。');
 const radians=features.dominantDirectionDeg*Math.PI/180;
 return axisAngle(Math.atan2(-Math.sin(radians)*tile.heightMm/features.heightPx,Math.cos(radians)*tile.widthMm/features.widthPx)*180/Math.PI);
}

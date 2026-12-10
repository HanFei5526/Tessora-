import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { TileSpec } from '@tessora/contracts';
import { analyzePatternPixels } from '@tessora/geometry';
import { processSurface } from './tile-surfaces';
import type { SurfaceProject, TileSurface, ConfirmedSurfaceProperties } from './tile-surfaces';

export function SurfacePanel({project,tile,busy,onChange}:{readonly project:SurfaceProject|undefined;readonly tile:TileSpec;readonly busy:boolean;readonly onChange:(value:SurfaceProject)=>void}){
  const input=useRef<HTMLInputElement>(null);
  const alive=useRef(true);
  useEffect(()=>()=>{alive.current=false;},[]);
  const [selected,setSelected]=useState('');const [pending,setPending]=useState(false);const [error,setError]=useState('');
  const faces=project?.faces??[];const face=faces.find(item=>item.id===selected)??faces[0];
  const [cropDraft,setCropDraft]=useState<{id:string;x:string;y:string;width:string;height:string;rotation:string;kind:ConfirmedSurfaceProperties['kind'];rotations:number[];number:string;direction:string}>();
  const edit=cropDraft?.id===face?.id?cropDraft:face?{id:face.id,x:String(face.crop.x*100),y:String(face.crop.y*100),width:String(face.crop.width*100),height:String(face.crop.height*100),rotation:String(face.rotationDegrees),kind:face.confirmed?.kind??'unknown',rotations:[...(face.confirmed?.allowedRotations??[0])],number:face.confirmed?.number??'',direction:face.confirmed?.primaryDirectionDegrees===undefined?'':String(face.confirmed.primaryDirectionDegrees)}:undefined;
  function patch(values:Partial<NonNullable<typeof edit>>){if(edit)setCropDraft({...edit,...values});}
  async function upload(files:FileList|null){
    if(!files?.length)return;setError('');
    if(files.length+faces.length>16){setError('当前项目最多保存16张砖面，请分批整理。');return;}
    setPending(true);
    try{
      const added:TileSurface[]=[];
      for(const file of Array.from(files)){
        if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error('请使用8 MB以内的PNG、JPEG或WebP砖面图片。');
        const originalUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('图片读取失败。'));reader.readAsDataURL(file);});
        const crop={x:0,y:0,width:1,height:1};const image=await processSurface(originalUrl,crop,0);const id=crypto.randomUUID();
        const features=analyzePatternPixels({faceId:id,width:image.pixels.width,height:image.pixels.height,data:image.pixels.data});
        added.push({id,name:file.name,tileId:tile.id,widthMm:tile.widthMm,heightMm:tile.heightMm,originalUrl,imageUrl:image.imageUrl,imageWidth:image.imageWidth,imageHeight:image.imageHeight,crop,rotationDegrees:0,features});
      }
      if(!alive.current)return;
      onChange({faces:[...faces,...added],enabled:project?.enabled??true});setSelected(added[0].id);setCropDraft(undefined);
    }catch(failure){setError(failure instanceof Error?failure.message:'砖面上传失败。');}finally{setPending(false);if(input.current)input.current.value='';}
  }
  async function confirm(event:FormEvent){
    event.preventDefault();if(!face||!edit)return;setError('');setPending(true);
    try{
      if(!edit.rotations.length)throw Error('请至少确认一个允许的铺贴旋转方向。');
      const crop={x:Number(edit.x)/100,y:Number(edit.y)/100,width:Number(edit.width)/100,height:Number(edit.height)/100};
      const image=await processSurface(face.originalUrl,crop,Number(edit.rotation));
      const features=analyzePatternPixels({faceId:face.id,width:image.pixels.width,height:image.pixels.height,data:image.pixels.data});
      const direction=edit.direction.trim()===''?undefined:Number(edit.direction);
      if(direction!==undefined&&!Number.isFinite(direction))throw Error('请填写有效的纹理方向。');
      const next:TileSurface={...face,imageUrl:image.imageUrl,imageWidth:image.imageWidth,imageHeight:image.imageHeight,crop,rotationDegrees:Number(edit.rotation),tileId:tile.id,widthMm:tile.widthMm,heightMm:tile.heightMm,features,
        confirmed:{source:'user-confirmed',kind:edit.kind,allowedRotations:edit.rotations,number:edit.number.trim()||undefined,primaryDirectionDegrees:direction}};
      if(!alive.current)return;
      onChange({faces:faces.map(item=>item.id===face.id?next:item),enabled:project?.enabled??true});setCropDraft(undefined);
    }catch(failure){setError(failure instanceof Error?failure.message:'砖面确认失败。');}finally{setPending(false);}
  }
  return <div className="surface-panel-inline">
    <div className="surface-inline-head">
      <span className="inline-group-label">砖面纹理</span>
      <div className="surface-inline-actions">
        {faces.length>0&&<label className="switch-row compact"><span>画布显示</span><input type="checkbox" checked={project?.enabled??true} onChange={event=>onChange({faces,enabled:event.target.checked})}/></label>}
        <button type="button" className="chip-action surface-upload-btn" disabled={busy||pending} onClick={()=>input.current?.click()}>{pending?'处理中…':faces.length>0?'添加砖面':'上传砖面图片'}</button>
      </div>
    </div>
    <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={event=>void upload(event.target.files)} />
    {face&&edit&&<div className="surface-face-card">
      <div className="surface-thumb-row">
        <img className="surface-preview" src={face.imageUrl} alt={'砖面预览 '+face.name}/>
        <div className="surface-thumb-meta">
          <select aria-label="选择砖面" value={face.id} onChange={event=>{setSelected(event.target.value);setCropDraft(undefined);}}>{faces.map(item=><option key={item.id} value={item.id}>{item.name}{item.confirmed?' · 已确认':' · 待确认'}</option>)}</select>
          <p className="muted">主方向 {face.features?.dominantDirectionDeg==null?'未确定':Math.round(face.features.dominantDirectionDeg)+'°'} · 对应 {tile.widthMm}×{tile.heightMm} mm</p>
        </div>
      </div>
      <details className="quiet-fold">
        <summary>裁剪与纹理参数</summary>
        <form onSubmit={confirm}>
          <fieldset disabled={busy||pending}>
            <div className="fields">
              <label>裁剪左侧（%）<input aria-label="砖面裁剪X" type="number" min="0" max="99.9" step="any" value={edit.x} onChange={event=>patch({x:event.target.value})}/></label>
              <label>裁剪顶部（%）<input aria-label="砖面裁剪Y" type="number" min="0" max="99.9" step="any" value={edit.y} onChange={event=>patch({y:event.target.value})}/></label>
              <label>裁剪宽度（%）<input aria-label="砖面裁剪宽度" type="number" min=".1" max="100" step="any" value={edit.width} onChange={event=>patch({width:event.target.value})}/></label>
              <label>裁剪高度（%）<input aria-label="砖面裁剪高度" type="number" min=".1" max="100" step="any" value={edit.height} onChange={event=>patch({height:event.target.value})}/></label>
              <label>图片校正旋转<select value={edit.rotation} onChange={event=>patch({rotation:event.target.value})}>{[...new Set([0,90,180,270,...edit.rotations])].sort((a,b)=>a-b).map(angle=><option key={angle} value={angle}>{angle}°</option>)}</select></label>
              <label>确认花纹类型<select value={edit.kind} onChange={event=>patch({kind:event.target.value as ConfirmedSurfaceProperties['kind']})}><option value="unknown">未确定</option><option value="uniform">纯色均质</option><option value="random">随机纹理</option><option value="directional">木纹等方向纹理</option><option value="stone">石纹</option><option value="geometric">几何图案</option><option value="numbered">编号砖面</option></select></label>
              <label>砖面编号<input value={edit.number} onChange={event=>patch({number:event.target.value})}/></label>
              <label>确认纹理方向（°，可空）<input type="number" step="any" value={edit.direction} onChange={event=>patch({direction:event.target.value})}/></label>
            </div>
            <p className="muted">方向性 {face.features?.directionStrength.toFixed(2)??'待分析'} · 证据强度 {face.features?.confidence.toFixed(2)??'待分析'}。裁剪不校正透视，确认范围为单砖规格。</p>
            <div className="zone-quick-actions">
              <button className="primary" type="submit">确认砖面与当前规格</button>
              <button type="button" className="chip-action danger" onClick={()=>{onChange({faces:faces.filter(item=>item.id!==face.id),enabled:project?.enabled??true});setCropDraft(undefined);}}>移除此砖面</button>
            </div>
          </fieldset>
        </form>
      </details>
    </div>}
    {error&&<p role="alert" className="warn-text">{error}</p>}
  </div>;
}

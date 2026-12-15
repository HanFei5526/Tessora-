import type {FloorPlan,Ring} from '@tessora/contracts'
import {axis,bounds,center,holes,section,useGeometry,type Details} from './building'
import {polygonPath} from './plan-preview'
import {useMemo} from 'react'
import './drawing.css'

const area=(r:Ring)=>Math.abs(r.reduce((s,[x,y],i)=>{const [a,b]=r[(i+1)%r.length];return s+x*b-y*a},0)/2)
export function Drawing({plan:p,size:s,details:d}:{plan:FloorPlan;size:number;details:Details}){
 const geo=useGeometry()
 const cuts=useMemo(()=>{try{return geo?section(p,geo,d):[]}catch(e){return String(e)}},[geo,p,d])
 const extent=bounds([...p.rooms.flatMap(r=>r.boundary.outer),...p.walls.flatMap(w=>w.axis)])
 function dim(x:number,y:number,a:number,n:number,offset:number){
 if(n<3*s)return null
 const k=s*.28,side=Math.cos(a)<-1e-6||Math.abs(Math.cos(a))<1e-6&&a<0?-1:1
 return <g transform={`translate(${x} ${-y}) rotate(${-a*180/Math.PI}) translate(0 ${offset})`}>
 <path stroke="#777" d={`M0 0H${n} M0 ${-2*k}v${4*k} M${n} ${-2*k}v${4*k} M${-k} ${k}l${2*k} ${-2*k} M${n-k} ${k}l${2*k} ${-2*k}`}/>
 <text transform={`translate(${n/2} ${-.32*s}) rotate(${side===1?0:180})`}>{Math.round(n)}</text></g>
 }
 return <g className="paper-lines" pointerEvents="none" fontSize={s} textAnchor="middle" fill="none">
 {typeof cuts==='string'?<text x={extent.x+extent.w/2} y={-extent.y} style={{fill:'red'}}>{cuts}</text>:cuts.map((c,i)=><path key={i} className="cut" d={polygonPath(c)} fillRule="evenodd"/>)}
 {p.walls.map(w=>{
 const {x,y,a,length}=axis(w),h=w.thickness/2,os=holes(p,w,d)
 return <g key={w.id}>
 {dim(x,y,a,length,-h-s*1.35)}
 <g transform={`translate(${x} ${-y}) rotate(${-a*180/Math.PI})`} stroke="#333">
 {os.map(o=>{
 const [l,r]=o.spanMm,n=r-l,f=o.frame,b=n-2*f
 return <g key={o.id}>
 {dim(l,0,0,n,h+1.55*s)}
 <g transform={`translate(${o.reverse?r:l} 0) scale(${o.reverse?-1:1} ${o.flip?-1:1})`}>
 <rect y={-h} width={f} height={2*h}/><rect x={n-f} y={-h} width={f} height={2*h}/>
 {o.pane?<path d={`M${f} -30h${b} M${f} 0h${b} M${f} 30h${b} M${n/2} -30v60`}/>:<>
 <rect x={f} y={-h-b} width={36} height={b}/>
 <path stroke="#777" strokeDasharray="4 2" d={`M${f} ${-h-b}a${b} ${b} 0 0 1 ${b} ${b}`}/></>}
 </g></g>
 })}
 </g></g>
 })}
 {p.rooms.map((r,i)=>{
 const [x,y]=center(r),box=bounds(r.boundary.outer)
 const m=(area(r.boundary.outer)-r.boundary.holes.reduce((v,h)=>v+area(h),0))/1e6
 return box.w>5*s&&box.h>3*s?<g key={r.id}><text x={x} y={-y} fontSize={s*1.16}>{r.name||'房间 '+(i+1)}</text>
 <text x={x} y={-y+s*1.55}>{m.toFixed(2)} m²</text></g>:null
 })}
 {p.rooms.length>1&&dim(extent.x,extent.y,0,extent.w,4*s)}
 {p.rooms.length>1&&dim(extent.x,extent.y,Math.PI/2,extent.h,-4*s)}
 </g>
}

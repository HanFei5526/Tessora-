import type { ProductPage } from './product-navigation';

export const stages = [
  {id:'spatial',name:'户型设计',en:'SPACE PLANNING',desc:'自主绘制户型、墙体、门窗与家具布局'},
  {id:'tiling',name:'瓷砖铺贴',en:'TILE DESIGN',desc:'瓷砖选材、铺贴规则与用量统计'},
  {id:'color',name:'色彩搭配',en:'COLOR DESIGN',desc:'空间配色、材质组合与方案对比'},
  {id:'render',name:'渲染出图',en:'RENDER STUDIO',desc:'相机、灯光与专业高清效果图'},
] as const;
export type Stage = typeof stages[number]['id'];

const pages = [
  ['home','工作台','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  ['projects','我的项目','M2 6V4h7l3 3h10v13H2zM2 10h20'],
  ['assets','资产资源','M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10'],
  ['materials','材质资源','M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5'],
  ['renders','渲染作品','M2 4h20v16H2zM2 17l6-6 5 5 3-3 6 6M17 9a1 1 0 1 0-2 0 1 1 0 1 0 2 0'],
] as const;

export function Sidebar({page,navigate}:{page:ProductPage;navigate:(next:ProductPage)=>void}) {
  return <nav aria-label="工作台导航"><small>WORKSPACE</small>
    {pages.map(([id,label,path])=><button key={id} aria-current={page===id?'page':undefined} onClick={()=>navigate(id)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d={path}/></svg>{label}
    </button>)}
  </nav>;
}

export function StageArt({index}:{index:number}) {
  return <svg aria-hidden="true" viewBox="0 0 140 112" fill="none" stroke="#525960" strokeLinejoin="round">
    {index===0 && <>
      <path fill="#f5f5f3" strokeWidth="3" d="M14 24h112v76H14zM78 24v28m0 15v33M78 61h48M14 73h25m16 0h23"/>
      <path d="M14 16V8m112 8V8M10 12h120M39 73V57a16 16 0 0 1 16 16M78 52h15a15 15 0 0 1-15 15"/>
      <path fill="#d4dff2" d="M21 31h41v13H21zM86 71h33v23H86zM32 49h20v9H32z"/>
    </>}
    {index===1 && <g transform="translate(70 10) matrix(1 .55 -1 .55 0 0)">
      {Array.from({length:16},(_,i)=><rect key={i} x={i%4*16} y={Math.floor(i/4)*16-(i===6?11:0)} width="15" height="15" fill={i===6?'#859fd3':i%3?'#f0ede8':'#dcd5ca'} transform={i===6?'translate(-11 0)':undefined}/>)}
    </g>}
    {index===2 && ['#859b99','#c1c6b3','#e7d4bc','#ba8166'].map((color,i)=>
      <g key={color} transform={'rotate('+(i*28-40)+' 62 90)'}><rect x="46" y="9" width="32" height="96" rx="3" fill="white"/><path fill={color} stroke="none" d="M48 11h28v56H48z"/><circle cx="62" cy="90" r="3"/></g>)}
    {index===3 && <>
      <path fill="#e6e7e6" d="M12 92h117L92 60H45z"/><path fill="#f6f5f1" d="M12 92V20h117v72L92 60H45z"/>
      <path fill="#d9e3f3" d="M45 60V20h47v40zM68 20v40"/><path fill="#bec7d5" d="M45 60h47l23 20H68z"/>
      <circle cx="86" cy="69" r="18" fill="#fafafa"/><path fill="#c7c5bf" stroke="none" d="M98 56a17.5 17.5 0 1 1-28 21Q98 82 98 56"/>
      <path d="M4 28V12h16m101 0h16v16M4 84v16h16m101 0h16V84"/>
    </>}
  </svg>;
}

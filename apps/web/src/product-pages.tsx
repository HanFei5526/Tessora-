import { useState } from 'react';
import type { ProjectRecord } from './project-repository';
import { polygonPath, previewBox } from './plan-preview';

import type { ProductPage as Page } from './product-navigation';
import { stages, type Stage, Sidebar, StageArt } from './studio-navigation';
import { FurnitureLibrary } from './furniture-library';
import materials from './local-materials.json';
import { RenderGallery } from './tre';
type Action = 'open' | 'rename' | 'copy' | 'delete' | 'restore' | 'purge';

function ProjectThumbnail({ project }: { project: ProjectRecord }) {
  const rooms = project.file.draft.plan.rooms;
  return <svg className="project-thumbnail" viewBox={previewBox(rooms.map(room=>room.boundary))} aria-label={project.name+'真实空间缩略图'} role="img">
    {rooms.map(room=><path key={room.id} d={polygonPath(room.boundary)} fill="#f8fafc" fillRule="evenodd" stroke="#424955" strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>)}
    {!rooms.length && <text x="3000" y="-2250" textAnchor="middle" fontSize="180" fill="#7c848c">尚未绘制空间</text>}
  </svg>;
}

export function ProductPages({activeName,onStage,page,projects,onNavigate,onCreate,onManage,onImport}:{
  activeName?:string; onStage:(id:Stage)=>void; page:Page; projects:readonly ProjectRecord[]; onNavigate:(page:Page)=>void; onCreate:()=>void;
  onManage:(action:Action,project:ProjectRecord)=>void; onImport:()=>void;
}) {
  const [showDeleted,setShowDeleted]=useState(false);
  const [query,setQuery]=useState('');
  const sorted=[...projects].filter(p=>Boolean(p.deletedAt)===showDeleted&&p.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const cards=(items:readonly ProjectRecord[])=><div className="project-cards">{items.map(project=>{
    const roomCount = project.file.draft.plan.rooms.length;
    return <article className="project-card" key={project.id}>
    <button className="project-open" disabled={!!project.deletedAt} onClick={()=>onManage('open',project)}>
      <ProjectThumbnail project={project}/>
      <div className="project-card-meta">
        <strong>{project.name}</strong>
        <span className="project-room-badge">{roomCount ? `${roomCount} 个房间` : '空白'}</span>
      </div>
    </button>
    <p>{new Date(project.updatedAt).toLocaleString('zh-CN')}</p>
    {page==='projects' && <details className="card-options">
      <summary aria-label={project.name+'的操作'} title="项目操作">•••</summary>
      <div className="project-card-actions">{(project.deletedAt?(['restore','purge'] as const):(['rename','copy','delete'] as const)).map(action=><button key={action} className={action==='delete'||action==='purge'?'danger-action':undefined} onClick={()=>onManage(action,project)}>{{open:'打开',rename:'重命名',copy:'复制',delete:'删除',restore:'恢复',purge:'永久删除'}[action]}</button>)}</div>
    </details>}
  </article>;
  })}</div>;
  const recent = projects.filter(p=>!p.deletedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,3);
  const target = activeName || recent[0]?.name;
  return <main className="product-pages dashboard">
    <Sidebar page={page} navigate={onNavigate}/>
    <article>
    {page==='home' ? <>
      <div className="page-section-heading">
        <h1>工作台</h1>
        <div className="page-actions"><button onClick={onImport}>导入项目</button><button className="primary" onClick={onCreate}>＋ 新建项目</button></div>
      </div>
      {target && <p className="stage-target">当前项目 · {target}</p>}
      <div className="stage-grid">{stages.map(({id,name,desc},i)=>
        <button key={id} className="stage-card" title={desc} onClick={()=>onStage(id)}>
          <StageArt index={i}/><b>{name}</b>
        </button>)}</div>
      <section className="recent-projects"><div className="page-section-heading"><h2>最近项目</h2><button onClick={()=>onNavigate('projects')}>全部项目 →</button></div>
        {recent.length?cards(recent):<div className="project-empty">暂无项目</div>}
      </section>
    </>:page==='renders'?<><h1>渲染作品</h1><RenderGallery/></>:page==='assets'||page==='materials'?<>
      <h1>{page==='assets'?'资产资源':'材质资源'}</h1>
      <p>在{page==='assets'?'户型设计的家具布局':'色彩搭配'}中使用这些资源。</p>
      {page==='assets'?<FurnitureLibrary/>:<div className="asset-grid">{materials.map(item=>
        <figure key={item.id}><img loading="lazy" src={item.preview} alt=""/><figcaption>{item.name}</figcaption></figure>)}</div>}
    </>:<>
      <div className="page-section-heading"><h1>我的项目</h1><div className="page-actions"><button onClick={onImport}>导入项目</button><button className="primary" onClick={onCreate}>＋ 新建项目</button></div></div>
      <div className="library-filter"><div><button aria-pressed={!showDeleted} onClick={()=>setShowDeleted(false)}>全部设计</button><button aria-pressed={showDeleted} onClick={()=>setShowDeleted(true)}>回收站</button></div><input type="search" aria-label="搜索项目" placeholder="搜索项目名称" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      {sorted.length?cards(sorted):<div className="project-empty"><p>{showDeleted?'回收站为空':'这里还没有匹配的项目。'}</p><button onClick={onCreate}>新建项目</button></div>}
      <p className="library-note">项目保存在本地浏览器，可在工作台导出备份。</p>
    </>}
  </article></main>;
}

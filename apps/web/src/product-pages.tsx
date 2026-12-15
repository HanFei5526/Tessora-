import { useEffect, useRef, useState } from 'react';
import type { ProjectRecord } from './project-repository';
import { polygonPath, previewBox } from './plan-preview';

type Page = 'home' | 'projects' | 'studio';
type Action = 'open' | 'rename' | 'copy' | 'delete' | 'restore' | 'purge';

function ProjectThumbnail({ project }: { project: ProjectRecord }) {
  const rooms = project.file.draft.plan.rooms;
  return <svg className="project-thumbnail" viewBox={previewBox(rooms.map(room=>room.boundary))} aria-label={project.name+'真实空间缩略图'} role="img">
    {rooms.map(room=><path key={room.id} d={polygonPath(room.boundary)} fill="#f8fafc" fillRule="evenodd" stroke="#424955" strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>)}
    {!rooms.length && <text x="3000" y="-2250" textAnchor="middle" fontSize="180" fill="#7c848c">尚未绘制空间</text>}
  </svg>;
}

export function ProductPages({page,projects,onNavigate,onCreate,onManage,onImport}:{
  page:Page; projects:readonly ProjectRecord[]; onNavigate:(page:Page)=>void; onCreate:()=>void;
  onManage:(action:Action,project:ProjectRecord)=>void; onImport:()=>void;
}) {
  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = pageRef.current;
    if (page !== 'home' || !root || !('IntersectionObserver' in window) ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const sections = Array.from(root.querySelectorAll<HTMLElement>('.home-heading, .product-card, .recent-projects'));
    const rootBottom = root.getBoundingClientRect().bottom;
    const belowFold = sections.filter(section => section.getBoundingClientRect().top >= rootBottom - 12);
    if (!belowFold.length) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute('data-reveal', 'visible');
        observer.unobserve(entry.target);
      }
    }, { root, threshold: 0.08, rootMargin: '0px 0px -24px 0px' });
    belowFold.forEach(section => {
      section.dataset.reveal = 'pending';
      observer.observe(section);
    });
    const revealFocused = (event: FocusEvent) => {
      const section = (event.target as Element).closest<HTMLElement>('[data-reveal]');
      if (section) section.dataset.reveal = 'visible';
    };
    root.addEventListener('focusin', revealFocused);
    return () => {
      observer.disconnect();
      root.removeEventListener('focusin', revealFocused);
      belowFold.forEach(section => section.removeAttribute('data-reveal'));
    };
  }, [page]);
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
    <p>{new Date(project.updatedAt).toLocaleString('zh-CN')} · {project.deletedAt?'回收站':'已保存'}</p>
    <div className="project-card-actions">{(project.deletedAt?(['restore','purge'] as const):(['open','rename','copy','delete'] as const)).map(action=><button key={action} className={action==='delete'||action==='purge'?'danger-action':undefined} onClick={()=>onManage(action,project)}>{{open:'打开',rename:'重命名',copy:'复制',delete:'删除',restore:'恢复',purge:'永久删除'}[action]}</button>)}</div>
  </article>;
  })}</div>;
  return <main ref={pageRef} tabIndex={-1} className={'product-pages '+(page==='home'?'home-page':'')}>
    {page==='home' ? <>
      <div className="home-heading"><div><p className="eyebrow">TESSORA / EVERYDAY MODERN</p><h1>把喜欢的生活，<br/>设计进你的家。</h1><p>从空间建模到铺贴设计，亲手规划你的家。</p><button className="primary home-start" onClick={onCreate}>开始设计 →</button></div></div>
      <div className="product-cards"><article className="product-card is-featured">
        <img src="/design/composition.svg" alt="瓷砖铺贴构成示意"/>
        <div className="product-card-title"><h2>瓷砖铺贴</h2></div>
        <p>自由建模 · 真实铺贴 · 材料核算</p>
        <button className="secondary-action" onClick={onCreate}>进入瓷砖铺贴 →</button>
      </article></div>
      <section className="recent-projects"><div className="page-section-heading"><h2>最近设计</h2><button onClick={()=>onNavigate('projects')}>全部项目 →</button></div>
        {projects.some(p=>!p.deletedAt)?cards([...projects].filter(p=>!p.deletedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,3)):<div className="project-empty"><p>从一个属于你的空间开始。</p><button onClick={onCreate}>新建项目 →</button></div>}
      </section>
    </>:<>
      <div className="page-section-heading"><div><p className="eyebrow">YOUR DESIGN LIBRARY</p><h1>我的项目</h1></div><div className="page-actions"><button onClick={onImport}>导入项目</button><button className="primary" onClick={onCreate}>＋ 新建项目</button></div></div>
      <div className="library-filter"><div><button aria-pressed={!showDeleted} onClick={()=>setShowDeleted(false)}>全部设计</button><button aria-pressed={showDeleted} onClick={()=>setShowDeleted(true)}>回收站</button></div><input type="search" aria-label="搜索项目" placeholder="搜索项目名称" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      {sorted.length?cards(sorted):<div className="project-empty"><p>{showDeleted?'回收站为空':'这里还没有匹配的项目。'}</p><button onClick={onCreate}>新建项目</button></div>}
      <p className="library-note">项目保存在本地浏览器，可在工作台导出备份。</p>
    </>}
  </main>;
}

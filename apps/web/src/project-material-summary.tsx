import { useEffect, useState } from 'react';
import { appliedPlanIsCurrent, uncoveredRooms } from './effective-plans';
import { calculateZoneMaterial, materialInputFor } from './material-calculation';
import { materialConditionsFor } from './material-conditions';
import type { StudioResult } from './studio-engine';
import type { Draft } from './workspace';

interface Quantity {
  readonly label: string;
  stock: number;
  full: number;
  cut: number;
}

interface Summary {
  readonly draft: Draft;
  readonly results: Readonly<Record<string, StudioResult>>;
  readonly groups: readonly Quantity[];
  readonly gaps: readonly string[];
  readonly failures: readonly string[];
}

export function ProjectMaterialSummary({ draft, results }: { draft: Draft; results: Readonly<Record<string, StudioResult>> }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [summary, setSummary] = useState<Summary>();
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    setProblem('');
    const controller = new AbortController();
    const signal = controller.signal;
    async function calculate() {
      const groups = new Map<string, Quantity>();
      const failures: string[] = [];
      const applied = Object.values(draft.appliedPlans ?? {}).filter(plan => results[plan.zone.id] && appliedPlanIsCurrent(plan, draft));
      const gaps = await uncoveredRooms(draft.plan, applied.flatMap(plan => results[plan.zone.id].domain.surface));
      for (const plan of applied) {
        if (signal.aborted) return;
        const result = results[plan.zone.id];
        try {
          const estimate = await calculateZoneMaterial(materialInputFor(result, plan.surfaces, materialConditionsFor(plan.design)), signal);
          const { id, widthMm, heightMm } = result.tile;
          const key = JSON.stringify([id, widthMm, heightMm]);
          const group = groups.get(key) ?? { label: `${widthMm} × ${heightMm} mm · ${id}`, stock: 0, full: 0, cut: 0 };
          group.stock += estimate.stockCount;
          group.full += estimate.fullTileCount;
          group.cut += estimate.cutStockCount;
          groups.set(key, group);
        } catch {
          if (!signal.aborted) failures.push(plan.zone.name ?? plan.zone.id);
        }
      }
      if (!signal.aborted) setSummary({ draft, results, groups: [...groups.values()], failures, gaps });
    }
    void calculate().catch(error => {
      if (!signal.aborted) setProblem(error instanceof Error ? error.message : '整户核算失败。');
    });
    return () => controller.abort();
  }, [attempt, draft, open, results]);
  const current = summary?.draft === draft && summary.results === results ? summary : undefined;
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>整户材料汇总</summary>
    {open && <div aria-live="polite">
      {problem ? <p>{problem}</p> : !current ? <p>正在核验覆盖并按规格核算…</p> : <>
        {!current.groups.length && <p>当前没有可汇总的有效铺贴结果。</p>}
        {current.groups.map(group => <div key={group.label}>
          <strong>{group.label}</strong>
          <p>原砖 {group.stock} 块 · 整砖直铺 {group.full} 块 · 需切割原砖 {group.cut} 块</p>
        </div>)}
        {current.gaps.length ? <p>有未覆盖净面的房间 · {current.gaps.join('、')}</p> : <p>所有可铺房间净面均已覆盖。</p>}
        {current.failures.length > 0 && <p>下列区域核算未完成，数量未计入 · {current.failures.join('、')}</p>}
        {current.groups.length > 0 && <p className="muted">数量按有效铺贴区相加，余料只在各区内复用。</p>}
      </>}
      {(problem || Boolean(current?.failures.length)) && <button type="button" onClick={() => { setSummary(undefined); setAttempt(value => value + 1); }}>重试整户核算</button>}
    </div>}
  </details>;
}

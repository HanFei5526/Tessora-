import { useState } from 'react';
import { pieces, sets } from './catalog';
import './furniture-library.css';

const styles = [...new Set(pieces.map(p => p.style))];
const byId = new Map(pieces.map(p => [p.id, p]));
type Entry = (typeof pieces)[number] | (typeof sets)[number];

function describe(entry: Entry) {
  const dimensions = [entry.w, entry.d, ...('h' in entry ? [entry.h] : [])].map(Math.round).join(' × ') + ' mm';
  const members = 'items' in entry ? entry.items.map(i => byId.get(i.asset)!.name) : [];
  const names = [...new Set(members)].map(name => {
    const count = members.filter(n => n === name).length;
    return count > 1 ? name + ' × ' + count : name;
  });
  return { dimensions, names: names.join('、') };
}

export function FurnitureLibrary({ pending, onPick }: {pending?: string; onPick?: (id: string) => void}) {
  const [style, setStyle] = useState(styles[0]);
  const [groups, setGroups] = useState(true);
  const [query, search] = useState('');
  const [detail, inspect] = useState<Entry>();
  const list: Entry[] = groups ? sets : pieces;
  const entries = list.filter(e => e.style === style && (e.name + describe(e).names).includes(query.trim()));
  const clear = () => { onPick?.(''); inspect(undefined); };
  const pick = (entry: Entry) => onPick ? onPick(pending === entry.id ? '' : entry.id) : inspect(entry);
  return <section className="furniture-library" aria-label="家具目录">
    <div className="furniture-tools">
      <select aria-label="家具风格" value={style} onChange={e => {clear(); setStyle(e.target.value);}}>
        {styles.map(s => <option key={s}>{s}</option>)}
      </select>
      <div className="furniture-kind">
        {['整组', '单件'].map((label, i) => <button key={label} aria-pressed={groups === (i === 0)}
          onClick={() => {clear(); setGroups(i === 0); search('');}}>{label}</button>)}
      </div>
      <input type="search" aria-label="搜索家具" placeholder={groups ? '搜索搭配或家具名称' : '搜索单件家具'}
        value={query} onChange={e => {clear(); search(e.target.value);}}/>
    </div>
    <p className="furniture-count">{style} · {entries.length} {groups ? '组' : '件'}{onPick && groups && ' · 放置后可分别编辑'}</p>
    <div className="furniture-grid">
      {entries.map(entry => {
        const { dimensions, names } = describe(entry);
        return <button key={entry.id} title={[entry.name, dimensions, names].filter(Boolean).join('\n')}
          aria-pressed={onPick ? pending === entry.id : undefined} onClick={() => pick(entry)}>
          <img loading="lazy" src={entry.preview} alt=""/>
          <span>{entry.name}{'items' in entry && <em>{entry.items.length} 件</em>}</span>
          {!onPick && <span className="furniture-size">{dimensions}</span>}
        </button>;
      })}
    </div>
    {!entries.length && <p>没有匹配的家具，请尝试其他名称。</p>}
    {detail && <dialog ref={el => {if (el && !el.open) el.showModal();}} onClose={() => inspect(undefined)}>
      <img src={detail.preview} alt={detail.name}/>
      <button aria-label="关闭预览" onClick={() => inspect(undefined)}>×</button>
      <h2>{detail.style} · {detail.name}</h2>
      <p>{describe(detail).dimensions}</p>
      {'items' in detail && <p>{describe(detail).names}</p>}
    </dialog>}
  </section>;
}

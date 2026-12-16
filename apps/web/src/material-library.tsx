import { useState, type ReactNode } from 'react';
import { groups, library, lookup, instance, type Binding, type MaterialInstance } from './material-catalog';
import { rgb, hex, oklch, fromLch, type Triple } from './color-science';
const palette = [
  '#f7f5ef',
  '#e8e2d4',
  '#cbc7bc',
  '#93908a',
  '#494c50',
  '#20262b',
  '#efdfd4',
  '#dbbb9a',
  '#855538',
  '#727b67',
  '#94b6b3',
  '#567581',
  '#a44e39',
  '#e7b442',
  '#325390',
  '#8b4869',
];
export function Library({
  children,
  selected,
  trial,
  preview,
  used,
  preferred,
  disabled,
}: {
  children: ReactNode;
  selected?: Binding;
  trial?: Binding;
  preview: (b: Binding) => void;
  used: Binding[];
  preferred: number[];
  disabled: boolean;
}) {
  const [tab, open] = useState('材质库'),
    [filter, category] = useState('适用'),
    [query, search] = useState('');
  const [stars, favorite] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('tessora.materials') ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const value = trial ?? selected;
  const current = typeof value === 'object' ? value : undefined;
  const colors = used.filter((v): v is MaterialInstance => typeof v === 'object');
  const shown = library
    .filter(
      (a) =>
        ((filter === '适用' && (preferred.includes(a.group) || a.id === current?.asset)) ||
          filter === '全部' ||
          groups[a.group] === filter ||
          (filter === '收藏' && stars.includes(a.id)) ||
          (filter === '项目' && colors.some((c) => c.asset === a.id))) &&
        (a.name + a.id + groups[a.group]).toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => Number(preferred.includes(b.group)) - Number(preferred.includes(a.group)));
  const base = current ?? instance(lookup('Paint')!);
  const apply = (baseColor: string) => preview({ ...base, baseColor });
  return (
    <>
      <div className="materialTabs">
        {['材质库', '颜色'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => open(t)}>
            {t === '材质库' ? '材质' : t}
          </button>
        ))}
      </div>
      {tab === '材质库' ? (
        <>
          <div className="materialSearch">
            <input
              type="search"
              placeholder="搜索材质"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="材质分类" value={filter} onChange={(e) => category(e.target.value)}>
              {['适用', '全部', '收藏', '项目', ...groups].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="materialGrid">
            {shown.map((a) => (
              <div key={a.id}>
                <button
                  disabled={disabled}
                  aria-pressed={current?.asset === a.id}
                  title={a.name}
                  onClick={() => preview(instance(a))}
                >
                  <img loading="lazy" alt="" src={'/lab/previews/' + a.id + '.webp'} />
                  {a.name}
                </button>
                <button
                  className="favorite"
                  aria-label={'收藏' + a.name}
                  aria-pressed={stars.includes(a.id)}
                  onClick={() => {
                    const v = stars.includes(a.id) ? stars.filter((k) => k !== a.id) : [...stars, a.id];
                    favorite(v);
                    try {
                      localStorage.setItem('tessora.materials', JSON.stringify(v));
                    } catch {}
                  }}
                >
                  {stars.includes(a.id) ? '★' : '☆'}
                </button>
              </div>
            ))}
          </div>
          {!shown.length && <p>当前分类没有匹配的材质。</p>}
        </>
      ) : (
        <>
          <p>
            {lookup(base.asset)?.mm ? '纹理调色' : '基础色'} · {base.baseColor.toUpperCase()}
          </p>
          {!!lookup(base.asset)?.mm && <small>颜色会与纹理叠加。选择白色可保留纹理原色。</small>}
          <div className="colorChips">
            {[...new Set([...colors.map((v) => v.baseColor), ...palette])].map((c) => (
              <button
                key={c}
                disabled={disabled}
                aria-pressed={c.toLowerCase() === base.baseColor.toLowerCase()}
                aria-label={c}
                title={c}
                style={{ background: c }}
                onClick={() => apply(c)}
              />
            ))}
          </div>
          <details>
            <summary>自定义颜色</summary>
            <ColorEdit
              key={base.asset + String(selected)}
              color={base.baseColor}
              disabled={disabled}
              apply={apply}
            />
          </details>
        </>
      )}
      {current && <Adjust value={current} preview={preview} />}
      <details>
        <summary>快捷样本</summary>
        {children}
      </details>
    </>
  );
}
function Adjust({ value, preview }: { value: MaterialInstance; preview: (v: MaterialInstance) => void }) {
  const a = lookup(value.asset)!;
  if (!a.mm) return null;
  return (
    <details>
      <summary>{a.name} · 纹理设置</summary>
      <details>
        <summary>材质来源</summary>ambientCG · {a.id} · CC0 · 1K
      </details>
      <label>
        {a.scale === 'estimated' ? '估计幅宽' : '纹理幅宽'} {Math.round(a.mm * value.scale)} mm
        <input
          type="range"
          min=".25"
          max="4"
          step=".05"
          value={value.scale}
          onChange={(e) => preview({ ...value, scale: +e.target.value })}
        />
      </label>
      <label>
        方向 {Math.round((value.rotation * 180) / Math.PI)}°
        <input
          type="range"
          min="0"
          max="360"
          step="5"
          value={(value.rotation * 180) / Math.PI}
          onChange={(e) => preview({ ...value, rotation: (+e.target.value * Math.PI) / 180 })}
        />
      </label>
      {(['水平偏移', '垂直偏移'] as const).map((name, i) => (
        <label key={name}>
          {name} {Math.round(value.offset[i] * 100)}%
          <input
            type="range"
            min="-1"
            max="1"
            step=".01"
            value={value.offset[i]}
            onChange={(e) => {
              const offset: [number, number] = [...value.offset];
              offset[i] = +e.target.value;
              preview({ ...value, offset });
            }}
          />
        </label>
      ))}
    </details>
  );
}
function ColorEdit({
  color,
  disabled,
  apply,
}: {
  color: string;
  disabled: boolean;
  apply: (c: string) => void;
}) {
  const [warn, message] = useState('');
  const [hue, setHue] = useState(0);
  const lch = oklch(rgb(color));
  if (lch[1] < 0.00001) lch[2] = hue;
  return (
    <fieldset disabled={disabled}>
      <input type="color" value={color} onChange={(e) => apply(e.target.value)} />
      <input
        aria-label="HEX"
        key={color}
        defaultValue={color}
        onBlur={(e) => {
          if (e.target.value === color) return;
          if (/^#[a-f0-9]{6}$/i.test(e.target.value)) {
            message('');
            apply(e.target.value);
          } else {
            e.target.value = color;
            message('请输入六位 HEX');
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <input
        aria-label="RGB"
        key={'rgb' + color}
        defaultValue={rgb(color)
          .map((x) => Math.round(255 * x))
          .join(', ')}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const parts = e.target.value.trim().split(/[,， ]+/);
          if (parts.length !== 3 || !parts.every((n) => /^\d+$/.test(n) && +n <= 255)) {
            e.target.value = rgb(color)
              .map((x) => Math.round(x * 255))
              .join(', ');
            message('请输入三个 0 到 255 的整数');
            return;
          }
          message('');
          const result = hex(parts.map((n) => +n / 255) as Triple);
          if (color !== result) apply(result);
        }}
      />
      {['明度', '彩度', '色相'].map((label, i) => (
        <label key={label}>
          {label}
          <input
            type="range"
            min="0"
            step={i === 2 ? 1 : 0.001}
            max={[1, 0.4, 360][i]}
            value={lch[i]}
            onChange={(e) => {
              const v: Triple = [...lch];
              v[i] = +e.target.value;
              setHue(v[2]);
              const result = fromLch(v);
              message(result.mapped ? '已降低彩度以适配 sRGB' : '');
              apply(hex(result.rgb));
            }}
          />
        </label>
      ))}
      <small>
        {warn ||
          'RGB ' +
            rgb(color)
              .map((n) => Math.round(n * 255))
              .join(' · ')}
      </small>
    </fieldset>
  );
}

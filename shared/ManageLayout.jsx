import { Fragment, useMemo, useState } from 'react';

/** Layout de tareas de gestión: lista con buscador a la izquierda, propiedades a la derecha. */
export default function ManageLayout({
  title,
  items,
  selectedId,
  onSelect,
  renderItem,
  searchText,
  groupBy,
  actions,
  message,
  aside,
  listHeader,
  renderList,
  children,
}) {
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? items.filter((i) => searchText(i).toLowerCase().includes(t)) : items;
  }, [items, q, searchText]);

  return (
    <div className="manage">
      <div className="actionbar">
        {actions}
        {message && <span className={`msg-inline ${message.kind}`}>{message.text}</span>}
      </div>
      <div className="manage-body">
        <aside className="tree">
          <div className="tree-head">{title}</div>
          <input className="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
          {listHeader}
          {renderList ? (
            <div className="tree-custom">{renderList({ query: q.trim().toLowerCase() })}</div>
          ) : (
          <ul>
            {filtered.map((i, idx) => {
              const g = groupBy ? groupBy(i) : null;
              const showHead = g && (idx === 0 || groupBy(filtered[idx - 1]) !== g);
              return (
                <Fragment key={i.id ?? 'new'}>
                  {showHead && <li className="group-head">{g}</li>}
                  <li className={i.id === selectedId ? 'sel' : ''} onClick={() => onSelect(i)}>
                    {renderItem(i)}
                  </li>
                </Fragment>
              );
            })}
            {filtered.length === 0 && <li className="muted empty">Sin resultados</li>}
          </ul>
          )}
        </aside>
        <section className="props">{children}</section>
        {aside}
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t} type="button" className={`tab ${t === value ? 'active' : ''}`} onClick={() => onChange(t)}>
          {t}
        </button>
      ))}
    </div>
  );
}


// Editor de destinatarios de un tipo de alarma (configuración): modos todos / roles / usuarios / avanzado (reglas).

export const EMPTY_RECIPIENTS = { mode: 'everyone', roleIds: [], userIds: [], rules: [], fallback: { roleIds: [], userIds: [] }, onlyAvailable: false, autoAssign: null };
export const newRule = () => ({ areas: { deviceGroupIds: [], mapIds: [] }, schedule: null, roleIds: [], userIds: [] });

const MODES = [
  ['everyone', 'Todos los usuarios con acceso a Alarmas'],
  ['roles', 'Solo ciertos roles'],
  ['users', 'Solo ciertos usuarios'],
  ['advanced', 'Avanzado: reglas por zona y horario'],
  ['profiles', 'Por perfiles de operador'],
  ['auto_assign', 'Asignación automática'],
];
const FALLBACK_MODES = [['everyone', 'Todos los usuarios con acceso a Alarmas'], ['roles', 'Solo ciertos roles'], ['users', 'Solo ciertos usuarios']];
const EMPTY_POOL = { roleIds: [], userIds: [] };

/** Respaldo de los modos por perfiles: a quién se avisa si no hay nadie conectado, disponible y con un perfil que coincida. */
function FallbackEditor({ v, set, ctx, ro }) {
  const fb = { mode: 'everyone', roleIds: [], userIds: [], ...v.fallback };
  const setFb = (p) => set({ fallback: { ...fb, ...p } });
  return (
    <div className="cam-pick">
      <div className="cam-pick-title">Respaldo (si no hay nadie que coincida)</div>
      <label>
        Avisar a
        <select disabled={ro} value={fb.mode} onChange={(e) => setFb({ mode: e.target.value })}>
          {FALLBACK_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {fb.mode === 'roles' && <Checks items={ctx.roles} value={fb.roleIds} onChange={(r) => setFb({ roleIds: r })} ro={ro} empty={ctx.rolesNote} />}
      {fb.mode === 'users' && <Checks items={ctx.users} value={fb.userIds} onChange={(u) => setFb({ userIds: u })} ro={ro} empty="No hay usuarios activos." />}
    </div>
  );
}
const DAYS = [['1', 'Lun'], ['2', 'Mar'], ['3', 'Mié'], ['4', 'Jue'], ['5', 'Vie'], ['6', 'Sáb'], ['0', 'Dom']];

const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function Checks({ items, value, onChange, ro, empty }) {
  if (!items.length) return <div className="muted small">{empty}</div>;
  return (
    <div className="cam-pick-list">
      {items.map((i) => (
        <label key={i.id} className="check">
          <input type="checkbox" disabled={ro} checked={value.includes(i.id)} onChange={() => onChange(toggle(value, i.id))} />
          {i.name}
        </label>
      ))}
    </div>
  );
}

function RolesUsers({ roles, users, roleIds, userIds, onRoles, onUsers, ro, rolesNote }) {
  return (
    <>
      <div className="cam-pick-title">Roles</div>
      <Checks items={roles} value={roleIds} onChange={onRoles} ro={ro} empty={rolesNote} />
      <div className="cam-pick-title">Usuarios</div>
      <Checks items={users} value={userIds} onChange={onUsers} ro={ro} empty="No hay usuarios activos." />
    </>
  );
}

function RuleCard({ idx, rule, set, remove, ctx, ro }) {
  const sch = rule.schedule;
  const setSch = (p) => set({ ...rule, schedule: { ...sch, ...p } });
  return (
    <fieldset className="rule-card">
      <legend>Regla {idx + 1}</legend>
      <div className="muted small">Si no marca zonas ni horario, la regla siempre aplica.</div>
      <div className="cam-pick-title">Grupos de dispositivos</div>
      <Checks items={ctx.groups} value={rule.areas.deviceGroupIds} onChange={(v) => set({ ...rule, areas: { ...rule.areas, deviceGroupIds: v } })} ro={ro} empty="No hay grupos de dispositivos." />
      <div className="cam-pick-title">Mapas</div>
      <Checks items={ctx.maps} value={rule.areas.mapIds} onChange={(v) => set({ ...rule, areas: { ...rule.areas, mapIds: v } })} ro={ro} empty="No hay mapas." />
      <label className="check">
        <input
          type="checkbox"
          disabled={ro}
          checked={!!sch}
          onChange={(e) => set({ ...rule, schedule: e.target.checked ? { days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00' } : null })}
        />
        Limitar a un horario
      </label>
      {sch && (
        <div className="inline-fields">
          <div className="days-row">
            {DAYS.map(([d, l]) => (
              <label key={d} className="check">
                <input type="checkbox" disabled={ro} checked={sch.days.includes(Number(d))} onChange={() => setSch({ days: toggle(sch.days, Number(d)).sort() })} />
                {l}
              </label>
            ))}
          </div>
          <label>Desde<input type="time" disabled={ro} value={sch.from} onChange={(e) => setSch({ from: e.target.value })} /></label>
          <label>Hasta<input type="time" disabled={ro} value={sch.to} onChange={(e) => setSch({ to: e.target.value })} /></label>
        </div>
      )}
      <RolesUsers
        roles={ctx.roles}
        users={ctx.users}
        roleIds={rule.roleIds}
        userIds={rule.userIds}
        onRoles={(v) => set({ ...rule, roleIds: v })}
        onUsers={(v) => set({ ...rule, userIds: v })}
        ro={ro}
        rolesNote={ctx.rolesNote}
      />
      <div><button type="button" className="btn small" disabled={ro} onClick={remove}>Quitar regla</button></div>
    </fieldset>
  );
}

/** value = recipients normalizado; ctx = { roles, users, groups, maps, rolesNote } (listas {id, name}). */
export default function RecipientsEditor({ value, onChange, ctx, ro }) {
  const v = { ...EMPTY_RECIPIENTS, ...value, fallback: { ...EMPTY_RECIPIENTS.fallback, ...(value?.fallback ?? {}) } };
  const set = (p) => onChange({ ...v, ...p });
  return (
    <div className="form wide">
      <label>
        A quién se le avisa
        <select disabled={ro} value={v.mode} onChange={(e) => set({ mode: e.target.value, rules: e.target.value === 'advanced' && !v.rules.length ? [newRule()] : v.rules })}>
          {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {v.mode === 'roles' && (
        <div className="cam-pick">
          <div className="cam-pick-title">Roles destinatarios</div>
          <Checks items={ctx.roles} value={v.roleIds} onChange={(r) => set({ roleIds: r })} ro={ro} empty={ctx.rolesNote} />
        </div>
      )}
      {v.mode === 'users' && (
        <div className="cam-pick">
          <div className="cam-pick-title">Usuarios destinatarios</div>
          <Checks items={ctx.users} value={v.userIds} onChange={(u) => set({ userIds: u })} ro={ro} empty="No hay usuarios activos." />
        </div>
      )}
      {v.mode === 'advanced' && (
        <div className="cam-pick">
          <div className="muted small">Cada regla suma destinatarios cuando la alarma ocurre en sus zonas y dentro de su horario.</div>
          {v.rules.map((r, i) => (
            <RuleCard key={i} idx={i} rule={r} ro={ro} ctx={ctx} set={(nr) => set({ rules: v.rules.map((x, j) => (j === i ? nr : x)) })} remove={() => set({ rules: v.rules.filter((_, j) => j !== i) })} />
          ))}
          <div><button type="button" className="btn small" disabled={ro || v.rules.length >= 20} onClick={() => set({ rules: [...v.rules, newRule()] })}>Agregar regla</button></div>
          <div className="cam-pick-title">Respaldo (si ninguna regla da destinatarios)</div>
          <RolesUsers
            roles={ctx.roles}
            users={ctx.users}
            roleIds={v.fallback.roleIds}
            userIds={v.fallback.userIds}
            onRoles={(r) => set({ fallback: { ...v.fallback, roleIds: r } })}
            onUsers={(u) => set({ fallback: { ...v.fallback, userIds: u } })}
            ro={ro}
            rolesNote={ctx.rolesNote}
          />
        </div>
      )}
      {(v.mode === 'profiles' || v.mode === 'auto_assign') && (
        <>
          <div className="muted small">
            {v.mode === 'profiles'
              ? 'Se avisa a los usuarios conectados y disponibles que tengan activo al menos un perfil de operador que coincida con la alarma (categoría, alarma, prioridad o mapa).'
              : 'Se asigna el incidente al candidato conectado y disponible con menos incidentes abiertos propios (si empatan, por orden alfabético). Si el dueño se desconecta o queda no disponible, se reasigna.'}
          </div>
          {v.mode === 'auto_assign' && (
            <div className="cam-pick">
              <label className="check">
                <input type="checkbox" disabled={ro} checked={!!v.pool} onChange={(e) => set({ pool: e.target.checked ? { ...EMPTY_POOL } : null })} />
                Limitar los candidatos a un grupo de roles/usuarios (si no, se usan los perfiles de operador)
              </label>
              {v.pool && (
                <RolesUsers
                  roles={ctx.roles}
                  users={ctx.users}
                  roleIds={v.pool.roleIds ?? []}
                  userIds={v.pool.userIds ?? []}
                  onRoles={(r) => set({ pool: { ...v.pool, roleIds: r } })}
                  onUsers={(u) => set({ pool: { ...v.pool, userIds: u } })}
                  ro={ro}
                  rolesNote={ctx.rolesNote}
                />
              )}
            </div>
          )}
          <FallbackEditor v={v} set={set} ctx={ctx} ro={ro} />
        </>
      )}
      {v.mode !== 'everyone' && v.mode !== 'profiles' && v.mode !== 'auto_assign' && (
        <label className="check">
          <input type="checkbox" disabled={ro} checked={!!v.onlyAvailable} onChange={(e) => set({ onlyAvailable: e.target.checked })} />
          Avisar solo a quienes están conectados (si no hay ninguno, a todos los destinatarios)
        </label>
      )}
      <div className="cam-pick">
        <div className="cam-pick-title">Asignación por rol</div>
        <label>
          Asignar el incidente a un usuario conectado del rol
          <select disabled={ro} value={v.autoAssign?.roleId ?? ''} onChange={(e) => set({ autoAssign: e.target.value === '' ? null : { roleId: Number(e.target.value) } })}>
            <option value="">(no asignar automáticamente)</option>
            {ctx.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <div className="muted small">Se elige a quien esté conectado y sin otra alarma en curso; si nadie está libre, queda en cola por prioridad.</div>
      </div>
    </div>
  );
}

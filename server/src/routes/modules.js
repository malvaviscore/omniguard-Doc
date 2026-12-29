// Módulos a elección:
//  GET /api/modules          (cualquier usuario con sesión)  lista { key, name, description, fixed, enabled, licensed, requires }
//  PUT /api/modules          (Administrador)                 { modules: [claves opcionales activas] }
//  Activar un módulo que la licencia no incluye responde 403 MODULE_NOT_LICENSED.
// Además, el guard que responde 403 MODULE_DISABLED en las rutas de un módulo desactivado.
import { Router } from 'express';
import { audit } from '../db.js';
import { requireAdminRole } from '../middleware.js';
import { emitAll, refreshSocketRooms } from '../realtime.js';
import { closeAllSip } from '../services/telephony/sipProxy.js';
import { isModuleEnabled, listModules, setModules, enabledModules } from '../services/modules.js';
import { bus } from '../bus.js';

// Primer segmento de la ruta (tras /api) -> módulo. Lo que no está aquí es parte fija.
const ROUTES = {
  alarms: 'alarms', 'alarm-events': 'alarms', 'incident-states': 'alarms', 'alarm-categories': 'alarms', 'ownership-requests': 'alarms',
  protocols: 'alarms', incidents: 'alarms', 'operator-profiles': 'alarms', operators: 'alarms',
  automations: 'automations', access: 'access', 'card-reader': 'access', credentials: 'credentials', reports: 'reports',
  telephony: 'telephony', calls: 'telephony',
};
const ME_ROUTES = { operator: 'alarms', sip: 'telephony' };

export const moduleDisabled = (res, module) => {
  const m = listModules().find((x) => x.key === module);
  return res.status(403).json({ error: 'MODULE_DISABLED', module, message: `El módulo «${m?.name ?? module}» está desactivado en este servidor.` });
};

export function moduleGuard(req, res, next) {
  const [first = '', second = ''] = req.path.toLowerCase().split('/').filter(Boolean); // Express no distingue mayúsculas
  const module = first === 'me' ? ME_ROUTES[second] : ROUTES[first];
  return module && !isModuleEnabled(module) ? moduleDisabled(res, module) : next();
}

// Cambió lo efectivo (lo eligió el administrador o lo cambió la licencia).
bus.on('modules:changed', () => {
  if (!isModuleEnabled('telephony')) closeAllSip();
  refreshSocketRooms();
  emitAll('modules:changed', { modules: enabledModules() });
});

const router = Router();

router.get('/', (req, res) => res.json(listModules()));

router.put('/', requireAdminRole, (req, res) => {
  const r = setModules(req.body?.modules);
  if (r.error) return res.status(r.code ? 403 : 400).json({ error: r.code ?? 'VALIDATION', message: r.error });
  if (r.enabled.length || r.disabled.length) audit(req.user.id, 'modules_updated', { enabled: r.enabled, disabled: r.disabled });
  res.json(listModules());
});

export default router;

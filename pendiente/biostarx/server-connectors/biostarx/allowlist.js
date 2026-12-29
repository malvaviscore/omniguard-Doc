// Lista de operaciones de BioStar X que la API de OmniGuard expone (recurso -> operacion permitida).
// No es un tunel libre: lo que no esta aqui no se puede invocar. access: 'read' | 'write'; audit: queda en auditoria.
const R = { access: 'read', audit: false };
const W = { access: 'write', audit: true };

export const ALLOWLIST = {
  info: { get: { ...R, call: 'info' } },
  devices: {
    list: { ...R }, search: { ...R }, get: { ...R }, capability: { ...R }, types: { ...R },
    udpSearch: { ...R }, tcpSearch: { ...R }, udpGet: { ...R }, discover: { ...W },
    create: { ...W }, update: { ...W }, remove: { ...W },
    connect: { ...W }, disconnect: { ...W }, sync: { ...W }, unlock: { ...W }, clearAlarm: { ...W },
    udpPut: { ...W }, scanCard: { ...W }, scanFingerprint: { ...W }, scanFace: { ...W }, writeCard: { ...W }, eraseCard: { ...W },
  },
  deviceGroups: { list: { ...R }, search: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  doors: {
    list: { ...R }, search: { ...R }, get: { ...R }, status: { ...R }, statusEx: { ...R },
    create: { ...W }, update: { ...W }, remove: { ...W },
    open: { ...W }, lock: { ...W }, unlock: { ...W }, release: { ...W }, clearAlarm: { ...W },
  },
  doorGroups: { list: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  users: {
    list: { ...R }, advancedSearch: { ...R }, get: { ...R }, nextId: { ...R }, photo: { ...R },
    create: { ...W }, update: { ...W }, remove: { ...W }, setPhoto: { ...W }, exportToDevices: { ...W },
  },
  userGroups: { list: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  cards: {
    list: { ...R }, assigned: { ...R }, unassigned: { ...R }, types: { ...R }, wiegandFormats: { ...R }, blacklist: { ...R }, get: { ...R },
    create: { ...W }, update: { ...W }, remove: { ...W }, addToBlacklist: { ...W }, removeFromBlacklist: { ...W },
  },
  accessGroups: { list: { ...R }, search: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  accessLevels: { list: { ...R }, search: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  schedules: { list: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  holidays: { list: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  zones: { list: { ...R }, get: { ...R }, create: { ...W }, update: { ...W }, remove: { ...W } },
  elevators: {
    list: { ...R }, get: { ...R }, status: { ...R },
    create: { ...W }, update: { ...W }, remove: { ...W }, open: { ...W }, lock: { ...W }, unlock: { ...W }, release: { ...W },
  },
  alerts: { list: { ...R }, search: { ...R }, ack: { ...W } },
  events: { search: { ...R } },
  eventTypes: { list: { ...R } },
  firmware: { list: { ...R }, update: { ...W } },
};

export function isAllowed(resource, op) {
  return Object.hasOwn(ALLOWLIST, resource) && Object.hasOwn(ALLOWLIST[resource], op);
}
export function describeOp(resource, op) {
  return isAllowed(resource, op) ? ALLOWLIST[resource][op] : null;
}
export function listResources() {
  return Object.fromEntries(Object.entries(ALLOWLIST).map(([r, ops]) => [r, Object.keys(ops)]));
}

/** Invoca una operacion permitida del cliente; rechaza todo lo que no este en la lista. */
export async function invoke(client, resource, op, ...args) {
  if (!isAllowed(resource, op)) {
    const e = new Error(`Operacion no permitida: ${resource}.${op}`);
    e.code = 'OP_NOT_ALLOWED';
    throw e;
  }
  const spec = ALLOWLIST[resource][op];
  if (resource === 'info') return client.info();
  const fn = client[resource]?.[spec.call || op];
  if (typeof fn !== 'function') {
    const e = new Error(`Operacion no implementada: ${resource}.${op}`);
    e.code = 'OP_NOT_IMPLEMENTED';
    throw e;
  }
  return fn(...args);
}

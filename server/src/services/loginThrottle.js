// Espera creciente ante intentos fallidos de ingreso (en memoria; complementa el límite por IP de routes/auth.js).
//  - Por cuenta + IP: 3 fallos libres; después 2, 4, 8… s con tope de 5 min. Se olvida tras 15 min sin fallos.
//  - Por cuenta (todas las IP): desde 20 fallos en 15 min, espera corta con tope de 30 s. Las IP desde las que la cuenta
//    ya ingresó bien quedan exentas de esta segunda regla. Nunca hay bloqueo permanente.
// El intento se cuenta ANTES de comprobar la contraseña (las peticiones paralelas no lo esquivan) y se libera al acertar.
// Los intentos rechazados durante una espera no se comprueban ni la alargan.

const WINDOW_MS = 15 * 60 * 1000;
const PAIR_FREE = 3;
const PAIR_MAX_WAIT_S = 300;
const ACCOUNT_LIMIT = 20;
const ACCOUNT_MAX_WAIT_S = 30;
const KNOWN_IPS_PER_ACCOUNT = 20;

export const normalizeUser = (u) => String(u ?? '').trim().toLowerCase().slice(0, 64);

export function createLoginThrottle({ now = Date.now, maxEntries = 5000 } = {}) {
  const pairs = new Map(); // "cuenta\0ip" -> { count, last, until }
  const accounts = new Map(); // cuenta -> { times: [], until, announced }
  const known = new Map(); // cuenta -> Set de IP con ingreso correcto

  /** Guarda al final (orden de uso) y, si hay demasiadas entradas, descarta las vencidas y luego las más antiguas. */
  function put(map, key, value, expired) {
    map.delete(key);
    if (map.size >= maxEntries) {
      for (const [k, v] of map) if (expired(v)) map.delete(k);
      while (map.size >= maxEntries) map.delete(map.keys().next().value);
    }
    map.set(key, value);
  }
  const pairExpired = (e) => now() - e.last >= WINDOW_MS && now() >= e.until;
  const accountExpired = (a) => now() >= a.until && a.times.every((t) => now() - t >= WINDOW_MS);

  return {
    /**
     * Registra un intento. Si hay una espera en curso: { allowed: false, retryAfterSec }.
     * Si no: { allowed: true, ticket, enteredWait } (enteredWait = segundos si este intento, de fallar, inicia una espera).
     */
    begin(username, ip) {
      const t = now();
      const user = normalizeUser(username);
      const key = `${user}\0${ip}`;
      const trusted = !!known.get(user)?.has(ip);
      let pair = pairs.get(key);
      if (pair && pairExpired(pair)) pair = null;
      let acc = trusted ? null : accounts.get(user);
      if (acc) {
        acc.times = acc.times.filter((x) => t - x < WINDOW_MS);
        if (acc.times.length < ACCOUNT_LIMIT) acc.announced = false;
      }
      const until = Math.max(pair?.until ?? 0, acc?.until ?? 0);
      if (until > t) return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((until - t) / 1000)) };

      let enteredWait = 0;
      pair = pair ?? { count: 0, last: t, until: 0 };
      pair.count++;
      pair.last = t;
      if (pair.count > PAIR_FREE) {
        const secs = Math.min(PAIR_MAX_WAIT_S, 2 ** Math.min(20, pair.count - PAIR_FREE));
        pair.until = t + secs * 1000;
        if (pair.count === PAIR_FREE + 1) enteredWait = secs;
      }
      put(pairs, key, pair, pairExpired);
      if (!trusted) {
        acc = acc ?? { times: [], until: 0, announced: false };
        acc.times.push(t);
        if (acc.times.length > 100) acc.times.splice(0, acc.times.length - 100);
        if (acc.times.length >= ACCOUNT_LIMIT) {
          const secs = Math.min(ACCOUNT_MAX_WAIT_S, 2 ** Math.min(20, acc.times.length - ACCOUNT_LIMIT + 1));
          acc.until = t + secs * 1000;
          if (!acc.announced) enteredWait = Math.max(enteredWait, secs);
          acc.announced = true;
        }
        put(accounts, user, acc, accountExpired);
      }
      return { allowed: true, ticket: { user, ip, key, at: trusted ? null : t }, enteredWait };
    },

    /** La contraseña era correcta: se libera el intento, se limpia cuenta+IP y la IP queda como conocida. */
    success(ticket) {
      if (!ticket) return;
      pairs.delete(ticket.key);
      const acc = accounts.get(ticket.user);
      if (acc && ticket.at != null) {
        const i = acc.times.lastIndexOf(ticket.at);
        if (i !== -1) acc.times.splice(i, 1);
        if (acc.times.length < ACCOUNT_LIMIT) acc.until = 0;
      }
      const ips = known.get(ticket.user) ?? new Set();
      ips.delete(ticket.ip);
      ips.add(ticket.ip);
      while (ips.size > KNOWN_IPS_PER_ACCOUNT) ips.delete(ips.values().next().value);
      put(known, ticket.user, ips, () => false);
    },

    size: () => ({ pairs: pairs.size, accounts: accounts.size, known: known.size }),
  };
}

export const loginThrottle = createLoginThrottle();

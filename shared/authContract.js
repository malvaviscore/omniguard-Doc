import { RANK } from './apiClient.js';
import { moduleOf } from './modules.mjs';

/**
 * Contrato común de autenticación entre el shell compartido y cada anfitrión (client/ web y desktop/).
 * Cada anfitrión exporta `useAuth()` desde '@app/auth.jsx' con, como mínimo:
 *   user                              usuario de /api/auth/me (permissions, privileges, roles, capabilities, mustChangePassword)
 *   can(module, level = 'read')       permiso por módulo
 *   canOperate(module)                puede operar el módulo
 *   hasPrivilege(key)                 privilegio granular (el Administrador tiene todos los de los módulos activos)
 *   moduleEnabled(key)                ¿el módulo (o el permiso/privilegio de un módulo) está activo en el servidor?
 *   canManageOperatorPasswords()      Supervisor sin users:write que puede restablecer contraseñas de operadores
 *   logout()                          cierra la sesión
 * Opcionales: expire(mensaje) (cierra la sesión por vencimiento), serverUrl/cfg (escritorio).
 * `authHelpers(user)` implementa las funciones puras para que ambos anfitriones se comporten igual.
 */
export function authHelpers(user) {
  const level = (module) => RANK[user?.permissions?.[module]] ?? 0;
  const isAdmin = !!user?.roles?.includes('Administrador');
  return {
    isAdmin,
    can: (module, lvl = 'read') => level(module) >= RANK[lvl],
    /** Puede operar el módulo (Administrador/Operador con read, o write). */
    canOperate: (module) => level(module) >= 1 && (!!user?.operator || user?.permissions?.[module] === 'write'),
    /** Privilegio granular de alarmas (catálogo /api/privileges). El servidor ya omite los de módulos desactivados. */
    hasPrivilege: (key) => (Array.isArray(user?.privileges) ? user.privileges.includes(key) : isAdmin),
    /** Módulos a elección (user.modules); sin el dato (servidor anterior) se consideran todos activos. */
    moduleEnabled: (key) => {
      const m = moduleOf(key);
      return !m || !Array.isArray(user?.modules) || user.modules.includes(m);
    },
    /** Supervisor sin users write: puede restablecer contraseñas de operadores (pantalla nativa). */
    canManageOperatorPasswords: () => level('users') < RANK.write && !!user?.capabilities?.manageOperatorPasswords,
  };
}

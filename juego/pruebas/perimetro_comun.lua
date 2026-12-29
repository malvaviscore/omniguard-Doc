-- Ayudas de los guiones de la zona Perímetro (se cargan después de comun.lua con dofile).
AP.IMAN, AP.PATINES, AP.GLOBOS, AP.SOMBRILLA = 16, 17, 18, 14
function al_numero(num)       -- entra al nivel por su número, esté donde esté en la lista
  for i = 0, 30 do
    if mem8(mem32(sim.niveles + 4 * i) + 4) == num then al_nivel(num) return end
  end
end
local k = 0
function foto(n)
  k = k + 1
  captura(string.format('%02d_%s', k, n))
  vigilar()
  medir(n)
end

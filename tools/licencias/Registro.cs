// Licencias emitidas (emitidas.json) y emisión de un .lic. Solo C# 5.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;

namespace OmniGuard.Licencias
{
    public class Emitida
    {
        public string Numero;
        public string Cliente;
        public string Equipo;
        public List<string> Modulos = new List<string>();
        public List<string> NombresModulos = new List<string>();
        public string EmitidaEl;
        /// <summary>null = sin vencimiento.</summary>
        public string VenceEl;
        public Dictionary<string, object> Huella;
        /// <summary>Texto del .req original, para volver a emitir.</summary>
        public string Req;
        /// <summary>Contenido del .lic, para guardar otra copia.</summary>
        public string Lic;
    }

    public class Registro
    {
        const int Maximo = 64 * 1024 * 1024;

        public readonly string Ruta;
        /// <summary>Se completa cuando el archivo estaba dañado y se apartó.</summary>
        public string Aviso;

        public Registro(string carpeta)
        {
            Ruta = Path.Combine(Path.GetFullPath(carpeta), "emitidas.json");
        }

        /// <summary>Un error de lectura (archivo en uso, permisos) se propaga: no se toma como dañado.</summary>
        public List<Emitida> Cargar()
        {
            if (!File.Exists(Ruta)) return new List<Emitida>();
            byte[] datos = File.ReadAllBytes(Ruta);
            try
            {
                if (datos.Length > Maximo) throw new LicenciaException("demasiado grande");
                Dictionary<string, object> d = Util.Objeto(Util.Utf8.GetString(datos).TrimStart('\uFEFF'), Maximo);
                object[] lista = (object[])d["issued"];
                List<Emitida> res = new List<Emitida>();
                foreach (object o in lista) res.Add(DeObjeto((Dictionary<string, object>)o));
                return res;
            }
            catch (Exception)
            {
                Apartar();
                return new List<Emitida>();
            }
        }

        void Apartar()
        {
            string marca = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
            string carpeta = Path.GetDirectoryName(Ruta);
            string destino = Path.Combine(carpeta, "emitidas-dañado-" + marca + ".json");
            for (int i = 2; File.Exists(destino); i++) destino = Path.Combine(carpeta, "emitidas-dañado-" + marca + "-" + i + ".json");
            File.Move(Ruta, destino);
            Aviso = "La lista de emitidas estaba dañada. Se guardó como " + Path.GetFileName(destino) + " y se empezó una nueva. Revisá la numeración.";
        }

        static Emitida DeObjeto(Dictionary<string, object> d)
        {
            Emitida e = new Emitida();
            e.Numero = (string)d["number"];
            e.Cliente = Util.Limpiar(d["client"], 120);
            e.Equipo = Util.Limpiar(d["equipment"], 120);
            foreach (object o in (object[])d["modules"]) e.Modulos.Add((string)o);
            foreach (object o in (object[])d["moduleNames"]) e.NombresModulos.Add(Util.Limpiar(o, 80));
            e.EmitidaEl = (string)d["issuedAt"];
            e.VenceEl = (string)d["expiresOn"];
            e.Huella = (Dictionary<string, object>)d["fingerprint"];
            e.Req = (string)d["req"];
            e.Lic = (string)d["lic"];
            return e;
        }

        static Dictionary<string, object> AObjeto(Emitida e)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d.Add("number", e.Numero);
            d.Add("client", e.Cliente);
            d.Add("equipment", e.Equipo);
            d.Add("modules", e.Modulos);
            d.Add("moduleNames", e.NombresModulos);
            d.Add("issuedAt", e.EmitidaEl);
            d.Add("expiresOn", e.VenceEl);
            d.Add("fingerprint", e.Huella);
            d.Add("req", e.Req);
            d.Add("lic", e.Lic);
            return d;
        }

        public void Agregar(Emitida nueva)
        {
            List<Emitida> lista = Cargar();
            lista.Add(nueva);
            List<object> objetos = new List<object>();
            foreach (Emitida e in lista) objetos.Add(AObjeto(e));
            Dictionary<string, object> d = new Dictionary<string, object>();
            d.Add("version", 1);
            d.Add("issued", objetos);
            Util.Escribir(Ruta, Util.Utf8.GetBytes(Util.Json(Maximo).Serialize(d)));
        }

        public static string SiguienteNumero(IEnumerable<Emitida> lista, int anio)
        {
            int mayor = 0;
            foreach (Emitida e in lista)
            {
                Match m = Regex.Match(e.Numero ?? "", "\\AOG-([0-9]{4})-([0-9]{4,9})\\z");
                if (!m.Success || int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) != anio) continue;
                mayor = Math.Max(mayor, int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture));
            }
            return "OG-" + anio.ToString("0000", CultureInfo.InvariantCulture) + "-" + (mayor + 1).ToString("0000", CultureInfo.InvariantCulture);
        }

        /// <summary>Licencias ya emitidas para el mismo equipo (regla del contrato).</summary>
        public static List<Emitida> DelEquipo(IEnumerable<Emitida> lista, IDictionary<string, object> huella)
        {
            List<Emitida> res = new List<Emitida>();
            foreach (Emitida e in lista) if (Huella.MismoEquipo(e.Huella, huella)) res.Add(e);
            return res;
        }

        public static List<Emitida> Filtrar(IEnumerable<Emitida> lista, string texto)
        {
            CompareInfo comparar = CultureInfo.InvariantCulture.CompareInfo;
            CompareOptions opciones = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace;
            List<Emitida> res = new List<Emitida>();
            foreach (Emitida e in lista)
            {
                string todo = e.Numero + " " + e.Cliente + " " + e.Equipo + " " + string.Join(" ", e.NombresModulos.ToArray());
                if (string.IsNullOrWhiteSpace(texto) || comparar.IndexOf(todo, texto.Trim(), opciones) >= 0) res.Add(e);
            }
            return res;
        }

        /// <summary>
        /// Firma, escribe el .lic, lo relee y verifica, y recién entonces lo anota como emitido.
        /// </summary>
        public Emitida Emitir(ClaveAbierta clave, Solicitud s, string numero, string cliente, DateTime? venceEl,
            IEnumerable<string> modulos, string destino, DateTime ahora)
        {
            List<Emitida> lista = Cargar();
            foreach (Emitida x in lista)
                if (x.Numero == numero) throw new LicenciaException("El número " + numero + " ya se usó. Volvé a generar.");

            byte[] data = Licencia.Datos(s, numero, cliente, ahora.ToUniversalTime(), venceEl, modulos);
            byte[] archivo = Licencia.Firmar(data, clave.Privada);
            Licencia.Verificar(archivo, clave.Publica);
            Util.Escribir(destino, archivo);
            Dictionary<string, object> leido = Licencia.Verificar(Util.Leer(destino, Util.MaximoArchivo), clave.Publica);
            if ((string)leido["number"] != numero) throw new LicenciaException("El archivo escrito no coincide con la licencia generada.");

            Emitida e = new Emitida();
            e.Numero = numero;
            e.Cliente = (string)leido["client"];
            e.Equipo = s.MachineName;
            foreach (object o in (object[])leido["modules"])
            {
                e.Modulos.Add((string)o);
                e.NombresModulos.Add(Modulos.Buscar(s.Modules, (string)o).Name);
            }
            e.EmitidaEl = (string)leido["issuedAt"];
            e.VenceEl = (string)leido["expiresOn"];
            e.Huella = s.Fingerprint;
            e.Req = s.Texto;
            e.Lic = Util.Utf8.GetString(archivo);
            try { Agregar(e); }
            catch (Exception ex)
            {
                throw new LicenciaException("El .lic se generó, pero no se pudo anotar en «Emitidas»: " + ex.Message);
            }
            return e;
        }
    }
}

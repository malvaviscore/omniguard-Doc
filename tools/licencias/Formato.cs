// Núcleo sin interfaz: contrato de .req, .pub y .lic (docs/formato-licencias.md). Solo C# 5.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace OmniGuard.Licencias
{
    /// <summary>Error con un mensaje que se puede mostrar tal cual al usuario.</summary>
    public class LicenciaException : Exception
    {
        public LicenciaException(string message) : base(message) { }
    }

    public static class Util
    {
        public const int MaximoArchivo = 64 * 1024;

        public static readonly Encoding Utf8 = new UTF8Encoding(false, true);

        public static string Hex(byte[] bytes)
        {
            StringBuilder sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        public static byte[] Sha256(byte[] bytes)
        {
            using (SHA256 sha = SHA256.Create()) return sha.ComputeHash(bytes);
        }

        public static string Base64Url(byte[] bytes)
        {
            return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        public static byte[] DeBase64Url(string text)
        {
            string s = text.Replace('-', '+').Replace('_', '/');
            while (s.Length % 4 != 0) s += "=";
            return Convert.FromBase64String(s);
        }

        /// <summary>Quita caracteres de control y de formato (incluye los de dirección del texto) y recorta.</summary>
        public static string Limpiar(object valor, int maximo)
        {
            string s = valor as string;
            if (s == null)
            {
                if (valor is int || valor is long || valor is decimal || valor is double)
                    s = Convert.ToString(valor, CultureInfo.InvariantCulture);
                else return "";
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < s.Length && sb.Length < maximo; i++)
            {
                char c = s[i];
                if (char.IsHighSurrogate(c))
                {
                    if (i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]) && sb.Length + 2 <= maximo)
                    {
                        sb.Append(c).Append(s[i + 1]);
                        i++;
                    }
                    continue;
                }
                if (char.IsLowSurrogate(c)) continue;
                UnicodeCategory cat = char.GetUnicodeCategory(c);
                if (c == '\n' || c == '\r' || c == '\t' || cat == UnicodeCategory.LineSeparator || cat == UnicodeCategory.ParagraphSeparator) sb.Append(' ');
                else if (cat != UnicodeCategory.Control && cat != UnicodeCategory.Format) sb.Append(c);
            }
            return sb.ToString().Trim();
        }

        public static JavaScriptSerializer Json(int maximo)
        {
            JavaScriptSerializer j = new JavaScriptSerializer();
            j.MaxJsonLength = maximo;
            j.RecursionLimit = 20;
            return j;
        }

        public static Dictionary<string, object> Objeto(string json, int maximo)
        {
            object o;
            try { o = Json(maximo).DeserializeObject(json); }
            catch (Exception) { throw new LicenciaException("El contenido no es un JSON válido."); }
            Dictionary<string, object> d = o as Dictionary<string, object>;
            if (d == null) throw new LicenciaException("El contenido no es un objeto JSON.");
            return d;
        }

        public static object Valor(IDictionary<string, object> d, string clave)
        {
            object v;
            return d != null && d.TryGetValue(clave, out v) ? v : null;
        }

        /// <summary>Lee un archivo sin superar el máximo indicado.</summary>
        public static byte[] Leer(string ruta, int maximo)
        {
            using (FileStream f = new FileStream(ruta, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (f.Length > maximo) throw new LicenciaException("El archivo es demasiado grande (máximo " + (maximo / 1024) + " KB).");
                byte[] datos = new byte[(int)f.Length];
                int leido = 0;
                while (leido < datos.Length)
                {
                    int n = f.Read(datos, leido, datos.Length - leido);
                    if (n <= 0) throw new IOException("No se pudo leer el archivo completo.");
                    leido += n;
                }
                return datos;
            }
        }

        /// <summary>Escritura atómica: archivo temporal en la misma carpeta y reemplazo.</summary>
        public static void Escribir(string ruta, byte[] datos)
        {
            string completa = Path.GetFullPath(ruta);
            string carpeta = Path.GetDirectoryName(completa);
            Directory.CreateDirectory(carpeta);
            string temporal = Path.Combine(carpeta, "~" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (FileStream f = new FileStream(temporal, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    f.Write(datos, 0, datos.Length);
                    f.Flush(true);
                }
                if (!File.Exists(completa)) File.Move(temporal, completa);
                else
                {
                    try { File.Replace(temporal, completa, null); }
                    // Algunas unidades extraíbles o de red no admiten el reemplazo atómico.
                    catch (PlatformNotSupportedException) { File.Copy(temporal, completa, true); }
                    catch (IOException) { File.Copy(temporal, completa, true); }
                }
            }
            finally
            {
                if (File.Exists(temporal)) File.Delete(temporal);
            }
        }

        public static string NombreLicencia(string cliente, string numero)
        {
            string limpio = Limpiar(cliente, 200);
            char[] invalidos = Path.GetInvalidFileNameChars();
            StringBuilder sb = new StringBuilder();
            foreach (char c in limpio)
            {
                bool malo = Array.IndexOf(invalidos, c) >= 0 || char.IsWhiteSpace(c) || c == '.';
                if (!malo) sb.Append(c);
                else if (sb.Length > 0 && sb[sb.Length - 1] != '-') sb.Append('-');
            }
            string nombre = Limpiar(sb.ToString(), 60).Trim('-', ' ');
            if (nombre.Length == 0) nombre = "cliente";
            return "OmniGuard-" + nombre + "-" + numero + ".lic";
        }
    }

    public class Modulo
    {
        public string Key;
        public string Name;
        public string Description;
        public string Requires;
    }

    public static class Modulos
    {
        /// <summary>
        /// Marca o desmarca un módulo y arrastra las dependencias. Devuelve las claves (distintas de la pedida)
        /// que cambiaron por ese arrastre.
        /// </summary>
        public static List<string> Cambiar(IList<Modulo> lista, ICollection<string> marcados, string key, bool marcar)
        {
            List<string> otros = new List<string>();
            Queue<string> pendientes = new Queue<string>();
            pendientes.Enqueue(key);
            HashSet<string> vistos = new HashSet<string>();
            while (pendientes.Count > 0)
            {
                string actual = pendientes.Dequeue();
                if (!vistos.Add(actual)) continue;
                Modulo modulo = Buscar(lista, actual);
                if (modulo == null) continue;
                bool estaba = marcados.Contains(actual);
                if (marcar && !estaba) marcados.Add(actual);
                if (!marcar && estaba) marcados.Remove(actual);
                if (actual != key && estaba != marcar) otros.Add(actual);
                if (marcar)
                {
                    if (modulo.Requires != null) pendientes.Enqueue(modulo.Requires);
                }
                else
                {
                    foreach (Modulo m in lista) if (m.Requires == actual) pendientes.Enqueue(m.Key);
                }
            }
            return otros;
        }

        public static Modulo Buscar(IList<Modulo> lista, string key)
        {
            foreach (Modulo m in lista) if (m.Key == key) return m;
            return null;
        }

        /// <summary>Claves marcadas con sus requisitos, en el orden de la lista.</summary>
        public static List<string> Completar(IList<Modulo> lista, IEnumerable<string> marcados)
        {
            HashSet<string> set = new HashSet<string>();
            foreach (string key in marcados)
            {
                if (Buscar(lista, key) == null) throw new LicenciaException("Módulo que no está en la solicitud.");
                Cambiar(lista, set, key, true);
            }
            List<string> res = new List<string>();
            foreach (Modulo m in lista) if (set.Contains(m.Key)) res.Add(m.Key);
            return res;
        }
    }

    public static class Huella
    {
        public static string Texto(IDictionary<string, object> huella, string clave)
        {
            string s = Util.Valor(huella, clave) as string;
            return string.IsNullOrEmpty(s) ? null : s;
        }

        public static List<string> Macs(IDictionary<string, object> huella)
        {
            List<string> res = new List<string>();
            IEnumerable lista = Util.Valor(huella, "macs") as IEnumerable;
            if (lista == null || lista is string) return res;
            foreach (object o in lista)
            {
                string s = o as string;
                if (!string.IsNullOrEmpty(s)) res.Add(s);
            }
            return res;
        }

        static bool TienePlaca(IDictionary<string, object> h)
        {
            return Texto(h, "boardUuid") != null || Texto(h, "boardSerial") != null;
        }

        /// <summary>Si el equipo puede volver a reconocerse con la regla de «Mismo equipo» del contrato.</summary>
        public static bool Suficiente(IDictionary<string, object> h)
        {
            if (TienePlaca(h)) return Texto(h, "diskSerial") != null || Texto(h, "osId") != null || Macs(h).Count > 0;
            return Texto(h, "diskSerial") != null && Texto(h, "osId") != null;
        }

        static bool Igual(IDictionary<string, object> a, IDictionary<string, object> b, string clave)
        {
            string x = Texto(a, clave);
            return x != null && x == Texto(b, clave);
        }

        /// <summary>a = huella de la licencia; b = huella del equipo.</summary>
        public static bool MismoEquipo(IDictionary<string, object> a, IDictionary<string, object> b)
        {
            if (!TienePlaca(a)) return Igual(a, b, "diskSerial") && Igual(a, b, "osId");
            if (!Igual(a, b, "boardUuid") && !Igual(a, b, "boardSerial")) return false;
            if (Igual(a, b, "diskSerial") || Igual(a, b, "osId")) return true;
            List<string> otras = Macs(b);
            foreach (string mac in Macs(a)) if (otras.Contains(mac)) return true;
            return false;
        }
    }

    /// <summary>Solicitud (.req). Todo su texto es NO confiable: llega recortado y sin caracteres de control.</summary>
    public class Solicitud
    {
        const string Cabecera = "OMNIGUARD-REQ 1";
        static readonly string[] CamposHuella = { "boardUuid", "boardSerial", "biosSerial", "diskSerial", "cpuId", "osId" };

        public string Id;
        public string CreatedAt;
        public string Version;
        public string Client;
        public string Note;
        public string MachineName;
        public string Manufacturer;
        public string Model;
        public string Os;
        public string Platform;
        public string Cpu;
        public Dictionary<string, object> Fingerprint;
        public List<Modulo> Modules;
        /// <summary>Texto normalizado del archivo, para guardarlo en «Emitidas».</summary>
        public string Texto;

        public bool Suficiente { get { return Huella.Suficiente(Fingerprint); } }

        public static Solicitud Abrir(string ruta)
        {
            return Leer(Util.Leer(ruta, Util.MaximoArchivo));
        }

        public static Solicitud Leer(byte[] datos)
        {
            if (datos.Length > Util.MaximoArchivo) throw new LicenciaException("El archivo es demasiado grande (máximo 64 KB).");
            string texto;
            try { texto = Util.Utf8.GetString(datos); }
            catch (ArgumentException) { throw new LicenciaException("El archivo no es texto UTF-8 válido."); }
            if (texto.Length > 0 && texto[0] == '\uFEFF') texto = texto.Substring(1);
            texto = texto.Replace("\r", "").TrimEnd('\n');

            int primero = texto.IndexOf('\n');
            int ultimo = texto.LastIndexOf('\n');
            string cabecera = primero < 0 ? texto : texto.Substring(0, primero);
            if (cabecera != Cabecera)
            {
                if (cabecera.StartsWith("OMNIGUARD-REQ ", StringComparison.Ordinal))
                    throw new LicenciaException("La solicitud usa un formato más nuevo que esta aplicación.");
                throw new LicenciaException("No es una solicitud de licencia de OmniGuard (.req).");
            }
            if (ultimo <= primero) throw new LicenciaException("La solicitud está incompleta.");
            string suma = texto.Substring(ultimo + 1);
            if (!Regex.IsMatch(suma, "\\ASHA256 [0-9a-f]{64}\\z")) throw new LicenciaException("La solicitud está incompleta: falta la suma de control.");
            string json = texto.Substring(primero + 1, ultimo - primero - 1);
            if (Util.Hex(Util.Sha256(Util.Utf8.GetBytes(json))) != suma.Substring(7))
                throw new LicenciaException("La solicitud está dañada o fue modificada (la suma de control no coincide). Pedí una nueva.");

            Dictionary<string, object> d = Util.Objeto(json, Util.MaximoArchivo);
            if (Util.Valor(d, "product") as string != "OmniGuard") throw new LicenciaException("La solicitud no es de OmniGuard.");

            Solicitud s = new Solicitud();
            s.Texto = texto + "\n";
            s.Id = Util.Limpiar(Util.Valor(d, "id"), 40);
            if (s.Id.Length == 0) throw new LicenciaException("La solicitud no tiene identificador.");
            s.CreatedAt = Util.Limpiar(Util.Valor(d, "createdAt"), 40);
            s.Version = Util.Limpiar(Util.Valor(d, "version"), 40);
            s.Client = Util.Limpiar(Util.Valor(d, "client"), 120);
            s.Note = Util.Limpiar(Util.Valor(d, "note"), 500);

            Dictionary<string, object> m = Util.Valor(d, "machine") as Dictionary<string, object>;
            s.MachineName = Util.Limpiar(Util.Valor(m, "name"), 120);
            s.Manufacturer = Util.Limpiar(Util.Valor(m, "manufacturer"), 120);
            s.Model = Util.Limpiar(Util.Valor(m, "model"), 120);
            s.Os = Util.Limpiar(Util.Valor(m, "os"), 160);
            s.Platform = Util.Limpiar(Util.Valor(m, "platform"), 40);
            s.Cpu = Util.Limpiar(Util.Valor(m, "cpu"), 160);

            s.Fingerprint = Util.Valor(d, "fingerprint") as Dictionary<string, object>;
            if (s.Fingerprint == null) throw new LicenciaException("La solicitud no trae la identificación del equipo.");
            ValidarHuella(s.Fingerprint);
            s.Modules = LeerModulos(Util.Valor(d, "modules") as object[]);
            return s;
        }

        // La huella se copia tal cual al .lic, así que acá se rechaza lo que no cumpla en vez de recortarlo.
        static void ValidarHuella(Dictionary<string, object> h)
        {
            foreach (string campo in CamposHuella)
            {
                object v = Util.Valor(h, campo);
                if (v != null && !(v is string && ((string)v).Length <= 200))
                    throw new LicenciaException("La identificación del equipo no es válida (" + campo + ").");
            }
            object[] macs = Util.Valor(h, "macs") as object[];
            if (macs == null || macs.Length > 64) throw new LicenciaException("La identificación del equipo no es válida (macs).");
            foreach (object mac in macs)
                if (!(mac is string && ((string)mac).Length <= 32)) throw new LicenciaException("La identificación del equipo no es válida (macs).");
        }

        static List<Modulo> LeerModulos(object[] lista)
        {
            if (lista == null || lista.Length > 50) throw new LicenciaException("La solicitud no trae una lista de módulos válida.");
            List<Modulo> res = new List<Modulo>();
            foreach (object o in lista)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                string key = Util.Valor(d, "key") as string;
                if (key == null || !Regex.IsMatch(key, "\\A[A-Za-z0-9_-]{1,40}\\z") || Modulos.Buscar(res, key) != null)
                    throw new LicenciaException("La solicitud no trae una lista de módulos válida.");
                Modulo m = new Modulo();
                m.Key = key;
                m.Name = Util.Limpiar(Util.Valor(d, "name"), 80);
                if (m.Name.Length == 0) m.Name = key;
                m.Description = Util.Limpiar(Util.Valor(d, "description"), 300);
                m.Requires = Util.Valor(d, "requires") as string;
                res.Add(m);
            }
            foreach (Modulo m in res) if (m.Requires != null && Modulos.Buscar(res, m.Requires) == null) m.Requires = null;
            return res;
        }
    }

    public class ClavePublica
    {
        public byte[] X;
        public byte[] Y;

        public string KeyId
        {
            get
            {
                byte[] xy = new byte[64];
                Buffer.BlockCopy(X, 0, xy, 0, 32);
                Buffer.BlockCopy(Y, 0, xy, 32, 32);
                return Util.Hex(Util.Sha256(xy)).Substring(0, 16);
            }
        }

        public static ClavePublica De(CngKey key)
        {
            byte[] blob = key.Export(CngKeyBlobFormat.EccPublicBlob);
            if (blob.Length != 72) throw new LicenciaException("La clave no es ECDSA P-256.");
            ClavePublica p = new ClavePublica();
            p.X = new byte[32];
            p.Y = new byte[32];
            Buffer.BlockCopy(blob, 8, p.X, 0, 32);
            Buffer.BlockCopy(blob, 40, p.Y, 0, 32);
            return p;
        }

        public CngKey Importar()
        {
            byte[] blob = new byte[72];
            blob[0] = 0x45; blob[1] = 0x43; blob[2] = 0x53; blob[3] = 0x31; // "ECS1": pública ECDSA P-256
            blob[4] = 32;
            Buffer.BlockCopy(X, 0, blob, 8, 32);
            Buffer.BlockCopy(Y, 0, blob, 40, 32);
            return CngKey.Import(blob, CngKeyBlobFormat.EccPublicBlob);
        }

        public byte[] ArchivoPub()
        {
            return Util.Utf8.GetBytes("{\n  \"format\": \"omniguard-pub\",\n  \"version\": 1,\n  \"alg\": \"ECDSA-P256-SHA256\",\n  \"keyId\": \"" + KeyId
                + "\",\n  \"x\": \"" + Util.Base64Url(X) + "\",\n  \"y\": \"" + Util.Base64Url(Y) + "\"\n}\n");
        }
    }

    public static class Licencia
    {
        static readonly byte[] Prefijo = Encoding.ASCII.GetBytes("OmniGuard-LIC-v1\n");

        static byte[] Firmado(byte[] data)
        {
            byte[] res = new byte[Prefijo.Length + data.Length];
            Buffer.BlockCopy(Prefijo, 0, res, 0, Prefijo.Length);
            Buffer.BlockCopy(data, 0, res, Prefijo.Length, data.Length);
            return res;
        }

        public static string Fecha(DateTime d)
        {
            return d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }

        /// <summary>Arma los bytes de «data». expiraEl es null cuando no vence.</summary>
        public static byte[] Datos(Solicitud s, string numero, string cliente, DateTime emitidaUtc, DateTime? expiraEl, IEnumerable<string> modulos)
        {
            cliente = Util.Limpiar(cliente, 120);
            if (cliente.Length == 0) throw new LicenciaException("Falta el nombre del cliente.");
            if (!s.Suficiente) throw new LicenciaException("La solicitud no identifica al equipo lo suficiente para licenciarlo.");
            if (expiraEl.HasValue && expiraEl.Value.Date < emitidaUtc.ToLocalTime().Date)
                throw new LicenciaException("El vencimiento no puede ser anterior a hoy.");

            Dictionary<string, object> machine = new Dictionary<string, object>();
            machine.Add("name", s.MachineName);
            machine.Add("manufacturer", s.Manufacturer);
            machine.Add("model", s.Model);
            machine.Add("platform", s.Platform);

            Dictionary<string, object> d = new Dictionary<string, object>();
            d.Add("number", numero);
            d.Add("client", cliente);
            d.Add("issuedAt", emitidaUtc.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture));
            d.Add("expiresOn", expiraEl.HasValue ? Fecha(expiraEl.Value) : null);
            d.Add("modules", Modulos.Completar(s.Modules, modulos));
            d.Add("requestId", s.Id);
            d.Add("machine", machine);
            d.Add("fingerprint", s.Fingerprint);
            return Util.Utf8.GetBytes(Util.Json(Util.MaximoArchivo * 4).Serialize(d));
        }

        /// <summary>Devuelve el contenido del archivo .lic.</summary>
        public static byte[] Firmar(byte[] data, CngKey privada)
        {
            byte[] firma;
            using (ECDsaCng ecdsa = new ECDsaCng(privada))
            {
                ecdsa.HashAlgorithm = CngAlgorithm.Sha256;
                firma = ecdsa.SignData(Firmado(data));
            }
            byte[] res = Util.Utf8.GetBytes("{\n  \"format\": \"omniguard-lic\",\n  \"version\": 1,\n  \"keyId\": \"" + ClavePublica.De(privada).KeyId
                + "\",\n  \"data\": \"" + Convert.ToBase64String(data) + "\",\n  \"signature\": \"" + Convert.ToBase64String(firma) + "\"\n}\n");
            if (res.Length > Util.MaximoArchivo) throw new LicenciaException("La licencia resultante supera los 64 KB. Pedí una solicitud nueva.");
            return res;
        }

        /// <summary>Comprueba formato y firma y devuelve el contenido de «data».</summary>
        public static Dictionary<string, object> Verificar(byte[] archivo, ClavePublica publica)
        {
            if (archivo.Length > Util.MaximoArchivo) throw new LicenciaException("La licencia supera los 64 KB.");
            byte[] data, firma;
            Dictionary<string, object> d;
            try
            {
                d = Util.Objeto(Util.Utf8.GetString(archivo), Util.MaximoArchivo);
                data = Convert.FromBase64String((string)d["data"]);
                firma = Convert.FromBase64String((string)d["signature"]);
            }
            catch (LicenciaException) { throw; }
            catch (Exception) { throw new LicenciaException("El archivo de licencia está dañado."); }
            if (Util.Valor(d, "format") as string != "omniguard-lic" || !(Util.Valor(d, "version") is int) || (int)d["version"] != 1)
                throw new LicenciaException("No es una licencia de OmniGuard.");
            if (Util.Valor(d, "keyId") as string != publica.KeyId) throw new LicenciaException("La licencia está firmada con otra clave.");
            bool valida;
            using (CngKey key = publica.Importar())
            using (ECDsaCng ecdsa = new ECDsaCng(key))
            {
                ecdsa.HashAlgorithm = CngAlgorithm.Sha256;
                valida = firma.Length == 64 && ecdsa.VerifyData(Firmado(data), firma);
            }
            if (!valida) throw new LicenciaException("La firma de la licencia no es válida.");
            return Util.Objeto(Util.Utf8.GetString(data), Util.MaximoArchivo);
        }
    }
}

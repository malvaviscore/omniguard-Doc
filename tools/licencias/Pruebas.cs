// Pruebas en consola. Uso:
//   Pruebas.exe [probar] [--tmp <carpeta>]
//   Pruebas.exe emitir <solicitud.req> <salida.lic> <salida.pub> [--tmp <carpeta>]
//   Pruebas.exe capturas <carpeta de salida> [--tmp <carpeta>]
// Las contraseñas las genera el propio programa; no se aceptan por argumento. Solo C# 5.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace OmniGuard.Licencias
{
    public static class Pruebas
    {
        static int bien, mal;
        static string tmp;

        static void Ok(bool condicion, string nombre)
        {
            if (condicion) bien++;
            else mal++;
            Console.WriteLine((condicion ? "  ok    " : "  FALLA ") + nombre);
        }

        static void Falla(Action accion, string fragmento, string nombre)
        {
            try
            {
                accion();
                Ok(false, nombre + " (no dio error)");
            }
            catch (LicenciaException ex)
            {
                Ok(ex.Message.IndexOf(fragmento, StringComparison.OrdinalIgnoreCase) >= 0, nombre + " -> " + ex.Message);
            }
        }

        static byte[] Contrasena()
        {
            byte[] r = new byte[18];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(r);
            return Encoding.UTF8.GetBytes(Convert.ToBase64String(r) + "ñá");
        }

        static string Sub(string nombre)
        {
            string d = Path.Combine(tmp, nombre);
            Directory.CreateDirectory(d);
            return d;
        }

        const string Json = "{\n  \"id\": \"REQ-3F9A1C27\",\n  \"createdAt\": \"2026-12-24T18:00:00.000Z\",\n  \"product\": \"OmniGuard\",\n"
            + "  \"version\": \"1.26.0\",\n  \"client\": \"Compañía Ñandú S.A.\",\n  \"note\": \"Sede central, portería\",\n"
            + "  \"machine\": { \"name\": \"SRV-PORTERÍA\", \"manufacturer\": \"Dell Inc.\", \"model\": \"PowerEdge T150\", \"os\": \"Windows Server 2022 Standard\", \"platform\": \"win32\", \"cpu\": \"Intel Xeon E-2314\", \"memoryGb\": 32 },\n"
            + "  \"fingerprint\": { \"boardUuid\": \"4C4C4544-0042-3510-8052-B7C04F565031\", \"boardSerial\": \"CN1234567\", \"biosSerial\": null, \"diskSerial\": \"S4EVNX0R\", \"cpuId\": null, \"osId\": \"0F8FAD5B-D9CB-469F-A165-70867728950E\", \"macs\": [\"001122334455\"] },\n"
            + "  \"modules\": [\n"
            + "    { \"key\": \"alarms\", \"name\": \"Alarmas y protocolos\", \"description\": \"Alarmas, incidencias, protocolos y perfiles de operador.\", \"requires\": null },\n"
            + "    { \"key\": \"automations\", \"name\": \"Automatizaciones\", \"description\": \"Reglas y acciones automáticas.\", \"requires\": \"alarms\" },\n"
            + "    { \"key\": \"access\", \"name\": \"Control de acceso y lector de tarjetas\", \"description\": \"Puertas, salidas, eventos de acceso y lectura de tarjetas.\", \"requires\": null },\n"
            + "    { \"key\": \"credentials\", \"name\": \"Acreditaciones\", \"description\": \"Tarjetas DESFire, empresas y zonas.\", \"requires\": \"access\" },\n"
            + "    { \"key\": \"reports\", \"name\": \"Informes\", \"description\": \"Reportes en pantalla, Excel y PDF.\", \"requires\": null },\n"
            + "    { \"key\": \"telephony\", \"name\": \"Telefonía e intercomunicadores\", \"description\": \"Llamadas, intercomunicadores y megafonía (Asterisk).\", \"requires\": null }\n"
            + "  ]\n}";

        static string Req(string json)
        {
            return "OMNIGUARD-REQ 1\n" + json + "\nSHA256 " + Util.Hex(Util.Sha256(Util.Utf8.GetBytes(json))) + "\n";
        }

        static Solicitud Leer(string texto)
        {
            return Solicitud.Leer(Util.Utf8.GetBytes(texto));
        }

        [STAThread]
        public static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            List<string> a = new List<string>(args);
            string raizTmp = Path.GetTempPath();
            int i = a.IndexOf("--tmp");
            if (i >= 0 && i + 1 < a.Count)
            {
                raizTmp = a[i + 1];
                a.RemoveRange(i, 2);
            }
            tmp = Path.Combine(Path.GetFullPath(raizTmp), "og-pruebas-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tmp);
            try
            {
                string orden = a.Count > 0 ? a[0] : "probar";
                if (orden == "emitir" && a.Count == 4) return Emitir(a[1], a[2], a[3]);
                if (orden == "capturas" && a.Count == 2) return Capturas(a[1]);
                if (orden != "probar")
                {
                    Console.WriteLine("Orden no reconocida.");
                    return 2;
                }
                ProbarClave();
                ProbarSolicitud();
                ProbarLicencia();
                ProbarModulos();
                ProbarRegistro();
                ProbarNombres();
                Console.WriteLine();
                Console.WriteLine(bien + " correctas, " + mal + " fallidas");
                return mal == 0 ? 0 : 1;
            }
            catch (Exception ex)
            {
                Console.WriteLine(ex);
                return 1;
            }
            finally
            {
                Directory.Delete(tmp, true);
            }
        }

        static void ProbarClave()
        {
            Console.WriteLine("Clave");
            AlmacenClave almacen = new AlmacenClave(Sub("clave"));
            byte[] buena = Contrasena(), otra = Contrasena();
            Falla(delegate { almacen.Crear(Encoding.UTF8.GetBytes("corta")); }, "al menos 10", "contraseña corta rechazada");
            Falla(delegate { almacen.Crear(Encoding.UTF8.GetBytes("ñññññññññ")); }, "al menos 10", "9 caracteres de 2 bytes rechazados");
            string keyId;
            using (ClaveAbierta c = almacen.Crear(buena)) keyId = c.Publica.KeyId;
            using (ClaveAbierta c = almacen.Abrir(buena)) Ok(c.Publica.KeyId == keyId, "ida y vuelta con la contraseña correcta");
            Falla(delegate { almacen.Abrir(otra); }, "incorrecta", "contraseña incorrecta");
            Falla(delegate { almacen.Crear(otra); }, "no se sobrescribe", "crear no pisa una clave existente");

            byte[] original = File.ReadAllBytes(almacen.Ruta);
            string texto = Util.Utf8.GetString(original);
            foreach (string campo in new[] { "salt", "iv", "data", "mac" })
            {
                int p = texto.IndexOf("\"" + campo + "\": \"", StringComparison.Ordinal) + campo.Length + 5;
                char[] letras = texto.ToCharArray();
                letras[p] = letras[p] == 'A' ? 'B' : 'A';
                byte[] alterado = Util.Utf8.GetBytes(new string(letras));
                Falla(delegate { CifradoClave.Abrir(alterado, buena); }, "dañado", "archivo alterado en " + campo);
            }
            Falla(delegate { CifradoClave.Abrir(Util.Utf8.GetBytes(texto.Replace("600000", "600001")), buena); }, "dañado", "iteraciones alteradas");
            Falla(delegate { CifradoClave.Abrir(Util.Utf8.GetBytes(texto.Replace("600000", "1000")), buena); }, "dañado", "iteraciones rebajadas");
            Falla(delegate { CifradoClave.Abrir(Util.Utf8.GetBytes("{"), buena); }, "dañado", "archivo roto");

            byte[] nueva = Contrasena();
            Falla(delegate { almacen.CambiarContrasena(otra, nueva); }, "incorrecta", "cambiar exige la contraseña actual");
            almacen.CambiarContrasena(buena, nueva);
            using (ClaveAbierta c = almacen.Abrir(nueva)) Ok(c.Publica.KeyId == keyId, "contraseña cambiada, misma clave");
            Falla(delegate { almacen.Abrir(buena); }, "incorrecta", "la contraseña anterior ya no abre");

            string copia = Path.Combine(Sub("copias"), "copia.ogkey");
            Ok(!almacen.CopiaHecha(keyId), "sin copia todavía");
            Falla(delegate { almacen.HacerCopia(Path.Combine(almacen.Carpeta, "x.ogkey"), keyId); }, "fuera de la carpeta", "la copia no va en la carpeta de datos");
            almacen.HacerCopia(copia, keyId);
            Ok(almacen.CopiaHecha(keyId), "copia anotada");

            AlmacenClave otroAlmacen = new AlmacenClave(Sub("clave2"));
            string otroId;
            using (ClaveAbierta c = otroAlmacen.Crear(otra)) otroId = c.Publica.KeyId;
            string anterior = null;
            Falla(delegate { otroAlmacen.Restaurar(copia, nueva, false, out anterior); }, "sin confirmación", "restaurar no pisa sin confirmar");
            Falla(delegate { otroAlmacen.Restaurar(copia, otra, true, out anterior); }, "incorrecta", "restaurar con contraseña incorrecta");
            using (ClaveAbierta c = otroAlmacen.Abrir(otra)) Ok(c.Publica.KeyId == otroId, "la clave sigue intacta tras los rechazos");
            using (ClaveAbierta c = otroAlmacen.Restaurar(copia, nueva, true, out anterior)) Ok(c.Publica.KeyId == keyId, "copia restaurada");
            using (ClaveAbierta c = CifradoClave.Abrir(File.ReadAllBytes(anterior), otra)) Ok(c.Publica.KeyId == otroId, "la anterior quedó renombrada");
            Ok(Directory.GetFiles(almacen.Carpeta, "*.tmp").Length == 0, "sin temporales");
        }

        static void ProbarSolicitud()
        {
            Console.WriteLine("Solicitud");
            Solicitud s = Leer(Req(Json));
            Ok(s.Client == "Compañía Ñandú S.A." && s.MachineName == "SRV-PORTERÍA" && s.Modules.Count == 6 && s.Suficiente, "válida");
            Ok(Leer(Req(Json).Replace("\n", "\r\n")).Id == "REQ-3F9A1C27", "con \\r\\n");
            Ok(Leer("\uFEFF" + Req(Json)).Id == "REQ-3F9A1C27", "con BOM");
            Ok(Leer(Req(Json) + "\n\n").Id == "REQ-3F9A1C27", "con saltos finales");
            Falla(delegate { Leer(Req(Json).Replace("PowerEdge T150", "PowerEdge T151")); }, "suma de control", "suma mala");
            Falla(delegate { Leer(Req(Json).Substring(0, 200)); }, "incompleta", "truncada");
            Falla(delegate { Leer(Req("{\"x\":\"" + new string('a', 70000) + "\"}")); }, "demasiado grande", "demasiado grande");
            Falla(delegate { Leer(Req("{\"id\": ")); }, "JSON", "JSON roto");
            Falla(delegate { Leer(Req("[1]")); }, "objeto", "JSON que no es objeto");
            Falla(delegate { Leer("hola"); }, "No es una solicitud", "otro archivo");
            Falla(delegate { Leer("OMNIGUARD-REQ 2\n{}\nSHA256 0"); }, "más nuevo", "versión futura");
            Falla(delegate { Solicitud.Leer(new byte[] { 0xFF, 0xFE, 0x41 }); }, "UTF-8", "no es UTF-8");
            Falla(delegate { Leer(Req(Json.Replace("\"macs\": [\"001122334455\"]", "\"macs\": \"x\""))); }, "macs", "macs que no es lista");
            Falla(delegate { Leer(Req(Json.Replace("CN1234567", new string('A', 300)))); }, "boardSerial", "huella demasiado larga");
            Falla(delegate { Leer(Req(Json.Replace("\"key\": \"reports\"", "\"key\": \"alarms\""))); }, "módulos", "módulo repetido");
            Solicitud larga = Leer(Req(Json.Replace("Compañía Ñandú S.A.", "A\\u202eB\\u0000C\\n" + new string('z', 500))));
            Ok(larga.Client.Length == 120 && larga.Client.StartsWith("ABC ", StringComparison.Ordinal), "texto recortado y sin caracteres de control");

            string sinPlaca = Json.Replace("\"4C4C4544-0042-3510-8052-B7C04F565031\"", "null").Replace("\"CN1234567\"", "null");
            Ok(Leer(Req(sinPlaca)).Suficiente, "sin placa pero con disco y sistema: suficiente");
            Ok(!Leer(Req(sinPlaca.Replace("\"S4EVNX0R\"", "null"))).Suficiente, "sin placa ni disco: insuficiente");
            string soloPlaca = Json.Replace("\"S4EVNX0R\"", "null").Replace("\"0F8FAD5B-D9CB-469F-A165-70867728950E\"", "null").Replace("[\"001122334455\"]", "[]");
            Ok(!Leer(Req(soloPlaca)).Suficiente, "solo placa: insuficiente");

            Ok(Huella.MismoEquipo(s.Fingerprint, Leer(Req(Json.Replace("S4EVNX0R", "OTRO"))).Fingerprint), "disco nuevo: mismo equipo");
            Ok(!Huella.MismoEquipo(s.Fingerprint, Leer(Req(sinPlaca)).Fingerprint), "sin placa en el otro: distinto equipo");
            Ok(!Huella.MismoEquipo(Leer(Req(soloPlaca)).Fingerprint, Leer(Req(soloPlaca)).Fingerprint), "null no coincide con null");
        }

        static void ProbarLicencia()
        {
            Console.WriteLine("Licencia");
            Solicitud s = Leer(Req(Json));
            AlmacenClave almacen = new AlmacenClave(Sub("firma"));
            AlmacenClave ajeno = new AlmacenClave(Sub("firma2"));
            using (ClaveAbierta clave = almacen.Crear(Contrasena()))
            using (ClaveAbierta otra = ajeno.Crear(Contrasena()))
            {
                DateTime ahora = DateTime.UtcNow;
                byte[] data = Licencia.Datos(s, "OG-2026-0001", "Peña y Ñañez", ahora, DateTime.Today.AddYears(1), new[] { "credentials", "automations" });
                byte[] lic = Licencia.Firmar(data, clave.Privada);
                Dictionary<string, object> d = Licencia.Verificar(lic, clave.Publica);
                Ok((string)d["client"] == "Peña y Ñañez", "firma y verificación con tildes y ñ");
                Ok(string.Join(",", Array.ConvertAll((object[])d["modules"], Convert.ToString)) == "alarms,automations,access,credentials", "requisitos agregados, en orden");
                Ok((string)d["expiresOn"] == Licencia.Fecha(DateTime.Today.AddYears(1)), "vencimiento");
                Ok(Huella.MismoEquipo((Dictionary<string, object>)d["fingerprint"], s.Fingerprint), "huella copiada");
                Ok(Licencia.Verificar(Licencia.Firmar(Licencia.Datos(s, "OG-2026-0002", "A", ahora, null, new string[0]), clave.Privada), clave.Publica)["expiresOn"] == null, "sin vencimiento es null");

                string texto = Util.Utf8.GetString(lic);
                byte[] alterado = (byte[])data.Clone();
                alterado[alterado.Length - 3] ^= 1;
                string malo = texto.Replace(Convert.ToBase64String(data), Convert.ToBase64String(alterado));
                Falla(delegate { Licencia.Verificar(Util.Utf8.GetBytes(malo), clave.Publica); }, "firma", ".lic alterado");
                Falla(delegate { Licencia.Verificar(lic, otra.Publica); }, "otra clave", "firmada con otra clave");
                Falla(delegate { Licencia.Verificar(Util.Utf8.GetBytes(texto.Substring(0, 60)), clave.Publica); }, "JSON", ".lic truncado");
                Falla(delegate { Licencia.Datos(s, "n", "  ", ahora, null, new string[0]); }, "cliente", "cliente obligatorio");
                Falla(delegate { Licencia.Datos(s, "n", "A", ahora, DateTime.Today.AddDays(-1), new string[0]); }, "anterior a hoy", "vencimiento pasado");
                Falla(delegate { Licencia.Datos(s, "n", "A", ahora, null, new[] { "inventado" }); }, "no está", "módulo que no vino en la solicitud");
            }
        }

        static void ProbarModulos()
        {
            Console.WriteLine("Módulos");
            Solicitud s = Leer(Req(Json));
            HashSet<string> set = new HashSet<string>();
            List<string> otros = Modulos.Cambiar(s.Modules, set, "automations", true);
            Ok(set.SetEquals(new[] { "automations", "alarms" }) && otros.Count == 1 && otros[0] == "alarms", "marcar arrastra el requisito");
            Modulos.Cambiar(s.Modules, set, "credentials", true);
            otros = Modulos.Cambiar(s.Modules, set, "access", false);
            Ok(set.SetEquals(new[] { "automations", "alarms" }) && otros.Count == 1 && otros[0] == "credentials", "desmarcar arrastra los dependientes");
            otros = Modulos.Cambiar(s.Modules, set, "reports", true);
            Ok(otros.Count == 0 && set.Contains("reports"), "módulo sin dependencias");
        }

        static void ProbarRegistro()
        {
            Console.WriteLine("Registro");
            List<Emitida> lista = new List<Emitida>();
            Ok(Registro.SiguienteNumero(lista, 2026) == "OG-2026-0001", "primer número");
            foreach (string n in new[] { "OG-2026-0007", "OG-2026-0002", "basura" })
            {
                Emitida e = new Emitida();
                e.Numero = n;
                lista.Add(e);
            }
            Ok(Registro.SiguienteNumero(lista, 2026) == "OG-2026-0008", "correlativo");
            Ok(Registro.SiguienteNumero(lista, 2027) == "OG-2027-0001", "cambio de año");

            string carpeta = Sub("registro");
            Registro r = new Registro(carpeta);
            AlmacenClave almacen = new AlmacenClave(carpeta);
            using (ClaveAbierta clave = almacen.Crear(Contrasena()))
            {
                Solicitud s = Leer(Req(Json));
                string destino = Path.Combine(Sub("salida"), "a.lic");
                r.Emitir(clave, s, "OG-2026-0001", "Ñandú", null, new[] { "reports" }, destino, DateTime.Now);
                r.Emitir(clave, s, "OG-2026-0002", "Otro", DateTime.Today, new string[0], destino, DateTime.Now);
                List<Emitida> leidas = r.Cargar();
                Ok(leidas.Count == 2 && leidas[0].Cliente == "Ñandú" && leidas[0].VenceEl == null && leidas[0].NombresModulos[0] == "Informes", "se anotan las emitidas");
                Ok(Solicitud.Leer(Util.Utf8.GetBytes(leidas[0].Req)).Id == s.Id, "la solicitud guardada se puede volver a leer");
                Licencia.Verificar(Util.Utf8.GetBytes(leidas[0].Lic), clave.Publica);
                Ok(true, "la copia guardada del .lic verifica");
                Ok(Registro.DelEquipo(leidas, s.Fingerprint).Count == 2, "avisa equipo ya licenciado");
                Ok(Registro.Filtrar(leidas, "nandu").Count == 1 && Registro.Filtrar(leidas, "informes").Count == 1 && Registro.Filtrar(leidas, "").Count == 2, "buscar");
                Falla(delegate { r.Emitir(clave, s, "OG-2026-0001", "x", null, new string[0], destino, DateTime.Now); }, "ya se usó", "número repetido");
            }

            File.WriteAllText(r.Ruta, "{ esto está roto");
            Ok(r.Cargar().Count == 0 && r.Aviso != null, "registro dañado: avisa");
            string[] apartados = Directory.GetFiles(carpeta, "emitidas-dañado-*.json");
            Ok(apartados.Length == 1 && File.ReadAllText(apartados[0]) == "{ esto está roto", "registro dañado: se conserva renombrado");
            File.WriteAllText(r.Ruta, "{\"issued\": [1]}");
            r.Cargar();
            Ok(Directory.GetFiles(carpeta, "emitidas-dañado-*.json").Length == 2, "estructura inválida también se aparta");
        }

        static void ProbarNombres()
        {
            Console.WriteLine("Nombres de archivo");
            string[] casos = { "..\\..\\Windows\\x", "C:/a|b?c*", "   ", "CON", "Peña & Cía.", "a\u202Egpj.exe", new string('x', 300), "😀😀😀" };
            foreach (string caso in casos)
            {
                string n = Util.NombreLicencia(caso, "OG-2026-0001");
                bool ok = n.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && n.Length < 100 && n.StartsWith("OmniGuard-", StringComparison.Ordinal)
                    && n.EndsWith("-OG-2026-0001.lic", StringComparison.Ordinal) && n.IndexOf("..", StringComparison.Ordinal) < 0 && n.IndexOf('\u202E') < 0;
                File.WriteAllText(Path.Combine(Sub("nombres"), n), "x");
                Ok(ok, n);
            }
        }

        // Para probar.mjs: clave temporal con contraseña propia y licencia con todos los módulos del .req.
        static int Emitir(string req, string lic, string pub)
        {
            Solicitud s = Solicitud.Abrir(req);
            string carpeta = Sub("interop");
            using (ClaveAbierta clave = new AlmacenClave(carpeta).Crear(Contrasena()))
            {
                List<string> todos = new List<string>();
                foreach (Modulo m in s.Modules) todos.Add(m.Key);
                new Registro(carpeta).Emitir(clave, s, "OG-2026-0001", s.Client, DateTime.Today.AddYears(1), todos, Path.GetFullPath(lic), DateTime.Now);
                Util.Escribir(Path.GetFullPath(pub), clave.Publica.ArchivoPub());
            }
            return 0;
        }

        // ---------- Capturas de pantalla con datos ficticios ----------

        static void Esperar()
        {
            DispatcherFrame marco = new DispatcherFrame();
            Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle, new Action(delegate { marco.Continue = false; }));
            Dispatcher.PushFrame(marco);
        }

        static void Foto(Ventana v, string carpeta, string nombre, double escala)
        {
            Esperar();
            v.W.UpdateLayout();
            FrameworkElement raiz = (FrameworkElement)v.W.Content;
            RenderTargetBitmap bmp = new RenderTargetBitmap((int)Math.Ceiling(raiz.ActualWidth * escala), (int)Math.Ceiling(raiz.ActualHeight * escala),
                96 * escala, 96 * escala, PixelFormats.Pbgra32);
            bmp.Render(raiz);
            PngBitmapEncoder png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(bmp));
            using (FileStream f = File.Create(Path.Combine(carpeta, nombre + ".png"))) png.Save(f);
            Console.WriteLine(nombre + ".png");
        }

        static T C<T>(Ventana v, string nombre) where T : class
        {
            return (T)v.W.FindName(nombre);
        }

        static int Capturas(string salida)
        {
            string carpeta = Path.GetFullPath(salida);
            Directory.CreateDirectory(carpeta);
            string datos = Sub("capturas");
            AlmacenClave almacen = new AlmacenClave(datos);
            Solicitud s = Leer(Req(Json));
            Ventana v = new Ventana(datos, null);
            v.W.WindowStartupLocation = WindowStartupLocation.Manual;
            v.W.Left = -20000;
            v.W.Top = 0;
            v.W.ShowInTaskbar = false;
            v.W.ShowActivated = false;
            v.W.Show();
            Foto(v, carpeta, "01-primer-uso", 1);
            v.MostrarPanel("PanelAbrir");
            Foto(v, carpeta, "02-contrasena", 1);
            v.MostrarPanel("PanelRestaurar");
            Foto(v, carpeta, "03-restaurar", 1);

            ClaveAbierta clave = almacen.Crear(Contrasena());
            v.Entrar(clave);
            v.Avisar("La copia es obligatoria para continuar.", true);
            Foto(v, carpeta, "04-copia-obligatoria", 1);
            v.MostrarPanel("PanelPub");
            v.Avisar(null, false);
            Foto(v, carpeta, "05-exportar-pub", 1);

            v.MostrarPrincipal();
            Foto(v, carpeta, "06-nueva-vacia", 1);

            Registro r = new Registro(datos);
            string lic = Path.Combine(Sub("lic"), "a.lic");
            r.Emitir(clave, s, "OG-2026-0001", "Compañía Ñandú S.A.", DateTime.Today.AddYears(1), new[] { "alarms", "automations", "access", "credentials", "reports", "telephony" }, lic, DateTime.Now);
            r.Emitir(clave, s, "OG-2026-0002", "Consorcio Torres del Río", null, new[] { "reports" }, lic, DateTime.Now);
            v.Cargar(s, "OmniGuard-SRV-PORTERIA-2026-12-24.req");
            v.Marcar("automations", true);
            Foto(v, carpeta, "07-nueva-con-solicitud", 1);
            Foto(v, carpeta, "07b-nueva-al-200", 2);
            C<ScrollViewer>(v, "Formulario").ScrollToBottom();
            Foto(v, carpeta, "08-nueva-abajo", 1);

            v.W.Width = v.W.MinWidth;
            v.W.Height = v.W.MinHeight;
            C<ScrollViewer>(v, "Formulario").ScrollToTop();
            Foto(v, carpeta, "09-nueva-minimo", 1);
            v.W.Width = 980;
            v.W.Height = 680;

            v.RefrescarEmitidas();
            C<TabControl>(v, "Pestanas").SelectedIndex = 1;
            Esperar();
            C<ListBox>(v, "Lista").SelectedIndex = 0;
            Foto(v, carpeta, "10-emitidas", 1);
            C<TabControl>(v, "Pestanas").SelectedIndex = 2;
            v.Avisar("Contraseña cambiada. Hacé una copia nueva de la clave.", false);
            Foto(v, carpeta, "11-clave", 1);
            v.W.Close();
            return 0;
        }
    }
}

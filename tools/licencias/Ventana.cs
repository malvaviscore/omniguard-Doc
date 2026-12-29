// Interfaz: carga Ventana.xaml y conecta los controles con el núcleo. Solo C# 5.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;

namespace OmniGuard.Licencias
{
    public class Ventana
    {
        public readonly Window W;
        readonly AlmacenClave almacen;
        readonly Registro registro;
        ClaveAbierta clave;
        Solicitud solicitud;
        List<Emitida> emitidas = new List<Emitida>();
        readonly HashSet<string> marcados = new HashSet<string>();
        readonly Dictionary<string, CheckBox> casillas = new Dictionary<string, CheckBox>();
        string copiaElegida;
        string reqPendiente;
        bool primerUso;
        bool ocupado;

        static readonly string[] Paneles = { "PanelCrear", "PanelAbrir", "PanelCopia", "PanelPub", "PanelRestaurar" };

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        public Ventana(string carpetaDatos, string reqInicial)
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Ventana.xaml"))
                W = (Window)XamlReader.Load(s);
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("icono.ico"))
                W.Icon = BitmapFrame.Create(s, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            almacen = new AlmacenClave(carpetaDatos);
            registro = new Registro(carpetaDatos);
            reqPendiente = reqInicial;
            W.SourceInitialized += delegate { BarraOscura(); };
            W.Closed += delegate { if (clave != null) clave.Dispose(); };
            Conectar();
            MostrarPanel(almacen.Existe ? "PanelAbrir" : "PanelCrear");
        }

        void BarraOscura()
        {
            int si = 1;
            // Atributo 20: barra de título oscura. Si Windows no lo admite, queda la barra normal.
            DwmSetWindowAttribute(new WindowInteropHelper(W).Handle, 20, ref si, sizeof(int));
        }

        T C<T>(string nombre) where T : class
        {
            T c = W.FindName(nombre) as T;
            if (c == null) throw new InvalidOperationException("Falta el control " + nombre);
            return c;
        }

        void Clic(string boton, Action accion)
        {
            C<Button>(boton).Click += delegate { Intentar(accion); };
        }

        void Intentar(Action accion)
        {
            if (ocupado) return;
            try
            {
                Avisar(null, false);
                accion();
            }
            catch (Exception ex) { Error(ex); }
        }

        void Error(Exception ex)
        {
            if (ex is LicenciaException || ex is IOException || ex is UnauthorizedAccessException) Avisar(ex.Message, true);
            else Avisar("No se pudo completar: " + ex.Message, true);
        }

        public void Avisar(string texto, bool error)
        {
            Border barra = C<Border>("BarraAviso");
            barra.Visibility = string.IsNullOrEmpty(texto) ? Visibility.Collapsed : Visibility.Visible;
            barra.Background = new SolidColorBrush(error ? Color.FromRgb(0x3A, 0x0D, 0x14) : Color.FromRgb(0x10, 0x1B, 0x3D));
            barra.BorderBrush = new SolidColorBrush(error ? Color.FromRgb(0xC2, 0x3B, 0x4E) : Color.FromRgb(0x3D, 0x6B, 0xFF));
            C<TextBlock>("TextoAviso").Text = texto ?? "";
        }

        bool Confirmar(string texto)
        {
            return MessageBox.Show(W, texto, "OmniGuard Licencias", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) == MessageBoxResult.Yes;
        }

        void Conectar()
        {
            Clic("BtnCrear", Crear);
            Clic("BtnAbrir", Abrir);
            Clic("BtnIrRestaurar1", IrRestaurar);
            Clic("BtnIrRestaurar2", IrRestaurar);
            Clic("BtnIrRestaurar3", IrRestaurar);
            Clic("BtnElegirCopia", ElegirCopia);
            Clic("BtnRestaurar", Restaurar);
            Clic("BtnCancelarRestaurar", CancelarRestaurar);
            Clic("BtnCopiaInicial", delegate { if (GuardarCopia()) MostrarPanel("PanelPub"); });
            Clic("BtnPubInicial", delegate { if (ExportarPub()) MostrarPrincipal(); });
            Clic("BtnContinuar", MostrarPrincipal);
            Clic("BtnAbrirReq", ElegirReq);
            Clic("BtnTodos", delegate { MarcarTodos(true); });
            Clic("BtnNinguno", delegate { MarcarTodos(false); });
            Clic("BtnGenerar", Generar);
            Clic("BtnReemitir", Reemitir);
            Clic("BtnOtraCopia", OtraCopia);
            Clic("BtnCopia", delegate { GuardarCopia(); });
            Clic("BtnPub", delegate { ExportarPub(); });
            Clic("BtnCambiar", CambiarContrasena);

            C<RadioButton>("VenceFecha").Checked += delegate { C<TextBox>("Fecha").IsEnabled = true; };
            C<RadioButton>("VenceFecha").Unchecked += delegate { C<TextBox>("Fecha").IsEnabled = false; };
            C<TextBox>("Buscar").TextChanged += delegate { Intentar(LlenarLista); };
            C<ListBox>("Lista").SelectionChanged += delegate
            {
                bool hay = C<ListBox>("Lista").SelectedItem != null;
                C<Button>("BtnReemitir").IsEnabled = hay;
                C<Button>("BtnOtraCopia").IsEnabled = hay;
            };

            // Se usan los eventos Preview porque los cuadros de texto interceptan el arrastre.
            W.PreviewDragOver += delegate(object o, DragEventArgs e)
            {
                e.Effects = !ocupado && Soltado(e) != null ? DragDropEffects.Copy : DragDropEffects.None;
                e.Handled = true;
            };
            W.PreviewDrop += delegate(object o, DragEventArgs e)
            {
                string ruta = Soltado(e);
                e.Handled = true;
                if (ruta == null) return;
                Intentar(delegate
                {
                    if (clave == null || C<TabControl>("Pestanas").Visibility != Visibility.Visible) reqPendiente = ruta;
                    else
                    {
                        C<TabControl>("Pestanas").SelectedIndex = 0;
                        CargarArchivo(ruta);
                    }
                    W.Activate();
                });
            };
        }

        static string Soltado(DragEventArgs e)
        {
            string[] rutas = e.Data.GetDataPresent(DataFormats.FileDrop) ? e.Data.GetData(DataFormats.FileDrop) as string[] : null;
            return rutas != null && rutas.Length == 1 && rutas[0].EndsWith(".req", StringComparison.OrdinalIgnoreCase) ? rutas[0] : null;
        }

        // ---------- Acceso ----------

        public void MostrarPanel(string panel)
        {
            C<TabControl>("Pestanas").Visibility = Visibility.Collapsed;
            C<ScrollViewer>("Acceso").Visibility = Visibility.Visible;
            foreach (string p in Paneles) C<StackPanel>(p).Visibility = p == panel ? Visibility.Visible : Visibility.Collapsed;
            string foco = panel == "PanelCrear" ? "Nueva1" : panel == "PanelAbrir" ? "ClaveEntrada" : panel == "PanelCopia" ? "BtnCopiaInicial"
                : panel == "PanelPub" ? "BtnPubInicial" : "BtnElegirCopia";
            Enfocar(foco);
        }

        void Enfocar(string nombre)
        {
            Enfocar(C<UIElement>(nombre));
        }

        void Enfocar(IInputElement control)
        {
            W.Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(delegate { Keyboard.Focus(control); }));
        }

        static byte[] Bytes(PasswordBox caja)
        {
            using (SecureString s = caja.SecurePassword)
            {
                IntPtr p = Marshal.SecureStringToGlobalAllocUnicode(s);
                char[] letras = new char[s.Length];
                try
                {
                    Marshal.Copy(p, letras, 0, letras.Length);
                    return System.Text.Encoding.UTF8.GetBytes(letras);
                }
                finally
                {
                    Array.Clear(letras, 0, letras.Length);
                    Marshal.ZeroFreeGlobalAllocUnicode(p);
                }
            }
        }

        static void Borrar(params byte[][] datos)
        {
            foreach (byte[] d in datos) if (d != null) Array.Clear(d, 0, d.Length);
        }

        static bool Iguales(byte[] a, byte[] b)
        {
            int dif = a.Length ^ b.Length;
            for (int i = 0; i < a.Length && i < b.Length; i++) dif |= a[i] ^ b[i];
            return dif == 0;
        }

        /// <summary>Ejecuta la derivación de la clave fuera del hilo de la interfaz.</summary>
        async void EnSegundoPlano<T>(Func<T> trabajo, Action<T> despues, params byte[][] secretos)
        {
            ocupado = true;
            IInputElement foco = Keyboard.FocusedElement;
            C<Grid>("Raiz").IsEnabled = false;
            W.Cursor = Cursors.Wait;
            Avisar("Un momento…", false);
            T resultado = default(T);
            Exception error = null;
            try { resultado = await Task.Run(trabajo); }
            catch (Exception ex) { error = ex; }
            Borrar(secretos);
            ocupado = false;
            C<Grid>("Raiz").IsEnabled = true;
            W.Cursor = null;
            Avisar(null, false);
            if (error != null)
            {
                Error(error);
                // Después de habilitar de nuevo, el foco vuelve a donde estaba.
                Enfocar(foco);
            }
            else
            {
                try { despues(resultado); }
                catch (Exception ex) { Error(ex); }
            }
        }

        void Crear()
        {
            PasswordBox c1 = C<PasswordBox>("Nueva1"), c2 = C<PasswordBox>("Nueva2");
            byte[] a = Bytes(c1), b = Bytes(c2);
            try
            {
                CifradoClave.ValidarNueva(a);
                if (!Iguales(a, b)) throw new LicenciaException("Las dos contraseñas no coinciden.");
            }
            catch
            {
                Borrar(a, b);
                throw;
            }
            c1.Clear();
            c2.Clear();
            EnSegundoPlano(delegate { return almacen.Crear(a); }, delegate(ClaveAbierta nueva)
            {
                primerUso = true;
                Tomar(nueva);
                MostrarPanel("PanelCopia");
            }, a, b);
        }

        void Abrir()
        {
            PasswordBox caja = C<PasswordBox>("ClaveEntrada");
            byte[] a = Bytes(caja);
            caja.Clear();
            EnSegundoPlano(delegate { return almacen.Abrir(a); }, Entrar, a);
        }

        /// <summary>Con la clave ya abierta: exige la copia si todavía no se hizo.</summary>
        public void Entrar(ClaveAbierta abierta)
        {
            Tomar(abierta);
            if (almacen.CopiaHecha(clave.Publica.KeyId)) MostrarPrincipal();
            else
            {
                primerUso = true;
                MostrarPanel("PanelCopia");
            }
        }

        void Tomar(ClaveAbierta nueva)
        {
            if (clave != null) clave.Dispose();
            clave = nueva;
            C<TextBlock>("IdCabecera").Text = "Clave " + clave.Publica.KeyId;
            C<TextBlock>("IdClave").Text = "Identificador: " + clave.Publica.KeyId;
            C<TextBlock>("CarpetaClave").Text = almacen.Ruta;
        }

        public void MostrarPrincipal()
        {
            primerUso = false;
            C<ScrollViewer>("Acceso").Visibility = Visibility.Collapsed;
            C<TabControl>("Pestanas").Visibility = Visibility.Visible;
            RefrescarEmitidas();
            if (reqPendiente != null)
            {
                string ruta = reqPendiente;
                reqPendiente = null;
                C<TabControl>("Pestanas").SelectedIndex = 0;
                CargarArchivo(ruta);
            }
            Enfocar("BtnAbrirReq");
        }

        void IrRestaurar()
        {
            copiaElegida = null;
            C<TextBlock>("CopiaElegida").Text = "Ningún archivo elegido.";
            C<PasswordBox>("ClaveCopia").Clear();
            MostrarPanel("PanelRestaurar");
        }

        void CancelarRestaurar()
        {
            C<PasswordBox>("ClaveCopia").Clear();
            if (clave != null && !primerUso) MostrarPrincipal();
            else MostrarPanel(almacen.Existe ? "PanelAbrir" : "PanelCrear");
        }

        void ElegirCopia()
        {
            OpenFileDialog d = new OpenFileDialog();
            d.Filter = "Clave de OmniGuard Licencias (*.ogkey)|*.ogkey";
            if (d.ShowDialog(W) != true) return;
            copiaElegida = d.FileName;
            C<TextBlock>("CopiaElegida").Text = copiaElegida;
            Enfocar("ClaveCopia");
        }

        void Restaurar()
        {
            if (copiaElegida == null) throw new LicenciaException("Elegí primero el archivo de la copia.");
            bool reemplazar = almacen.Existe;
            if (reemplazar && !Confirmar("Ya hay una clave en esta PC. ¿Reemplazarla por la copia?\n\nLa actual no se borra: queda renombrada en la misma carpeta.")) return;
            PasswordBox caja = C<PasswordBox>("ClaveCopia");
            byte[] a = Bytes(caja);
            caja.Clear();
            string origen = copiaElegida;
            string anterior = null;
            EnSegundoPlano(delegate { return almacen.Restaurar(origen, a, reemplazar, out anterior); }, delegate(ClaveAbierta restaurada)
            {
                Tomar(restaurada);
                MostrarPrincipal();
                Avisar("Clave restaurada." + (anterior == null ? "" : " La anterior quedó como " + Path.GetFileName(anterior) + "."), false);
            }, a);
        }

        // ---------- Clave ----------

        bool GuardarCopia()
        {
            SaveFileDialog d = new SaveFileDialog();
            d.Title = "Guardar copia de la clave";
            d.Filter = "Clave de OmniGuard Licencias (*.ogkey)|*.ogkey";
            d.FileName = "OmniGuard-clave-" + clave.Publica.KeyId + ".ogkey";
            d.DefaultExt = ".ogkey";
            if (d.ShowDialog(W) != true)
            {
                if (primerUso) Avisar("La copia es obligatoria para continuar.", true);
                return false;
            }
            almacen.HacerCopia(d.FileName, clave.Publica.KeyId);
            Avisar("Copia guardada en " + d.FileName + ". No la dejes solo en esta PC.", false);
            return true;
        }

        bool ExportarPub()
        {
            SaveFileDialog d = new SaveFileDialog();
            d.Title = "Exportar clave pública";
            d.Filter = "Clave pública (*.pub)|*.pub";
            d.FileName = "OmniGuard-" + clave.Publica.KeyId + ".pub";
            d.DefaultExt = ".pub";
            if (d.ShowDialog(W) != true) return false;
            Util.Escribir(d.FileName, clave.Publica.ArchivoPub());
            Avisar("Clave pública exportada en " + d.FileName + ".", false);
            return true;
        }

        void CambiarContrasena()
        {
            PasswordBox actual = C<PasswordBox>("Actual"), c1 = C<PasswordBox>("Cambio1"), c2 = C<PasswordBox>("Cambio2");
            byte[] v = Bytes(actual), a = Bytes(c1), b = Bytes(c2);
            try
            {
                CifradoClave.ValidarNueva(a);
                if (!Iguales(a, b)) throw new LicenciaException("Las dos contraseñas nuevas no coinciden.");
            }
            catch
            {
                Borrar(v, a, b);
                throw;
            }
            actual.Clear();
            c1.Clear();
            c2.Clear();
            EnSegundoPlano(delegate { almacen.CambiarContrasena(v, a); return true; }, delegate(bool ok)
            {
                Avisar("Contraseña cambiada. Hacé una copia nueva de la clave.", false);
            }, v, a, b);
        }

        // ---------- Nueva licencia ----------

        void ElegirReq()
        {
            OpenFileDialog d = new OpenFileDialog();
            d.Filter = "Solicitud de licencia (*.req)|*.req|Todos los archivos|*.*";
            if (d.ShowDialog(W) == true) CargarArchivo(d.FileName);
        }

        void CargarArchivo(string ruta)
        {
            try
            {
                Solicitud s = Solicitud.Abrir(ruta);
                Cargar(s, Path.GetFileName(ruta));
            }
            catch (Exception ex) { Error(ex); }
        }

        static TextBlock Texto(string texto, double tamano, Color color)
        {
            TextBlock t = new TextBlock();
            t.Text = texto;
            t.TextWrapping = TextWrapping.Wrap;
            t.FontSize = tamano;
            t.Foreground = new SolidColorBrush(color);
            return t;
        }

        static readonly Color Claro = Color.FromRgb(0xF0, 0xF1, 0xF4);
        static readonly Color Suave = Color.FromRgb(0xA9, 0xAC, 0xB5);

        void Dato(string etiqueta, string valor)
        {
            Grid g = new Grid();
            g.Margin = new Thickness(0, 4, 0, 0);
            ColumnDefinition c0 = new ColumnDefinition();
            c0.Width = new GridLength(96);
            g.ColumnDefinitions.Add(c0);
            g.ColumnDefinitions.Add(new ColumnDefinition());
            g.Children.Add(Texto(etiqueta, 13, Suave));
            TextBlock v = Texto(valor.Length == 0 ? "—" : valor, 13, Claro);
            Grid.SetColumn(v, 1);
            g.Children.Add(v);
            C<StackPanel>("DatosEquipo").Children.Add(g);
        }

        static string FechaHora(string iso)
        {
            DateTime d;
            if (DateTime.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d))
                return d.ToLocalTime().ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);
            return iso;
        }

        static string Dia(string iso)
        {
            DateTime d;
            if (iso != null && DateTime.TryParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out d))
                return d.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
            return iso ?? "Sin vencimiento";
        }

        public void Cargar(Solicitud s, string archivo)
        {
            emitidas = registro.Cargar();
            solicitud = s;
            C<TextBlock>("ArchivoReq").Text = archivo;
            C<TextBox>("Cliente").Text = s.Client;
            C<StackPanel>("DatosEquipo").Children.Clear();
            Dato("Equipo", s.MachineName);
            Dato("Fabricante", s.Manufacturer);
            Dato("Modelo", s.Model);
            Dato("Sistema", s.Os);
            Dato("OmniGuard", s.Version);
            Dato("Fecha", FechaHora(s.CreatedAt));
            Dato("Nota", s.Note);
            Dato("Solicitud", s.Id);

            TextBlock id = C<TextBlock>("Identificacion");
            id.Text = s.Suficiente ? "Identificación del equipo: suficiente" : "Identificación del equipo: insuficiente. No se puede licenciar con esta solicitud.";
            id.Foreground = new SolidColorBrush(s.Suficiente ? Color.FromRgb(0x5F, 0xD6, 0x8B) : Color.FromRgb(0xFF, 0x7A, 0x88));

            marcados.Clear();
            casillas.Clear();
            StackPanel lista = C<StackPanel>("ListaModulos");
            lista.Children.Clear();
            foreach (Modulo m in s.Modules)
            {
                StackPanel contenido = new StackPanel();
                contenido.Children.Add(Texto(m.Name, 14, Claro));
                string detalle = m.Description;
                if (m.Requires != null) detalle += (detalle.Length > 0 ? " " : "") + "Requiere " + Modulos.Buscar(s.Modules, m.Requires).Name + ".";
                if (detalle.Length > 0) contenido.Children.Add(Texto(detalle, 12.5, Suave));
                CheckBox c = new CheckBox();
                c.Content = contenido;
                AutomationProperties.SetName(c, m.Name);
                string key = m.Key;
                c.Click += delegate { Intentar(delegate { Marcar(key, casillas[key].IsChecked == true); }); };
                casillas.Add(key, c);
                lista.Children.Add(c);
            }
            MostrarAvisoModulos(null);
            C<RadioButton>("VenceAnio").IsChecked = true;
            C<TextBox>("Fecha").Text = DateTime.Today.AddYears(1).ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);

            C<Border>("Vacio").Visibility = Visibility.Collapsed;
            C<ScrollViewer>("Formulario").Visibility = Visibility.Visible;
            C<ScrollViewer>("Formulario").ScrollToTop();
            C<Border>("Pie").Visibility = Visibility.Visible;
            C<Button>("BtnGenerar").IsEnabled = s.Suficiente;
            MostrarEstadoEmision();
            if (registro.Aviso != null) Avisar(registro.Aviso, true);
        }

        void MostrarEstadoEmision()
        {
            C<TextBlock>("Numero").Text = "Próximo número: " + Registro.SiguienteNumero(emitidas, DateTime.Now.Year);
            TextBlock ya = C<TextBlock>("YaEmitida");
            List<Emitida> previas = Registro.DelEquipo(emitidas, solicitud.Fingerprint);
            ya.Visibility = previas.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            if (previas.Count > 0)
            {
                Emitida u = previas[previas.Count - 1];
                ya.Text = "Atención: este equipo ya tiene una licencia emitida (" + u.Numero + ", " + u.Cliente + ", vencimiento: " + Dia(u.VenceEl) + ").";
            }
        }

        void MostrarAvisoModulos(string texto)
        {
            TextBlock t = C<TextBlock>("AvisoModulos");
            t.Text = texto ?? "";
            t.Visibility = texto == null ? Visibility.Collapsed : Visibility.Visible;
        }

        public void Marcar(string key, bool marcar)
        {
            List<string> otros = Modulos.Cambiar(solicitud.Modules, marcados, key, marcar);
            Sincronizar();
            if (otros.Count == 0)
            {
                MostrarAvisoModulos(null);
                return;
            }
            List<string> nombres = new List<string>();
            foreach (string k in otros) nombres.Add("«" + Modulos.Buscar(solicitud.Modules, k).Name + "»");
            string cuales = string.Join(", ", nombres.ToArray());
            string pedido = "«" + Modulos.Buscar(solicitud.Modules, key).Name + "»";
            MostrarAvisoModulos(marcar
                ? "También se marcó " + cuales + " porque " + pedido + " lo requiere."
                : "También se desmarcó " + cuales + " porque depende de " + pedido + ".");
        }

        void Sincronizar()
        {
            foreach (KeyValuePair<string, CheckBox> par in casillas) par.Value.IsChecked = marcados.Contains(par.Key);
        }

        void MarcarTodos(bool todos)
        {
            if (solicitud == null) return;
            marcados.Clear();
            if (todos) foreach (Modulo m in solicitud.Modules) marcados.Add(m.Key);
            Sincronizar();
            MostrarAvisoModulos(null);
        }

        DateTime? Vencimiento()
        {
            if (C<RadioButton>("VenceNunca").IsChecked == true) return null;
            if (C<RadioButton>("VenceAnio").IsChecked == true) return DateTime.Today.AddYears(1);
            DateTime d;
            if (!DateTime.TryParseExact(C<TextBox>("Fecha").Text.Trim(), "d/M/yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out d))
                throw new LicenciaException("Escribí la fecha como día/mes/año, por ejemplo 31/12/2027.");
            if (d.Date < DateTime.Today) throw new LicenciaException("El vencimiento no puede ser anterior a hoy.");
            return d.Date;
        }

        void Generar()
        {
            if (solicitud == null || clave == null) return;
            string cliente = Util.Limpiar(C<TextBox>("Cliente").Text, 120);
            if (cliente.Length == 0)
            {
                Enfocar("Cliente");
                throw new LicenciaException("Falta el nombre del cliente.");
            }
            DateTime? vence = Vencimiento();
            emitidas = registro.Cargar();
            if (registro.Aviso != null) Avisar(registro.Aviso, true);
            if (marcados.Count == 0 && !Confirmar("No marcaste ningún módulo opcional. ¿Generar la licencia así?")) return;
            List<Emitida> previas = Registro.DelEquipo(emitidas, solicitud.Fingerprint);
            if (previas.Count > 0 && !Confirmar("Este equipo ya tiene una licencia emitida (" + previas[previas.Count - 1].Numero + "). ¿Emitir otra?")) return;

            string numero = Registro.SiguienteNumero(emitidas, DateTime.Now.Year);
            SaveFileDialog d = new SaveFileDialog();
            d.Title = "Guardar la licencia";
            d.Filter = "Licencia de OmniGuard (*.lic)|*.lic";
            d.FileName = Util.NombreLicencia(cliente, numero);
            d.DefaultExt = ".lic";
            if (d.ShowDialog(W) != true) return;
            if (almacen.DentroDeLaCarpeta(d.FileName)) throw new LicenciaException("Guardá el .lic fuera de la carpeta de la aplicación.");
            Emitida e = registro.Emitir(clave, solicitud, numero, cliente, vence, marcados, d.FileName, DateTime.Now);
            RefrescarEmitidas();
            MostrarEstadoEmision();
            Avisar("Licencia " + e.Numero + " generada y verificada: " + d.FileName, false);
        }

        // ---------- Emitidas ----------

        public void RefrescarEmitidas()
        {
            emitidas = registro.Cargar();
            LlenarLista();
            if (registro.Aviso != null) Avisar(registro.Aviso, true);
        }

        void LlenarLista()
        {
            ListBox lista = C<ListBox>("Lista");
            lista.Items.Clear();
            List<Emitida> filtradas = Registro.Filtrar(emitidas, C<TextBox>("Buscar").Text);
            for (int i = filtradas.Count - 1; i >= 0; i--)
            {
                Emitida e = filtradas[i];
                StackPanel p = new StackPanel();
                TextBlock titulo = Texto(e.Numero + "  ·  " + e.Cliente, 15, Claro);
                titulo.FontWeight = FontWeights.SemiBold;
                p.Children.Add(titulo);
                p.Children.Add(Texto("Equipo: " + e.Equipo + "    Emisión: " + FechaHora(e.EmitidaEl) + "    Vencimiento: " + Dia(e.VenceEl), 13, Suave));
                p.Children.Add(Texto("Módulos: " + (e.NombresModulos.Count == 0 ? "ninguno opcional" : string.Join(", ", e.NombresModulos.ToArray())), 13, Suave));
                ListBoxItem item = new ListBoxItem();
                item.Content = p;
                item.Tag = e;
                AutomationProperties.SetName(item, e.Numero + " " + e.Cliente);
                lista.Items.Add(item);
            }
            TextBlock vacio = C<TextBlock>("SinEmitidas");
            vacio.Visibility = filtradas.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            vacio.Text = emitidas.Count == 0 ? "Todavía no emitiste licencias." : "No hay resultados.";
        }

        Emitida Elegida()
        {
            ListBoxItem item = C<ListBox>("Lista").SelectedItem as ListBoxItem;
            return item == null ? null : (Emitida)item.Tag;
        }

        void Reemitir()
        {
            Emitida e = Elegida();
            if (e == null) return;
            Solicitud s = Solicitud.Leer(Util.Utf8.GetBytes(e.Req));
            Cargar(s, "Volver a emitir " + e.Numero);
            C<TextBox>("Cliente").Text = e.Cliente;
            foreach (string key in e.Modulos) Modulos.Cambiar(s.Modules, marcados, key, true);
            Sincronizar();
            DateTime d;
            if (e.VenceEl == null) C<RadioButton>("VenceNunca").IsChecked = true;
            else if (DateTime.TryParseExact(e.VenceEl, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out d) && d >= DateTime.Today)
            {
                C<RadioButton>("VenceFecha").IsChecked = true;
                C<TextBox>("Fecha").Text = d.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
            }
            C<TabControl>("Pestanas").SelectedIndex = 0;
        }

        void OtraCopia()
        {
            Emitida e = Elegida();
            if (e == null) return;
            SaveFileDialog d = new SaveFileDialog();
            d.Title = "Guardar otra copia de la licencia";
            d.Filter = "Licencia de OmniGuard (*.lic)|*.lic";
            d.FileName = Util.NombreLicencia(e.Cliente, Util.Limpiar(e.Numero, 20).Replace('\\', '-').Replace('/', '-'));
            d.DefaultExt = ".lic";
            if (d.ShowDialog(W) != true) return;
            if (almacen.DentroDeLaCarpeta(d.FileName)) throw new LicenciaException("Guardá el .lic fuera de la carpeta de la aplicación.");
            Util.Escribir(d.FileName, Util.Utf8.GetBytes(e.Lic));
            Avisar("Copia guardada en " + d.FileName + ".", false);
        }
    }
}

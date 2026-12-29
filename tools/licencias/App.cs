// Punto de entrada. Argumentos: [--datos <carpeta>] [solicitud.req]. No se aceptan contraseñas. Solo C# 5.
using System;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Threading;

namespace OmniGuard.Licencias
{
    public static class App
    {
        static string carpeta;

        [STAThread]
        public static int Main(string[] args)
        {
            carpeta = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "OmniGuard Licencias");
            string req = null;
            try
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (args[i] == "--datos" && i + 1 < args.Length) carpeta = Path.GetFullPath(args[++i]);
                    else if (req == null && args[i].EndsWith(".req", StringComparison.OrdinalIgnoreCase)) req = Path.GetFullPath(args[i]);
                }

                Application app = new Application();
                app.DispatcherUnhandledException += delegate(object o, DispatcherUnhandledExceptionEventArgs e)
                {
                    e.Handled = true;
                    Fallo(e.Exception);
                };
                Ventana v = new Ventana(carpeta, req);
                // A 200 % de escala la pantalla puede ser más chica que el tamaño inicial.
                v.W.Width = Math.Max(v.W.MinWidth, Math.Min(v.W.Width, SystemParameters.WorkArea.Width));
                v.W.Height = Math.Max(v.W.MinHeight, Math.Min(v.W.Height, SystemParameters.WorkArea.Height));
                app.Run(v.W);
                return 0;
            }
            catch (Exception ex)
            {
                Fallo(ex);
                return 1;
            }
        }

        static void Fallo(Exception ex)
        {
            try
            {
                Directory.CreateDirectory(carpeta);
                File.AppendAllText(Path.Combine(carpeta, "error.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + "\r\n" + ex + "\r\n\r\n");
            }
            catch (Exception) { }
            MessageBox.Show("Ocurrió un error: " + ex.Message, "OmniGuard Licencias", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }
}

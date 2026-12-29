// Clave privada cifrada: PBKDF2-SHA256, AES-256-CBC y HMAC-SHA256 (cifrar y después autenticar). Solo C# 5.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace OmniGuard.Licencias
{
    public class ClaveAbierta : IDisposable
    {
        public CngKey Privada;
        public ClavePublica Publica;

        public void Dispose()
        {
            if (Privada != null) Privada.Dispose();
            Privada = null;
        }
    }

    public static class CifradoClave
    {
        public const int Iteraciones = 600000;
        const int MaximoIteraciones = 5000000;
        public const int MinimoContrasena = 10;

        static byte[] Hmac(byte[] clave, byte[] datos)
        {
            using (HMACSHA256 h = new HMACSHA256(clave)) return h.ComputeHash(datos);
        }

        static void Derivar(byte[] contrasena, byte[] salt, int iteraciones, out byte[] cifrar, out byte[] autenticar)
        {
            byte[] maestra;
            using (Rfc2898DeriveBytes kdf = new Rfc2898DeriveBytes(contrasena, salt, iteraciones, HashAlgorithmName.SHA256))
                maestra = kdf.GetBytes(32);
            cifrar = Hmac(maestra, Encoding.ASCII.GetBytes("omniguard-key-enc"));
            autenticar = Hmac(maestra, Encoding.ASCII.GetBytes("omniguard-key-mac"));
            Array.Clear(maestra, 0, maestra.Length);
        }

        static byte[] Autenticado(int iteraciones, string salt, string iv, string data)
        {
            return Encoding.ASCII.GetBytes("omniguard-key\n1\nPBKDF2-SHA256\n" + iteraciones.ToString(CultureInfo.InvariantCulture)
                + "\n" + salt + "\nAES-256-CBC\n" + iv + "\n" + data);
        }

        static bool Iguales(byte[] a, byte[] b)
        {
            int dif = a.Length ^ b.Length;
            for (int i = 0; i < a.Length && i < b.Length; i++) dif |= a[i] ^ b[i];
            return dif == 0;
        }

        static Aes CrearAes(byte[] clave, byte[] iv)
        {
            Aes aes = Aes.Create();
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = clave;
            aes.IV = iv;
            return aes;
        }

        public static byte[] Cifrar(byte[] claro, byte[] contrasena)
        {
            byte[] salt = new byte[16], iv = new byte[16];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create())
            {
                rng.GetBytes(salt);
                rng.GetBytes(iv);
            }
            byte[] kc, ka;
            Derivar(contrasena, salt, Iteraciones, out kc, out ka);
            byte[] cifrado;
            using (Aes aes = CrearAes(kc, iv))
            using (ICryptoTransform t = aes.CreateEncryptor())
                cifrado = t.TransformFinalBlock(claro, 0, claro.Length);
            string s = Convert.ToBase64String(salt), v = Convert.ToBase64String(iv), d = Convert.ToBase64String(cifrado);
            string mac = Convert.ToBase64String(Hmac(ka, Autenticado(Iteraciones, s, v, d)));
            Array.Clear(kc, 0, kc.Length);
            Array.Clear(ka, 0, ka.Length);
            return Util.Utf8.GetBytes("{\n  \"format\": \"omniguard-key\",\n  \"version\": 1,\n  \"kdf\": \"PBKDF2-SHA256\",\n  \"iterations\": "
                + Iteraciones.ToString(CultureInfo.InvariantCulture) + ",\n  \"salt\": \"" + s + "\",\n  \"cipher\": \"AES-256-CBC\",\n  \"iv\": \""
                + v + "\",\n  \"data\": \"" + d + "\",\n  \"mac\": \"" + mac + "\"\n}\n");
        }

        public static byte[] Descifrar(byte[] archivo, byte[] contrasena)
        {
            string salt, iv, data;
            int iteraciones;
            byte[] bSalt, bIv, bData, bMac;
            try
            {
                if (archivo.Length > Util.MaximoArchivo) throw new FormatException();
                string texto = Util.Utf8.GetString(archivo).TrimStart('\uFEFF');
                Dictionary<string, object> d = Util.Objeto(texto, Util.MaximoArchivo);
                if ((string)d["format"] != "omniguard-key" || (int)d["version"] != 1) throw new FormatException();
                if ((string)d["kdf"] != "PBKDF2-SHA256" || (string)d["cipher"] != "AES-256-CBC") throw new FormatException();
                iteraciones = (int)d["iterations"];
                salt = (string)d["salt"];
                iv = (string)d["iv"];
                data = (string)d["data"];
                bSalt = Convert.FromBase64String(salt);
                bIv = Convert.FromBase64String(iv);
                bData = Convert.FromBase64String(data);
                bMac = Convert.FromBase64String((string)d["mac"]);
                if (iteraciones < Iteraciones || iteraciones > MaximoIteraciones || bSalt.Length != 16 || bIv.Length != 16) throw new FormatException();
            }
            catch (Exception) { throw new LicenciaException("El archivo no es una clave de OmniGuard Licencias o está dañado."); }

            byte[] kc, ka;
            Derivar(contrasena, bSalt, iteraciones, out kc, out ka);
            try
            {
                if (!Iguales(Hmac(ka, Autenticado(iteraciones, salt, iv, data)), bMac))
                    throw new LicenciaException("Contraseña incorrecta, o el archivo de la clave está dañado.");
                using (Aes aes = CrearAes(kc, bIv))
                using (ICryptoTransform t = aes.CreateDecryptor())
                    return t.TransformFinalBlock(bData, 0, bData.Length);
            }
            finally
            {
                Array.Clear(kc, 0, kc.Length);
                Array.Clear(ka, 0, ka.Length);
            }
        }

        public static ClaveAbierta Abrir(byte[] archivo, byte[] contrasena)
        {
            byte[] blob = Descifrar(archivo, contrasena);
            try
            {
                ClaveAbierta c = new ClaveAbierta();
                // Una clave importada sin nombre es efímera: no queda en el almacén de Windows.
                c.Privada = CngKey.Import(blob, CngKeyBlobFormat.EccPrivateBlob);
                c.Publica = ClavePublica.De(c.Privada);
                return c;
            }
            finally { Array.Clear(blob, 0, blob.Length); }
        }

        public static void ValidarNueva(byte[] contrasena)
        {
            if (Encoding.UTF8.GetCharCount(contrasena) < MinimoContrasena)
                throw new LicenciaException("La contraseña tiene que tener al menos " + MinimoContrasena + " caracteres.");
        }
    }

    /// <summary>La clave guardada en la carpeta de datos.</summary>
    public class AlmacenClave
    {
        public readonly string Carpeta;

        public AlmacenClave(string carpeta)
        {
            Carpeta = Path.GetFullPath(carpeta);
        }

        public string Ruta { get { return Path.Combine(Carpeta, "clave.ogkey"); } }
        string RutaMarca { get { return Path.Combine(Carpeta, "copia.txt"); } }

        public bool Existe { get { return File.Exists(Ruta); } }

        public ClaveAbierta Crear(byte[] contrasena)
        {
            if (Existe) throw new LicenciaException("Ya hay una clave creada. No se sobrescribe.");
            CifradoClave.ValidarNueva(contrasena);
            CngKeyCreationParameters p = new CngKeyCreationParameters();
            p.ExportPolicy = CngExportPolicies.AllowPlaintextExport;
            byte[] blob;
            using (CngKey nueva = CngKey.Create(CngAlgorithm.ECDsaP256, null, p))
                blob = nueva.Export(CngKeyBlobFormat.EccPrivateBlob);
            byte[] archivo;
            try { archivo = CifradoClave.Cifrar(blob, contrasena); }
            finally { Array.Clear(blob, 0, blob.Length); }
            Util.Escribir(Ruta, archivo);
            return CifradoClave.Abrir(Util.Leer(Ruta, Util.MaximoArchivo), contrasena);
        }

        public ClaveAbierta Abrir(byte[] contrasena)
        {
            return CifradoClave.Abrir(Util.Leer(Ruta, Util.MaximoArchivo), contrasena);
        }

        public void CambiarContrasena(byte[] actual, byte[] nueva)
        {
            CifradoClave.ValidarNueva(nueva);
            byte[] blob = CifradoClave.Descifrar(Util.Leer(Ruta, Util.MaximoArchivo), actual);
            byte[] archivo;
            try { archivo = CifradoClave.Cifrar(blob, nueva); }
            finally { Array.Clear(blob, 0, blob.Length); }
            Util.Escribir(Ruta, archivo);
        }

        public bool DentroDeLaCarpeta(string ruta)
        {
            string completa = Path.GetFullPath(ruta);
            return completa.StartsWith(Carpeta.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
        }

        public void HacerCopia(string destino, string keyId)
        {
            if (DentroDeLaCarpeta(destino)) throw new LicenciaException("Guardá la copia en otro lugar, fuera de la carpeta de la aplicación.");
            byte[] archivo = Util.Leer(Ruta, Util.MaximoArchivo);
            Util.Escribir(destino, archivo);
            if (Convert.ToBase64String(Util.Leer(destino, Util.MaximoArchivo)) != Convert.ToBase64String(archivo))
                throw new LicenciaException("La copia no quedó igual al original. Probá en otro lugar.");
            MarcarCopia(keyId);
        }

        public void MarcarCopia(string keyId)
        {
            Util.Escribir(RutaMarca, Encoding.ASCII.GetBytes(keyId));
        }

        public bool CopiaHecha(string keyId)
        {
            return File.Exists(RutaMarca) && File.ReadAllText(RutaMarca).Trim() == keyId;
        }

        /// <summary>
        /// Instala una copia. Si ya hay una clave exige reemplazar = true y deja la anterior renombrada
        /// (devuelve su ruta).
        /// </summary>
        public ClaveAbierta Restaurar(string origen, byte[] contrasena, bool reemplazar, out string anterior)
        {
            anterior = null;
            byte[] archivo = Util.Leer(origen, Util.MaximoArchivo);
            ClaveAbierta clave = CifradoClave.Abrir(archivo, contrasena);
            if (Existe)
            {
                if (!reemplazar) throw new LicenciaException("Ya hay una clave. No se reemplaza sin confirmación.");
                string marca = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
                anterior = Path.Combine(Carpeta, "clave-anterior-" + marca + ".ogkey");
                for (int i = 2; File.Exists(anterior); i++) anterior = Path.Combine(Carpeta, "clave-anterior-" + marca + "-" + i + ".ogkey");
                File.Copy(Ruta, anterior, false);
            }
            Util.Escribir(Ruta, archivo);
            MarcarCopia(clave.Publica.KeyId);
            return clave;
        }
    }
}

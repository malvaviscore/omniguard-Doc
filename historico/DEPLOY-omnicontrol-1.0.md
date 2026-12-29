# Instalar OmniControl en 192.168.1.11

Ejecutá los comandos en orden. Las contraseñas (SSH y sudo) las escribís vos cuando se pidan.
Supone Debian/Ubuntu; si `cat /etc/os-release` muestra otra distribución, avisame.

## 1. En Windows (PowerShell): copiar el paquete

```powershell
cd C:\Users\fabia\OneDrive\Documentos\Arduino\cludecode
scp omnicontrol-deploy.tar.gz server@192.168.1.11:~
ssh server@192.168.1.11
```

## 2. En el servidor: revisar el sistema

```bash
cat /etc/os-release | head -3
node -v
```

## 3. Instalar Node.js 22 y herramientas de compilación
(Si `node -v` ya mostró v20 o superior, saltá la primera línea.)

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs build-essential python3
node -v
```

## 4. Descomprimir e instalar dependencias

```bash
tar -xzf ~/omnicontrol-deploy.tar.gz -C ~
cd ~/omnicontrol/server
npm ci --omit=dev
```

## 5. Prueba manual (cortar con Ctrl+C cuando veas que levantó)

```bash
node src/index.js
```

## 6. Dejarlo como servicio (arranca solo al reiniciar)

```bash
sudo tee /etc/systemd/system/omnicontrol.service > /dev/null <<'EOF'
[Unit]
Description=OmniControl
After=network.target

[Service]
User=server
WorkingDirectory=/home/server/omnicontrol/server
ExecStart=/usr/bin/node src/index.js
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now omnicontrol
sudo systemctl status omnicontrol --no-pager
```

## 7. Firewall (solo si ufw está activo)

```bash
sudo ufw status
sudo ufw allow 3000/tcp
sudo ufw allow 1883/tcp
```

## 8. Verificar

En el servidor:
```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/auth/me
```
Debe responder `401` (no hay sesión, o sea, el servidor responde).

En Windows:
```powershell
Test-NetConnection 192.168.1.11 -Port 1883
```
Y abrí http://192.168.1.11:3000 → usuario `admin`, contraseña vacía → te pide cambiarla.

## Ver logs si algo falla

```bash
journalctl -u omnicontrol -n 50 --no-pager
```

# OmniGuard NVR (Linux)

Nodo de grabacion de OmniGuard: graba y sirve video de las camaras que se le asignan desde OmniGuard.

    tar -xzf omniguard-nvr-linux-<version>.tar.gz && cd omniguard-nvr-<version>
    sudo bash deploy-nvr/instalar-nvr-linux.sh --grabaciones /mnt/grabaciones

Requiere Node.js 20+. Al terminar muestra la clave de emparejamiento (despues: `omniguard-nvr-clave`).
En OmniGuard: Dispositivos > Agregar NVR, con la IP de este equipo, el puerto 9810 y esa clave.

Puertos a abrir: 9810/tcp, 8889/tcp, 8189/tcp, 8189/udp. Desinstalar: `sudo bash deploy-nvr/instalar-nvr-linux.sh --desinstalar [--borrar-datos] [--borrar-grabaciones]` (las grabaciones solo se borran con `--borrar-grabaciones`).
No instalar en el mismo equipo que el servidor OmniGuard (usan los mismos puertos de video).

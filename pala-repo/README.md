# Pala Repo

Repo APT para **Sileo**, Zebra, Cydia e Installer, alojado gratis en GitHub Pages.

URL del repo: `https://<tu-usuario>.github.io/pala-repo/`

## Estructura

```
.
├── CydiaIcon.png            # Icono del repo (lo usan Sileo y Cydia)
├── Release                  # Info del repo (se genera solo)
├── Packages(.gz/.bz2/.xz)   # Índice de paquetes (se genera solo)
├── sileo-featured.json      # Banners destacados de Sileo (se genera solo)
├── config.json              # Nombre, descripción, color y destacados
├── debs/                    # ← Aquí subes tus .deb
├── depictions/
│   ├── native/              # Depictions nativas de Sileo (se generan solas)
│   ├── web/                 # Depiction web para Cydia y navegador
│   └── <id.del.paquete>/    # (Opcional) extras de cada paquete
│       ├── info.json        #   descripción larga, compatibilidad y cambios
│       ├── icon.png         #   icono del paquete
│       ├── banner.png       #   banner de cabecera y destacados
│       └── screenshots/     #   capturas (png/jpg)
├── plantilla/               # Ejemplos de control e info.json
├── scripts/generar_repo.py  # Generador de índices
└── index.html               # Web del repo (liquid glass) + assets/home.css, home.js, glass.js
```

## Activar GitHub Pages (solo una vez)

1. En GitHub abre **Settings → Pages**.
2. En **Build and deployment → Source** elige **GitHub Actions**.
3. Ve a **Actions → Actualizar y publicar repo → Run workflow**.

En un minuto tu repo estará en `https://<tu-usuario>.github.io/pala-repo/`.

## Subir un tweak

1. Sube el `.deb` a la carpeta `debs/` (desde la web de GitHub: **Add file → Upload files**).
2. (Opcional) Crea `depictions/<id.del.paquete>/` con `info.json`, `icon.png`, `banner.png` o `screenshots/`. Copia `plantilla/info.json` como base.
3. Haz commit. La GitHub Action regenera `Packages`, `Release`, las depictions y los destacados, y publica el sitio.

## Añadir el repo en el iPhone

- **Sileo**: Fuentes → `+` → pega la URL.
- O abre la web del repo en Safari y pulsa **Añadir a Sileo**.

## Generar en local (opcional)

```bash
REPO_URL=https://<tu-usuario>.github.io/pala-repo/ python3 scripts/generar_repo.py
```

Solo necesita Python 3. Para `.deb` comprimidos con zstd (rootless) instala `zstd`.

## Destacados de Sileo

Por defecto se destacan los 5 últimos paquetes. Para elegirlos tú, edita `config.json`:

```json
"destacados": [
  { "package": "com.palarepo.mitweak", "titulo": "Mi Tweak", "imagen": "depictions/com.palarepo.mitweak/banner.png" }
]
```

## Editar la web

- **Lista de tweaks**: array `TWEAKS` al inicio de `assets/home.js` (nombre, categoría y descripción). Cuando subas el `.deb` con ese nombre, la tarjeta añade sola un botón hacia su depiction.
- **Fondo**: `assets/bg-desktop.jpg` (horizontal) y `assets/bg-mobile.jpg` (vertical).
- **Liquid glass**: `assets/glass.js` aplica refracción real en Chrome/Edge/Android y `home.css` deja un blur con luz de borde en Safari/iOS y Firefox. Basado en [liquid-web](https://github.com/winaviation/liquid-web) (MIT).
- `assets/style.css` solo lo usa `depictions/web/`.

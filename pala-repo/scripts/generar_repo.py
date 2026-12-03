#!/usr/bin/env python3
"""Genera los índices APT del repo (Packages, Release, depictions y sileo-featured.json).

Uso:
    python3 scripts/generar_repo.py                       # usa la "url" de config.json
    REPO_URL=https://usuario.github.io/pala-repo/ python3 scripts/generar_repo.py

Solo usa la librería estándar de Python, así que funciona en Linux, macOS y GitHub Actions.
"""

from __future__ import annotations

import bz2
import email.utils
import gzip
import hashlib
import io
import json
import lzma
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEBS_DIR = ROOT / "debs"
DEPICTIONS_DIR = ROOT / "depictions"
NATIVE_DIR = DEPICTIONS_DIR / "native"
CONFIG_PATH = ROOT / "config.json"

CHECKSUM_FIELDS = ("Filename", "Size", "MD5sum", "SHA1", "SHA256")
PACKAGE_INDEXES = ("Packages", "Packages.gz", "Packages.bz2", "Packages.xz")


def load_config() -> dict:
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    url = os.environ.get("REPO_URL") or config.get("url") or ""
    if url and not url.endswith("/"):
        url += "/"
    config["url"] = url
    return config


def read_ar_members(data: bytes):
    if not data.startswith(b"!<arch>\n"):
        raise ValueError("no es un archivo .deb válido (falta la cabecera ar)")
    offset = 8
    while offset + 60 <= len(data):
        header = data[offset : offset + 60]
        name = header[0:16].decode("ascii", "replace").strip().rstrip("/")
        size = int(header[48:58].decode("ascii").strip())
        start = offset + 60
        yield name, data[start : start + size]
        offset = start + size + (size % 2)


def decompress_zstd(payload: bytes) -> bytes:
    try:
        from compression import zstd  # Python 3.14+

        return zstd.decompress(payload)
    except ImportError:
        pass
    try:
        import zstandard  # type: ignore

        return zstandard.ZstdDecompressor().decompressobj().decompress(payload)
    except ImportError:
        pass
    if shutil.which("zstd"):
        return subprocess.run(["zstd", "-dc"], input=payload, capture_output=True, check=True).stdout
    raise RuntimeError("el .deb usa zstd: instala 'zstd' (apt/brew install zstd) para procesarlo")


def decompress_member(name: str, payload: bytes) -> bytes:
    if name.endswith(".gz"):
        return gzip.decompress(payload)
    if name.endswith(".xz") or name.endswith(".lzma"):
        return lzma.decompress(payload)
    if name.endswith(".zst"):
        return decompress_zstd(payload)
    if name.endswith(".bz2"):
        return bz2.decompress(payload)
    return payload


def read_control(deb_path: Path) -> str:
    data = deb_path.read_bytes()
    for name, payload in read_ar_members(data):
        if not name.startswith("control.tar"):
            continue
        tar_bytes = decompress_member(name, payload)
        with tarfile.open(fileobj=io.BytesIO(tar_bytes)) as tar:
            for member in tar.getmembers():
                if member.name.lstrip("./") == "control":
                    extracted = tar.extractfile(member)
                    if extracted:
                        return extracted.read().decode("utf-8")
    raise ValueError("no se encontró el archivo 'control' dentro del .deb")


def parse_control(text: str) -> list[tuple[str, str]]:
    fields: list[tuple[str, str]] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        if line[0] in " \t" and fields:
            key, value = fields[-1]
            fields[-1] = (key, f"{value}\n{line}")
        elif ":" in line:
            key, value = line.split(":", 1)
            fields.append((key.strip(), value.strip()))
    return fields


def file_hashes(path: Path) -> dict[str, str]:
    data = path.read_bytes()
    return {
        "Size": str(len(data)),
        "MD5sum": hashlib.md5(data).hexdigest(),
        "SHA1": hashlib.sha1(data).hexdigest(),
        "SHA256": hashlib.sha256(data).hexdigest(),
    }


def first_line(value: str) -> str:
    return value.split("\n", 1)[0].strip()


def long_description(value: str) -> str:
    lines = value.split("\n")[1:]
    cleaned = [("" if line.strip() == "." else line.strip()) for line in lines]
    return "\n".join(cleaned).strip()


def load_extra_info(package_id: str) -> dict:
    info_path = DEPICTIONS_DIR / package_id / "info.json"
    if info_path.exists():
        return json.loads(info_path.read_text(encoding="utf-8"))
    return {}


def asset_url(config: dict, relative: str) -> str:
    return f"{config['url']}{relative}"


def build_native_depiction(package: dict, config: dict) -> dict:
    package_id = package["Package"]
    info = load_extra_info(package_id)
    custom_dir = DEPICTIONS_DIR / package_id

    description = info.get("descripcion") or long_description(package.get("Description", "")) or first_line(
        package.get("Description", "")
    )

    details: list[dict] = []
    if description:
        details.append({"class": "DepictionMarkdownView", "markdown": description, "useSpacing": True})

    screenshots_dir = custom_dir / "screenshots"
    if screenshots_dir.is_dir():
        shots = sorted(p for p in screenshots_dir.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"})
        if shots:
            details.append(
                {
                    "class": "DepictionScreenshotsView",
                    "itemCornerRadius": 8,
                    "itemSize": "{160, 346}",
                    "screenshots": [
                        {
                            "url": asset_url(config, shot.relative_to(ROOT).as_posix()),
                            "accessibilityText": f"Captura {index + 1}",
                        }
                        for index, shot in enumerate(shots)
                    ],
                }
            )

    details.append({"class": "DepictionSeparatorView"})
    table_rows = [
        ("Versión", package.get("Version")),
        ("Desarrollador", package.get("Author") or package.get("Maintainer")),
        ("Compatible con", info.get("compatible")),
        ("Sección", package.get("Section")),
        ("Arquitectura", package.get("Architecture")),
        ("Tamaño", f"{int(package['Size']) / 1024:.1f} KB" if package.get("Size") else None),
    ]
    for title, text in table_rows:
        if text:
            details.append({"class": "DepictionTableTextView", "title": title, "text": email.utils.parseaddr(text)[0] or text})

    changes: list[dict] = []
    for entry in info.get("cambios", []):
        changes.append({"class": "DepictionSubheaderView", "title": f"Versión {entry.get('version', '')}", "useBoldText": True})
        notes = entry.get("notas", [])
        markdown = "\n".join(f"- {note}" for note in notes) if isinstance(notes, list) else str(notes)
        changes.append({"class": "DepictionMarkdownView", "markdown": markdown, "useSpacing": True})
    if not changes:
        changes.append({"class": "DepictionMarkdownView", "markdown": "Sin notas de versión todavía.", "useSpacing": True})

    depiction: dict = {
        "minVersion": "0.1",
        "class": "DepictionTabView",
        "tintColor": config.get("color", "#F2B705"),
        "tabs": [
            {"tabname": "Detalles", "class": "DepictionStackView", "views": details},
            {"tabname": "Cambios", "class": "DepictionStackView", "views": changes},
        ],
    }
    banner = custom_dir / "banner.png"
    if banner.exists():
        depiction["headerImage"] = asset_url(config, banner.relative_to(ROOT).as_posix())
    return depiction


def collect_packages(config: dict) -> list[dict]:
    packages: list[dict] = []
    for deb in sorted(DEBS_DIR.glob("*.deb")):
        try:
            control = parse_control(read_control(deb))
        except Exception as error:  # noqa: BLE001
            print(f"  ✗ {deb.name}: {error}", file=sys.stderr)
            continue

        fields = dict(control)
        package_id = fields.get("Package")
        if not package_id:
            print(f"  ✗ {deb.name}: el control no tiene campo 'Package'", file=sys.stderr)
            continue

        ordered = [(key, value) for key, value in control if key not in CHECKSUM_FIELDS]
        ordered.append(("Filename", f"./{deb.relative_to(ROOT).as_posix()}"))
        ordered.extend(file_hashes(deb).items())

        existing = {key for key, _ in ordered}
        custom_dir = DEPICTIONS_DIR / package_id
        if config["url"]:
            if "Depiction" not in existing:
                ordered.append(("Depiction", asset_url(config, f"depictions/web/?p={package_id}")))
            if "SileoDepiction" not in existing:
                ordered.append(("SileoDepiction", asset_url(config, f"depictions/native/{package_id}.json")))
            if "Icon" not in existing and (custom_dir / "icon.png").exists():
                ordered.append(("Icon", asset_url(config, f"depictions/{package_id}/icon.png")))
        if "Name" not in existing:
            ordered.insert(1, ("Name", package_id))

        package = dict(ordered)
        package["_fields"] = ordered
        packages.append(package)
        print(f"  ✓ {package_id} {package.get('Version', '?')} ({deb.name})")
    return packages


def write_packages(packages: list[dict]) -> None:
    stanzas = ["\n".join(f"{key}: {value}" for key, value in package["_fields"]) for package in packages]
    content = ("\n\n".join(stanzas) + "\n") if stanzas else ""
    raw = content.encode("utf-8")
    (ROOT / "Packages").write_bytes(raw)
    (ROOT / "Packages.gz").write_bytes(gzip.compress(raw, mtime=0))
    (ROOT / "Packages.bz2").write_bytes(bz2.compress(raw))
    (ROOT / "Packages.xz").write_bytes(lzma.compress(raw))


def write_release(config: dict) -> None:
    lines = [
        f"Origin: {config['nombre']}",
        f"Label: {config['nombre']}",
        "Suite: stable",
        f"Version: {config.get('version', '1.0')}",
        f"Codename: {config.get('codename', 'pala')}",
        f"Date: {email.utils.formatdate(usegmt=True)}",
        f"Architectures: {' '.join(config.get('arquitecturas', ['iphoneos-arm', 'iphoneos-arm64']))}",
        "Components: main",
        f"Description: {config['descripcion']}",
    ]
    for label, algorithm in (("MD5Sum", "md5"), ("SHA1", "sha1"), ("SHA256", "sha256")):
        lines.append(f"{label}:")
        for index in PACKAGE_INDEXES:
            data = (ROOT / index).read_bytes()
            lines.append(f" {hashlib.new(algorithm, data).hexdigest()} {len(data)} {index}")
    (ROOT / "Release").write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_depictions(packages: list[dict], config: dict) -> None:
    NATIVE_DIR.mkdir(parents=True, exist_ok=True)
    latest: dict[str, dict] = {}
    for package in packages:
        latest[package["Package"]] = package

    current = set()
    for package_id, package in latest.items():
        target = NATIVE_DIR / f"{package_id}.json"
        target.write_text(json.dumps(build_native_depiction(package, config), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        current.add(target.name)

    for stale in NATIVE_DIR.glob("*.json"):
        if stale.name not in current:
            stale.unlink()


def write_featured(packages: list[dict], config: dict) -> None:
    by_id = {package["Package"]: package for package in packages}
    featured_cfg = config.get("destacados") or [{"package": package_id} for package_id in list(by_id)[-5:]]

    banners = []
    for item in featured_cfg:
        package_id = item.get("package")
        if package_id not in by_id:
            continue
        custom_banner = DEPICTIONS_DIR / package_id / "banner.png"
        image = item.get("imagen") or (
            f"depictions/{package_id}/banner.png" if custom_banner.exists() else "assets/banner.jpg"
        )
        banners.append(
            {
                "url": image if image.startswith("http") else asset_url(config, image),
                "title": item.get("titulo") or by_id[package_id].get("Name", package_id),
                "package": package_id,
                "hideShadow": False,
            }
        )

    featured = {
        "class": "FeaturedBannersView",
        "itemSize": "{263, 148}",
        "itemCornerRadius": 10,
        "banners": banners,
    }
    (ROOT / "sileo-featured.json").write_text(json.dumps(featured, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    config = load_config()
    if not config["url"]:
        print("⚠ Sin URL del repo: define 'url' en config.json o la variable REPO_URL para generar depictions.")
    print(f"Generando {config['nombre']} ({config['url'] or 'sin url'})")
    DEBS_DIR.mkdir(exist_ok=True)

    packages = collect_packages(config)
    write_packages(packages)
    write_release(config)
    write_depictions(packages, config)
    write_featured(packages, config)
    print(f"Listo: {len(packages)} paquete(s) en el repo.")


if __name__ == "__main__":
    main()

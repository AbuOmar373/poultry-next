"""Install the local translation runtime and the four pinned Argos models."""

import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1] / ".translation"
PACKAGES = ("ctranslate2==4.9.3", "sentencepiece==0.2.2", "numpy==1.26.4", "PyYAML==6.0.3")
MODELS = {
    "ar_en-1_0": "bc98cd4e27ca1cebfae9b7086b2ebc635e4dbed45e7cb5f0891cb7d22feacfad",
    "en_ar-1_0": "e2a6e84337f7ebbb55f9dc61dcba3a861c0d786ae5a46fa198fd8d6473f5c775",
    "en_hi-1_1": "60470a003a9c7339db8c060ed8eafc7cf999ba90dfa5dceebd8d0a4f75f1d3f0",
    "hi_en-1_1": "f99eadf297073c0f5a320df5d634ebb73e9ab0b819404edf7bd0a0daf6b1ce43",
}
FILES = ("model/model.bin", "model/shared_vocabulary.txt", "sentencepiece.model", "README.md", "metadata.json")


def install_runtime():
    env = ROOT / "venv"
    python = env / "bin/python"
    if not python.exists():
        candidates = ["/usr/bin/python3"] if sys.platform == "darwin" else []
        candidates.extend([sys.executable, "python3.12", "python3.11", "python3.10", "python3.9"])
        check = "import sys; sys.exit(not (3, 9) <= sys.version_info[:2] <= (3, 12))"
        for candidate in candidates:
            if shutil.which(candidate) and subprocess.run([candidate, "-I", "-c", check]).returncode == 0:
                subprocess.run([candidate, "-m", "venv", env], check=True)
                break
        else:
            raise SystemExit("Install Python 3.9–3.12 with venv and run pnpm translation:setup again.")

    check = (
        "import sys, importlib.metadata as m\n"
        "try: sys.exit(any(m.version(name) != version for name, version in "
        "(arg.split('==') for arg in sys.argv[1:])))\n"
        "except m.PackageNotFoundError: sys.exit(1)"
    )
    if subprocess.run([python, "-IB", "-c", check, *PACKAGES]).returncode:
        subprocess.run([python, "-m", "pip", "install", "--only-binary=:all:", *PACKAGES], check=True)


def install_model(name, digest):
    pair = name.split("-")[0]
    target = ROOT / "models" / pair
    if all((target / f).is_file() and (target / f).stat().st_size for f in FILES):
        return

    with TemporaryDirectory(dir=ROOT) as tmp:
        archive = ROOT / "downloads" / f"{name}.argosmodel"
        if not archive.is_file():
            archive = Path(tmp) / archive.name
            print(f"Downloading {name}…", flush=True)
            with urlopen(f"https://argos-net.com/v1/translate-{archive.name}", timeout=120) as src:
                with archive.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
        sha = hashlib.sha256()
        with archive.open("rb") as src:
            for chunk in iter(lambda: src.read(1024 * 1024), b""):
                sha.update(chunk)
        if sha.hexdigest() != digest:
            raise SystemExit(f"SHA-256 mismatch for {name}. Model installation stopped.")

        # Only known files are needed. Never derive local paths from archive entries.
        staged = Path(tmp) / "file"
        with ZipFile(archive) as model:
            for file in FILES:
                with model.open(f"{pair}/{file}") as src, staged.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
                (target / file).parent.mkdir(parents=True, exist_ok=True)
                staged.replace(target / file)


if __name__ == "__main__":
    install_runtime()
    if sys.argv[1:] == ["--runtime-only"]:
        sys.exit(0)
    for model_name, checksum in MODELS.items():
        install_model(model_name, checksum)
    print("Local translation is ready.")

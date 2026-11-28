# Copies resolved TASC AI Python packages cleanly into staging_tauri\python\Lib\site-packages
import importlib.metadata as m
import pathlib
import re
import shutil
import sys

def main():
    if len(sys.argv) < 3:
        raise SystemExit("Usage: stage_python_ai_deps.py <user_site_dir> <dest_site_dir>")

    src_site = pathlib.Path(sys.argv[1]).resolve()
    dst_site = pathlib.Path(sys.argv[2]).resolve()
    dst_site.mkdir(parents=True, exist_ok=True)

    if not src_site.exists():
        print(f"[stage_python_ai_deps] Source site-packages not found ({src_site}); skipping.")
        return

    roots = [
        "laya",
        "chromadb",
        "llama-cpp-python",
        "torch",
        "transformers",
        "huggingface-hub",
        "tokenizers",
        "safetensors",
        "numpy",
        "requests",
        "pydantic",
        "sympy",
    ]
    skip_prefixes = (
        "nvidia-",
        "cuda-",
        "pytest",
        "mypy",
        "ruff",
        "triton",
        "kubernetes",
    )

    seen = set()
    queue = list(roots)
    while queue:
        pkg = queue.pop(0).lower().replace("_", "-")
        if pkg in seen or pkg.startswith(skip_prefixes):
            continue
        seen.add(pkg)
        try:
            dist = m.distribution(pkg)
            for req in dist.requires or []:
                if "extra ==" in req or ("platform_system" in req and "Linux" in req):
                    continue
                name = re.split(r"[\s\[;<>=!~]", req.strip())[0].lower().replace("_", "-")
                if name and name not in seen:
                    queue.append(name)
        except Exception:
            pass

    copied = 0
    for pkg in sorted(seen):
        try:
            dist = m.distribution(pkg)
        except Exception:
            continue
        for f in dist.files or []:
            src = pathlib.Path(dist.locate_file(f))
            if not src.is_file() or src_site not in src.parents:
                continue
            rel = src.relative_to(src_site)
            if "__pycache__" in rel.parts or "test" in rel.parts or "tests" in rel.parts:
                continue
            dst = dst_site / rel
            if not dst.exists() or dst.stat().st_size != src.stat().st_size:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                copied += 1

    print(f"[stage_python_ai_deps] Resolved {len(seen)} distributions; synced {copied} new/updated files into {dst_site}")

if __name__ == "__main__":
    main()

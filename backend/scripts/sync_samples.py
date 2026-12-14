"""Copy the public sample files from the frontend into the backend.

The API keeps these synthetic samples parsed in memory (app/services/samples.py),
so the backend needs its own copy: Render deploys only backend/.
Run after regenerating a sample:  .venv\\Scripts\\python.exe scripts\\sync_samples.py
"""

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.services.samples import SAMPLE_FILES, SAMPLES_DIR  # noqa: E402

SOURCE = ROOT.parent / "frontend" / "public" / "samples"


def main() -> None:
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    for sample_id, name in SAMPLE_FILES.items():
        target = SAMPLES_DIR / name
        shutil.copyfile(SOURCE / name, target)
        print(f"{sample_id:7} {name}  {target.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()

from __future__ import annotations

import hashlib
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
DEST_DIR = REPO_ROOT / "datasets" / "phase7" / "assistments_2012_2013"
REPORT_DIR = REPO_ROOT / "experiments" / "phase7" / "reports" / "phase7_3_dataset_audit"

ARTICLE_API_URL = "https://api.figshare.com/v2/articles/25310431"
DOWNLOAD_URL = "https://ndownloader.figshare.com/files/44736262"
ZIP_NAME = "2012-2013-data-with-predictions-4-final.zip"
EXPECTED_ZIP_MD5 = "049675fdba1f887fa7917c051e0e6c46"
EXPECTED_ZIP_SIZE = 576365408


def _hashes(path: Path) -> tuple[str, str, int]:
    md5 = hashlib.md5()
    sha256 = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            md5.update(chunk)
            sha256.update(chunk)
    return md5.hexdigest(), sha256.hexdigest(), size


def main() -> None:
    DEST_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)

    zip_path = DEST_DIR / ZIP_NAME
    if not zip_path.exists():
        print(f"Downloading {DOWNLOAD_URL} -> {zip_path} ...")
        with httpx.stream("GET", DOWNLOAD_URL, timeout=60.0, follow_redirects=True) as resp:
            resp.raise_for_status()
            with zip_path.open("wb") as out:
                for chunk in resp.iter_bytes(chunk_size=1024 * 1024):
                    out.write(chunk)
    else:
        print(f"Zip already exists: {zip_path}")

    zip_md5, zip_sha256, zip_size = _hashes(zip_path)
    if zip_md5 != EXPECTED_ZIP_MD5 or zip_size != EXPECTED_ZIP_SIZE:
        raise RuntimeError(f"Checksum/size mismatch: md5={zip_md5} size={zip_size}")
    print(f"ZIP verified: size={zip_size}, md5={zip_md5}, sha256={zip_sha256}")

    extracted_files = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        members = [m for m in zf.namelist() if not m.endswith("/")]
        print("ZIP members:", members)
        for member in members:
            target = DEST_DIR / Path(member).name
            if not target.exists():
                with zf.open(member) as src, target.open("wb") as dst:
                    while True:
                        buf = src.read(1024 * 1024)
                        if not buf:
                            break
                        dst.write(buf)
            c_md5, c_sha256, c_size = _hashes(target)
            extracted_files.append(
                {
                    "file_name": target.name,
                    "relative_path": str(target.relative_to(REPO_ROOT)).replace("\\", "/"),
                    "size_bytes": c_size,
                    "md5": c_md5,
                    "sha256": c_sha256,
                }
            )

    # Remove duplicate .zip archive after CSV checksums are verified and recorded
    zip_path.unlink()

    manifest = {
        "acquired_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dataset_name": "ASSISTments 2012-2013",
        "figshare_doi": "10.6084/m9.figshare.25310431.v2",
        "figshare_article_url": "https://figshare.com/articles/dataset/ASSISTments2012/25310431",
        "figshare_api_url": ARTICLE_API_URL,
        "download_url": DOWNLOAD_URL,
        "published_date_utc": "2024-02-29T06:16:41Z",
        "license_and_terms": {
            "figshare_license_field": None,
            "assistments_official_terms": "Free for academic/research and educational purposes with mandatory citation (Feng et al. 2009; Pardos et al. 2013 if using affect columns).",
            "commercial_use": "Not granted by default; requires separate permission from ASSISTments/WPI.",
        },
        "archive_verified_before_cleanup": {
            "zip_name": ZIP_NAME,
            "size_bytes": zip_size,
            "expected_md5": EXPECTED_ZIP_MD5,
            "actual_md5": zip_md5,
            "md5_match": True,
            "sha256": zip_sha256,
            "archive_removed_after_extraction": True,
        },
        "extracted_files": extracted_files,
    }
    manifest_path = REPORT_DIR / "DATASET_ACQUISITION_MANIFEST.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("WROTE MANIFEST:", manifest_path)
    print(json.dumps(extracted_files, indent=2))


if __name__ == "__main__":
    main()

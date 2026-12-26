"""Split large model assets in public/models/ into 256 KiB binary chunks."""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

CHUNK_SIZE = 256 * 1024  # 262,144 bytes
MODELS_DIR = Path(__file__).resolve().parent.parent / "public" / "models"
MANIFEST_PATH = MODELS_DIR / "campus_manifest.json"
CHUNKS_ROOT = MODELS_DIR / "chunks"


def split_file(src: Path) -> tuple[dict[str, object], int]:
    """Split src into 256 KiB .bin parts, verify SHA-256 round-trip, and delete src."""
    raw = src.read_bytes()
    orig_len = len(raw)
    orig_sha = hashlib.sha256(raw).hexdigest()

    stem = src.stem
    out_dir = CHUNKS_ROOT / stem
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    count = 0
    for offset in range(0, orig_len, CHUNK_SIZE):
        part = raw[offset : offset + CHUNK_SIZE]
        part_path = out_dir / f"part_{count:03d}.bin"
        part_path.write_bytes(part)
        assert len(part) <= CHUNK_SIZE
        count += 1

    # Round-trip SHA-256 verification before removing the monolithic file
    reassembled = bytearray()
    for i in range(count):
        reassembled.extend((out_dir / f"part_{i:03d}.bin").read_bytes())

    assert len(reassembled) == orig_len, f"{src.name}: size mismatch {len(reassembled)} != {orig_len}"
    new_sha = hashlib.sha256(reassembled).hexdigest()
    assert new_sha == orig_sha, f"{src.name}: sha256 mismatch {new_sha} != {orig_sha}"

    src.unlink()
    spec: dict[str, object] = {
        "prefix": f"chunks/{stem}/part_",
        "count": count,
        "chunkSize": CHUNK_SIZE,
        "ext": ".bin",
        "pad": 3,
    }
    print(f"OK  {src.name:20s}  {orig_len:>10,} B  ->  {count:>3} chunks  sha256={orig_sha[:12]}")
    return spec, orig_len


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    total_chunks = 0
    total_bytes = 0

    terrain_name = manifest["terrain"]["glb"]
    terrain_path = MODELS_DIR / terrain_name
    spec, size = split_file(terrain_path)
    manifest["terrain"]["chunks"] = spec
    manifest["terrain"]["bytes"] = size
    total_chunks += int(spec["count"])  # type: ignore[arg-type]
    total_bytes += size

    for zone in manifest["zones"]:
        zone_path = MODELS_DIR / zone["glb"]
        spec, size = split_file(zone_path)
        zone["chunks"] = spec
        zone["bytes"] = size
        total_chunks += int(spec["count"])  # type: ignore[arg-type]
        total_bytes += size

    sky_name = manifest.get("skyHdr")
    if sky_name:
        sky_path = MODELS_DIR / sky_name
        spec, size = split_file(sky_path)
        manifest["skyHdrChunks"] = spec
        manifest["skyHdrBytes"] = size
        total_chunks += int(spec["count"])  # type: ignore[arg-type]
        total_bytes += size

    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # Confirm no file under public/models/ exceeds CHUNK_SIZE
    oversized = [
        (str(p.relative_to(MODELS_DIR)), p.stat().st_size)
        for p in MODELS_DIR.rglob("*")
        if p.is_file() and p.stat().st_size > CHUNK_SIZE
    ]
    assert not oversized, f"Oversized files remain: {oversized}"

    print(f"\nDONE  total={total_chunks} chunks  ({total_bytes / (1024 * 1024):.2f} MB)  max_file<={CHUNK_SIZE:,} B")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Verify APK payload and publisher readback. Run apksigner separately for signer identity."""
import hashlib
import re
import sys
from pathlib import Path
from zipfile import ZipFile

SIGNATURE = re.compile(r"META-INF/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)", re.I)

def compare_payload(unsigned_path, signed_path):
    with ZipFile(unsigned_path) as unsigned, ZipFile(signed_path) as signed:
        def payload(apk):
            index = {}
            for i in apk.infolist():
                if i.filename in index:
                    raise ValueError(f"Duplicate ZIP entry: {i.filename}")
                index[i.filename] = i
            return {k: v for k, v in index.items() if not SIGNATURE.fullmatch(k)}

        left, right = payload(unsigned), payload(signed)
        if left.keys() != right.keys():
            raise ValueError(f"APK payload paths changed: {sorted(left.keys() ^ right.keys())}")
        for name in left:
            if left[name].file_size != right[name].file_size:
                raise ValueError(f"APK payload size changed: {name}")
            with unsigned.open(left[name]) as a, signed.open(right[name]) as b:
                while True:
                    first, second = a.read(1 << 20), b.read(1 << 20)
                    if first != second:
                        raise ValueError(f"APK payload bytes changed: {name}")
                    if not first:
                        break
        return len(left)

def verify_readback(expected_path, downloaded_path):
    digest = hashlib.sha256()
    with Path(expected_path).open("rb") as a, Path(downloaded_path).open("rb") as b:
        while True:
            first, second = a.read(1 << 20), b.read(1 << 20)
            if first != second:
                raise ValueError("Downloaded signed APK differs from the approved signed artifact")
            if not first:
                return digest.hexdigest()
            digest.update(first)

if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: verify_signing_roundtrip.py unsigned.apk approved-signed.apk downloaded-signed.apk")
    count = compare_payload(*sys.argv[1:3])
    digest = verify_readback(*sys.argv[2:4])
    print(f"Verified {count} identical unsigned-to-signed APK payload entries")
    print(f"Downloaded signed APK matched byte-for-byte (SHA-256 {digest})")

"""Run with python sync/test_live.py HOST against a configured SSH account."""

import sys
import tempfile
import uuid
from pathlib import Path

from client import sync


def main():
    if len(sys.argv) != 2:
        raise SystemExit("usage: python test_live.py HOST")
    host = sys.argv[1]
    vault = "test-" + uuid.uuid4().hex
    with tempfile.TemporaryDirectory() as directory:
        a, b = [Path(directory) / d for d in ("a", "b")]
        a.mkdir()
        b.mkdir()

        def run(root, protected=()):
            result = sync(root, host, vault, protected)
            print(root.name, result, flush=True)
            return result

        note = "中文 测试.md"
        (a / note).write_bytes(b"one")
        (a / "assets").mkdir()
        (a / "assets/x.png").write_bytes(bytes(range(256)))
        (a / ".private.md").write_bytes(b"skip")

        def verified():
            return sync(a, host, vault, check=[str(a / note)])["matches"]

        assert not verified()
        assert run(a)["upload"] == 2
        assert verified() == [str(a / note)]
        listing = sync("", host, vault, probe=True, catalog={})
        info = next(v for v in listing if v["name"] == vault)
        assert info["count"] == 2 and info["bytes"] == 259
        assert sync(b, host, vault, pull=True)["download"] == 2
        try:
            sync(b, host, vault, pull=True)
        except ValueError:
            pass
        else:
            raise AssertionError("pull accepted nonempty folder")
        assert (b / "assets/x.png").read_bytes() == bytes(range(256))
        (b / note).write_bytes(b"two")
        run(b)
        assert run(a, [a / note])["skipped"] == 1
        (a / note).write_bytes(b"three")
        assert not verified()
        conflict = run(a)["conflicts"][0]
        assert (a / conflict).read_bytes() == b"three" and (
            a / note
        ).read_bytes() == b"two"
        assert verified() == [str(a / note)]
        (a / conflict).unlink()
        (a / note).unlink()
        (a / "assets/x.png").unlink()
        assert run(a)["deleted"] == run(b)["deleted"] == 2
        assert not (b / note).exists()


if __name__ == "__main__":
    main()

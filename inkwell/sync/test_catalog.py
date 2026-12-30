import json
import subprocess
import sys
import tempfile
from pathlib import Path


def main():
    with tempfile.TemporaryDirectory() as folder:
        proc = subprocess.Popen(
            [
                sys.executable,
                "-c",
                "import server,sys;server.serve(sys.argv[1])",
                str(Path(folder) / "db"),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            cwd=Path(__file__).resolve().parent,
        )

        def send(op, vault="notes", **params):
            proc.stdin.write(
                json.dumps(dict(op=op, vault=vault, **params)).encode() + b"\n"
            )
            proc.stdin.flush()
            return json.loads(proc.stdout.readline())

        try:
            assert send("catalog")["ok"] == []
            digest = send("put", name="one.md", expected=None, data="YWJj")["ok"]
            assert send("catalog")["ok"] == [
                {"name": "notes", "note": "", "count": 1, "bytes": 3}
            ]
            assert (
                send("remark", note="数学复习", previous="")["ok"][0]["note"]
                == "数学复习"
            )
            assert "error" in send("remark", note="覆盖", previous="")
            assert send("get", name="one.md")["ok"] == "YWJj"
            assert send("put", name="one.md", expected=digest, data=None)["ok"] == ""
            assert send("catalog")["ok"][0]["count"] == 0
            assert len(send("remark", "other", note="", previous="")["ok"]) == 2
            print("catalog tests OK")
        finally:
            proc.stdin.close()
            proc.wait()


if __name__ == "__main__":
    main()

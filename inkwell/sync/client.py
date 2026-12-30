"""Standalone and embedded Inkwell sync client (Python 3.10+, OpenSSH)."""

import argparse
import base64
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path, PureWindowsPath

EXT = {
    ".md",
    ".markdown",
    ".mdown",
    ".mkd",
    ".mdx",
    ".txt",
    ".png",
    ".jpeg",
    ".jpg",
    ".gif",
    ".webp",
    ".bmp",
    ".avif",
    ".svg",
    ".pdf",
}
LIMIT = 16 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def valid(name):
    return (
        len(name) <= 1024
        and Path(name).suffix.lower() in EXT
        and all(
            part
            and not part.startswith(".")
            and not part.endswith((" ", "."))
            and not re.search(r'[\\:*?"<>|\x00-\x1f]', part)
            and not (
                os.path.isreserved(part)
                if os.name == "nt" and hasattr(os.path, "isreserved")
                else PureWindowsPath(part).is_reserved()
            )
            and part.lower() not in ("node_modules", "target")
            for part in name.split("/")
        )
    )


def linked(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & 1024
    )


def target(root, name):
    if not valid(name):
        raise ValueError("不支持的路径 " + name)
    path = root
    for part in name.split("/"):
        path /= part
        if linked(path):
            raise ValueError("拒绝写入链接 " + name)
    return path


def read(path):
    if linked(path) or not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("非普通文件 " + str(path))
    with path.open("rb") as f:
        data = f.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("超过 16 MiB " + str(path))
    return data


def scan(root):
    files = {}

    def fail(error):
        raise error

    for directory, dirs, names in os.walk(root, onerror=fail):
        dirs[:] = [
            d
            for d in dirs
            if not d.startswith(".")
            and d.lower() not in ("node_modules", "target")
            and not linked(Path(directory) / d)
        ]
        for filename in names:
            path = Path(directory) / filename
            name = path.relative_to(root).as_posix()
            if valid(name) and not linked(path):
                files[name] = digest(read(path))
    return files


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        f.write(data)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def sync(
    root,
    host,
    vault,
    protected=(),
    port=22,
    probe=False,
    check=None,
    catalog=None,
    pull=False,
):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}", host):
        raise ValueError("请输入 IP 或主机名")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", vault):
        raise ValueError("云端库名仅支持字母、数字、下划线和短横线")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("SSH 端口范围为 1–65535")
    if catalog is not None:
        if not probe:
            raise ValueError("invalid catalog request")

        def metadata(request):
            if "note" in catalog:
                return request(
                    "remark", note=catalog["note"], previous=catalog["previous"]
                )
            return request("catalog")

        return connect(host, port, vault, metadata)
    if probe:
        return connect(
            host,
            port,
            vault,
            lambda request: {
                "count": sum(bool(value) for value in request("list").values())
            },
        )
    root = Path(root).resolve(strict=True)
    if not root.is_dir() or root == root.parent:
        raise ValueError("请选择笔记文件夹")
    home = Path.home()
    endpoint = host if port == 22 else f"{host}:{port}"
    state = home / ".inkwell-sync" / digest(f"{endpoint}/{vault}/{root}".encode())
    index = state / "index.json"
    if check is not None:
        # Compare only open documents against the last confirmed cloud contents.
        base = json.loads(index.read_bytes()) if index.exists() else {}
        matches = []
        for raw in check:
            try:
                path = Path(raw).absolute()
                name = path.relative_to(root).as_posix()
                if name in base and digest(read(target(root, name))) == base[name]:
                    matches.append(raw)
            except (OSError, ValueError):
                continue
        return {"matches": matches}
    state.mkdir(parents=True, exist_ok=True)
    with (state / "lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt

            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        local = scan(root)
        if pull and local:
            raise ValueError("目标文件夹非空，已取消下载")
        base = json.loads(index.read_bytes()) if index.exists() and not pull else {}
        protected_paths = {Path(p).resolve() for p in protected}
        return connect(
            host,
            port,
            vault,
            lambda request: reconcile(
                root, state, index, base, local, request, protected_paths
            ),
        )


def connect(host, port, vault, operation):
    home = Path.home()
    ssh = (
        str(Path(os.environ["SystemRoot"]) / "System32/OpenSSH/ssh.exe")
        if os.name == "nt"
        else "ssh"
    )
    args = [
        ssh,
        "-T",
        "-p",
        str(port),
        "-F",
        "none",
        "-oBatchMode=yes",
        "-oIdentitiesOnly=yes",
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=10",
        "-oServerAliveInterval=10",
        "-oServerAliveCountMax=2",
        "-i",
        str(home / ".ssh/inkwell_ed25519"),
        "inkwellsync@" + host,
    ]
    with subprocess.Popen(
        args,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ) as proc:

        def request(op, **params):
            line = json.dumps(dict(op=op, vault=vault, **params)).encode()
            proc.stdin.write(line + b"\n")
            proc.stdin.flush()
            raw = proc.stdout.readline(32 * 1024 * 1024)
            if not raw:
                raise RuntimeError("SSH 连接失败，请检查网络、主机记录和设备公钥")
            answer = json.loads(raw)
            if "error" in answer:
                raise RuntimeError(answer["error"])
            return answer["ok"]

        return operation(request)


def reconcile(root, state, index, base, local, request, protected):
    remote = request("list")
    names = sorted(local.keys() | remote.keys())
    if len({n.casefold() for n in names}) != len(names):
        raise ValueError("存在仅大小写不同的同名文件")
    for name in names:
        target(root, name)
    result = {
        "upload": 0,
        "download": 0,
        "deleted": 0,
        "conflicts": [],
        "changed": [],
        "skipped": 0,
        "details": [],
    }

    def record(action, name):
        result[action] += 1
        if len(result["details"]) < 50:
            result["details"].append([action, name])

    for name in names:
        path = target(root, name)
        here, there, old = local.get(name), remote.get(name) or None, base.get(name)
        if here == there:
            if here:
                base[name] = here
            else:
                base.pop(name, None)
            continue
        if path in protected:
            record("skipped", name)
            continue
        # An absent server row is never a deletion. Only explicit tombstones count.
        if name not in remote or there == old or (here and not there and here != old):
            data = read(path) if here else None
            if (digest(data) if data is not None else None) != here or (
                not here and path.exists()
            ):
                raise RuntimeError("本地文件变化，请重试 " + name)
            encoded = base64.b64encode(data).decode() if here else None
            if request("put", name=name, expected=remote.get(name), data=encoded) != (
                here or ""
            ):
                raise RuntimeError("上传校验失败")
            record("upload" if here else "deleted", name)
            new = here
        else:
            if there:
                body = base64.b64decode(request("get", name=name), validate=True)
                if len(body) > LIMIT or digest(body) != there:
                    raise RuntimeError("云端文件变化，请重试 " + name)
            path = target(root, name)
            if here:
                original = read(path)
                if digest(original) != here:
                    raise RuntimeError("本地文件变化，请重试 " + name)
                if here != old:
                    copy = path.with_name(
                        f"{path.stem}.conflict-{time.time_ns()}{path.suffix}"
                    )
                    with copy.open("xb") as f:
                        f.write(original)
                    result["conflicts"].append(copy.relative_to(root).as_posix())
                else:
                    atomic(state / "backup" / name, original)
                if digest(read(path)) != here:
                    raise RuntimeError("本地文件变化，请重试 " + name)
                if there:
                    atomic(path, body)
                else:
                    path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as f:
                    f.write(body)
            record("download" if there else "deleted", name)
            result["changed"].append(str(path))
            new = there
        if new:
            base[name] = new
        else:
            base.pop(name, None)
        atomic(index, json.dumps(base).encode())
    atomic(index, json.dumps(base).encode())
    return result


if __name__ == "__main__":
    try:
        if len(sys.argv) == 1:
            options = json.load(sys.stdin.buffer)
        else:
            parser = argparse.ArgumentParser()
            for arg in ("root", "host", "vault"):
                parser.add_argument(arg)
            options = vars(parser.parse_args())
        print(json.dumps(sync(**options)))
    except (
        OSError,
        ValueError,
        RuntimeError,
        KeyError,
        TypeError,
        subprocess.SubprocessError,
    ) as error:
        print(json.dumps({"error": str(error)}))
        sys.exit(1)

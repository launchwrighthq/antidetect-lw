"""Files for set_input_files: a path, or a (name, bytes) pair written to a temp file (spec D12).

The client and the daemon share the host (python-client spec 1.2), so the browser opens the temp
file by path. A page can read a chosen file at submit time, so the files stay until close(), or
until the folder object is collected or the interpreter exits when no close() came.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import weakref
from collections.abc import Sequence
from pathlib import Path

FileInput = str | os.PathLike[str] | tuple[str, bytes]


class UploadFolder:
    def __init__(self) -> None:
        self._root: Path | None = None
        self._count = 0
        self._removal: weakref.finalize | None = None

    def paths(self, files: Sequence[FileInput]) -> list[str]:
        if isinstance(files, (str, os.PathLike, tuple)):
            raise TypeError("files is a list of paths or (name, bytes) pairs, not one file")
        return [self._path(file) for file in files]

    def close(self) -> None:
        if self._removal is not None:
            self._removal()
            self._removal = None
            self._root = None

    def _path(self, file: FileInput) -> str:
        if isinstance(file, tuple):
            name, data = file
            return str(self._write(name, data))
        return os.path.abspath(os.fspath(file))

    def _write(self, name: str, data: bytes) -> Path:
        if not isinstance(data, bytes):
            raise TypeError(f"the content of upload {name!r} is {type(data).__name__}, not bytes")
        if not name or Path(name).name != name or name in (".", "..") or "\0" in name:
            raise ValueError(f"upload name {name!r} is not a plain file name")
        if self._root is None:
            self._root = Path(tempfile.mkdtemp(prefix="antidetect-upload-"))
            self._removal = weakref.finalize(self, shutil.rmtree, self._root)
        self._count += 1
        # One folder per file keeps the page-visible name and allows two files of one name.
        folder = self._root / str(self._count)
        folder.mkdir()
        path = folder / name
        path.write_bytes(data)
        return path

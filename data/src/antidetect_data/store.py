"""The SQLite device store (spec section 2.3, D4).

It reads contracts/db/device-schema.sql and holds device profiles and collector
samples. Each call opens its own connection, so the store is correct with two or
more readers and holds no session state in memory. The device database is a
local file per spec section 3.1.
"""

import sqlite3
from contextlib import closing
from pathlib import Path

from antidetect_data.collector_sample import CollectorSampleRecord
from antidetect_data.device_profile import DeviceProfileRecord

_DEVICE_COLUMNS = (
    "id, device_class, os, chrome_version, valid_version_min, valid_version_max, "
    "source, collected_at, config_json, needs_version_bump"
)
_SAMPLE_COLUMNS = "id, device_class, collected_at, surface_json"


def device_schema_path() -> Path:
    return Path(__file__).resolve().parents[3] / "contracts" / "db" / "device-schema.sql"


class DeviceStore:
    def __init__(self, db_path: str | Path, schema_path: Path | None = None) -> None:
        self._db_path = str(db_path)
        self._schema_path = schema_path or device_schema_path()
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 30000")
        return conn

    def _initialize(self) -> None:
        schema = self._schema_path.read_text(encoding="utf-8")
        with closing(self._connect()) as conn, conn:
            conn.executescript(schema)

    def add_device_profile(self, record: DeviceProfileRecord) -> None:
        values = (
            record.id,
            record.device_class,
            record.os,
            record.chrome_version,
            record.valid_version_min,
            record.valid_version_max,
            record.source,
            record.collected_at,
            record.config_json,
            int(record.needs_version_bump),
        )
        placeholders = ", ".join("?" for _ in values)
        with closing(self._connect()) as conn, conn:
            conn.execute(
                f"INSERT INTO device_profiles ({_DEVICE_COLUMNS}) VALUES ({placeholders})", values
            )

    def get_device_profile(self, profile_id: str) -> DeviceProfileRecord | None:
        with closing(self._connect()) as conn:
            row = conn.execute(
                f"SELECT {_DEVICE_COLUMNS} FROM device_profiles WHERE id = ?", (profile_id,)
            ).fetchone()
        return _device_from_row(row) if row else None

    def list_device_profiles(self, device_class: str | None = None) -> list[DeviceProfileRecord]:
        query = f"SELECT {_DEVICE_COLUMNS} FROM device_profiles"
        params: tuple[str, ...] = ()
        if device_class is not None:
            query += " WHERE device_class = ?"
            params = (device_class,)
        query += " ORDER BY id"
        with closing(self._connect()) as conn:
            rows = conn.execute(query, params).fetchall()
        return [_device_from_row(row) for row in rows]

    def add_collector_sample(self, sample: CollectorSampleRecord) -> None:
        values = (sample.id, sample.device_class, sample.collected_at, sample.surface_json)
        with closing(self._connect()) as conn, conn:
            conn.execute(
                f"INSERT INTO collector_samples ({_SAMPLE_COLUMNS}) VALUES (?, ?, ?, ?)", values
            )

    def get_collector_sample(self, sample_id: str) -> CollectorSampleRecord | None:
        with closing(self._connect()) as conn:
            row = conn.execute(
                f"SELECT {_SAMPLE_COLUMNS} FROM collector_samples WHERE id = ?", (sample_id,)
            ).fetchone()
        return _sample_from_row(row) if row else None

    def list_collector_samples(
        self, device_class: str | None = None
    ) -> list[CollectorSampleRecord]:
        query = f"SELECT {_SAMPLE_COLUMNS} FROM collector_samples"
        params: tuple[str, ...] = ()
        if device_class is not None:
            query += " WHERE device_class = ?"
            params = (device_class,)
        query += " ORDER BY id"
        with closing(self._connect()) as conn:
            rows = conn.execute(query, params).fetchall()
        return [_sample_from_row(row) for row in rows]


def _device_from_row(row: sqlite3.Row) -> DeviceProfileRecord:
    return DeviceProfileRecord(
        id=row["id"],
        device_class=row["device_class"],
        os=row["os"],
        chrome_version=row["chrome_version"],
        valid_version_min=row["valid_version_min"],
        valid_version_max=row["valid_version_max"],
        source=row["source"],
        collected_at=row["collected_at"],
        config_json=row["config_json"],
        needs_version_bump=bool(row["needs_version_bump"]),
    )


def _sample_from_row(row: sqlite3.Row) -> CollectorSampleRecord:
    return CollectorSampleRecord(
        id=row["id"],
        device_class=row["device_class"],
        collected_at=row["collected_at"],
        surface_json=row["surface_json"],
    )

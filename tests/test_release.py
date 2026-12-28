"""Offline deployment rehearsals, using the real migration SQL and no provider credentials."""
import contextlib
import importlib.util
import io
from pathlib import Path
import sqlite3
import unittest
from unittest.mock import patch
import uuid

api_dir = Path(__file__).resolve().parents[1] / "ncam-api"
spec = importlib.util.spec_from_file_location("release", api_dir / "release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class Fixture(release.Cloud):
    def __init__(self, mode="closed"):
        plan = dict(environment="production", account="a"*32, database=str(uuid.uuid4()),
                    version=str(uuid.uuid4()), deployment=str(uuid.uuid4()), mode=mode,
                    flags=dict.fromkeys(release.FLAGS, "false"), collector="", bucket="",
                    revision=1, operation="deploy", pending=[])
        release.validate(plan)
        super().__init__(plan, api_dir)
        self.sql = sqlite3.connect(":memory:", isolation_level=None)
        self.sql.row_factory = sqlite3.Row
        for file in self.files:
            self.sql.executescript(file.read_text(encoding="utf8"))
        self.query("UPDATE maintenance SET phase='normal',release=?,job=''", plan["version"])
        self.version = plan["version"]
        self.deployed = False
        self.sql.execute("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT)")
        self.sql.executemany("INSERT INTO d1_migrations(name) VALUES(?)", [(f.name,) for f in self.files])

    def query(self, sql, *params):
        return [dict(row) for row in self.sql.execute(sql, params)]

    def target(self, version):
        release.require(version == self.version)
        return self.p["deployment"]

    def bookmark(self):
        release.require(self.state()["phase"] == "active")
        return "mock-bookmark"

    def state(self):
        return self.query("SELECT * FROM maintenance_status")[0]

    def deploy(self):
        self.deployed = True
        self.version = str(uuid.uuid4())
        return self.version

    def verify(self, version, refs):
        release.require(self.state()["phase"] == "verifying")
        release.integrity(self.query, self.files)

    def advance(self, seconds):
        state = self.state()
        release.require(299 <= state["deadline"] - state["clock"] <= 300)
        self.query("UPDATE maintenance SET deadline=unixepoch()")


class ReleaseTests(unittest.TestCase):
    def fixture(self, mode="closed"):
        db = Fixture(mode)
        self.addCleanup(db.sql.close)
        return db

    def execute(self, db):
        self.records = []
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            release.run(db, self.records.append, db.advance)

    def test_controlled_reopen(self):
        for mode in ("public", "closed", "owner_only"):
            db = self.fixture(mode)
            self.execute(db)
            self.assertEqual(db.state()["phase"], "normal")
            self.assertEqual(db.state()["release"], db.version)
            self.assertEqual(db.state()["epoch"], 2)
            self.assertEqual(db.p["mode"], mode)
            self.assertEqual(self.records[-1]["bookmark"], "mock-bookmark")
            self.assertEqual(self.records[-1]["terrain"]["active"], "empty")

    def test_failed_release_and_explicit_recovery(self):
        for method in ("bookmark", "terrain", "deploy", "verify"):
            db = self.fixture("owner_only")
            with patch.object(db, method, side_effect=ValueError), self.assertRaises(ValueError):
                self.execute(db)
            self.assertEqual(db.state()["phase"], "failed")
            with self.assertRaises(sqlite3.IntegrityError):
                db.query("UPDATE herald SET enabled=1")
            with self.assertRaises(ValueError):
                self.execute(db)
            db.p.update(operation="verify", revision=db.state()["revision"], version=db.version)
            self.execute(db)
            self.assertEqual(db.state()["phase"], "normal")
            self.assertEqual(db.p["mode"], "owner_only")

    def test_unreviewed_migration_or_competing_job_stops_before_deploy(self):
        db = self.fixture()
        db.query("DELETE FROM d1_migrations WHERE id=10")
        with self.assertRaises(ValueError):
            self.execute(db)
        self.assertEqual(db.state()["phase"], "normal")
        db = self.fixture()
        db.query("UPDATE maintenance SET job='other',phase='scheduled',deadline=unixepoch()+299")
        with self.assertRaises(ValueError):
            self.execute(db)
        self.assertEqual(db.state()["job"], "other")
        self.assertFalse(db.deployed)

    def test_schema_drift_and_missing_r2(self):
        db = self.fixture()
        db.query("DROP TRIGGER herald_reconcile")
        with self.assertRaises(ValueError):
            self.execute(db)
        self.assertEqual(db.state()["phase"], "failed")
        db = self.fixture()
        db.p["bucket"] = "mock-bucket"
        layer = "a"*43
        db.query("INSERT INTO ncpa_terrain_regions VALUES(?,1,0,0,1,1,8,1,'published')", layer)
        for level in range(8):
            db.query("INSERT INTO ncpa_terrain_tiles VALUES(?,?,0,0,?,1,1)", layer, level, release.digest(b"x"))
        with patch.object(release,"request",return_value=(200,{},b"x")) as fetch:
            db.terrain({"layers":[layer]})
            self.assertEqual(fetch.call_count, 8)
        for response in [(404,{},b""),(200,{},b"y")]:
            with patch.object(release,"request",return_value=response), self.assertRaises(ValueError):
                db.terrain({"layers":[layer]})

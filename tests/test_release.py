"""Offline deployment rehearsals, using the real migration SQL and no provider credentials."""
import contextlib
import importlib.util
import io
import json
import tomllib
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
    def __init__(self, mode="closed", migration_count=None):
        plan = dict(environment="production", account="a"*32, database=str(uuid.uuid4()),
                    version=str(uuid.uuid4()), deployment=str(uuid.uuid4()), mode=mode,
                    flags=dict.fromkeys(release.FLAGS, "false"), collector="", bucket="",
                    revision=1, operation="deploy", pending=[])
        release.validate(plan)
        super().__init__(plan, api_dir)
        self.sql = sqlite3.connect(":memory:", isolation_level=None)
        self.sql.row_factory = sqlite3.Row
        for file in self.files[:migration_count]:
            self.sql.executescript(file.read_text(encoding="utf8"))
        self.query("UPDATE maintenance SET phase='normal',release=?,job=''", plan["version"])
        self.version = plan["version"]
        self.deployed = False
        self.sql.execute("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT)")
        self.sql.executemany("INSERT INTO d1_migrations(name) VALUES(?)", [(f.name,) for f in self.files[:migration_count]])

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

    def test_ci_accepts_automatic_main_validation_not_pull_request(self):
        sha="a"*40
        run=dict(id=42,head_sha=sha,head_branch="main",event="push",conclusion="success",
                 head_repository={"full_name":release.REPO})
        jobs=[dict(name=j,head_sha=sha,conclusion="success") for j in release.JOBS]
        with patch.object(release,"github",side_effect=[
            {"object":{"sha":sha}},{"workflow_runs":[dict(run,event="pull_request"),run]},{"jobs":jobs}]):
            self.assertEqual(release.ci(sha),42)
        with patch.object(release,"github",side_effect=[
            {"object":{"sha":sha}},{"workflow_runs":[dict(run,event="pull_request")]}]),self.assertRaises(ValueError):
            release.ci(sha)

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
        db.p["r2_jurisdiction"] = "eu"
        layer = "a"*43
        db.query("INSERT INTO ncpa_terrain_regions VALUES(?,1,0,0,1,1,8,1,'published')", layer)
        for level in range(8):
            db.query("INSERT INTO ncpa_terrain_tiles VALUES(?,?,0,0,?,1,1)", layer, level, release.digest(b"x"))
        with patch.object(release,"request",return_value=(200,{},b"x")) as fetch:
            db.terrain({"layers":[layer]})
            self.assertEqual(fetch.call_count, 8)
            for call in fetch.call_args_list:
                self.assertEqual(call.kwargs, {"r2_jurisdiction":"eu", "limit":300000})
                self.assertEqual(call.args[1], "NCAM_R2_READ_TOKEN")
        for response in [(404,{},b""),(200,{},b"y")]:
            with patch.object(release,"request",return_value=response), self.assertRaises(ValueError):
                db.terrain({"layers":[layer]})

    def test_jurisdiction_plan_and_generated_toml(self):
        db = self.fixture()
        self.assertNotIn("r2_buckets", tomllib.loads(db.configuration()))
        with self.assertRaises(ValueError):
            release.validate(dict(db.p, r2_jurisdiction="eu"))
        db.p["bucket"] = "synthetic-terrain"
        with self.assertRaises(ValueError):
            release.validate(db.p)
        for invalid in ("", None, "EU", "fedramp", "weur", "unknown", False):
            with self.assertRaises(ValueError):
                release.validate(dict(db.p, r2_jurisdiction=invalid))
        for jurisdiction in ("eu", "default"):
            db.p["r2_jurisdiction"] = jurisdiction
            cfg = tomllib.loads(db.configuration())
            self.assertFalse(cfg["workers_dev"])
            self.assertFalse(cfg["preview_urls"])
            self.assertNotIn("vars", cfg)
            expected = dict(binding="TERRAIN", bucket_name=db.p["bucket"])
            if jurisdiction == "eu":
                expected["jurisdiction"] = "eu"
            self.assertEqual(cfg["r2_buckets"], [expected])
            with patch.object(db, "cf", return_value={"enabled": True, "previews_enabled": False}):
                live = tomllib.loads(db.configuration(serving=True))
                self.assertTrue(live["workers_dev"])
                self.assertFalse(live["preview_urls"])
                self.assertEqual(live["r2_buckets"], [expected])

    def test_isolated_endpoint_never_enabled_by_routine_deploy(self):
        db = self.fixture()
        for state in ({"enabled":False, "previews_enabled":False},
                      {"enabled":True, "previews_enabled":True}, {"enabled":True}):
            with patch.object(db, "cf", return_value=state), patch.object(release.subprocess,"run") as process:
                with self.assertRaises((ValueError, KeyError)):
                    db.wrangler("deploy", "--keep-vars")
                process.assert_not_called()

    def test_metadata_and_object_request_headers(self):
        db = self.fixture()
        db.p["bucket"] = "synthetic-terrain"
        for jurisdiction in ("eu", "default"):
            db.p["r2_jurisdiction"] = jurisdiction
            with patch.dict(release.os.environ, NCAM_R2_READ_TOKEN="fixture"), \
                    patch.object(release.urllib.request, "build_opener") as opener:
                response = opener.return_value.open.return_value
                response.code = 200
                response.read.return_value = b"x"
                for suffix in ("", "/objects/caeldun/v1/fixture.png"):
                    db.r2(suffix)
                    req = opener.return_value.open.call_args.args[0]
                    self.assertEqual(req.full_url, db.base+"/r2/buckets/synthetic-terrain"+suffix)
                    self.assertEqual(req.get_header("Cf-r2-jurisdiction"), "eu" if jurisdiction=="eu" else None)
                    self.assertEqual(req.get_header("Authorization"), "Bearer fixture")

    def test_bootstrap_verifies_binding_and_bucket_even_with_no_tiles(self):
        db = self.fixture()
        db.query("UPDATE maintenance SET phase='active',job='bootstrap'")
        db.p.update(operation="verify", bucket="synthetic-terrain", r2_jurisdiction="eu")
        p = db.p
        binding = dict(name="TERRAIN", type="r2_bucket", bucket_name=p["bucket"], jurisdiction="eu")
        items = [binding, dict(name="DB", type="d1", id=p["database"]),
                 dict(name="ASSETS", type="assets"), dict(name="NCAM_VERSION", type="version_metadata"),
                 dict(name="DISCORD_CLIENT_ID", type="plain_text", text="1"*18)]
        items.extend(dict(name=k, type="secret_text") for k in
                     ("DISCORD_CLIENT_SECRET","OWNER_DISCORD_ID","IDENTITY_HMAC_SECRET","PRIVACY_CONTACT_EMAIL"))
        items.extend(dict(name=k, type="plain_text", text=v)
                     for k,v in dict(p["flags"], NCAM_ACCESS_MODE="closed").items())
        metadata = dict(name=p["bucket"], jurisdiction="eu", location="WEUR")
        responses = {
            db.db: dict(name="ncam-db", uuid=p["database"]),
            db.worker+"/deployments": {"deployments":[dict(id=p["deployment"], versions=[
                dict(percentage=100, version_id=p["version"])])]},
            db.worker+"/settings": dict(bindings=items),
            db.worker+"/subdomain": dict(enabled=True, previews_enabled=False)
        }

        def fetch(url, token, **kwargs):
            self.assertEqual(url, db.base+"/r2/buckets/"+p["bucket"])
            self.assertEqual(token, "NCAM_R2_READ_TOKEN")
            self.assertEqual(kwargs["r2_jurisdiction"], p["r2_jurisdiction"])
            return 200, {}, json.dumps(dict(success=True, result=metadata))

        with patch.object(db, "cf", side_effect=responses.__getitem__), \
                patch.object(db, "target", wraps=release.Cloud.target.__get__(db)), \
                patch.object(release, "request", side_effect=fetch) as read:
            for source in (binding, metadata):
                for invalid in (None, "default", "weur", "us"):
                    source["jurisdiction"] = invalid
                    with self.assertRaises(ValueError):
                        self.execute(db)
                del source["jurisdiction"]
                with self.assertRaises(ValueError):
                    self.execute(db)
                source["jurisdiction"] = "eu"
            metadata["name"] = "other"
            with self.assertRaises(ValueError):
                self.execute(db)
            metadata["name"] = p["bucket"]
            self.assertEqual(db.state()["job"], "bootstrap")
            read.reset_mock()
            self.execute(db)
            self.assertGreaterEqual(read.call_count, 3)
            self.assertEqual(db.state()["phase"], "normal")
            self.assertFalse(db.deployed)
            del binding["jurisdiction"]
            p["r2_jurisdiction"] = metadata["jurisdiction"] = "default"
            db.target(db.version)
            del metadata["jurisdiction"]
            with self.assertRaises(ValueError):
                db.target(db.version)
            items.remove(binding)
            p.update(bucket="", r2_jurisdiction="")
            read.reset_mock()
            db.target(db.version)
            read.assert_not_called()

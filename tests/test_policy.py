"""Offline Windows/Linux rehearsals. No credentials, real accounts or HTTP."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import sys
import unittest
from unittest.mock import patch
import uuid

from test_release import Fixture, api_dir

sys.path.insert(0, str(api_dir))
import policy
import release
sys.path.pop(0)
Operator = policy.Operator

TOKEN = "0123456789abcdef"*3+"1234567890abcdef"


class Provider:
    def __init__(self, migration_count=None):
        self.db = Fixture(migration_count=migration_count)
        p = self.db.p
        self.sha = "a"*40
        self.deployment = p["deployment"]
        items = [dict(name="DB", type="d1", id=p["database"]),
                 dict(name="NCAM_VERSION", type="version_metadata"),dict(name="ASSETS",type="assets"),
                 dict(name="TERRAIN", type="r2_bucket",bucket_name="ncam-terrain",jurisdiction="eu"),
                 dict(name="DISCORD_CLIENT_ID", type="plain_text",text="1"*18)]
        items.extend(dict(name=k,type="secret_text") for k in
                     ("DISCORD_CLIENT_SECRET","OWNER_DISCORD_ID","IDENTITY_HMAC_SECRET","PRIVACY_CONTACT_EMAIL"))
        items.extend(dict(name=k,type="plain_text",text=v) for k,v in policy.public_vars(p).items())
        self.active = self.latest = dict(id=p["version"], bindings=items,
                                       annotations={"workers/message":policy.LABEL+self.sha})
        self.settings_latest = False
        self.fail = None
        self.records = []

    def operator(self, action, **opts):
        p = self.db.p
        api = Operator(dict(account=p["account"],database=p["database"],
                                   bucket="ncam-terrain",r2_jurisdiction="eu"), api_dir)
        api.sha = self.sha
        api.cf = self.cf
        api.query = self.db.query
        api.bookmark = self.db.bookmark
        api.r2 = lambda: json.dumps(dict(success=True, result=dict(name="ncam-terrain",jurisdiction="eu")))
        api.discover(action, **opts)
        api.values = {k:TOKEN for k in api.change["replace"]}
        return api

    def request(self, url, *args, **kw):
        if url.endswith("/health"):
            headers = {"X-NCAM-Version":self.active["id"]}
            if self.active["annotations"]:
                headers["X-NCAM-Policy"]="1"
            return 200, headers, b'{"ok":true}'
        mode = next(i["text"] for i in self.active["bindings"] if i["name"]=="NCAM_ACCESS_MODE")
        if mode=="owner_only" and not self.db.query("SELECT 1 FROM owner_access"):
            mode="closed"
        if mode=="private" and not self.db.query("""SELECT 1 FROM maintenance_status
                WHERE release=? AND phase IN ('normal','scheduled')""",self.active["id"]):
            mode="closed"
        if self.fail == self.db.state()["phase"] and self.active["id"] != self.db.version:
            raise ConnectionError
        return (503 if mode=="closed" or "body" in kw else 401), {"X-NCAM-Access-Mode":mode}, b""

    def cf(self, path, body=None, merge=False):
        if path.startswith("/d1/"):
            return dict(name="ncam-db",uuid=self.db.p["database"])
        if path.endswith("/settings"):
            return dict(bindings=self.latest["bindings"]) if self.settings_latest else {}
        if path.endswith("/subdomain"):
            return dict(enabled=True,previews_enabled=False)
        if path.startswith(policy.VERSIONS) and not merge:
            key = path.removeprefix(policy.VERSIONS)
            if key == "latest" or self.latest["id"].startswith(key):
                return self.latest
            if key == self.active["id"]:
                return self.active
            raise AssertionError(path)
        if path==policy.LATEST+"?deploy=false":
            assert merge and self.db.state()["phase"]=="active"
            items = {x["name"]:x for x in self.latest["bindings"]}
            for k,v in body["env"].items():
                if v is None:
                    del items[k]
                elif v["type"]=="secret_text":
                    items[k]=dict(name=k,type="secret_text")
                else:
                    items[k]=dict(name=k,**v)
            self.latest=dict(id=str(uuid.uuid4()),bindings=list(items.values()),annotations=body["annotations"])
            return self.latest
        if path.endswith("/deployments"):
            if body:
                assert body["versions"] == [dict(version_id=self.latest["id"],percentage=100)]
                self.active=self.latest
                self.deployment=str(uuid.uuid4())
                return dict(id=self.deployment, versions=body["versions"])
            return dict(deployments=[dict(id=self.deployment, versions=[dict(
                version_id=self.active["id"],percentage=100)])])
        raise AssertionError(path)


class PolicyTest(unittest.TestCase):
    def setUp(self):
        # Historical incident journals and migration rehearsals use the
        # exact release set available at that time, including the 0010 upgrade.
        if self._testMethodName.startswith(("test_verify17","test_recover70","test_incident_",
                "test_existing_ten_migration","test_five_secret_closed")):
            init=release.Cloud.__init__
            fixture_init=Fixture.__init__
            def legacy(instance,*args):
                init(instance,*args)
                instance.files=instance.files[:11]
            self.enterContext(patch.object(release.Cloud,"__init__",legacy))
            self.enterContext(patch.object(Fixture,"__init__",lambda db,migration_count=None: fixture_init(db,migration_count=migration_count or 11)))
        self.provider = p = Provider()
        self.addCleanup(p.db.sql.close)
        self.enterContext(patch.object(release,"request",side_effect=lambda *a,**kw:self.provider.request(*a,**kw)))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(contextlib.redirect_stderr(io.StringIO()))
        real = release.run
        self.enterContext(patch.object(release,"run",side_effect=lambda a,s:real(a,s,self.provider.db.advance)))

    def terrain_failure(self):
        p = self.provider
        p.db.query("UPDATE maintenance SET revision=62")
        p.sha = policy.SOURCE70
        p.active["annotations"]["workers/message"]=policy.LABEL+p.sha
        original = p.operator("terrain")
        plan = dict(sha=p.sha,ci=456,change=original.change)
        digest = release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "journal.jsonl"
        def save(data):
            with path.open("a",encoding="utf8") as log:
                print(json.dumps(dict(data,sha=p.sha,ci=456,approval=digest)),file=log)
        save(dict(stage="approved",plan=plan))
        def supervise(api,save,before):
            save(dict(stage="observation",signals=["native layer active","session"]))
        def closer(*args):
            close = p.operator("close")
            def missing(path,*args,**kwargs):
                if path == policy.VERSIONS+policy.ABANDONED70:
                    raise release.VersionNotFound("read version HTTP 404")
                return p.cf(path,*args,**kwargs)
            close.cf = missing
            return close
        ids = [str(uuid.uuid4()), policy.WORKER70,policy.ROUTE70,policy.JOB70,policy.ABANDONED70]
        with patch.object(uuid,"uuid4",side_effect=ids),patch.object(policy,"Operator",side_effect=closer), \
                patch.object(policy,"supervise",side_effect=supervise),patch.object(policy.time,"sleep"), \
                self.assertRaisesRegex(release.Invariant,"404 after five reads"):
            policy.operate(original,save)
        self.assertEqual(p.db.state()["revision"],70)
        self.assertEqual(p.db.state()["job"],policy.JOB70)
        self.assertEqual(p.active["id"],policy.WORKER70)
        self.assertEqual(p.latest["id"],policy.ABANDONED70)
        self.assertFalse(p.db.query("SELECT * FROM owner_access"))
        api = policy.TerrainClosure(dict(account=p.db.p["account"],database=p.db.p["database"],
                bucket="ncam-terrain",r2_jurisdiction="eu"),api_dir)
        api.sha = "b"*40
        api.journal = path
        api.cf = p.cf
        api.query = p.db.query
        api.bookmark = p.db.bookmark
        api.r2 = original.r2
        api.values = {}
        self.enterContext(patch.object(release,"github",return_value=dict(head_sha=p.sha,head_branch="main",
            event="workflow_dispatch",conclusion="success",path=".github/workflows/validate.yml",
            head_repository=dict(full_name=release.REPO))))
        return api,p

    def test_recover70_gate_inherited(self):
        self.rehearse70(True)

    def test_recover70_upload_already_closed(self):
        self.rehearse70(False)

    def rehearse70(self,gate):
        api,p = self.terrain_failure()
        change = api.discover("recover70")
        self.assertEqual(change["remove"],[policy.GATE])
        self.assertEqual(change["target"]["pending"],[])
        with patch("builtins.input",return_value="yes"),self.assertRaises(ValueError):
            policy.approve(dict(change=change))
        calls = []
        staged = set()
        before = api.references()
        def upload(*args):
            self.assertEqual(args[:2],("versions","upload"))
            self.assertIn("NCAM_ACCESS_MODE:closed",args)
            self.assertIn(policy.TERRAIN+":false",args)
            self.assertEqual(p.db.state()["phase"],"active")
            calls.append("upload")
            items = list(p.latest["bindings"])
            if gate:
                items.append(dict(name=policy.GATE,type="secret_text"))
            p.latest = dict(id=str(uuid.uuid4()),bindings=items,annotations={"workers/message":policy.LABEL+api.sha})
            staged.add(policy.VERSIONS+p.latest["id"])
            return "Worker Version ID: "+p.latest["id"]
        def cf(path,body=None,merge=False):
            if path in staged:
                staged.remove(path)
                raise release.VersionNotFound("read version HTTP 404")
            if merge:
                calls.append("patch")
                self.assertEqual(body["env"][policy.GATE],None)
                self.assertNotEqual(p.latest["id"],policy.ABANDONED70)
            elif body:
                self.assertTrue(path.endswith("/deployments"))
                calls.append("route")
                self.assertNotIn(body["versions"][0]["version_id"],(policy.WORKER70,policy.ABANDONED70))
            result = p.cf(path,body,merge)
            if merge:
                staged.add(policy.VERSIONS+result["id"])
            return result
        api.wrangler = upload
        api.cf = cf
        with patch.object(policy.time,"sleep") as sleep:
            version,route,revision = policy.operate(api,p.records.append)
        self.assertEqual(sleep.call_count,2 if gate else 1)
        self.assertEqual(calls,["upload","patch","route"] if gate else ["upload","route"])
        self.assertEqual((version,route,revision),(p.active["id"],p.deployment,74))
        self.assertEqual(p.db.state()["release"],version)
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertEqual(p.request("/api/session")[1]["X-NCAM-Access-Mode"],"closed")
        self.assertEqual(api.references(),before)
        self.assertFalse(p.db.query("SELECT * FROM owner_window"))
        api.empty_auth()
        self.assertEqual(policy.secret_names(p.active["bindings"]),policy.SECRETS17)
        api.ledger([])

    def test_recover70_rejects_journal_and_live_drift(self):
        api,p = self.terrain_failure()
        for action in ("close","recover"):
            with self.assertRaises(ValueError):
                p.operator(action)
        raw = api.journal.read_bytes()
        for invalid in (raw+raw,raw[:-1],raw.replace(policy.JOB70.encode(),b"other"),
                        raw.replace(policy.ABANDONED70.encode(),b"other"),raw.replace(b'"approval": "',b'"approval": "a')):
            api.journal.write_bytes(invalid)
            with self.assertRaises(ValueError):
                api.discover("recover70")
        api.journal.write_bytes(raw)
        api.discover("recover70")
        p.latest["id"]=str(uuid.uuid4())
        with self.assertRaises(ValueError):
            policy.execute(api,p.records.append)
        p.latest["id"]=policy.ABANDONED70
        api.journal.write_bytes(raw.replace(b"mock-bookmark",b"other-bookmark"))
        with self.assertRaisesRegex(ValueError,"evidence changed"):
            policy.execute(api,p.records.append)
        api.journal.write_bytes(raw)
        p.db.query("UPDATE owner_window SET expires=expires-1")
        with self.assertRaisesRegex(ValueError,"evidence changed"):
            policy.execute(api,p.records.append)
        p.db.query("UPDATE maintenance SET job='other'")
        with self.assertRaisesRegex(ValueError,"failed job"):
            policy.execute(api,p.records.append)
        self.assertEqual(p.db.state()["revision"],70)

    def test_only_created_metadata_404_retries(self):
        api = self.provider.operator("test")
        api.cf = release.Cloud.cf.__get__(api)
        with patch.object(release,"request",return_value=(404,{},TOKEN.encode())) as request, \
                patch.object(policy.time,"sleep") as sleep:
            with self.assertRaises(release.VersionNotFound):
                api.version(policy.WORKER70)
            self.assertEqual(request.call_count,1)
            with self.assertRaisesRegex(ValueError,"five reads"):
                api.created_version(policy.WORKER70)
            self.assertEqual(request.call_count,6)
            self.assertEqual([x.args[0] for x in sleep.call_args_list],[1,2,4,8])
        for status in (403,429,500):
            with patch.object(release,"request",return_value=(status,{},TOKEN.encode())) as request, \
                    self.assertRaisesRegex(ValueError,str(status)):
                api.created_version(policy.WORKER70)
            self.assertEqual(request.call_count,1)
        self.assertNotIn(TOKEN,sys.stderr.getvalue())

    def incident(self):
        p = self.provider
        p.deployment = policy.DEPLOYMENT
        p.db.version = policy.ACTIVE
        p.active.update(id=policy.ACTIVE, annotations={"workers/message":policy.LABEL+policy.BASE})
        p.active["bindings"].append(dict(name=policy.GATE,type="secret_text"))
        p.latest = json.loads(json.dumps(p.active))
        p.latest["id"] = policy.PREFIX + str(uuid.uuid4())[8:]
        next(i for i in p.latest["bindings"] if i["name"]=="NCAM_ACCESS_MODE")["text"]="owner_only"
        p.db.query("UPDATE maintenance SET phase='failed',revision=13,job=?,release=?",
                   policy.FAILED_JOB,policy.ACTIVE)
        return p

    def failed17(self):
        # Exercise the actual revision-13 operator through its recorded failure point.
        p = self.incident()
        p.sha = policy.SOURCE17
        original = p.operator("recover")
        previous = json.loads(json.dumps(p.active))
        plan = dict(sha=p.sha,ci=123,change=original.change)
        digest = release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "journal.jsonl"
        def save(data):
            with path.open("a",encoding="utf8") as log:
                print(json.dumps(dict(data,sha=p.sha,ci=123,approval=digest)),file=log)
        save(dict(stage="approved",plan=plan))
        def upload(*args):
            p.latest = dict(p.active,id=str(uuid.uuid4()),annotations={"workers/message":policy.LABEL+p.sha})
            return "Worker Version ID: "+p.latest["id"]
        original.wrangler = upload
        ids = [policy.JOB17, str(uuid.uuid4()), policy.WORKER17, policy.ROUTE17]
        with patch.object(uuid,"uuid4",side_effect=ids), patch.object(original,"health",side_effect=ValueError), \
                self.assertRaises(ValueError):
            policy.operate(original,save)
        self.assertEqual(p.db.state()["revision"],17)
        self.assertEqual(p.db.state()["phase"],"failed")
        api = policy.Verification17(dict(account=p.db.p["account"],database=p.db.p["database"],
                                         bucket="ncam-terrain",r2_jurisdiction="eu"),api_dir)
        def read_only(path,body=None,merge=False):
            self.assertIsNone(body)
            self.assertFalse(merge)
            if path == policy.VERSIONS+policy.ACTIVE:
                return previous
            return p.cf(path)
        api.cf = read_only
        api.query = p.db.query
        api.r2 = original.r2
        api.bookmark = lambda: "fresh-checkpoint"
        self.enterContext(patch.object(api,"wrangler",side_effect=AssertionError))
        self.enterContext(patch.object(api,"deploy",side_effect=AssertionError))
        self.enterContext(patch.object(release,"github",return_value=dict(head_sha=p.sha,head_branch="main",
            event="workflow_dispatch",conclusion="success",path=".github/workflows/validate.yml",
            head_repository=dict(full_name=release.REPO))))
        return api,path,p

    def test_verify17_only_closed_existing_worker(self):
        api,path,p = self.failed17()
        change = api.inspect17(path)
        plan = dict(sha="f"*40,ci=456,change=change)
        with patch("builtins.input",return_value="yes"),self.assertRaises(ValueError):
            policy.approve(plan)
        with patch("builtins.input",side_effect=["VERIFY CLOSED "+policy.WORKER17,
                release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())]):
            policy.approve(plan)
        self.assertEqual(p.db.state()["phase"],"failed")
        api.finish17(p.records.append)
        self.assertEqual(p.db.state()["release"],policy.WORKER17)
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertEqual(p.records[-1]["stage"],"confirmed closed")
        self.assertEqual(p.deployment,policy.ROUTE17)
        with self.assertRaises(ValueError):
            api.finish17(p.records.append)
        self.assertEqual(p.db.state()["phase"],"normal")

    def test_verify17_journal_and_live_drift(self):
        api,path,p = self.failed17()
        raw = path.read_bytes()
        for bad in (raw.splitlines(keepends=True)[0],raw.replace(policy.JOB17.encode(),b"other"),
                    raw.replace(policy.SOURCE17.encode(),b"f"*40),raw.replace(b'"approval": "',b'"approval": "a'),
                    raw.replace(policy.ROUTE17.encode(),b"wrong"),raw+raw):
            path.write_bytes(bad)
            with self.assertRaises(ValueError):
                api.inspect17(path)
        path.write_bytes(raw)
        api.inspect17(path)
        p.active["annotations"]["workers/message"]=policy.LABEL+"f"*40
        with self.assertRaisesRegex(ValueError,"annotation"):
            api.finish17(p.records.append)
        p.active["annotations"]["workers/message"]=policy.LABEL+policy.SOURCE17
        p.deployment = str(uuid.uuid4())
        with self.assertRaisesRegex(ValueError,"deployment"):
            api.finish17(p.records.append)
        p.deployment = policy.ROUTE17
        p.active["bindings"][3]["jurisdiction"]="default"
        with self.assertRaisesRegex(ValueError,"jurisdiction"):
            api.finish17(p.records.append)
        p.active["bindings"][3]["jurisdiction"]="eu"
        p.db.query("DELETE FROM d1_migrations WHERE id=11")
        with self.assertRaises(ValueError):
            api.finish17(p.records.append)
        self.assertEqual(p.db.state()["revision"],17)

    def test_verify17_race_and_failed_postcheck(self):
        api,path,p = self.failed17()
        api.inspect17(path)
        def race(data):
            p.db.query("INSERT INTO owner_window(singleton,version,seconds) VALUES(1,?,600)",policy.WORKER17)
        with self.assertRaises(ValueError):
            api.finish17(race)
        self.assertEqual(p.db.state()["revision"],17)
        p.db.query("DELETE FROM owner_window")
        with patch.object(api,"final",side_effect=ConnectionError),self.assertRaises(ConnectionError):
            api.finish17(p.records.append)
        self.assertEqual(p.db.state()["phase"],"failed")

    def test_verify17_lost_ack_never_replays(self):
        api,path,p = self.failed17()
        api.inspect17(path)
        attempts = []
        def lost(sql,*args):
            result = p.db.query(sql,*args)
            if "SET phase='normal'" in sql:
                attempts.append(result)
                raise TimeoutError
            return result
        api.query = lost
        with self.assertRaises(TimeoutError):
            api.finish17(p.records.append)
        self.assertEqual(attempts,[[{"revision":19}]])
        self.assertEqual(p.db.state()["phase"],"failed")

    def test_verify17_stale_approval_and_auth_drift(self):
        api,path,p = self.failed17()
        api.inspect17(path)
        raw = path.read_bytes()
        path.write_bytes(raw.replace(b"mock-bookmark",b"other-bookmark"))
        with self.assertRaisesRegex(ValueError,"journal changed"):
            api.finish17(p.records.append)
        path.write_bytes(raw)
        for table in ("sessions","states"):
            with patch.object(api,"query",side_effect=lambda sql,*args:
                    [{"present":table}] if "FROM "+table in sql else p.db.query(sql,*args)),self.assertRaises(ValueError):
                api.finish17(p.records.append)
        p.db.query("UPDATE maintenance SET job='other'")
        with self.assertRaisesRegex(ValueError,"fence"):
            api.finish17(p.records.append)
        self.assertEqual(p.db.state()["revision"],17)

    def test_policy_health_bounded_and_sanitized(self):
        api = self.provider.operator("test")
        ok = (200,{"X-NCAM-Version":policy.WORKER17,"X-NCAM-Policy":"1"},b'{"ok":true}')
        with patch.object(policy.time,"sleep") as pause,patch.object(release,"request",side_effect=[
                TimeoutError(TOKEN),(503,{},TOKEN.encode()),(200,{},TOKEN.encode()),ok]):
            api.health(policy.WORKER17)
            self.assertEqual([x.args[0] for x in pause.call_args_list],[2,4,8])
        with patch.object(policy.time,"sleep"),patch.object(release,"request",return_value=(
                200,ok[1],b'{"ok":1}')) as probe,self.assertRaisesRegex(ValueError,"exhausted"):
            api.health(policy.WORKER17)
        self.assertEqual(probe.call_count,4)
        self.assertNotIn(TOKEN,sys.stderr.getvalue())

    def test_incident_without_script_bindings(self):
        self.rehearse_incident(False)

    def test_incident_when_script_bindings_describe_abandoned_candidate(self):
        self.rehearse_incident(True)

    def rehearse_incident(self, latest_settings):
        p = self.incident()
        p.settings_latest = latest_settings
        abandoned = p.latest["id"]
        api = p.operator("recover")
        self.assertEqual(api.recovery["abandoned"],abandoned)
        routed = []
        def upload(*args):
            self.assertEqual(args[:2],("versions","upload"))
            self.assertIn("NCAM_ACCESS_MODE:closed",args)
            self.assertEqual(p.db.state()["phase"],"active")
            p.latest = dict(p.active,id=str(uuid.uuid4()),annotations={"workers/message":policy.LABEL+p.sha})
            return "Worker Version ID: "+p.latest["id"]
        def cf(path,body=None,merge=False):
            if merge:
                self.assertEqual(body["env"],{policy.GATE:None})
                self.assertNotEqual(p.latest["id"],abandoned)
            if path.endswith("/deployments") and body:
                routed.append(body["versions"][0]["version_id"])
            return p.cf(path,body,merge)
        api.wrangler = upload
        api.cf = cf
        version, _, _ = policy.operate(api,p.records.append)
        self.assertEqual(routed,[version])
        self.assertNotIn(version,(policy.ACTIVE,abandoned))
        self.assertEqual(p.db.state()["release"],version)
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertTrue(any(x.get("bookmark")=="mock-bookmark" for x in p.records))
        self.assertEqual(len(p.db.query("SELECT name FROM d1_migrations")),11)
        api.empty_auth()
        self.assertFalse(p.db.query("SELECT * FROM owner_window"))

    def test_incident_fences_and_approval(self):
        p = self.incident()
        with self.assertRaises(ValueError):
            p.operator("test")
        api = p.operator("recover")
        with patch("builtins.input",return_value="RECOVER CLOSED "+policy.PREFIX),self.assertRaises(ValueError):
            policy.approve(dict(change=api.change))
        original = p.latest["id"]
        p.latest["id"] = policy.PREFIX + str(uuid.uuid4())[8:]
        with self.assertRaisesRegex(ValueError,"changed since approval"):
            policy.execute(api,p.records.append)
        p.latest["id"] = original
        p.db.query("UPDATE maintenance SET job='other'")
        with self.assertRaisesRegex(ValueError,"incident D1 fence"):
            policy.execute(api,p.records.append)
        self.assertEqual(p.db.state()["revision"],13)

    def test_sparse_patch_and_version_binding_forms(self):
        p = self.provider
        api = p.operator("test")
        def cf(path,body=None,merge=False):
            result = p.cf(path,body,merge)
            if merge:
                return dict(id=result["id"])
            if path.startswith(policy.VERSIONS) and path!=policy.LATEST:
                items = [dict(i) for i in result["bindings"]]
                items[0]["database_id"] = items[0].pop("id")
                env = {i["name"]:{k:v for k,v in i.items() if k!="name"} for i in items}
                return dict(id=result["id"],annotations=result["annotations"],env=env,bindings=items)
            return result
        api.cf = cf
        policy.execute(api,p.records.append)
        self.assertEqual(p.active["id"],api.next_version)
        both = cf(policy.VERSIONS+api.next_version)
        del both["bindings"]
        api.cf = lambda path: both
        api.verify_version(api.next_version,api.p,api.expected,p.sha)
        both["env"]["DB"]["id"]=str(uuid.uuid4())
        with self.assertRaisesRegex(ValueError,"conflicting D1"):
            api.verify_version(api.next_version,api.p,api.expected,p.sha)
        del both["env"]["DB"]["id"]
        both["env"]["TERRAIN"]["jurisdiction"]="default"
        with self.assertRaisesRegex(ValueError,"R2 jurisdiction"):
            api.verify_version(api.next_version,api.p,api.expected,p.sha)
        both.pop("annotations")
        with self.assertRaisesRegex(ValueError,"annotation"):
            api.verify_version(api.next_version,api.p,api.expected,p.sha)

    def test_acknowledged_but_unverified_routing_stays_locked(self):
        for fault in ("timeout","deployment","version","split"):
            with self.subTest(fault=fault):
                self.provider = p = Provider()
                self.addCleanup(p.db.sql.close)
                api = p.operator("test")
                posts = []
                old = p.active["id"]
                def cf(path,body=None,merge=False):
                    result = p.cf(path,body,merge)
                    if path.endswith("/deployments"):
                        if body:
                            posts.append(result["id"])
                        elif posts:
                            if fault == "timeout":
                                raise TimeoutError(TOKEN)
                            current = result["deployments"][0]
                            if fault == "deployment":
                                current["id"] = api.p["deployment"]
                            elif fault == "version":
                                current["versions"][0]["version_id"] = old
                            else:
                                current["versions"][0]["percentage"] = 60
                                current["versions"].append(dict(version_id=old,percentage=40))
                    return result
                api.cf = cf
                with self.assertRaises(release.Invariant):
                    policy.execute(api,p.records.append)
                self.assertEqual(posts,[p.deployment])
                last = p.records[-1]
                self.assertEqual(last["acknowledged_deployment"],p.deployment)
                self.assertNotIn(TOKEN,json.dumps(p.records))
                if fault == "timeout":
                    self.assertEqual(last["readback"],"unavailable")
                else:
                    self.assertEqual(last["observed_deployment"],
                                     api.p["deployment"] if fault=="deployment" else p.deployment)
                    if fault == "split":
                        self.assertEqual(last["observed_traffic"][1],dict(version_id=old,percentage=40))
                    else:
                        self.assertEqual(last["observed_version"],old if fault=="version" else p.active["id"])
                self.assertEqual(p.db.state()["phase"],"failed")
                self.assertFalse(p.db.query("SELECT * FROM owner_window"))

    def test_serving_version_required_and_script_controls_independent(self):
        p = self.provider
        api = p.operator("test")
        active = p.active["id"]
        for settings in (dict(logpush=True),dict(tail_consumers=[{}]),dict(observability=dict(enabled=True))):
            api.cf = lambda path: settings if path.endswith("/settings") else p.cf(path)
            with self.assertRaises(ValueError):
                api.target(active)
        for data in (dict(id=active),dict(p.active,id=str(uuid.uuid4()))):
            api.cf = lambda path: data if path==policy.VERSIONS+active else p.cf(path)
            with self.assertRaises(ValueError):
                api.target(active)
        api.cf = p.cf
        p.active["bindings"][3]["jurisdiction"]="default"
        with self.assertRaisesRegex(ValueError,"R2 jurisdiction"):
            api.target(active)

    def test_uncertain_ack_never_replayed(self):
        for response in (None, {}, {"id":str(uuid.uuid4()),"versions":[]}):
            with self.subTest(response=response):
                self.provider = p = Provider()
                self.addCleanup(p.db.sql.close)
                api = p.operator("test")
                posts = []
                def cf(path,body=None,merge=False):
                    result = p.cf(path,body,merge)
                    if path.endswith("/deployments") and body:
                        posts.append(result["id"])
                        if response is None:
                            raise TimeoutError
                        return response
                    return result
                api.cf = cf
                with self.assertRaisesRegex(ValueError,"ambiguous deployment"):
                    policy.execute(api,p.records.append)
                self.assertEqual(posts,[p.deployment])
                self.assertTrue(any(x.get("observed_version")==p.active["id"] for x in p.records))
                self.assertEqual(p.db.state()["phase"],"failed")
                self.assertFalse(p.db.query("SELECT * FROM owner_window"))

    def test_http_diagnostic_and_native_prompt(self):
        api = self.provider.operator("test")
        with patch.object(release,"request",return_value=(403,{},TOKEN.encode())),self.assertRaisesRegex(
                ValueError,"^read version HTTP 403$"):
            release.Cloud.cf(api,policy.LATEST)
        buffers = []
        def prompt(*args):
            self.assertTrue(args[-1] & 2)
            args[6].value = TOKEN
            buffers.append(args[6])
            return 0
        self.assertEqual(policy.native_secret("fixture",prompt),TOKEN)
        self.assertEqual(buffers[0].value,"")
        with self.assertRaises(ValueError):
            policy.native_secret("fixture",lambda *a:1223)

    def test_exact_lease_terrain_and_closure(self):
        p=self.provider
        for action in ("test","terrain"):
            seconds=policy.WINDOWS[action]
            api=p.operator(action)
            self.assertEqual(p.db.state()["phase"],"normal")
            policy.execute(api, p.records.append)
            self.assertEqual(api.p["flags"][policy.TERRAIN],"true" if action=="terrain" else "false")
            row,=p.db.query("SELECT expires-unixepoch() AS ttl FROM owner_access")
            self.assertIn(row["ttl"],(seconds,seconds-1))
            p.db.query("INSERT INTO states VALUES('abc','test',unixepoch()+5000)")
            p.db.query("INSERT INTO sessions VALUES('test',?,unixepoch()+5000,unixepoch()+3000)", "a"*64)
            self.assertEqual(policy.evidence(api)["authenticated"],1)
            p.db.query("UPDATE owner_window SET expires=unixepoch()")
            self.assertEqual(p.db.query("SELECT * FROM owner_access"),[])
            close = p.operator("close")
            policy.execute(close,p.records.append)
            self.assertFalse(p.db.query("SELECT 1 FROM owner_window"))
            close.empty_auth()
            self.assertNotIn(policy.GATE, policy.secret_names(p.active["bindings"]))
            self.assertNotIn(TOKEN, json.dumps(p.records))
            self.assertFalse(any(v=="true" for v in close.p["flags"].values()))

    def test_countdown_approval(self):
        for inputs in [["skip"],["IMMEDIATE",""],["IMMEDIATE","yes"]]:
            with patch("builtins.input",side_effect=inputs), self.assertRaises(ValueError):
                policy.choose_warning()
        with patch("builtins.input",return_value=""):
            self.assertEqual(policy.choose_warning(),300)
        with patch("builtins.input",side_effect=["IMMEDIATE","INTERRUPT USERS"]):
            self.assertEqual(policy.choose_warning(),0)

    def test_immediate_update(self):
        self.public_update(0)

    def test_public_update_migrates_under_fence_and_preserves_flags(self):
        self.public_update(300)

    def public_update(self,warning):
        self.provider=p=Provider(migration_count=13)
        self.addCleanup(p.db.sql.close)
        with self.assertRaises(ValueError):
            p.operator("update")
        next(x for x in p.active["bindings"] if x["name"]=="NCAM_ACCESS_MODE")["text"]="public"
        api=p.operator("update")
        p.db.query("""INSERT INTO ncpa_properties(id,world,name,kind,chunks,revision)
            VALUES('park','Caeldun','Park','public','[[-164,878]]',7)""")
        self.assertEqual([x["name"] for x in api.p["pending"]],["0014_public_names.sql"])
        self.assertEqual(api.desired["flags"],api.p["flags"])
        self.assertEqual(api.change["warning_seconds"],300)
        plan=dict(sha=p.sha,ci=42,change=api.change)
        def fingerprint():
            return release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        before=fingerprint()
        api.change["warning_seconds"]=warning
        self.assertEqual(before==fingerprint(),warning==300)
        with patch("builtins.input",side_effect=["UPDATE "+p.sha,fingerprint()]):
            self.assertEqual(policy.approve(plan),fingerprint())
        def wrangler(*args):
            self.assertEqual(p.db.state()["phase"],"active")
            if args[0]=="d1":
                p.db.sql.executescript(api.files[-1].read_text(encoding="utf8"))
                p.db.query("INSERT INTO d1_migrations(name) VALUES(?)",api.files[-1].name)
                return ""
            self.assertEqual(args[:2],("versions","upload"))
            self.assertIn("NCAM_ACCESS_MODE:public",args)
            p.latest=dict(p.active,id=str(uuid.uuid4()),annotations={"workers/message":policy.LABEL+p.sha})
            return "Worker Version ID: "+p.latest["id"]
        api.wrangler=wrangler
        policy.operate(api,p.records.append)
        self.assertEqual(p.db.query("""SELECT id,name,revision,x,z FROM ncpa_properties JOIN ncpa_chunks
            ON id=property_id"""), [dict(id="park",name="Park",revision=7,x=-164,z=878)])
        stage="five-minute warning" if warning else "immediate maintenance"
        self.assertEqual(next(x for x in p.records if x["stage"]==stage)["warning_seconds"],warning)
        self.assertIn("lock and fence",[x["stage"] for x in p.records])
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertEqual(p.db.state()["release"],p.active["id"])
        self.assertEqual(api.p["mode"],"public")

    def test_interrupted_owner_test(self):
        p=self.provider
        api=p.operator("test")
        with patch.object(policy, "supervise", side_effect=KeyboardInterrupt), \
                patch.object(policy,"Operator",side_effect=lambda *a:p.operator("close")):
            policy.operate(api,p.records.append)
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertEqual(p.db.state()["phase"], "normal")

    def test_owner_probes_retry_transients_only_with_original_grant(self):
        self.clock()
        p=self.provider
        api=p.operator("test")
        policy.execute(api,p.records.append)
        end=api.owner_expiry
        calls=[]
        outcomes=[(503,{},TOKEN.encode()),TimeoutError(TOKEN)]
        def probe(url):
            calls.append(url)
            if url.endswith("/terrain/admin") and outcomes:
                result=outcomes.pop(0)
                if isinstance(result,Exception):
                    raise result
                return result
            return p.request(url)
        def advance(delay):
            self.now+=delay
        with patch.object(release,"request",side_effect=probe),patch.object(policy.time,"sleep",side_effect=advance):
            api.final()
        self.assertEqual(len([u for u in calls if u.endswith("/terrain/admin")]),3)
        self.assertEqual(len([u for u in calls if u.endswith("/api/session")]),1)
        self.assertEqual(p.db.query("SELECT expires FROM owner_access"),[{"expires":end}])
        self.assertEqual(api.owner_remaining("fixture"),597)
        self.assertIn("GET /api/ncpa/terrain/admin attempt 1 expected HTTP 401 received HTTP 503",sys.stderr.getvalue())
        self.assertNotIn(TOKEN,sys.stderr.getvalue())

    def test_owner_denials_are_exact_and_sanitized(self):
        p=self.provider
        api=p.operator("terrain")
        policy.execute(api,p.records.append)
        for route in ("/api/session","/api/ncpa/terrain","/api/ncpa/terrain/admin",
                      "/api/ncpa/properties","/api/admin/users"):
            for status in (200,204,302,403,404,429):
                def unexpected(url):
                    if url==release.HOST+route:
                        return status,{"X-NCAM-Access-Mode":TOKEN},TOKEN.encode()
                    return p.request(url)
                with self.subTest(route=route,status=status),patch.object(release,"request",side_effect=unexpected), \
                        patch.object(policy.time,"sleep",side_effect=AssertionError), \
                        self.assertRaisesRegex(release.Invariant,route+f" .*received HTTP {status}"):
                    api.final()
        with patch.object(release,"request",return_value=(401,{"X-NCAM-Access-Mode":TOKEN},b"")), \
                self.assertRaisesRegex(release.Invariant,"access-mode marker"):
            api.verify_denials()
        self.assertNotIn(TOKEN,sys.stderr.getvalue())

    def test_expired_probe_still_automatically_closes(self):
        self.clock()
        p=self.provider
        api=p.operator("test")
        calls=[]
        def probe(url,*args,**kw):
            if url.endswith("/api/ncpa/properties") and p.db.query("SELECT 1 FROM owner_access"):
                calls.append(url)
                self.now=api.owner_expiry
            return p.request(url,*args,**kw)
        with patch.object(release,"request",side_effect=probe),patch.object(policy,"supervise",side_effect=AssertionError), \
                patch.object(policy,"Operator",side_effect=lambda *a:p.operator("close")), \
                self.assertRaisesRegex(policy.OwnerExpired,"properties .*HTTP 503.*expired"):
            policy.operate(api,p.records.append)
        self.assertEqual(len(calls),1)
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertFalse(p.db.query("SELECT 1 FROM owner_window"))

    def test_retry_rechecks_expiry_and_d1_drift(self):
        self.clock()
        p=self.provider
        api=p.operator("test")
        policy.execute(api,p.records.append)
        with patch.object(release,"request",return_value=(503,{},b"")) as probe, \
                patch.object(policy.time,"sleep",side_effect=lambda _:setattr(self,"now",api.owner_expiry)), \
                self.assertRaises(policy.OwnerExpired):
            api.verify_denials()
        self.assertEqual(probe.call_count,1)
        self.now-=100
        p.db.query("UPDATE owner_window SET expires=expires+1")
        with self.assertRaisesRegex(release.Invariant,"deadline changed"):
            api.final()
        p.db.query("UPDATE owner_window SET expires=expires-1")
        p.db.query("UPDATE maintenance SET revision=revision+1")
        with self.assertRaisesRegex(release.Invariant,"revision changed"):
            api.final()

    def test_owner_retry_budget_shared_and_closed_mismatch_fatal(self):
        p=self.provider
        api=p.operator("test")
        policy.execute(api,p.records.append)
        attempts={}
        def transient(url):
            attempts[url]=attempts.get(url,0)+1
            if attempts[url]==1:
                return 502,{},b""
            return p.request(url)
        with patch.object(release,"request",side_effect=transient),patch.object(policy.time,"sleep") as pause, \
                self.assertRaisesRegex(release.Invariant,"terrain/admin .*budget exhausted"):
            api.verify_denials()
        self.assertEqual(pause.call_count,2)
        close=p.operator("close")
        policy.execute(close,p.records.append)
        with patch.object(release,"request",return_value=(401,{},b"")) as probe, \
                self.assertRaisesRegex(release.Invariant,"expected HTTP 503 received HTTP 401"):
            close.verify_denials()
        self.assertEqual(probe.call_count,1)

    def test_failed_checks_lock_and_recover_closed_only(self):
        p=self.provider
        for failure in ("verifying","normal"):
            api=p.operator("test")
            p.fail=failure
            expected = ConnectionError if failure=="verifying" else release.Invariant
            with patch.object(policy.time,"sleep"), self.assertRaises(expected):
                policy.execute(api,p.records.append)
            self.assertEqual(p.db.state()["phase"],"failed")
            self.assertEqual(p.db.query("SELECT * FROM owner_access"),[])
            p.fail=None
            with self.assertRaises(ValueError):
                p.operator("launch")
            policy.execute(p.operator("close"),p.records.append)

    def test_stale_plan_and_shadow_version(self):
        p=self.provider
        api=p.operator("test")
        p.latest=dict(p.latest,id=str(uuid.uuid4()))
        with self.assertRaises(ValueError):
            p.operator("test")
        p.latest=p.active
        p.db.query("UPDATE maintenance SET revision=revision+1")
        with self.assertRaises(ValueError):
            policy.execute(api,p.records.append)
        self.assertEqual(p.db.state()["phase"],"normal")

    def restored89(self):
        p=self.provider
        p.db.query("UPDATE maintenance SET revision=89,release=?",policy.WORKER89)
        p.active["id"]=policy.WORKER89
        p.active["annotations"]["workers/message"]=policy.LABEL+policy.SOURCE89
        for item in p.active["bindings"]:
            if item["name"] in (policy.TERRAIN,"HERALD_INGEST_ENABLED"):
                item["text"]="true"
        p.active["bindings"].append(dict(name="HERALD_APPROVED_COLLECTOR_VERSION",type="plain_text",text="1.2.0"))
        p.latest=dict(id=str(uuid.uuid4()),bindings=p.active["bindings"]+[
            dict(name=k,type="secret_text") for k in policy.HERALD.values()])
        p.settings_latest=True
        return p

    def capture_fixture(self):
        query=self.provider.db.query
        query("INSERT INTO herald_collectors VALUES('c','fixture','hash','active','r',1,1,NULL,NULL)")
        query("""INSERT INTO herald_captures VALUES(?,'c','r','1.2.0',unixepoch()*1000,
              strftime('%Y-%m-%dT%H:%M:%SZ','now'),unixepoch(),'fixture',1,0,'[{}]')""",str(uuid.uuid4()))

    def test_private_owner_single_release_then_launch_from_capture(self):
        p=self.restored89()
        # The previous realignment has already restored latest == serving and
        # preserved both existing Herald bindings. New code has a different SHA.
        p.active=p.latest=dict(p.latest,id=policy.WORKER89,
            annotations={"workers/message":policy.LABEL+policy.SOURCE89})
        api=p.operator("owner")
        self.assertEqual(api.change["target"]["mode"],"private")
        self.assertEqual(api.change["replace"],[])
        self.assertEqual(api.change["remove"],[])
        self.assertEqual(api.change["seconds"],0)
        plan=dict(sha=p.sha,ci=456,change=api.change)
        digest=release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        with patch("builtins.input",side_effect=[digest]):
            self.assertEqual(policy.approve(plan),digest)
        def wrangler(*args):
            self.assertEqual(args[:3],("versions","upload","--keep-vars"))
            self.assertIn("NCAM_ACCESS_MODE:private",args)
            self.assertNotIn(TOKEN,str(args))
            items=[dict(x) for x in p.active["bindings"]]
            next(i for i in items if i["name"]=="NCAM_ACCESS_MODE")["text"]="private"
            p.latest=dict(id=str(uuid.uuid4()),bindings=items,annotations={"workers/message":policy.LABEL+p.sha})
            return "Worker Version ID: "+p.latest["id"]
        api.wrangler=wrangler
        with patch.object(policy,"supervise",side_effect=AssertionError("no temporary window")):
            policy.operate(api,p.records.append)
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertEqual(p.db.state()["release"],p.active["id"])
        self.assertEqual(api.p["mode"],"private")
        self.assertFalse(p.db.query("SELECT 1 FROM owner_window"))
        self.assertNotIn("five-minute warning",[x["stage"] for x in p.records])
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        with self.assertRaisesRegex(ValueError,"eligible"):
            p.operator("launch",enable=list(policy.HERALD))
        self.capture_fixture()
        launch=p.operator("launch",enable=list(policy.HERALD))
        self.assertEqual(launch.change["current"]["mode"],"private")
        self.assertEqual(launch.change["receipt"]["member_count"],1)
        policy.execute(launch,p.records.append)
        self.assertEqual(launch.p["mode"],"public")
        self.assertEqual(p.db.query("SELECT enabled FROM herald"),[dict(enabled=0)])

    def test_closed_realign_capture_auto_close_and_explicit_launch(self):
        p=self.restored89()
        with self.assertRaisesRegex(ValueError,"latest"):
            p.operator("configure",enable=["HERALD_READ_ENABLED"],replace=["HERALD_READ_SECRET"])
        api=p.operator("realign89")
        api.values["HERALD_SECRET"]=TOKEN[::-1]
        shadow=p.latest["id"]
        upload=str(uuid.uuid4())
        def wrangler(*args):
            self.assertEqual(args[:3],("versions","upload","--keep-vars"))
            self.assertIn("NCAM_ACCESS_MODE:closed",args)
            self.assertNotIn(TOKEN,str(args))
            p.latest=dict(p.active,id=upload,annotations={"workers/message":policy.LABEL+p.sha})
            return "Worker Version ID: "+upload
        api.wrangler=wrangler
        policy.execute(api,p.records.append)
        self.assertNotIn(p.active["id"],(policy.WORKER89,shadow,upload))
        self.assertEqual(p.db.state()["release"],p.latest["id"])
        self.assertEqual(p.active,p.latest)
        self.assertEqual(api.p["mode"],"closed")
        with self.assertRaises(ValueError):
            p.operator("launch",enable=list(policy.HERALD))
        window=p.operator("capture")
        def observe(*args):
            self.assertTrue(p.db.query("SELECT 1 FROM owner_access"))
            self.assertTrue(policy.staging(window.p))
            self.capture_fixture()
        with patch.object(policy,"Operator",side_effect=lambda *a:p.operator("close")), \
                patch.object(policy,"supervise",side_effect=observe):
            policy.operate(window,p.records.append)
        self.assertFalse(p.db.query("SELECT 1 FROM owner_window"))
        self.assertNotIn(policy.GATE, policy.secret_names(p.active["bindings"]))
        with self.assertRaises(ValueError):
            p.operator("launch",enable=["HERALD_READ_ENABLED"])
        with self.assertRaisesRegex(ValueError,"both service gates"):
            p.operator("launch")
        launch=p.operator("launch",enable=list(policy.HERALD))
        self.assertTrue(policy.staging(launch.p))
        self.assertEqual(launch.change["receipt"]["member_count"],1)
        plan=dict(sha=p.sha,ci=456,change=launch.change)
        accept="ACCEPT "+launch.change["receipt"]["capture_id"]
        for answers in (["ACCEPT fixture"],[accept,"NO"],[accept,"RECONCILE","NO"]):
            with patch("builtins.input",side_effect=answers), self.assertRaises(ValueError):
                policy.approve(plan)
        digest=release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        approval=[accept,"RECONCILE","APPROVED PUBLIC LAUNCH "+p.sha,"HERALD",digest]
        with patch("builtins.input",side_effect=approval):
            self.assertEqual(policy.approve(plan),digest)
        policy.execute(launch,p.records.append)
        self.assertEqual(launch.p["mode"],"public")
        self.assertEqual(set(launch.p["flags"].values()),{"true"})
        self.assertEqual(p.db.query("SELECT enabled FROM herald"),[dict(enabled=0)])
        self.assertNotIn(TOKEN,json.dumps(p.records))

    def test_shadow_and_maintenance_drift_stop_before_claim(self):
        p=self.restored89()
        api=p.operator("realign89")
        p.latest["id"]=str(uuid.uuid4())
        with self.assertRaisesRegex(ValueError,"version changed"):
            policy.execute(api,p.records.append)
        self.assertEqual(p.db.state()["revision"],89)
        p.db.query("UPDATE maintenance SET revision=90")
        with self.assertRaises(ValueError):
            p.operator("realign89")
        p.db.query("UPDATE maintenance SET revision=89")
        p.latest["bindings"].pop()
        with self.assertRaises(ValueError):
            p.operator("realign89")

    def test_capture_eligibility_rechecked_before_enabling(self):
        p=self.provider
        self.capture_fixture()
        opts=dict(enable=["HERALD_SCHEDULER_ENABLED"],replace=["HERALD_SECRET"])
        api=p.operator("configure",**opts)
        p.db.query("UPDATE herald_collectors SET revision='rotated'")
        with self.assertRaisesRegex(ValueError,"eligible"):
            policy.execute(api,p.records.append)
        p.db.query("UPDATE herald_collectors SET revision='r'")
        p.db.query("UPDATE herald_captures SET collected=0")
        with self.assertRaisesRegex(ValueError,"eligible"):
            p.operator("configure",**opts)
        self.assertEqual(p.db.state()["revision"],1)

    def test_secret_and_flag_allowlist(self):
        self.capture_fixture()
        p=self.provider
        for options in (dict(enable=["NCAM_OPEN"]),dict(remove=["IDENTITY_HMAC_SECRET"]),
                        dict(replace=["OWNER_DISCORD_ID"]),dict(enable=["HERALD_READ_ENABLED"]),
                        dict(enable=[policy.TERRAIN],disable=[policy.TERRAIN])):
            with self.assertRaises(ValueError):
                p.operator("configure",**options)
        api=p.operator("configure",enable=["HERALD_READ_ENABLED"],replace=["HERALD_READ_SECRET"])
        policy.execute(api,p.records.append)
        self.assertIn("HERALD_READ_SECRET",api.expected)
        api=p.operator("configure",disable=["HERALD_READ_ENABLED"],remove=["HERALD_READ_SECRET"])
        policy.execute(api,p.records.append)
        self.assertNotIn("HERALD_READ_SECRET",api.expected)
        self.assertNotIn(TOKEN,json.dumps(p.records))

    def test_launch_requires_separate_approval_and_closed_source(self):
        p=self.provider
        api=p.operator("launch")
        with patch("builtins.input",return_value="yes"),self.assertRaises(ValueError):
            policy.approve(dict(change=api.change,sha=p.sha))
        policy.execute(api,p.records.append)
        with self.assertRaises(ValueError):
            p.operator("test")
        policy.execute(p.operator("close"),p.records.append)

    def test_no_secret_in_arguments_and_masking_required(self):
        with patch.object(sys.stdin,"isatty",return_value=False), self.assertRaises(ValueError):
            policy.masked("fixture")
        api=self.provider.operator("test")
        for raw in ("", "a"*64, "abc"):
            with self.assertRaises(ValueError):
                policy.patch_body(api.change,{policy.GATE:raw},api.sha)
        self.assertNotIn(TOKEN,json.dumps(api.change))

    def test_existing_ten_migration_install(self):
        self.install_baseline(False)

    def test_five_secret_closed_install(self):
        self.install_baseline(True)

    def install_baseline(self, legacy):
        self.provider = p = Provider(migration_count=10)
        self.addCleanup(p.db.sql.close)
        db=p.db
        self.assertEqual(db.state()["phase"],"normal")
        self.assertEqual(len(db.query("SELECT name FROM d1_migrations")),10)
        self.assertFalse(db.query("SELECT 1 FROM sqlite_master WHERE name='owner_window'"))
        # The production predecessor has neither a policy annotation nor the new health header.
        p.active["annotations"]={}
        if legacy:
            p.active["bindings"].append(dict(name=policy.GATE,type="secret_text"))
            self.assertEqual(len(policy.secret_names(p.active["bindings"])),5)
        with self.assertRaises(ValueError):
            p.operator("test")
        api=p.operator("install")
        self.assertEqual(api.p["pending"][0]["name"],"0011_owner_window.sql")
        self.assertEqual(api.p["mode"],"closed")
        self.assertEqual(set(api.p["flags"].values()), {"false"})
        self.assertEqual((api.p["bucket"],api.p["r2_jurisdiction"]),("ncam-terrain","eu"))
        self.assertEqual(policy.GATE in api.expected,legacy)
        self.assertFalse(api.change["replace"] or api.change["remove"])
        self.assertEqual(len(api.p["pending"]),1)
        def wrangler(*args):
            self.assertEqual(db.state()["phase"],"active")
            if args[0]=="d1":
                db.sql.executescript(api.files[-1].read_text(encoding="utf8"))
                db.query("INSERT INTO d1_migrations(name) VALUES(?)",api.files[-1].name)
                return ""
            self.assertEqual(args,("deploy","--keep-vars","--message",policy.LABEL+p.sha))
            p.active=p.latest=dict(p.latest,id=str(uuid.uuid4()),annotations={"workers/message":policy.LABEL+p.sha})
            p.deployment=str(uuid.uuid4())
            return "Current Version ID: "+p.active["id"]
        api.wrangler=wrangler
        policy.execute(api,p.records.append)
        self.assertEqual(db.state()["phase"],"normal")
        self.assertEqual(api.p["mode"],"closed")
        self.assertFalse(db.query("SELECT * FROM owner_window"))
        self.assertEqual(len(db.query("SELECT name FROM d1_migrations")),11)
        self.assertEqual(policy.GATE in policy.secret_names(p.active["bindings"]),legacy)
        policy.execute(p.operator("test"),p.records.append)
        self.assertTrue(db.query("SELECT 1 FROM owner_access"))
        policy.execute(p.operator("close"),p.records.append)
        self.assertFalse(db.query("SELECT * FROM owner_window"))

    def test_existing_encrypted_gate_replaced_then_removed_automatically(self):
        p=self.provider
        original=policy.secret_names(p.active["bindings"])
        for action in ("test","terrain"):
            p.active["bindings"].append(dict(name=policy.GATE,type="secret_text"))
            api=p.operator(action)
            self.assertEqual(api.change["replace"],[policy.GATE])
            with self.assertRaises(ValueError):
                policy.patch_body(api.change,{},api.sha)
            seen=[]
            def check_patch(path,body=None,merge=False):
                if merge:
                    value=body["env"][policy.GATE]
                    self.assertEqual(value,dict(type="secret_text",text=TOKEN) if not seen else None)
                    seen.append(True)
                return p.cf(path,body,merge)
            api.cf=check_patch
            def closer(*args):
                close=p.operator("close")
                close.cf=check_patch
                return close
            def simulate(*args):
                self.assertTrue(p.db.query("SELECT 1 FROM owner_access"))
                p.db.query("INSERT INTO states VALUES('abc','test',unixepoch()+5000)")
                p.db.query("INSERT INTO sessions VALUES('test',?,unixepoch()+5000,unixepoch()+3000)", "a"*64)
            with patch.object(policy,"supervise",side_effect=simulate), patch.object(policy,"Operator",side_effect=closer):
                policy.operate(api,p.records.append)
            self.assertEqual(len(seen),2)
            self.assertEqual(policy.secret_names(p.active["bindings"]),original)
            self.assertEqual(p.request("/api/session")[1]["X-NCAM-Access-Mode"],"closed")
            self.assertFalse(p.db.query("SELECT * FROM owner_window"))
            api.empty_auth()
            self.assertNotIn(TOKEN,json.dumps(p.records))

    def test_existing_gate_blocks_unrelated_operations_and_wrong_binding_type(self):
        p=self.provider
        gate=dict(name=policy.GATE,type="secret_text")
        p.active["bindings"].append(gate)
        for action in ("launch","configure","install"):
            with self.assertRaises(ValueError):
                p.operator(action,enable=[policy.TERRAIN] if action=="configure" else [])
        gate["type"]="plain_text"
        for action in ("launch","test","terrain"):
            with self.assertRaises(ValueError):
                p.operator(action)
        self.assertEqual(p.db.state()["phase"],"normal")

    def test_staged_candidate_drift_never_receives_traffic(self):
        p=self.provider
        api=p.operator("test")
        def corrupt(path,*args,**kw):
            value=p.cf(path,*args,**kw)
            if kw.get("merge"):
                value["bindings"]=[i for i in value["bindings"] if i["name"]!=policy.GATE]
            return value
        api.cf=corrupt
        with self.assertRaisesRegex(ValueError,"encrypted binding"):
            policy.execute(api,p.records.append)
        self.assertEqual(p.db.state()["phase"],"failed")
        self.assertEqual(p.active["id"],p.db.version)
        self.assertFalse(api.values)

    def test_active_session_and_gate_do_not_revive_on_reopen(self):
        p=self.provider
        api=p.operator("test")
        policy.execute(api,p.records.append)
        p.db.query("UPDATE owner_window SET expires=unixepoch()")
        p.db.query("UPDATE maintenance SET epoch=epoch+1")
        self.assertFalse(p.db.query("SELECT 1 FROM owner_access"))
        self.assertEqual(p.request("/api/session")[1]["X-NCAM-Access-Mode"],"closed")

    def clock(self):
        self.now=2000000000
        self.provider.db.sql.create_function("unixepoch",0,lambda:self.now)

    def fresh_close(self):
        p=self.provider
        close=p.operator("close")
        plan=dict(change=close.change,sha=p.sha,ci=1)
        with patch("builtins.input",return_value="stale"),self.assertRaises(ValueError):
            policy.approve(plan)
        digest=release.digest(json.dumps(plan,sort_keys=True,indent=2).encode())
        with patch("builtins.input",return_value=digest):
            self.assertEqual(policy.approve(plan),digest)
        policy.execute(close,p.records.append)
        close.empty_auth()
        self.assertFalse(p.db.query("SELECT 1 FROM owner_window"))
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertEqual(p.db.state()["phase"],"normal")
        self.assertEqual(p.request("/api/session")[1]["X-NCAM-Access-Mode"],"closed")

    def test_interruption_then_offline_until_expiry_and_fresh_close(self):
        self.clock()
        p=self.provider
        end=self.now+600
        def interrupt(*args):
            self.now=end-1
            raise KeyboardInterrupt
        with patch.object(policy,"supervise",side_effect=interrupt), \
                patch.object(policy,"Operator",side_effect=ConnectionError),self.assertRaises(ConnectionError):
            policy.operate(p.operator("test"),p.records.append)
        self.assertEqual(p.db.query("SELECT expires FROM owner_access"),[{"expires":end}])
        self.now=end
        self.assertFalse(p.db.query("SELECT 1 FROM owner_access"))
        self.assertIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.now+=3600
        self.assertEqual(p.request("/api/session")[0],503)
        self.fresh_close()

    def test_patch_failure_latches_before_deadline_and_retry_does_not_extend(self):
        self.clock()
        p=self.provider
        end=self.now+600
        policy.execute(p.operator("test"),p.records.append)
        self.now+=5
        close=p.operator("close")
        def fail_patch(path,*args,**kwargs):
            if kwargs.get("merge"):
                raise ConnectionError
            return p.cf(path,*args,**kwargs)
        close.cf=fail_patch
        with self.assertRaises(ConnectionError):
            policy.execute(close,p.records.append)
        self.assertEqual(p.db.state()["phase"],"failed")
        self.assertFalse(p.db.query("SELECT 1 FROM owner_access"))
        self.assertEqual(p.db.query("SELECT expires FROM owner_window"),[{"expires":end}])
        with self.assertRaises(ValueError):
            p.operator("test")
        with self.assertRaises(ValueError):
            policy.execute(close,p.records.append)
        self.now=end+1
        self.assertFalse(p.db.query("SELECT 1 FROM owner_access"))
        self.fresh_close()

    def test_close_recovery_after_closed_deploy_and_failed_probes(self):
        self.clock()
        p=self.provider
        end=self.now+1800
        policy.execute(p.operator("terrain"),p.records.append)
        p.fail="verifying"
        with self.assertRaises(ConnectionError):
            policy.execute(p.operator("close"),p.records.append)
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertEqual(p.db.state()["phase"],"failed")
        self.assertFalse(p.db.query("SELECT 1 FROM owner_access"))
        self.assertEqual(p.db.query("SELECT expires FROM owner_window"),[{"expires":end}])
        p.fail=None
        self.fresh_close()
        p.db.query("UPDATE maintenance SET phase='failed'")
        with self.assertRaises(ValueError):
            p.operator("close")


class WranglerTest(unittest.TestCase):
    def setUp(self):
        tmp=self.enterContext(tempfile.TemporaryDirectory(prefix="NCAM Windows #42 "))
        self.cwd=Path(tmp)/"worker"
        self.cwd.mkdir()
        (self.cwd/"wrangler.example.toml").write_bytes((api_dir/"wrangler.example.toml").read_bytes())
        db=Fixture()
        self.addCleanup(db.sql.close)
        self.api=release.Cloud(db.p,self.cwd)

    def test_pinned_npx_is_offline_and_never_receives_tokens(self):
        cache=self.cwd.parent/"npm-cache"
        modules=cache/"_npx"/hashlib.sha512(b"wrangler@4.177.0").hexdigest()[:16]/"node_modules"
        entry=modules/"wrangler"/"bin"/"wrangler.js"
        entry.parent.mkdir(parents=True)
        entry.touch()
        manifest=entry.parent.parent/"package.json"
        manifest.write_text(json.dumps(dict(name="wrangler",version="4.177.0")))
        which={"npx.cmd":"npx.cmd","node.exe":"node.exe"}.get
        with patch.dict(os.environ,npm_config_cache=str(cache)), \
                patch.dict(release.credentials,NCAM_DB_TOKEN="fake-db",NCAM_DEPLOY_TOKEN="fake-worker"), \
                patch.object(release.shutil,"which",side_effect=which), \
                patch.object(subprocess,"run") as run:
            run.side_effect=[subprocess.CompletedProcess([],0,stdout=data) for data in
                             (b"4.177.0\r\n",b"ok",b"ok")]
            self.assertEqual(self.api.wrangler("--version"),"4.177.0")
            self.api.wrangler("d1","migrations","apply","ncam-db","--remote")
            with patch.object(self.api,"check_ingress"):
                self.api.wrangler("deploy","--keep-vars","--message","NCAM policy v1 fixture")
            probe,migrate,deploy=run.call_args_list
            self.assertEqual(probe.args[0],["node.exe",str(entry),"--version"])
            self.assertNotIn("CLOUDFLARE_API_TOKEN",probe.kwargs["env"])
            for call,key in [(migrate,"fake-db"),(deploy,"fake-worker")]:
                self.assertEqual(call.args[0][:2],["node.exe",str(entry)])
                self.assertEqual(call.kwargs["env"]["CLOUDFLARE_API_TOKEN"],key)
                self.assertNotIn(key,str(call.args))
            manifest.write_text(json.dumps(dict(name="wrangler",version="4.177.1")))
            with self.assertRaises(ValueError):
                release.wrangler_command()

    def test_wrong_version_and_missing_command_fail_before_credentials(self):
        with patch.object(release.shutil,"which",return_value=None),self.assertRaises(ValueError):
            self.api.wrangler("--version")
        with patch.object(release.shutil,"which",return_value="wrangler"),patch.object(subprocess,"run") as run:
            run.return_value.stdout=b"4.177.0-beta.1"
            with self.assertRaises(ValueError):
                self.api.wrangler("--version")
            self.assertNotIn("CLOUDFLARE_API_TOKEN",run.call_args.kwargs["env"])

    @unittest.skipUnless(os.name=="nt" and os.environ.get("NCAM_CACHED_WRANGLER")=="1",
                         "Requires Windows runner with explicitly primed npm cache")
    def test_real_windows_cached_npx(self):
        which=release.shutil.which
        with patch.object(release.shutil,"which",side_effect=lambda name:None if name=="wrangler" else which(name)):
            self.assertEqual(self.api.wrangler("--version"),"4.177.0")
            self.assertEqual(Path(self.api._wrangler[1]).name,"wrangler.js")

"""Offline Windows/Linux rehearsals. No credentials, real accounts or HTTP."""
import contextlib
import io
import json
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
    def __init__(self):
        self.db = Fixture()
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
        api.check_bucket = lambda: None
        api.discover(action, **opts)
        api.values = {k:TOKEN for k in api.change["replace"]}
        return api

    def request(self, url, *args, **kw):
        if url.endswith("/health"):
            return 200, {"X-NCAM-Policy":"1","X-NCAM-Version":self.active["id"]}, b'{"ok":true}'
        mode = next(i["text"] for i in self.active["bindings"] if i["name"]=="NCAM_ACCESS_MODE")
        if mode=="owner_only" and not self.db.query("SELECT 1 FROM owner_access"):
            mode="closed"
        if self.fail == self.db.state()["phase"] and self.active["id"] != self.db.version:
            raise ConnectionError
        return (503 if mode=="closed" or "body" in kw else 401), {"X-NCAM-Access-Mode":mode}, b""

    def cf(self, path, body=None, merge=False):
        if path.startswith("/d1/"):
            return dict(name="ncam-db",uuid=self.db.p["database"])
        if path.endswith("/settings"):
            return dict(bindings=self.active["bindings"])
        if path.endswith("/subdomain"):
            return dict(enabled=True,previews_enabled=False)
        if path==policy.LATEST:
            return self.latest
        if path==policy.LATEST+"?deploy=false":
            assert merge and self.db.state()["phase"]=="active"
            items = {x["name"]:x for x in self.active["bindings"]}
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
                return dict(id=self.deployment)
            return dict(deployments=[dict(id=self.deployment, versions=[dict(
                version_id=self.active["id"],percentage=100)])])
        raise AssertionError(path)


class PolicyTest(unittest.TestCase):
    def setUp(self):
        self.provider = p = Provider()
        self.addCleanup(p.db.sql.close)
        self.enterContext(patch.object(release,"request",side_effect=p.request))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(contextlib.redirect_stderr(io.StringIO()))
        real = release.run
        self.enterContext(patch.object(release,"run",side_effect=lambda a,s:real(a,s,p.db.advance)))

    def test_exact_lease_terrain_and_closure(self):
        p=self.provider
        for action,seconds in policy.WINDOWS.items():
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

    def test_interrupted_owner_test(self):
        p=self.provider
        api=p.operator("test")
        with patch.object(policy, "supervise", side_effect=KeyboardInterrupt), \
                patch.object(policy,"Operator",side_effect=lambda *a:p.operator("close")):
            policy.operate(api,p.records.append)
        self.assertNotIn(policy.GATE,policy.secret_names(p.active["bindings"]))
        self.assertEqual(p.db.state()["phase"], "normal")

    def test_failed_checks_lock_and_recover_closed_only(self):
        p=self.provider
        for failure in ("verifying","normal"):
            api=p.operator("test")
            p.fail=failure
            with self.assertRaises(ConnectionError):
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

    def test_secret_and_flag_allowlist(self):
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
        p=self.provider
        db=p.db
        db.sql.executescript("""DROP VIEW owner_access; DROP TRIGGER owner_session_cap;
            DROP TRIGGER owner_state_cap; DROP TRIGGER owner_window_start;
            DROP TABLE owner_window; DELETE FROM d1_migrations WHERE id=11;""")
        with self.assertRaises(ValueError):
            p.operator("test")
        api=p.operator("install")
        self.assertEqual(api.p["pending"][0]["name"],"0011_owner_window.sql")
        def wrangler(*args):
            self.assertEqual(db.state()["phase"],"active")
            if args[0]=="d1":
                db.sql.executescript(api.files[-1].read_text(encoding="utf8"))
                db.query("INSERT INTO d1_migrations(name) VALUES(?)",api.files[-1].name)
                return ""
            self.assertEqual(args,("deploy","--keep-vars","--message",policy.LABEL+p.sha))
            p.active=p.latest=dict(p.latest,id=str(uuid.uuid4()))
            p.deployment=str(uuid.uuid4())
            return "Current Version ID: "+p.active["id"]
        api.wrangler=wrangler
        policy.execute(api,p.records.append)
        self.assertEqual(db.state()["phase"],"normal")
        self.assertEqual(api.p["mode"],"closed")

    def test_staged_candidate_drift_never_receives_traffic(self):
        p=self.provider
        api=p.operator("test")
        def corrupt(path,*args,**kw):
            value=p.cf(path,*args,**kw)
            if kw.get("merge"):
                value["bindings"]=[i for i in value["bindings"] if i["name"]!=policy.GATE]
            return value
        api.cf=corrupt
        with self.assertRaises(KeyError):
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

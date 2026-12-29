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
        self.provider = p = Provider()
        self.addCleanup(p.db.sql.close)
        self.enterContext(patch.object(release,"request",side_effect=lambda *a,**kw:self.provider.request(*a,**kw)))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(contextlib.redirect_stderr(io.StringIO()))
        real = release.run
        self.enterContext(patch.object(release,"run",side_effect=lambda a,s:real(a,s,self.provider.db.advance)))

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

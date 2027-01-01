"""Reviewed policy changes on top of release.py. No operator endpoint in the Worker."""
import argparse
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
import warnings

import release as r
from release import require

VERSIONS = "/workers/workers/ncam-api/versions/"
LATEST = VERSIONS + "latest"
BASE = "96e77b5e2a5b1d23e5af07791cebd9e994b598c9"
ACTIVE = "04ef3651-5564-456c-9bb2-22f93ad78bef"
DEPLOYMENT = "6100dff1-934b-4076-9909-37dfc65ded7c"
PREFIX = "04f4c453"
FAILED_JOB = "e0506068-92b6-4f66-a030-91b1ffe7d998"
GATE = "OWNER_TEST_SECRET"
HERALD = {"HERALD_READ_ENABLED": "HERALD_READ_SECRET", "HERALD_SCHEDULER_ENABLED": "HERALD_SECRET"}
OPTIONAL = set(HERALD.values()) | {GATE}
SOURCE89 = "08069cac4c4e2683ecbde20ddbcdaac296e02fd1"
WORKER89 = "7e406ab8-d605-46cf-9a50-b5c162356797"
WINDOWS = {"test": 600, "terrain": 1800, "capture": 600}
ACTIONS = ("update", "owner", "realign89", "capture", "recover70", "recover", "install", "test", "terrain", "close", "configure", "launch")
TERRAIN = "NCPE_TERRAIN_ENABLED"
LABEL = "NCAM policy v1 "


def identifier(value, context):
    require(isinstance(value,str) and re.fullmatch("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",value),
            context + " missing or invalid UUID")
    return value


def single_version(deployment):
    versions = deployment.get("versions")
    require(isinstance(versions,list) and len(versions)==1 and versions[0].get("percentage")==100,
            "expected one version with 100% traffic")
    return identifier(versions[0].get("version_id"),"deployment version")


def normalized(items):
    output = []
    for item in items:
        entry = dict(item)
        if entry.get("type") == "d1" and "database_id" in entry:
            database = entry.pop("database_id")
            require(entry.get("id",database)==database, "conflicting D1 identifiers")
            entry["id"] = database
        output.append(entry)
    return output


def secret_names(items):
    return sorted(b["name"] for b in items if b["type"] == "secret_text")


def public_vars(plan):
    values = dict(plan["flags"], NCAM_ACCESS_MODE=plan["mode"])
    if plan["collector"]:
        values["HERALD_APPROVED_COLLECTOR_VERSION"] = plan["collector"]
    return values


def staging(plan):
    return (plan["collector"]=="1.2.0" and plan["bucket"]=="ncam-terrain" and
            plan["r2_jurisdiction"]=="eu" and plan["flags"]=={
                TERRAIN:"true","HERALD_INGEST_ENABLED":"true",**dict.fromkeys(HERALD,"false")})


def changes(current, names, action, enable=(), disable=(), replace=(), remove=(), *, failed_close=False):
    r.validate(current)
    require(action in ACTIONS)
    enable, disable, put, drop = map(set, (enable, disable, replace, remove))
    paired = action=="launch" and enable==set(HERALD) and not (disable or put or drop)
    require(action == "configure" or paired or not (enable or disable or put or drop))
    require(not (enable & disable or put & drop) and (enable | disable) <= r.FLAGS)
    require((put | drop) <= set(HERALD.values()) and drop <= set(names))
    target = dict(current, flags=current["flags"].copy(), pending=[])
    if action=="update":
        require(current["mode"]=="public" and current["bucket"]=="ncam-terrain" and
                current["r2_jurisdiction"]=="eu" and GATE not in names and
                set(SECRETS17)<=set(names)<=set(SECRETS17+list(HERALD.values())),
                "update requires existing public access without a gate")
    elif action == "recover":
        require(current["mode"]=="closed" and current["version"]==ACTIVE and
                current["deployment"]==DEPLOYMENT and current["revision"]==13 and
                current["bucket"]=="ncam-terrain" and current["r2_jurisdiction"]=="eu" and
                not current["collector"] and all(v=="false" for v in current["flags"].values())
                and set(names)=={GATE,"OWNER_DISCORD_ID","IDENTITY_HMAC_SECRET",
                                 "PRIVACY_CONTACT_EMAIL","DISCORD_CLIENT_SECRET"},
                "recovery requires the approved closed five-secret baseline")
        drop.add(GATE)
    elif action in ("close","recover70"):
        require(current["mode"] != "closed" or failed_close)
        target["mode"] = "closed"
        if GATE in names:
            drop.add(GATE)
        # A terrain rehearsal starts disabled and always returns to disabled.
        if current["mode"] == "owner_only" and not staging(current):
            target["flags"][TERRAIN] = "false"
    else:
        require(current["mode"] == "closed" or
                (current["mode"]=="private" and action in ("install","launch")))
        if GATE in names and action not in WINDOWS:
            # Only the closed ten-migration predecessor may carry its dormant
            # encrypted gate through install. Never inherit it into a window.
            require(action == "install" and len(current["pending"]) == 1 and
                    current["pending"][0]["name"] == "0011_owner_window.sql" and
                    set(names) == {GATE, "DISCORD_CLIENT_SECRET", "OWNER_DISCORD_ID",
                                   "IDENTITY_HMAC_SECRET", "PRIVACY_CONTACT_EMAIL"} and
                    not current["collector"] and all(v == "false" for v in current["flags"].values()))
        if action in ("realign89","capture","owner") or paired:
            require(staging(current) and GATE not in names, "expected closed terrain and ingestion only")
            if action=="realign89":
                require(current["version"]==WORKER89 and current["revision"]==89 and
                        set(SECRETS17)<=set(names)<=set(SECRETS17+list(HERALD.values())),
                        "expected restored revision 89")
                put.update(HERALD.values())
            else:
                require(set(names)==set(SECRETS17+list(HERALD.values())), "expected both Herald bindings")
        if action == "owner":
            target["mode"] = "private"
        elif action in WINDOWS:
            require(action=="capture" or all(v == "false" for v in current["flags"].values()))
            target["mode"] = "owner_only"
            put.add(GATE)
            if action == "terrain":
                target["flags"][TERRAIN] = "true"
        elif action == "launch":
            if staging(current):
                require(paired, "staged Herald public launch requires both service gates")
            target["mode"] = "public"
            if paired:
                target["flags"].update(dict.fromkeys(HERALD,"true"))
        elif action == "configure":
            for key in enable | disable:
                target["flags"][key] = "true" if key in enable else "false"
            if any(k.startswith("HERALD_") for k in enable):
                target["collector"] = "1.2.0"
            require(target != current or put or drop)
    available = (set(names) | put) - drop
    for flag, key in HERALD.items():
        require(target["flags"][flag] == "false" or key in available)
    require(not current["pending"] or action in ("install","update"))
    r.validate(target)
    return dict(action=action, current=current, target=target, secrets_before=sorted(names),
                replace=sorted(put), remove=sorted(drop), seconds=WINDOWS.get(action, 0))


def patch_body(change, values, sha):
    require(set(change["replace"]) == set(values))
    require(len(set(values.values())) == len(values))
    before = public_vars(change["current"])
    env = {k:dict(type="plain_text", text=v) for k,v in public_vars(change["target"]).items()
           if before.get(k) != v}
    for key, value in values.items():
        require(key in OPTIONAL and re.fullmatch("[0-9a-f]{64}", value) and
                not re.fullmatch(r"(.+)\1+", value))
        env[key] = dict(type="secret_text", text=value)
    for key in change["remove"]:
        require(key in OPTIONAL and key not in env)
        env[key] = None
    return {"annotations":{"workers/message": LABEL + sha}, "env":env}


class OwnerExpired(r.Invariant):
    """The original D1 deadline elapsed. Never renew the window here."""


class Operator(r.Cloud):
    transition = True

    def discover(self, action, **options):
        deployment = self.cf(self.worker + "/deployments")["deployments"][0]
        active = single_version(deployment)
        items = self.binding_sets(self.version(active))[0]
        b = {i["name"]: i for i in items}
        row, = self.query("SELECT revision,phase,release,job FROM maintenance_status")
        self.recovery = None
        self.failed_close = action in ("close","recover","recover70") and row["phase"] == "failed"
        require(self.failed_close or (row["phase"] in ("normal","scheduled") and
                                     not row["job"] and row["release"] == active))
        # A failed close can already be serving closed code. Only recover
        # that case when the prior owner window still belongs to the D1 pin.
        if action == "close" and self.failed_close and b["NCAM_ACCESS_MODE"]["text"] == "closed":
            require(self.query("SELECT 1 FROM owner_window WHERE version=?", row["release"]))
        applied = self.query("SELECT name FROM d1_migrations ORDER BY id")
        pending = [{"name":f.name,"sha256":r.digest(f.read_bytes())} for f in self.files[len(applied):]]
        require(not pending or [f["name"] for f in pending] ==
                (["0014_public_names.sql"] if action=="update" else ["0011_owner_window.sql"]))
        self.p.update(environment="production", operation="deploy", revision=row["revision"],
                      version=active, deployment=deployment["id"],
                      mode=b["NCAM_ACCESS_MODE"]["text"], flags={k:b[k]["text"] for k in r.FLAGS},
                      collector=b.get("HERALD_APPROVED_COLLECTOR_VERSION",{}).get("text",""), pending=pending)
        self.change = changes(self.p, secret_names(items), action, failed_close=self.failed_close, **options)
        if action == "install" and GATE in self.change["secrets_before"]:
            require(row["phase"] == "normal" and self.p["bucket"] == "ncam-terrain"
                    and self.p["r2_jurisdiction"] == "eu")
        if action=="update":
            self.change["warning_seconds"] = 300
        self.change["initial_phase"] = row["phase"]
        self.change["initial_release"] = row["release"]
        self.desired = self.change["target"]
        self.closing = action in ("close","recover","recover70")
        self.expected = self.change["secrets_before"]
        self.client = b["DISCORD_CLIENT_ID"]["text"]
        self.next_id = None
        self.ledger(pending)
        require(self.target(self.p["version"]) == self.p["deployment"])
        if action in ("realign89","capture","owner"):
            require(row["phase"]=="normal","expected normal maintenance")
            self.staging_idle()
        if action=="realign89":
            self.change["shadow"] = self.shadow89()
            self.health(WORKER89)
        elif action == "recover70":
            require(isinstance(self,TerrainClosure) and self.failed_close,"expected failed terrain closure")
            self.recovery = self.change["incident"] = self.check_recovery()
            self.health(WORKER70)
        elif action == "recover":
            self.recovery = self.change["incident"] = self.check_recovery()
            self.health(ACTIVE)
        elif action=="update":
            require(row["phase"]=="normal" and not self.query("SELECT 1 FROM owner_window"))
            self.rollout_guard()
            self.health(active)
        elif action == "owner":
            # New source SHA is intentionally different from the serving build.
            # Only upload from this clean, CI-approved archive; never inherit a
            # shadow version's potentially different secrets.
            require(self.version("latest")["id"]==active,"latest is not the active version")
            self.empty_auth()
            self.health(active)
        elif action != "install":
            self.source()
            self.health(self.p["version"])
        if any(self.desired["flags"][k]=="true" and
               (action=="launch" or self.p["flags"][k]=="false") for k in HERALD):
            self.change["receipt"] = self.receipt()
        return self.change

    def staging_idle(self):
        require(not self.query("SELECT 1 FROM owner_window") and
                self.query("SELECT 1 FROM herald WHERE id=1 AND enabled=0"),
                "expected no owner window and reconciliation disabled")

    def receipt(self):
        # Match collectors.mjs latestEligible, never retrieve roster or credentials.
        self.staging_idle()
        rows = self.query("""SELECT h.capture_id,h.collected_at,h.member_count,h.online_count
            FROM herald_captures h JOIN herald_collectors c ON c.id=h.collector_id
            WHERE h.collected=(SELECT max(collected) FROM herald_captures)
            AND h.roster IS NOT NULL AND h.version=? AND h.collected BETWEEN
            (unixepoch()-86400)*1000 AND (unixepoch()+300)*1000
            AND c.status='active' AND c.revision=h.credential_revision""",self.desired["collector"])
        require(len(rows)==1,"no current eligible Herald capture, keep services off")
        return rows[0]

    def shadow89(self):
        self.staging_idle()
        self.verify_version(WORKER89,self.p,self.expected,SOURCE89)
        latest = self.version("latest")
        require(latest["id"]!=WORKER89,"expected a distinct secret-update version")
        for items in self.binding_sets(latest):
            self.check_items(items,self.p,sorted(SECRETS17+list(HERALD.values())))
        return latest["id"]

    def rollout_guard(self):
        if self.change["action"]=="update":
            require(self.version("latest")["id"]==self.p["version"] and
                    not self.query("SELECT 1 FROM owner_window"),"update source or owner window changed")
        if "shadow" in self.change:
            require(self.shadow89()==self.change["shadow"],"secret-update version changed")
        if self.change["action"] in ("capture","owner"):
            self.staging_idle()
        if "receipt" in self.change:
            require(self.receipt()==self.change["receipt"],"Herald receipt changed")

    def version(self, key):
        data = self.cf(VERSIONS + key)
        require(isinstance(data,dict),"version GET missing result object")
        actual = identifier(data.get("id"), "version GET")
        require(key == "latest" or actual == key or
                (key == PREFIX and actual.startswith(PREFIX)), "version GET ID mismatch")
        return data

    def created_version(self, version):
        # Only an acknowledged creation may use this exact-ID visibility grace.
        identifier(version,"new version")
        for delay in (0,1,2,4,8):
            if delay:
                time.sleep(delay)
            try:
                return self.version(version)
            except r.VersionNotFound:
                print("New version metadata HTTP 404. Waiting for visibility.",file=sys.stderr)
        raise r.Invariant("new version metadata HTTP 404 after five reads. Inspect journal, do not replay")

    def verify_version(self, version, plan, names, sha):
        self.validate_metadata(self.version(version),plan,names,sha)

    def validate_metadata(self,data,plan,names,sha):
        require(data.get("annotations", {}).get("workers/message") == LABEL + sha,
                "version GET missing or mismatched release annotation")
        for items in self.binding_sets(data):
            self.check_items(items, plan, names)

    @staticmethod
    def binding_sets(data):
        representations = []
        if "bindings" in data:
            require(isinstance(data["bindings"], list), "version bindings must be a list")
            representations.append(data["bindings"])
        if "env" in data:
            require(isinstance(data["env"], dict), "version env must be a map")
            items = []
            for name, value in data["env"].items():
                require(isinstance(value, dict) and "name" not in value, "malformed version env entry")
                items.append(dict(value, name=name))
            representations.append(items)
        require(representations, "version GET missing bindings and env")
        return representations

    def check_recovery(self):
        row, = self.query("SELECT revision,phase,release,job,deadline FROM maintenance_status")
        require(row["revision"] == 13 and row["phase"] == "failed" and row["job"] == FAILED_JOB
                and row["deadline"] is None and row["release"] == ACTIVE, "incident D1 fence mismatch")
        require(not self.query("SELECT 1 FROM owner_window"), "unexpected owner window")
        require(self.target(ACTIVE) == DEPLOYMENT, "incident deployment changed")
        self.verify_version(ACTIVE, self.p, self.expected, BASE)
        abandoned = self.version(PREFIX)["id"]
        require(abandoned != ACTIVE and self.version("latest")["id"] == abandoned,
                "abandoned version is not latest")
        require(not self.recovery or self.recovery["abandoned"] == abandoned,
                "abandoned version changed since approval")
        return {"abandoned":abandoned, "job":FAILED_JOB, "revision":13}

    def fresh_closed(self):
        # PATCH can only inherit latest. First upload the reviewed archive with
        # explicit closed settings and no traffic. Never patch the abandoned build.
        abandoned = self.recovery["abandoned"]
        require(self.version("latest")["id"] == abandoned, "latest changed before recovery upload")
        self.verify_version(self.p["version"],self.p,self.expected,
                            SOURCE70 if self.change["action"]=="recover70" else BASE)
        return self.upload_closed(abandoned)

    def upload_closed(self, abandoned):
        return self.upload_reviewed(abandoned)

    def upload_reviewed(self, previous):
        self.check_ingress()
        args = ["versions","upload","--keep-vars","--message",LABEL+self.sha]
        for name, value in public_vars(self.desired).items():
            args.extend(["--var",name+":"+value])
        output = self.wrangler(*args)
        ids = re.findall(r"Worker Version ID: ([0-9a-f-]{36})",output)
        require(len(ids)==1, "cannot identify fresh reviewed upload")
        version = identifier(ids[0],"reviewed upload")
        require(version not in (self.p["version"], previous), "reviewed upload must be fresh")
        self.checkpoint(**{(self.desired["mode"]+"_upload"):version})
        data = self.created_version(version)
        inventory = secret_names(self.binding_sets(data)[0])
        # A fresh upload may already omit the gate inherited by older releases.
        require(inventory==self.expected or (self.change["action"]=="recover70" and inventory==SECRETS17)
                or (self.change["action"]=="realign89" and inventory==sorted(SECRETS17+list(HERALD.values()))),
                "unexpected closed upload secret inventory")
        self.validate_metadata(data,self.desired,inventory,self.sha)
        require(self.version("latest")["id"] == version, "closed upload no longer latest")
        return version, inventory

    def deployment_readback(self):
        # Journal only validated routing metadata, even on a split or stale read.
        observed = {"readback":"unavailable"}
        try:
            current = self.cf(self.worker + "/deployments")["deployments"][0]
            observed["readback"] = "invalid"
            observed["observed_deployment"] = identifier(current.get("id"), "observed deployment")
            traffic = current.get("versions")
            require(isinstance(traffic,list) and 0 < len(traffic) <= 100, "invalid deployment traffic")
            observed["observed_traffic"] = []
            for entry in traffic:
                percentage = entry.get("percentage")
                require(type(percentage) in (int,float) and 0 <= percentage <= 100, "invalid traffic percentage")
                observed["observed_traffic"].append(dict(
                    version_id=identifier(entry.get("version_id"), "observed version"), percentage=percentage))
            observed["observed_version"] = single_version(current)
            observed["readback"] = "observed"
            return current
        except r.Invariant:
            raise
        except Exception:
            raise r.Invariant("deployment readback unavailable or malformed. Inspect traffic, do not replay") from None
        finally:
            self.checkpoint(**observed)

    def publish(self, version):
        # Exactly one POST. A missing reply is never permission to replay or
        # reopen. Record what the control plane actually serves before stopping.
        previous = self.p["deployment"]
        self.checkpoint(staged_version=version)
        try:
            result = self.cf(self.worker + "/deployments", {
                "strategy":"percentage", "versions":[{"version_id":version,"percentage":100}]})
            ack = identifier(result.get("id"), "deployment acknowledgement")
            require(ack != previous, "deployment ID did not change")
            if "versions" in result:
                require(single_version(result)==version,"deployment acknowledgement target mismatch")
        except Exception as error:
            try:
                self.deployment_readback()
            except Exception:
                print("Deployment readback unavailable. Inspect traffic before recovery.",file=sys.stderr)
            if isinstance(error,r.Invariant):
                print("Deployment check:",error,file=sys.stderr)
            raise r.Invariant("ambiguous deployment acknowledgement. Inspect traffic and journal, do not replay") from None
        self.checkpoint(acknowledged_deployment=ack)
        current = self.deployment_readback()
        require(current["id"] == ack and single_version(current)==version,
                "deployment readback does not match acknowledged ID and 100% version")
        self.next_id = ack
        self.next_version = version

    def source(self):
        latest = self.version("latest")
        require(latest["id"] == self.p["version"], "latest is not the active version")
        require(latest.get("annotations",{}).get("workers/message") == LABEL + self.sha, "active release annotation mismatch")

    def health(self, version):
        for attempt, delay in enumerate((0, 2, 4, 8), 1):
            if delay:
                time.sleep(delay)
            try:
                code, headers, raw = r.request(r.HOST + "/health")
            except OSError:
                reason = "transport failure"
            else:
                reason = f"HTTP {int(code)}"
                if code == 200:
                    if headers.get("X-NCAM-Version") != version:
                        reason = "version mismatch"
                    elif headers.get("X-NCAM-Policy") != "1":
                        reason = "policy marker mismatch"
                    else:
                        try:
                            result = json.loads(raw)
                        except (ValueError, RecursionError):
                            result = None
                        if isinstance(result,dict) and set(result)=={"ok"} and result["ok"] is True:
                            return
                        reason = "invalid health payload"
                elif code not in (408, 429) and not 500 <= code < 600:
                    raise r.Invariant("health probe rejected: " + reason)
            print(f"Health probe {attempt}/4: {reason}", file=sys.stderr)
        raise r.Invariant("health verification exhausted: " + reason)

    def check_items(self, items, plan, names):
        items = normalized(items)
        try:
            r.bindings(plan, items)
        except (KeyError,TypeError):
            raise r.Invariant("missing or malformed required version binding") from None
        require(secret_names(items) == names,"encrypted binding inventory mismatch")
        require(all(item["type"] == "secret_text" for item in items if item["name"] == GATE))
        require(next(i["text"] for i in items if i["name"] == "DISCORD_CLIENT_ID") == self.client)

    def target(self, version):
        deployment, _ = self.check_serving_target(version)
        identifier(deployment, "serving deployment")
        if self.next_id:
            require(deployment == self.next_id, "serving deployment changed")
        for items in self.binding_sets(self.version(identifier(version, "serving version"))):
            self.check_items(items, self.p, self.expected)
        return deployment

    def empty_auth(self):
        require(not self.query("SELECT 1 FROM sessions UNION ALL SELECT 1 FROM states LIMIT 1"))

    def deploy(self):
        if self.change["action"] == "install":
            out = self.wrangler("deploy", "--keep-vars", "--message", LABEL + self.sha)
            version, = re.findall(r"Current Version ID: ([0-9a-f-]{36})", out)
            return str(uuid.UUID(version))
        names = sorted((set(self.expected) | set(self.change["replace"])) - set(self.change["remove"]))
        self.rollout_guard()
        if self.change["action"] in ("owner","update"):
            self.route_fence()
            require(self.version("latest")["id"]==self.p["version"],
                    "latest changed before private upload")
            version, inventory = self.upload_reviewed(self.p["version"])
            require(inventory==names,"private upload binding inventory changed")
        elif self.change["action"]=="realign89":
            self.route_fence()
            upload, _ = self.upload_closed(self.change["shadow"])
            require(self.target(WORKER89)==self.p["deployment"],"routing changed during closed upload")
            self.route_fence()
            require(self.version("latest")["id"]==upload,"closed upload superseded")
            # Redacted names cannot prove which values were inherited.
            version = self.stage_patch(upload,names)
        elif self.recovery:
            version, inventory = self.fresh_closed()
            if inventory != names:
                version = self.stage_patch(version,names)
        else:
            self.source()
            version = self.stage_patch(self.p["version"],names)
        require(self.target(self.p["version"]) == self.p["deployment"], "active deployment changed during staging")
        require(self.version("latest")["id"] == version, "candidate no longer latest")
        if "shadow" not in self.change and self.change["action"]!="update":
            self.rollout_guard()
        self.route_fence()
        self.publish(version)
        self.p = self.desired
        self.expected = names
        return version

    def stage_patch(self, previous, names):
        payload = patch_body(self.change, self.values, self.sha)
        try:
            candidate = self.cf(LATEST + "?deploy=false", payload, merge=True)
        finally:
            self.values.clear()
            payload.clear()
        require(isinstance(candidate,dict),"PATCH missing result object")
        version = identifier(candidate.get("id"), "PATCH response")
        require(version not in (previous, self.p["version"], self.change.get("shadow")) and
                (not self.recovery or version != self.recovery["abandoned"]), "candidate must be fresh")
        self.checkpoint(candidate_version=version)
        self.validate_metadata(self.created_version(version),self.desired,names,self.sha)
        return version

    def stage_window(self, version, job, revision):
        self.health(version)
        latest = self.version("latest")
        require(latest["id"] == version and latest.get("annotations",{}).get("workers/message") == LABEL + self.sha,
                "post-deployment latest version or annotation mismatch")
        if "shadow" not in self.change and self.change["action"]!="update":
            self.rollout_guard()
        if self.change["seconds"]:
            row, = self.query("""INSERT INTO owner_window(singleton,version,seconds)
                SELECT 1,?,? FROM maintenance WHERE phase='verifying' AND job=? AND revision=?
                RETURNING version""", version, self.change["seconds"], job, revision)
            require(row["version"] == version)

    def owner_remaining(self, context):
        # The raw row distinguishes expiry from a missing or invalid effective grant.
        rows = self.query("""SELECT w.expires,m.clock,
            EXISTS(SELECT 1 FROM owner_access a WHERE a.version=w.version AND a.expires=w.expires) valid
            FROM maintenance_status m JOIN owner_window w ON w.version=m.release
            WHERE m.phase='normal' AND m.job='' AND m.revision=? AND m.release=?
            AND w.seconds=? AND w.expires IS NOT NULL""",
            self.confirmed_revision,self.confirmed_version,self.change["seconds"])
        require(len(rows)==1, context + " owner window or maintenance fence changed")
        row = rows[0]
        require(row["expires"] == getattr(self,"owner_expiry",row["expires"]),
                context + " owner deadline changed")
        remaining = row["expires"] - row["clock"]
        if remaining <= 0:
            raise OwnerExpired(context + " owner window expired by D1 clock")
        require(row["valid"] == 1 and remaining <= self.change["seconds"],
                context + " owner access inconsistent with D1 window")
        self.owner_expiry = row["expires"]
        return remaining

    def verify_denials(self):
        mode = self.p["mode"]
        owner = mode == "owner_only"
        expected = 503 if mode == "closed" else 401
        # Share a retry budget across all endpoints. Never retry a policy write.
        delays = iter((1, 2))
        if owner:
            self.owner_remaining("before probes")
        for route in ("/api/session", "/api/ncpa/terrain", "/api/ncpa/terrain/admin",
                      "/api/ncpa/properties", "/api/admin/users"):
            attempt = 0
            while True:
                attempt += 1
                label = f"GET {route} attempt {attempt} expected HTTP {expected}"
                try:
                    code, headers, _ = r.request(r.HOST + route)
                except (OSError, http.client.HTTPException):
                    reason = label + " transport failure"
                    transient = True
                except r.Invariant:
                    raise r.Invariant(label + " response rejected") from None
                else:
                    reason = f"{label} received HTTP {int(code)}"
                    if code == expected:
                        if route == "/api/session":
                            require(headers.get("X-NCAM-Access-Mode") == mode,
                                    reason + " access-mode marker missing or incorrect")
                        break
                    transient = code in (502,503,504)
                print(reason, file=sys.stderr, flush=True)
                # Successful anonymous responses, redirects, rate limits and
                # unexpected denials are hard failures, even near expiry.
                if not (owner or mode=="private") or not transient:
                    raise r.Invariant(reason)
                if owner:
                    remaining = self.owner_remaining(reason)
                else:
                    require(self.query("""SELECT 1 FROM maintenance_status
                        WHERE phase='normal' AND job='' AND release=? AND revision=?""",
                        self.confirmed_version,self.confirmed_revision), reason + " private release changed")
                delay = next(delays,None)
                require(delay is not None, reason + " transient retry budget exhausted")
                if owner:
                    require(remaining > delay, reason + " insufficient authorized time to retry")
                time.sleep(delay)
                if owner:
                    self.owner_remaining(reason)
                else:
                    require(self.query("""SELECT 1 FROM maintenance_status
                        WHERE phase='normal' AND job='' AND release=? AND revision=?""",
                        self.confirmed_version,self.confirmed_revision), reason + " private release changed")
        if owner:
            self.owner_remaining("after probes")

    def final(self):
        row, = self.query("SELECT phase,release,revision,job FROM maintenance_status")
        require(row["phase"] == "normal" and not row["job"])
        version = row["release"]
        if self.p["mode"] == "owner_only":
            require(version == self.confirmed_version and row["revision"] == self.confirmed_revision,
                    "owner release or revision changed before verification")
            self.owner_remaining("before health")
        deployed = self.target(version)
        self.health(version)
        self.verify_denials()
        if self.p["mode"] == "private":
            require(not self.query("SELECT 1 FROM owner_window") and GATE not in self.expected)
        if self.p["mode"] == "closed":
            self.empty_auth()
            require(not self.query("SELECT 1 FROM owner_window"))
            if self.change["action"] != "install":
                require(GATE not in self.expected)
        return version, deployed, row["revision"]


# The serving build and the operator reviewing it have different source pins.
SOURCE17 = "ed549b3b708b0796533cdbb5f423b9754170239a"
WORKER17 = "32064a43-5440-4a3e-8405-73797538b762"
ROUTE17 = "d9d0623f-e934-4b17-a4c0-adb01440a09a"
JOB17 = "c3917fd4-b4f8-497d-84b1-1bc10cd15728"
SECRETS17 = sorted(["OWNER_DISCORD_ID", "IDENTITY_HMAC_SECRET", "PRIVACY_CONTACT_EMAIL",
                    "DISCORD_CLIENT_SECRET"])


def original_journal(path, resources):
    """Reconstruct the original approval and cumulative checkpoints, not just the last line."""
    require(path.is_file() and not path.is_symlink() and not path.resolve().is_relative_to(r.ROOT),
            "select the original private journal outside the checkout")
    with path.open("rb") as stream:
        raw = stream.read(1024*1024 + 1)
    require(len(raw) <= 1024*1024 and raw.endswith(b"\n"), "oversized or truncated recovery journal")
    try:
        records = [json.loads(line) for line in raw.splitlines()]
        ci = records[0]["ci"]
        abandoned = identifier(records[0]["plan"]["change"]["incident"]["abandoned"], "abandoned version")
        last = records[-1]
        upload = identifier(last["closed_upload"], "closed upload")
        bookmark, terrain = last["bookmark"], last["terrain"]
        require(type(ci) is int and ci > 0 and abandoned.startswith(PREFIX)
                and upload not in (ACTIVE, abandoned, WORKER17) and isinstance(bookmark,str)
                and 0 < len(bookmark) <= 512 and isinstance(terrain,dict), "invalid recovery evidence")
        prior = dict(resources, environment="production",operation="deploy",revision=13,version=ACTIVE,
                     deployment=DEPLOYMENT,mode="closed",flags=dict.fromkeys(r.FLAGS,"false"),collector="",pending=[])
        change = changes(prior, SECRETS17+[GATE], "recover", failed_close=True)
        change.update(initial_phase="failed",initial_release=ACTIVE,
                      incident=dict(abandoned=abandoned,job=FAILED_JOB,revision=13))
        plan = dict(sha=SOURCE17,ci=ci,change=change)
        common = dict(sha=SOURCE17,ci=ci,approval=r.digest(json.dumps(plan,sort_keys=True,indent=2).encode()))
        expected = [dict(common,stage="approved",plan=plan)]
        state = dict(common,plan=prior,job=JOB17)

        def step(stage="version and routing checkpoint", **fields):
            state.update(fields)
            expected.append(dict(state,stage=stage))

        step("target and migration ledger")
        step("exclusive maintenance claim")
        step("locked recovery checkpoint")
        step("terrain references",bookmark=bookmark)
        step("private object verification",terrain=terrain)
        step("invalidate sessions and OAuth states")
        step("migration review")
        step("deploy approved Worker")
        step(closed_upload=upload)
        step(candidate_version=WORKER17)
        step(staged_version=WORKER17)
        step(acknowledged_deployment=ROUTE17)
        step(readback="observed",observed_deployment=ROUTE17,observed_version=WORKER17,
             observed_traffic=[dict(version_id=WORKER17,percentage=100)])
        step("verification pending",candidate=WORKER17)
        step("candidate bindings and acceptance checks",candidate_deployment=ROUTE17)
        # Cloudflare may serialize the numeric 100% allocation as 100.0.
        for record in records:
            if "observed_traffic" in record:
                require(record["observed_traffic"] == [dict(version_id=WORKER17,percentage=100)])
                record["observed_traffic"][0]["percentage"] = 100
        require(json.dumps(records,sort_keys=True)==json.dumps(expected,sort_keys=True),
                "original approval or checkpoint sequence mismatch")
    except (ValueError, KeyError, TypeError, IndexError, RecursionError, AttributeError):
        raise r.Invariant("invalid revision 13 recovery journal for this incident") from None
    return r.digest(raw), ci, terrain


class Verification17(Operator):
    """No deployment path. Keep the failed fence in place throughout verification."""

    def inspect17(self, path):
        self.resources = self.p.copy()
        self.path = path
        self.evidence = original_journal(path,self.resources)
        digest, ci, self.refs = self.evidence
        run = r.github(f"/actions/runs/{ci}")
        require(run["head_sha"] == SOURCE17 and run["head_branch"] == "main" and
                run["event"] == "workflow_dispatch" and run["conclusion"] == "success" and
                run["path"] == ".github/workflows/validate.yml" and
                run["head_repository"]["full_name"].lower() == r.REPO.lower(),
                "original approved main validation run mismatch")
        self.p.update(environment="production",operation="verify",revision=17,version=WORKER17,
                      deployment=ROUTE17,mode="closed",flags=dict.fromkeys(r.FLAGS,"false"),collector="",pending=[])
        r.validate(self.p)
        self.expected = SECRETS17
        self.next_id = ROUTE17
        self.change = dict(action="verify17")
        items = self.binding_sets(self.version(WORKER17))[0]
        self.client = next(i["text"] for i in items if i["name"]=="DISCORD_CLIENT_ID")
        original = self.binding_sets(self.version(ACTIVE))[0]
        require(any(i.get("name")=="DISCORD_CLIENT_ID" and i.get("type")=="plain_text"
                    and i.get("text")==self.client for i in original), "Discord client binding drift")
        self.epoch = self.incident17()
        self.check17()
        return dict(action="verify17",current=dict(self.p,release=ACTIVE,phase="failed",job=JOB17),
                    target=dict(self.p,release=WORKER17,phase="normal",job="",revision=19),
                    worker_source=SOURCE17,original_ci=ci,journal_sha256=digest,epoch=self.epoch)

    def incident17(self):
        rows = self.query("""SELECT epoch FROM maintenance_status WHERE revision=17 AND phase='failed'
            AND job=? AND release=? AND deadline IS NULL""", JOB17,ACTIVE)
        require(len(rows)==1, "revision 17 maintenance fence mismatch")
        self.empty_auth()
        require(not self.query("SELECT 1 FROM owner_window"), "unexpected owner window")
        return rows[0]["epoch"]

    def check17(self):
        require(self.incident17()==self.epoch, "maintenance epoch changed")
        self.target(WORKER17)
        self.verify_version(WORKER17,self.p,self.expected,SOURCE17)
        require(len(self.files)==11 and self.files[-1].name=="0011_owner_window.sql", "unexpected migration set")
        self.verify(WORKER17,self.refs)
        require(self.version("latest")["id"]==WORKER17, "latest version changed")
        self.target(WORKER17)
        require(self.incident17()==self.epoch, "maintenance epoch changed")

    def finish17(self, save):
        require(self.evidence==original_journal(self.path,self.resources), "original journal changed")
        self.check17()
        claim = str(uuid.uuid4())
        save(dict(stage="verified failed revision 17",job=claim,bookmark=self.bookmark(),terrain=self.refs))
        # Claim under the existing lock. Only this claimant can attempt the final write.
        claimed = self.query("""UPDATE maintenance SET phase='verifying',job=?,revision=revision+1
            WHERE singleton=1 AND revision=17 AND phase='failed' AND job=? AND release=?
            AND deadline IS NULL AND epoch=? AND NOT EXISTS(SELECT 1 FROM owner_window)
            AND NOT EXISTS(SELECT 1 FROM sessions) AND NOT EXISTS(SELECT 1 FROM states)
            RETURNING revision""",claim,JOB17,ACTIVE,self.epoch)
        require(claimed==[{"revision":18}], "verification claim failed. Inspect lock before proceeding")
        opening = False
        try:
            self.verify_version(WORKER17,self.p,self.expected,SOURCE17)
            self.health(WORKER17)
            self.target(WORKER17)
            save(dict(stage="verified conditional transition",job=claim,revision=18))
            opening = True
            rows = self.query("""UPDATE maintenance SET phase='normal',job='',release=?,
                revision=revision+1,epoch=epoch+1 WHERE singleton=1 AND revision=18 AND phase='verifying'
                AND job=? AND release=? AND deadline IS NULL AND epoch=?
                AND NOT EXISTS(SELECT 1 FROM owner_window) AND NOT EXISTS(SELECT 1 FROM sessions)
                AND NOT EXISTS(SELECT 1 FROM states) RETURNING revision""",WORKER17,claim,ACTIVE,self.epoch)
            require(rows==[{"revision":19}], "conditional verification transition failed")
            require(self.final()==(WORKER17,ROUTE17,19), "closed verification readback mismatch")
            self.verify_version(WORKER17,self.p,self.expected,SOURCE17)
            save(dict(stage="confirmed closed",revision=19,version=WORKER17,deployment=ROUTE17))
        except BaseException:
            # Never repeat a potentially acknowledged transition or touch a subsequent job.
            self.query("""UPDATE maintenance SET phase='failed',revision=revision+1,epoch=epoch+1
                WHERE singleton=1 AND deadline IS NULL AND (
                (phase='verifying' AND revision=18 AND job=? AND epoch=? AND release=?) OR
                (?=1 AND phase='normal' AND revision=19 AND job='' AND epoch=? AND release=?))""",
                claim,self.epoch,ACTIVE,int(opening),self.epoch+1,WORKER17)
            raise
        print("Confirmed closed at revision 19", WORKER17)


SOURCE70 = "108dcd164bf9b7eaee3bae3b46261bc795ecc74a"
JOB70 = "4d15897f-478e-4bfc-bfbc-6072964a0d67"
WORKER70 = "bcb0897a-779c-40c4-b67d-a860c35c8244"
ROUTE70 = "84671c04-1f8a-4cdf-845e-29f39b9a876b"
ABANDONED70 = "2d5583bb-4350-4df8-bf5c-d6f7f76e6875"


def terrain_journal(path, serving):
    """Match the original terrain approval, routing and failed automatic close."""
    require(path.is_file() and not path.is_symlink() and not path.resolve().is_relative_to(r.ROOT),
            "select the original private terrain journal outside the checkout")
    with path.open("rb") as stream:
        raw = stream.read(1024*1024+1)
    require(len(raw)<=1024*1024 and raw.endswith(b"\n"), "oversized or truncated terrain journal")

    def unique(pairs):
        obj = dict(pairs)
        require(len(obj)==len(pairs))
        return obj

    try:
        records = [json.loads(line,object_pairs_hook=unique) for line in raw.splitlines()]
        ci = records[0]["ci"]
        require(type(ci) is int and ci>0)
        old = records[0]["plan"]["change"]["current"]
        prior = dict(serving, revision=62, version=identifier(old["version"],"prior Worker"),
                     deployment=identifier(old["deployment"],"prior deployment"),mode="closed",
                     flags=dict.fromkeys(r.FLAGS,"false"))
        require(prior["version"] not in (WORKER70,ABANDONED70) and prior["deployment"]!=ROUTE70)
        opening = changes(prior,SECRETS17,"terrain")
        opening.update(initial_phase="normal",initial_release=prior["version"])
        plan = dict(sha=SOURCE70,ci=ci,change=opening)
        common = dict(sha=SOURCE70,ci=ci,approval=r.digest(json.dumps(plan,sort_keys=True,indent=2).encode()))
        expected = [dict(common,stage="approved",plan=plan)]
        job = identifier(records[1]["job"],"terrain job")
        require(job!=JOB70)
        state = dict(common,plan=prior,job=job)

        def step(stage="version and routing checkpoint", **fields):
            state.update(fields)
            expected.append(dict(state,stage=stage))

        def checkpoints(opening):
            step("target and migration ledger")
            step("exclusive maintenance claim")
            if opening:
                step("five-minute warning")
                step("lock and fence")
            step("locked recovery checkpoint")
            bookmark = records[len(expected)]["bookmark"]
            require(isinstance(bookmark,str) and 0<len(bookmark)<=512)
            step("terrain references",bookmark=bookmark)
            terrain = records[len(expected)]["terrain"]
            require(isinstance(terrain,dict))
            step("private object verification",terrain=terrain)
            step("invalidate sessions and OAuth states")
            step("migration review")
            step("deploy approved Worker")

        checkpoints(True)
        step(candidate_version=WORKER70)
        step(staged_version=WORKER70)
        step(acknowledged_deployment=ROUTE70)
        step(readback="observed",observed_deployment=ROUTE70,observed_version=WORKER70,
             observed_traffic=[dict(version_id=WORKER70,percentage=100)])
        step("verification pending",candidate=WORKER70)
        step("candidate bindings and acceptance checks",candidate_deployment=ROUTE70)
        step("verified, conditional reopen")
        expected.append(dict(common,stage="confirmed",version=WORKER70,deployment=ROUTE70,revision=67))
        while records[len(expected)]["stage"]=="observation":
            signals = records[len(expected)]["signals"]
            require(isinstance(signals,list) and signals==sorted(set(signals)) and
                    set(signals)<={"session","session ended","native layer active","property count increased","revision changes"})
            expected.append(dict(common,stage="observation",signals=signals))
        live = dict(serving,revision=67)
        closing = changes(live,SECRETS17+[GATE],"close")
        closing.update(initial_phase="normal",initial_release=WORKER70)
        expected.append(dict(common,stage="approved automatic closure",change=closing))
        state = dict(common,plan=live,job=JOB70)
        checkpoints(False)
        step(candidate_version=ABANDONED70)
        require(records==expected)
    except (ValueError,TypeError,KeyError,IndexError,RecursionError,AttributeError):
        raise r.Invariant("terrain approval or revision 70 checkpoint sequence mismatch") from None
    return r.digest(raw),ci,state["terrain"]


class TerrainClosure(Operator):
    def check_recovery(self):
        require(self.p["version"]==WORKER70 and self.p["deployment"]==ROUTE70 and
                self.p["revision"]==70 and self.p["mode"]=="owner_only" and self.p["bucket"]=="ncam-terrain"
                and self.p["r2_jurisdiction"]=="eu" and not self.p["collector"] and not self.p["pending"]
                and self.expected==sorted(SECRETS17+[GATE]) and self.p["flags"][TERRAIN]=="true"
                and all(v=="false" for v in self.desired["flags"].values())
                and len(self.files)==11 and self.files[-1].name=="0011_owner_window.sql",
                "expected the revision 70 terrain configuration")
        digest, ci, refs = terrain_journal(self.journal,self.p)
        require(refs==self.references(),"terrain differs from the automatic closure checkpoint")
        if not self.recovery:
            run = r.github(f"/actions/runs/{ci}")
            require(run["head_sha"]==SOURCE70 and run["head_branch"]=="main" and
                    run["event"]=="workflow_dispatch" and run["conclusion"]=="success" and
                    run["path"]==".github/workflows/validate.yml" and
                    run["head_repository"]["full_name"].lower()==r.REPO.lower(),
                    "original terrain validation run mismatch")
        rows = self.query("""SELECT m.epoch,w.expires FROM maintenance_status m JOIN owner_window w
            ON w.version=m.release WHERE m.phase='failed' AND m.revision=70 AND m.job=? AND m.release=?
            AND m.deadline IS NULL AND w.seconds=1800 AND w.expires>0 AND w.expires<=m.clock+1800
            AND NOT EXISTS(SELECT 1 FROM owner_access)""",JOB70,WORKER70)
        require(len(rows)==1,"revision 70 failed job, release or retained window mismatch")
        incident = dict(job=JOB70,revision=70,abandoned=ABANDONED70,journal_sha256=digest,original_ci=ci,
                        worker_source=SOURCE70,**rows[0])
        require(not self.recovery or self.recovery==incident,"revision 70 evidence changed after approval")
        require(self.target(WORKER70)==ROUTE70,"terrain deployment changed")
        self.verify_version(WORKER70,self.p,self.expected,SOURCE70)
        require(self.version("latest")["id"]==ABANDONED70,"unexpected latest terrain version")
        self.verify_version(ABANDONED70,self.desired,SECRETS17,SOURCE70)
        code,headers,_ = r.request(r.HOST+"/api/session")
        require(code==503 and headers.get("X-NCAM-Access-Mode")=="closed",
                "failed terrain window is not effectively closed")
        return incident


def native_secret(label, prompt=None):
    """Use a non-persistent Windows credential dialog, never a console fallback."""
    import ctypes as c
    from ctypes import wintypes as w

    class Info(c.Structure):
        _fields_ = [("size", w.DWORD), ("parent", w.HWND), ("message", w.LPCWSTR),
                    ("caption", w.LPCWSTR), ("banner", w.HANDLE)]

    if prompt is None:
        prompt = c.WinDLL("credui").CredUIPromptForCredentialsW
        prompt.argtypes = [c.POINTER(Info), w.LPCWSTR, w.LPVOID, w.DWORD, w.LPWSTR,
                           w.ULONG, w.LPWSTR, w.ULONG, c.POINTER(w.BOOL), w.DWORD]
        prompt.restype = w.DWORD
    info = Info(c.sizeof(Info), None, label + " — enter in Password", "NCAM operator", None)
    user = c.create_unicode_buffer("NCAM", 514)
    password = c.create_unicode_buffer(256)
    save = w.BOOL(False)
    # GENERIC_CREDENTIALS | ALWAYS_SHOW_UI | DO_NOT_PERSIST | KEEP_USERNAME
    try:
        status = prompt(c.byref(info), "NCAM operator", None, 0, user, len(user),
                        password, len(password), c.byref(save), 0x40000 | 0x80 | 2 | 0x100000)
        require(status == 0 and not save.value, "Windows credential dialog cancelled or rejected")
        return password.value
    finally:
        c.memset(c.addressof(password), 0, c.sizeof(password))


def masked(label):
    require(sys.stdin.isatty())
    if os.name == "nt":
        value = native_secret(label)
    else:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            value = getpass.getpass(label + ": ")
    require(value and value.isascii() and value.isprintable() and not any(c.isspace() for c in value))
    return value


def private_dir():
    root = Path.home() / "NCAM-recovery"
    require(not root.resolve().is_relative_to(r.ROOT) and not root.is_symlink())
    root.mkdir(mode=0o700, exist_ok=True)
    directory = Path(tempfile.mkdtemp(dir=root))
    if os.name == "nt":
        sid = subprocess.check_output(["whoami", "/user", "/fo", "csv", "/nh"]).decode("ascii","ignore")
        user, = re.findall(r"S-1-[0-9-]+", sid)
        subprocess.run(["icacls", str(directory), "/inheritance:r", "/grant:r", "*"+user+":(OI)(CI)F"],
                       check=True, capture_output=True)
    else:
        require(root.stat().st_uid == os.getuid() and root.stat().st_mode & 0o077 == 0)
    return directory


def choose_warning():
    choice = input("Update warning: [Enter] five minutes (default), or type IMMEDIATE: ")
    if not choice:
        return 300
    require(choice=="IMMEDIATE", "invalid countdown selection")
    require(input("Immediate maintenance interrupts active users without advance warning. "
                  "Type INTERRUPT USERS to confirm: ")=="INTERRUPT USERS", "immediate update not confirmed")
    return 0


def approve(plan):
    encoded = json.dumps(plan, sort_keys=True, indent=2)
    print(encoded)
    print("Current -> target:", plan["change"]["current"]["mode"], "->", plan["change"]["target"]["mode"])
    action = plan["change"]["action"]
    if action == "verify17":
        require(input("Confirm exclusive verification only. Type VERIFY CLOSED followed by the serving UUID: ") ==
                "VERIFY CLOSED "+WORKER17, "verification approval mismatch")
    else:
        print("Immediate revocation" if action=="close" else
              "Exclusive fence; already closed, no warning delay" if action=="owner" else
              "Immediate maintenance without advance warning" if plan["change"].get("warning_seconds")==0 else
              "Claim warning and fence before changes")
    if action=="realign89":
        require(input("Verify both manual Herald updates only. Type REALIGN CLOSED followed by latest UUID: ") ==
                "REALIGN CLOSED "+plan["change"]["shadow"], "realignment approval mismatch")
    if "receipt" in plan["change"]:
        require(input("Verify genuine complete Minecraft capture and counts. Type ACCEPT followed by capture UUID: ") ==
                "ACCEPT "+plan["change"]["receipt"]["capture_id"],"capture approval mismatch")
    if action == "recover70":
        require(input("Confirm prior operator stopped. Type CLOSE TERRAIN followed by the failed job UUID: ") ==
                "CLOSE TERRAIN "+JOB70,"terrain recovery authorization mismatch")
    if action == "recover":
        require(input("Confirm prior operator stopped. Type RECOVER CLOSED followed by the abandoned UUID: ") ==
                "RECOVER CLOSED "+plan["change"]["incident"]["abandoned"],"incident authorization mismatch")
    if action == "launch" and plan["change"]["target"]["flags"]["HERALD_SCHEDULER_ENABLED"]=="true":
        require(input("Independent reconciliation gate approval (type RECONCILE): ")=="RECONCILE",
                "reconciliation approval missing")
    if action == "owner":
        print("Persistent private Owner access via Discord only. No test secret, no temporary window, no public registration.")
        print("Existing terrain and ingestion stay enabled; Herald reconciliation remains disabled.")
    if action in WINDOWS:
        print("Includes immediate closure, gate removal and restoration of prior flags on exit or timeout.")
    if action=="update":
        require(input("Approve public policy preservation and listed migrations. Type UPDATE followed by SHA: ") ==
                "UPDATE "+plan["sha"], "public update approval mismatch")
    if action == "launch":
        print("Separate launch authorization required. Confirm controller, rights, transfers, retention, "
              "privacy notice, live Owner and terrain controls, RBAC, backup and rollback review. Real imagery may follow launch.")
        require(input("Type APPROVED PUBLIC LAUNCH followed by the full SHA: ") ==
                "APPROVED PUBLIC LAUNCH "+plan["sha"])
    elif action in WINDOWS:
        require(input("Confirm owner privacy review, callback and recovery readiness (type READY): ") == "READY")
    if any(v=="true" for k,v in plan["change"]["target"]["flags"].items() if k.startswith("HERALD")) and action not in ("close","owner"):
        require(input("Collector release, permissions and retention separately approved (type HERALD): ") == "HERALD")
    fingerprint = r.digest(encoded.encode())
    print("Plan SHA-256", fingerprint)
    require(input("Paste the reviewed digest to authorize, or Enter to abort: ") == fingerprint)
    return fingerprint


def evidence(api):
    row, = api.query("""SELECT
        (SELECT count(*) FROM sessions WHERE expires>unixepoch() AND idle>unixepoch()) authenticated,
        (SELECT revision FROM ncpa_terrain_state WHERE singleton=1) terrain_revision,
        (SELECT count(*) FROM ncpa_properties) properties,
        (SELECT coalesce(sum(revision),0) FROM ncpa_properties) revisions,
        EXISTS(SELECT 1 FROM ncpa_terrain_regions WHERE status='published' AND
        x=-2624 AND z=14048 AND width=816 AND height=816 AND id IN (
          SELECT value FROM ncpa_terrain_state s JOIN ncpa_terrain_versions v ON s.active=v.id,
          json_each(v.layers))) aligned""")
    return row


def supervise(api, save, before):
    seconds = api.owner_remaining("before supervision")
    print("Owner window ends at", time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(api.owner_expiry)))
    if api.change["action"]=="capture":
        print("Stage and inspect the genuine Minecraft capture. Keep synchronization off. Sign out to close.")
    else:
        print("Use the gate and Discord. Verify Owner permissions, then sign out. Ctrl+C here closes early.")
    # Only a convenience. D1 independently rejects expired access on all clients.
    deadline = time.monotonic()+seconds
    observed = set()
    while time.monotonic() < deadline:
        now = evidence(api)
        if now["authenticated"]:
            observed.add("session")
        if "session" in observed and not now["authenticated"]:
            observed.add("session ended")
        if api.change["action"] == "terrain":
            if now["aligned"] and now["terrain_revision"] > before["terrain_revision"]:
                observed.add("native layer active")
            if now["properties"] > before["properties"]:
                observed.add("property count increased")
            if now["revisions"]-before["revisions"] > now["properties"]-before["properties"]:
                observed.add("revision changes")
        save(dict(stage="observation", signals=sorted(observed)))
        print("Observed:", ", ".join(sorted(observed)) or "waiting for login", flush=True)
        if "session ended" in observed:
            return
        time.sleep(max(0, min(10,deadline-time.monotonic())))


def execute(api, save):
    try:
        api.rollout_guard()
        r.run(api, save)
        try:
            version, deployment, revision = api.final()
        except BaseException:
            # Final live probes failed after the conditional reopen. Only
            # re-fence this exact release, never another operator's job.
            api.query("""UPDATE maintenance SET phase='failed',revision=revision+1,epoch=epoch+1
                WHERE phase='normal' AND job='' AND release=? AND revision=?""",
                api.confirmed_version, api.confirmed_revision)
            raise
        save(dict(stage="confirmed", version=version, deployment=deployment, revision=revision))
        print("Confirmed", api.p["mode"], "version", version, "deployment", deployment)
        return version, deployment, revision
    finally:
        api.values.clear()


def operate(api, save):
    if not api.change["seconds"]:
        return execute(api, save)
    try:
        before = evidence(api)
        version, deployment, revision = execute(api, save)
        require(version == api.next_version)
        supervise(api, save, before)
    except KeyboardInterrupt:
        if not getattr(api, "next_version", None):
            raise
        print("Interrupted. Checking the approved closure target.")
    finally:
        if getattr(api, "next_version", None):
            print("Closing owner access. Do not disconnect until verified.", flush=True)
            closer = Operator({k:api.p[k] for k in ("account","database","bucket","r2_jurisdiction")}, api.cwd)
            closer.sha = api.sha
            closer.values = {}
            closing = closer.discover("close")
            require(closer.p["version"] == api.next_version and closer.p["deployment"] == api.next_id)
            require(closing["target"]["flags"] == api.change["current"]["flags"])
            require(closing["target"]["mode"]=="closed" and closing["remove"] == [GATE])
            save(dict(stage="approved automatic closure", change=closing))
            execute(closer, save)
            print("Closed. Gate retired, transient records cleared and effective closure verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=ACTIONS + ("verify17",))
    parser.add_argument("--execute", action="store_true", help="request interactive approval after read-only preflight")
    for option in ("enable","disable","replace","remove"):
        parser.add_argument("--"+option, action="append", default=[], choices=sorted(
            r.FLAGS if option in ("enable","disable") else set(HERALD.values())))
    args = parser.parse_args()
    verification = args.action == "verify17"
    require(not verification or not (args.enable or args.disable or args.replace or args.remove),
            "verify17 cannot change configuration")
    require(sys.version_info >= (3,12))
    os.umask(0o077)
    sha = subprocess.check_output(["git","rev-parse","HEAD"], cwd=r.ROOT).decode().strip()
    require(re.fullmatch("[0-9a-f]{40}", sha) and not subprocess.check_output(
        ["git","status","--porcelain"], cwd=r.ROOT))
    run_id = r.ci(sha)
    account = input("Approved Cloudflare account ID: ").strip()
    database = input("Approved EU ncam-db UUID: ").strip()
    require(re.fullmatch("[0-9a-f]{32}",account) and str(uuid.UUID(database)) == database)
    for name in ("NCAM_DB_TOKEN","NCAM_DEPLOY_TOKEN","NCAM_R2_READ_TOKEN"):
        r.credentials[name] = masked(name)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        archive = folder / "source.tar"
        subprocess.run(["git","archive",sha,"-o",str(archive)], cwd=r.ROOT, check=True)
        with tarfile.open(archive) as source:
            source.extractall(folder, filter="data")
        resources = dict(account=account,database=database,bucket="ncam-terrain",r2_jurisdiction="eu")
        if verification:
            api = Verification17(resources, folder / "ncam-api")
            change = api.inspect17(Path(input("Original private journal.jsonl path: ").strip().strip('"')))
        else:
            if args.action=="recover70":
                api = TerrainClosure(resources,folder / "ncam-api")
                api.journal = Path(input("Original terrain journal.jsonl path: ").strip().strip('"'))
            else:
                api = Operator(resources, folder / "ncam-api")
            api.sha = sha
            change = api.discover(args.action, enable=args.enable, disable=args.disable,
                                  replace=args.replace, remove=args.remove)
            if args.action in ("update","owner","install","recover","recover70","realign89"):
                api.wrangler("--version")
        plan = dict(sha=sha, ci=run_id, change=change)
        if not args.execute:
            print(json.dumps(plan, sort_keys=True, indent=2))
            print("Read-only preflight complete. No maintenance claim.")
            return
        if args.action=="update":
            change["warning_seconds"] = choose_warning()
        fingerprint = approve(plan)
        if not verification:
            api.values = {}
            for key in change["replace"]:
                label = "Approved matching Herald value for " if args.action=="realign89" else "New independent 64 lowercase hex characters for "
                value = masked(label+key)
                require(value == masked("Repeat "+key))
                api.values[key] = value
            patch_body(change,api.values,sha)
        require(r.ci(sha) == run_id)
        directory = private_dir()
        print("Private recovery directory", directory)
        with (directory / "journal.jsonl").open("x", encoding="utf8") as log:
            def save(data):
                print(json.dumps(dict(data,sha=sha,ci=run_id,approval=fingerprint)),file=log,flush=True)
                os.fsync(log.fileno())
            save(dict(stage="approved", plan=plan))
            if verification:
                api.finish17(save)
            else:
                operate(api, save)


if __name__ == "__main__":
    try:
        main()
    except r.Invariant as error:
        sys.exit("Stopped. " + str(error) + ". Check the recovery journal and traffic before retrying.")
    except (Exception, KeyboardInterrupt):
        sys.exit("Stopped. Do not assume closure or success. Inspect maintenance and the private journal. "
                 "Use close for an outstanding normal window. Never force normal.")
    finally:
        r.credentials.clear()

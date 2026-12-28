"""Reviewed policy changes on top of release.py. No operator endpoint in the Worker."""
import argparse
import getpass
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

LATEST = "/workers/workers/ncam-api/versions/latest"
GATE = "OWNER_TEST_SECRET"
HERALD = {"HERALD_READ_ENABLED": "HERALD_READ_SECRET", "HERALD_SCHEDULER_ENABLED": "HERALD_SECRET"}
OPTIONAL = set(HERALD.values()) | {GATE}
WINDOWS = {"test": 600, "terrain": 1800}
ACTIONS = ("install", "test", "terrain", "close", "configure", "launch")
TERRAIN = "NCPE_TERRAIN_ENABLED"
LABEL = "NCAM policy v1 "


def secret_names(items):
    return sorted(b["name"] for b in items if b["type"] == "secret_text")


def public_vars(plan):
    values = dict(plan["flags"], NCAM_ACCESS_MODE=plan["mode"])
    if plan["collector"]:
        values["HERALD_APPROVED_COLLECTOR_VERSION"] = plan["collector"]
    return values


def changes(current, names, action, enable=(), disable=(), replace=(), remove=(), *, failed_close=False):
    r.validate(current)
    require(action in ACTIONS)
    enable, disable, put, drop = map(set, (enable, disable, replace, remove))
    require(action == "configure" or not (enable or disable or put or drop))
    require(not (enable & disable or put & drop) and (enable | disable) <= r.FLAGS)
    require((put | drop) <= set(HERALD.values()) and drop <= set(names))
    target = dict(current, flags=current["flags"].copy(), pending=[])
    if action == "close":
        require(current["mode"] != "closed" or failed_close)
        target["mode"] = "closed"
        if GATE in names:
            drop.add(GATE)
        # A terrain rehearsal starts disabled and always returns to disabled.
        if current["mode"] == "owner_only":
            target["flags"][TERRAIN] = "false"
    else:
        require(current["mode"] == "closed")
        if GATE in names and action not in WINDOWS:
            # Only the closed ten-migration predecessor may carry its dormant
            # encrypted gate through install. Never inherit it into a window.
            require(action == "install" and len(current["pending"]) == 1 and
                    current["pending"][0]["name"] == "0011_owner_window.sql" and
                    set(names) == {GATE, "DISCORD_CLIENT_SECRET", "OWNER_DISCORD_ID",
                                   "IDENTITY_HMAC_SECRET", "PRIVACY_CONTACT_EMAIL"} and
                    not current["collector"] and all(v == "false" for v in current["flags"].values()))
        if action in WINDOWS:
            require(all(v == "false" for v in current["flags"].values()))
            target["mode"] = "owner_only"
            put.add(GATE)
            if action == "terrain":
                target["flags"][TERRAIN] = "true"
        elif action == "launch":
            target["mode"] = "public"
        elif action == "configure":
            for key in enable | disable:
                target["flags"][key] = "true" if key in enable else "false"
            if any(k.startswith("HERALD_") for k in enable):
                target["collector"] = "1.2.0"
            require(target != current or put or drop)
    available = (set(names) | put) - drop
    for flag, key in HERALD.items():
        require(target["flags"][flag] == "false" or key in available)
    require(not current["pending"] or action == "install")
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


class Operator(r.Cloud):
    transition = True

    def discover(self, action, **options):
        deployment = self.cf(self.worker + "/deployments")["deployments"][0]
        v, = deployment["versions"]
        items = self.cf(self.worker + "/settings")["bindings"]
        b = {i["name"]: i for i in items}
        row, = self.query("SELECT revision,phase,release,job FROM maintenance_status")
        self.failed_close = action == "close" and row["phase"] == "failed"
        require(self.failed_close or (row["phase"] in ("normal","scheduled") and
                                     not row["job"] and row["release"] == v["version_id"]))
        # A failed close can already be serving closed code. Only recover
        # that case when the prior owner window still belongs to the D1 pin.
        if self.failed_close and b["NCAM_ACCESS_MODE"]["text"] == "closed":
            require(self.query("SELECT 1 FROM owner_window WHERE version=?", row["release"]))
        applied = self.query("SELECT name FROM d1_migrations ORDER BY id")
        pending = [{"name":f.name,"sha256":r.digest(f.read_bytes())} for f in self.files[len(applied):]]
        require(not pending or [f["name"] for f in pending] == ["0011_owner_window.sql"])
        self.p.update(environment="production", operation="deploy", revision=row["revision"],
                      version=v["version_id"], deployment=deployment["id"],
                      mode=b["NCAM_ACCESS_MODE"]["text"], flags={k:b[k]["text"] for k in r.FLAGS},
                      collector=b.get("HERALD_APPROVED_COLLECTOR_VERSION",{}).get("text",""), pending=pending)
        self.change = changes(self.p, secret_names(items), action, failed_close=self.failed_close, **options)
        if action == "install" and GATE in self.change["secrets_before"]:
            require(row["phase"] == "normal" and self.p["bucket"] == "ncam-terrain"
                    and self.p["r2_jurisdiction"] == "eu")
        self.change["initial_phase"] = row["phase"]
        self.desired = self.change["target"]
        self.closing = action == "close"
        self.expected = self.change["secrets_before"]
        self.client = b["DISCORD_CLIENT_ID"]["text"]
        self.next_id = None
        self.ledger(pending)
        require(self.target(self.p["version"]) == self.p["deployment"])
        if action != "install":
            self.source()
            self.health(self.p["version"])
        return self.change

    def source(self):
        latest = self.cf(LATEST)
        require(latest["id"] == self.p["version"])
        require(latest["annotations"]["workers/message"] == LABEL + self.sha)

    def health(self, version):
        code, h, raw = r.request(r.HOST + "/health")
        require(code == 200 and json.loads(raw) == {"ok":True} and h["X-NCAM-Version"] == version
                and h["X-NCAM-Policy"] == "1")

    def check_items(self, items, plan, names):
        r.bindings(plan, items)
        require(secret_names(items) == names)
        require(all(item["type"] == "secret_text" for item in items if item["name"] == GATE))
        require(next(i["text"] for i in items if i["name"] == "DISCORD_CLIENT_ID") == self.client)

    def target(self, version):
        identifier = super().target(version)
        self.check_items(self.cf(self.worker + "/settings")["bindings"], self.p, self.expected)
        if self.next_id:
            require(identifier == self.next_id)
        return identifier

    def empty_auth(self):
        require(not self.query("SELECT 1 FROM sessions UNION ALL SELECT 1 FROM states LIMIT 1"))

    def deploy(self):
        if self.change["action"] == "install":
            out = self.wrangler("deploy", "--keep-vars", "--message", LABEL + self.sha)
            version, = re.findall(r"Current Version ID: ([0-9a-f-]{36})", out)
            return str(uuid.UUID(version))
        self.source()
        payload = patch_body(self.change, self.values, self.sha)
        try:
            candidate = self.cf(LATEST + "?deploy=false", payload, merge=True)
        finally:
            self.values.clear()
            payload.clear()
        version = str(uuid.UUID(candidate["id"]))
        require(version != self.p["version"])
        names = sorted((set(self.expected) | set(self.change["replace"])) - set(self.change["remove"]))
        self.check_items(candidate["bindings"], self.desired, names)
        require(candidate["annotations"]["workers/message"] == LABEL + self.sha)
        require(self.target(self.p["version"]) == self.p["deployment"])
        result = self.cf(self.worker + "/deployments", {
            "strategy":"percentage", "versions":[{"version_id":version,"percentage":100}]})
        self.next_id = str(uuid.UUID(result["id"]))
        self.next_version = version
        require(self.next_id != self.p["deployment"])
        self.p = self.desired
        self.expected = names
        return version

    def stage_window(self, version, job, revision):
        self.health(version)
        latest = self.cf(LATEST)
        require(latest["id"] == version and latest["annotations"]["workers/message"] == LABEL + self.sha)
        if self.change["seconds"]:
            row, = self.query("""INSERT INTO owner_window(singleton,version,seconds)
                SELECT 1,?,? FROM maintenance WHERE phase='verifying' AND job=? AND revision=?
                RETURNING version""", version, self.change["seconds"], job, revision)
            require(row["version"] == version)

    def final(self):
        row, = self.query("SELECT phase,release,revision,job FROM maintenance_status")
        require(row["phase"] == "normal" and not row["job"])
        version = row["release"]
        deployed = self.target(version)
        self.health(version)
        code, headers, _ = r.request(r.HOST + "/api/session")
        mode = self.p["mode"]
        require(headers["X-NCAM-Access-Mode"] == mode and code == (503 if mode=="closed" else 401))
        for route in ("/api/ncpa/terrain","/api/ncpa/terrain/admin","/api/ncpa/properties","/api/admin/users"):
            require(r.request(r.HOST+route)[0] == code)
        if mode == "closed":
            self.empty_auth()
            require(not self.query("SELECT 1 FROM owner_window"))
            if self.change["action"] != "install":
                require(GATE not in self.expected)
        return version, deployed, row["revision"]


def masked(label):
    require(sys.stdin.isatty())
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


def approve(plan):
    encoded = json.dumps(plan, sort_keys=True, indent=2)
    print(encoded)
    print("Current -> target:", plan["change"]["current"]["mode"], "->", plan["change"]["target"]["mode"])
    print("Immediate revocation" if plan["change"]["action"]=="close" else "Claim warning and fence before changes")
    action = plan["change"]["action"]
    if action in WINDOWS:
        print("Includes immediate closure, gate removal and terrain disable on exit or timeout.")
    if action == "launch":
        print("Separate launch authorization required. Confirm controller, rights, transfers, retention, "
              "privacy notice, live acceptance, RBAC, backup and rollback review.")
        require(input("Type APPROVED PUBLIC LAUNCH followed by the full SHA: ") ==
                "APPROVED PUBLIC LAUNCH "+plan["sha"])
    elif action in WINDOWS:
        require(input("Confirm owner privacy review, callback and recovery readiness (type READY): ") == "READY")
    if any(v=="true" for k,v in plan["change"]["target"]["flags"].items() if k.startswith("HERALD")) and action!="close":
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
    row, = api.query("SELECT expires,unixepoch() AS clock FROM owner_access WHERE version=?", api.next_version)
    seconds = row["expires"] - row["clock"]
    require(0 < seconds <= api.change["seconds"])
    print("Owner window ends at", time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(row["expires"])))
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
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("--execute", action="store_true", help="request interactive approval after read-only preflight")
    for option in ("enable","disable","replace","remove"):
        parser.add_argument("--"+option, action="append", default=[], choices=sorted(
            r.FLAGS if option in ("enable","disable") else set(HERALD.values())))
    args = parser.parse_args()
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
        api = Operator(dict(account=account,database=database,bucket="ncam-terrain",r2_jurisdiction="eu"),
                       folder / "ncam-api")
        api.sha = sha
        change = api.discover(args.action, enable=args.enable, disable=args.disable,
                              replace=args.replace, remove=args.remove)
        if args.action == "install":
            api.wrangler("--version")
        plan = dict(sha=sha, ci=run_id, change=change)
        if not args.execute:
            print(json.dumps(plan, sort_keys=True, indent=2))
            print("Read-only preflight complete. No maintenance claim.")
            return
        fingerprint = approve(plan)
        api.values = {}
        for key in change["replace"]:
            value = masked("New independent 64 lowercase hex characters for "+key)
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
            operate(api, save)


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        sys.exit("Stopped. Do not assume closure or success. Inspect maintenance and the private journal. "
                 "Use close for an outstanding normal window. Never force normal.")
    finally:
        r.credentials.clear()

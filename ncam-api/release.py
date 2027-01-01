"""Operator-only release gate. Never invoked by a deployment workflow."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
REPO = "Heavy-Metalist/NCAM"
HOST = "https://ncam-api.espyros1997.workers.dev"
JOBS = {"NCME security and regression tests", "Windows market packaging and interactive preview"}
FLAGS = {"NCPE_TERRAIN_ENABLED", "HERALD_INGEST_ENABLED", "HERALD_READ_ENABLED", "HERALD_SCHEDULER_ENABLED"}


class Invariant(ValueError):
    """Only fixed operator messages and integer HTTP statuses may reach the console."""


class VersionNotFound(Invariant):
    """A version metadata GET returned HTTP 404."""


def require(ok, message=None):
    if not ok:
        if message is None:
            caller = sys._getframe(1)
            message = f"check failed in {caller.f_code.co_name} at line {caller.f_lineno}"
        raise Invariant(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Fixed(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


# Interactive operator credentials stay in this process, never inherited by git.
credentials = {}


def credential(name):
    return credentials.get(name) or os.environ[name]


def request(url, token=None, body=None, limit=4000000, *, r2_jurisdiction=None, merge=False):
    headers = {"User-Agent": "NCAM-release", "Content-Type": "application/json", "X-NCAM-Request": "1"}
    if merge:
        require(token == "NCAM_DEPLOY_TOKEN" and url.endswith("/workers/workers/ncam-api/versions/latest?deploy=false"))
        headers["Content-Type"] = "application/merge-patch+json"
    if r2_jurisdiction is not None:
        require(token == "NCAM_R2_READ_TOKEN" and r2_jurisdiction in ("default", "eu"))
        if r2_jurisdiction == "eu":
            headers["cf-r2-jurisdiction"] = "eu"
    if token:
        headers["Authorization"] = "Bearer " + credential(token)
    if url.startswith(HOST + "/"):
        headers["Origin"] = HOST
    req = urllib.request.Request(url, None if body is None else json.dumps(body).encode(), headers, method="PATCH" if merge else None)
    try:
        response = urllib.request.build_opener(Fixed).open(req, timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        data = response.read(limit + 1)
        require(len(data) <= limit)
        return response.code, response.headers, data


def github(path):
    code, _, data = request("https://api.github.com/repos/" + REPO + path)
    require(code == 200)
    return json.loads(data)


def ci(sha):
    require(github("/git/ref/heads/main")["object"]["sha"] == sha)
    # Validate the exact merged SHA automatically on push; manual dispatch
    # remains a supported fallback. PR/merge-group runs cannot authorize release.
    runs = github("/actions/workflows/validate.yml/runs?branch=main&head_sha=" + sha)
    eligible = [run for run in runs["workflow_runs"] if run.get("event") in ("push","workflow_dispatch")
                and run.get("head_branch")=="main" and run["head_sha"]==sha]
    require(eligible, "no validation run for merged main")
    run = eligible[0]
    require(run["conclusion"] == "success" and
            run["head_repository"]["full_name"].lower() == REPO.lower(),
            "merged main validation has not succeeded")
    jobs = github(f"/actions/runs/{int(run['id'])}/jobs")["jobs"]
    require({j["name"] for j in jobs if j["conclusion"] == "success" and j["head_sha"] == sha} == JOBS)
    return run["id"]


def validate(p):
    fields = set("environment account database version mode flags collector bucket pending revision operation deployment".split())
    # Existing no-bucket plans need no additional field.
    require(set(p) == fields | {"r2_jurisdiction"} or (set(p) == fields and p["bucket"] == ""))
    require(p.get("r2_jurisdiction", "") in (("eu", "default") if p["bucket"] else ("",)))
    require(p["environment"] == "production" and p["operation"] in ("deploy", "verify"))
    require(re.fullmatch("[0-9a-f]{32}", p["account"]))
    for key in ("database", "version", "deployment"):
        require(str(uuid.UUID(p[key])) == p[key])
    require(type(p["revision"]) is int and p["revision"] > 0)
    require(p["mode"] in ("closed", "owner_only", "private", "public"))
    require(set(p["flags"]) == FLAGS and set(p["flags"].values()) <= {"true", "false"})
    require(p["collector"] in ("", "1.2.0"))
    if any(v == "true" for k, v in p["flags"].items() if k.startswith("HERALD")):
        require(p["collector"])
    require(p["bucket"] == "" or re.fullmatch("[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", p["bucket"]))
    require(p["bucket"] or p["flags"]["NCPE_TERRAIN_ENABLED"] == "false")
    require(isinstance(p["pending"], list) and (p["operation"] == "deploy" or not p["pending"]))


def bindings(p, items):
    b = {x["name"]: x for x in items}
    secrets = {"DISCORD_CLIENT_SECRET", "OWNER_DISCORD_ID", "IDENTITY_HMAC_SECRET", "PRIVACY_CONTACT_EMAIL"}
    if p["mode"] == "owner_only":
        secrets.add("OWNER_TEST_SECRET")
    if p["flags"]["HERALD_SCHEDULER_ENABLED"] == "true":
        secrets.add("HERALD_SECRET")
    if p["flags"]["HERALD_READ_ENABLED"] == "true":
        secrets.add("HERALD_READ_SECRET")
    for name in secrets:
        require(b.get(name,{}).get("type") == "secret_text", "required encrypted binding missing or wrong type")
    require(b["DB"]["type"] == "d1" and b["DB"]["id"] == p["database"], "D1 binding ID mismatch")
    require(b["NCAM_VERSION"]["type"] == "version_metadata" and b["ASSETS"]["type"] == "assets")
    require(re.fullmatch("[0-9]{17,20}", b["DISCORD_CLIENT_ID"]["text"]))
    expected = dict(p["flags"], NCAM_ACCESS_MODE=p["mode"])
    allowed = {"DB", "NCAM_VERSION", "ASSETS", "DISCORD_CLIENT_ID", "HERALD_SECRET",
               "OWNER_TEST_SECRET", "HERALD_READ_SECRET"} | secrets
    if p["collector"]:
        expected["HERALD_APPROVED_COLLECTOR_VERSION"] = p["collector"]
    if p["bucket"]:
        allowed.add("TERRAIN")
        require(b["TERRAIN"]["type"] == "r2_bucket" and b["TERRAIN"]["bucket_name"] == p["bucket"], "R2 binding mismatch")
        # Cloudflare omits this optional binding field for unrestricted buckets.
        # The independent bucket lookup below must still explicitly confirm default.
        require(b["TERRAIN"].get("jurisdiction", "default") == p["r2_jurisdiction"], "R2 jurisdiction mismatch")
    require(len(b) == len(items) and set(b) <= allowed | set(expected), "duplicate or unexpected binding")
    for k, v in expected.items():
        require(b[k]["type"] == "plain_text" and b[k]["text"] == v, "policy variable mismatch: " + k)


# Compare security-critical DDL against an offline replay of this exact tree.
def integrity(query, migrations):
    check, = query("PRAGMA quick_check")
    require(list(check.values()) == ["ok"])
    require(not query("PRAGMA foreign_key_check"))
    schema = "SELECT name,sql FROM sqlite_master WHERE type IN ('table','trigger','view','index') AND sql IS NOT NULL"
    actual = {r["name"]: r["sql"] for r in query(schema)}
    with sqlite3.connect(":memory:") as local:
        for path in migrations:
            local.executescript(path.read_text(encoding="utf8"))
        for name, sql in local.execute(schema):
            require(actual.get(name,"").replace("\r\n","\n").strip() == sql.strip())
    for sql in [
        """SELECT 1 FROM ncpa_properties p WHERE
        NOT EXISTS(SELECT 1 FROM ncpa_chunks c WHERE c.property_id=p.id AND c.world=p.world)
        OR (occupied=0 AND EXISTS(SELECT 1 FROM ncpa_residents r WHERE r.property_id=p.id))""",
        """WITH latest AS (SELECT property_id,lower(username) k,event,
        row_number() OVER(PARTITION BY property_id,lower(username) ORDER BY sequence DESC) n FROM ncpa_history)
        SELECT 1 FROM latest l FULL OUTER JOIN ncpa_residents r ON r.property_id=l.property_id AND r.username_key=l.k
        WHERE l.n IS NULL OR (l.n=1 AND (event='assign')<>(r.property_id IS NOT NULL))""",
        """SELECT 1 FROM ncpa_history h WHERE NOT EXISTS(SELECT 1 FROM ncpa_properties WHERE id=h.property_id)
        AND NOT EXISTS(SELECT 1 FROM ncpa_archive WHERE property_id=h.property_id)""",
        """SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM ncpa_residence_sequence WHERE singleton=1 AND last_number>=
        (SELECT coalesce(max(cast(substr(name,12) AS INTEGER)),0) FROM
        (SELECT name FROM ncpa_properties UNION ALL SELECT property_name FROM ncpa_history
        UNION ALL SELECT property_name FROM ncpa_archive) WHERE name GLOB 'Residence #[0-9]*'))""",
        """SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM herald WHERE id=1 AND json_type(roster)='array')""",
        "SELECT 1 FROM maintenance_ticket",
    ]:
        require(not query(sql + " LIMIT 1"))


WRANGLER_VERSION = "4.177.0"


def wrangler_command():
    """Resolve once before approval. Never run npm with a Cloudflare token."""
    binary = shutil.which("wrangler")
    if binary:
        return [binary]
    npx = shutil.which("npx.cmd")
    node = shutil.which("node.exe")
    require(npx and node)
    # npm's libnpmexec keys a single exact spec by the first 16 hex
    # characters of its SHA-512. Never search arbitrary cached packages,
    # run an npm install, or pass Cloudflare tokens through a command shim.
    cache = os.environ.get("npm_config_cache")
    root = Path(cache) if cache else Path(os.environ["LOCALAPPDATA"]) / "npm-cache"
    require(root.is_absolute())
    spec = "wrangler@" + WRANGLER_VERSION
    key = hashlib.sha512(spec.encode()).hexdigest()[:16]
    package = root / "_npx" / key / "node_modules" / "wrangler"
    require(package.resolve().is_relative_to(root.resolve()))
    manifest = json.loads((package / "package.json").read_text(encoding="utf-8"))
    require(manifest["name"] == "wrangler" and manifest["version"] == WRANGLER_VERSION)
    entry = package / "bin" / "wrangler.js"
    require(entry.is_file() and entry.resolve().is_relative_to(package.resolve()))
    return [node, str(entry)]


class Cloud:
    def __init__(self, plan, directory):
        self.p = plan
        self.cwd = directory
        self.db = "/d1/database/" + plan["database"]
        self.worker = "/workers/scripts/ncam-api"
        self.files = sorted((directory / "migrations").glob("*.sql"))
        self.base = "https://api.cloudflare.com/client/v4/accounts/" + plan["account"]

    def cf(self, path, body=None, *, merge=False):
        token = "NCAM_DB_TOKEN" if path.startswith("/d1/") else "NCAM_DEPLOY_TOKEN"
        label = ("D1" if path.startswith("/d1/") else "stage version" if merge else
                 "read version" if "/versions/" in path else "route deployment" if body else
                 "read deployments" if path.endswith("/deployments") else "Worker settings")
        try:
            code, _, raw = request(self.base + path, token, body, merge=merge)
        except (OSError, TimeoutError):
            raise Invariant(label + " transport failure") from None
        if code == 404 and label == "read version" and body is None:
            raise VersionNotFound("read version HTTP 404")
        require(code == 200, f"{label} HTTP {int(code)}")
        try:
            result = json.loads(raw)
            require(result["success"] is True, label + " HTTP 200 success flag false")
            return result["result"]
        except (KeyError, TypeError, json.JSONDecodeError, UnicodeError):
            raise Invariant(label + " HTTP 200 invalid response envelope") from None

    def query(self, sql, *params):
        row, = self.cf(self.db + "/query", {"sql": sql, "params": params})
        require(row["success"])
        return row["results"]

    def r2(self, suffix="", limit=65536):
        jurisdiction = self.p["r2_jurisdiction"]
        require(self.p["bucket"] and jurisdiction in ("eu", "default"))
        url = self.base + "/r2/buckets/" + self.p["bucket"] + suffix
        code, _, raw = request(url, "NCAM_R2_READ_TOKEN", limit=limit, r2_jurisdiction=jurisdiction)
        require(code == 200, f"R2 read HTTP {int(code)}")
        return raw

    def check_bucket(self):
        if self.p["bucket"]:
            data = json.loads(self.r2())
            require(data["success"] is True)
            bucket = data["result"]
            require(bucket["name"] == self.p["bucket"] and
                    bucket.get("jurisdiction") == self.p["r2_jurisdiction"])

    def check_ingress(self):
        # The fixed health probes require a separately authorized workers.dev
        # endpoint. Never use a routine deploy to bring an isolated Worker online.
        subdomain = self.cf(self.worker + "/subdomain")
        require(subdomain["enabled"] is True and subdomain["previews_enabled"] is False)

    def target(self, version):
        deployment, settings = self.check_serving_target(version)
        bindings(self.p, settings["bindings"])
        return deployment

    def check_serving_target(self, version):
        db = self.cf(self.db)
        require(db["name"] == "ncam-db" and db["uuid"] == self.p["database"])
        deployments = self.cf(self.worker + "/deployments")["deployments"]
        current = deployments[0]
        v, = current["versions"]
        require(v["percentage"] == 100 and v["version_id"] == version, "active version or traffic split changed")
        settings = self.cf(self.worker + "/settings")
        self.check_bucket()
        self.check_ingress()
        require(not settings.get("logpush") and not settings.get("tail_consumers")
                and not (settings.get("observability") or {}).get("enabled"))
        return current["id"], settings

    def ledger(self, pending):
        applied = [r["name"] for r in self.query("SELECT name FROM d1_migrations ORDER BY id")]
        require(applied == [f.name for f in self.files[:len(applied)]])
        require([{"name": f.name, "sha256": digest(f.read_bytes())}
                 for f in self.files[len(applied):]] == pending)

    def bookmark(self):
        value = self.cf(self.db + "/time_travel/bookmark")["bookmark"]
        require(isinstance(value, str) and 0 < len(value) < 512)
        return value

    def references(self):
        row, = self.query("""SELECT active,revision,working_revision,layers FROM ncpa_terrain_state
            JOIN ncpa_terrain_versions ON id=active WHERE singleton=1""")
        row["layers"] = json.loads(row["layers"])
        require(len(set(row["layers"])) == len(row["layers"]) <= 128)
        return row

    def terrain(self, refs):
        for layer in refs["layers"]:
            require(self.p["bucket"] and re.fullmatch(r"[A-Za-z0-9_-]{43}", layer))
            r, = self.query("SELECT width,height,expected FROM ncpa_terrain_regions WHERE id=? AND status='published'", layer)
            expected = {(level, x, z) for level in range(8)
                        for x in range(1 + (r["width"]-1)//(256 << level))
                        for z in range(1 + (r["height"]-1)//(256 << level))}
            require(len(expected) == r["expected"] <= 512)
            for offset in range(0, r["expected"], 64):
                for t in self.query("""SELECT level,tx,tz,digest,bytes,ready FROM ncpa_terrain_tiles
                    WHERE region_id=? ORDER BY level,tx,tz LIMIT 64 OFFSET ?""", layer, offset):
                    key = t["digest"]
                    require(t["ready"] == 1 and re.fullmatch("[0-9a-f]{64}", key))
                    l, x, z = t["level"], t["tx"], t["tz"]
                    expected.remove((l, x, z))
                    raw = self.r2(f"/objects/caeldun/v1/{layer}/{l}/{x}/{z}/{key}.png", limit=300000)
                    require(len(raw) == t["bytes"] and digest(raw) == key)
            require(not expected)

    def configuration(self, *, serving=False):
        validate(self.p)
        config = (self.cwd / "wrangler.example.toml").read_text()
        # No [vars] overrides. Retain the checked live variables, including access mode.
        config = config.split("[vars]")[0] + "[[d1_databases]]" + config.split("[[d1_databases]]")[1]
        config += '\ndatabase_id = "' + self.p["database"] + '"\n'
        if self.p["bucket"]:
            config += '[[r2_buckets]]\nbinding="TERRAIN"\nbucket_name="' + self.p["bucket"] + '"\n'
            if self.p["r2_jurisdiction"] == "eu":
                config += 'jurisdiction = "eu"\n'
        require(config.count("workers_dev = false") == 1 and "preview_urls = false" in config)
        if serving:
            self.check_ingress()
            config = config.replace("workers_dev = false", "workers_dev = true")
        return config

    def wrangler(self, *args):
        config = self.configuration(serving=args[0] == "deploy")
        (self.cwd / "release.toml").write_text(config)
        env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "TEMP", "TMP", "ComSpec", "PATHEXT") if k in os.environ}
        env.update(CI="true", HOME=str(self.cwd.parent), USERPROFILE=str(self.cwd.parent), WRANGLER_SEND_METRICS="false",
                   WRANGLER_LOG_PATH=str(self.cwd.parent / "private.log"))
        if not hasattr(self, "_wrangler"):
            command = wrangler_command()
            probe = subprocess.run([*command, "--version"], cwd=self.cwd, env=env,
                                   stdin=subprocess.DEVNULL, capture_output=True, timeout=60, check=True)
            require(probe.stdout.decode().strip() == WRANGLER_VERSION)
            self._wrangler = command
        if args == ("--version",):
            return WRANGLER_VERSION
        token = "NCAM_DB_TOKEN" if args[0] == "d1" else "NCAM_DEPLOY_TOKEN"
        env.update(CLOUDFLARE_API_TOKEN=credential(token), CLOUDFLARE_ACCOUNT_ID=self.p["account"])
        result = subprocess.run([*self._wrangler, *args, "--config", "release.toml"],
                                cwd=self.cwd, env=env, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=900, check=True)
        return result.stdout.decode()

    def deploy(self):
        output = self.wrangler("deploy", "--keep-vars")
        version, = re.findall(r"Current Version ID: ([0-9a-f-]{36})", output)
        return str(uuid.UUID(version))

    def health(self, version):
        code, headers, raw = request(HOST + "/health")
        require(code == 200 and headers["X-NCAM-Version"] == version and json.loads(raw) == {"ok": True})

    def verify(self, version, refs):
        self.ledger([])
        integrity(self.query, self.files)
        require(self.references() == refs)
        self.terrain(refs)
        self.health(version)
        code, headers, _ = request(HOST + "/api/session")
        # Owner windows are inactive until the final verified epoch change.
        mode = "closed" if self.p["mode"] in ("owner_only","private") else self.p["mode"]
        require(headers["X-NCAM-Access-Mode"] == mode)
        require(code == (503 if mode == "closed" else 401))
        for path in ["/market/", "/plots/", "/api/admin/users", "/api/maintenance"]:
            require(request(HOST + path)[0] == code)
        require(request(HOST + "/api/modules/nctc/edit-check", body={})[0] == 503)


def run(api, save, sleep=time.sleep):
    p = api.p
    job = str(uuid.uuid4())
    deploy = p["operation"] == "deploy"
    version = p["version"]
    stage = "target and migration ledger"
    record = dict(plan=p, job=job)
    claimed = False

    def mark(name):
        nonlocal stage
        stage = name
        print(stage, flush=True)
        save(dict(record, stage=name))

    def cas(sql, *values):
        rows = api.query(sql + " RETURNING revision", *values)
        require(len(rows) == 1, "maintenance revision, job or phase changed")
        row, = rows
        return row["revision"]

    try:
        mark(stage)
        require(api.target(version) == p["deployment"])
        api.ledger(p["pending"])
        mark("exclusive maintenance claim")
        claimed = True  # even a lost acknowledgement must attempt to latch this job
        transition = getattr(api, "transition", False)
        if transition and api.closing:
            # Explicit immediate revocation. Never use this for enabling access.
            require(api.desired["mode"] == "closed" and (api.failed_close or p["mode"] in ("owner_only", "private", "public")))
            if transition and api.change["action"]=="recover70":
                incident = api.check_recovery()
                rev = cas("""UPDATE maintenance SET phase='active',job=?,revision=revision+1
                    WHERE revision=70 AND job=? AND release=? AND phase='failed' AND deadline IS NULL
                    AND epoch=? AND EXISTS(SELECT 1 FROM owner_window WHERE version=? AND seconds=1800
                    AND expires=?) AND NOT EXISTS(SELECT 1 FROM owner_access)""",
                    job,incident["job"],version,incident["epoch"],version,incident["expires"])
            elif getattr(api, "recovery", None):
                api.check_recovery()
                rev = cas("""UPDATE maintenance SET phase='active',job=?,revision=revision+1
                    WHERE revision=? AND job=? AND release=? AND phase='failed' AND deadline IS NULL
                    AND NOT EXISTS(SELECT 1 FROM owner_window)""",
                    job, p["revision"], api.recovery["job"], version)
            elif api.failed_close:
                rev = cas("""UPDATE maintenance SET phase='active',job=?,revision=revision+1
                    WHERE revision=? AND phase='failed'""", job, p["revision"])
            else:
                rev = cas("""UPDATE maintenance SET phase='active',deadline=NULL,job=?,revision=revision+1
                    WHERE revision=? AND job='' AND release=? AND phase IN ('normal','scheduled')
                    AND EXISTS(SELECT 1 FROM maintenance_status)""", job, p["revision"], version)
        elif transition and api.change["action"]=="owner":
            # The serving site is already closed: nobody needs a warning.
            # Still take the same exclusive maintenance fence before uploading.
            require(p["mode"]=="closed" and api.desired["mode"]=="private")
            rev = cas("""UPDATE maintenance SET phase='active',deadline=NULL,job=?,revision=revision+1
                WHERE revision=? AND job='' AND release=? AND phase='normal'
                AND NOT EXISTS(SELECT 1 FROM owner_window)""", job,p["revision"],version)
        elif deploy:
            warning = 300
            if transition and api.change["action"]=="update":
                warning = api.change.get("warning_seconds",300)
                require(type(warning) is int and warning in (0,300))
                record["warning_seconds"] = warning
            rev = cas("""UPDATE maintenance SET job=?,revision=revision+1,
                phase=CASE WHEN phase='normal' THEN 'scheduled' ELSE phase END,
                deadline=CASE WHEN phase='normal' THEN unixepoch()+? ELSE deadline END
                WHERE revision=? AND job='' AND release=? AND phase IN ('normal','scheduled')
                AND EXISTS(SELECT 1 FROM maintenance_status)""", job, warning, p["revision"], version)
            mark("five-minute warning" if warning else "immediate maintenance")
            for _ in range(75):
                row, = api.query("SELECT phase FROM maintenance_status WHERE job=? AND revision=?", job, rev)
                if row["phase"] == "active":
                    break
                require(row["phase"] == "scheduled")
                sleep(5)
            mark("lock and fence")
            rev = cas("""UPDATE maintenance SET phase='active',deadline=NULL,revision=revision+1
                WHERE job=? AND revision=? AND deadline<=unixepoch()""", job, rev)
        else:
            rev = cas("""UPDATE maintenance SET phase='active',deadline=NULL,job=?,revision=revision+1
                WHERE revision=? AND (phase='failed' OR (phase='active' AND job='bootstrap')
                OR (phase='scheduled' AND deadline<=unixepoch() AND job=''))""", job, p["revision"])
        mark("locked recovery checkpoint")
        require(api.target(version) == p["deployment"])
        record["bookmark"] = api.bookmark()
        mark("terrain references")
        record["terrain"] = api.references()
        mark("private object verification")
        api.terrain(record["terrain"])
        if transition:
            mark("invalidate sessions and OAuth states")
            rev = cas("""UPDATE maintenance SET epoch=epoch+1,revision=revision+1
                WHERE phase='active' AND job=? AND revision=?""", job, rev)
            api.empty_auth()
        if deploy:
            if transition and api.change["action"]=="update":
                api.rollout_guard()
            mark("migration review")
            api.ledger(p["pending"])
            if p["pending"]:
                mark("apply reviewed migrations")
                api.wrangler("d1", "migrations", "apply", "ncam-db", "--remote")
            api.ledger([])
            mark("deploy approved Worker")
            require(api.target(version) == p["deployment"])
            if transition:
                def checkpoint(**fields):
                    record.update(fields)
                    mark("version and routing checkpoint")
                def route_fence():
                    require(api.query("""SELECT 1 FROM maintenance WHERE phase='active'
                        AND revision=? AND job=? AND release=?""", rev, job, api.change["initial_release"]),
                        "maintenance fence changed before deployment")
                api.route_fence = route_fence
                api.checkpoint = checkpoint
            version = api.deploy()
            require(version != p["version"])
        record["candidate"] = version
        mark("verification pending")
        rev = cas("""UPDATE maintenance SET phase='verifying',revision=revision+1
            WHERE job=? AND revision=? AND phase='active'""", job, rev)
        deployment = api.target(version)
        if transition:
            require(deployment != p["deployment"])
            record["candidate_deployment"] = deployment
            mark("candidate bindings and acceptance checks")
            api.stage_window(version, job, rev)
        api.verify(version, record["terrain"])
        require(api.target(version) == deployment)
        if transition:
            api.empty_auth()
        mark("verified, conditional reopen")
        reopened = cas("""UPDATE maintenance SET phase='normal',release=?,job='',revision=revision+1,epoch=epoch+1
            WHERE job=? AND revision=? AND phase='verifying'""", version, job, rev)
        if transition:
            api.confirmed_revision = reopened
            api.confirmed_version = version
    except BaseException as error:
        if isinstance(error, Invariant):
            print("Check failed:", error, file=sys.stderr)
        print("Stopped during " + stage + ". Inspect the lock before retrying.", file=sys.stderr)
        if claimed:
            api.query("""UPDATE maintenance SET phase='failed',deadline=NULL,revision=revision+1
                WHERE job=? AND phase IN ('scheduled','active','verifying')""", job)
        raise
    print("Verified and reopened under approved access policy.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--approve-production", required=True)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--plan-sha256", required=True)
    parser.add_argument("--record", type=Path, required=True)
    args = parser.parse_args()
    sha = args.approve_production
    require(sys.version_info >= (3, 12) and re.fullmatch("[a-f0-9]{40}", sha))
    for path in (args.plan, args.record):
        require(not path.resolve().is_relative_to(ROOT))
    raw = args.plan.read_bytes()
    require(digest(raw) == args.plan_sha256)
    plan = json.loads(raw)
    validate(plan)
    require(plan["mode"] not in ("owner_only","private"))  # use reviewed policy workflow
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT).decode().strip() == sha)
    require(not subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT))
    run_id = ci(sha)
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        archive = folder / "source.tar"
        subprocess.run(["git", "archive", sha, "-o", str(archive)], cwd=ROOT, check=True)
        with tarfile.open(archive) as tar:
            tar.extractall(folder, filter="data")
        api = Cloud(plan, folder / "ncam-api")
        if plan["operation"] == "deploy":
            api.wrangler("--version")
        with args.record.open("x", encoding="utf8") as log:
            def save(data):
                print(json.dumps(dict(data, sha=sha, ci=run_id)), file=log, flush=True)
                os.fsync(log.fileno())
            run(api, save)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Release stopped. Check preflight, last stage and protected recovery journal. No automatic rollback.")

"""Find customers: the link between the platform admin and the zennly-leads search tool on this computer (ZNLY-468).

    PY=~/Projects/temp/zennly-leads/gmaps-scraper/.venv/bin/python3
    $PY scripts/find-customers/worker.py import     copy everything the tool has found into the database (safe to repeat)
    $PY -m playwright install chromium              once, and again if a search says the browser is missing
    $PY scripts/find-customers/worker.py run        keep this open: runs the searches started in the platform admin

It signs in as a platform admin. The password is typed each time and never saved.
--env picks the database (default .env.development.local, the local one). --tool is the zennly-leads folder.
"""
import argparse
import getpass
import json
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

STATUS = {"new": "To contact", "contacted": "Contacted", "replied": "Replied", "demo": "Demo", "customer": "Customer", "no": "Said no"}
REPO = Path(__file__).resolve().parents[2]


SLOW_DOWN = "Google asked us to slow down. Wait a few hours before trying again."


def plain(error):
    """An error in words the person at the platform admin can act on."""
    text = str(error)
    if "Executable doesn't exist" in text or "playwright install" in text:
        return "The search tool's browser is not installed on the search computer. Run there: python3 -m playwright install chromium (in the tool's .venv)."
    return (text.strip().splitlines() or ["Something went wrong."])[0][:300]


class Stopped(Exception):
    """A person pressed Stop."""


class Api:
    def __init__(self, env_file):
        env = {}
        for f in (REPO / ".env.local", Path(env_file)):  # like Vite: the chosen file wins, the rest comes from .env.local
            if f.exists():
                env.update(line.strip().split("=", 1) for line in f.read_text().splitlines() if "=" in line and not line.startswith("#"))
        self.url, self.key = env["VITE_SUPABASE_URL"].strip("\"'"), env["VITE_SUPABASE_ANON_KEY"].strip("\"'")
        self.token = self.refresh = None
        self.until = 0

    def _post(self, path, body, token=None):
        req = urllib.request.Request(self.url + path, json.dumps(body).encode(), {
            "apikey": self.key, "Authorization": f"Bearer {token or self.key}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "ignore")
            try:
                found = json.loads(text)
                text = found.get("message") or found.get("msg") or found.get("error_description") or text
            except ValueError:
                pass
            if e.code >= 500:                      # the server is having a moment: the caller may try again
                raise ConnectionError(text) from None
            raise SystemExit(f"The database refused: {text}") from None

    def _session(self, grant, body):
        s = self._post(f"/auth/v1/token?grant_type={grant}", body)
        self.token, self.refresh, self.until = s["access_token"], s["refresh_token"], time.time() + s["expires_in"] - 120

    def login(self, email):
        self._session("password", {"email": email, "password": getpass.getpass(f"Password for {email}: ")})

    def rpc(self, fn, **args):
        if time.time() > self.until:
            self._session("refresh_token", {"refresh_token": self.refresh})
        return self._post(f"/rest/v1/rpc/{fn}", args, self.token)


# ---------- what the tool found -> rows for the database ----------
def rows_of(conn, where="1=1", args=()):
    rows = conn.execute(f"SELECT * FROM businesses WHERE {where} ORDER BY id", args).fetchall()
    ids = {r["id"] for r in rows}
    more = {}
    for b in conn.execute("SELECT business_id, branch_name, address, phone, city FROM branches ORDER BY id"):
        if b["business_id"] in ids:
            more.setdefault(b["business_id"], []).append(b)
    return [{
        "source_id": r["id"], "name": r["business_name"].strip()[:200], "brand": r["brand"], "type": r["category"] or "other", "country": r["country"] or "NP", "area": r["area"], "city": r["city"],
        "address": r["address"], "phone": r["phone"], "email": r["email"], "website": r["website"], "instagram": r["instagram"], "facebook": r["facebook"], "software": r["platform_used"],
        "rating": r["rating"], "reviews": r["reviews_count"], "lat": r["lat"], "lng": r["lng"], "google_id": r["google_place_id"], "source_url": r["source_url"],
        "status": STATUS.get(r["status"], "To contact"), "created_at": r["first_seen"],
        "other_places": [{"name": b["branch_name"], "address": b["address"], "phone": b["phone"], "city": b["city"]} for b in more.get(r["id"], []) if b["address"] != r["address"]],
    } for r in rows]


def touches_of(conn):
    return [{"source_id": t["id"], "prospect": t["business_id"], "at": t["touched_at"], "channel": (t["channel"] or "Status").capitalize(), "status": STATUS.get(t["outcome"]), "note": t["note"]}
            for t in conn.execute("SELECT * FROM touches")]


def areas_of(conn, areas, grid):
    searched = {r[0] for r in conn.execute("SELECT DISTINCT area FROM cell_searches")}
    return [{"name": a["name"], "lat": a["lat"], "lng": a["lng"], "radius_m": a["radius_m"], "searched": a["name"] in searched,
             "spots": len(grid.cells_for_area(a["lat"], a["lng"], a["radius_m"]))} for a in areas.load()]


def parse_time(s):
    t = datetime.fromisoformat(s.replace(" ", "T"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)      # the tool stores UTC


def runs_of(conn):
    """One entry per search. How many were new sits in another table, logged within minutes of the last look."""
    logged = [(r["source"], parse_time(r["started_at"]), r["records_found"] or 0) for r in conn.execute("SELECT * FROM runs WHERE source LIKE 'gmaps:%'")]
    out = []
    for r in conn.execute("SELECT run_id, area, MIN(searched_at) a, MAX(searched_at) z, COUNT(*) n, SUM(results_found) seen FROM cell_searches GROUP BY run_id"):
        end = parse_time(r["z"])
        near = [x for x in logged if x[0] == f"gmaps:{r['area']}" and -5 <= (x[1] - end).total_seconds() <= 900]
        out.append({"source_key": f"tool:{r['run_id']}", "kind": "Google Maps", "place": r["area"], "step": r["n"], "seen": r["seen"] or 0,
                    "added": min(near, key=lambda x: x[1])[2] if near else 0, "created_at": parse_time(r["a"]).isoformat()})
    return out


def send(api, rows, **extra):
    new = 0
    for i in range(0, len(rows), 1000):
        new += api.rpc("platform_prospects_import", p_rows=rows[i:i + 1000])
        if len(rows) > 1000:
            print(f"  {min(i + 1000, len(rows))} of {len(rows)}")
    if extra:
        api.rpc("platform_prospects_import", p_rows=[], **extra)
    return new


# ---------- searches ----------
class Counted:
    """The tool's browser session, counting searches and places as they happen."""

    def __init__(self, inner, count):
        self.inner, self.count = inner, count

    def __enter__(self):
        self.s = self.inner.__enter__()
        return self

    def __exit__(self, *a):
        return self.inner.__exit__(*a)

    def search(self, *a, **k):
        urls = self.s.search(*a, **k)
        self.count["step"] += 1
        self.count["seen"] += len(urls)
        return urls

    def __getattr__(self, name):
        return getattr(self.s, name)


class Worker:
    def __init__(self, api, tool, db_path):
        self.api, self.tool, self.db_path = api, tool, db_path

    def report(self, run, **p):
        """Send progress; a lost connection never kills a search. Raises Stopped when a person pressed Stop."""
        try:
            stop = self.api.rpc("platform_prospect_worker_report", p_id=run["id"], p=p)
        except OSError as e:
            print(f"  could not send progress: {e}")
            return
        if stop and p.get("state", "Searching") == "Searching":
            raise Stopped

    def finish(self, run, **p):
        for wait in (0, 3, 10, 30):                   # the last report must arrive, or the search looks stuck
            time.sleep(wait)
            try:
                self.api.rpc("platform_prospect_worker_report", p_id=run["id"], p=p)
                return
            except (OSError, SystemExit) as e:
                print(f"  could not send the result, trying again: {e}")

    def handle(self, run):
        kind = {"Google Maps": self.google, "Instagram and Facebook": self.social, "Research": self.research, "Lookup": self.lookup, "Software": self.software}[run["kind"]]
        conn = self.tool["db"].connect(str(self.db_path))
        last_id = conn.execute("SELECT COALESCE(MAX(id), 0) FROM businesses").fetchone()[0]
        since = self.tool["db"]._now()
        try:
            end = kind(run, run["params"], lambda: conn.execute("SELECT COUNT(*) FROM businesses WHERE id > ?", (last_id,)).fetchone()[0])
        except Stopped:
            end = {"state": "Stopped"}
        except (Exception, SystemExit) as e:          # one failed search must not end the program
            blocked = type(e).__name__ == "Blocked"
            end = {"state": "Blocked by Google" if blocked else "Failed", "message": SLOW_DOWN if blocked else plain(e)}
        try:
            rows = rows_of(conn, "id > ? OR last_updated >= ?", (last_id, since))
            if rows:
                end["added"] = send(self.api, rows)
        except (OSError, SystemExit) as e:
            end = {**end, "state": "Failed", "message": f"The businesses are saved on the search computer but did not reach the database. Run the import. ({e})"[:300]}
        finally:
            conn.close()
        self.finish(run, **end)
        print(f"  {end['state']}. {end.get('added', 0)} new. {end.get('message') or ''}")

    def google(self, run, p, added):
        t, count = self.tool, {"step": 0, "seen": 0}
        runner = t["jobs"].Runner(self.db_path)
        inner = runner.session_factory
        runner.session_factory = lambda headed: Counted(inner(headed), count)
        area = next((a for a in t["areas"].load() if a["name"] == run["place"]), None)
        if not area:
            raise ValueError(f"{run['place']} is not in the search tool's list of places")
        total = len(t["grid"].cells_for_area(area["lat"], area["lng"], area["radius_m"])) * len(p["words"])
        runner.start(run["place"], p["words"], p.get("limit", 20), headed=p.get("watch", True))
        while runner.running():
            try:
                self.report(run, total=total, added=added(), **count)
            except Stopped:
                runner.stop()
            runner.wait(2)
        s = runner.snapshot()
        skipped = (s["stats"] or {}).get("skipped_cells", 0)
        message = plain(s["error"]) if s["error"] else (SLOW_DOWN if s["state"] == "blocked"
                                 else f"{skipped} searches skipped: done in the last 30 days." if skipped else None)
        return {"state": {"done": "Finished", "stopped": "Stopped", "blocked": "Blocked by Google"}.get(s["state"], "Failed"), "total": total, "message": message, **count}

    def social(self, run, p, added):
        words = p["words"][:4]
        seen = 0
        for i, w in enumerate(words):
            self.report(run, step=i, total=len(words), seen=seen, added=added())
            seen += len(self.tool["social"].find(w, run["place"], save=True, log=print, db_path=self.db_path))
        return {"state": "Finished", "step": len(words), "total": len(words), "seen": seen}

    def research(self, run, p, added):
        limit = max(1, min(int(p.get("limit", 30)), 60))
        n = [0]

        def log(m):
            if m.split("/")[0].isdigit():             # "3/30 Name: score 70"
                n[0] = int(m.split("/")[0])
                self.report(run, step=n[0], total=limit, seen=n[0])
        self.report(run, step=0, total=limit)
        rows, _ = self.tool["research"].run(self.db_path, "NP", limit, log=log)
        keep = ("name", "category", "location", "booking_process", "public_phone", "score", "why_potential_customer")
        return {"state": "Finished", "step": len(rows), "total": len(rows), "seen": len(rows),
                "result": [{k: r.get(k) for k in keep} for r in sorted(rows, key=lambda r: -r["score"])]}

    def lookup(self, run, p, added):
        found = self.tool["lookup"].find(p["query"], self.tool["jobs"].Runner(self.db_path).session_factory, region="nepal" if p.get("region") == "nepal" else "valley")
        for b in found["brands"]:
            for x in b["branches"]:
                x["type"] = self.tool["parse"].categorize(x.pop("categories", None) or []) or None
        return {"state": "Finished", "result": found}

    def software(self, run, p, added):
        scan = self.tool["software"].Scanner(self.db_path)
        scan.start(p["name"], p.get("site"), p["country"])
        while scan.running():
            s = scan.snapshot()
            try:
                self.report(run, step=s["checked"], total=s["total"], seen=s["found"])
            except Stopped:
                scan.stop()
            scan.wait(2)
        s = scan.snapshot()
        found = [{"key": c["key"], "id": c["id"], "name": c["name"], "website": c["website"], "where": c["where"], "why": c["evidence"]["text"]}
                 for c in s["candidates"] if not c["platform"]]
        return {"state": {"done": "Finished", "stopped": "Stopped"}.get(s["state"], "Failed"), "step": s["checked"], "total": s["total"], "seen": s["found"],
                "message": s["error"], "result": found[:500]}


def load_tool(folder):
    sys.path[:0] = [str(folder / "gmaps-scraper"), str(folder)]
    from gmaps import areas, config, grid, jobs, lookup, research, social, software
    from gmaps.collect import parse
    import db
    return {"areas": areas, "config": config, "grid": grid, "jobs": jobs, "lookup": lookup, "research": research, "social": social, "software": software, "parse": parse, "db": db}


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", choices=["import", "run"])
    a.add_argument("--env", default=str(REPO / ".env.development.local"))
    a.add_argument("--tool", default=str(Path.home() / "Projects/temp/zennly-leads"))
    a.add_argument("--email")
    o = a.parse_args()
    folder = Path(o.tool).expanduser()
    db_path = folder / "leads.db"
    if not db_path.exists():
        raise SystemExit(f"No leads.db in {folder}")
    api = Api(o.env)
    print(f"Database: {api.url}")
    if o.what == "import" and not any(h in api.url for h in ("127.0.0.1", "localhost")):
        if input("This is a shared database. Type yes to copy the businesses there: ").strip().lower() != "yes":
            raise SystemExit("Nothing was copied.")
    api.login(o.email or input("Platform admin email: ").strip())
    tool = load_tool(folder)
    if o.what == "import":
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        rows = rows_of(conn)
        new = send(api, rows, p_touches=touches_of(conn), p_areas=areas_of(conn, tool["areas"], tool["grid"]), p_runs=runs_of(conn))
        print(f"Done: {len(rows)} businesses, {new} of them new.")
        return
    worker = Worker(api, tool, db_path)
    print("Ready. Keep this window open. Press Ctrl+C to stop.")
    while True:
        try:
            run = api.rpc("platform_prospect_worker_next")
            if run:
                print(f"{datetime.now():%H:%M} {run['kind']}: {run['place'] or ''}")
                worker.handle(run)
        except OSError as e:                          # laptop asleep or offline: keep trying
            print(f"No connection, trying again: {e}")
            time.sleep(20)
        time.sleep(3)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")

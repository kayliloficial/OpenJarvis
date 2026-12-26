import asyncio
import base64
import http.client
import json
import threading
import unittest
from types import SimpleNamespace
from unittest import mock

import build_html
import server

MAIL = "jane.doe@example.com"
XON = {"ExposedBreaches": {"breaches_details": [
    {"breach": "Canva", "xposed_date": "2019", "xposed_data": "Email addresses;Passwords",
     "xposed_records": 137000000, "domain": "canva.com", "details": "<img src=x onerror=alert(1)>"},
    {"breach": "Deezer", "xposed_date": "2022", "xposed_data": "Email addresses;Names"}]}}
LEAK = {"success": True, "found": 2, "fields": ["password"],
        "sources": [{"name": "Canva.com", "date": "2019-05"}, {"name": "Dropbox", "date": "2012-07"}]}
COMMITS = {"total_count": 1, "items": [{
    "commit": {"author": {"name": "Jane", "date": "2024-01-02T00:00:00Z"}},
    "author": {"login": "janedev"}, "html_url": "https://github.com/a/b/commit/1",
    "repository": {"full_name": "a/b"}}]}


def fake(url, headers=None):
    def js(data, code=200):
        return code, json.dumps(data).encode(), "application/json"
    if "breach-analytics" in url:
        return js(XON)
    if "leakcheck" in url:
        return js(LEAK)
    if "hudsonrock" in url:
        return js({"stealers": []})
    if "search/commits" in url:
        return js(COMMITS)
    if "search/users" in url:
        return js({"items": []})
    if "registry.npmjs" in url:
        return js({"objects": []})
    if "resolve?" in url:
        return js({"Status": 0, "Answer": [{"type": 15, "data": "10 mx.example.com."}]}
                  if "type=MX" in url else {"Status": 0})
    if "gitlab.com" in url:
        return js([])
    if "keybase" in url:
        return js({"them": [None]})
    if "dev.to" in url:
        raise server.SourceError("injoignable")
    if "janedev/social_accounts" in url:
        return js([{"provider": "linkedin", "url": "https://www.linkedin.com/in/janedev"}])
    if "api.github.com/users/janedev" in url:
        return js({"login": "janedev", "name": "Jane D.", "twitter_username": "jane_x"})
    return js({}, 404)


class ScanTest(unittest.TestCase):
    def run_scan(self, fetch=fake):
        def row(site, email):
            return {"site": site, "state": "found" if site == "Spotify" else "none"}
        with (mock.patch.object(server, "fetch", fetch), mock.patch.object(server, "_modules", []),
              mock.patch.object(server, "check_account", row)):
            return list(server.scan(MAIL))

    def test_full_scan(self):
        ev = self.run_scan()
        self.assertEqual({e["id"] for e in ev if e["type"] == "source" and e["status"] == "error"}, set())
        done = ev[-1]
        self.assertEqual([b["name"] for b in done["breaches"]], ["Deezer", "Canva", "Dropbox"])
        self.assertEqual(done["breaches"][1]["sources"], ["XposedOrNot", "LeakCheck"])
        self.assertTrue(done["password"])
        self.assertEqual(done["score"], 43)  # 3 fuites, mot de passe, GitHub
        prof = {(p["site"], p["handle"]): p["state"] for p in ev if p["type"] == "profile"}
        self.assertEqual(prof["GitHub", "janedev"], "found")
        self.assertEqual(prof["GitLab", "janedev"], "none")
        self.assertEqual(prof["Keybase", "janedev"], "none")
        self.assertEqual(prof["DEV", "janedev"], "error")

    def test_offline_is_not_reassuring(self):
        def down(url, headers=None):
            raise server.SourceError("injoignable")
        done = self.run_scan(down)[-1]
        self.assertIsNone(done["score"])
        self.assertEqual(len(done["failed"]), 10)

    def test_rate_limit_and_changed_format_are_errors(self):
        for answer in ((429, b"", ""), (200, b"[1]", ""), (200, b"<html>", ""), (503, b"", "")):
            ev = self.run_scan(lambda u, h=None, a=answer: a)
            states = {e["id"]: e["status"] for e in ev if e["type"] == "source"}
            self.assertEqual(states["xon"], "error", answer)
            self.assertEqual(states["leakcheck"], "error", answer)

    def test_accounts_use_a_control_address(self):
        def run(test):
            with mock.patch.dict(server.ACCOUNT_SITES, {"S": test}):
                return server.check_account("S", MAIL)["state"]
        self.assertEqual(run(lambda e: e == MAIL), "found")
        self.assertEqual(run(lambda e: False), "none")
        self.assertEqual(run(lambda e: True), "error")  # dit oui à tout le monde
        self.assertEqual(run(lambda e: None), "error")
        self.assertIn({"type": "account", "site": "Spotify", "state": "found"}, self.run_scan())

    def test_module_list(self):
        def answer(status, **extra):
            return SimpleNamespace(status=SimpleNamespace(name=status), extra=extra, url="https://s.test", media={})

        async def real(mail):
            return answer("TAKEN", username="jane", name="Jane") if mail == MAIL else answer("AVAILABLE")

        async def liar(mail):
            return answer("TAKEN")

        def broken(mail):
            raise RuntimeError

        rows = []
        mods = [("etsy", "shopping", real), ("liar", "news", liar), ("broken", "dev", broken)]
        with mock.patch.object(server, "_modules", mods):
            asyncio.run(server.run_modules(MAIL, rows.append))
        by = {r["site"]: r for r in rows}
        self.assertEqual([by[k]["state"] for k in ("Etsy", "Liar", "Broken")], ["found", "error", "error"])
        self.assertEqual(by["Etsy"]["fields"], [["Pseudo", "jane"], ["Nom", "Jane"]])

    def test_noisy_and_private_sites_are_left_out(self):
        try:
            from user_scanner.core import helpers
        except ImportError:
            self.skipTest("user-scanner absent")
        noisy = {n.replace(".", "_") for n in helpers.LOUD_MODULES["email"]}
        names = {n for n, _, _ in server.scanner_modules()}
        self.assertGreater(len(names), 100)
        self.assertFalse(names & (noisy | server.PRIVATE_SITES))
        self.assertFalse({c for _, c, _ in server.scanner_modules()} & server.PRIVATE_CATEGORIES)

    def test_images_never_reach_internal_hosts(self):
        inside = [(2, 1, 6, "", ("169.254.169.254", 443))]
        with (mock.patch.object(server.socket, "getaddrinfo", return_value=inside),
              mock.patch.object(server.urllib.request, "build_opener", side_effect=AssertionError)):
            self.assertEqual(server.fetch_image("https://intern.test/a.png"), "")
        self.assertEqual(server.fetch_image("http://example.com/a.png"), "")
        self.assertEqual(server.fetch_image("file:///etc/passwd"), "")

    def test_rdap(self):
        data = {"events": [{"eventAction": "registration", "eventDate": "1995-08-14T04:00:00Z"}],
                "entities": [{"roles": ["registrar"],
                              "vcardArray": ["vcard", [["fn", {}, "text", "MarkMonitor"]]]}]}
        with mock.patch.object(server, "fetch", lambda *a: (200, json.dumps(data).encode(), "")):
            out = server.src_rdap(MAIL)
        self.assertIn(["Création", "1995-08-14"], out["facts"])
        self.assertIn(["Bureau d'enregistrement", "MarkMonitor"], out["facts"])

    def test_standalone_is_up_to_date(self):
        page = (build_html.ROOT / "mailscope.html").read_text(encoding="utf-8")
        self.assertEqual(page, build_html.build(), "relance python3 build_html.py")

    def test_helpers(self):
        self.assertEqual(server.normalise("J.Doe+x@googlemail.com"), "jdoe@gmail.com")
        self.assertEqual(server.normalise("j.doe@example.com"), "j.doe@example.com")
        self.assertEqual(server.pick_handles("contact@example.com", []), [])
        for bad in ("a", "a@b", "a@b.c/../x", "a b@c.fr", "a@b.fr\n"):
            self.assertIsNone(server.EMAIL_RE.fullmatch(bad), bad)


class HttpTest(unittest.TestCase):
    def setUp(self):
        self.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def req(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        self.addCleanup(c.close)
        c.request(method, path, body, headers or {})
        r = c.getresponse()
        return r.status, r.read()

    def test_routes(self):
        js = {"Content-Type": "application/json"}
        self.assertEqual(self.req("GET", "/")[0], 200)
        self.assertEqual(self.req("GET", "/../server.py")[0], 404)
        self.assertEqual(self.req("GET", "/", headers={"Host": "evil.test"})[0], 403)
        self.assertEqual(self.req("POST", "/api/scan", "{}", {**js, "Origin": "https://evil.test"})[0], 403)
        for body in ("{}", "[]", '{"email":5}', '{"email":"x"}'):
            self.assertEqual(self.req("POST", "/api/scan", body, js)[0], 400, body)
        with (mock.patch.object(server, "fetch", fake), mock.patch.object(server, "_modules", []),
              mock.patch.object(server, "check_account", lambda s, e: {"site": s, "state": "none"})):
            code, out = self.req("POST", "/api/scan", json.dumps({"email": MAIL}), js)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(out.splitlines()[-1])["type"], "done")

    def test_online_needs_password(self):
        def auth(pw):
            return {"Authorization": "Basic " + base64.b64encode(f"moi:{pw}".encode()).decode()}
        js = {"Content-Type": "application/json", "Host": "x.test"}
        with (mock.patch.object(server.Handler, "password", "un-long-secret"),
              mock.patch.object(server.time, "sleep"), mock.patch.object(server, "_modules", []), mock.patch.object(server, "fetch", fake)):
            self.assertEqual(self.req("GET", "/healthz")[0], 200)
            for h in ({}, auth("faux"), auth(""), {"Authorization": "Bearer x"},
                      {"Authorization": "Basic x"}):
                self.assertEqual(self.req("GET", "/", headers=h)[0], 401)
            self.assertEqual(self.req("POST", "/api/scan", "{}", js)[0], 401)
            ok = {**js, **auth("un-long-secret")}
            self.assertEqual(self.req("GET", "/", headers=ok)[0], 200)
            body = json.dumps({"email": MAIL})
            self.assertEqual(self.req("POST", "/api/scan", body, {**ok, "Origin": "https://x.test"})[0], 200)
            self.assertEqual(self.req("POST", "/api/scan", body, {**ok, "Origin": "https://evil.test"})[0], 403)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""MailScope : analyse OSINT d'une adresse mail, en local et sans dépendance.

Lancement : python3 server.py  (puis http://127.0.0.1:8765)
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import hmac
import inspect
import ipaddress
import json
import os
import queue
import re
import secrets
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlencode

STATIC = Path(__file__).resolve().parent / "static"
TIMEOUT = 15
MAX_BYTES = 6_000_000
EMAIL_RE = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@"
    r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z][A-Za-z0-9-]{0,61}[A-Za-z0-9]"
)
HANDLE_RE = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9_-]{1,37}[A-Za-z0-9])")
GMAIL = {"gmail.com", "googlemail.com"}
FREE = GMAIL | set(
    "outlook.com outlook.fr hotmail.com hotmail.fr live.com live.fr msn.com yahoo.com "
    "yahoo.fr ymail.com icloud.com me.com mac.com proton.me protonmail.com pm.me gmx.com "
    "gmx.fr aol.com orange.fr wanadoo.fr free.fr sfr.fr laposte.net bbox.fr zoho.com "
    "tutanota.com mail.com yandex.com".split()
)
DISPOSABLE = set(
    "mailinator.com yopmail.com yopmail.fr guerrillamail.com 10minutemail.com "
    "temp-mail.org trashmail.com sharklasers.com getnada.com maildrop.cc "
    "dispostable.com throwawaymail.com moakt.com jetable.org".split()
)
ROLES = set(
    "admin contact info support sales hello noreply no-reply postmaster webmaster "
    "abuse security billing jobs rh compta".split()
)


class SourceError(Exception):
    """La source n'a pas répondu correctement : résultat inconnu, pas vide."""


def _ssl_context() -> ssl.SSLContext:
    try:  # Python de python.org sur macOS n'a pas toujours de certificats racine
        if not os.environ.get("SSL_CERT_FILE"):
            import certifi

            return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        pass
    return ssl.create_default_context()


SSL = _ssl_context()


def fetch(
    url: str, headers: dict | None = None, data: bytes | None = None
) -> tuple[int, bytes, str]:
    """GET, ou POST avec data. Renvoie (code, corps, type) ; lève SourceError si injoignable."""
    req = urllib.request.Request(
        url, data=data, headers={"User-Agent": "MailScope/1.0", "Accept": "*/*", **(headers or {})}
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=SSL) as r:
            return r.status, r.read(MAX_BYTES), r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        with e:
            return e.code, e.read(MAX_BYTES), e.headers.get("Content-Type", "")
    except Exception as e:
        reason = getattr(e, "reason", e)
        raise SourceError(f"injoignable ({reason})") from e


def get_json(url: str, headers: dict | None = None, absent: tuple = (404,)):
    """JSON décodé, ou None quand le code signifie « n'existe pas »."""
    code, body, _ = fetch(url, headers)
    if code in absent:
        return None
    if code == 429:
        raise SourceError("limite de requêtes atteinte, réessaie dans quelques minutes")
    if code == 403:
        raise SourceError("accès refusé ou quota atteint, réessaie plus tard")
    if code != 200:
        raise SourceError(f"réponse HTTP {code}")
    try:
        return json.loads(body)
    except ValueError as e:
        raise SourceError("réponse illisible") from e


def result(status: str, summary: str, facts=(), items=(), **extra) -> dict:
    return {
        "status": status,
        "summary": summary,
        "facts": [[k, str(v)] for k, v in facts if v not in (None, "", [])],
        "items": list(items),
        **extra,
    }


def item(title, sub="", url="", date="", tags=()) -> dict:
    return {
        "title": str(title),
        "sub": str(sub or ""),
        "url": url if str(url).startswith("https://") else "",
        "date": str(date or ""),
        "tags": [str(t) for t in tags if t],
    }


def plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n} {one if n < 2 else many or one + 's'}"


# --- Sources -----------------------------------------------------------------


def normalise(email: str) -> str:
    """Forme canonique : seules les règles connues de Gmail sont appliquées."""
    local, domain = email.lower().rsplit("@", 1)
    if domain in GMAIL:
        return local.split("+")[0].replace(".", "") + "@gmail.com"
    return f"{local}@{domain}"


def src_address(email: str) -> dict:
    local, domain = email.rsplit("@", 1)
    if domain in DISPOSABLE:
        kind = "Jetable"
    elif domain in FREE:
        kind = "Messagerie grand public"
    else:
        kind = "Domaine personnel ou professionnel"
    words = [w for w in re.split(r"[._+-]", local.split("+")[0]) if w.isalpha()]
    name = " ".join(w.capitalize() for w in words) if len(words) == 2 else ""
    return result(
        "info",
        kind,
        [
            ("Domaine", domain),
            ("Forme canonique", normalise(email)),
            ("Alias « + »", local.split("+", 1)[1] if "+" in local else ""),
            ("Adresse de fonction", "Oui" if local in ROLES else "Non"),
            ("Nom suggéré par l'adresse", name),
        ],
    )


def dns_query(name: str, kind: str) -> list[str]:
    qs = urlencode({"name": name, "type": kind})
    try:
        data = get_json(f"https://dns.google/resolve?{qs}", absent=())
    except SourceError:
        data = get_json(
            f"https://cloudflare-dns.com/dns-query?{qs}",
            {"Accept": "application/dns-json"},
            absent=(),
        )
    if data.get("Status") not in (0, 3):
        raise SourceError(f"erreur DNS {data.get('Status')}")
    code = {"MX": 15, "TXT": 16}[kind]
    return [
        a["data"].replace('" "', "").strip('"')
        for a in data.get("Answer", [])
        if a.get("type") == code
    ]


def src_dns(email: str) -> dict:
    domain = email.rsplit("@", 1)[1]
    mx = sorted(dns_query(domain, "MX"), key=lambda r: int(r.split()[0]))
    mx = [r.split()[1].rstrip(".") for r in mx if r.split()[1] != "."]
    spf = [t for t in dns_query(domain, "TXT") if t.lower().startswith("v=spf1")]
    dmarc = [
        t for t in dns_query(f"_dmarc.{domain}", "TXT") if t.lower().startswith("v=dmarc1")
    ]
    policy = re.search(r"\bp=(\w+)", dmarc[0]) if dmarc else None
    return result(
        "info" if mx else "warn",
        "Le domaine reçoit du courrier" if mx else "Aucun serveur de réception",
        [
            ("Serveurs MX", ", ".join(mx[:4]) or "aucun"),
            ("SPF", spf[0] if spf else "absent"),
            ("DMARC", policy.group(1) if policy else "absent"),
        ],
    )


def src_rdap(email: str) -> dict:
    domain = email.rsplit("@", 1)[1]
    data = get_json(f"https://rdap.org/domain/{quote(domain)}")
    if not data:
        return result("none", "Pas de fiche publique pour ce domaine")
    events = {e.get("eventAction"): e.get("eventDate", "")[:10] for e in data.get("events", [])}
    registrar = ""
    for ent in data.get("entities", []):
        if "registrar" in ent.get("roles", []):
            for field in (ent.get("vcardArray") or [None, []])[1]:
                if field[0] == "fn":
                    registrar = field[3]
    return result(
        "info",
        f"Créé le {events['registration']}" if events.get("registration") else "Fiche trouvée",
        [
            ("Bureau d'enregistrement", registrar),
            ("Création", events.get("registration")),
            ("Expiration", events.get("expiration")),
        ],
    )


def src_gravatar(email: str) -> dict:
    digest = hashlib.md5(email.lower().encode(), usedforsecurity=False).hexdigest()
    code, body, ctype = fetch(f"https://gravatar.com/avatar/{digest}?s=200&d=404")
    if code not in (200, 404):
        raise SourceError(f"réponse HTTP {code}")
    avatar = ""
    if code == 200 and re.fullmatch(r"image/(png|jpeg|gif|webp)", ctype.split(";")[0]):
        avatar = f"data:{ctype.split(';')[0]};base64,{base64.b64encode(body).decode()}"
    data = get_json(f"https://gravatar.com/{digest}.json")
    entry = (data.get("entry") or [{}])[0] if isinstance(data, dict) else {}
    if not entry and not avatar:
        return result("none", "Aucun profil Gravatar")
    accounts = [
        item(a.get("name") or a.get("shortname"), a.get("display"), a.get("url"))
        for a in entry.get("accounts") or []
    ]
    user = entry.get("preferredUsername", "")
    return result(
        "found",
        "Profil public trouvé" if entry else "Avatar public trouvé",
        [
            ("Nom affiché", entry.get("displayName")),
            ("Pseudo", user),
            ("Lieu", entry.get("currentLocation")),
            ("Bio", entry.get("aboutMe")),
        ],
        accounts,
        avatar=avatar,
        handles=[user] if user else [],
        accounts=accounts,
    )


def src_github(email: str) -> dict:
    accept = {"Accept": "application/vnd.github+json"}
    base = "https://api.github.com/search"
    users = get_json(f"{base}/users?{urlencode({'q': f'{email} in:email'})}", accept, ())
    commits = get_json(
        f"{base}/commits?{urlencode({'q': f'author-email:{email}', 'per_page': 50})}",
        accept,
        (),
    )
    handles, names, repos, items = [], set(), {}, []
    for u in users.get("items", [])[:5]:
        handles.append(u["login"])
        items.append(item(u["login"], "Adresse affichée sur le profil", u["html_url"]))
    for c in commits.get("items", []):
        author = c["commit"]["author"]
        names.add(author["name"])
        login = (c.get("author") or {}).get("login")
        if login and login not in handles:
            handles.append(login)
            items.append(
                item(login, "Compte lié aux commits", f"https://github.com/{login}")
            )
        repos.setdefault(c["repository"]["full_name"], (c["html_url"], author["date"][:10]))
    for name, (url, date) in list(repos.items())[:15]:
        items.append(item(name, "Commit signé avec cette adresse", url, date))
    if not items:
        return result("none", "Aucun compte ni commit public")
    total = commits.get("total_count", 0)
    profile, socials = {}, []
    if handles:
        try:
            root = f"https://api.github.com/users/{quote(handles[0])}"
            profile = get_json(root, accept) or {}
            socials = get_json(f"{root}/social_accounts", accept) or []
        except SourceError:
            pass  # le compte reste valable sans ces détails
    twitter = profile.get("twitter_username")
    shown = [item(s.get("provider", "lien"), s.get("url"), s.get("url")) for s in socials]
    if twitter and not any("twitter" in s["title"] for s in shown):
        shown.append(item("twitter", twitter, f"https://x.com/{twitter}"))
    return result(
        "found",
        f"{plural(len(handles), 'compte')}, {plural(total, 'commit public', 'commits publics')}",
        [
            ("Noms utilisés", ", ".join(sorted(names)[:6])),
            ("Nom affiché", profile.get("name")),
            ("Lieu", profile.get("location")),
            ("Entreprise", profile.get("company")),
            ("Site web", profile.get("blog")),
            ("Bio", profile.get("bio")),
            ("Compte créé le", (profile.get("created_at") or "")[:10]),
        ],
        items,
        handles=handles,
        accounts=shown,
    )


def src_pgp(email: str) -> dict:
    """keys.openpgp.org vérifie l'adresse ; le serveur Ubuntu ne vérifie rien."""
    items, errors = [], []
    try:
        code, _, _ = fetch(f"https://keys.openpgp.org/vks/v1/by-email/{quote(email)}")
        if code == 200:
            link = f"https://keys.openpgp.org/search?q={quote(email)}"
            items.append(item("keys.openpgp.org", "Clé avec adresse vérifiée", link))
        elif code != 404:
            errors.append(f"keys.openpgp.org : HTTP {code}")
    except SourceError as e:
        errors.append(f"keys.openpgp.org : {e}")
    try:
        qs = urlencode({"op": "index", "options": "mr", "exact": "on", "search": email})
        code, body, _ = fetch(f"https://keyserver.ubuntu.com/pks/lookup?{qs}")
        if code == 200:
            for line in body.decode("utf-8", "replace").splitlines():
                f = line.split(":")
                if f[0] == "uid" and len(f) > 1:
                    uid = urllib.request.unquote(f[1])
                    if f"<{email}>" in uid.lower() or uid.lower() == email:
                        items.append(item(uid, "Identité déclarée, non vérifiée"))
        elif code != 404:
            errors.append(f"keyserver.ubuntu.com : HTTP {code}")
    except SourceError as e:
        errors.append(f"keyserver.ubuntu.com : {e}")
    if errors and not items:
        raise SourceError(" ; ".join(errors))
    return result(
        "found" if items else "none",
        plural(len(items), "clé ou identité", "clés ou identités") if items else "Aucune clé PGP",
        [("Source incomplète", " ; ".join(errors))],
        items[:20],
    )


def src_npm(email: str) -> dict:
    qs = urlencode({"text": email, "size": 100})
    data = get_json(f"https://registry.npmjs.org/-/v1/search?{qs}", absent=())
    items, handles = [], []
    for obj in data.get("objects", []):
        p = obj["package"]
        people = [p.get("publisher") or {}, *(p.get("maintainers") or [])]
        match = next((m for m in people if (m.get("email") or "").lower() == email), None)
        if match:
            link = f"https://www.npmjs.com/package/{p['name']}"
            items.append(item(p["name"], p.get("description"), link, p.get("date", "")[:10]))
            if match.get("username") and match["username"] not in handles:
                handles.append(match["username"])
    if not items:
        return result("none", "Aucun paquet publié avec cette adresse")
    return result(
        "found", plural(len(items), "paquet"), [("Pseudo npm", ", ".join(handles))],
        items[:20], handles=handles,
    )


def src_xon(email: str) -> dict:
    qs = urlencode({"email": email})
    data = get_json(f"https://api.xposedornot.com/v1/breach-analytics?{qs}") or {}
    found = (data.get("ExposedBreaches") or {}).get("breaches_details") or []
    breaches = [
        {
            "name": b.get("breach", "?"),
            "date": str(b.get("xposed_date") or "")[:10],
            "data": [d.strip() for d in (b.get("xposed_data") or "").split(";") if d.strip()],
            "records": b.get("xposed_records") or 0,
            "domain": b.get("domain") or "",
            "details": b.get("details") or "",
        }
        for b in found
    ]
    if not breaches:
        return result("none", "Aucune fuite connue", breaches=[])
    pastes = (data.get("PastesSummary") or {}).get("cnt")
    return result(
        "alert", plural(len(breaches), "fuite connue", "fuites connues"),
        [("Pastes publics", pastes or "")], breaches=breaches,
    )


def src_leakcheck(email: str) -> dict:
    data = get_json(f"https://leakcheck.io/api/public?{urlencode({'check': email})}", absent=())
    if not data.get("success"):
        if "not found" in str(data.get("error", "")).lower():
            return result("none", "Aucune fuite connue", breaches=[])
        raise SourceError(str(data.get("error") or "réponse inattendue"))
    breaches = [
        {"name": s.get("name") or "?", "date": s.get("date") or "", "data": [],
         "records": 0, "domain": "", "details": ""}
        for s in data.get("sources") or []
    ]
    if not breaches and not data.get("found"):
        return result("none", "Aucune fuite connue", breaches=[])
    return result(
        "alert", plural(len(breaches), "source de fuite", "sources de fuite"),
        [("Types de données exposées", ", ".join(data.get("fields") or []))],
        breaches=breaches, fields=data.get("fields") or [],
    )


def src_hibp(email: str) -> dict:
    """Sans clé : seulement les fuites du domaine. Avec clé : l'adresse elle-même."""
    key = os.environ.get("HIBP_API_KEY")
    root = "https://haveibeenpwned.com/api/v3"
    if key:
        url = f"{root}/breachedaccount/{quote(email)}?truncateResponse=false"
        data = get_json(url, {"hibp-api-key": key}) or []
        breaches = [
            {"name": b["Title"], "date": b["BreachDate"], "data": b["DataClasses"],
             "records": b["PwnCount"], "domain": b["Domain"], "details": ""}
            for b in data
        ]
        return result(
            "alert" if breaches else "none",
            plural(len(breaches), "fuite connue", "fuites connues")
            if breaches else "Aucune fuite connue",
            breaches=breaches,
        )
    domain = email.rsplit("@", 1)[1]
    if domain in FREE:
        return result("skipped", "Recherche par adresse : clé HIBP payante requise")
    data = get_json(f"{root}/breaches?{urlencode({'domain': domain})}") or []
    return result(
        "info" if data else "none",
        f"{plural(len(data), 'fuite')} du site {domain}" if data
        else f"Le site {domain} n'a pas de fuite répertoriée",
        items=[
            item(b["Title"], "Fuite du site, ton adresse n'y est pas forcément",
                 date=b["BreachDate"])
            for b in data
        ],
    )


def src_stealer(email: str) -> dict:
    url = "https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-email?"
    data = get_json(url + urlencode({"email": email})) or {}
    logs = data.get("stealers") or []
    if not logs:
        return result("none", "Aucun appareil infecté associé", infections=0)
    return result(
        "alert", plural(len(logs), "appareil infecté", "appareils infectés"),
        items=[
            item(s.get("stealer_family") or "Infostealer", s.get("operating_system"),
                 date=str(s.get("date_compromised") or "")[:10])
            for s in logs[:20]
        ],
        infections=len(logs),
    )


SOURCES = [
    ("address", "Adresse", "Local", src_address),
    ("dns", "Serveur de mail", "DNS public", src_dns),
    ("rdap", "Domaine", "RDAP", src_rdap),
    ("xon", "Fuites", "XposedOrNot", src_xon),
    ("leakcheck", "Fuites", "LeakCheck", src_leakcheck),
    ("hibp", "Fuites", "Have I Been Pwned", src_hibp),
    ("stealer", "Infostealers", "Hudson Rock", src_stealer),
    ("gravatar", "Profil", "Gravatar", src_gravatar),
    ("github", "Code", "GitHub", src_github),
    ("npm", "Paquets", "npm", src_npm),
    ("pgp", "Clés PGP", "OpenPGP et Ubuntu", src_pgp),
]

# --- Pseudos : (site, API, codes « absent », lien public, test de présence) ---
SITES = [
    ("GitHub", "https://api.github.com/users/{}", (404,), "https://github.com/{}", bool),
    ("GitLab", "https://gitlab.com/api/v4/users?username={}", (404,), "https://gitlab.com/{}", bool),
    ("Docker Hub", "https://hub.docker.com/v2/users/{}/", (404,), "https://hub.docker.com/u/{}", bool),
    ("Codeberg", "https://codeberg.org/api/v1/users/{}", (404,), "https://codeberg.org/{}", bool),
    ("Hacker News", "https://hacker-news.firebaseio.com/v0/user/{}.json", (404,),
     "https://news.ycombinator.com/user?id={}", bool),
    ("Keybase", "https://keybase.io/_/api/1.0/user/lookup.json?usernames={}", (404,),
     "https://keybase.io/{}", lambda d: any(d.get("them") or [])),
    ("DEV", "https://dev.to/api/users/by_username?url={}", (404,), "https://dev.to/{}", bool),
    ("Bluesky", "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor={}.bsky.social",
     (400, 404), "https://bsky.app/profile/{}.bsky.social", bool),
    ("Mastodon", "https://mastodon.social/api/v1/accounts/lookup?acct={}", (404,),
     "https://mastodon.social/@{}", bool),
    ("Chess.com", "https://api.chess.com/pub/player/{}", (404,),
     "https://www.chess.com/member/{}", bool),
    ("Lichess", "https://lichess.org/api/user/{}", (404,), "https://lichess.org/@/{}",
     lambda d: not d.get("disabled")),
]


def check_site(site: tuple, handle: str) -> dict:
    name, api, absent, link, present = site
    row = {"site": name, "handle": handle, "url": link.format(quote(handle))}
    try:
        slug = handle.lower() if name in ("Chess.com", "Docker Hub") else handle
        data = get_json(api.format(quote(slug)), absent=absent)
        row["state"] = "found" if data and present(data) else "none"
    except Exception as e:
        row["state"], row["error"] = "error", str(e)
    return row


def pick_handles(email: str, linked: list[str]) -> list[tuple[str, bool]]:
    """Pseudos rattachés à l'adresse, puis celui déduit de la partie locale."""
    out, seen = [], set()
    local = email.rsplit("@", 1)[0].split("+")[0]
    guesses = [] if local in ROLES else [local, local.replace(".", "")]
    for h, sure in [(h, True) for h in linked] + [(g, False) for g in guesses]:
        if HANDLE_RE.fullmatch(h) and h.lower() not in seen and len(out) < 3:
            seen.add(h.lower())
            out.append((h, sure))
    return out


# --- Comptes liés à l'adresse --------------------------------------------------
# Chaque test demande seulement « cette adresse est-elle déjà prise ? », comme le fait
# le formulaire d'inscription du site. Rien n'est créé et aucun mail n'est envoyé.
BROWSER = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "application/json",
}


def ask(url: str, body: dict | None = None, headers: dict | None = None) -> dict:
    """Réponse JSON d'un site, codes 403 et 404 compris : ils portent l'information."""
    data = json.dumps(body).encode() if body else None
    extra = {"Content-Type": "application/json"} if body else {}
    code, raw, _ = fetch(url, {**BROWSER, **extra, **(headers or {})}, data)
    try:
        answer = json.loads(raw)
    except ValueError:
        answer = None
    if code == 429 or not isinstance(answer, dict):
        raise SourceError(f"réponse HTTP {code}")
    return answer


def on_x(email: str):
    url = "https://api.twitter.com/i/users/email_available.json?"
    return ask(url + urlencode({"email": email})).get("taken")


def on_spotify(email: str):
    url = "https://spclient.wg.spotify.com/signup/public/v1/account?"
    status = ask(url + urlencode({"validate": 1, "email": email})).get("status")
    return {1: False, 20: True}.get(status)


def on_firefox(email: str):
    url = "https://api.accounts.firefox.com/v1/account/status"
    return ask(url, {"email": email}).get("exists")


def on_replit(email: str):
    origin = {"Origin": "https://replit.com", "X-Requested-With": "XMLHttpRequest"}
    return ask("https://replit.com/data/user/exists", {"email": email}, origin).get("exists")


def on_wordpress(email: str):
    url = f"https://public-api.wordpress.com/rest/v1.1/users/{quote(email)}/auth-options"
    answer = ask(url)
    if "error" not in answer:
        return True
    return {"unknown_user": False, "email_login_not_allowed": True}.get(answer["error"])


ACCOUNT_SITES = {"X (Twitter)": on_x, "Spotify": on_spotify, "Firefox": on_firefox,
                 "Replit": on_replit, "WordPress.com": on_wordpress}


def builtin_sites() -> list[str]:
    """Tests intégrés, moins WordPress.com quand le paquet le fait avec plus de détails."""
    return [s for s in ACCOUNT_SITES if s != "WordPress.com" or not scanner_modules()]


def check_account(site: str, email: str) -> dict:
    """Teste d'abord une adresse inventée : si elle est « prise », le site ment."""
    test = ACCOUNT_SITES[site]
    try:
        if test(f"zq{secrets.token_hex(9)}@gmail.com") is not False:
            return {"site": site, "state": "error"}
        return {"site": site, "state": {True: "found", False: "none"}.get(test(email), "error")}
    except Exception:
        return {"site": site, "state": "error"}


# --- Comptes liés : grande liste (paquet facultatif « user-scanner », licence MIT) ---
# Catégories et sites laissés de côté : ils révèlent la vie intime d'une personne.
PRIVATE_CATEGORIES = {"adult", "dating", "women_health"}
PRIVATE_SITES = {"couplejoy", "lovenudge", "meeff", "superlive"}
# Déjà testés plus haut, ou par une source dédiée.
COVERED = {"x", "firefox", "gravatar"}
NAMES = {
    "ama": "AMA", "anydo": "Any.do", "bbc": "BBC", "besoccer": "BeSoccer", "buymeacoffee": "Buy Me a Coffee",
    "chess_com": "Chess.com", "cnn": "CNN", "codepen": "CodePen", "deviantart": "DeviantArt",
    "espn": "ESPN", "github": "GitHub", "hackerone": "HackerOne", "hubspot": "HubSpot",
    "huggingface": "Hugging Face", "appletv": "Apple TV", "justwatch": "JustWatch",
    "myanimelist": "MyAnimeList", "myfitnesspal": "MyFitnessPal", "nba": "NBA",
    "nytimes": "New York Times", "office365": "Microsoft 365", "stackoverflow": "Stack Overflow",
    "wordpress": "WordPress.com",
}
FIELDS = {
    "name": "Nom", "full_name": "Nom", "display_name": "Nom affiché", "first_name": "Prénom",
    "last_name": "Nom de famille", "username": "Pseudo", "user_name": "Pseudo", "bio": "Bio",
    "location": "Lieu", "country": "Pays", "city": "Ville", "phone": "Téléphone",
    "created_at": "Compte créé le", "joined": "Compte créé le", "followers": "Abonnés",
    "email_verified": "Adresse vérifiée", "sign_in_methods": "Connexion par",
    "login_method": "Connexion par", "auth_type": "Connexion par", "has_passkey": "Clé d'accès",
    "account_type": "Type de compte", "recovery_email": "Mail de secours (masqué)",
    "id": "Identifiant", "user_id": "Identifiant", "verified_accounts": "Comptes vérifiés",
}
TECHNICAL = {"matched_by", "existing_account", "exists_as_recovery_email"}
_modules: list | None = None
_modules_lock = threading.Lock()


def scanner_modules() -> list[tuple[str, str, object]]:
    """(site, catégorie, fonction) des tests silencieux ; liste vide sans le paquet."""
    global _modules
    with _modules_lock:
        if _modules is not None:
            return _modules
        _modules = []
        try:
            from user_scanner.core import helpers
        except ImportError:
            return _modules
        for category, path in helpers.load_categories(True).items():
            if category in PRIVATE_CATEGORIES:
                continue
            for module in helpers.load_modules(path):
                name = module.__name__.rsplit(".", 1)[-1].lower()
                fn = helpers.get_scan_func(module)
                # « loud » : le site préviendrait la personne par mail.
                loud = helpers.is_loud(name, True) or helpers.is_loud(name.replace("_", "."), True)
                if fn and not loud and name not in PRIVATE_SITES | COVERED:
                    _modules.append((name, category, fn))
        return _modules


def fetch_image(url: str) -> str:
    """Photo publique en data: ; refuse les adresses internes et les redirections."""

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    try:
        parts = urllib.request.urlparse(url)
        if parts.scheme != "https" or parts.port not in (None, 443):
            return ""
        found = socket.getaddrinfo(parts.hostname, 443, type=socket.SOCK_STREAM)
        if not all(ipaddress.ip_address(a[4][0]).is_global for a in found):
            return ""
        opener = urllib.request.build_opener(
            NoRedirect, urllib.request.HTTPSHandler(context=SSL)
        )
        request = urllib.request.Request(url, headers={"User-Agent": "MailScope/1.0"})
        with opener.open(request, timeout=8) as r:
            kind, body = r.headers.get_content_type(), r.read(400_001)
        if kind in ("image/png", "image/jpeg", "image/gif", "image/webp") and len(body) <= 400_000:
            return f"data:{kind};base64,{base64.b64encode(body).decode()}"
    except (OSError, ValueError):
        pass
    return ""


async def run_modules(email: str, emit) -> None:
    limit = asyncio.Semaphore(25)
    decoy = f"zq{secrets.token_hex(9)}@gmail.com"

    async def call(fn, address: str):
        """(état, résultat) : les codes de Status sont 0 pris, 1 libre, 2 erreur, 3 passé."""
        kwargs = {"allow_loud": False} if "allow_loud" in inspect.signature(fn).parameters else {}
        try:
            job = (fn(address, **kwargs) if inspect.iscoroutinefunction(fn)
                   else asyncio.to_thread(fn, address, **kwargs))
            answer = await asyncio.wait_for(job, 25)
            return {"TAKEN": "found", "AVAILABLE": "none"}.get(answer.status.name, "error"), answer
        except Exception:
            return "error", None

    async def one(name: str, category: str, fn) -> None:
        async with limit:
            state, answer = await call(fn, email)
            # Un site qui dit aussi « pris » pour une adresse inventée ne prouve rien.
            if state == "found" and (await call(fn, decoy))[0] == "found":
                state = "error"
        row = {"site": NAMES.get(name, name.replace("_", " ").title()), "category": category,
               "state": state}
        if state == "found":
            extra = dict(answer.extra)
            url = str(extra.pop("profile", "") or answer.url or "")
            row["username"] = str(extra.get("username") or extra.pop("login", "") or "")
            yes_no = {True: "Oui", False: "Non", "True": "Oui", "False": "Non"}
            row["fields"] = [
                [FIELDS.get(k, k.replace("_", " ").capitalize()),
                 yes_no.get(v, str(v)[:300]) if isinstance(v, (bool, str)) else str(v)]
                for k, v in extra.items() if k not in TECHNICAL
            ]
            if url.startswith("https://") and urllib.request.urlparse(url).path.strip("/"):
                row["url"] = url
            photo = next((v for k, v in answer.media.items() if "avatar" in k or "photo" in k), "")
            row["avatar"] = await asyncio.to_thread(fetch_image, photo) if photo else ""
        emit(row)

    await asyncio.gather(*(one(*m) for m in scanner_modules()))


# --- Synthèse ----------------------------------------------------------------


def merge_breaches(results: dict) -> list[dict]:
    """Fusionne les fuites de même nom signalées par plusieurs sources."""
    merged: dict[str, dict] = {}
    for sid, label in (("xon", "XposedOrNot"), ("hibp", "Have I Been Pwned"),
                       ("leakcheck", "LeakCheck")):
        for b in results.get(sid, {}).get("breaches", []):
            key = re.sub(r"\.(com|net|org|fr|io)$", "", b["name"].lower())
            key = re.sub(r"[^a-z0-9]", "", key) or b["name"]
            m = merged.setdefault(key, {**b, "data": [], "sources": []})
            m["data"] = list(dict.fromkeys(m["data"] + b["data"]))
            m["sources"] = list(dict.fromkeys([*m["sources"], label]))
            for f in ("date", "records", "details", "domain"):
                m[f] = m[f] or b[f]
    return sorted(merged.values(), key=lambda b: b["date"], reverse=True)


def synthesise(results: dict) -> dict:
    breaches = merge_breaches(results)
    fields = " ".join(results.get("leakcheck", {}).get("fields", []))
    exposed = " ".join(d for b in breaches for d in b["data"]) + " " + fields
    password = "password" in exposed.lower()
    infected = results.get("stealer", {}).get("infections", 0)
    profiles = [s for s in ("gravatar", "github", "npm", "pgp")
                if results.get(s, {}).get("status") == "found"]
    reasons, advice = [], []
    if infected:
        reasons.append([45, "Appareil infecté par un voleur de mots de passe"])
        advice.append("Analyse tes appareils avec un antivirus, puis change tes mots de passe "
                      "depuis un appareil sain et déconnecte toutes les sessions.")
    if breaches:
        reasons.append([min(30, 6 * len(breaches)),
                        plural(len(breaches), "fuite de données", "fuites de données")])
    if password:
        reasons.append([20, "Un mot de passe figure parmi les données exposées"])
        advice.append("Change les mots de passe des services touchés, et partout où tu as "
                      "réutilisé les mêmes.")
    if breaches or infected:
        advice.append("Active la double authentification, en commençant par ta boîte mail.")
        advice.append("Méfie-toi des mails qui citent des informations vraies sur toi : "
                      "les fuites servent au hameçonnage.")
    if profiles:
        reasons.append([min(15, 5 * len(profiles)),
                        plural(len(profiles), "présence publique liée", "présences publiques liées")])
    if results.get("github", {}).get("status") == "found":
        advice.append("Sur GitHub, active l'adresse « noreply » pour tes prochains commits.")
    if not advice:
        advice.append("Garde un mot de passe unique et la double authentification sur ta boîte mail.")
    failed = [f"{label} ({src})" for sid, label, src, _ in SOURCES
              if results.get(sid, {}).get("status") == "error"]
    # Sans aucune base de fuites joignable, un score rassurant serait mensonger.
    known = any(results.get(s, {}).get("status") in ("none", "alert") for s in ("xon", "leakcheck"))
    score = min(100, sum(p for p, _ in reasons))
    level = "Élevée" if score >= 60 else "Moyenne" if score >= 25 else "Faible"
    if not known and score < 60:
        score, level = None, "Indéterminée"
    return {"score": score, "level": level, "reasons": reasons, "advice": advice,
            "breaches": breaches, "failed": failed, "password": password}


def scan(email: str):
    """Génère les événements de l'analyse au fur et à mesure."""
    email = email.strip().lower()
    builtin, modules = builtin_sites(), scanner_modules()
    yield {"type": "start", "email": email, "accounts": len(builtin) + len(modules),
           "sources": [{"id": i, "label": lb, "source": s} for i, lb, s, _ in SOURCES]}
    events: queue.Queue = queue.Queue()

    def source(sid, fn):
        try:
            out = fn(email)
        except SourceError as e:
            out = result("error", str(e))
        except Exception as e:  # format de réponse modifié par la source
            out = result("error", f"réponse inattendue ({type(e).__name__})")
        events.put({"type": "source", "id": sid, **out})

    def account(site):
        events.put({"type": "account", **check_account(site, email)})

    def all_modules():
        sent = []

        def emit(row):
            sent.append(row)
            events.put({"type": "account", **row})

        try:
            asyncio.run(run_modules(email, emit))
        except Exception:
            pass
        for _ in range(len(modules) - len(sent)):  # le compteur doit toujours aboutir
            events.put({"type": "account", "site": "", "state": "error"})

    results: dict[str, dict] = {}
    linked: list[str] = []
    with ThreadPoolExecutor(20) as pool:
        for sid, _, _, fn in SOURCES:
            pool.submit(source, sid, fn)
        for site in builtin:
            pool.submit(account, site)
        if modules:
            pool.submit(all_modules)
        for _ in range(len(SOURCES) + len(builtin) + len(modules)):
            event = events.get()
            if event["type"] == "source":
                results[event["id"]] = event
            elif event.get("username"):
                linked.append(event["username"])
            yield event
        found = [h for s in ("github", "gravatar", "npm") for h in results[s].get("handles", [])]
        handles = pick_handles(email, found + linked)
        yield {"type": "handles", "handles": [{"name": h, "linked": s} for h, s in handles],
               "total": len(handles) * len(SITES)}
        checks = [pool.submit(check_site, site, h) for h, _ in handles for site in SITES]
        for job in as_completed(checks):
            yield {"type": "profile", **job.result()}
    yield {"type": "done", **synthesise(results)}


# --- Serveur local -----------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "MailScope"
    files = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
             "/style.css": ("style.css", "text/css")}

    password = ""  # défini uniquement quand le site est en ligne

    def log_message(self, *args):  # aucune adresse ni requête dans les journaux
        pass

    def allowed(self) -> bool:
        """Bloque les autres sites web qui viseraient ce serveur local."""
        if self.password:
            origin = self.headers.get("Origin")
            return origin is None or origin == f"https://{self.headers.get('Host')}"
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (
            origin is None or origin in {f"http://{h}" for h in hosts}
        )

    def logged_in(self) -> bool:
        """Mot de passe demandé par le navigateur (HTTP Basic), en ligne seulement."""
        if not self.password:
            return True
        given = b""
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "basic":
            try:
                given = base64.b64decode(token).partition(b":")[2]
            except ValueError:
                pass
        if hmac.compare_digest(given, self.password.encode()):
            return True
        if given:
            time.sleep(1)  # freine les essais en série
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="MailScope", charset="UTF-8"')
        self.send_header("Content-Length", "0")
        self.end_headers()
        return False

    def send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", f"{ctype}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        )
        self.end_headers()
        self.wfile.write(body)

    def fail(self, code: int, message: str):
        self.send(code, json.dumps({"error": message}).encode(), "application/json")

    def do_GET(self):
        if self.path == "/healthz":
            return self.send(200, b"ok", "text/plain")
        if not self.logged_in():
            return None
        if not self.allowed():
            return self.fail(403, "Accès refusé")
        if self.path in self.files:
            name, ctype = self.files[self.path]
            return self.send(200, (STATIC / name).read_bytes(), ctype)
        # Seuls les 5 premiers caractères de l'empreinte SHA-1 passent par ici.
        prefix = re.fullmatch(r"/api/password/([0-9A-F]{5})", self.path)
        if prefix:
            try:
                code, body, _ = fetch(f"https://api.pwnedpasswords.com/range/{prefix[1]}",
                                      {"Add-Padding": "true"})
                if code != 200:
                    raise SourceError(f"réponse HTTP {code}")
                return self.send(200, body, "text/plain")
            except SourceError as e:
                return self.fail(502, f"Pwned Passwords : {e}")
        self.fail(404, "Page introuvable")

    def do_POST(self):
        if not self.logged_in():
            return None
        if not self.allowed() or self.path != "/api/scan":
            return self.fail(403, "Accès refusé")
        if self.headers.get("Content-Type") != "application/json":
            return self.fail(415, "JSON attendu")
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size < 2000:
                raise ValueError
            email = json.loads(self.rfile.read(size))["email"].strip()
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.fail(400, "Requête invalide")
        if len(email) > 254 or not EMAIL_RE.fullmatch(email):
            return self.fail(400, "Cette adresse mail n'est pas valide.")
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            for event in scan(email):
                self.wfile.write(json.dumps(event, ensure_ascii=False).encode() + b"\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # onglet fermé pendant l'analyse


def main():
    ap = argparse.ArgumentParser(description="MailScope, OSINT local par adresse mail")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--online", action="store_true",
                    help="écoute sur Internet, MAILSCOPE_PASSWORD obligatoire")
    args = ap.parse_args()
    if args.online:
        Handler.password = os.environ.get("MAILSCOPE_PASSWORD", "")
        if len(Handler.password) < 12:
            ap.error("--online exige MAILSCOPE_PASSWORD (12 caractères minimum)")
        args.port, args.no_browser = int(os.environ.get("PORT", args.port)), True
    server = ThreadingHTTPServer(("0.0.0.0" if args.online else "127.0.0.1", args.port), Handler)
    server.daemon_threads = True
    url = f"http://127.0.0.1:{args.port}"
    if not scanner_modules():
        print("Liste réduite à 5 sites. Pour la liste complète : "
              "python -m pip install -r requirements.txt")
    print(f"MailScope est prêt : {url}  (Ctrl+C pour arrêter)")
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêté.")


if __name__ == "__main__":
    main()

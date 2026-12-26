"use strict";
// Moteur de la version « un seul fichier » : interroge les sources depuis le navigateur.
// Seules les sources qui autorisent les appels d'autres pages (CORS) sont utilisables ici.
window.MailScope = (() => {
  const words = (s) => new Set(s.split(" "));
  const FREE = words("gmail.com googlemail.com outlook.com outlook.fr hotmail.com hotmail.fr live.com live.fr msn.com yahoo.com yahoo.fr ymail.com icloud.com me.com mac.com proton.me protonmail.com pm.me gmx.com gmx.fr aol.com orange.fr wanadoo.fr free.fr sfr.fr laposte.net bbox.fr zoho.com tutanota.com mail.com yandex.com");
  const DISPOSABLE = words("mailinator.com yopmail.com yopmail.fr guerrillamail.com 10minutemail.com temp-mail.org trashmail.com sharklasers.com getnada.com maildrop.cc dispostable.com throwawaymail.com moakt.com jetable.org");
  const ROLES = words("admin contact info support sales hello noreply no-reply postmaster webmaster abuse security billing jobs rh compta");
  const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z][A-Za-z0-9-]{0,61}[A-Za-z0-9]$/;
  const q = encodeURIComponent;
  const many = (n, one, more = one + "s") => `${n} ${n < 2 ? one : more}`;
  const result = (status, summary, facts = [], items = [], extra = {}) =>
    ({ status, summary, facts: facts.filter((f) => f[1]).map(([k, v]) => [k, String(v)]), items, ...extra });
  const item = (title, sub = "", url = "", date = "") =>
    ({ title: String(title), sub: String(sub || ""), url: /^https:\/\//.test(url) ? url : "", date: String(date || "") });

  async function get(url) {
    try {
      return await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(20000) });
    } catch { throw new Error("injoignable ou bloquée par le navigateur"); }
  }
  async function json(url, absent = [404]) {
    const r = await get(url);
    if (absent.includes(r.status)) return null;
    if (r.status === 429 || r.status === 403) throw new Error("accès refusé ou quota atteint, réessaie plus tard");
    if (!r.ok) throw new Error("réponse HTTP " + r.status);
    try { return await r.json(); } catch { throw new Error("réponse illisible"); }
  }
  async function sha256(text) {
    const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(raw)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const dataUrl = (blob) => new Promise((ok, ko) => {
    const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob);
  });
  const split = (email) => { const i = email.lastIndexOf("@"); return [email.slice(0, i), email.slice(i + 1)]; };

  async function address(email) {
    const [local, domain] = split(email), base = local.split("+")[0];
    const gmail = domain === "gmail.com" || domain === "googlemail.com";
    const names = base.split(/[._-]/).filter((w) => /^\p{L}+$/u.test(w));
    return result("info", DISPOSABLE.has(domain) ? "Jetable" : FREE.has(domain) ? "Messagerie grand public" : "Domaine personnel ou professionnel", [
      ["Domaine", domain],
      ["Forme canonique", gmail ? base.replaceAll(".", "") + "@gmail.com" : email],
      ["Alias « + »", local.includes("+") ? local.slice(local.indexOf("+") + 1) : ""],
      ["Adresse de fonction", ROLES.has(local) ? "Oui" : "Non"],
      ["Nom suggéré par l'adresse", names.length === 2 ? names.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") : ""],
    ]);
  }
  async function dnsQuery(name, type) {
    const d = await json(`https://dns.google/resolve?name=${q(name)}&type=${type}`, []);
    if (d.Status !== 0 && d.Status !== 3) throw new Error("erreur DNS " + d.Status);
    const code = { MX: 15, TXT: 16 }[type];
    return (d.Answer || []).filter((a) => a.type === code).map((a) => a.data.replaceAll('" "', "").replace(/^"|"$/g, ""));
  }
  async function dns(email) {
    const domain = split(email)[1];
    const [mxs, txt, dm] = await Promise.all([dnsQuery(domain, "MX"), dnsQuery(domain, "TXT"), dnsQuery("_dmarc." + domain, "TXT")]);
    const mx = mxs.map((r) => r.split(" ")).filter((r) => r[1] !== ".").sort((a, b) => a[0] - b[0]).map((r) => r[1].replace(/\.$/, ""));
    const dmarc = dm.find((t) => /^v=dmarc1/i.test(t));
    return result(mx.length ? "info" : "warn", mx.length ? "Le domaine reçoit du courrier" : "Aucun serveur de réception", [
      ["Serveurs MX", mx.slice(0, 4).join(", ") || "aucun"],
      ["SPF", txt.find((t) => /^v=spf1/i.test(t)) || "absent"],
      ["DMARC", dmarc ? dmarc.match(/\bp=(\w+)/)?.[1] : "absent"],
    ]);
  }
  async function rdap(email) {
    const d = await json("https://rdap.org/domain/" + q(split(email)[1]));
    if (!d) return result("none", "Pas de fiche publique pour ce domaine");
    const when = (a) => (d.events || []).find((e) => e.eventAction === a)?.eventDate?.slice(0, 10);
    const reg = (d.entities || []).find((e) => e.roles?.includes("registrar"));
    return result("info", when("registration") ? "Créé le " + when("registration") : "Fiche trouvée", [
      ["Bureau d'enregistrement", reg?.vcardArray?.[1]?.find((f) => f[0] === "fn")?.[3]],
      ["Création", when("registration")], ["Expiration", when("expiration")],
    ]);
  }
  async function xon(email) {
    const d = await json("https://api.xposedornot.com/v1/breach-analytics?email=" + q(email));
    if (d && !("ExposedBreaches" in d) && !d.Error) throw new Error("réponse inattendue");
    const breaches = (d?.ExposedBreaches?.breaches_details || []).map((b) => ({
      name: b.breach || "?", date: String(b.xposed_date || "").slice(0, 10), records: b.xposed_records || 0,
      data: (b.xposed_data || "").split(";").map((s) => s.trim()).filter(Boolean),
      domain: b.domain || "", details: b.details || "", sources: ["XposedOrNot"],
    }));
    if (!breaches.length) return result("none", "Aucune fuite connue", [], [], { breaches });
    return result("alert", many(breaches.length, "fuite connue", "fuites connues"), [["Pastes publics", d.PastesSummary?.cnt]], [], { breaches });
  }
  async function hibp(email) {
    const domain = split(email)[1];
    const page = [item("Vérifier sur haveibeenpwned.com", "Gratuit, à faire à la main", "https://haveibeenpwned.com/")];
    if (FREE.has(domain)) return result("skipped", "La recherche automatique par adresse est payante", [], page);
    const d = await json("https://haveibeenpwned.com/api/v3/breaches?domain=" + q(domain)) || [];
    return result(d.length ? "info" : "none", d.length ? `${many(d.length, "fuite")} du site ${domain}` : `Le site ${domain} n'a pas de fuite répertoriée`, [],
      d.map((b) => item(b.Title, "Fuite du site, ton adresse n'y est pas forcément", "", b.BreachDate)).concat(page));
  }
  const manual = (name, url) => async () =>
    result("skipped", "Refuse les pages HTML seules : à vérifier à la main", [], [item("Ouvrir " + name, "Colle ton adresse dans la page", url)]);
  async function gravatar(email) {
    const h = await sha256(email);
    const [img, d] = await Promise.all([get(`https://gravatar.com/avatar/${h}?s=200&d=404`), json(`https://gravatar.com/${h}.json`)]);
    if (!img.ok && img.status !== 404) throw new Error("réponse HTTP " + img.status);
    const blob = img.ok ? await img.blob() : null;
    const avatar = blob && /^image\/(png|jpeg|gif|webp)/.test(blob.type) ? await dataUrl(blob) : "";
    const e = d?.entry?.[0];
    if (!e && !avatar) return result("none", "Aucun profil Gravatar");
    const accounts = (e?.accounts || []).map((a) => item(a.name || a.shortname, a.display, a.url));
    return result("found", e ? "Profil public trouvé" : "Avatar public trouvé",
      [["Nom affiché", e?.displayName], ["Pseudo", e?.preferredUsername], ["Lieu", e?.currentLocation], ["Bio", e?.aboutMe]],
      accounts, { avatar, accounts, handles: e?.preferredUsername ? [e.preferredUsername] : [] });
  }
  async function github(email) {
    const root = "https://api.github.com/search/";
    const [users, commits] = await Promise.all([
      json(`${root}users?q=${q(email + " in:email")}`, []), json(`${root}commits?q=${q("author-email:" + email)}&per_page=50`, [])]);
    const handles = [], names = new Set(), repos = new Map(), items = [];
    for (const u of users.items.slice(0, 5)) { handles.push(u.login); items.push(item(u.login, "Adresse affichée sur le profil", u.html_url)); }
    for (const c of commits.items) {
      names.add(c.commit.author.name);
      const login = c.author?.login;
      if (login && !handles.includes(login)) { handles.push(login); items.push(item(login, "Compte lié aux commits", "https://github.com/" + login)); }
      if (!repos.has(c.repository.full_name)) repos.set(c.repository.full_name, [c.html_url, c.commit.author.date.slice(0, 10)]);
    }
    for (const [name, [url, date]] of [...repos].slice(0, 15)) items.push(item(name, "Commit signé avec cette adresse", url, date));
    if (!items.length) return result("none", "Aucun compte ni commit public");
    let p = {}, socials = [];
    if (handles.length) try {
      const root2 = "https://api.github.com/users/" + q(handles[0]);
      [p, socials] = (await Promise.all([json(root2), json(root2 + "/social_accounts")])).map((x, i) => x || (i ? [] : {}));
    } catch { /* le compte reste valable sans ces détails */ }
    const shown = socials.map((s) => item(s.provider || "lien", s.url, s.url));
    if (p.twitter_username && !shown.some((s) => s.title.includes("twitter"))) shown.push(item("twitter", p.twitter_username, "https://x.com/" + p.twitter_username));
    return result("found", `${many(handles.length, "compte")}, ${many(commits.total_count, "commit public", "commits publics")}`, [
      ["Noms utilisés", [...names].slice(0, 6).join(", ")], ["Nom affiché", p.name], ["Lieu", p.location], ["Entreprise", p.company],
      ["Site web", p.blog], ["Bio", p.bio], ["Compte créé le", p.created_at?.slice(0, 10)]], items, { handles, accounts: shown });
  }
  async function npm(email) {
    const d = await json(`https://registry.npmjs.org/-/v1/search?text=${q(email)}&size=100`, []);
    const items = [], handles = new Set();
    for (const { package: p } of d.objects) {
      const m = [p.publisher, ...(p.maintainers || [])].find((x) => x?.email?.toLowerCase() === email);
      if (!m) continue;
      items.push(item(p.name, p.description, "https://www.npmjs.com/package/" + p.name, p.date?.slice(0, 10)));
      if (m.username) handles.add(m.username);
    }
    if (!items.length) return result("none", "Aucun paquet publié avec cette adresse");
    return result("found", many(items.length, "paquet"), [["Pseudo npm", [...handles].join(", ")]], items.slice(0, 20), { handles: [...handles] });
  }
  async function pgp(email) {
    const r = await get("https://keys.openpgp.org/vks/v1/by-email/" + q(email));
    if (r.status === 404) return result("none", "Aucune clé PGP vérifiée");
    if (!r.ok) throw new Error("réponse HTTP " + r.status);
    return result("found", "Clé avec adresse vérifiée", [], [item("keys.openpgp.org", "", "https://keys.openpgp.org/search?q=" + q(email))]);
  }

  const SOURCES = [
    ["address", "Adresse", "Local", address], ["dns", "Serveur de mail", "DNS public", dns], ["rdap", "Domaine", "RDAP", rdap],
    ["xon", "Fuites", "XposedOrNot", xon], ["hibp", "Fuites", "Have I Been Pwned", hibp],
    ["leakcheck", "Fuites", "LeakCheck", manual("LeakCheck", "https://leakcheck.io/")],
    ["stealer", "Infostealers", "Hudson Rock", manual("Hudson Rock", "https://www.hudsonrock.com/threat-intelligence-cybercrime-tools")],
    ["gravatar", "Profil", "Gravatar", gravatar], ["github", "Code", "GitHub", github], ["npm", "Paquets", "npm", npm], ["pgp", "Clés PGP", "OpenPGP", pgp],
  ];
  const SITES = [
    ["GitHub", "https://api.github.com/users/{}", [404], "https://github.com/{}", Boolean],
    ["GitLab", "https://gitlab.com/api/v4/users?username={}", [404], "https://gitlab.com/{}", (d) => d.length > 0],
    ["Hacker News", "https://hacker-news.firebaseio.com/v0/user/{}.json", [404], "https://news.ycombinator.com/user?id={}", Boolean],
    ["Keybase", "https://keybase.io/_/api/1.0/user/lookup.json?usernames={}", [404], "https://keybase.io/{}", (d) => (d.them || []).some(Boolean)],
    ["DEV", "https://dev.to/api/users/by_username?url={}", [404], "https://dev.to/{}", Boolean],
    ["Bluesky", "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor={}.bsky.social", [400, 404], "https://bsky.app/profile/{}.bsky.social", Boolean],
    ["Mastodon", "https://mastodon.social/api/v1/accounts/lookup?acct={}", [404], "https://mastodon.social/@{}", Boolean],
    ["Lichess", "https://lichess.org/api/user/{}", [404], "https://lichess.org/@/{}", (d) => !d.disabled],
  ];
  async function checkSite([site, api, absent, page, present], handle) {
    const row = { type: "profile", site, handle, url: page.replace("{}", q(handle)) };
    try {
      const d = await json(api.replace("{}", q(handle)), absent);
      return { ...row, state: d && present(d) ? "found" : "none" };
    } catch (e) { return { ...row, state: "error", error: e.message }; }
  }
  // Seul WordPress.com accepte cette question depuis une page HTML.
  async function onWordpress(email) {
    const d = await (await get(`https://public-api.wordpress.com/rest/v1.1/users/${q(email)}/auth-options`)).json();
    return d.error ? { unknown_user: false, email_login_not_allowed: true }[d.error] : true;
  }
  async function checkWordpress(email) {
    let state = "error";
    try { // adresse inventée d'abord : si elle est « prise », la réponse ne vaut rien
      if (await onWordpress("zq" + crypto.randomUUID().replaceAll("-", "").slice(0, 18) + "@gmail.com") === false)
        state = { true: "found", false: "none" }[await onWordpress(email)] || "error";
    } catch { /* site muet */ }
    return { type: "accounts", rows: [{ site: "WordPress.com", state }] };
  }
  function pickHandles(email, linked) {
    const base = split(email)[0].split("+")[0], out = [], seen = new Set();
    const guess = ROLES.has(base) ? [] : [base, base.replaceAll(".", "")];
    for (const [name, sure] of [...linked.map((h) => [h, true]), ...guess.map((h) => [h, false])])
      if (/^[A-Za-z0-9][A-Za-z0-9_-]{1,37}[A-Za-z0-9]$/.test(name) && !seen.has(name.toLowerCase()) && out.length < 3) {
        seen.add(name.toLowerCase()); out.push({ name, linked: sure });
      }
    return out;
  }
  function synthesise(res) {
    const breaches = [...(res.xon.breaches || [])].sort((a, b) => b.date.localeCompare(a.date));
    const password = breaches.some((b) => b.data.some((d) => /password/i.test(d)));
    const profiles = ["gravatar", "github", "npm", "pgp"].filter((s) => res[s].status === "found").length;
    const reasons = [], advice = [];
    if (breaches.length) reasons.push([Math.min(30, 6 * breaches.length), many(breaches.length, "fuite de données", "fuites de données")]);
    if (password) {
      reasons.push([20, "Un mot de passe figure parmi les données exposées"]);
      advice.push("Change les mots de passe des services touchés, et partout où tu as réutilisé les mêmes.");
    }
    if (breaches.length) advice.push("Active la double authentification, en commençant par ta boîte mail.",
      "Méfie-toi des mails qui citent des informations vraies sur toi : les fuites servent au hameçonnage.");
    if (profiles) reasons.push([Math.min(15, 5 * profiles), many(profiles, "présence publique liée", "présences publiques liées")]);
    if (res.github.status === "found") advice.push("Sur GitHub, active l'adresse « noreply » pour tes prochains commits.");
    if (!advice.length) advice.push("Garde un mot de passe unique et la double authentification sur ta boîte mail.");
    advice.push("Vérifie aussi LeakCheck et Hudson Rock à la main, avec les liens dans la liste des sources.");
    // Le maximum possible ici est 65 : les infostealers ne sont pas testés.
    let score = reasons.reduce((s, r) => s + r[0], 0), level = score >= 60 ? "Élevée" : score >= 25 ? "Moyenne" : "Faible";
    if (res.xon.status === "error") { score = null; level = "Indéterminée"; }
    const failed = SOURCES.filter(([id]) => res[id].status === "error").map(([, l, s]) => `${l} (${s})`);
    return { type: "done", score, level, reasons, advice, breaches, failed, password };
  }

  // Appelle onEvent avec les mêmes événements que le serveur Python.
  async function scan(raw, onEvent) {
    const email = raw.trim().toLowerCase(), res = {};
    onEvent({ type: "start", email, sources: SOURCES.map(([id, label, source]) => ({ id, label, source })) });
    const wordpress = checkWordpress(email);
    await Promise.all(SOURCES.map(async ([id, , , fn]) => {
      try { res[id] = await fn(email); }
      catch (e) { res[id] = result("error", e instanceof TypeError ? "réponse inattendue" : e.message); }
      onEvent({ type: "source", id, ...res[id] });
    }));
    const handles = pickHandles(email, ["github", "gravatar", "npm"].flatMap((s) => res[s].handles || []));
    onEvent({ type: "handles", handles, total: handles.length * SITES.length });
    await Promise.all(handles.flatMap((h) => SITES.map(async (s) => onEvent(await checkSite(s, h.name)))));
    onEvent(await wordpress);
    onEvent(synthesise(res));
  }
  const valid = (m) => m.trim().length <= 254 && EMAIL.test(m.trim());
  return { scan, valid, range: (p) => get("https://api.pwnedpasswords.com/range/" + p) };
})();

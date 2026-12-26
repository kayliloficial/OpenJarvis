"use strict";
const $ = (id) => document.getElementById(id);
// Tout texte externe passe par textContent : jamais de HTML venant d'une source.
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== ""));
  return n;
};
const link = (url, text) =>
  /^https:\/\//.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: text }) : text;
const nf = new Intl.NumberFormat("fr-FR");
const STATE = {
  wait: ["En cours", ""], found: ["Trouvé", "mid"], alert: ["Exposé", "bad"], none: ["Rien trouvé", "ok"],
  info: ["Info", ""], warn: ["À vérifier", "mid"], error: ["Pas de réponse", "mid"], skipped: ["Non testé", ""],
};
const DATA = {
  "email addresses": "Adresse mail", passwords: "Mot de passe", names: "Nom", "phone numbers": "Téléphone",
  usernames: "Pseudo", "ip addresses": "Adresse IP", "dates of birth": "Date de naissance",
  "physical addresses": "Adresse postale", genders: "Genre", "geographic locations": "Localisation",
  "password hints": "Indice de mot de passe", "social media profiles": "Réseaux sociaux", "job titles": "Métier",
};
let report = null;

const SOCIAL = new Set(("instagram twitter x facebook snapchat tiktok linkedin pinterest tumblr reddit discord telegram vk ok myspace spotify soundcloud lastfm " +
  "deezer youtube twitch github gitlab gravatar mastodon bluesky keybase strava patreon imgur flickr quora wattpad xing tellonym vsco plurk badoo tinder " +
  "ask askfm dailymotion skyrock skyblog copainsdavant viadeo steam roblox epicgames minecraft").split(" "));
// Compilations et revendeurs de données : y figurer ne prouve pas qu'un compte existe.
const NOT_A_SITE = /collection|combo|verifications|peopledata|pdl|apollo|exactis|onliner|antipublic|exploit|stealer|naz\.?api|cit0day|synthient|enrichment|telegram|spam|rivercity|trik|b2b|lead|scrape|aggregat|unknown|adapt\.io|compilation|logs/i;
const siteKey = (name) => {
  const k = name.toLowerCase().replace(/\(.*?\)/g, "").replace(/^www\./, "").trim().replace(/\.[a-z.]{2,6}$/, "").replace(/[^a-z0-9]/g, "");
  return k === "x" ? "twitter" : k;
};
const RANK = { sure: 0, shown: 1, maybe: 2 };
const PROOF = { sure: ["Confirmé", "ok"], shown: ["Affiché publiquement", "ok"], maybe: ["Probable", "mid"] };

function linkedAccounts() {
  const map = new Map();
  const add = (site, level, why, url = "", user = "", row = {}) => {
    const key = siteKey(site);
    if (!key) return;
    const a = map.get(key) || { key, site, level, why: [], url: "", users: [], fields: [], avatar: "" };
    if (RANK[level] < RANK[a.level]) a.level = level;
    if (!a.why.includes(why)) a.why.push(why);
    a.url ||= url;
    a.avatar ||= row.avatar || "";
    if (row.fields) a.fields.push(...row.fields.filter((f) => f[0] !== "Pseudo"));
    if (user && !a.users.includes(user)) a.users.push(user);
    map.set(key, a);
  };
  const s = report.sources;
  for (const r of report.accounts) if (r.state === "found") add(r.site, "sure", "Un compte existe avec cette adresse", r.url, r.username, r);
  if (s.gravatar?.status === "found") add("Gravatar", "sure", "Profil lié à l'adresse", "", s.gravatar.handles?.[0], { avatar: s.gravatar.avatar });
  if (s.github?.status === "found") for (const h of s.github.handles || []) add("GitHub", "sure", "Profil ou commits liés à l'adresse", "https://github.com/" + h, h);
  if (s.npm?.status === "found") for (const h of s.npm.handles || []) add("npm", "sure", "Paquets publiés avec l'adresse", "https://www.npmjs.com/~" + h, h);
  for (const [id, label] of [["gravatar", "Gravatar"], ["github", "GitHub"]])
    for (const a of s[id]?.accounts || []) {
      let host = ""; try { host = new URL(a.url).hostname; } catch { /* pas de lien */ }
      add(a.title === "generic" || a.title === "lien" ? host : a.title[0].toUpperCase() + a.title.slice(1), "shown", "Lien affiché sur le profil " + label, a.url, a.sub.startsWith("http") ? "" : a.sub);
    }
  for (const b of report.summary?.breaches || []) {
    const site = b.domain || b.name;
    if (NOT_A_SITE.test(b.name) || NOT_A_SITE.test(site) || !/\.[a-z]{2,}$/i.test(site)) continue;
    add(site, "maybe", `Adresse présente dans la fuite de ${b.date.slice(0, 4) || "date inconnue"}`);
  }
  return [...map.values()].sort((a, b) => RANK[a.level] - RANK[b.level] || SOCIAL.has(b.key) - SOCIAL.has(a.key) || a.site.localeCompare(b.site));
}

// Résumé construit à partir des seuls résultats affichés, sans IA ni supposition.
function renderBrief(sure, maybe) {
  const e = report.summary, out = [], src = report.sources;
  const names = [...new Set([...sure.flatMap((a) => a.fields.filter((f) => /^Nom/.test(f[0])).map((f) => f[1])),
    ...["gravatar", "github"].flatMap((id) => (src[id]?.facts || []).filter((f) => f[0] === "Nom affiché").map((f) => f[1]))])];
  const users = [...new Set(sure.flatMap((a) => a.users))];
  out.push(sure.length ? `Cette adresse a ${sure.length} compte${sure.length > 1 ? "s" : ""}\u00a0: ${sure.slice(0, 6).map((a) => a.site).join(", ")}${sure.length > 6 ? "…" : "."}` : "Aucun compte n'est confirmé pour cette adresse.");
  if (names.length) out.push(`Nom affiché\u00a0: ${names.slice(0, 3).join(" ou ")}.`);
  if (users.length) out.push(`Pseudo\u00a0: ${users.slice(0, 3).join(", ")}.`);
  const years = e.breaches.map((b) => b.date.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)).sort();
  if (e.breaches.length) out.push(`Elle figure dans ${e.breaches.length} fuite${e.breaches.length > 1 ? "s" : ""} de données${years.length ? `, la plus ancienne datant de ${years[0]}` : ""}${e.password ? ", dont au moins une avec un mot de passe" : ""}.`);
  else if (e.score !== null) out.push("Aucune fuite de données connue.");
  if (maybe.length) out.push(`${maybe.length} autre${maybe.length > 1 ? "s sites" : " site"} probable${maybe.length > 1 ? "s" : ""} d'après ces fuites.`);
  if (src.stealer?.infections) out.push("Un appareil lié à l'adresse a été infecté par un voleur de mots de passe.");
  $("brief").textContent = out.join(" ");
  $("briefbox").hidden = false;
}

function renderIdentity(done) {
  const all = linkedAccounts();
  const card = (a) => el("article", { className: "card" },
    a.avatar ? el("img", { className: "pic", src: a.avatar, alt: "" }) : el("span", { className: "pic", ariaHidden: "true", textContent: a.site[0].toUpperCase() }),
    el("b", {}, link(a.url, a.site)),
    el("p", {}, el("span", { className: PROOF[a.level][1], textContent: PROOF[a.level][0] }), a.users.length ? "  " + a.users.join(", ") : ""),
    a.fields.length ? el("dl", {}, ...a.fields.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })])) : null,
    el("p", { className: "why", textContent: a.why.join(". ") }));
  const sure = all.filter((a) => a.level !== "maybe"), maybe = all.filter((a) => a.level === "maybe");
  const n = report.accounts.length;
  $("acctitle").textContent = sure.length ? `${sure.length} compte${sure.length > 1 ? "s" : ""} lié${sure.length > 1 ? "s" : ""} à l'adresse` : "Comptes liés à l'adresse";
  const nodes = [];
  if (sure.length) nodes.push(el("div", { className: "cards" }, ...sure.map(card)));
  else nodes.push(el("p", { textContent: done ? "Aucun compte confirmé sur les sites qui ont répondu." : "Recherche en cours…" }));
  if (maybe.length) nodes.push(el("h4", { textContent: "Probables, d'après les fuites de données" }), el("div", { className: "cards" }, ...maybe.slice(0, 24).map(card)));
  if (maybe.length > 24) nodes.push(el("p", { className: "sub", textContent: `Et ${maybe.length - 24} autres, visibles dans la liste des fuites.` }));
  $("accounts").replaceChildren(...nodes);
  const list = (st) => report.accounts.filter((r) => r.state === st && r.site).map((r) => r.site).sort((a, b) => a.localeCompare(b));
  const fold = (title, names) => names.length ? el("details", {}, el("summary", {}, el("b", { textContent: title }), el("span"), el("span", { textContent: String(names.length) })), el("div", { className: "body", textContent: names.join(", ") })) : null;
  const notes = [fold("Pas de compte détecté", list("none")), fold("Sans réponse fiable", list("error"))].filter(Boolean);
  if (done && window.MailScope) notes.push(el("p", { textContent: "Ce fichier HTML ne teste qu'un site. La version en ligne en teste environ 140, dont Pinterest, Deezer, Adobe et X." }));
  else if (done && n < 10) notes.push(el("p", { textContent: "Liste réduite. Pour environ 140 sites : python -m pip install -r requirements.txt, puis relance MailScope." }));
  $("accnote").replaceChildren(...(done ? notes : []));
  if (done) renderBrief(sure, maybe);

  const facts = [], put = (k, v, src) => { if (v) facts.push([k, v, src]); };
  for (const h of report.handles.filter((x) => x.linked)) put("Pseudo", h.name, "lié à l'adresse");
  const KEEP = ["Nom affiché", "Noms utilisés", "Pseudo npm", "Lieu", "Entreprise", "Site web", "Bio", "Compte créé le", "Nom suggéré par l'adresse"];
  for (const m of report.meta) for (const [k, v] of report.sources[m.id]?.facts || []) if (KEEP.includes(k)) put(k, v, m.source);
  for (const a of sure) { for (const u of a.users) if (!report.handles.some((h) => h.name === u)) put("Pseudo", u, a.site); for (const [k, v] of a.fields) put(k, v, a.site); }
  for (const i of report.sources.pgp?.items || []) if (i.title.includes("<")) put("Identité PGP", i.title, "non vérifiée");
  for (const h of report.handles.filter((x) => !x.linked)) put("Pseudo possible", h.name, "déduit de l'adresse, simple hypothèse");
  const leaked = [...new Set((report.summary?.breaches || []).flatMap((b) => b.data.map((d) => DATA[d.toLowerCase()] || d)))];
  put("Données qui ont fuité", leaked.join(", "), "types seulement, les valeurs ne sont pas publiées");
  $("identity").replaceChildren(facts.length ? el("dl", {}, ...facts.flatMap(([k, v, src]) =>
    [el("dt", { textContent: k }), el("dd", {}, v, el("span", { className: "sub", textContent: "  " + src }))])) : el("p", { className: "sub", textContent: done ? "Aucun identifiant public trouvé." : "Recherche en cours" }));
}

function sourceBody(s) {
  const body = el("div", { className: "body" });
  if (s.facts.length) body.append(el("dl", {}, ...s.facts.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })])));
  if (s.items.length) body.append(el("ul", { className: "items" }, ...s.items.map((i) =>
    el("li", {}, link(i.url, i.title), el("div", { className: "sub", textContent: [i.sub, i.date].filter(Boolean).join(", ") })))));
  return body;
}

function renderSource(meta, s) {
  const [text, cls] = STATE[s.status];
  const cells = [
    el("b", {}, meta.label, el("small", { textContent: meta.source })),
    el("span", { textContent: s.summary }),
    el("span", { className: cls, textContent: text }),
  ];
  const full = s.facts.length || s.items.length;
  const node = full ? el("details", {}, el("summary", {}, ...cells), sourceBody(s)) : el("div", { className: "row" }, ...cells);
  node.id = "src-" + meta.id;
  const old = $(node.id);
  old ? old.replaceWith(node) : $("sources").append(node);
}

function renderHandles(done) {
  $("handlebox").hidden = !report.handles.length;
  $("handles").replaceChildren(...report.handles.map((h) => {
    const rows = report.profiles.filter((p) => p.handle === h.name);
    const hit = rows.filter((p) => p.state === "found").sort((a, b) => a.site.localeCompare(b.site));
    const bad = rows.filter((p) => p.state === "error").map((p) => p.site).sort();
    return el("div", { className: "handle" },
      el("b", { textContent: h.name }),
      el("span", { className: "sub", textContent: h.linked ? "  pseudo lié à l'adresse" : "  déduit de l'adresse, simple hypothèse" }),
      el("div", { className: "sites" }, ...hit.map((p) => link(p.url, p.site))),
      !hit.length && done ? el("p", { className: "sub", textContent: "Aucun compte trouvé sur les sites qui ont répondu." }) : null,
      bad.length ? el("p", { className: "sub", textContent: "Pas de réponse : " + bad.join(", ") }) : null);
  }));
}

function renderBreaches(list) {
  $("breachbox").hidden = !list.length;
  if (!list.length) return;
  $("breachtitle").textContent = list.length > 1 ? `${list.length} fuites contiennent ton adresse` : "1 fuite contient ton adresse";
  const years = {};
  for (const b of list) { const y = +b.date.slice(0, 4); if (y > 1990) years[y] = (years[y] || 0) + 1; }
  const ys = Object.keys(years).map(Number), max = Math.max(...Object.values(years));
  $("years").hidden = ys.length < 2;
  const bars = [];
  if (ys.length > 1) for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    const n = years[y] || 0;
    bars.push(el("div", { title: `${y} : ${n}` }, n ? String(n) : "", el("i", { style: `height:${(n / max) * 66}px` }), el("b", { style: "font-weight:400" }, el("span", { textContent: String(y).slice(0, 2) }), String(y).slice(2))));
  }
  $("years").replaceChildren(...bars);
  $("breaches").replaceChildren(...list.map((b) => {
    const tags = el("span", { className: "tags" }, ...b.data.map((d) =>
      el("span", { className: /password/i.test(d) ? "bad" : "", textContent: DATA[d.toLowerCase()] || d })));
    if (!b.data.length) tags.append(el("small", { textContent: "Détail des données non communiqué" }));
    const facts = [["Site", b.domain], ["Comptes touchés", b.records ? nf.format(b.records) : ""], ["Signalée par", b.sources.join(", ")], ["Description", b.details]].filter((f) => f[1]);
    return el("details", {}, el("summary", {}, el("b", { textContent: b.name }), tags, el("span", { textContent: b.date.slice(0, 7) || "Date inconnue" })),
      sourceBody({ facts, items: [] }));
  }));
}

function renderDone(e) {
  const cls = e.score === null ? "mid" : e.score >= 60 ? "bad" : e.score >= 25 ? "mid" : "ok";
  $("score").className = cls;
  $("score").replaceChildren(...(e.score === null ? ["?"] : [String(e.score), el("small", { textContent: "/100" })]));
  $("level").textContent = "Exposition " + e.level.toLowerCase();
  $("reasons").replaceChildren(...(e.reasons.length ? e.reasons.map(([p, t]) => el("li", {}, el("b", { textContent: "+" + p }), t))
    : [el("li", { textContent: "Aucun élément à risque dans les sources qui ont répondu." })]));
  $("advice").replaceChildren(...e.advice.map((t) => el("li", { textContent: t })));
  $("failed").hidden = !e.failed.length;
  $("failed").textContent = `Résultat incomplet, sans réponse de : ${e.failed.join(", ")}. Relance l'analyse plus tard pour ces sources.`;
  $("synth").hidden = false;
  $("actions").hidden = false;
  $("progress").textContent = "Analyse terminée le " + new Date(report.date).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
  $("bar").style.width = "100%";
  renderBreaches(e.breaches);
  renderHandles(true);
  renderIdentity(true);
}

function onEvent(e) {
  if (e.type === "start") {
    report = { email: e.email, date: new Date().toISOString(), meta: e.sources, sources: {}, handles: [], profiles: [], total: 0, accounts: [], accountsTotal: e.accounts };
    $("who").textContent = e.email;
    for (const m of e.sources) renderSource(m, { status: "wait", summary: "", facts: [], items: [] });
  } else if (e.type === "source") {
    report.sources[e.id] = e;
    renderSource(report.meta.find((m) => m.id === e.id), e);
    if (e.avatar) { $("avatar").src = e.avatar; $("avatar").hidden = false; }
  } else if (e.type === "handles") {
    report.handles = e.handles; report.total = e.total; renderHandles();
  } else if (e.type === "profile") {
    report.profiles.push(e); renderHandles();
  } else if (e.type === "account") {
    report.accounts.push(e);
  } else if (e.type === "done") {
    report.summary = e; renderDone(e); return;
  }
  if (e.type !== "profile") renderIdentity(false);
  const did = Object.keys(report.sources).length + report.accounts.length, all = report.meta.length + report.accountsTotal;
  $("progress").textContent = report.total ? `Pseudos : ${report.profiles.length} sur ${report.total}` : `Sites et sources testés : ${did} sur ${all}`;
  $("bar").style.width = (did / all) * 80 + (report.total ? (report.profiles.length / report.total) * 20 : 0) + "%";
}

function reset() {
  for (const id of ["sources", "handles", "breaches", "years", "accounts", "accnote", "identity"]) $(id).replaceChildren();
  for (const id of ["synth", "breachbox", "handlebox", "failed", "actions", "avatar", "briefbox"]) $(id).hidden = true;
  $("score").textContent = "…"; $("score").className = ""; $("level").textContent = "Analyse en cours";
  $("bar").style.width = "0"; $("report").hidden = false; report = null;
}

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("error").textContent = "";
  $("go").disabled = true;
  try {
    if (window.MailScope) { // version en un seul fichier, sans serveur
      if (!window.MailScope.valid($("email").value)) throw new Error("Cette adresse mail n'est pas valide.");
      reset();
      $("report").scrollIntoView({ behavior: "smooth" });
      return await window.MailScope.scan($("email").value, onEvent);
    }
    const res = await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("email").value }) });
    if (!res.ok) throw new Error((await res.json()).error);
    reset();
    $("report").scrollIntoView({ behavior: "smooth" });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (buf + value).split("\n");
      buf = lines.pop();
      lines.filter(Boolean).forEach((l) => onEvent(JSON.parse(l)));
    }
    if (!report?.summary) throw new Error("L'analyse s'est interrompue. Relance-la.");
  } catch (e) {
    $("error").textContent = e instanceof TypeError && !window.MailScope ? "Le serveur MailScope ne répond pas. Vérifie qu'il tourne toujours dans le terminal." : e.message;
  } finally { $("go").disabled = false; }
});

$("json").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  el("a", { href: url, download: `mailscope-${report.date.slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("print").addEventListener("click", () => window.print());

$("pform").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const out = $("presult");
  out.className = ""; out.textContent = "Vérification…";
  try {
    const raw = await crypto.subtle.digest("SHA-1", new TextEncoder().encode($("pass").value));
    const hex = [...new Uint8Array(raw)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const res = window.MailScope ? await window.MailScope.range(hex.slice(0, 5)) : await fetch("/api/password/" + hex.slice(0, 5));
    if (!res.ok) throw new Error(window.MailScope ? "Pwned Passwords ne répond pas." : (await res.json()).error);
    const hit = (await res.text()).split(/\r?\n/).find((l) => l.startsWith(hex.slice(5) + ":"));
    const n = hit ? +hit.split(":")[1] : 0;
    out.className = n ? "bad" : "ok";
    out.textContent = n ? `Ce mot de passe apparaît ${nf.format(n)} fois dans des fuites. Ne l'utilise plus.` : "Ce mot de passe n'apparaît dans aucune fuite connue de Pwned Passwords.";
    $("pass").value = "";
  } catch (e) { out.className = "mid"; out.textContent = "Vérification impossible. " + e.message; }
});

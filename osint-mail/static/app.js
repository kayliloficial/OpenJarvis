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
}

function onEvent(e) {
  if (e.type === "start") {
    report = { email: e.email, date: new Date().toISOString(), meta: e.sources, sources: {}, handles: [], profiles: [], total: 0 };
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
  } else if (e.type === "done") {
    report.summary = e; renderDone(e); return;
  }
  const a = Object.keys(report.sources).length, n = report.meta.length;
  $("progress").textContent = report.total ? `Pseudos : ${report.profiles.length} sur ${report.total}` : `Sources : ${a} sur ${n}`;
  $("bar").style.width = (a / n) * 60 + (report.total ? (report.profiles.length / report.total) * 40 : 0) + "%";
}

function reset() {
  for (const id of ["sources", "handles", "breaches", "years"]) $(id).replaceChildren();
  for (const id of ["synth", "breachbox", "handlebox", "failed", "actions", "avatar"]) $(id).hidden = true;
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

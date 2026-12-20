/* Mes Rapports — journal quotidien hors connexion (HTML/CSS/JS, aucune dépendance) */
(() => {
  "use strict";

  // ---------- Stockage ----------
  const KEY = "rapports.v1";
  const DRAFT_KEY = "rapports.draft";
  const mem = {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
    set(k, v) {
      try { localStorage.setItem(k, v); }
      catch (e) {
        mem[k] = v;
        if (e?.name === "QuotaExceededError" && !store.warned) {
          store.warned = true;
          setTimeout(() => toast("⚠️ Mémoire pleine : fais une sauvegarde (Réglages) avant de continuer", 6000), 0);
        }
      }
    },
    del(k) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
  };

  const DEFAULT_TAGS = [
    { id: "t-important", name: "Important", color: "#d23b3b", special: true },
    { id: "t-urgent", name: "Urgent", color: "#e8710a", special: true },
    { id: "t-reunion", name: "Réunion", color: "#2f6fde", special: false },
    { id: "t-idee", name: "Idée", color: "#8e44ad", special: false },
    { id: "t-probleme", name: "Problème", color: "#b7791f", special: false },
    { id: "t-reussite", name: "Réussite", color: "#1f9d5c", special: false },
  ];
  const DEFAULT_CUSTOM = {
    preset: "classique", accent: "#2f6fde", bgLight: "#f6f5f2", bgDark: "#15171a",
    bgStyle: "plain", cardStyle: "border", font: "system", fontSize: 16, dateFormat: "short",
    radius: 14, density: "normal", animations: true, haptics: true,
    showTags: true, showMood: true, showHours: true, showPlace: true, showPinned: true, showInsert: true,
    titlePlaceholder: "", contentPlaceholder: "", moods: ["😣", "😕", "😐", "🙂", "😄"],
    appName: "Mes Rapports", firstName: "", startView: "write", weekStart: 1, tabLabels: true,
    tabIcons: ["✏️", "📚", "📅", "📈", "⚙️"],
  };
  const PRESETS = [
    { id: "classique", name: "Classique", accent: "#2f6fde", bgLight: "#f6f5f2", bgDark: "#15171a" },
    { id: "ocean", name: "Océan", accent: "#0e8fa8", bgLight: "#eef6f8", bgDark: "#0f1c22" },
    { id: "foret", name: "Forêt", accent: "#2e7d4f", bgLight: "#f1f5ef", bgDark: "#131a15" },
    { id: "soleil", name: "Coucher de soleil", accent: "#e4572e", bgLight: "#fbf3ee", bgDark: "#1e1512" },
    { id: "lavande", name: "Lavande", accent: "#7b5cd6", bgLight: "#f4f2fb", bgDark: "#17141f" },
    { id: "rose", name: "Rose", accent: "#d63c7a", bgLight: "#fbf1f5", bgDark: "#1f1318" },
    { id: "sable", name: "Sable", accent: "#b07a2a", bgLight: "#f7f1e6", bgDark: "#1c1812" },
    { id: "minuit", name: "Minuit", accent: "#4f7cff", bgLight: "#e9edf5", bgDark: "#0b0f1a" },
    { id: "graphite", name: "Graphite", accent: "#4b5563", bgLight: "#f2f2f2", bgDark: "#121212" },
  ];
  const FONTS = {
    system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif',
    rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", -apple-system, sans-serif',
    serif: 'ui-serif, "New York", Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    hand: '"Noteworthy", "Marker Felt", "Chalkboard SE", "Segoe Print", "Comic Sans MS", cursive',
  };
  const DEFAULT_TEMPLATE =
    "✅ Réalisé :\n- \n\n⏳ En cours :\n- \n\n⚠️ Problèmes rencontrés :\n- \n\n🎯 Pour demain :\n- ";

  let db = load();
  function load() {
    try {
      const raw = store.get(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        return {
          reports: d.reports || [],
          tags: d.tags || structuredClone(DEFAULT_TAGS),
          settings: Object.assign(defaultSettings(), d.settings || {}),
        };
      }
    } catch (e) { console.error(e); }
    return { reports: [], tags: structuredClone(DEFAULT_TAGS), settings: defaultSettings() };
  }
  function defaultSettings() {
    return { custom: structuredClone(DEFAULT_CUSTOM), template: DEFAULT_TEMPLATE, theme: "auto", reminderOn: false, reminderTime: "18:00",
             pinHash: null, syncUrl: "", lastBackup: null };
  }
  // Dans un lien claude.ai (« artifact »), les rapports sont aussi gardés dans le compte Claude.
  const ART = typeof window.claude?.use === "function";
  let cloud = null;          // { api, base } une fois le compte chargé
  const synced = new Map();  // id -> JSON déjà enregistré dans le compte
  let syncedMeta = null;
  let cloudQueue = Promise.resolve();
  let cloudTimer;
  const metaOf = () => JSON.stringify({ tags: db.tags, settings: { ...db.settings, pinHash: null } });

  function persist() {
    store.set(KEY, JSON.stringify(db));
    if (cloud) { clearTimeout(cloudTimer); cloudTimer = setTimeout(pushCloud, 400); }
  }
  function pushCloud() {
    cloudQueue = cloudQueue.then(async () => {
      const { api, base } = cloud;
      try {
        const ids = new Set();
        for (const r of db.reports) {
          ids.add(r.id);
          const j = JSON.stringify(r);
          if (synced.get(r.id) !== j) { await api.doc(base + "/" + r.id).set(JSON.parse(j)); synced.set(r.id, j); }
        }
        for (const id of [...synced.keys()]) if (!ids.has(id)) { await api.doc(base + "/" + id).delete(); synced.delete(id); }
        const m = metaOf();
        if (m !== syncedMeta) { await api.doc(base + "/lists/meta/config").set(JSON.parse(m)); syncedMeta = m; }
        setCloudState("☁️ Enregistré dans ton compte Claude");
      } catch (e) { console.error(e); setCloudState("⚠️ Synchronisation impossible pour l'instant, réessai à la prochaine modification"); }
    });
  }
  function setCloudState(t) { const el = document.getElementById("cloudState"); if (el) el.textContent = t; }

  async function initCloud() {
    if (!ART) return;
    try {
      const [api, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
      if (!api || !user) { setCloudState("Rapports gardés seulement dans ce navigateur (connecte-toi à Claude pour les garder dans ton compte)."); return; }
      const base = "data/users/" + (await user.id());
      setCloudState("Chargement de ton compte…");
      const [rs, meta] = await Promise.all([api.collection(base).get(), api.doc(base + "/lists/meta/config").get()]);
      // Fusion : le plus récent gagne, rien n'est jamais effacé au chargement
      for (const d of rs.docs) {
        const r = d.data(); if (!r || !r.id) continue;
        synced.set(r.id, JSON.stringify(r));
        const cur = db.reports.find((x) => x.id === r.id);
        if (!cur) db.reports.push({ ...r, tags: [...(r.tags || [])] });
        else if ((r.updatedAt || "") > (cur.updatedAt || "")) Object.assign(cur, { ...r, tags: [...(r.tags || [])] });
      }
      if (meta.exists) {
        const m = meta.data();
        syncedMeta = JSON.stringify(m);
        if (Array.isArray(m.tags) && m.tags.length) {
          for (const t of m.tags) { const cur = tagById(t.id); if (cur) Object.assign(cur, t); else db.tags.push({ ...t }); }
        }
        if (m.settings) db.settings = Object.assign(db.settings, m.settings, { pinHash: db.settings.pinHash });
      }
      cloud = { api, base };
      store.set(KEY, JSON.stringify(db));
      applyTheme(); applyCustom(); renderTagPicker(); refreshCurrent(); if (currentView === "settings") renderSettings();
      updateEditHint(); checkReminder();
      pushCloud(); // envoie ce qui n'était que dans ce navigateur
    } catch (e) { console.error(e); setCloudState("⚠️ Compte injoignable : rapports gardés dans ce navigateur."); }
  }

  // ---------- Utilitaires ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const today = () => toISO(new Date());
  const fmtLong = (iso) => fromISO(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const fmtShort = (iso) => {
    const f = db.settings.custom?.dateFormat || "short";
    if (f === "long") return fmtLong(iso);
    if (f === "numeric") return fromISO(iso).toLocaleDateString("fr-FR");
    return fromISO(iso).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  };
  const cust = () => ({ ...DEFAULT_CUSTOM, ...(db.settings.custom || {}) });
  const mood = (n) => cust().moods[n - 1] || DEFAULT_CUSTOM.moods[n - 1] || "";
  const MOOD_COLORS = ["", "#d23b3b", "#e8710a", "#c9a227", "#6bb34a", "#1f9d5c"];
  const tagById = (id) => db.tags.find((t) => t.id === id);
  const words = (s) => (s.trim().match(/\S+/g) || []).length;
  const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
  const haptic = () => { if (!cust().haptics) return; try { navigator.vibrate?.(10); } catch {} };

  function toast(msg, ms = 2200, action) {
    const t = $("#toast");
    t.textContent = msg;
    if (action) {
      const b = document.createElement("button");
      b.className = "toast-action"; b.textContent = action.label;
      b.onclick = () => { t.classList.remove("show"); action.run(); };
      t.appendChild(b);
      ms = Math.max(ms, 5000);
    }
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), ms);
  }
  // Recherche insensible aux accents et à la casse (é = e, ç = c…)
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const ACCENTS = { a: "aàâäáã", e: "eéèêë", i: "iîïí", o: "oôöóõ", u: "uùûüú", c: "cç", y: "yÿ", n: "nñ" };
  const fuzzyRe = (q) => new RegExp("(" + [...norm(q)].map((ch) =>
    ACCENTS[ch] ? `[${ACCENTS[ch]}${ACCENTS[ch].toUpperCase()}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("") + ")", "gi");

  async function sha(s) {
    if (crypto?.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rapports:" + s));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    return btoa("rapports:" + s);
  }

  function ask(msg, { ok = "OK", cancel = "Annuler", danger = false } = {}) {
    return new Promise((res) => {
      const d = $("#askDialog"), okB = $("#askOk"), cB = $("#askCancel");
      $("#askMsg").textContent = msg;
      okB.textContent = ok; cB.textContent = cancel;
      okB.className = "btn " + (danger ? "danger solid" : "primary");
      const done = (v) => { d.close(); res(v); };
      okB.onclick = () => done(true);
      cB.onclick = () => done(false);
      d.oncancel = (e) => { e.preventDefault(); done(false); };
      d.showModal();
    });
  }

  let dlNS = null;
  if (ART) window.claude.use("downloads").then((x) => { dlNS = x; }).catch(() => {});
  async function download(name, content, type) {
    if (ART) {
      if (dlNS) {
        try { await dlNS.save({ filename: name, data: content }); toast("Fichier enregistré ✓"); return true; }
        catch (e) { if (e?.code === "declined") { toast("Téléchargement annulé"); return false; } }
      }
      try { await navigator.clipboard.writeText(content); toast("Téléchargement indisponible : contenu copié"); }
      catch { toast("Export indisponible ici"); }
      return false;
    }
    const blob = new Blob([content], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---------- Thème ----------
  function applyTheme() {
    const t = db.settings.theme;
    const el = document.documentElement;
    if (t === "auto") { if (el.dataset.mine) { el.removeAttribute("data-theme"); delete el.dataset.mine; } }
    else { el.setAttribute("data-theme", t); el.dataset.mine = "1"; }
  }

  // ---------- Navigation ----------
  const TITLES = { write: "Écrire", list: "Rapports", calendar: "Calendrier", stats: "Statistiques", settings: "Réglages" };
  let currentView = "write";
  function show(view) {
    currentView = view;
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    $$(".tab").forEach((t) => {
      const on = t.dataset.view === view;
      t.classList.toggle("active", on);
      if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
    });
    $("#viewTitle").textContent = TITLES[view];
    window.scrollTo({ top: 0 });
    if (view === "list") renderList();
    if (view === "calendar") renderCalendar();
    if (view === "stats") renderStats();
    if (view === "settings") renderSettings();
  }
  $$(".tab").forEach((t) => t.addEventListener("click", () => { haptic(); show(t.dataset.view); }));

  // ---------- Éditeur ----------
  const f = {
    date: $("#fDate"), title: $("#fTitle"), tags: $("#fTags"), mood: $("#fMood"),
    hours: $("#fHours"), place: $("#fPlace"), content: $("#fContent"), pinned: $("#fPinned"),
  };
  let editing = null; // id du rapport en cours de modification
  let selTags = new Set();
  let selMood = 0;

  function renderTagPicker() {
    f.tags.innerHTML = db.tags.map((t) =>
      `<button type="button" class="tag ${t.special ? "special" : ""} ${selTags.has(t.id) ? "on" : ""}" aria-pressed="${selTags.has(t.id)}" style="--c:${esc(t.color)}" data-id="${esc(t.id)}">${esc(t.name)}</button>`
    ).join("");
  }
  f.tags.addEventListener("click", (e) => {
    const b = e.target.closest(".tag"); if (!b) return;
    haptic();
    const id = b.dataset.id;
    selTags.has(id) ? selTags.delete(id) : selTags.add(id);
    b.classList.toggle("on");
    b.setAttribute("aria-pressed", selTags.has(id));
    saveDraft();
  });

  function renderMood() { $$("button", f.mood).forEach((b) => { const on = +b.dataset.mood === selMood; b.classList.toggle("on", on); b.setAttribute("role", "radio"); b.setAttribute("aria-checked", on); }); }
  f.mood.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    haptic();
    const m = +b.dataset.mood;
    selMood = selMood === m ? 0 : m;
    renderMood(); saveDraft();
  });

  $$(".date-shortcuts .chip-btn").forEach((b) => b.addEventListener("click", () => {
    const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.shift));
    f.date.value = toISO(d); saveDraft(); updateEditHint();
  }));

  function autoGrow() {
    f.content.style.height = "auto";
    f.content.style.height = Math.max(180, f.content.scrollHeight + 2) + "px";
  }
  function updateCount() { $("#wordCount").textContent = plural(words(f.content.value), "mot"); }

  function insertAtCursor(text) {
    const ta = f.content;
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    const pos = s + text.length;
    ta.focus(); ta.setSelectionRange(pos, pos);
    autoGrow(); updateCount(); saveDraft();
  }
  const lineStart = () => { const v = f.content.value, s = f.content.selectionStart ?? v.length; return s === 0 || v[s - 1] === "\n" ? "" : "\n"; };
  $("#insertTime").addEventListener("click", () => { const d = new Date(); insertAtCursor(`${lineStart()}${pad(d.getHours())}h${pad(d.getMinutes())} — `); });
  $("#insertBullet").addEventListener("click", () => insertAtCursor(`${lineStart()}- `));
  $("#insertTask").addEventListener("click", () => insertAtCursor(`${lineStart()}☐ `));
  $("#insertTemplate").addEventListener("click", async () => {
    if (f.content.value.trim() && !(await ask("Ajouter le modèle à la suite du texte ?", { ok: "Ajouter" }))) return;
    insertAtCursor((f.content.value.trim() ? "\n\n" : "") + db.settings.template);
  });

  // Continuer les listes automatiquement avec la touche Entrée
  f.content.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const v = f.content.value, s = f.content.selectionStart;
    const ls = v.lastIndexOf("\n", s - 1) + 1;
    const line = v.slice(ls, s);
    const m = line.match(/^(\s*)(- |• |☐ |☑ )(.*)$/);
    if (!m) return;
    e.preventDefault();
    if (!m[3].trim()) { // ligne vide => on sort de la liste
      f.content.value = v.slice(0, ls) + v.slice(s);
      f.content.setSelectionRange(ls, ls);
    } else {
      const marker = m[2] === "☑ " ? "☐ " : m[2];
      insertAtCursor("\n" + m[1] + marker);
    }
    autoGrow(); saveDraft();
  });

  f.content.addEventListener("input", () => { autoGrow(); updateCount(); saveDraft(); });
  f.content.addEventListener("change", updateCarry);
  [f.date, f.title, f.hours, f.place, f.pinned].forEach((el) => el.addEventListener("input", saveDraft));

  function formData() {
    return {
      date: f.date.value || today(),
      title: f.title.value.trim(),
      content: f.content.value.replace(/\s+$/, ""),
      tags: [...selTags].filter(tagById),
      mood: selMood,
      hours: f.hours.value === "" ? null : Math.max(0, Math.min(24, parseFloat(f.hours.value) || 0)),
      place: f.place.value.trim(),
      pinned: f.pinned.checked,
    };
  }

  let draftTimer;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      store.set(DRAFT_KEY, JSON.stringify({ editing, ...formData() }));
      $("#draftState").textContent = "Brouillon enregistré ✓";
    }, 400);
  }

  function fillForm(r) {
    f.date.value = r.date || today();
    f.title.value = r.title || "";
    f.content.value = r.content || "";
    f.hours.value = r.hours ?? "";
    f.place.value = r.place || "";
    f.pinned.checked = !!r.pinned;
    selTags = new Set(r.tags || []);
    selMood = r.mood || 0;
    renderTagPicker(); renderMood(); updateCount();
    requestAnimationFrame(autoGrow);
  }

  function resetForm(keepDate) {
    editing = null;
    fillForm({ date: keepDate || today() });
    store.del(DRAFT_KEY);
    $("#draftState").textContent = "";
    $("#deleteBtn").hidden = true;
    $("#saveBtn").textContent = "Enregistrer";
    updateEditHint();
  }

  function updateEditHint() {
    const h = $("#editHint");
    const existing = db.reports.filter((r) => r.date === f.date.value && r.id !== editing);
    if (editing) { h.hidden = false; h.textContent = "Modification d'un rapport existant."; }
    else if (existing.length) { h.hidden = false; h.textContent = `Il existe déjà ${plural(existing.length, "rapport")} pour cette date. Celui-ci sera ajouté en plus.`; }
    else h.hidden = true;
    updateCarry();
  }
  f.date.addEventListener("change", updateEditHint);

  // Reprendre les tâches non cochées du dernier rapport précédent
  function pendingTasks() {
    const d = f.date.value || today();
    const prev = db.reports.filter((r) => r.date < d && /^☐ /m.test(r.content || ""))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
    if (!prev) return null;
    const tasks = prev.content.split("\n").filter((l) => /^☐ \S/.test(l) && !f.content.value.includes(l));
    return tasks.length ? { prev, tasks } : null;
  }
  function updateCarry() {
    const b = $("#carryBtn"), p = editing ? null : pendingTasks();
    b.hidden = !p;
    if (p) b.textContent = `↪ Reprendre ${plural(p.tasks.length, "tâche")} non faite${p.tasks.length > 1 ? "s" : ""} du ${fmtShort(p.prev.date)}`;
  }
  $("#carryBtn").addEventListener("click", () => {
    const p = pendingTasks(); if (!p) return;
    const v = f.content.value.replace(/\s+$/, "");
    f.content.value = (v ? v + "\n\n" : "") + "⏳ Reporté :\n" + p.tasks.join("\n") + "\n";
    autoGrow(); updateCount(); saveDraft(); updateCarry(); haptic();
    toast("Tâches reprises ✓");
  });

  function editReport(id) {
    const r = db.reports.find((x) => x.id === id); if (!r) return;
    editing = id;
    fillForm(r);
    $("#deleteBtn").hidden = false;
    $("#saveBtn").textContent = "Mettre à jour";
    updateEditHint();
    show("write");
  }

  $("#saveBtn").addEventListener("click", () => {
    const data = formData();
    if (!data.content && !data.title) { toast("Écris au moins un titre ou un texte"); f.content.focus(); return; }
    const now = new Date().toISOString();
    if (editing) {
      const r = db.reports.find((x) => x.id === editing);
      Object.assign(r, data, { updatedAt: now });
      toast("Rapport mis à jour ✓");
    } else {
      db.reports.push({ id: uid(), ...data, createdAt: now, updatedAt: now });
      toast("Rapport enregistré ✓");
    }
    persist(); haptic();
    resetForm(data.date);
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderGreeting();
    checkReminder();
  });

  $("#resetBtn").addEventListener("click", async () => {
    if ((f.content.value.trim() || f.title.value.trim()) && !(await ask("Effacer le formulaire en cours ?", { ok: "Effacer", danger: true }))) return;
    resetForm();
  });

  $("#deleteBtn").addEventListener("click", () => deleteReport(editing, () => resetForm()));

  async function deleteReport(id, after) {
    if (!id || !(await ask("Supprimer définitivement ce rapport ?", { ok: "Supprimer", danger: true }))) return;
    const idx = db.reports.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const [removed] = db.reports.splice(idx, 1);
    persist();
    after?.();
    toast("Rapport supprimé", 5000, { label: "Annuler", run: () => {
      db.reports.splice(Math.min(idx, db.reports.length), 0, removed);
      persist(); refreshCurrent(); updateEditHint(); renderGreeting();
      toast("Rapport restauré ✓");
    } });
  }

  // ---------- Carte de rapport ----------
  function highlight(text, q) {
    const safe = esc(text);
    if (!q) return safe;
    return safe.replace(fuzzyRe(esc(q)), "<mark>$1</mark>");
  }
  function reportCard(r, q = "") {
    const tags = (r.tags || []).map(tagById).filter(Boolean);
    const special = tags.find((t) => t.special);
    const excerpt = (r.content || "").replace(/\n+/g, " · ");
    const metas = [r.mood ? esc(mood(r.mood)) : "", r.hours != null ? `⏱ ${r.hours} h` : "", r.place ? `📍 ${esc(r.place)}` : ""].filter(Boolean).join("  ");
    return `<article class="report ${special ? "has-special" : ""}" data-id="${esc(r.id)}" ${special ? `style="--special-c:${esc(special.color)}"` : ""}>
      <div class="report-top">
        <span class="report-date">${r.pinned ? "⭐ " : ""}${esc(fmtShort(r.date))}</span>
        <span class="report-meta">${metas}</span>
      </div>
      ${r.title ? `<h3 class="report-title">${highlight(r.title, q)}</h3>` : ""}
      ${excerpt ? `<p class="report-excerpt">${highlight(excerpt, q)}</p>` : ""}
      ${tags.length ? `<div class="report-tags">${tags.map((t) => `<span class="tag static on ${t.special ? "special" : ""}" style="--c:${esc(t.color)}">${esc(t.name)}</span>`).join("")}</div>` : ""}
    </article>`;
  }
  function bindCards(container) {
    container.onclick = (e) => { const c = e.target.closest(".report"); if (c) openReport(c.dataset.id); };
  }

  // ---------- Lecture ----------
  const dlg = $("#readDialog");
  let reading = null;
  function renderContent(text) {
    return esc(text).split("\n").map((l) => {
      if (/^☐ /.test(l)) return `<span class="task">☐ <span>${l.slice(2)}</span></span>`;
      if (/^☑ /.test(l)) return `<span class="task">☑ <s>${l.slice(2)}</s></span>`;
      return l;
    }).join("\n");
  }
  function openReport(id) {
    const r = db.reports.find((x) => x.id === id); if (!r) return;
    reading = id;
    const tags = (r.tags || []).map(tagById).filter(Boolean);
    $("#readBody").innerHTML = `
      <div class="report-date">${esc(fmtLong(r.date))}</div>
      <h2 class="read-title">${r.pinned ? "⭐ " : ""}${esc(r.title || "Sans titre")}</h2>
      ${tags.length ? `<div class="report-tags">${tags.map((t) => `<span class="tag static on" style="--c:${esc(t.color)}">${esc(t.name)}</span>`).join("")}</div>` : ""}
      <div class="read-content" id="readContent">${renderContent(r.content || "")}</div>
      <div class="read-meta">
        ${r.mood ? `<span>${esc(mood(r.mood))} Ressenti</span>` : ""}
        ${r.hours != null ? `<span>⏱ ${r.hours} h</span>` : ""}
        ${r.place ? `<span>📍 ${esc(r.place)}</span>` : ""}
        <span>${plural(words(r.content || ""), "mot")}</span>
        <span>Modifié le ${new Date(r.updatedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</span>
      </div>`;
    // Cocher/décocher une tâche directement depuis la lecture
    $("#readContent").onclick = (e) => {
      const t = e.target.closest(".task"); if (!t) return;
      const lines = r.content.split("\n");
      const idx = [...$("#readContent").querySelectorAll(".task")].indexOf(t);
      let k = -1;
      for (let i = 0; i < lines.length; i++) {
        if (/^[☐☑] /.test(lines[i]) && ++k === idx) {
          lines[i] = (lines[i][0] === "☐" ? "☑" : "☐") + lines[i].slice(1);
          break;
        }
      }
      r.content = lines.join("\n"); r.updatedAt = new Date().toISOString();
      persist(); haptic(); openReport(r.id);
    };
    if (!dlg.open) dlg.showModal();
  }
  function closeDialog() { dlg.close(); refreshCurrent(); }
  $("#readClose").addEventListener("click", closeDialog);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) closeDialog(); });
  $("#readEdit").addEventListener("click", () => { dlg.close(); editReport(reading); });
  $("#readDuplicate").addEventListener("click", () => {
    const r = db.reports.find((x) => x.id === reading); if (!r) return;
    dlg.close();
    editing = null;
    fillForm({ ...r, date: today(), pinned: false });
    $("#deleteBtn").hidden = true; $("#saveBtn").textContent = "Enregistrer";
    updateEditHint(); show("write");
    toast("Copie prête pour aujourd'hui");
  });
  $("#readShare").addEventListener("click", async () => {
    const r = db.reports.find((x) => x.id === reading); if (!r) return;
    const tags = (r.tags || []).map(tagById).filter(Boolean).map((t) => "#" + t.name).join(" ");
    const text = `${fmtLong(r.date)}${r.title ? " — " + r.title : ""}\n${tags ? tags + "\n" : ""}\n${r.content}`;
    try {
      if (navigator.share && !ART) { await navigator.share({ title: r.title || "Rapport", text }); return; }
    } catch (e) { if (e?.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(text); toast("Copié : colle-le où tu veux"); } catch { toast("Copie impossible"); }
  });

  function refreshCurrent() {
    if (currentView === "list") renderList();
    if (currentView === "calendar") renderCalendar();
    if (currentView === "stats") renderStats();
  }

  // ---------- Liste ----------
  const filterTags = new Set();
  let onlyPinned = false;
  function renderFilterBar() {
    const sorted = [...db.tags].sort((a, b) => b.special - a.special);
    $("#filterBar").innerHTML =
      `<button class="tag ${onlyPinned ? "on" : ""}" style="--c:#c9a227" data-pin="1">Favoris</button>` +
      sorted.map((t) => `<button class="tag ${t.special ? "special" : ""} ${filterTags.has(t.id) ? "on" : ""}" style="--c:${esc(t.color)}" data-id="${esc(t.id)}">${esc(t.name)}</button>`).join("");
  }
  $("#filterBar").addEventListener("click", (e) => {
    const b = e.target.closest(".tag"); if (!b) return;
    haptic();
    if (b.dataset.pin) onlyPinned = !onlyPinned;
    else filterTags.has(b.dataset.id) ? filterTags.delete(b.dataset.id) : filterTags.add(b.dataset.id);
    renderList();
  });
  let searchTimer;
  $("#search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderList, 150); });
  $("#sortSel").addEventListener("change", renderList);
  $("#rangeSel").addEventListener("change", renderList);

  function inRange(iso, range) {
    if (range === "all") return true;
    const d = fromISO(iso), now = new Date();
    if (range === "month") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    if (range === "year") return d.getFullYear() === now.getFullYear();
    const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - Number(range) + 1);
    return d >= from;
  }

  function renderList() {
    renderFilterBar();
    const q = $("#search").value.trim();
    const ql = norm(q);
    const range = $("#rangeSel").value;
    const sort = $("#sortSel").value;
    let list = db.reports.filter((r) => {
      if (onlyPinned && !r.pinned) return false;
      if (filterTags.size && ![...filterTags].every((t) => r.tags?.includes(t))) return false;
      if (!inRange(r.date, range)) return false;
      if (ql) {
        const tagNames = (r.tags || []).map(tagById).filter(Boolean).map((t) => t.name).join(" ");
        const hay = norm(`${r.title} ${r.content} ${r.place} ${tagNames}`);
        if (!hay.includes(ql)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (sort === "updated") return b.updatedAt.localeCompare(a.updatedAt);
      const c = a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
      return sort === "date-asc" ? c : -c;
    });
    // Les favoris en premier quand on trie par date décroissante sans recherche
    if (sort === "date-desc" && !ql) list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

    shownList = list;
    $("#summaryBtn").hidden = !list.length;
    $("#resultCount").textContent = db.reports.length ? plural(list.length, "rapport") + (list.length !== db.reports.length ? ` sur ${db.reports.length}` : "") : "";
    const el = $("#reportList");
    if (!list.length) {
      el.innerHTML = db.reports.length
        ? `<div class="empty"><span class="big">🔍</span>Aucun rapport ne correspond.</div>`
        : `<div class="empty"><span class="big">📝</span>Aucun rapport pour l'instant.<br>Va dans « Écrire » pour commencer.</div>`;
    } else el.innerHTML = list.map((r) => reportCard(r, q)).join("");
    bindCards(el);
  }

  // ---------- Résumé (pour un chef, un client, un bilan) ----------
  let shownList = [];
  function buildSummary(list) {
    const rs = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    if (!rs.length) return "";
    const hours = rs.reduce((s, r) => s + (r.hours || 0), 0);
    const first = rs[0].date, last = rs[rs.length - 1].date;
    const head = `Résumé du ${fmtLong(first)}${first !== last ? " au " + fmtLong(last) : ""}\n` +
      `${plural(rs.length, "rapport")}${hours ? ` · ${Math.round(hours * 100) / 100} h travaillées` : ""}\n`;
    const body = rs.map((r) => {
      const tags = (r.tags || []).map(tagById).filter(Boolean).map((t) => "#" + t.name.replace(/\s+/g, "")).join(" ");
      const meta = [r.hours != null ? r.hours + " h" : "", r.place, tags].filter(Boolean).join(" · ");
      return `\n■ ${fmtLong(r.date)}${r.title ? " — " + r.title : ""}${meta ? "\n" + meta : ""}${r.content ? "\n" + r.content : ""}`;
    }).join("\n");
    return head + body + "\n";
  }
  $("#summaryBtn").addEventListener("click", () => {
    $("#summaryText").value = buildSummary(shownList);
    $("#summaryDialog").showModal();
  });
  $("#summaryCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#summaryText").value); toast("Résumé copié ✓"); }
    catch { $("#summaryText").select(); toast("Sélectionné : copie-le avec le menu"); }
  });
  $("#summaryDownload").addEventListener("click", () => download(`resume-${today()}.txt`, $("#summaryText").value, "text/plain"));
  $("#summaryClose").addEventListener("click", () => $("#summaryDialog").close());

  // ---------- Calendrier ----------
  let calMonth = new Date(); calMonth.setDate(1);
  let calSel = today();
  $("#calPrev").addEventListener("click", () => { calMonth.setMonth(calMonth.getMonth() - 1); renderCalendar(); });
  $("#calNext").addEventListener("click", () => { calMonth.setMonth(calMonth.getMonth() + 1); renderCalendar(); });
  // Balayage gauche/droite sur le calendrier
  (() => {
    let x0 = null;
    const g = $("#calGrid");
    g.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    g.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) { calMonth.setMonth(calMonth.getMonth() + (dx < 0 ? 1 : -1)); renderCalendar(); }
    });
  })();

  function renderCalendar() {
    $("#calLabel").textContent = calMonth.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    const byDate = {};
    db.reports.forEach((r) => (byDate[r.date] ||= []).push(r));
    const first = new Date(calMonth);
    const ws = Number(cust().weekStart);
    const dow = ["D", "L", "M", "M", "J", "V", "S"];
    $("#calDow").innerHTML = Array.from({ length: 7 }, (_, i) => `<span>${dow[(i + ws) % 7]}</span>`).join("");
    const startOffset = (first.getDay() - ws + 7) % 7;
    const start = new Date(first); start.setDate(1 - startOffset);
    const t = today();
    let html = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const iso = toISO(d);
      const rs = byDate[iso] || [];
      const colors = [];
      rs.forEach((r) => (r.tags || []).forEach((id) => { const tg = tagById(id); if (tg && colors.length < 3 && !colors.includes(tg.color)) colors.push(tg.color); }));
      if (rs.length && !colors.length) colors.push("var(--accent)");
      html += `<button class="cal-day ${d.getMonth() !== calMonth.getMonth() ? "other" : ""} ${iso === t ? "today" : ""} ${iso === calSel ? "selected" : ""} ${rs.length ? "has" : ""}" data-date="${iso}" aria-label="${esc(fmtLong(iso))}${rs.length ? ", " + plural(rs.length, "rapport") : ""}">
        <span>${d.getDate()}</span><span class="cal-dots">${colors.map((c) => `<i style="--c:${esc(c)}"></i>`).join("")}</span></button>`;
    }
    $("#calGrid").innerHTML = html;
    $("#calGrid").onclick = (e) => {
      const b = e.target.closest(".cal-day"); if (!b) return;
      haptic(); calSel = b.dataset.date;
      const d = fromISO(calSel);
      if (d.getMonth() !== calMonth.getMonth()) { calMonth = new Date(d.getFullYear(), d.getMonth(), 1); }
      renderCalendar();
    };
    const rs = (byDate[calSel] || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    $("#calDayTitle").textContent = fmtLong(calSel);
    const el = $("#calDayList");
    el.innerHTML = (rs.length ? rs.map((r) => reportCard(r)).join("") : `<div class="empty">Aucun rapport ce jour-là.</div>`) +
      `<button class="btn primary full" id="calWrite">✏️ Écrire pour ce jour</button>`;
    bindCards(el);
    $("#calWrite").onclick = (e) => { e.stopPropagation(); resetForm(calSel); show("write"); f.content.focus(); };
  }

  // ---------- Statistiques ----------
  function streak() {
    const dates = new Set(db.reports.map((r) => r.date));
    const d = new Date();
    if (!dates.has(toISO(d))) d.setDate(d.getDate() - 1); // la série n'est pas cassée si on n'a pas encore écrit aujourd'hui
    let n = 0;
    while (dates.has(toISO(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function bestStreak() {
    const ds = [...new Set(db.reports.map((r) => r.date))].sort();
    let best = 0, cur = 0, prev = null;
    ds.forEach((s) => {
      const d = fromISO(s);
      if (prev && (d - prev) / 864e5 === 1) cur++; else cur = 1;
      best = Math.max(best, cur); prev = d;
    });
    return best;
  }
  function renderStats() {
    const R = db.reports;
    const totalWords = R.reduce((s, r) => s + words(r.content || ""), 0);
    const monthHours = R.filter((r) => inRange(r.date, "month")).reduce((s, r) => s + (r.hours || 0), 0);
    const days = new Set(R.map((r) => r.date)).size;
    const stats = [
      [R.length, "rapports au total"],
      [streak() + " 🔥", "jours d'affilée"],
      [bestStreak(), "meilleure série"],
      [days, "jours documentés"],
      [R.filter((r) => inRange(r.date, "month")).length, "rapports ce mois"],
      [Math.round(monthHours * 100) / 100 + " h", "heures ce mois"],
      [totalWords.toLocaleString("fr-FR"), "mots écrits"],
      [R.length ? Math.round(totalWords / R.length) : 0, "mots par rapport"],
    ];
    $("#statGrid").innerHTML = stats.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${l}</span></div>`).join("");

    // Semaines
    const weeks = [];
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    for (let i = 11; i >= 0; i--) {
      const s = new Date(monday); s.setDate(monday.getDate() - i * 7);
      const e = new Date(s); e.setDate(s.getDate() + 7);
      const n = R.filter((r) => { const d = fromISO(r.date); return d >= s && d < e; }).length;
      weeks.push({ s, n });
    }
    const max = Math.max(1, ...weeks.map((w) => w.n));
    $("#weekBars").innerHTML = weeks.map((w) =>
      `<div class="bar" title="${w.n}"><small>${w.n || ""}</small><i style="height:${(w.n / max) * 100}%"></i><small>${w.s.getDate()}/${w.s.getMonth() + 1}</small></div>`).join("");

    // Étiquettes
    const counts = db.tags.map((t) => ({ t, n: R.filter((r) => r.tags?.includes(t.id)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
    const tmax = Math.max(1, ...counts.map((c) => c.n));
    $("#tagStats").innerHTML = counts.length
      ? counts.map(({ t, n }) => `<div class="tag-stat"><span class="tag static on" style="--c:${esc(t.color)}">${esc(t.name)}</span><div class="track"><i style="--c:${esc(t.color)};width:${(n / tmax) * 100}%"></i></div><span class="n">${n}</span></div>`).join("")
      : `<p class="muted">Aucune étiquette utilisée pour l'instant.</p>`;

    // Humeur 30 jours
    let cells = "";
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const iso = toISO(d);
      const ms = R.filter((r) => r.date === iso && r.mood).map((r) => r.mood);
      const avg = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0;
      cells += `<i title="${esc(fmtShort(iso))}${avg ? " " + esc(mood(avg)) : ""}" style="${avg ? `background:${MOOD_COLORS[avg]}` : ""}"></i>`;
    }
    $("#moodStrip").innerHTML = cells;
  }

  // ---------- Réglages ----------
  function renderSettings() {
    renderCustom();
    $("#tagManager").innerHTML = db.tags.map((t) => `
      <div class="tag-row" data-id="${esc(t.id)}">
        <input type="color" value="${esc(t.color)}" data-act="color" aria-label="Couleur">
        <input type="text" class="grow" value="${esc(t.name)}" data-act="name" maxlength="24" aria-label="Nom">
        <button class="icon-btn" data-act="special" title="Spéciale" aria-label="Basculer spéciale">${t.special ? "★" : "☆"}</button>
        <button class="icon-btn" data-act="del" aria-label="Supprimer">🗑</button>
      </div>`).join("");
    $("#templateText").value = db.settings.template;
    $("#reminderOn").checked = db.settings.reminderOn;
    $("#reminderTime").value = db.settings.reminderTime;
    $("#syncUrl").value = db.settings.syncUrl;
    $("#themeSel").value = db.settings.theme;
    $("#lastBackup").textContent = db.settings.lastBackup
      ? "Dernière sauvegarde : " + new Date(db.settings.lastBackup).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })
      : "Aucune sauvegarde exportée. Pense à en faire une régulièrement !";
  }
  $("#tagManager").addEventListener("change", (e) => {
    const row = e.target.closest(".tag-row"); if (!row) return;
    const t = tagById(row.dataset.id);
    if (e.target.dataset.act === "color") t.color = e.target.value;
    if (e.target.dataset.act === "name") t.name = e.target.value.trim() || t.name;
    persist(); renderTagPicker();
  });
  $("#tagManager").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const row = b.closest(".tag-row"); const t = tagById(row.dataset.id);
    if (b.dataset.act === "special") { t.special = !t.special; }
    if (b.dataset.act === "del") {
      const used = db.reports.filter((r) => r.tags?.includes(t.id)).length;
      if (!(await ask(`Supprimer l'étiquette « ${t.name} » ?${used ? ` Elle sera retirée de ${plural(used, "rapport")}.` : ""}`, { ok: "Supprimer", danger: true }))) return;
      db.tags = db.tags.filter((x) => x.id !== t.id);
      db.reports.forEach((r) => { r.tags = (r.tags || []).filter((x) => x !== t.id); });
      selTags.delete(t.id); filterTags.delete(t.id);
    }
    persist(); renderSettings(); renderTagPicker();
  });
  $("#addTagBtn").addEventListener("click", () => {
    const name = $("#newTagName").value.trim();
    if (!name) { toast("Donne un nom à l'étiquette"); return; }
    if (db.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) { toast("Cette étiquette existe déjà"); return; }
    db.tags.push({ id: "t-" + uid(), name, color: $("#newTagColor").value, special: $("#newTagSpecial").checked });
    $("#newTagName").value = ""; $("#newTagSpecial").checked = false;
    persist(); renderSettings(); renderTagPicker(); toast("Étiquette ajoutée ✓");
  });
  $("#saveTemplate").addEventListener("click", () => { db.settings.template = $("#templateText").value; persist(); toast("Modèle enregistré ✓"); });
  $("#reminderOn").addEventListener("change", (e) => { db.settings.reminderOn = e.target.checked; persist(); checkReminder(); });
  $("#reminderTime").addEventListener("change", (e) => { db.settings.reminderTime = e.target.value; persist(); checkReminder(); });
  $("#themeSel").addEventListener("change", (e) => { db.settings.theme = e.target.value; persist(); applyTheme(); });
  $("#syncUrl").addEventListener("change", (e) => { db.settings.syncUrl = e.target.value.trim().replace(/\/$/, ""); persist(); });

  // Exports
  const stamp = () => today();
  $("#exportJson").addEventListener("click", async () => {
    const okSaved = await download(`rapports-sauvegarde-${stamp()}.json`, JSON.stringify({ app: "mes-rapports", version: 1, exportedAt: new Date().toISOString(), ...db, settings: { ...db.settings, pinHash: null } }, null, 2), "application/json");
    if (okSaved !== false) { db.settings.lastBackup = new Date().toISOString(); persist(); renderSettings(); }
  });
  const sortedReports = () => [...db.reports].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  $("#exportMd").addEventListener("click", () => {
    const md = "# Mes rapports\n\n" + sortedReports().map((r) => {
      const tags = (r.tags || []).map(tagById).filter(Boolean).map((t) => "`" + t.name + "`").join(" ");
      const meta = [r.mood ? "Ressenti : " + mood(r.mood) : "", r.hours != null ? `Heures : ${r.hours}` : "", r.place ? "Lieu : " + r.place : ""].filter(Boolean).join(" · ");
      return `## ${fmtLong(r.date)}${r.title ? " — " + r.title : ""}\n${tags ? tags + "\n" : ""}${meta ? "_" + meta + "_\n" : ""}\n${r.content}\n`;
    }).join("\n---\n\n");
    download(`rapports-${stamp()}.md`, md, "text/markdown");
  });
  $("#exportCsv").addEventListener("click", () => {
    const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const rows = [["Date", "Titre", "Étiquettes", "Ressenti", "Heures", "Lieu", "Favori", "Contenu"]];
    sortedReports().forEach((r) => rows.push([r.date, r.title, (r.tags || []).map(tagById).filter(Boolean).map((t) => t.name).join(", "), r.mood || "", r.hours ?? "", r.place, r.pinned ? "oui" : "", r.content]));
    download(`rapports-${stamp()}.csv`, "\uFEFF" + rows.map((r) => r.map(q).join(";")).join("\r\n"), "text/csv");
  });
  $("#exportPdf").addEventListener("click", () => {
    let area = $("#printArea");
    if (!area) { area = document.createElement("div"); area.id = "printArea"; document.body.appendChild(area); }
    area.innerHTML = `<h1>Mes rapports</h1>` + sortedReports().map((r) => `<article><h2>${esc(fmtLong(r.date))}${r.title ? " — " + esc(r.title) : ""}</h2>
      <div class="p-meta">${(r.tags || []).map(tagById).filter(Boolean).map((t) => esc(t.name)).join(", ")}${r.hours != null ? ` · ${r.hours} h` : ""}${r.place ? " · " + esc(r.place) : ""}</div>
      <div class="p-body">${esc(r.content)}</div></article>`).join("");
    setTimeout(() => window.print(), 50);
  });

  function importData(d, mode) {
    if (!d || !Array.isArray(d.reports)) throw new Error("Fichier invalide");
    if (mode === "replace") {
      db.reports = d.reports;
      db.tags = d.tags?.length ? d.tags : db.tags;
    } else {
      const ids = new Set(db.reports.map((r) => r.id));
      let added = 0;
      d.reports.forEach((r) => { if (!ids.has(r.id)) { db.reports.push(r); added++; } else {
        const cur = db.reports.find((x) => x.id === r.id);
        if ((r.updatedAt || "") > (cur.updatedAt || "")) Object.assign(cur, r);
      } });
      (d.tags || []).forEach((t) => { if (!tagById(t.id)) db.tags.push(t); });
      return added;
    }
    return d.reports.length;
  }
  $("#importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.reports)) throw new Error("Fichier invalide");
      const replace = await ask(`Ce fichier contient ${plural(d.reports.length, "rapport")}. Remplacer tous tes rapports actuels, ou les fusionner avec ceux du fichier ?`, { ok: "Tout remplacer", cancel: "Fusionner", danger: true });
      const n = importData(d, replace ? "replace" : "merge");
      persist(); renderTagPicker(); renderSettings();
      toast(replace ? `${plural(n, "rapport")} restauré(s)` : `${plural(n, "nouveau rapport")} ajouté(s)`);
    } catch (err) { toast("Impossible de lire ce fichier"); console.error(err); }
    e.target.value = "";
  });

  // Synchronisation avec server.py
  async function sync(dir) {
    const url = db.settings.syncUrl;
    if (!url) { toast("Indique l'adresse du serveur"); return; }
    try {
      if (dir === "push") {
        const res = await fetch(url + "/api/data", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reports: db.reports, tags: db.tags }) });
        if (!res.ok) throw new Error(res.status);
        toast("Envoyé au serveur ✓");
      } else {
        const res = await fetch(url + "/api/data");
        if (!res.ok) throw new Error(res.status);
        const n = importData(await res.json(), "merge");
        persist(); renderTagPicker(); toast(`${plural(n, "nouveau rapport")} récupéré(s)`);
      }
    } catch (err) { toast("Serveur injoignable"); console.error(err); }
  }
  $("#syncPush").addEventListener("click", () => sync("push"));
  $("#syncPull").addEventListener("click", () => sync("pull"));

  // Code PIN
  $("#setPin").addEventListener("click", async () => {
    const v = $("#pinInput").value;
    if (!/^\d{4}$/.test(v)) { toast("Le code doit faire 4 chiffres"); return; }
    db.settings.pinHash = await sha(v); persist();
    $("#pinInput").value = ""; $("#lockBtn").hidden = false;
    toast("Code activé 🔒");
  });
  $("#removePin").addEventListener("click", () => { db.settings.pinHash = null; persist(); $("#lockBtn").hidden = true; toast("Code retiré"); });
  function lock() {
    if (!db.settings.pinHash) return;
    $("#lockScreen").hidden = false; $("#unlockInput").value = ""; $("#unlockError").textContent = "";
    setTimeout(() => $("#unlockInput").focus(), 50);
  }
  $("#lockBtn").addEventListener("click", lock);
  $("#unlockInput").addEventListener("input", async (e) => {
    if (e.target.value.length < 4) return;
    if (await sha(e.target.value) === db.settings.pinHash) { $("#lockScreen").hidden = true; }
    else { $("#unlockError").textContent = "Code incorrect"; e.target.value = ""; try { navigator.vibrate?.([30, 40, 30]); } catch {} }
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") lock(); else checkReminder(); });

  $("#wipeAll").addEventListener("click", async () => {
    if (!(await ask("Effacer TOUS les rapports et réglages ? Cette action est irréversible.", { ok: "Continuer", danger: true }))) return;
    if (!(await ask("Dernière confirmation : tout sera perdu définitivement. Pense à faire une sauvegarde avant.", { ok: "Tout effacer", danger: true }))) return;
    db = { reports: [], tags: structuredClone(DEFAULT_TAGS), settings: defaultSettings() };
    persist(); store.del(DRAFT_KEY); applyTheme(); resetForm(); renderSettings(); toast("Tout a été effacé");
  });

  // ---------- Personnalisation ----------
  function applyCustom() {
    const c = cust();
    const light = `--accent:${c.accent};--bg:${c.bgLight};--surface:color-mix(in srgb, ${c.bgLight} 18%, #fff);--surface-2:color-mix(in srgb, ${c.bgLight}, #000 4%);--border:color-mix(in srgb, ${c.bgLight}, #000 10%);`;
    const dark = `--accent:color-mix(in srgb, ${c.accent}, #fff 18%);--bg:${c.bgDark};--surface:color-mix(in srgb, ${c.bgDark}, #fff 6%);--surface-2:color-mix(in srgb, ${c.bgDark}, #fff 11%);--border:color-mix(in srgb, ${c.bgDark}, #fff 17%);`;
    const common = `--font:${FONTS[c.font] || FONTS.system};--fs:${Number(c.fontSize) || 16}px;--radius:${Number(c.radius)}px;`;
    let st = $("#customStyle");
    if (!st) { st = document.createElement("style"); st.id = "customStyle"; document.head.appendChild(st); }
    st.textContent = `:root{${common}${light}}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}
:root[data-theme="dark"]{${dark}}`;
    const meta = $$('meta[name="theme-color"]');
    if (meta[0]) meta[0].content = c.bgLight;
    if (meta[1]) meta[1].content = c.bgDark;

    const b = document.body;
    b.className = b.className.replace(/\b(density|cards|bg)-\S+|\bno-anim\b|\bno-tablabels\b/g, "").trim();
    b.classList.add("density-" + c.density, "cards-" + c.cardStyle, "bg-" + c.bgStyle);
    if (!c.animations) b.classList.add("no-anim");
    if (!c.tabLabels) b.classList.add("no-tablabels");

    $$("[data-field]").forEach((el) => { el.hidden = c[el.dataset.field] === false; });
    $$("button", f.mood).forEach((btn) => { btn.textContent = mood(+btn.dataset.mood); });
    $$(".tab .ti").forEach((el, i) => { el.textContent = c.tabIcons[i] || DEFAULT_CUSTOM.tabIcons[i]; });
    f.title.placeholder = c.titlePlaceholder || "Ex. : Chantier, réunion client…";
    f.content.placeholder = c.contentPlaceholder || "Décris ta journée… (astuce : appuie sur le micro du clavier pour dicter)";
    document.title = c.appName || DEFAULT_CUSTOM.appName;
    renderGreeting();
  }

  function renderGreeting() {
    const c = cust(), g = $("#greeting");
    if (!c.firstName.trim()) { g.hidden = true; return; }
    const h = new Date().getHours();
    const hello = h < 5 ? "Bonne nuit" : h < 18 ? "Bonjour" : "Bonsoir";
    const done = db.reports.some((r) => r.date === today());
    g.innerHTML = `${hello} <b>${esc(c.firstName.trim())}</b> 👋 · ${esc(fmtLong(today()))}${done ? " · rapport du jour écrit ✓" : ""}`;
    g.hidden = false;
  }

  function renderCustom() {
    const c = cust();
    $$("[data-c]").forEach((el) => {
      const v = c[el.dataset.c];
      if (el.type === "checkbox") el.checked = !!v; else el.value = v;
    });
    $("#fontSizeVal").textContent = c.fontSize + " px";
    $("#radiusVal").textContent = c.radius + " px";
    $("#presetGrid").innerHTML = PRESETS.map((p) => `<button type="button" class="preset ${c.preset === p.id ? "on" : ""}" data-p="${p.id}">
      <span class="sw"><i style="background:${p.bgLight}"></i><i style="background:${p.accent}"></i><i style="background:${p.bgDark}"></i></span>${esc(p.name)}</button>`).join("");
    $("#moodInputs").innerHTML = c.moods.map((m, i) => `<input type="text" maxlength="8" value="${esc(m)}" data-i="${i}" aria-label="Emoji ${i + 1}">`).join("");
    $("#tabInputs").innerHTML = c.tabIcons.map((m, i) => `<input type="text" maxlength="8" value="${esc(m)}" data-i="${i}" aria-label="Icône ${TITLES[Object.keys(TITLES)[i]]}">`).join("");
  }

  function setCustom(patch) {
    db.settings.custom = { ...cust(), ...patch };
    applyCustom(); persist();
  }
  const NUM_KEYS = ["fontSize", "radius", "weekStart"];
  $("#customCard").addEventListener("input", (e) => {
    const el = e.target, k = el.dataset.c;
    if (k) {
      let v = el.type === "checkbox" ? el.checked : el.value;
      if (NUM_KEYS.includes(k)) v = Number(v);
      const patch = { [k]: v };
      if (["accent", "bgLight", "bgDark"].includes(k)) patch.preset = "perso";
      setCustom(patch);
      if (k === "fontSize") $("#fontSizeVal").textContent = v + " px";
      if (k === "radius") $("#radiusVal").textContent = v + " px";
      if (patch.preset) $$(".preset").forEach((p) => p.classList.remove("on"));
      return;
    }
    const list = el.closest("#moodInputs") ? "moods" : el.closest("#tabInputs") ? "tabIcons" : null;
    if (list) {
      const arr = [...cust()[list]];
      arr[+el.dataset.i] = el.value.trim() || DEFAULT_CUSTOM[list][+el.dataset.i];
      setCustom({ [list]: arr });
    }
  });
  $("#presetGrid").addEventListener("click", (e) => {
    const b = e.target.closest(".preset"); if (!b) return;
    const p = PRESETS.find((x) => x.id === b.dataset.p);
    haptic();
    setCustom({ preset: p.id, accent: p.accent, bgLight: p.bgLight, bgDark: p.bgDark });
    renderCustom();
  });
  $("#resetCustom").addEventListener("click", async () => {
    if (!(await ask("Remettre toute l'apparence comme au départ ? Tes rapports ne sont pas touchés.", { ok: "Réinitialiser", danger: true }))) return;
    db.settings.custom = structuredClone(DEFAULT_CUSTOM);
    db.settings.theme = "auto";
    applyTheme(); applyCustom(); persist(); renderCustom(); $("#themeSel").value = "auto";
    toast("Apparence réinitialisée");
  });
  $("#copyTheme").addEventListener("click", async () => {
    const { firstName, ...theme } = cust();
    try { await navigator.clipboard.writeText(JSON.stringify({ rapportsTheme: 1, theme: db.settings.theme, ...theme })); toast("Thème copié : envoie-le à qui tu veux"); }
    catch { toast("Copie impossible"); }
  });
  $("#pasteTheme").addEventListener("click", async () => {
    let txt = "";
    try { txt = await navigator.clipboard.readText(); } catch {}
    if (!txt) { toast("Copie d'abord un thème, puis réessaie"); return; }
    try {
      const t = JSON.parse(txt);
      if (!t.rapportsTheme) throw 0;
      const patch = {};
      for (const k of Object.keys(DEFAULT_CUSTOM)) if (k in t && k !== "firstName" && typeof t[k] === typeof DEFAULT_CUSTOM[k]) patch[k] = t[k];
      if (["auto", "light", "dark"].includes(t.theme)) { db.settings.theme = t.theme; applyTheme(); }
      setCustom(patch); renderCustom(); $("#themeSel").value = db.settings.theme;
      toast("Thème appliqué ✓");
    } catch { toast("Ce n'est pas un thème valide"); }
  });

  // ---------- Rappel ----------
  let bannerDismissed = null;
  function checkReminder() {
    const s = db.settings;
    const b = $("#reminderBanner");
    if (!s.reminderOn || bannerDismissed === today()) { b.hidden = true; return; }
    const [h, m] = s.reminderTime.split(":").map(Number);
    const now = new Date();
    const late = now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
    b.hidden = !(late && !db.reports.some((r) => r.date === today()));
  }
  $("#bannerWrite").addEventListener("click", () => { $("#reminderBanner").hidden = true; resetForm(); show("write"); f.content.focus(); });
  $("#bannerClose").addEventListener("click", () => { bannerDismissed = today(); $("#reminderBanner").hidden = true; });
  setInterval(checkReminder, 60_000);

  // ---------- Démarrage ----------
  applyTheme();
  applyCustom();
  const draft = (() => { try { return JSON.parse(store.get(DRAFT_KEY)); } catch { return null; } })();
  if (draft && (draft.content || draft.title)) {
    if (draft.editing && db.reports.some((r) => r.id === draft.editing)) {
      editing = draft.editing; $("#deleteBtn").hidden = false; $("#saveBtn").textContent = "Mettre à jour";
    }
    fillForm(draft);
    $("#draftState").textContent = "Brouillon restauré";
  } else resetForm();
  updateEditHint();
  if (db.settings.pinHash) { $("#lockBtn").hidden = false; lock(); }
  checkReminder();

  // Raccourci clavier ⌘/Ctrl + S pour enregistrer
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (currentView === "write") $("#saveBtn").click(); }
  });

  // Ouvrir directement un onglet via l'URL (raccourcis de l'écran d'accueil)
  const v = new URLSearchParams(location.search).get("view");
  if (v && TITLES[v]) show(v);
  else if (cust().startView !== "write" && TITLES[cust().startView]) show(cust().startView);

  // Version lien claude.ai : on masque ce qui n'y marche pas, et on garde les rapports dans le compte
  if (ART) {
    ["#exportPdf", "#syncCard", "#installCard"].forEach((s) => { const el = $(s); if (el) el.hidden = true; });
    $("#cloudCard").hidden = false;
    // Si la page se recharge (nouvelle version), le formulaire en cours est remis en place
    const hot = window.claude.hot;
    hot?.snapshot?.(() => ({ editing, form: formData() }));
    hot?.ready?.((d) => {
      if (d?.form && (d.form.content || d.form.title)) {
        if (d.editing && db.reports.some((r) => r.id === d.editing)) { editing = d.editing; $("#deleteBtn").hidden = false; $("#saveBtn").textContent = "Mettre à jour"; }
        fillForm(d.form); updateEditHint();
      }
    });
    setTimeout(initCloud, 0);
  }

  // Mode hors connexion
  if (!ART && "serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller)
            toast("Nouvelle version disponible", 8000, { label: "Recharger", run: () => location.reload() });
        });
      });
    }).catch(() => {});
  }
})();

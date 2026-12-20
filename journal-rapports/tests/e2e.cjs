// Tests de bout en bout : node tests/e2e.cjs  (nécessite Playwright + Chromium et python3)
const { chromium, devices } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");

const PORT = 8799;
const URL = `http://localhost:${PORT}/`;
let passed = 0, failed = 0;
const ok = (cond, name) => { cond ? passed++ : failed++; console.log(`${cond ? "✔" : "✘"} ${name}`); };

(async () => {
  const srv = spawn("python3", [path.join(__dirname, "..", "server.py")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ ...devices["iPhone 14"] });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(URL);

    // Écrire un rapport avec étiquette spéciale et une tâche
    await p.click('.date-shortcuts [data-shift="-1"]');
    await p.fill("#fTitle", "Réunion équipe");
    await p.click('#fTags .tag[data-id="t-important"]');
    await p.click('#fMood [data-mood="4"]');
    await p.fill("#fHours", "7.5");
    await p.fill("#fContent", "- Point budget\n☐ Envoyer le devis\n☑ Appeler le client");
    await p.click("#saveBtn");
    ok(await p.evaluate(() => JSON.parse(localStorage.getItem("rapports.v1")).reports.length === 1), "un rapport est enregistré");

    // Reprise des tâches non faites sur le rapport du jour
    await p.click('.date-shortcuts [data-shift="0"]');
    ok(await p.isVisible("#carryBtn"), "proposition de reprendre les tâches de la veille");
    await p.click("#carryBtn");
    const content = await p.inputValue("#fContent");
    ok(content.includes("☐ Envoyer le devis") && !content.includes("Appeler le client"), "seules les tâches non cochées sont reprises");
    await p.fill("#fTitle", "Bureau");
    await p.click("#saveBtn");

    // Recherche sans accents + filtre étiquette
    await p.click('.tab[data-view="list"]');
    await p.fill("#search", "reunion equipe");
    await p.waitForTimeout(250);
    ok((await p.textContent("#resultCount")).startsWith("1 rapport"), "recherche insensible aux accents");
    ok((await p.locator(".report mark").count()) > 0, "mots trouvés surlignés");
    await p.fill("#search", "");
    await p.click('#filterBar .tag[data-id="t-important"]');
    await p.waitForTimeout(100);
    ok((await p.locator(".report").count()) === 1, "filtre par étiquette spéciale");
    await p.click('#filterBar .tag[data-id="t-important"]');

    // Résumé
    await p.click("#summaryBtn");
    const sum = await p.inputValue("#summaryText");
    ok(sum.includes("2 rapports") && sum.includes("7.5 h"), "résumé avec total d'heures");
    await p.click("#summaryClose");

    // Suppression puis annulation
    await p.click(".report >> nth=0");
    await p.click("#readEdit");
    await p.click("#deleteBtn");
    await p.click("#askOk");
    ok(await p.evaluate(() => JSON.parse(localStorage.getItem("rapports.v1")).reports.length === 1), "suppression");
    await p.click(".toast-action");
    ok(await p.evaluate(() => JSON.parse(localStorage.getItem("rapports.v1")).reports.length === 2), "annulation de la suppression");

    // Personnalisation conservée après rechargement
    await p.click('.tab[data-view="settings"]');
    await p.click('.preset[data-p="foret"]');
    await p.evaluate(() => document.querySelectorAll("details.group").forEach((d) => (d.open = true)));
    await p.fill('[data-c="firstName"]', "Sam");
    await p.locator('[data-c="showPlace"]').uncheck({ force: true });
    await p.reload();
    ok(await p.isHidden('[data-field="showPlace"]'), "champ masqué conservé");
    ok((await p.textContent("#greeting")).includes("Sam"), "salutation affichée");
    const accent = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    ok(accent === "#2e7d4f", "thème Forêt conservé");

    // Calendrier et statistiques
    await p.click('.tab[data-view="calendar"]');
    ok((await p.locator(".cal-day.has").count()) >= 2, "jours avec rapports marqués au calendrier");
    await p.click('.tab[data-view="stats"]');
    ok((await p.textContent("#statGrid")).includes("2"), "statistiques calculées");

    // Mode hors connexion
    ok(await p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r)), "mode hors connexion actif");
    ok(errors.length === 0, "aucune erreur JavaScript" + (errors.length ? " : " + errors.join(" | ") : ""));
  } catch (e) {
    failed++; console.error("✘ test interrompu :", e.message);
  } finally {
    await browser.close(); srv.kill();
  }
  console.log(`\n${passed} réussis, ${failed} échoués`);
  process.exit(failed ? 1 : 0);
})();

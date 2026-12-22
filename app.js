/* Budget, consultation seulement. Cette page ne contient aucune donnée : elle lit une copie chiffrée dans un dépôt
   GitHub privé, avec une clé d'accès en lecture seule, et la déchiffre dans l'appareil. Rien n'est jamais envoyé. */
"use strict";
const API = "https://api.github.com", FICHIER = "donnees.chiffre.json", AAD = new TextEncoder().encode("budget-consultation-1");
const $ = (id) => document.getElementById(id);
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let REG = null, CLE = null, D = null, TX = [], VUE = "accueil", OCCUPE = false, ERREUR = "", DERNIER_ESSAI = 0;
const F = { q: "", carte: "", type: "", mois: "", nb: 100 };
const A = { annee: null, mois: "total" }, P = { passes: false }, L = { quoi: "voyages", q: "" };

/* ---- Rangement dans l'appareil ---- */
let base = null;
function ouvrir() {
  return base ??= new Promise((ok, non) => {
    const r = indexedDB.open("budget-consultation", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result); r.onerror = () => { base = null; non(r.error); };
  });
}
async function kv(mode, action) {
  const t = (await ouvrir()).transaction("kv", mode), r = action(t.objectStore("kv"));
  return new Promise((ok, non) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => non(t.error); });
}
const lire = (k) => kv("readonly", (s) => s.get(k));
const ecrire = (objet) => kv("readwrite", (s) => { for (const [k, v] of Object.entries(objet)) s.put(v, k); });

/* ---- Déchiffrement ---- */
const octets = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function deriver(motDePasse, env) {
  const brut = await crypto.subtle.importKey("raw", new TextEncoder().encode(motDePasse.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  // Non exportable : même cette page ne peut pas relire la clé
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: octets(env.sel), iterations: env.iterations }, brut, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}
async function dechiffrer(env, cle) {
  const clair = await crypto.subtle.decrypt({ name: "AES-GCM", iv: octets(env.iv), additionalData: AAD }, cle, octets(env.donnees));
  return JSON.parse(await new Response(new Blob([clair]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
}
class Souci extends Error {}
async function telecharger(reg, etag) {
  let r;
  try {
    r = await fetch(`${API}/repos/${reg.depot}/contents/${FICHIER}`, { cache: "no-store", signal: AbortSignal.timeout(30000),
      headers: { Accept: "application/vnd.github.raw+json", Authorization: `Bearer ${reg.jeton}`, ...(etag ? { "If-None-Match": etag } : {}) } });
  } catch { throw new Souci("Pas de connexion"); }
  if (r.status === 304) return null;
  if (r.status === 401) throw new Souci("Clé d'accès refusée ou expirée");
  if (r.status === 403 || r.status === 429) throw new Souci("GitHub refuse l'accès pour le moment");
  if (r.status === 404) throw new Souci("Copie introuvable : vérifie le dépôt et la clé d'accès");
  if (!r.ok) throw new Souci(`GitHub a répondu ${r.status}`);
  try {
    const env = await r.json();
    if (env.v !== 1 || !env.sel || !env.donnees || !(env.iterations >= 100000 && env.iterations <= 5000000)) throw 0;
    return { env, etag: r.headers.get("ETag") };
  } catch { throw new Souci("La copie reçue est illisible"); }
}
function charger(donnees) {
  D = donnees;
  const c = D.transactions.colonnes;
  TX = D.transactions.lignes.map((l) => { const t = Object.fromEntries(c.map((k, i) => [k, l[i]])); t.cherche = plat([t.nom, t.description, t.type, t.commentaires, t.remboursement, t.fractionne, t.recurrence, t.carte, t.date, t.montant.toFixed(2).replace(".", ",")].join(" ")); return t; })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/* ---- Actualisation ---- */
async function actualiser() {
  if (OCCUPE || !REG) return;
  OCCUPE = true; DERNIER_ESSAI = Date.now(); fraicheur();
  try {
    const recu = await telecharger(REG, await lire("etag"));
    if (recu) {
      const connue = await lire("copie");
      if (connue && connue.sel !== recu.env.sel) { OCCUPE = false; return entree("Le mot de passe a été changé sur le PC. Entre le nouveau.", recu); }
      const d = await dechiffrer(recu.env, CLE);
      await ecrire({ copie: recu.env, etag: recu.etag });
      charger(d); dessiner();
    }
    ERREUR = "";
  } catch (x) { ERREUR = x instanceof Souci ? x.message : "La copie reçue ne peut pas être ouverte"; }
  OCCUPE = false; fraicheur();
}
function fraicheur() {
  const z = $("fraicheur");
  $("actualiser").disabled = OCCUPE;
  if (!D) return;
  const date = new Date(D.exporte_le), auj = new Date().toDateString() === date.toDateString();
  const heure = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const quand = `${auj ? "aujourd'hui" : date.toLocaleDateString("fr-CA", { day: "numeric", month: "short" })}, ${heure}`;
  z.textContent = OCCUPE ? "Actualisation…" : `${ERREUR ? ERREUR + " · " : ""}Copie : ${quand}`;
  z.className = ERREUR || Date.now() - date > 3 * 864e5 ? "vieux" : "";
}

/* ---- Mise en forme ---- */
const plat = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const nb = (v, d = 2) => `${v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("fr-CA", { minimumFractionDigits: d, maximumFractionDigits: d })} $`;
const rond = (v) => nb(Math.round(v) || 0, 0);
const sou = (v) => (v == null ? "—" : `<span class="${v < 0 ? "neg" : ""}">${nb(v)}</span>`);
const jour = (s, an) => { if (!s) return ""; const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("fr-CA", { day: "numeric", month: "short", ...(an || y !== new Date().getFullYear() ? { year: "numeric" } : {}) }); };
const nomMois = (s) => { const t = new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, 1).toLocaleDateString("fr-CA", { month: "long", year: "numeric" }); return t[0].toUpperCase() + t.slice(1); };
const ligne = (g, d, sous = "", cl = "") => `<div class="ligne ${cl}"><div>${g}${sous ? `<div class="doux">${sous}</div>` : ""}</div><div>${d}</div></div>`;
const carte = (titre, corps) => `<section class="carte">${titre ? `<h2>${titre}</h2>` : ""}${corps}</section>`;
const options = (l, choisi) => l.map(([v, t]) => `<option value="${e(v)}"${String(v) === String(choisi) ? " selected" : ""}>${e(t)}</option>`).join("");

/* ---- Vues ---- */
const VUES = {
  accueil() {
    const p = D.planification, b = p?.blocs[p.courant], s = D.soldes, w = D.semaines[0];
    const verif = (x) => (x?.verifie_le ? `Vérifié le ${e(jour(x.verifie_le))}` : "");
    let h = "";
    if (b) {
      h += carte("Solde actuel Desjardins", `<div class="grand ${p.solde_actuel < 0 ? "neg" : ""}">${nb(p.solde_actuel)}</div><div class="doux">${verif(s.Desjardins)}</div>
        ${ligne("Solde prévu à la fin du bloc", sou(b.solde), jour(b.fin))}
        ${ligne("Marge utilisée", nb(b.marge), b.limite == null ? "" : `Limite ${b.limite_estimee ? "≈ " : ""}${rond(b.limite)} · reste ${rond(b.limite - b.marge)}`)}`);
      const aVenir = b.lignes.filter((l) => !l.passee), suite = p.blocs[p.courant + 1];
      h += carte("À venir dans ce bloc", (aVenir.length ? aVenir.map((l) => ligne(e(l.nom), sou(l.montant), jour(l.date))).join("") : `<div class="doux">Tout est passé.</div>`)
        + (suite ? `<div class="doux">Bloc suivant : solde prévu ${sou(suite.solde)} le ${jour(suite.fin)}</div>` : ""));
    }
    h += carte("Cartes de crédit", ["AMEX", "CIBC", "TOTAL"].map((c) => ligne(c === "TOTAL" ? "<b>Total</b>" : c, `<b>${nb(s[c].sans_attente)}</b>`, [Math.abs(s[c].complet - s[c].sans_attente) >= .005 ? `Avec les transactions en attente : ${nb(s[c].complet)}` : "", verif(s[c])].filter(Boolean).join("<br>"))).join(""));
    if (w) h += carte(`Semaine du ${jour(w.lundi)} au ${jour(w.dimanche)}`, w.lignes.map((l) => budget(l.groupe, l.depense, l.budget)).join(""));
    if (D.attente.length) h += carte("À rembourser", D.attente.map((t) => ligne(e(t.nom), nb(t.reste), [jour(t.date), e(t.note)].filter(Boolean).join(" · "))).join(""));
    const recentes = TX.slice(0, 5);
    h += carte("Dernières dépenses", recentes.map(tx).join("") + `<button type="button" class="plein" data-aller="transactions">Voir toutes les dépenses</button>`);
    return h + `<button type="button" data-oublier>Retirer mes données de cet appareil</button>`;
  },
  transactions() {
    const uniques = (k) => [...new Set(TX.map((t) => t[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
    return `<section class="carte champs">
      <label class="large">Chercher<input id="fq" type="search" value="${e(F.q)}" placeholder="Nom, commentaire, montant" autocomplete="off"></label>
      <label>Type<select data-f="type">${options([["", "Tous"], ...uniques("type").map((x) => [x, x])], F.type)}</select></label>
      <label>Carte<select data-f="carte">${options([["", "Toutes"], ...uniques("carte").map((x) => [x, x])], F.carte)}</select></label>
      <label class="large">Mois<select data-f="mois">${options([["", "Tous"], ...[...new Set(TX.map((t) => t.date.slice(0, 7)))].map((m) => [m, nomMois(m)])], F.mois)}</select></label>
    </section><section class="carte" id="liste">${listeTx()}</section>`;
  },
  planification() {
    const p = D.planification;
    if (!p) return carte("", "Aucune planification dans cette copie.");
    const debut = P.passes ? 0 : p.courant;
    const h = p.blocs.map((b, i) => [b, i]).slice(debut).map(([b, i]) => `<details class="carte bloc"${i === p.courant ? " open" : ""}><summary>
      <b>${jour(b.debut)} au ${jour(b.fin)}${i === p.courant ? " · en cours" : ""}</b>
      <span class="ligne"><span>Solde à la fin</span><b class="${b.solde < 0 ? "neg" : "pos"}">${nb(b.solde)}</b></span>
      <span class="doux">Entrées ${nb(b.entrees)} · Sorties ${nb(b.sorties)}${b.mouv_marge ? ` · Marge ${b.mouv_marge > 0 ? "+" : ""}${nb(b.mouv_marge)}` : ""}</span>
      <span class="doux">Marge utilisée ${nb(b.marge)}${b.limite == null ? "" : ` · reste ${b.limite_estimee ? "≈ " : ""}${rond(b.limite - b.marge)}`}</span></summary>
      ${ligne("Solde d'ouverture", sou(b.ouverture))}
      ${b.lignes.map((l) => ligne(`${e(l.nom)}${l.passee ? " ✓" : ""}`, `${sou(l.montant)}<div class="doux">${nb(l.solde)}</div>`, [jour(l.date), e(l.type || l.categorie), e(l.dest), e(l.note)].filter(Boolean).join(" · "), l.passee ? "faite" : "")).join("")}</details>`).join("");
    return `${p.courant ? `<button type="button" data-passes>${P.passes ? "Cacher les blocs passés" : "Voir les blocs passés"}</button>` : ""}<div class="doux">✓ = passée. Le petit montant est le solde après la ligne.</div>${h}`;
  },
  analyse() {
    if (!D.analyse.length) return carte("", "Aucune dépense dans cette copie.");
    const an = D.analyse.find((x) => x.annee === A.annee) || D.analyse[0], m = A.mois;
    const tri = (l) => l.filter((x) => x[m] && !/^(sous-)?total/i.test(x.libelle)).sort((a, b) => b[m] - a[m]), max = (l) => Math.max(1, ...l.map((x) => x[m]));
    const bloc = (titre, l, note = "") => { const t = tri(l), mx = max(t); return carte(titre, (note ? `<div class="doux">${note}</div>` : "") + (t.length ? t.map((x) => barre(x.libelle, x[m], mx)).join("") : `<div class="doux">Rien pour cette période.</div>`)); };
    const r = D.abonnements_resume, actifs = D.abonnements.filter((x) => x.cout_mois);
    return `<section class="carte champs"><label>Année<select data-a="annee">${options(D.analyse.map((x) => [x.annee, x.annee]), an.annee)}</select></label>
      <label>Mois<select data-a="mois">${options([["total", "Toute l'année"], ...D.mois.map((x) => [x, x])], m)}</select></label></section>
      ${carte("Synthèse", an.synthese.filter((x) => typeof x[m] === "number").map((x) => ligne(e(x.libelle), sou(x[m]))).join(""))}
      ${bloc("Par type", an.par_type)}${bloc("Par personne", an.personnes)}
      ${carte("Abonnements", `<div class="doux">${r.nb_actifs ?? 0} actifs · ${nb(r.cout_mensuel ?? 0)} par mois</div>` + actifs.map((x) => ligne(e(x.abonnement), `${nb(x.cout_mois)}<div class="doux">par mois</div>`, [e(x.frequence), e(x.carte), x.prochaine ? `prochain : ${jour(x.prochaine)}` : ""].filter(Boolean).join(" · "))).join(""))}`;
  },
  loisirs() {
    return `<div class="onglets">${[["voyages", "Voyages"], ["films", "Films"]].map(([k, t]) => `<button type="button" data-loisir="${k}" aria-pressed="${L.quoi === k}">${t}</button>`).join("")}</div>
      <section class="carte"><label>Chercher<input id="lq" type="search" value="${e(L.q)}" autocomplete="off"></label></section><div id="liste" class="carte">${listeLoisirs()}</div>`;
  },
};
const TITRES = { accueil: "Accueil", transactions: "Dépenses", planification: "Planification", analyse: "Analyse", loisirs: "Loisirs" };
function barre(nom, v, max, sous = "", trop = false) { return `<div class="ligne barre"><div><span>${e(nom)}</span><b>${nb(v)}</b></div>${sous ? `<div class="doux">${sous}</div>` : ""}<progress max="${max}" value="${Math.max(0, v)}"${trop ? ' class="trop"' : ""} aria-label="${e(nom)}"></progress></div>`; }
function budget(nom, v, b) { return b ? barre(nom, v, b, v > b ? `<span class="neg">Dépassé de ${nb(v - b)}</span> sur ${rond(b)}` : `Reste ${nb(b - v)} sur ${rond(b)}`, v > b) : ligne(e(nom), nb(v)); }
function tx(t) {
  const lignes = [["Description", t.description], ["Commentaire", t.commentaires], ["Remboursement", t.remboursement], ["Fractionné", t.fractionne], ["Groupe", t.groupe], ["Récurrence", t.recurrence]].filter(([, v]) => v);
  return `<details class="tx"><summary class="ligne ${t.pending ? "attente" : ""}"><div>${e(t.nom)}<div class="doux">${[jour(t.date), e(t.type), e(t.carte), t.pending ? "en attente" : ""].filter(Boolean).join(" · ")}</div></div><div>${sou(t.montant)}</div></summary><div class="detail">${lignes.map(([k, v]) => `<b>${k} :</b> ${e(v)}`).join("<br>")}</div></details>`;
}
function listeTx() {
  const mots = plat(F.q).split(/\s+/).filter(Boolean);
  const l = TX.filter((t) => (!F.carte || t.carte === F.carte) && (!F.type || t.type === F.type) && (!F.mois || t.date.startsWith(F.mois)) && mots.every((m) => t.cherche.includes(m)));
  // Les paiements de carte (groupe « Exclu ») annuleraient les achats dans les totaux
  const achats = l.filter((t) => t.groupe !== "Exclu"), totaux = {};
  for (const t of achats) totaux[t.date.slice(0, 7)] = (totaux[t.date.slice(0, 7)] || 0) + t.montant;
  let h = `<div class="doux">${l.length} transaction${l.length > 1 ? "s" : ""} · ${nb(achats.reduce((s, t) => s + t.montant, 0))} sans les paiements de carte</div>`, mois = "";
  for (const t of l.slice(0, F.nb)) { const m = t.date.slice(0, 7); if (m !== mois) { mois = m; h += `<div class="mois"><span>${nomMois(m)}</span><span>${nb(totaux[m] || 0)}</span></div>`; } h += tx(t); }
  return h + (l.length > F.nb ? `<button type="button" class="plein" data-plus>Voir la suite (${l.length - F.nb})</button>` : "");
}
function lien(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? `<a href="${e(x.href)}" target="_blank" rel="noopener noreferrer">Ouvrir le lien</a>` : ""; } catch { return ""; } }
function listeLoisirs() {
  const ok = (...c) => plat(L.q).split(/\s+/).filter(Boolean).every((m) => plat(c.join(" ")).includes(m));
  if (L.quoi === "films") {
    const l = D.films.filter((f) => ok(f.nom, f.fournisseur, f.compte, f.langues, f.date)).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    return `<div class="doux">${l.length} film${l.length > 1 ? "s" : ""}</div>` + l.map((f) => ligne(e(f.nom), f.cout == null ? "" : nb(f.cout), [jour(f.date, true), e(f.fournisseur), e(f.langues), e(f.compte)].filter(Boolean).join(" · "))).join("");
  }
  const auj = new Date().toLocaleDateString("sv"), l = D.sejours.filter((s) => ok(s.hebergeur, s.ville, s.espace, s.no_reservation, s.arrivee, s.statut));
  const futur = (s) => [s.depart, s.arrivee].some((x) => x && x >= auj) && s.statut === "Planifié";
  const un = (s) => `<details class="tx"><summary class="ligne"><div><b>${e(s.hebergeur || s.ville)}</b><div class="doux">${[`${jour(s.arrivee, true)}${s.depart ? ` au ${jour(s.depart, true)}` : ""}`, e(s.ville), e(s.statut)].filter(Boolean).join(" · ")}</div></div><div>${nb(s.total || 0)}</div></summary>
    <div class="detail">${[["Emplacement", s.espace], ["Réservation", s.no_reservation], ["Nuits", s.duree], ["Payé", s.paye ? nb(s.paye) : ""], ["À venir", s.a_venir ? nb(s.a_venir) : ""], ["Prochaine échéance", s.prochaine]].filter(([, v]) => v).map(([k, v]) => `<b>${k} :</b> ${e(v)}`).join("<br>")}
    ${s.etapes.map((x) => `<div>${[jour(x.date, true), e(x.type_date), x.montant == null ? "" : nb(x.montant)].filter(Boolean).join(" · ")}</div>`).join("")}${lien(s.lien)}</div></details>`;
  const av = l.filter(futur).sort((a, b) => a.arrivee.localeCompare(b.arrivee)), pa = l.filter((s) => !futur(s)).sort((a, b) => String(b.arrivee).localeCompare(String(a.arrivee)));
  return `<h2>À venir (${av.length})</h2>${av.map(un).join("") || '<div class="doux">Aucun</div>'}<h2 class="mois">Passés et annulés (${pa.length})</h2>${pa.map(un).join("")}`;
}
function dessiner() {
  $("entete").hidden = $("menu").hidden = false;
  $("titre").textContent = TITRES[VUE];
  $("contenu").innerHTML = VUES[VUE]();
  for (const b of $("menu").children) b.dataset.vue === VUE ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  fraicheur();
}
function aller(vue) { if (!VUES[vue] || !D) return; VUE = vue; F.nb = 100; dessiner(); scrollTo(0, 0); }

/* ---- Première ouverture ---- */
function entree(message = "", recu = null) {
  $("entete").hidden = $("menu").hidden = true;
  $("contenu").innerHTML = `<form class="entree" id="entree"><img src="logo.svg" alt="" width="72" height="72"><h1>Budget</h1>
    <div class="doux">Consultation seulement. À remplir une seule fois sur cet appareil.</div>
    ${recu ? "" : `<label>Dépôt privé (compte/nom)<input id="eDepot" value="${e(REG?.depot || "")}" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" required></label>
    <label>Clé d'accès GitHub, en lecture seule<input id="eJeton" type="password" autocomplete="off" required></label>`}
    <label>Mot de passe choisi sur le PC<input id="eMdp" type="password" autocomplete="off" required></label>
    <div class="erreur" id="eErreur" role="alert">${e(message)}</div><button class="principal">Ouvrir</button></form>`;
  $("entree").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const bouton = ev.target.querySelector("button"), dire = (t) => { $("eErreur").textContent = t; };
    const reg = recu ? REG : { depot: $("eDepot").value.trim().replace(/^https:\/\/github\.com\/|\/$/g, ""), jeton: $("eJeton").value.trim() };
    if (!/^[\w.-]+\/[\w.-]+$/.test(reg.depot)) return dire("Le dépôt s'écrit compte/nom.");
    bouton.disabled = true; dire("Ouverture…");
    try {
      const r = recu || await telecharger(reg), cle = await deriver($("eMdp").value, r.env);
      let d; try { d = await dechiffrer(r.env, cle); } catch { throw new Souci("Mot de passe incorrect."); }
      await ecrire({ reg, cle, copie: r.env, etag: r.etag });
      REG = reg; CLE = cle; ERREUR = ""; charger(d); dessiner();
      navigator.storage?.persist?.();
    } catch (x) { dire(x instanceof Souci ? x.message : "Impossible d'ouvrir la copie sur cet appareil."); bouton.disabled = false; }
  });
}
async function oublier() {
  if (!confirm("Retirer la clé d'accès et la copie de cet appareil ?\n\nTes données restent sur le PC. Il faudra tout ressaisir ici pour les consulter.")) return;
  await kv("readwrite", (s) => s.clear());
  REG = CLE = D = null; TX = []; VUE = "accueil"; entree();
}

/* ---- Événements ---- */
$("menu").addEventListener("click", (ev) => { const b = ev.target.closest("[data-vue]"); if (b) aller(b.dataset.vue); });
$("actualiser").addEventListener("click", actualiser);
$("contenu").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.aller) aller(b.dataset.aller);
  else if ("oublier" in b.dataset) oublier();
  else if ("passes" in b.dataset) { P.passes = !P.passes; dessiner(); }
  else if ("plus" in b.dataset) { F.nb += 200; $("liste").innerHTML = listeTx(); }
  else if (b.dataset.loisir) { L.quoi = b.dataset.loisir; dessiner(); }
});
$("contenu").addEventListener("change", (ev) => {
  const s = ev.target;
  if (s.dataset.f) { F[s.dataset.f] = s.value; F.nb = 100; $("liste").innerHTML = listeTx(); }
  if (s.dataset.a) { A[s.dataset.a] = s.dataset.a === "annee" ? +s.value : s.value; dessiner(); }
});
let minuterie;
$("contenu").addEventListener("input", (ev) => {
  if (ev.target.id !== "fq" && ev.target.id !== "lq") return;
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { if (!$("liste")) return; if (VUE === "transactions") { F.q = $("fq").value; F.nb = 100; $("liste").innerHTML = listeTx(); } else if (VUE === "loisirs") { L.q = $("lq").value; $("liste").innerHTML = listeLoisirs(); } }, 150);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - DERNIER_ESSAI > 60000) actualiser(); });
(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  try {
    const [reg, cle, copie] = [await lire("reg"), await lire("cle"), await lire("copie")];
    if (!reg || !cle || !copie) return entree();
    REG = reg; CLE = cle; charger(await dechiffrer(copie, cle)); dessiner();
  } catch { return entree("La copie gardée dans cet appareil est illisible. Entre tes informations de nouveau."); }
  actualiser();
})();

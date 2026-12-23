/* Budget, consultation seulement. Cette page ne contient aucune donnée : elle lit une copie chiffrée dans un dépôt
   GitHub privé, avec une clé d'accès en lecture seule, et la déchiffre dans l'appareil. Rien n'est jamais envoyé. */
"use strict";
const API = "https://api.github.com", FICHIER = "donnees.chiffre.json", AAD = new TextEncoder().encode("budget-consultation-1");
const $ = (id) => document.getElementById(id);
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let REG = null, CLE = null, D = null, TX = [], VUE = "accueil", OCCUPE = false, ERREUR = "", DERNIER_ESSAI = 0;
const VIDE = { q: "", carte: "", type: "", mois: "", commentaire: "", categorie: "", personne: "", remb: "", recurrence: "", groupe: "", description: "", nb: 100 };
const F = { ...VIDE };
const P = { q: "", voir: "", passes: false }, L = { films: "", voyages: "" };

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
  TX = D.transactions.lignes.map((l) => { const t = Object.fromEntries(c.map((k, i) => [k, l[i]])); t.cherche = plat([t.nom, t.description, t.type, t.commentaires, t.remboursement, t.fractionne, t.recurrence, t.carte, t.date, t.montant.toFixed(2).replace(".", ","), t.certificat && "certificat"].join(" ")); return t; })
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
  const quand = `${auj ? "auj." : date.toLocaleDateString("fr-CA", { day: "numeric", month: "short" })} ${heure}`;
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

/* ---- Filtres : cachés par défaut derrière l'icône de l'en-tête ---- */
let FILTRE = false;
const VOIR = { avenir: "À venir", passees: "Passées", entrees: "Entrées", sorties: "Sorties" };
const REMB = { attente: "À rembourser", fait: "Remboursé", credit: "Crédits qui remboursent", sans: "Sans remboursement" };
const nomRec = (t) => String(t.recurrence || "").replace(/^🔁\s*/, "").split("|")[0].trim();
const contient = (texte, q) => { const x = plat(texte); return plat(q).split(/\s+/).filter(Boolean).every((m) => x.includes(m)); };
const actifs = (vue) => (vue === "transactions" ? [F.q && `« ${F.q} »`, F.type, F.carte, F.mois && nomMois(F.mois), F.commentaire && `commentaire « ${F.commentaire} »`,
    F.categorie && `fractionné : ${F.categorie}`, F.personne, REMB[F.remb], F.recurrence === "*" ? "Toutes les récurrences" : F.recurrence, F.groupe && `budget ${F.groupe}`, F.description && `relevé « ${F.description} »`]
  : vue === "planification" ? [P.q && `« ${P.q} »`, VOIR[P.voir]] : []).filter(Boolean);
const rappel = (vue) => { const a = actifs(vue); return a.length ? `<div class="actifs"><span>Filtre : <b>${e(a.join(" · "))}</b></span><button type="button" data-effacer>Effacer les filtres</button></div>` : ""; };
function icone() {
  const b = $("filtrer"), a = actifs(VUE).length;
  b.hidden = !["transactions", "planification"].includes(VUE);
  b.setAttribute("aria-expanded", FILTRE); b.classList.toggle("actif", a > 0);
  const vider = $("contenu").querySelector(".champs [data-effacer]"); if (vider) vider.disabled = !a;
  b.setAttribute("aria-label", a ? "Filtres (actifs)" : "Filtres");
}
// Part d'une personne : tout ce qui n'est pas fractionné appartient à la famille ; null = pas concernée
function partDe(t, qui) {
  const l = t.parts?.personnes?.length ? t.parts.personnes : [["Famille", t.montant]], p = l.find(([n]) => n === qui);
  return p ? p[1] : null;
}
const partCat = (t, cat) => t.parts?.categories?.find(([n]) => n === cat)?.[1] ?? null;
// Montant qui compte selon le filtre : la part de la personne, de la catégorie, ou des deux
function compte(t) {
  const p = F.personne ? partDe(t, F.personne) : null, c = F.categorie ? partCat(t, F.categorie) : null;
  if (p !== null && c !== null) return t.montant ? Math.round(p * c / t.montant * 100) / 100 : 0;
  return p ?? c ?? t.montant;
}
function garder(t) {
  return (!F.carte || t.carte === F.carte) && (!F.type || t.type === F.type) && (!F.mois || t.date.startsWith(F.mois)) && (!F.groupe || t.groupe === F.groupe)
    && (!F.personne || partDe(t, F.personne) !== null) && (!F.categorie || partCat(t, F.categorie) !== null)
    && (!F.recurrence || (F.recurrence === "*" ? !!t.recurrence : nomRec(t) === F.recurrence))
    && (!F.remb || { attente: t.remboursement === "À rembourser", fait: t.remboursement === "Remboursé", credit: !!t.rembourse?.length, sans: !t.remboursement && !t.rembourse?.length }[F.remb])
    && (!F.commentaire || contient(t.commentaires, F.commentaire)) && (!F.description || contient(t.description, F.description)) && (!F.q || contient(t.cherche, F.q));
}

/* ---- Tri par date : un sens par page, gardé dans l'appareil ; la plus récente en haut par défaut ---- */
const CLE_TRI = "budget-consultation-tri";
let TRIS = {};
try { TRIS = JSON.parse(localStorage.getItem(CLE_TRI)) || {}; } catch { /* réglage illisible : la plus récente en haut */ }
const ancienne = (vue) => TRIS[vue] === "ancienne";
// Flèche vers le bas : la plus récente en haut ; vers le haut : la plus ancienne en haut
function iconeTri() {
  const b = $("trier"), a = ancienne(VUE);
  b.hidden = !(VUE === "transactions" || (VUE === "planification" && D?.planification));
  b.classList.toggle("ancienne", a);
  b.title = a ? "Tri par date : la plus ancienne en haut" : "Tri par date : la plus récente en haut"; b.setAttribute("aria-label", b.title);
}
function trier() {
  if (ancienne(VUE)) delete TRIS[VUE]; else TRIS[VUE] = "ancienne";
  try { localStorage.setItem(CLE_TRI, JSON.stringify(TRIS)); } catch { /* stockage refusé : le tri dure le temps de la visite */ }
  iconeTri();
  if (VUE === "transactions") { F.nb = 100; $("liste").innerHTML = listeTx(); return; }
  // Les blocs restent à leur place, ouverts ou fermés comme avant
  const ouverts = [...$("liste").querySelectorAll(".bloc")].map((x) => x.open);
  $("liste").innerHTML = listePlanif();
  $("liste").querySelectorAll(".bloc").forEach((x, i) => { x.open = ouverts[i]; });
}

/* ---- Zoom : un réglage par page, gardé dans l'appareil ---- */
const CLE_ZOOM = "budget-consultation-zoom", ZOOM_MIN = 70, ZOOM_MAX = 160;
let ZOOMS = {};
try { ZOOMS = JSON.parse(localStorage.getItem(CLE_ZOOM)) || {}; } catch { /* réglage illisible : taille normale */ }
const zoomDe = (vue) => { const z = Math.round(ZOOMS[vue]); return z >= ZOOM_MIN && z <= ZOOM_MAX ? z : 100; };
function zoomer(z = 100) {
  $("contenu").style.zoom = z / 100; $("contenu").style.setProperty("--zoom", z / 100);
  $("niveau").textContent = `${z} %`; $("zoomer").classList.toggle("actif", z !== 100);
  $("zoom").querySelector('[data-zoom="-10"]').disabled = z <= ZOOM_MIN; $("zoom").querySelector('[data-zoom="10"]').disabled = z >= ZOOM_MAX;
}
function ouvrirZoom(oui) { $("zoom").hidden = !oui; $("zoomer").setAttribute("aria-expanded", oui); }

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
    h += certificats();
    const recentes = TX.slice(0, 5);
    h += carte("Dernières dépenses", recentes.map((t) => tx(t)).join("") + `<button type="button" class="plein" data-aller="transactions">Voir toutes les dépenses</button>`);
    return h + `<button type="button" data-oublier>Retirer mes données de cet appareil</button>`;
  },
  transactions() {
    const uniques = (k) => [...new Set(TX.map((t) => t[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
    const noms = (k) => [...new Set(TX.flatMap((t) => (t.parts?.[k] || []).map(([n]) => n)))].filter((n) => n !== "Famille").sort((a, b) => a.localeCompare(b, "fr"));
    const personnes = noms("personnes"), categories = noms("categories"), rec = [...new Set(TX.map(nomRec).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
    const choix = (titre, k, l, tous = "Tous") => `<label>${titre}<select data-f="${k}">${options([["", tous], ...l], F[k])}</select></label>`;
    const deux = (l) => l.map((x) => [x, x]);
    return `<section class="carte champs"${FILTRE ? "" : " hidden"}>
      <label class="large">Chercher partout<input data-t="q" id="fq" type="search" value="${e(F.q)}" placeholder="Nom, commentaire, montant" autocomplete="off"></label>
      ${choix("Type", "type", deux(uniques("type")))}${choix("Carte", "carte", deux(uniques("carte")), "Toutes")}
      ${choix("Mois", "mois", [...new Set(TX.map((t) => t.date.slice(0, 7)))].map((m) => [m, nomMois(m)]))}${choix("Budget", "groupe", deux(uniques("groupe")))}
      ${categories.length ? choix("Fractionné : catégorie", "categorie", deux(categories), "Toutes") : ""}${personnes.length ? choix("Fractionné : personne", "personne", deux(["Famille", ...personnes]), "Toutes") : ""}
      ${choix("Remboursement", "remb", Object.entries(REMB))}${choix("Récurrence", "recurrence", [["*", "Toutes les récurrences"], ...deux(rec)])}
      <label class="large">Commentaire<input data-t="commentaire" type="search" value="${e(F.commentaire)}" autocomplete="off"></label>
      <label class="large">Description du relevé<input data-t="description" type="search" value="${e(F.description)}" autocomplete="off"></label>
      <button type="button" class="large" data-effacer>Effacer les filtres</button>
    </section><section class="carte" id="liste">${listeTx()}</section>`;
  },
  planification() {
    const p = D.planification;
    if (!p) return carte("", "Aucune planification dans cette copie.");
    return `<section class="carte champs"${FILTRE ? "" : " hidden"}>
      <label class="large">Chercher<input id="pq" type="search" value="${e(P.q)}" placeholder="Nom, note, montant" autocomplete="off"></label>
      <label>Voir<select data-p="voir">${options([["", "Tout"], ...Object.entries(VOIR)], P.voir)}</select></label>
      <label>Blocs passés<select data-p="passes">${options([["", "Cachés"], ["1", "Affichés"]], P.passes ? "1" : "")}</select></label>
      <button type="button" class="large" data-effacer>Effacer les filtres</button>
    </section><div id="liste" class="blocs">${listePlanif()}</div>`;
  },
  films() { return vueLoisirs("films"); },
  voyages() { return vueLoisirs("voyages"); },
};
const TITRES = { accueil: "Accueil", transactions: "Dépenses", planification: "Planification", films: "Films", voyages: "Voyages" };
function vueLoisirs(quoi) {
  return `<section class="carte"><label>Chercher<input id="lq" type="search" value="${e(L[quoi])}" autocomplete="off"></label></section><div id="liste" class="carte">${listeLoisirs(quoi)}</div>`;
}
function barre(nom, v, max, sous = "", trop = false) { return `<div class="ligne barre"><div><span>${e(nom)}</span><b>${nb(v)}</b></div>${sous ? `<div class="doux">${sous}</div>` : ""}<progress max="${max}" value="${Math.max(0, v)}"${trop ? ' class="trop"' : ""} aria-label="${e(nom)}"></progress></div>`; }
function budget(nom, v, b) { return b ? barre(nom, v, b, v > b ? `<span class="neg">Dépassé de ${nb(v - b)}</span> sur ${rond(b)}` : `Reste ${nb(b - v)} sur ${rond(b)}`, v > b) : ligne(e(nom), nb(v)); }
// Absent d'une copie envoyée par une ancienne version de Budget
function certificats() {
  const c = D.certificats;
  if (!c?.soldes.length) return "";
  const usages = c.utilisations.map((u) => ligne(e(u.note || u.commerce), nb(u.montant), [jour(u.date), e(u.commerce), (u.personnes || []).map(([n, m]) => `${e(n)} ${nb(m)}`).join(", ")].filter(Boolean).join(" · "))).join("");
  return carte("Certificats", c.soldes.map((s) => ligne(e(s.commerce), `<b>${nb(s.solde)}</b>`)).join("")
    + (usages ? `<details class="tx"><summary class="ligne"><span>Certificats utilisés</span><span>${c.utilisations.length}</span></summary>${usages}</details>` : ""));
}
function recu(f) {
  const rang = (nom, montant, classe = "") => `<div class="part ${classe}"><span>${e(nom)}</span><span>${nb(montant)}</span></div>`;
  const quantite = (q) => q === 0 ? " · annulé" : q && q !== 1 ? ` · ${q.toLocaleString("fr-CA", { maximumFractionDigits: 3 })} ×` : "";
  return `<details class="tx recu"><summary class="ligne"><span>🧾 Facture</span><span>${nb(f.total)}</span></summary><div class="doux">${[e(f.magasin), jour(f.date, true)].filter(Boolean).join(" · ")}</div>
    ${f.lignes.map(([n, q, m]) => rang(n + (q == null ? "" : quantite(q)), m, q == null ? "doux" : "")).join("")}
    ${rang("Sous-total", f.sous_total, "trait")}${f.taxes.map(([n, m]) => rang(n, m)).join("")}${rang("Total", f.total, "total")}
    ${f.paiements.map(([n, m]) => rang(`Payé : ${n}`, m, "doux")).join("")}${f.numero ? `<div class="doux">N° ${e(f.numero)}</div>` : ""}</details>`;
}
function tx(t, qui = "") {
  const part = ([n, m]) => `<div class="part"><span>${e(n)}</span><span>${t.montant ? `<span class="doux">${(m / t.montant * 100).toLocaleString("fr-CA", { maximumFractionDigits: 1 })} %</span> ` : ""}${nb(m)}</span></div>`;
  const parts = (l) => (l || []).map(part).join("");
  const liens = (l) => (l || []).map((x) => `<div>${/^\d{4}-\d\d-\d\d/.test(x) ? jour(x, true) + e(x.slice(10)) : e(x)}</div>`).join("");
  // Une copie envoyée par une ancienne version de Budget n'a que le résumé du fractionnement
  // La liste entre crochets répète la facture, montrée au complet plus bas
  const note = t.recu ? String(t.commentaires || "").replace(/\s*\[Facture : [^\]]*\]/, "") : t.commentaires;
  const champs = [["Commentaire", e(note)], ["Fractionné par catégorie", parts(t.parts?.categories)], ["Fractionné par personne", parts(t.parts?.personnes)],
    ["Fractionné", t.parts || t.certificat ? "" : e(t.fractionne)], ["Certificat", e(t.certificat)], ["Remboursement", e(t.remboursement)], ["Remboursé par", liens(t.rembourse_par)], ["Rembourse", liens(t.rembourse)],
    ["Récurrence", e(String(t.recurrence || "").replace(/^🔁\s*/, ""))], ["Budget", e(t.groupe === "Exclu" ? "Exclu des dépenses" : t.groupe)], ["Description du relevé", e(t.description)]].filter(([, v]) => v);
  return `<details class="tx"><summary class="ligne ${t.pending ? "attente" : ""}"><div>${e(t.nom)}<div class="doux">${[jour(t.date), e(t.type), e(t.carte), t.pending ? "en attente" : "", qui && compte(t) !== t.montant ? `part ${e(qui)} : ${nb(compte(t))}` : ""].filter(Boolean).join(" · ")}</div></div><div>${sou(t.montant)}</div></summary><dl class="detail">${champs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>${t.recu ? recu(t.recu) : ""}</details>`;
}
function listePlanif() {
  const p = D.planification, mots = plat(P.q).split(/\s+/).filter(Boolean), filtre = mots.length || P.voir;
  const garde = (l) => (P.voir === "avenir" ? !l.passee : P.voir === "passees" ? l.passee : P.voir === "entrees" ? l.montant > 0 : P.voir === "sorties" ? l.montant < 0 : true)
    && mots.every((m) => plat([l.nom, l.note, l.type, l.categorie, l.dest, l.montant.toFixed(2).replace(".", ",")].join(" ")).includes(m));
  let n = 0, total = 0;
  const h = p.blocs.map((b, i) => [b, i, filtre ? b.lignes.filter(garde) : b.lignes]).slice(P.passes ? 0 : p.courant).filter(([, , l]) => !filtre || l.length).map(([b, i, lignes]) => {
    n += lignes.length; total += lignes.reduce((s, l) => s + l.montant, 0);
    // La copie arrive en ordre chronologique : à l'envers, le solde d'ouverture va en bas et chaque solde suit encore sa ligne
    const triees = ancienne("planification") ? lignes : [...lignes].reverse(), ouverture = filtre ? "" : ligne("Solde d'ouverture", sou(b.ouverture));
    return `<details class="carte bloc"${filtre || i === p.courant ? " open" : ""}><summary>
      <b>${jour(b.debut)} au ${jour(b.fin)}${i === p.courant ? " · en cours" : ""}</b>
      <span class="ligne"><span>Solde à la fin</span><b class="${b.solde < 0 ? "neg" : "pos"}">${nb(b.solde)}</b></span>
      <span class="doux">Entrées ${nb(b.entrees)} · Sorties ${nb(b.sorties)}${b.mouv_marge ? ` · Marge ${b.mouv_marge > 0 ? "+" : ""}${nb(b.mouv_marge)}` : ""}</span>
      <span class="doux">Marge utilisée ${nb(b.marge)}${b.limite == null ? "" : ` · reste ${b.limite_estimee ? "≈ " : ""}${rond(b.limite - b.marge)}`}</span></summary>
      ${ancienne("planification") ? ouverture : ""}
      ${triees.map((l) => ligne(`${e(l.nom)}${l.passee ? " ✓" : ""}`, `${sou(l.montant)}<div class="doux">${nb(l.solde)}</div>`, [jour(l.date), e(l.type || l.categorie), e(l.dest), e(l.note)].filter(Boolean).join(" · "), l.passee ? "faite" : "")).join("")}${ancienne("planification") ? "" : ouverture}</details>`;
  }).join("");
  const tete = filtre ? `<section class="carte">${rappel("planification")}<div class="doux">${n} ligne${n > 1 ? "s" : ""} · total ${nb(total)}${P.passes ? "" : " · blocs passés cachés"}</div></section>` : "";
  return `${tete}<div class="doux">✓ = passée. Le petit montant est le solde après la ligne.</div>${h}`;
}
function listeTx() {
  const l = TX.filter(garder); if (ancienne("transactions")) l.reverse();
  const part = [F.personne, F.categorie].filter(Boolean).join(", ");
  // Les paiements de carte (groupe « Exclu ») annuleraient les achats dans les totaux
  const achats = l.filter((t) => t.groupe !== "Exclu"), totaux = {};
  for (const t of achats) totaux[t.date.slice(0, 7)] = (totaux[t.date.slice(0, 7)] || 0) + compte(t);
  let h = rappel("transactions") + `<div class="doux">${l.length} transaction${l.length > 1 ? "s" : ""} · ${nb(achats.reduce((s, t) => s + compte(t), 0))} ${part ? `pour ${e(part)}, ` : ""}sans les paiements de carte</div>`, mois = "";
  for (const t of l.slice(0, F.nb)) { const m = t.date.slice(0, 7); if (m !== mois) { mois = m; h += `<div class="mois"><span>${nomMois(m)}</span><span>${nb(totaux[m] || 0)}</span></div>`; } h += tx(t, part); }
  return h + (l.length > F.nb ? `<button type="button" class="plein" data-plus>Voir la suite (${l.length - F.nb})</button>` : "");
}
function lien(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? `<a href="${e(x.href)}" target="_blank" rel="noopener noreferrer">Ouvrir le lien</a>` : ""; } catch { return ""; } }
function listeLoisirs(quoi) {
  const ok = (...c) => plat(L[quoi]).split(/\s+/).filter(Boolean).every((m) => plat(c.join(" ")).includes(m));
  if (quoi === "films") {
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
  $("contenu").innerHTML = VUES[VUE](); icone(); iconeTri(); zoomer(zoomDe(VUE));
  for (const b of $("menu").children) b.dataset.vue === VUE ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  fraicheur();
}
function aller(vue) { if (!VUES[vue] || !D) return; VUE = vue; FILTRE = false; ouvrirZoom(false); F.nb = 100; dessiner(); scrollTo(0, 0); }

/* ---- Première ouverture ---- */
function entree(message = "", recu = null) {
  $("entete").hidden = $("menu").hidden = true; zoomer(); ouvrirZoom(false);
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
$("filtrer").addEventListener("click", () => {
  FILTRE = !FILTRE; $("contenu").querySelector(".champs")?.toggleAttribute("hidden", !FILTRE); icone();
  if (FILTRE) scrollTo(0, 0);
});
$("trier").addEventListener("click", trier);
$("zoomer").addEventListener("click", () => ouvrirZoom($("zoom").hidden));
$("contenu").addEventListener("click", () => ouvrirZoom(false));
$("zoom").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-zoom]"); if (!b) return;
  const pas = +b.dataset.zoom, avant = zoomDe(VUE), z = pas ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, avant + pas)) : 100, haut = scrollY;
  if (z === 100) delete ZOOMS[VUE]; else ZOOMS[VUE] = z;
  try { localStorage.setItem(CLE_ZOOM, JSON.stringify(ZOOMS)); } catch { /* stockage refusé : le zoom dure le temps de la visite */ }
  zoomer(z); scrollTo(0, haut * z / avant);      // garde à peu près la même ligne à l'écran
});
$("actualiser").addEventListener("click", actualiser);
$("contenu").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.aller) aller(b.dataset.aller);
  else if ("oublier" in b.dataset) oublier();
  else if ("effacer" in b.dataset) { if (VUE === "transactions") Object.assign(F, VIDE); else Object.assign(P, { q: "", voir: "" }); dessiner(); }
  else if ("plus" in b.dataset) { F.nb += 200; $("liste").innerHTML = listeTx(); }
});
$("contenu").addEventListener("change", (ev) => {
  const s = ev.target;
  if (s.dataset.f) { F[s.dataset.f] = s.value; F.nb = 100; $("liste").innerHTML = listeTx(); icone(); }
  if (s.dataset.p) { P[s.dataset.p] = s.dataset.p === "passes" ? !!s.value : s.value; $("liste").innerHTML = listePlanif(); icone(); }
});
let minuterie;
$("contenu").addEventListener("input", (ev) => {
  const champ = ev.target.dataset.t;
  if (!champ && !["pq", "lq"].includes(ev.target.id)) return;
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { if (!$("liste")) return; if (VUE === "transactions") { if (champ) F[champ] = ev.target.value; F.nb = 100; $("liste").innerHTML = listeTx(); icone(); } else if (VUE === "planification") { P.q = $("pq").value; $("liste").innerHTML = listePlanif(); icone(); } else if (VUE in L) { L[VUE] = $("lq").value; $("liste").innerHTML = listeLoisirs(VUE); } }, 150);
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

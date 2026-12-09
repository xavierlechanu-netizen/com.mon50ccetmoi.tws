/**
 * Page admin-prospection.html : suivi de la prospection des garages (09/12/2026).
 * Réservée aux administrateurs (même contrôle que admin-blackbox). Les données restent dans le stockage local
 * de ce navigateur : aucun appel réseau. Tout est construit avec le DOM (aucun HTML injecté).
 */
import { STATUTS, CANAUX, liste, ajouter, changerStatut, noter, supprimer, aRelancer, versCsv } from './prospection-store.js';

const contenu = document.getElementById("contenu");
const etat = document.getElementById("etat");
const zoneListe = document.getElementById("liste");
const zoneFiltres = document.getElementById("filtres");
const zoneCompteurs = document.getElementById("compteurs");
const formulaire = document.getElementById("formulaire");
let filtre = "tous";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function agir(fn) {
  try {
    fn();
    etat.textContent = "";
  } catch (e) {
    etat.textContent = e.message;
  }
  dessiner();
}

function carte(p, relances) {
  const box = el("div", "carte");
  box.appendChild(el("div", "nom", p.garage));
  box.appendChild(el("div", "meta", [p.commune, p.canal, p.contact].filter(Boolean).join(" · ")));
  const dates = [`créé le ${p.creeLe}`, p.envoyeLe && `envoyé le ${p.envoyeLe}`, p.relanceLe && `relance le ${p.relanceLe}`].filter(Boolean).join(" · ");
  box.appendChild(el("div", "meta", dates));
  if (relances.some((r) => r.id === p.id)) box.appendChild(el("div", "alerte", "À relancer maintenant"));

  const ligne = el("div", "ligne");
  const choix = el("select");
  choix.setAttribute("aria-label", `Statut de ${p.garage}`);
  for (const [k, v] of Object.entries(STATUTS)) {
    const o = el("option", "", v);
    o.value = k;
    o.selected = k === p.statut;
    choix.appendChild(o);
  }
  choix.addEventListener("change", () => agir(() => changerStatut(localStorage, p.id, choix.value)));
  ligne.appendChild(choix);

  const sup = el("button", "danger", "Supprimer");
  sup.type = "button";
  sup.addEventListener("click", () => {
    if (window.confirm(`Supprimer ${p.garage} du suivi ?`)) agir(() => supprimer(localStorage, p.id));
  });
  ligne.appendChild(sup);
  box.appendChild(ligne);

  const notes = el("textarea");
  notes.value = p.notes;
  notes.maxLength = 1000;
  notes.setAttribute("aria-label", `Notes sur ${p.garage}`);
  notes.addEventListener("blur", () => {
    if (notes.value.trim() !== p.notes) agir(() => noter(localStorage, p.id, notes.value));
  });
  box.appendChild(notes);
  return box;
}

function dessiner() {
  const toutes = liste(localStorage);
  const relances = aRelancer(toutes);

  zoneCompteurs.replaceChildren(
    el("span", "", `${toutes.length} garage${toutes.length > 1 ? "s" : ""}`),
    ...Object.entries(STATUTS).map(([k, v]) => el("span", "", `${v} : ${toutes.filter((p) => p.statut === k).length}`)),
    ...(relances.length ? [el("span", "relance", `À relancer : ${relances.length}`)] : [])
  );

  zoneFiltres.replaceChildren(
    ...[["tous", "Tous"], ...Object.entries(STATUTS)].map(([k, v]) => {
      const b = el("button", "", v);
      b.type = "button";
      b.setAttribute("aria-pressed", String(filtre === k));
      b.addEventListener("click", () => { filtre = k; dessiner(); });
      return b;
    })
  );

  const vues = toutes.filter((p) => filtre === "tous" || p.statut === filtre);
  zoneListe.replaceChildren(...(vues.length ? vues.map((p) => carte(p, relances)) : [el("div", "meta", "Aucun garage dans cette vue.")]));
}

formulaire.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(formulaire));
  agir(() => {
    ajouter(localStorage, f);
    formulaire.reset();
  });
});

document.getElementById("export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([versCsv(liste(localStorage))], { type: "text/csv;charset=utf-8" }));
  const a = el("a");
  a.href = url;
  a.download = `prospection-garages-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

for (const c of CANAUX) {
  const o = el("option", "", c);
  o.value = c;
  formulaire.elements.canal.appendChild(o);
}

document.addEventListener("DOMContentLoaded", async () => {
  // Contrôle d'accès : réservé aux administrateurs (même garde que admin-blackbox.js)
  if (typeof window.checkAuth !== "function") return; // sans contrôle d admin, la page reste cachée
  const session = await window.checkAuth(true);
  if (!session) return;
  contenu.hidden = false;
  dessiner();
});

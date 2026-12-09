/**
 * Prospection des garages (admin) : suivi tenu sur l'appareil de l'administrateur (09/12/2026).
 * Rien n'est envoyé au serveur : tout reste dans le stockage local du navigateur.
 * Aucune dépendance (testé par tests/prospection-store.test.js).
 */
export const CLE = "mon50cc-prospection-v1";
export const STATUTS = {
  a_contacter: "À contacter",
  envoye: "Message envoyé",
  repondu: "A répondu",
  accepte: "Intéressé",
  refuse: "Refus",
  stop: "Ne plus écrire"
};
export const CANAUX = ["e-mail", "formulaire du site", "téléphone", "en personne"];
// Délai avant relance : choix par défaut de l'outil, à ajuster par l'administrateur.
export const RELANCE_JOURS = 7;

const jour = (d) => d.toISOString().slice(0, 10);
const net = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

export function liste(storage) {
  try {
    const v = JSON.parse(storage.getItem(CLE));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function ecrire(storage, l) {
  storage.setItem(CLE, JSON.stringify(l));
  return l;
}

/** Ajoute un garage. Refuse un nom vide. Renvoie la liste à jour. */
export function ajouter(storage, f, now = new Date()) {
  const garage = net(f.garage, 120);
  if (!garage) throw new Error("Le nom du garage est obligatoire.");
  const id = `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`;
  const canal = CANAUX.includes(f.canal) ? f.canal : CANAUX[0];
  return ecrire(storage, [
    ...liste(storage),
    { id, garage, commune: net(f.commune, 80), canal, contact: net(f.contact, 160), notes: net(f.notes, 1000),
      statut: "a_contacter", creeLe: jour(now), envoyeLe: "", relanceLe: "" }
  ]);
}

function modifier(storage, id, fn) {
  return ecrire(storage, liste(storage).map((p) => (p.id === id ? fn({ ...p }) : p)));
}

/** Change le statut. « Envoyé » date l'envoi et propose une relance ; refus ou « ne plus écrire » l'annule. */
export function changerStatut(storage, id, statut, now = new Date()) {
  if (!STATUTS[statut]) throw new Error("Statut inconnu.");
  return modifier(storage, id, (p) => {
    p.statut = statut;
    if (statut === "envoye") {
      p.envoyeLe = p.envoyeLe || jour(now);
      p.relanceLe = jour(new Date(now.getTime() + RELANCE_JOURS * 86400000));
    } else {
      p.relanceLe = "";
    }
    return p;
  });
}

export function noter(storage, id, notes) {
  return modifier(storage, id, (p) => ({ ...p, notes: net(notes, 1000) }));
}

export function supprimer(storage, id) {
  return ecrire(storage, liste(storage).filter((p) => p.id !== id));
}

/** Garages « envoyé » dont la date de relance est atteinte (jamais ceux qui ont refusé ou demandé de ne plus écrire). */
export function aRelancer(l, now = new Date()) {
  return l.filter((p) => p.statut === "envoye" && p.relanceLe && p.relanceLe <= jour(now));
}

/** CSV pour tableur. Une cellule qui commence par = + - @ est neutralisée (injection de formule). */
export function versCsv(l) {
  const cell = (v) => {
    let s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const tete = ["Garage", "Commune", "Canal", "Contact", "Statut", "Créé le", "Envoyé le", "Relance le", "Notes"];
  const lignes = l.map((p) => [p.garage, p.commune, p.canal, p.contact, STATUTS[p.statut] || p.statut, p.creeLe, p.envoyeLe, p.relanceLe, p.notes]);
  return "﻿" + [tete, ...lignes].map((r) => r.map(cell).join(";")).join("\r\n");
}

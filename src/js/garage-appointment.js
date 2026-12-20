/**
 * Demande de rendez-vous au garage, préparée par Nexus Atlas (20/12/2026).
 *
 * Réservé aux comptes GOLD, et seulement dans les garages du réseau (GET /api/v1/garages : droit d'entrée payé, charte acceptée).
 * Nexus prépare la demande, le pilote l'envoie lui-même (téléphone ou e-mail), le garage confirme :
 * ne jamais écrire « réservé ». La demande ne passe pas par notre serveur.
 */
import { CONFIG } from './config.js';
import { distanceMeters } from './geo-math.js';
import { isGold } from './gold-gate.js';

const FAVORITE_KEY = "mon_garage";
const REASONS = ["vidange", "révision", "entretien", "freins", "frein", "pneus", "pneu", "batterie", "courroie", "bougie", "variateur", "panne", "réparation"];
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOMENTS = ["matin", "après-midi"];

/** Minuscules, sans accents ni ponctuation : « Garage-Témoin » → « garage temoin ». */
const simplify = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
const hasWord = (text, word) => ` ${simplify(text)} `.includes(` ${simplify(word)} `);
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Jour dit par le pilote, ou "" : mieux vaut lui demander que remplir une date fausse. */
function dateFrom(text, today) {
  const inDays = (n) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  const t = text.toLowerCase();
  // « mardi 29 », « le 29 décembre », « 29/12 », « mardi en huit » : le pilote choisit dans le calendrier
  if (/\ben huit\b|semaine|\b\d{1,2}(?:er)?\s*(?:\/|janv|f[ée]v|mars|avr|mai|juin|juil|ao[uû]t|sept|oct|nov|d[ée]c)|(?:(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)\s+\d{1,2}(?!\s*(?:h|:|\d))/u.test(t)) return "";
  if (hasWord(t, "après-demain")) return inDays(2);
  if (hasWord(t, "demain")) return inDays(1);
  const said = DAYS.filter((d) => hasWord(t, d));
  return said.length === 1 ? inDays(((DAYS.indexOf(said[0]) - today.getDay() + 6) % 7) + 1) : "";
}

/** Garages joignables (téléphone ou e-mail), du plus proche au plus loin. */
export function reachableGarages(garages, position) {
  return garages.filter((g) => g.phone || g.email)
    .map((garage) => ({ garage, km: position ? Math.round(distanceMeters(position.lat, position.lng, garage.lat, garage.lng) / 1000) : null }))
    .sort((a, b) => (a.km ?? 0) - (b.km ?? 0));
}

/**
 * Ce que Nexus comprend de la phrase (`garages` : déjà triés par reachableGarages). Ordre du choix : garage nommé, « mon garage » retenu sur ce
 * téléphone, puis le plus proche. `unknown` : le pilote nomme un garage qui n'est pas dans le réseau.
 */
export function parseAppointment(text, { garages, favorite = null, today = new Date() }) {
  const named = garages.find((g) => hasWord(text, g.name));
  return {
    garage: named || garages.find((g) => g.name === favorite) || garages[0] || null,
    unknown: !named && /(?<!\p{L})chez\s+(?!(?:moi|mon|ma|le|la|un|une)(?!\p{L}))\p{L}/iu.test(text),
    reason: REASONS.find((r) => hasWord(text, r)) || "",
    date: dateFrom(text, today),
    moment: MOMENTS.find((m) => hasWord(text, m)) || "",
    today: isoDate(today),
  };
}

/** Texte de la demande : à envoyer par e-mail, ou à dire au téléphone. */
export function appointmentMessage({ reason, date, moment, vehicle }) {
  const [y, m, d] = date.split("-").map(Number);
  const day = date ? new Date(y, m - 1, d).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) : "";
  return ["Bonjour,", "", "Je voudrais un rendez-vous dans votre garage.", "",
    `Pour : ${reason}`,
    `Jour souhaité : ${[day, moment].filter(Boolean).join(", ")}`,
    ...(vehicle ? [`Véhicule : ${vehicle}`] : []),
    "", "Est-ce possible ? Sinon, quel jour vous conviendrait ?", "", "Merci d'avance."].join("\n");
}

/** Formulaire affiché dans le chat. Construit sans HTML : un nom de garage piégé reste du texte. */
export function buildAppointmentCard({ garage, reason, date, moment, today }, reachable) {
  const garages = reachable.map((r) => r.garage);
  const FIELD = "display:block; width:100%; box-sizing:border-box; margin-top:4px; padding:10px; font-size:16px; border-radius:8px; border:1px solid #555; background:#222; color:#fff; color-scheme:dark;";
  const BUTTON = "flex:1 1 130px; padding:12px; border-radius:10px; text-align:center; font-weight:bold; text-decoration:none; color:#000;";
  const el = (tag, props = {}, css = "") => {
    const node = Object.assign(document.createElement(tag), props);
    node.style.cssText = css;
    return node;
  };
  const field = (label, control) => {
    const box = el("label", { textContent: label }, "display:block; margin-bottom:12px; font-size:0.9rem;");
    box.append(control);
    return box;
  };
  const select = (name, labels, index) => {
    const s = el("select", { name }, FIELD);
    s.append(...labels.map((textContent, i) => el("option", { value: String(i), textContent })));
    s.selectedIndex = index;
    return s;
  };

  const who = select("garage", reachable.map((r) => r.garage.name + (r.km === null ? "" : ` (${r.km} km à vol d'oiseau)`)), garages.indexOf(garage));
  const address = el("div", {}, "margin:-6px 0 12px; font-size:0.85rem; color:#bbb;");
  const why = el("input", { name: "reason", type: "text", maxLength: 80, placeholder: "Vidange, révision, freins…", value: reason }, FIELD);
  const when = el("input", { name: "date", type: "date", min: today, value: date }, FIELD);
  const part = select("moment", ["Peu importe", "Le matin", "L'après-midi"], MOMENTS.indexOf(moment) + 1);
  const vehicle = el("input", { name: "vehicle", type: "text", maxLength: 80, placeholder: "Marque et modèle",
    value: [window.session?.brand, window.session?.model].filter(Boolean).join(" ") }, FIELD);
  const alertBox = el("div", {}, "color:#ff8080; font-weight:bold; margin-bottom:8px;");
  alertBox.setAttribute("role", "alert");
  const call = el("a", { textContent: "📞 Appeler" }, BUTTON + "background:#00f2ff;");
  const mail = el("a", { textContent: "✉️ Écrire" }, BUTTON + "background:#ffd700;");
  const buttons = el("div", {}, "display:flex; flex-wrap:wrap; gap:10px;");
  buttons.append(call, mail);
  const card = el("form", {}, "width:100%; max-width:420px; box-sizing:border-box; margin-bottom:15px; padding:15px; border-radius:12px; border:1px solid rgba(255,215,0,0.5); background:rgba(255,255,255,0.05); color:#fff;");
  card.append(field("Garage du réseau", who), address, field("Pour quoi ?", why), field("Quel jour ?", when), field("Quand ?", part),
    field("Votre véhicule (facultatif)", vehicle), alertBox, buttons,
    el("p", { textContent: "Rien n'est réservé tant que le garage n'a pas répondu." }, "margin:12px 0 0; font-size:0.85rem; color:#ffd700;"));

  const refresh = () => {
    const g = garages[who.selectedIndex];
    address.textContent = g.address;
    call.hidden = !g.phone;
    mail.hidden = !g.email;
    for (const a of [call, mail]) a.style.display = a.hidden ? "none" : "";
    call.href = `tel:${String(g.phone || "").replace(/[^0-9+]/g, "")}`;
    const body = appointmentMessage({ reason: why.value.trim(), date: when.value, moment: MOMENTS[part.selectedIndex - 1] || "", vehicle: vehicle.value.trim() });
    mail.href = `mailto:${encodeURIComponent(g.email || "").replace(/%40/g, "@")}?subject=${encodeURIComponent("Demande de rendez-vous")}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`;
  };
  const remember = () => localStorage.setItem(FAVORITE_KEY, garages[who.selectedIndex].name);
  card.addEventListener("input", refresh);
  card.addEventListener("change", refresh);
  card.addEventListener("submit", (e) => e.preventDefault()); // touche Entrée : ne recharge pas l'appli
  call.addEventListener("click", remember);
  mail.addEventListener("click", (e) => {
    const missing = !why.value.trim() ? [why, "Pour quoi voulez-vous ce rendez-vous ?"] : !when.value ? [when, "Choisissez un jour."] : null;
    alertBox.textContent = missing ? missing[1] : "";
    if (!missing) return remember();
    e.preventDefault();
    missing[0].focus();
  });
  refresh();
  return card;
}

/** Réponse de Nexus dans le chat : une phrase, et le formulaire s'il y a un garage à proposer. */
export async function appointmentReply(text, { fetchFn = fetch } = {}) {
  if (!isGold()) return { text: "La demande de rendez-vous fait partie du compte GOLD." };
  let garages;
  try {
    const res = await fetchFn(`${CONFIG.SOVEREIGN.API_URL}/garages`);
    if (!res.ok) throw new Error(`garages : ${res.status}`);
    ({ garages } = await res.json());
  } catch (e) {
    console.warn("[Rendez-vous] Liste des garages indisponible :", e.message);
    return { text: "Je n'arrive pas à charger la liste des garages du réseau. Vérifiez votre connexion, puis redemandez-moi." };
  }
  const reachable = reachableGarages(garages, window.currentPosition);
  const request = parseAppointment(text, { garages: reachable.map((r) => r.garage), favorite: localStorage.getItem(FAVORITE_KEY) });
  if (!request.garage) {
    return { text: "Aucun garage du réseau ne peut encore recevoir de demande. Votre garagiste peut s'inscrire ici : mon50ccetmoi.com/garage.html" };
  }
  return {
    text: request.unknown ? "Je n'ai pas trouvé ce garage dans notre réseau. Voici ceux qui en font partie." : "Vérifiez la demande, puis envoyez-la : c'est le garage qui confirme.",
    card: buildAppointmentCard(request, reachable),
  };
}

if (typeof window !== "undefined") window.GarageAppointment = { reply: (text) => appointmentReply(text) };

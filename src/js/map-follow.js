/**
 * La carte suit le pilote, sauf quand il l'a déplacée lui-même : un bouton « Recentrer » la ramène.
 * En roulant, elle revient toute seule après 10 s (pas de téléphone à toucher au guidon).
 */
const RESUME_MS = 10000;
let watched = null;
let movedAt = 0;
let button = null;

function setMoved(at) {
  movedAt = at;
  if (button) button.style.display = at ? "block" : "none";
}

function showButton(map) {
  if (button?.isConnected) return;
  button = document.createElement("button");
  button.id = "btn-recenter";
  button.type = "button";
  button.textContent = "◎ Recentrer";
  button.style.cssText =
    "position:fixed;left:12px;top:42%;z-index:1000;min-height:44px;padding:10px 18px;border:none;border-radius:30px;background:#5ce6ff;color:#000;font-weight:bold;box-shadow:0 2px 10px rgba(0,0,0,.5);cursor:pointer;";
  button.addEventListener("click", () => {
    setMoved(0);
    if (!window.currentPosition) return;
    map.setCenter(window.currentPosition);
    map.panBy(0, -100, { animate: false }); // même décalage que le suivi (app-core.js)
  });
  document.body.appendChild(button);
}

/** À appeler à chaque position GPS : vrai si la carte doit se recentrer sur le pilote. */
export function followsPilot(map, riding, now = Date.now()) {
  if (watched !== map) {
    watched = map;
    setMoved(0);
    // Leaflet n'émet ces événements que pour le doigt du pilote, jamais pour setCenter ou panBy
    map.on("dragstart drag", () => {
      showButton(map);
      setMoved(Date.now());
    });
  }
  if (movedAt && riding && now - movedAt > RESUME_MS) setMoved(0);
  return !movedAt;
}

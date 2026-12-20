/**
 * @jest-environment jsdom
 */
// Chat de Nexus Atlas : une urgence lance le compte à rebours SOS, même dite avec un gros mot (20/12/2026).
const fs = require("fs");
const path = require("path");

const lire = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8");
const sansModules = (f) => lire(f).replace(/^import .*$/gm, "").replace(/^export default .*$/gm, "").replace(/^export /gm, "");

const { isEmergency } = new Function(`${sansModules("nexus-brain-local.js")}; return { isEmergency };`)();
const Moderation = new Function(`${sansModules("moderation.js")}; return moderationInstance;`)();
new Function("Moderation", "isEmergency", sansModules("nexus-atlas-chat.js"))(Moderation, isEmergency);

async function envoyer(texte, reponse) {
  const champ = Object.assign(document.createElement("input"), { id: "nexus-atlas-chat-input" });
  document.body.replaceChildren(champ, Object.assign(document.createElement("div"), { id: "nexus-atlas-chat-messages" }));
  document.getElementById("nexus-atlas-chat-input").value = texte;
  window.NexusAtlasGemini = { ask: jest.fn().mockResolvedValue(reponse) };
  window.triggerFallAlert = jest.fn();
  window.showDistressHelp = jest.fn();
  await window.NexusAtlasChat.sendMessage();
}

const URGENCE = { reply: "Urgence détectée.", action: "SOS", source: "urgence" };

test("urgence : le compte à rebours SOS démarre", async () => {
  await envoyer("j'ai eu un accident", URGENCE);
  expect(window.triggerFallAlert).toHaveBeenCalledWith(true);
  expect(window.showDistressHelp).not.toHaveBeenCalled();
});

test("urgence avec un gros mot : pas bloquée par la modération", async () => {
  await envoyer("putain j'ai eu un accident", URGENCE);
  expect(window.NexusAtlasGemini.ask).toHaveBeenCalled();
  expect(window.triggerFallAlert).toHaveBeenCalledWith(true);
});

test("détresse : le 3114 s'affiche aussi", async () => {
  await envoyer("je veux mourir", { ...URGENCE, distress: true });
  expect(window.showDistressHelp).toHaveBeenCalled();
});

test("gros mot sans urgence : toujours bloqué", async () => {
  await envoyer("putain de scooter", URGENCE);
  expect(window.NexusAtlasGemini.ask).not.toHaveBeenCalled();
});

test("commande exécutée : le chat se ferme, sinon il cache la carte et le menu", async () => {
  window.ScreenManager = { close: jest.fn() };
  await envoyer("danger sur la route", { reply: "Choisissez dans le menu.", action: "NONE", source: "nexus", executed: true });
  expect(window.ScreenManager.close).toHaveBeenCalled();
  window.ScreenManager.close.mockClear();
  await envoyer("bonjour", { reply: "Bonjour.", action: "CHAT", source: "mistral" });
  expect(window.ScreenManager.close).not.toHaveBeenCalled();
});

test("rendez-vous : la demande s'affiche dans le chat, qui reste ouvert", async () => {
  window.ScreenManager = { close: jest.fn() };
  window.GarageAppointment = { reply: jest.fn().mockResolvedValue({ text: "Vérifiez la demande.", card: document.createElement("form") }) };
  await envoyer("j'aimerais prendre un rendez-vous au garage", { reply: "Je prépare la demande.", action: "GARAGE_APPOINTMENT", source: "nexus",
    detectedSuggestion: { idea: "prendre un rendez-vous" } });
  expect(window.GarageAppointment.reply).toHaveBeenCalledWith("j'aimerais prendre un rendez-vous au garage");
  expect(document.querySelector("#nexus-atlas-chat-messages form")).toBeTruthy();
  expect(document.body.textContent).toMatch(/Vérifiez la demande/);
  expect(document.body.textContent).not.toMatch(/Je prépare/); // une seule réponse : « je prépare » puis « aucun garage » se contredisait
  expect(document.body.textContent).not.toMatch(/Bonne idée/);
  expect(window.ScreenManager.close).not.toHaveBeenCalled();
});

test("une idée n'est jamais annoncée comme transmise ; Nexus dit où l'envoyer", async () => {
  await envoyer("ce serait bien d'ajouter un mode nuit", { reply: "D'accord.", action: "CHAT", source: "mistral", detectedSuggestion: { idea: "Un mode nuit" } });
  expect(document.body.textContent).not.toMatch(/transmise|backlog/);
  expect(document.body.textContent).toMatch(/contact@mon50ccetmoi\.com/);
});

test("une réponse d'IA est signalée comme telle (AI Act, art. 50)", async () => {
  await envoyer("une astuce ?", { reply: "Une astuce.", action: "CHAT", source: "mistral", isAIGenerated: true });
  expect(document.body.textContent).toMatch(/Nexus Atlas \(réponse d'IA\)/);
});

test("plus de publication Facebook ni de « Gemini » dans le chat", () => {
  expect(lire("nexus-atlas-chat.js")).not.toMatch(/facebook|gemini non|IA Gemini/i);
});

test("idées repérées : rien n'est gardé sur le téléphone ni envoyé à Firestore", () => {
  expect(lire("nexus-semantic-analyzer.js") + lire("nexus-atlas-gemini.js")).not.toMatch(/localStorage|firestore\(|recordSuggestion/);
});

test("prix des stations : pas de points ni de partage promis pour rien", () => {
  expect(lire("community-gas.js")).not.toMatch(/\+5 P|synchronisé avec la communauté|testAddPoints/);
});

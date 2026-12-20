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

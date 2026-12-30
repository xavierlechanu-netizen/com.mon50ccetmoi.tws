/**
 * @jest-environment node
 *
 * Dictionnaire des phrases vocales (src/js/voice-phrases.js) : chaque phrase prononcée
 * par l'app doit avoir sa traduction anglaise et espagnole. Plus aucun envoi à Google.
 */
const fs = require("fs");
const path = require("path");

const JS = path.resolve(__dirname, "../src/js");

function loadModule() {
  const src = fs.readFileSync(path.join(JS, "voice-phrases.js"), "utf8")
    .replace(/^export (const|function) /gm, "$1 ");
  // eslint-disable-next-line no-new-func
  return new Function(`${src}\nreturn { PHRASES, PATTERNS, translateForVoice, personalizeVoiceText };`)();
}
const V = loadModule();

// Toutes les phrases passées à speak(...) dans le code du site
function spokenPhrases() {
  const literals = [];
  const templates = [];
  for (const file of fs.readdirSync(JS).filter((f) => f.endsWith(".js") && f !== "voice-phrases.js")) {
    const s = fs.readFileSync(path.join(JS, file), "utf8");
    const re = /(?:^|[^.\w]|window\.)speak\(\s*/g;
    let m;
    while ((m = re.exec(s))) {
      const rest = s.slice(re.lastIndex);
      const q = rest[0];
      if (q === '"' || q === "'") {
        const end = rest.indexOf(q, 1);
        const text = rest.slice(1, end);
        const concatenated = /^\s*\+/.test(rest.slice(end + 1));
        literals.push({ text, concatenated, where: file });
      } else if (q === "`") {
        const end = rest.indexOf("`", 1);
        templates.push({ text: rest.slice(1, end).replace(/\$\{[^}]+\}/g, "3"), where: file });
      }
    }
  }
  return { literals, templates };
}

// Lexique « standard » d'OracleEngine (clés comme « start_guardian »), dans voice-engine.js
function standardLexicon() {
  const s = fs.readFileSync(path.join(JS, "voice-engine.js"), "utf8");
  const start = s.indexOf("standard: {", s.indexOf("regionalLexicon"));
  const block = s.slice(start, s.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(\w+):\s*\n?\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
}

describe("Voix de Nexus Atlas : dictionnaire intégré", () => {
  const { literals, templates } = spokenPhrases();
  const lexicon = standardLexicon();

  test("le code ne passe plus par Google Traduction", () => {
    const core = ["app-core.js", "voice-engine.js"].map((f) => fs.readFileSync(path.join(JS, f), "utf8")).join(String.fromCharCode(10));
    expect(core).not.toMatch(/translate\.googleapis\.com/);
  });

  test("chaque entrée a une traduction anglaise et espagnole", () => {
    for (const [fr, t] of Object.entries(V.PHRASES)) {
      expect({ fr, en: !!t.en, es: !!t.es }).toEqual({ fr, en: true, es: true });
    }
    for (const p of V.PATTERNS) expect(Boolean(p.en && p.es)).toBe(true);
  });

  test("l'inventaire trouve bien les phrases du site", () => {
    expect(literals.length).toBeGreaterThan(47); // 48 sans le Mode Éco (27/12/2026) ; 50 sans les anciens roadbooks et le faux mode tunnel (22/12/2026) ; 56 sans le micro (22/12/2026) ; 64 sans les fonctions sans bouton (16/12/2026), 77 sans le mode parking et le certificat (16/12/2026) ; avant : 149 après retrait du code mort (7/11/2026), 119 sans l'ancien code garage (25/11/2026), 94 sans les faux écrans, 85 sans les écrans litige morts (11/12/2026)
    expect(templates.length).toBeGreaterThan(7); // 8 sans les Crews (30/12/2026) ; 9 sans le chrono 0-50 (16/12/2026) ; avant : 14 après la fusion du convoi dans le cortège (24/11/2026), 10 sans le décibelmètre (15/12/2026)
  });

  test.each(["en", "es"])("toutes les phrases fixes sont traduites (%s)", (lang) => {
    const missing = literals
      .map(({ text, concatenated }) => (/^[a-z_]+$/.test(text) ? lexicon[text] : text + (concatenated ? "3" : "")))
      .filter((text) => text && !V.translateForVoice(text, lang).translated);
    expect([...new Set(missing)]).toEqual([]);
  });

  test.each(["en", "es"])("toutes les phrases à partie variable sont traduites (%s)", (lang) => {
    const missing = templates.filter(({ text }) => !V.translateForVoice(text, lang).translated).map((t) => `${t.where}: ${t.text}`);
    expect(missing).toEqual([]);
  });

  test("exemples et langue de repli", () => {
    // Composée dans community-gas.js (tell) : l'inventaire de speak() ne la voit pas
    expect(V.translateForVoice("Je ne trouve aucune station service répertoriée dans un rayon de 30 kilomètres.", "en").text).toMatch(/ 30 kilomet/);
    expect(V.translateForVoice("Alerte SOS : Pilote en détresse à 2.4 kilomètres.", "en").text)
      .toBe("SOS alert: rider in distress 2.4 kilometres away.");
    expect(V.translateForVoice("Phrase inconnue", "en")).toEqual({ text: "Phrase inconnue", lang: "fr", translated: false });
  });
});

describe("Nexus Atlas appelle le pilote par son pseudo (16/11/2026)", () => {
  test("{pseudo} devient le pseudo, ou « pilote » si personne n est connecté", () => {
    expect(V.personalizeVoiceText("À vos ordres, {pseudo}.", "fr", "Xavier")).toBe("À vos ordres, Xavier.");
    expect(V.personalizeVoiceText("À vos ordres, {pseudo}.", "fr", "")).toBe("À vos ordres, pilote.");
    expect(V.personalizeVoiceText("At your command, {pseudo}.", "en", null)).toBe("At your command, rider.");
  });
  test("traduit avant de remplacer : le pseudo n est jamais traduit", () => {
    const en = V.translateForVoice("Félicitations {pseudo}. Votre expérience a augmenté.", "en");
    expect(V.personalizeVoiceText(en.text, en.lang, "Zoé")).toBe("Congratulations, Zoé. Your experience has increased.");
  });
  test("accueil : « Bonjour <pseudo>. » devant le message, seulement si on connaît le pseudo", () => {
    const msg = "Bienvenue en région Rhône-Alpes. Attention aux routes sinueuses en montagne.";
    expect(V.personalizeVoiceText(msg, "fr", "Xavier", { greet: true })).toBe("Bonjour Xavier. " + msg);
    expect(V.personalizeVoiceText(msg, "fr", "", { greet: true })).toBe(msg);
    expect(V.personalizeVoiceText("Welcome.", "es", "Ana", { greet: true })).toBe("Hola Ana. Welcome.");
  });
  test("pseudo nettoyé et limité à 30 caractères", () => {
    expect(V.personalizeVoiceText("{pseudo}", "fr", "<b>Bob</b>")).toBe("b Bob /b");
    expect(V.personalizeVoiceText("{pseudo}", "fr", "a".repeat(50))).toHaveLength(30);
  });
  test("plus aucun « pilote » écrit en dur dans les salutations", () => {
    const code = ["nexus-atlas-voice.js", "voice-engine.js"].map((f) => fs.readFileSync(path.join(JS, f), "utf8")).join(" ");
    expect(code).not.toMatch(/À vos ordres, pilote|Félicitations Pilote./);
  });
});

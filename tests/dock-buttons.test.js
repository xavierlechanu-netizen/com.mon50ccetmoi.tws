/**
 * @jest-environment node
 *
 * Barre d'outils (src/js/dock.js) : chaque bouton doit appeler une fonction qui existe.
 * Le 7/11/2026, 3 boutons sur 37 ne faisaient rien (Radar Social, Score de Pilotage,
 * REC Trace) : ils appelaient des objets absents de la page, sans aucun message.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.resolve(__dirname, "../src");
const dockSource = fs.readFileSync(path.join(SRC, "js/dock.js"), "utf8");

function readArray(name) {
  const start = dockSource.indexOf(`const ${name} = [`);
  const end = dockSource.indexOf("];", start);
  const literal = dockSource.slice(start + `const ${name} = `.length, end + 1);
  return vm.runInNewContext(`(${literal})`, {});
}

const buttons = [...readArray("DOCK_BUTTONS"), ...readArray("DOCK_FEATURE_BUTTONS")];

// Scripts réellement chargés par app.html
const appHtml = fs.readFileSync(path.join(SRC, "app.html"), "utf8");
const loadedScripts = [...appHtml.matchAll(/<script[^>]*src="\/js\/([^"?]+)/g)]
  .map((m) => path.join(SRC, "js", m[1]))
  .filter((f) => fs.existsSync(f))
  .map((f) => ({ file: path.basename(f), text: fs.readFileSync(f, "utf8") }));

// Modules chargés au premier clic par lazy-features.js (étape 5) : comptent comme chargés
const lazy = loadedScripts.find((s) => s.file === "lazy-features.js");
if (lazy) {
  for (const [, file] of lazy.text.matchAll(/import\("\.\/([\w-]+\.js)"\)/g)) {
    if (!loadedScripts.some((s) => s.file === file)) {
      loadedScripts.push({ file, text: fs.readFileSync(path.join(SRC, "js", file), "utf8") });
    }
  }
}

function definingScript(root) {
  // « window.X = » est une définition ; « window.X === … » n'est qu'une comparaison
  const definition = new RegExp(`window\\.${root}\\s*=(?!=)|registerAction\\(\\s*['"]${root}['"]`);
  return loadedScripts.find((s) => definition.test(s.text));
}

describe("Barre d'outils : aucun bouton mort", () => {
  test("la barre contient bien ses boutons", () => {
    expect(buttons.length).toBeGreaterThanOrEqual(23); // 23 : Meca Wizard supprimé, Radar Social et Crew retirés tant qu'ils sont en pause (22/12/2026)
  });

  test("le micro n'est utilisé nulle part et le serveur l'interdit (22/12/2026)", () => {
    for (const f of fs.readdirSync(path.join(SRC, "js")).filter((n) => n.endsWith(".js"))) {
      expect([f, /SpeechRecognition|audio:\s*true/.test(fs.readFileSync(path.join(SRC, "js", f), "utf8"))]).toEqual([f, false]);
    }
    expect(fs.readFileSync(path.join(SRC, "js/code-de-la-route.js"), "utf8")).not.toMatch(/Listening|toggleMic|btn-mic/);
    expect(fs.readFileSync(path.join(SRC, "../sovereign-core/deploy/Caddyfile"), "utf8")).toContain("microphone=()");
    // L'appli Android ne demande pas non plus l'autorisation d'enregistrer, et Nexus n'invite plus à parler
    expect(fs.readFileSync(path.join(SRC, "../app/src/main/AndroidManifest.xml"), "utf8")).not.toMatch(/RECORD_AUDIO|MODIFY_AUDIO_SETTINGS/);
    expect(JSON.parse(fs.readFileSync(path.join(SRC, "../twa-manifest.json"), "utf8")).features).toEqual({ location: {} });
    expect(fs.readFileSync(path.join(SRC, "js/nexus-atlas-voice.js"), "utf8")).not.toMatch(/Dites ou écrivez/);
  });

  test.each(buttons.map((b) => [b.label || b.text || b.id, b]))("%s", (_label, button) => {
    const src = button.action.toString();
    const opensScreen = /ScreenManager\.open\('([^']+)'\)/.exec(src);
    const goesToPage = /location\.href\s*=\s*'([^']+)'/.exec(src);

    if (opensScreen) {
      expect(fs.existsSync(path.join(SRC, "public/screens", `${opensScreen[1]}.html`))).toBe(true);
      return;
    }
    if (goesToPage) {
      expect(fs.existsSync(path.join(SRC, goesToPage[1]))).toBe(true);
      return;
    }

    // Au moins une des fonctions appelées doit exister dans un script chargé par app.html
    const calls = [...src.matchAll(/window\.([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?\(/g)];
    expect(calls.length).toBeGreaterThan(0);
    const reachable = calls.some(([, root, method]) => {
      const script = definingScript(root);
      if (!script) return false;
      return !method || new RegExp(`\\b${method}\\s*(:|\\()`).test(script.text);
    });
    expect({ bouton: button.id, appels: calls.map((c) => c[0]), trouvé: reachable })
      .toEqual(expect.objectContaining({ trouvé: true }));
  });
});

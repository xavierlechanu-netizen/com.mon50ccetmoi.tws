/**
 * Chaque bouton data-action doit être exécutable par dom-security.js : il ne sait passer que des
 * valeurs écrites en toutes lettres (ou « this »). Le reste est jeté sans bruit (audit 07/12/2026).
 */
const fs = require("fs");
const path = require("path");

const SRC = path.resolve(__dirname, "../src");
const files = fs
  .readdirSync(SRC, { recursive: true })
  .map((f) => String(f).replace(/\\/g, "/"))
  .filter((f) => /\.(js|html)$/.test(f) && !f.includes("vendor/") && !f.endsWith("dom-security.js"));

// Gestes que executeSingleAction traite à part
const SPECIAL = [
  /^(window\.)?location(\.href)?\s*=/,
  /^(window\.)?open\(\s*['"]/,
  /^document\.getElementById\(\s*['"][\w${}-]+['"]\s*\)\.(classList\.(add|remove|toggle)\(\s*['"][\w -]+['"]\s*\)|style\.display\s*=\s*['"][\w-]*['"]|remove\(\s*\))$/,
  /^this(\.parentElement){0,4}\.remove\(\s*\)$/,
  /^alert\(/,
];
const ARGS = /^(\s*('[^']*'|"[^"]*"|-?\d+(\.\d+)?|true|false|null|this|\$\{[^}]*\})\s*(,|$))*$/;

function runnable(statement) {
  if (statement.startsWith("${") || SPECIAL.some((r) => r.test(statement))) return true;
  const call = statement.match(/^[\w$.]+(?:\((.*)\))?$/);
  return Boolean(call) && (!call[1] || ARGS.test(call[1]));
}

test("aucun bouton ne dépend d'une expression que le filtre jette", () => {
  const broken = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(SRC, file), "utf8");
    for (const [, action] of text.matchAll(/data-(?:enter-)?action="([^"]*)"/g)) {
      for (const statement of action.replace(/&quot;/g, '"').split(";").map((s) => s.trim().replace(/^if\s*\([^)]+\)\s*/, ""))) {
        if (statement && !runnable(statement)) broken.push(`${file} : ${statement}`);
      }
    }
  }
  expect(broken).toEqual([]);
});

// « Code Litige » et le viseur GPS appelaient des fonctions absentes : le clic ne faisait rien (30/12/2026).
test("chaque bouton appelle une fonction qui existe", () => {
  const texts = files.map((f) => [f, fs.readFileSync(path.join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")]);
  const scripts = texts.filter(([f]) => f.endsWith(".js")).map(([, text]) => text);
  const NATIVES = new Set(["alert", "open", "history.back"]);
  const exists = (name) => {
    const [root, ...rest] = name.split(".");
    const method = rest.pop();
    if (!method) return scripts.some((s) => new RegExp(`function ${root}\\b|window\\.${root}\\s*=[^=]|registerAction\\(\\s*['"]${root}['"]`).test(s));
    return scripts.some((s) => new RegExp(`window\\.${root}\\s*=[^=]`).test(s) && new RegExp(`\\b${method}\\s*(:|=|\\([^)]*\\)\\s*\\{)`).test(s));
  };
  const missing = new Set();
  for (const [file, text] of texts) {
    for (const [, action] of text.matchAll(/data-(?:enter-|change-)?action="([^"]*)"/g)) {
      for (const [, name] of action.matchAll(/(?:^|;)\s*(?:if\s*\([^)]+\)\s*)?(?:window\.)?([A-Za-z_][\w.]*)\s*(?=\(|$)/g)) {
        if (!/^(this|document)\./.test(name) && !NATIVES.has(name) && !exists(name)) missing.add(`${file} : ${name}`);
      }
    }
  }
  expect([...missing]).toEqual([]);
});

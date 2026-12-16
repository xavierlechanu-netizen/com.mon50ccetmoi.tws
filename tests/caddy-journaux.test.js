// RGPD : les positions voyagent après « ? » ; aucun journal de Caddy ne doit les écrire.
const fs = require("fs");
const path = require("path");

test("Caddy retire les paramètres de l'adresse dans chaque journal, erreurs comprises", () => {
    const conf = fs.readFileSync(path.join(__dirname, "../sovereign-core/deploy/Caddyfile"), "utf8");
    const journaux = conf.match(/^\s*log( default)? \{/gm);
    expect(journaux).toHaveLength(3);
    expect(conf).toMatch(/log default \{/);
    expect(conf.match(/request>uri regexp \\\?\.\* ""/g)).toHaveLength(journaux.length);
});

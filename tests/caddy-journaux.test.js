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

test("la recherche d'adresse officielle ne laisse aucune trace dans le journal, avant le reverse_proxy final", () => {
    const conf = fs.readFileSync(path.join(__dirname, "../sovereign-core/deploy/Caddyfile"), "utf8");
    const bloc = conf.match(/@adresses \{[^}]*\}\s*handle @adresses \{[^}]*\}/);
    expect(bloc).not.toBeNull();
    expect(bloc[0]).toContain("path_regexp adresses ^/api/v1/adresses/(be|lu|ch)$");
    expect(bloc[0]).toMatch(/method GET/);
    expect(bloc[0]).toMatch(/log_skip/);
    expect(conf.indexOf("@adresses")).toBeLessThan(conf.lastIndexOf("reverse_proxy sovereign-api:8080"));
});

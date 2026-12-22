/**
 * @jest-environment node
 *
 * Chargement hebdomadaire des adresses officielles (sovereign-core/deploy/adresses-officielles.sh) :
 * sources vérifiées le 21/12/2026, garde-fous contre un téléchargement vide ou tronqué, cron du mardi.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const DEPLOY = path.join(__dirname, "../sovereign-core/deploy");
const script = fs.readFileSync(path.join(DEPLOY, "adresses-officielles.sh"), "utf8");
const install = fs.readFileSync(path.join(DEPLOY, "install.sh"), "utf8");
const code = script.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

describe("adresses-officielles.sh", () => {
  test("sources exactes et licences citées", () => {
    expect(script).toContain("https://opendata.bosa.be/download/best/openaddress-$r.zip");
    expect(script).toContain("for r in bevlg bewal bebru");
    expect(script).toContain("https://data.public.lu/api/1/datasets/adresses-georeferencees-bd-adresses/");
    expect(script).toContain("https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip");
  });

  test("Luxembourg : la fiche garde les anciennes adresses du fichier, on prend la plus récente (21/12/2026 : 20260601 puis 20261221)", () => {
    const ligne = script.split("\n").find((l) => l.includes("addresses\\.csv"));
    expect(ligne).toContain("| sort | tail -n 1");
    expect(ligne).not.toContain("sed -n 1p");
  });

  test("DNS cassé de bosa.be : repli sur l'adresse relue sans DNSSEC, certificat HTTPS toujours vérifié (21/12/2026)", () => {
    expect(script).toContain('[ "$rc" -eq 6 ]');
    expect(script).toContain("dig +short +cd");
    expect(script).toContain('--resolve "$hote:443:$ip"');
    expect(script).not.toMatch(/--insecure|\scurl\b[^\n]* -k /);
  });

  test("garde-fous : pipefail, curl --fail --location --max-time, zip testé, place libre, nettoyage, outils vérifiés", () => {
    expect(script).toMatch(/^set -euo pipefail$/m);
    expect(code).toMatch(/curl --fail .*--location --max-time/);
    expect(code).toMatch(/unzip -tq/);
    expect(code).toMatch(/df -Pk/);
    expect(code).toMatch(/trap 'rm -rf "\$TMP"' EXIT/);
    expect(script).toMatch(/for outil in curl unzip; do/);
    expect(code).not.toMatch(/funzip/);
    expect(script).toMatch(/sudo apt-get install -y curl unzip/);
    expect(code).toMatch(/\[ -s "\$2" \]/);
  });

  test("un seul en-tête belge, jamais eval, chargeur dans le conteneur de l'API", () => {
    expect(code).toMatch(/unzip -p "\$TMP\/bewal\.zip" '\*\.csv' \| tail -n \+2/);
    expect(code).toMatch(/unzip -p "\$TMP\/bebru\.zip" '\*\.csv' \| tail -n \+2/);
    expect(code).toMatch(/unzip -p "\$TMP\/ch\.zip" '\*\.csv' \| charger ch/);
    expect(code).not.toMatch(/\beval\b/);
    expect(code).toMatch(/compose run --rm --no-deps -T sovereign-api node scripts\/adresses-officielles\.js "\$1"/);
  });

  test("un pays inconnu est refusé avant tout téléchargement", () => {
    const r = spawnSync("bash", [path.join(DEPLOY, "adresses-officielles.sh"), "xx"], { encoding: "utf8" });
    // le pays est vérifié avant les outils et le disque : le message et le code ne dépendent pas du poste
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("pays inconnu : xx (attendu be, lu ou ch)");
  });

  test("bash -n", () => {
    expect(spawnSync("bash", ["-n", path.join(DEPLOY, "adresses-officielles.sh")]).status).toBe(0);
    expect(spawnSync("bash", ["-n", path.join(DEPLOY, "install.sh")]).status).toBe(0);
  });
});

describe("install.sh : cron des adresses", () => {
  test("chaque mardi à 2 h UTC, journal tournant", () => {
    expect(install).toMatch(/cat > \/etc\/cron\.d\/mon50cc-adresses <<EOF\n0 2 \* \* 2 root \$CORE_DIR\/deploy\/adresses-officielles\.sh >> \/var\/log\/mon50cc-adresses\.log 2>&1\nEOF\nchmod 644 \/etc\/cron\.d\/mon50cc-adresses/);
    expect(install).toMatch(/\/var\/log\/mon50cc-adresses\.log \/var\/log\/mon50cc-nuit\.log \{/);
  });
});

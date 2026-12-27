/** @jest-environment jsdom */
// Paliers et garage : ils lisent l'odomètre de l'appli ; un palier refusé n'est pas marqué « reçu ».
const fs = require("fs");
const path = require("path");
const load = (f, request = () => {}) => new Function("registerAction", "escapeHtml", "safeId", "sovereignRequest",
    fs.readFileSync(path.join(__dirname, "..", "src", "js", f), "utf8").replace(/^import .*$/gm, ""))(() => {}, String, String, request);

beforeEach(() => localStorage.clear());

test("palier refusé : pas marqué ; accordé à l'ouverture suivante : marqué", async () => {
    load("safe-rider.js");
    window.session = { totalDistance: 60 };
    window.BVCManager = { add: jest.fn().mockResolvedValue(false) };
    window.SafeRider.showPopup = jest.fn();
    window.SafeRider.checkMilestones();
    window.SafeRider.checkMilestones();
    await Promise.resolve();
    expect(window.BVCManager.add).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("safe_rider_claimed")).toBeNull();
    expect(window.SafeRider.showPopup).not.toHaveBeenCalled();

    window.SafeRider.tried.clear();
    window.BVCManager.add.mockResolvedValue(true);
    window.SafeRider.checkMilestones();
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(localStorage.getItem("safe_rider_claimed"))).toEqual([50]);
    expect(window.SafeRider.showPopup).toHaveBeenCalled();
});

test("garage : compteur saisi + seulement les km roulés ensuite", () => {
    load("garage.js");
    window.session = { totalDistance: 30 };
    window.VirtualGarage.data.initialKm = 5000;
    expect(window.VirtualGarage.getTotalKm()).toBe(5000);
    window.session.totalDistance = 42;
    expect(window.VirtualGarage.getTotalKm()).toBe(5012);
});

// 27/12/2026 : « Mon Garage » affichait toujours « Mon 50cc », même avec un véhicule enregistré dans le profil
test("garage : reprend le véhicule du profil tant que rien d'autre n'est saisi", () => {
    load("garage.js");
    const G = window.VirtualGarage;
    window.session = {};
    expect(G.getModel()).toBe("Mon 50cc");
    window.session = { brand: "Baotian", model: "BT49" };
    G.openUI();
    expect(document.getElementById("garage-model").value).toBe("Baotian BT49");

    // Kilométrage enregistré sans toucher au modèle : un changement dans le profil suit toujours
    document.getElementById("garage-initial-km").value = "1200";
    G.updateVehicle();
    window.session.model = "BT50";
    expect(G.getModel()).toBe("Baotian BT50");
    expect(G.data.initialKm).toBe(1200);

    // Modèle saisi ici : il est gardé
    document.getElementById("garage-model").value = "Mon Jog bleu";
    G.updateVehicle();
    G.loadData();
    expect(G.getModel()).toBe("Mon Jog bleu");
});

// 27/12/2026 : l'huile et les entretiens faits soi-même manquaient ; les kilométrages affichés n'avaient aucune source
describe("garage : mon carnet", () => {
    const screenText = () => document.getElementById("garage-overlay").textContent.replace(/\s+/g, " ");
    const wait = () => new Promise((r) => setTimeout(r, 0));
    let G, server, failure;
    // Le serveur : il garde les entretiens, le plus récent en premier, avec ceux du garage
    const request = async (url, { method, body }) => {
        if (failure) throw failure;
        if (method === "POST") server.unshift({ id: server.length + 1, certified: false, createdAt: "2026-12-27T10:00:00Z", ...body });
        if (method === "DELETE") server = server.filter((l) => `/maintenance?id=${l.id}` !== url);
        return { logs: server, garages: [] };
    };
    beforeEach(async () => {
        document.body.replaceChildren();
        failure = null;
        server = [{ id: 1, certified: true, category: "Vidange", description: "Par le garage", km: 4000, garageName: "Garage", createdAt: "2026-12-01T10:00:00Z" }];
        window.alert = jest.fn();
        // Téléphone d'un pilote déjà inscrit : anciennes pièces et courroie notée à 1 000 km
        localStorage.setItem("virtual_garage", JSON.stringify({
            model: "", initialKm: 5000, appKmBase: 0, partsOffsets: { belt: 1000 },
            parts: { belt: { name: "Courroie", maxLife: 10000, color: "#00e676" } },
        }));
        window.session = { brand: "Jordon", model: "Jog 50", totalDistance: 0 };
        window.confirm = jest.fn(() => true);
        load("garage.js", request);
        G = window.VirtualGarage;
        G.loadData();
        G.openUI();
        await wait();
    });

    test("l'huile apparaît, rien n'est urgent tant que rien n'est noté", () => {
        expect(screenText()).toMatch(/Huile moteur Pas encore noté/);
        expect(screenText()).toMatch(/Huile de transmission Pas encore noté/);
        expect(screenText()).toMatch(/Courroie 4 000 \/ 12 000 km/);
        expect(screenText()).not.toMatch(/Limite du manuel atteinte/);
    });

    test("kilométrages du manuel pour le Jordon Jog seulement", () => {
        expect(screenText()).toMatch(/à 500 km, puis tous les 2 000 km/);
        window.session = { brand: "Yamaha", model: "Jog 50", totalDistance: 0 };
        G.renderUI();
        expect(screenText()).toMatch(/Courroie 4 000 km/);
        expect(screenText()).not.toMatch(/2 000 km|12 000 km|manuel du Jordon/);
    });

    test("« Remplacé » note l'entretien sur le compte ; l'effacer rend l'ancien compteur", async () => {
        await G.resetPart("belt");
        await G.resetPart("oil");
        G.loadData(); // relu depuis le téléphone
        expect(G.data.logs.map((l) => [l.category, l.km])).toEqual([["Huile moteur", 5000], ["Courroie", 5000]]);
        expect(screenText()).not.toMatch(/Par le garage/); // deux carnets séparés
        window.session.totalDistance = 2000;
        G.renderUI();
        expect(screenText()).toMatch(/Huile moteur 2 000 \/ 2 000 km.*Limite du manuel atteinte/);

        window.confirm.mockReturnValueOnce(false);
        await G.deleteLog(2);
        expect(G.data.logs).toHaveLength(2);
        await G.deleteLog(2);
        expect(screenText()).toMatch(/Courroie 6 000 \/ 12 000 km/);
        await G.deleteLog(3);
        expect(screenText()).toMatch(/Huile moteur Pas encore noté/);
    });

    test("compteur à 0 : le kilométrage est demandé, rien n'est noté", async () => {
        G.data.initialKm = 0;
        await G.resetPart("oil");
        expect(window.alert).toHaveBeenCalledTimes(1);
        expect(server).toHaveLength(1);
    });

    test("sans réseau : le pilote est prévenu et garde sa copie ; déconnecté : elle disparaît", async () => {
        await G.resetPart("oil");
        failure = new TypeError("Failed to fetch");
        document.getElementById("garage-other").value = "Batterie";
        await G.addOther();
        expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/Pas de réseau/));
        expect(document.getElementById("garage-other").value).toBe("Batterie"); // rien à retaper
        await G.loadLogs();
        expect(screenText()).toMatch(/Huile moteur 0 \/ 2 000 km/);
        failure = Object.assign(new Error("Connectez-vous"), { status: 401 });
        await G.loadLogs();
        expect(screenText()).toMatch(/Huile moteur Pas encore noté/);
    });

    test("autre entretien : noté avec son kilométrage, rien si la case est vide", async () => {
        await G.addOther();
        expect(server).toHaveLength(1);
        document.getElementById("garage-other").value = "  Batterie changée ";
        await G.addOther();
        expect(G.data.logs[0]).toMatchObject({ category: "Autre", description: "Batterie changée", km: 5000 });
        expect(screenText()).toMatch(/5 000 km Batterie changée/);
    });
});

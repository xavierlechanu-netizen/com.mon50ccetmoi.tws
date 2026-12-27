/** @jest-environment jsdom */
// Paliers et garage : ils lisent l'odomètre de l'appli ; un palier refusé n'est pas marqué « reçu ».
const fs = require("fs");
const path = require("path");
const load = (f) => new Function("registerAction", "escapeHtml", "safeId", "sovereignRequest",
    fs.readFileSync(path.join(__dirname, "..", "src", "js", f), "utf8").replace(/^import .*$/gm, ""))(() => {}, String, String, () => {});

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

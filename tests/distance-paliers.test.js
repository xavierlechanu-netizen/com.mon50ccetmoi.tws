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

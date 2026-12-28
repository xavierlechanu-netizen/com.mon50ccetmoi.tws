/**
 * @jest-environment jsdom
 *
 * « Trouver une pompe » : la position déjà suivie suffit, et l'attente du GPS est limitée (27/12/2026).
 */
const fs = require("fs");
const path = require("path");

const code = fs.readFileSync(path.resolve(__dirname, "../src/js/community-gas.js"), "utf8").replace(/^import .*$/gm, "");

describe("recherche de pompe", () => {
  let getCurrentPosition;
  beforeEach(() => {
    getCurrentPosition = jest.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    window.alert = jest.fn();
    window.isRiding = false;
    new Function(code)();
    window.CommunityGas.fetchGovData = jest.fn();
  });

  test("position connue : recherche tout de suite, sans redemander au téléphone", () => {
    window.currentPosition = { lat: 45.764, lng: 4.8357 };
    window.CommunityGas.compareAndShow();
    expect(window.CommunityGas.fetchGovData).toHaveBeenCalledWith(45.764, 4.8357);
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  test("position inconnue : demandée 10 s au plus, puis un message", () => {
    window.currentPosition = null;
    window.CommunityGas.compareAndShow();
    const [ok, echec, options] = getCurrentPosition.mock.calls[0];
    expect(options.timeout).toBe(10000);
    ok({ coords: { latitude: 45, longitude: 4 } });
    expect(window.CommunityGas.fetchGovData).toHaveBeenCalledWith(45, 4);
    echec({ code: 3 });
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("Position GPS indisponible"));
  });
});

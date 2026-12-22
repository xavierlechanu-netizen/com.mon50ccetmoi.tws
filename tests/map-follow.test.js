/**
 * La carte suit le pilote, sauf quand il l'a déplacée lui-même (src/js/map-follow.js).
 */
const fs = require("fs");
const path = require("path");

const load = () =>
  new Function(
    `${fs.readFileSync(path.resolve(__dirname, "../src/js/map-follow.js"), "utf8").replace(/^export /gm, "")}\nreturn { followsPilot };`,
  )();

describe("map-follow", () => {
  let followsPilot, map, drag;
  const bouton = () => document.getElementById("btn-recenter");

  beforeEach(() => {
    document.body.innerHTML = "";
    window.currentPosition = { lat: 50.63, lng: 3.06 };
    map = { on: jest.fn((_, f) => (drag = f)), setCenter: jest.fn(), panBy: jest.fn() };
    ({ followsPilot } = load());
  });

  test("elle suit le pilote tant qu'il ne l'a pas déplacée", () => {
    expect(followsPilot(map, false, 0)).toBe(true);
    expect(followsPilot(map, false, 1000)).toBe(true);
    expect(map.on).toHaveBeenCalledTimes(1);
    expect(bouton()).toBeNull();
  });

  test("à l'arrêt, elle reste où on l'a mise, avec un bouton pour revenir", () => {
    followsPilot(map, false, 0);
    drag();
    expect(followsPilot(map, false, Date.now() + 3600000)).toBe(false);
    expect(bouton().style.display).not.toBe("none");

    bouton().click();
    expect(map.setCenter).toHaveBeenCalledWith(window.currentPosition);
    expect(map.panBy).toHaveBeenCalledWith(0, -100, { animate: false });
    expect(bouton().style.display).toBe("none");
    expect(followsPilot(map, false)).toBe(true);
  });

  test("en roulant, elle revient toute seule après 10 secondes", () => {
    followsPilot(map, true, 0);
    drag();
    expect(followsPilot(map, true, Date.now() + 5000)).toBe(false);
    expect(followsPilot(map, true, Date.now() + 11000)).toBe(true);
    expect(bouton().style.display).toBe("none");
  });
});

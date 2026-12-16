/**
 * Côté téléphone de la Boîte Noire, avec un boîtier simulé : rien n'est acquitté tant que
 * le serveur n'a pas gardé la preuve.
 */
const fs = require("fs");
const path = require("path");

const code = fs.readFileSync(path.join(__dirname, "../src/js/blackbox-event.js"), "utf8").replace(/^export /gm, "");
const M = new Function(`${code}; return { parseEventInfo, frameCollector, sendCrashEvent };`)();

function eventInfo({ startSeq = 10, endSeq = 12, impactSeq = 11, sig = [0x30, 0x44], slot = 1 } = {}) {
  const view = new DataView(new ArrayBuffer(65 + 156));
  [startSeq, endSeq, impactSeq].forEach((v, i) => view.setUint32(65 + 4 + i * 4, v, true));
  view.setUint8(65 + 16, 0xab); // 1er octet de la graine
  view.setUint8(65 + 80, sig.length);
  view.setUint8(65 + 154, slot);
  sig.forEach((b, i) => view.setUint8(65 + 81 + i, b));
  return view;
}

function frame(seq) {
  const view = new DataView(new ArrayBuffer(64));
  view.setUint32(0, 1000 + seq, true);
  view.setUint32(25, seq, true);
  view.setUint16(29, 500, true);
  return view;
}

function box({ upload = async () => {}, info = eventInfo() } = {}) {
  const calls = [];
  let done = false; // après acquittement ou refus, le boîtier n'a plus rien à proposer
  return {
    calls,
    hardwareId: "BB50V1-A01",
    readInfo: async () => (done ? new DataView(new ArrayBuffer(65)) : info),
    skip: async (slot) => { calls.push(`skip ${slot}`); done = true; },
    exportSlot: async (slot, event) => {
      calls.push(`export ${slot}`);
      const c = M.frameCollector(event);
      [12, 99, 10, 11].forEach((s) => c.add(frame(s))); // désordre, et une trame en direct
      return c.result();
    },
    upload: async (body) => { calls.push("upload"); calls.body = body; await upload(); },
    ack: async (seq) => { calls.push(`ack ${seq}`); done = true; },
  };
}

test("accident envoyé au format du serveur, puis acquitté avec end_seq", async () => {
  const b = box();
  await expect(M.sendCrashEvent(b)).resolves.toBe("envoye");
  expect(b.calls.slice(0, 3)).toEqual(["export 1", "upload", "ack 12"]);
  expect(b.calls.body).toMatchObject({ hardwareId: "BB50V1-A01", ecdsaSignature: "3044", isCrashReport: true, impactTimestamp: 1011.5 });
  expect(b.calls.body.merkleSeedHex).toMatch(/^ab0{62}$/);
  expect(b.calls.body.payloads.map((p) => parseInt(p.raw.slice(50, 52), 16))).toEqual([10, 11, 12]);
});

test("accident refusé (422) : passé sans être acquitté, pour ne pas bloquer les suivants", async () => {
  const b = box({ upload: async () => { throw Object.assign(new Error("chaîne invalide"), { status: 422 }); } });
  await expect(M.sendCrashEvent(b)).rejects.toThrow("chaîne invalide");
  expect(b.calls.slice()).toEqual(["export 1", "upload", "skip 1"]); // slice : sans la propriété body
});

test("serveur en erreur : jamais d'acquittement", async () => {
  const b = box({ upload: async () => { throw new Error("réseau"); } });
  await expect(M.sendCrashEvent(b)).rejects.toThrow("réseau");
  expect(b.calls).not.toContain("ack 12");
});

test("pas d'accident, ou accident non signé : rien n'est envoyé", async () => {
  await expect(M.sendCrashEvent(box({ info: new DataView(new ArrayBuffer(65)) }))).resolves.toBe("aucun");
  await expect(M.sendCrashEvent(box({ info: eventInfo({ sig: [] }) }))).resolves.toBe("non-signe");
});

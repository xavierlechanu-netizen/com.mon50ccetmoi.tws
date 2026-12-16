/**
 * Accident figé et signé par le boîtier : protocole du firmware (hardware/firmware/README.md).
 * Lire l'accident, exporter ses trames, les envoyer au serveur, et SEULEMENT APRÈS sa réponse 201
 * acquitter : le boîtier libère alors l'emplacement, et la preuve n'est plus que sur le serveur.
 * Aucun import : testé directement (tests/blackbox-event.test.js).
 */

const PUBKEY_BYTES = 65;
const EVENT_BYTES = 156; // blackbox_event_t (blackbox_storage.h)
const FRAME_BYTES = 64;

const hex = (view, from, length) =>
  Array.from({ length }, (_, i) => view.getUint8(from + i).toString(16).padStart(2, "0")).join("");

/** Valeur lue sur 0x0105 : clé publique puis, s'il y en a un, le plus ancien accident non acquitté. */
export function parseEventInfo(view) {
  if (view.byteLength < PUBKEY_BYTES + EVENT_BYTES) return null;
  const o = PUBKEY_BYTES;
  return {
    startSeq: view.getUint32(o + 4, true),
    endSeq: view.getUint32(o + 8, true),
    impactSeq: view.getUint32(o + 12, true),
    slot: view.getUint8(o + 154),
    seedHex: hex(view, o + 16, 32),
    sigHex: hex(view, o + 81, Math.min(view.getUint8(o + 80), 72)),
  };
}

/** Rassemble les trames de l'accident ; les trames en direct, hors fenêtre, sont ignorées. */
export function frameCollector({ startSeq, endSeq, impactSeq }) {
  const frames = new Map();
  let impactTimestamp = null;
  return {
    get size() { return frames.size; },
    /** Vrai quand toutes les trames sont là. */
    add(view) {
      if (view.byteLength !== FRAME_BYTES) return false;
      const seq = view.getUint32(25, true);
      if (seq < startSeq || seq > endSeq) return false;
      frames.set(seq, hex(view, 0, FRAME_BYTES));
      if (seq === impactSeq) impactTimestamp = view.getUint32(0, true) + Math.min(view.getUint16(29, true), 999) / 1000;
      return frames.size === endSeq - startSeq + 1;
    },
    result() {
      return { payloads: [...frames.keys()].sort((a, b) => a - b).map((s) => ({ raw: frames.get(s) })), impactTimestamp };
    },
  };
}

/**
 * Envoie tous les accidents gardés, du plus ancien au plus récent.
 * @returns {Promise<"aucun"|"non-signe"|"incomplet"|"envoye">}
 * upload() lève une erreur si le serveur n'a pas répondu 201 : l'accident reste alors dans le boîtier.
 * Un accident refusé (422) est passé, sans être acquitté, pour ne pas bloquer les suivants.
 */
export async function sendCrashEvent({ hardwareId, readInfo, exportSlot, skip, upload, ack }) {
  let result = "aucun";
  let refusal = null;
  for (let i = 0; i < 6; i++) { // BLACKBOX_EVENT_SLOTS
    const event = parseEventInfo(await readInfo());
    if (!event) break;
    if (!event.sigHex) return "non-signe";
    const frames = await exportSlot(event.slot, event);
    if (!frames) return "incomplet";
    try {
      await upload({
        hardwareId,
        payloads: frames.payloads,
        merkleSeedHex: event.seedHex,
        ecdsaSignature: event.sigHex,
        isCrashReport: true,
        impactTimestamp: frames.impactTimestamp,
      });
    } catch (error) {
      if (error.status !== 422) throw error;
      refusal = error;
      await skip(event.slot);
      continue;
    }
    await ack(event.endSeq);
    result = "envoye";
  }
  if (refusal) throw refusal;
  return result;
}

import { sendCrashEvent, frameCollector } from './blackbox-event.js';

/**
 * Client Web Bluetooth de la Boîte Noire (ESP32-C3, réf. EXP-BB50-2026-REV3).
 * Les trames en direct servent à l'affichage. La preuve d'un accident est la fenêtre figée et
 * signée par le boîtier (blackbox-event.js, protocole dans hardware/firmware/README.md).
 */

class BlackBoxBLE {
  constructor() {
    this.device = null;
    this.server = null;
    this.telemetryService = null;
    this.diagnosticService = null;

    // UUID 128 bits du firmware (ble_comm.c) : 50ccXXXX-0000-4d6f-6e35-306363657431.
    // Correctif : il manquait le groupe « -0000 » (UUID de 28 chiffres, refusé par Web Bluetooth).
    this.baseUuidSuffix = "-0000-4d6f-6e35-306363657431";

    this.SVC_TELEMETRY  = this.buildUuid("0001");
    this.SVC_DIAGNOSTIC = this.buildUuid("0002");

    // Caractéristiques Télémétrie
    this.CHR_FRAME_DATA  = this.buildUuid("0102");
    this.CHR_EXPORT_CMD  = this.buildUuid("0103");
    this.CHR_ACK_SEQ     = this.buildUuid("0104"); // Acquittement d'un accident
    this.CHR_ECDSA_SIG   = this.buildUuid("0105"); // Accident figé et sa signature

    // Caractéristiques Diagnostic
    this.CHR_BATTERY      = this.buildUuid("0201");
    this.CHR_TAMPER_STATE = this.buildUuid("0202");

    this.isConnected = false;
    this.onConnectionChange = null;
    this.onTelemetryData = null;
    this.onDiagnosticUpdate = null;

    this.SHOCK_THRESHOLD_G = 3.0;
    this.frameListener = null; // collecte en cours des trames d'un accident
    this.sending = false;
    this.crashTimer = null;

    this.autoReconnectEnabled = false;
    this.reconnectTimer = null;
  }

  buildUuid(shortHex) {
    // Remplace les 4 derniers chiffres du premier bloc 50ccXXXX
    return `50cc${shortHex}${this.baseUuidSuffix}`;
  }

  async connect() {
    if (!navigator.bluetooth) {
      alert("Erreur : L'API Web Bluetooth n'est pas supportée par ce navigateur. Utilisez Chrome sur Android ou sur ordinateur.");
      return false;
    }

    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'BB50' }], // « BB50V1-A01 » (numéroté) ou « BB50-XXXX » (mode usine)
        optionalServices: [this.SVC_TELEMETRY, this.SVC_DIAGNOSTIC]
      });
      this.device.addEventListener('gattserverdisconnected', this.handleDisconnection.bind(this));

      this.server = await this.device.gatt.connect();
      this.isConnected = true;
      this.autoReconnectEnabled = true;
      if (this.onConnectionChange) this.onConnectionChange(true);

      await this.initializeServices();
      return true;
    } catch (error) {
      console.error("[BLE] Erreur de connexion :", error);
      alert("Échec de la connexion Bluetooth : " + error.message);
      this.disconnect();
      return false;
    }
  }

  async initializeServices() {
    if (!this.server) return;

    try {
      this.diagnosticService = await this.server.getPrimaryService(this.SVC_DIAGNOSTIC);
      this.telemetryService = await this.server.getPrimaryService(this.SVC_TELEMETRY);

      const frameChar = await this.telemetryService.getCharacteristic(this.CHR_FRAME_DATA);
      await frameChar.startNotifications();
      frameChar.addEventListener('characteristicvaluechanged', this.handleFrameNotification.bind(this));

      await this.readDiagnostics();
      await this.sendCrashEvent(); // un accident attend peut-être depuis le dernier trajet
    } catch (error) {
      console.error("[BLE] Erreur d'initialisation des services :", error);
    }
  }

  /** Lecture de la batterie et de l'état anti-effraction */
  async readDiagnostics() {
    if (!this.diagnosticService) return;

    try {
      const batChar = await this.diagnosticService.getCharacteristic(this.CHR_BATTERY);
      const batVal = await batChar.readValue();
      const battery_mv = batVal.byteLength >= 2 ? batVal.getUint16(0, true) : batVal.getUint8(0);

      let tamper_state = 0;
      try {
        const tamperChar = await this.diagnosticService.getCharacteristic(this.CHR_TAMPER_STATE);
        const tamperVal = await tamperChar.readValue();
        tamper_state = tamperVal.getUint8(0);
      } catch (_) {
        // Optionnel sur certains firmwares Arduino
      }

      if (this.onDiagnosticUpdate) {
        this.onDiagnosticUpdate({ battery_mv, tamper_state });
      }
    } catch (error) {
      console.error("[BLE] Erreur de lecture diagnostic :", error);
    }
  }

  /** Trame en direct de 64 octets (blackbox_frame_t, blackbox_storage.h). */
  handleFrameNotification(event) {
    const value = event.target.value;
    if (!value || value.byteLength !== 64) return;
    if (this.frameListener) this.frameListener(value);

    const frame = {
      timestamp: value.getUint32(0, true),
      lat: value.getInt32(4, true) / 1e7,
      lon: value.getInt32(8, true) / 1e7,
      speed: value.getUint16(12, true) / 10,
      gForce: value.getUint16(22, true) / 10,
      seqId: value.getUint32(25, true),
      raw: value,
    };
    // Le boîtier signe la fenêtre 30 s après le choc : on la demande un peu après
    if (frame.gForce >= this.SHOCK_THRESHOLD_G && !this.frameListener) {
      clearTimeout(this.crashTimer);
      this.crashTimer = setTimeout(() => this.sendCrashEvent(), 35000);
    }
    if (this.onTelemetryData) this.onTelemetryData(frame);
  }

  /** Acquitte un accident (end_seq, 4 octets) : à n'appeler qu'après la réponse 201 du serveur. */
  async acknowledgeEvent(endSeq) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setUint32(0, endSeq, true);
    const ack = await this.telemetryService.getCharacteristic(this.CHR_ACK_SEQ);
    await ack.writeValue(buffer);
  }

  /** Demande les trames d'un emplacement ; null si elles n'arrivent pas toutes. */
  async exportSlot(slot, event) {
    const command = await this.telemetryService.getCharacteristic(this.CHR_EXPORT_CMD);
    const collector = frameCollector(event);
    let timer;
    const frames = new Promise((resolve) => {
      const done = (result) => {
        clearTimeout(timer);
        this.frameListener = null;
        resolve(result);
      };
      const wait = (ms) => {
        clearTimeout(timer);
        timer = setTimeout(() => done(null), ms);
      };
      this.frameListener = (view) => {
        const before = collector.size;
        if (collector.add(view)) done(collector.result());
        else if (collector.size > before) wait(5000);
      };
      wait(20000); // le boîtier finit d'abord l'export précédent
    });
    await command.writeValue(new Uint8Array([0xee, slot]));
    return frames;
  }

  /** Envoie au serveur l'accident gardé par le boîtier, s'il y en a un. */
  async sendCrashEvent() {
    if (!this.telemetryService || this.sending) return;
    this.sending = true;
    try {
      const result = await sendCrashEvent({
        hardwareId: this.device.name,
        readInfo: async () => (await this.telemetryService.getCharacteristic(this.CHR_ECDSA_SIG)).readValue(),
        exportSlot: (slot, event) => this.exportSlot(slot, event),
        skip: async (slot) =>
          (await this.telemetryService.getCharacteristic(this.CHR_EXPORT_CMD)).writeValue(new Uint8Array([0xef, slot])),
        upload: (body) => {
          if (!window.sovereignClient) throw new Error("Connectez-vous à votre compte.");
          return window.sovereignClient.uploadBlackboxTelemetry(body);
        },
        ack: (endSeq) => this.acknowledgeEvent(endSeq),
      });
      if (result === "envoye") alert("Accident envoyé et scellé sur le serveur.");
      if (result === "incomplet" || result === "non-signe") {
        alert("L'accident n'a pas pu être envoyé. Il reste gardé dans le boîtier.");
      }
    } catch (error) {
      console.error("[BLE] Envoi de l'accident :", error);
      alert(`L'accident n'est pas encore envoyé (${error.message}). Il reste gardé dans le boîtier : reconnectez-le plus tard.`);
    } finally {
      this.sending = false;
    }
  }

  /** Déconnexion propre (désactive auto-reconnect). */
  disconnect() {
    this.autoReconnectEnabled = false;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.crashTimer);

    if (this.device && this.device.gatt && this.device.gatt.connected) {
      this.device.gatt.disconnect();
    }
  }

  handleDisconnection() {
    this.isConnected = false;
    this.server = null;
    this.telemetryService = null;
    if (this.onConnectionChange) this.onConnectionChange(false);

    if (this.device && this.autoReconnectEnabled) {
      this.reconnectTimer = setTimeout(() => this.reconnect(), 5000);
    } else {
      this.device = null;
    }
  }

  async reconnect() {
    if (!this.device) return;
    try {
      this.server = await this.device.gatt.connect();
      this.isConnected = true;
      if (this.onConnectionChange) this.onConnectionChange(true);
      await this.initializeServices();
    } catch (e) {
      console.error("[BLE] Échec de la reconnexion automatique :", e);
      if (this.autoReconnectEnabled) {
        this.reconnectTimer = setTimeout(() => this.reconnect(), 5000);
      }
    }
  }
}

// Instance globale
window.BlackBox = new BlackBoxBLE();

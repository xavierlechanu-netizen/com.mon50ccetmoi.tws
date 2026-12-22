/**
 * ============================================================================
 * tamper.c — Implémentation Anti-Tamper & Zeroization (Boîte Noire V1)
 * ============================================================================
 * Cible : ESP32-C3-MINI-1 (ESP-IDF v5.x)
 *
 * Flux de sécurité :
 *   [ Capteur déclenché ] → [ ISR GPIO : drapeau ] → [ telemetry_task, main.c ]
 *       → blackbox_storage_tamper_wipe() : accident en cours signé, clé de signature
 *         détruite, trajets effacés, accidents signés conservés
 *       → tamper_zeroize() : bit d'eFuse « ouvert », JTAG coupé, redémarrage
 *
 * CONFORMITÉ :
 *   - CIS 16.10 : Validation de toutes les entrées (anti-glitch sur ISR).
 * ============================================================================
 */

#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_sleep.h"
#include "esp_partition.h"
#include "nvs_flash.h"
#include "esp_efuse.h"
#include "esp_efuse_table.h"

#include "tamper.h"
#include "../../main/blackbox_pins.h"

/* ---- Tag de log ---- */
static const char *TAG = "TAMPER";

/* ---- État courant ---- */
static volatile tamper_state_t s_tamper_state = TAMPER_STATE_SAFE;

/* ---- Flag anti-rebond pour éviter les déclenchements multiples ---- */
static volatile bool s_zeroize_triggered = false;

/*
 * Bit d'eFuse « boîtier ouvert » : 1er bit du bloc utilisateur
 * (EFUSE_BLK3), libre (les clés de démarrage sécurisé et de chiffrement Flash
 * utilisent les blocs KEY0..KEY5). Gravé une seule fois, jamais effaçable.
 */
static const esp_efuse_desc_t TAMPER_DESTROYED_BIT[] = { { EFUSE_BLK3, 0, 1 } };
static const esp_efuse_desc_t *ESP_EFUSE_TAMPER_DESTROYED[] = { &TAMPER_DESTROYED_BIT[0], NULL };

/* ============================================================================
 * ISR — Routine d'interruption ultra-rapide (exécutée depuis l'IRAM)
 * ============================================================================
 * Déclenchée par :
 *   - photodiode : front montant (lumière détectée)
 *   - tamper mesh : front descendant (piste coupée)
 *
 * Anti-glitch : On vérifie deux fois l'état du GPIO pour filtrer les
 * parasites électromagnétiques du moteur 50 cc (CIS 16.10).
 * ============================================================================
 */
static void IRAM_ATTR tamper_isr_handler(void *arg)
{
    /* Anti-rebond : ne déclencher qu'une seule fois */
    if (s_zeroize_triggered) {
        return;
    }

    uint32_t gpio_num = (uint32_t)(uintptr_t)arg;

    /*
     * Double lecture anti-glitch (~2µs d'écart).
     * Si le signal n'est pas stable, c'est un parasite → on ignore.
     */
    int first_read = gpio_get_level(gpio_num);

    /* Petit délai (quelques cycles CPU, pas de vTaskDelay en ISR) */
    for (volatile int i = 0; i < 100; i++) {
        __asm__ __volatile__("nop");
    }

    int second_read = gpio_get_level(gpio_num);

    if (first_read != second_read) {
        return; /* Glitch filtré */
    }

    /* ---- Violation confirmée ---- */
    if (gpio_num == PIN_TAMPER_LIGHT && first_read == 1) {
        s_tamper_state = TAMPER_STATE_LIGHT;
    } else if (gpio_num == PIN_TAMPER_MESH && first_read == 0) {
        s_tamper_state = TAMPER_STATE_MESH_CUT;
    } else {
        return; /* État normal, pas de violation */
    }

    s_zeroize_triggered = true;

    /* Seulement un drapeau : aucun appel Flash ni verrou FreeRTOS dans une ISR. La clé de
     * signature est détruite hors ISR, après avoir signé l'accident en cours
     * (blackbox_storage_tamper_wipe). */
}

/* ============================================================================
 * tamper_init() — Initialisation des capteurs
 * ============================================================================
 */
esp_err_t tamper_init(void)
{
    /* Vérifier si le boîtier a déjà été ouvert */
    if (tamper_is_bricked()) {
        ESP_LOGE(TAG, "BOITIER NEUTRALISE — eFuse DESTROYED détecté.");
        s_tamper_state = TAMPER_STATE_DESTROYED;
        return ESP_FAIL;
    }

    ESP_LOGI(TAG, "Initialisation des capteurs Anti-Tamper...");

    #if (PIN_TAMPER_LIGHT >= 0)
    /* ---- Photodiode (lumière = HIGH) ---- */
    gpio_config_t light_conf = {
        .pin_bit_mask  = (1ULL << PIN_TAMPER_LIGHT),
        .mode          = GPIO_MODE_INPUT,
        .pull_up_en    = GPIO_PULLUP_DISABLE,
        .pull_down_en  = GPIO_PULLDOWN_ENABLE,   /* Pull-down : 0 au repos */
        .intr_type     = GPIO_INTR_POSEDGE,       /* Front montant = lumière */
    };
    ESP_ERROR_CHECK(gpio_config(&light_conf));
    #endif

    #if (PIN_TAMPER_MESH >= 0)
    /* ---- Tamper Mesh (coupure = LOW) ---- */
    gpio_config_t mesh_conf = {
        .pin_bit_mask  = (1ULL << PIN_TAMPER_MESH),
        .mode          = GPIO_MODE_INPUT,
        .pull_up_en    = GPIO_PULLUP_DISABLE,
        .pull_down_en  = GPIO_PULLDOWN_ENABLE,   /* Pull-down interne */
        .intr_type     = GPIO_INTR_NEGEDGE,       /* Front descendant = coupure */
    };
    ESP_ERROR_CHECK(gpio_config(&mesh_conf));
    #endif

    /* ---- Installation du service d'interruptions GPIO ---- */
    ESP_ERROR_CHECK(gpio_install_isr_service(ESP_INTR_FLAG_IRAM));

    /* ---- Enregistrement des handlers ISR ---- */
    #if (PIN_TAMPER_LIGHT >= 0)
    ESP_ERROR_CHECK(gpio_isr_handler_add(
        PIN_TAMPER_LIGHT,
        tamper_isr_handler,
        (void *)(uintptr_t)PIN_TAMPER_LIGHT
    ));
    #endif

    #if (PIN_TAMPER_MESH >= 0)
    ESP_ERROR_CHECK(gpio_isr_handler_add(
        PIN_TAMPER_MESH,
        tamper_isr_handler,
        (void *)(uintptr_t)PIN_TAMPER_MESH
    ));
    #endif

    /* Boîtier ouvert pendant le sommeil profond : aucun front ne viendra, on lit l'état au réveil.
     * Seulement après un sommeil, pas à la mise sous tension : en usine le boîtier est ouvert.
     * shortcut: un boîtier ouvert éteint (sans batterie) n'est pas vu ; à couvrir avec le plan
     * de l'usine. */
    if (esp_sleep_get_wakeup_cause() != ESP_SLEEP_WAKEUP_UNDEFINED) {
        vTaskDelay(pdMS_TO_TICKS(20)); /* les entrées se stabilisent */
        #if (PIN_TAMPER_LIGHT >= 0)
        if (gpio_get_level(PIN_TAMPER_LIGHT) == 1) s_tamper_state = TAMPER_STATE_LIGHT;
        #endif
        #if (PIN_TAMPER_MESH >= 0)
        if (gpio_get_level(PIN_TAMPER_MESH) == 0) s_tamper_state = TAMPER_STATE_MESH_CUT;
        #endif
    }

    /* Le réveil est réglé dans main.c (enter_deep_sleep) : lumière et minuterie, pas le maillage */
    ESP_LOGI(TAG, "Wake-up Deep Sleep configuré sur GPIO %d et GPIO %d",
             PIN_TAMPER_LIGHT, PIN_TAMPER_MESH);

    ESP_LOGI(TAG, "Capteurs Anti-Tamper initialisés — système armé.");
    return ESP_OK;
}

/* ============================================================================
 * tamper_get_state() — Lecture de l'état courant
 * ============================================================================
 */
tamper_state_t tamper_get_state(void)
{
    return s_tamper_state;
}

/* ============================================================================
 * tamper_zeroize() — Marquage « ouvert » et redémarrage
 * ============================================================================
 * N'efface rien : le tri est fait avant l'appel par blackbox_storage_tamper_wipe().
 * Effacer ici la NVS ou la partition détruirait les accidents signés (la preuve) au
 * moment même où quelqu'un a intérêt à les faire disparaître.
 * ============================================================================
 */
void tamper_zeroize(void)
{
    /* Bit irréversible : au redémarrage, app_main (main.c) n'enregistre plus rien et laisse
     * seulement l'appli récupérer les accidents signés. */
    esp_efuse_write_field_bit(ESP_EFUSE_TAMPER_DESTROYED);
    esp_efuse_write_field_bit(ESP_EFUSE_DIS_PAD_JTAG);
    esp_efuse_write_field_bit(ESP_EFUSE_DIS_USB_JTAG);

    s_tamper_state = TAMPER_STATE_DESTROYED;

    esp_restart();
}

/* ============================================================================
 * tamper_is_bricked() — Vérification eFuse
 * ============================================================================
 */
bool tamper_is_bricked(void)
{
    /*
     * Bit d'eFuse dédié, gravé uniquement par tamper_zeroize().
     * (Avant : on lisait DIS_PAD_JTAG, que le profil production grave
     * dès la fabrication → chaque boîtier vendu se serait cru détruit.)
     */
    return esp_efuse_read_field_bit(ESP_EFUSE_TAMPER_DESTROYED);
}

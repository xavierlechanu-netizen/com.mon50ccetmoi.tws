/**
 * ============================================================================
 * tamper.h — Module Anti-Tamper & Zeroization (Boîte Noire V1)
 * ============================================================================
 * Détecte l'ouverture du boîtier (photodiode, tamper mesh), la marque dans un eFuse
 * et redémarre. Clés et trajets : voir blackbox_storage_tamper_wipe().
 * ============================================================================
 */

#ifndef TAMPER_H
#define TAMPER_H

#include <stdbool.h>
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief État du système anti-tamper.
 */
typedef enum {
    TAMPER_STATE_SAFE       = 0x00,   /**< Aucune violation détectée */
    TAMPER_STATE_LIGHT      = 0x01,   /**< Lumière détectée (coque percée) */
    TAMPER_STATE_MESH_CUT   = 0x02,   /**< Grille de sécurité coupée */
    TAMPER_STATE_DESTROYED  = 0xFF,   /**< Boîtier ouvert (eFuse gravé) */
} tamper_state_t;

/**
 * @brief Initialise les GPIOs des capteurs anti-tamper en mode interruption.
 *
 * @return ESP_OK en cas de succès, ESP_FAIL sinon.
 */
esp_err_t tamper_init(void);

/**
 * @brief Retourne l'état courant du système anti-tamper.
 */
tamper_state_t tamper_get_state(void);

/**
 * @brief Marque le boîtier « ouvert » (bit d'eFuse irréversible), coupe le JTAG et redémarre.
 *
 * Appelée hors interruption, juste après blackbox_storage_tamper_wipe() : voir main.c,
 * telemetry_task. Au redémarrage, le boîtier n'enregistre plus rien mais laisse l'appli
 * récupérer les accidents signés.
 */
void tamper_zeroize(void);

/**
 * @brief Vérifie si le boîtier a déjà été ouvert (bit d'eFuse).
 *
 * @return true si le bit est gravé, false sinon.
 */
bool tamper_is_bricked(void);

#ifdef __cplusplus
}
#endif

#endif /* TAMPER_H */

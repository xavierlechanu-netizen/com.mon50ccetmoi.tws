#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include "esp_log.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/i2c.h"
#include "imu.h"
#include "imu_convert.h"
#include "../../main/blackbox_pins.h"

static const char *TAG = "IMU";

#define I2C_MASTER_SCL_IO           PIN_IMU_SCL
#define I2C_MASTER_SDA_IO           PIN_IMU_SDA
#define I2C_MASTER_NUM              I2C_NUM_0
#define I2C_MASTER_FREQ_HZ          400000
#define LSM6DSOX_WHO_AM_I           0x0F
#define LSM6DSOX_ID                 0x6C
#define LSM6DSOX_CTRL1_XL           0x10
#define LSM6DSOX_CTRL2_G            0x11
#define LSM6DSOX_CTRL3_C            0x12
#define LSM6DSOX_OUTX_L_G           0x22

static bool imu_ready = false;
static uint8_t s_addr = 0x6A;   /* 0x6B si la broche SA0 est au 3,3 V */

/* Lecture la plus forte depuis la dernière trame : un choc dure souvent moins que les 100 ms
 * entre deux trames et passait entre deux lectures.
 * shortcut: lecture à chaque tic (10 ms) ; la FIFO du capteur si un pic est encore manqué. */
static imu_data_t s_peak;
static bool s_peak_set;
static portMUX_TYPE s_peak_mux = portMUX_INITIALIZER_UNLOCKED;

static void imu_sample_task(void *arg)
{
    (void)arg;
    for (;;) {
        imu_data_t d;
        imu_read_data(&d);
        portENTER_CRITICAL(&s_peak_mux);
        if (!s_peak_set || d.accel_g > s_peak.accel_g) {
            s_peak = d;
            s_peak_set = true;
        }
        portEXIT_CRITICAL(&s_peak_mux);
        vTaskDelay(1);
    }
}

void imu_take_peak(imu_data_t *out_data)
{
    if (!out_data) {
        return;
    }
    portENTER_CRITICAL(&s_peak_mux);
    const bool have = s_peak_set;
    if (have) {
        *out_data = s_peak;
        s_peak_set = false;
    }
    portEXIT_CRITICAL(&s_peak_mux);
    if (!have) {
        imu_read_data(out_data);
    }
}

static esp_err_t imu_write_reg(uint8_t reg_addr, uint8_t val)
{
    i2c_cmd_handle_t cmd = i2c_cmd_link_create();
    i2c_master_start(cmd);
    i2c_master_write_byte(cmd, (s_addr << 1) | I2C_MASTER_WRITE, true);
    i2c_master_write_byte(cmd, reg_addr, true);
    i2c_master_write_byte(cmd, val, true);
    i2c_master_stop(cmd);
    esp_err_t ret = i2c_master_cmd_begin(I2C_MASTER_NUM, cmd, pdMS_TO_TICKS(100));
    i2c_cmd_link_delete(cmd);
    return ret;
}

static esp_err_t imu_read_regs(uint8_t reg_addr, uint8_t *data, size_t len)
{
    i2c_cmd_handle_t cmd = i2c_cmd_link_create();
    i2c_master_start(cmd);
    i2c_master_write_byte(cmd, (s_addr << 1) | I2C_MASTER_WRITE, true);
    i2c_master_write_byte(cmd, reg_addr, true);
    i2c_master_start(cmd);
    i2c_master_write_byte(cmd, (s_addr << 1) | I2C_MASTER_READ, true);
    if (len > 1) {
        i2c_master_read(cmd, data, len - 1, I2C_MASTER_ACK);
    }
    i2c_master_read_byte(cmd, data + len - 1, I2C_MASTER_NACK);
    i2c_master_stop(cmd);
    esp_err_t ret = i2c_master_cmd_begin(I2C_MASTER_NUM, cmd, pdMS_TO_TICKS(100));
    i2c_cmd_link_delete(cmd);
    return ret;
}

void imu_init(void)
{
    if (I2C_MASTER_SDA_IO < 0 || I2C_MASTER_SCL_IO < 0) {
        ESP_LOGW(TAG, "Broches I2C IMU non assignées (mode simulation 1G actif).");
        imu_ready = false;
        return;
    }

    ESP_LOGI(TAG, "Initialisation du bus I2C pour l'IMU LSM6DSOX...");

    i2c_config_t conf = {
        .mode = I2C_MODE_MASTER,
        .sda_io_num = I2C_MASTER_SDA_IO,
        .scl_io_num = I2C_MASTER_SCL_IO,
        .sda_pullup_en = GPIO_PULLUP_ENABLE,
        .scl_pullup_en = GPIO_PULLUP_ENABLE,
        .master = {
            .clk_speed = I2C_MASTER_FREQ_HZ,
        },
        .clk_flags = 0,
    };

    esp_err_t ret = i2c_param_config(I2C_MASTER_NUM, &conf);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Erreur i2c_param_config");
        return;
    }

    ret = i2c_driver_install(I2C_MASTER_NUM, conf.mode, 0, 0, 0);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Erreur i2c_driver_install");
        return;
    }

    uint8_t id = 0;
    ret = imu_read_regs(LSM6DSOX_WHO_AM_I, &id, 1);
    if (ret != ESP_OK || id != LSM6DSOX_ID) {
        s_addr = 0x6B;
        ret = imu_read_regs(LSM6DSOX_WHO_AM_I, &id, 1);
    }
    if (ret == ESP_OK && id != LSM6DSOX_ID) {
        ret = ESP_FAIL;
    }
    /* BDU (pas de valeur à moitié mise à jour) + adresses auto-incrémentées */
    if (ret == ESP_OK) {
        ret = imu_write_reg(LSM6DSOX_CTRL3_C, 0x44);
    }
    /* Accéléromètre 104 Hz, ±16 g */
    if (ret == ESP_OK) {
        ret = imu_write_reg(LSM6DSOX_CTRL1_XL, 0x44);
    }
    /* Gyroscope 104 Hz, ±2000 °/s */
    if (ret == ESP_OK) {
        ret = imu_write_reg(LSM6DSOX_CTRL2_G, 0x4C);
    }

    if (ret == ESP_OK) {
        ESP_LOGI(TAG, "IMU LSM6DSOX initialisé (±16 g, ±2000 °/s).");
        imu_ready = true;
        xTaskCreate(imu_sample_task, "imu", 2048, NULL, 6, NULL);
    } else {
        ESP_LOGW(TAG, "IMU LSM6DSOX non détecté sur le bus I2C (mode simulation activé).");
    }
}

void imu_read_data(imu_data_t *out_data)
{
    if (!out_data) {
        return;
    }

    uint8_t raw[12];
    if (imu_ready && imu_read_regs(LSM6DSOX_OUTX_L_G, raw, sizeof(raw)) == ESP_OK) {
        lsm6dsox_convert(raw, out_data);
        return;
    }

    *out_data = (imu_data_t){ .accel_g = 1.0f, .accel_z_mg = 1000 };
}

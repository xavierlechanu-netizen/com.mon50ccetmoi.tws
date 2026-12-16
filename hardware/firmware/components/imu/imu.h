#ifndef IMU_H
#define IMU_H

#include <stdint.h>

/**
 * Structure contenant les données calculées de la centrale inertielle ST LSM6DSOX
 * (accéléromètre ±16 g, gyroscope ±2000 °/s)
 */
typedef struct {
    float accel_g;          /* Accélération totale 3D en G (ex: 1.0 = repos) */
    float lean_angle;       /* Angle d'inclinaison Roll en degrés (0 = droit, 90 = couché) */
    int16_t accel_x_mg;     /* Accélération longitudinale X en milli-G */
    int16_t accel_y_mg;     /* Accélération latérale Y en milli-G */
    int16_t accel_z_mg;     /* Accélération verticale Z en milli-G */
    int16_t gyro_x_dps10;   /* Vitesse de rotation autour de X, en dixièmes de °/s */
    int16_t gyro_y_dps10;
    int16_t gyro_z_dps10;
} imu_data_t;

/**
 * Initialise le bus I2C et le capteur IMU (LSM6DSOX)
 */
void imu_init(void);

/**
 * Lit les données brutes, calcule les G 3D et l'inclinaison, puis les stocke dans `out_data`
 * @param out_data Pointeur vers la structure à remplir
 */
void imu_read_data(imu_data_t *out_data);

/**
 * La lecture au choc le plus fort depuis le dernier appel (le capteur est lu en continu).
 */
void imu_take_peak(imu_data_t *out_data);

#endif /* IMU_H */

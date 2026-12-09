/* Conversion des registres du ST LSM6DSOX (fiche DS12814), sans ESP-IDF : testable sur PC. */
#ifndef IMU_CONVERT_H
#define IMU_CONVERT_H

#include <math.h>
#include "imu.h"

#define LSM6DSOX_ACCEL_MG_PAR_LSB   0.488f   /* pleine échelle ±16 g */
#define LSM6DSOX_GYRO_DPS10_PAR_LSB 0.7f     /* ±2000 °/s : 70 mdps, rendu en dixièmes de °/s */

static inline int16_t lsm6dsox_mot(const uint8_t *p)
{
    return (int16_t)((p[1] << 8) | p[0]);
}

/* raw = 12 octets lus à partir de OUTX_L_G (0x22) : gyroscope X,Y,Z puis accéléromètre X,Y,Z */
static inline void lsm6dsox_convert(const uint8_t raw[12], imu_data_t *out)
{
    out->gyro_x_dps10 = (int16_t)lroundf(lsm6dsox_mot(raw + 0) * LSM6DSOX_GYRO_DPS10_PAR_LSB);
    out->gyro_y_dps10 = (int16_t)lroundf(lsm6dsox_mot(raw + 2) * LSM6DSOX_GYRO_DPS10_PAR_LSB);
    out->gyro_z_dps10 = (int16_t)lroundf(lsm6dsox_mot(raw + 4) * LSM6DSOX_GYRO_DPS10_PAR_LSB);

    float x = lsm6dsox_mot(raw + 6) * LSM6DSOX_ACCEL_MG_PAR_LSB;
    float y = lsm6dsox_mot(raw + 8) * LSM6DSOX_ACCEL_MG_PAR_LSB;
    float z = lsm6dsox_mot(raw + 10) * LSM6DSOX_ACCEL_MG_PAR_LSB;
    out->accel_x_mg = (int16_t)x;
    out->accel_y_mg = (int16_t)y;
    out->accel_z_mg = (int16_t)z;
    out->accel_g = sqrtf(x * x + y * y + z * z) / 1000.0f;
    out->lean_angle = fabsf(atan2f(y, sqrtf(x * x + z * z)) * 57.2957795f);
}

#endif /* IMU_CONVERT_H */

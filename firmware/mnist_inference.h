#pragma once

#include <stdint.h>

// pixels: 18 rows x 16 columns, row-major, each value 0..255.
// scores may be null. Returns a digit from 0 to 9.
int classify_mnist_16x18(const uint8_t pixels[288], int32_t scores[10] = nullptr);


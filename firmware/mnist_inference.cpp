#include "mnist_inference.h"

#include "model_data.h"

int classify_mnist_16x18(const uint8_t pixels[288], int32_t scores[10]) {
    using namespace mnist_model;
    uint8_t hidden[kHiddenSize];
    for (int h = 0; h < kHiddenSize; ++h) {
        int32_t accumulator = kBias1[h];
        for (int i = 0; i < kInputSize; ++i) {
            accumulator += static_cast<int32_t>(pixels[i]) * kWeights1[i * kHiddenSize + h];
        }
        if (accumulator <= 0) {
            hidden[h] = 0;
        } else {
            int32_t scaled = (accumulator * kHiddenNumerator + kHiddenDenominator / 2) /
                             kHiddenDenominator;
            hidden[h] = static_cast<uint8_t>(scaled > 255 ? 255 : scaled);
        }
    }

    int best_class = 0;
    int32_t best_score = INT32_MIN;
    for (int digit = 0; digit < kClassCount; ++digit) {
        int32_t score = kBias2[digit];
        for (int h = 0; h < kHiddenSize; ++h) {
            score += static_cast<int32_t>(hidden[h]) * kWeights2[h * kClassCount + digit];
        }
        if (scores != nullptr) {
            scores[digit] = score;
        }
        if (score > best_score) {
            best_score = score;
            best_class = digit;
        }
    }
    return best_class;
}

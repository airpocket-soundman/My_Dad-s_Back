#!/usr/bin/env python3
"""Train and export the higher-capacity PC-side 16x18 MNIST model."""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np

from train_mnist_16x18 import ARTIFACT_DIR, INPUT_SIZE, build_dataset, softmax_cross_entropy


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "webui" / "public" / "models" / "mnist-high-accuracy.bin"
H1, H2, CLASSES = 256, 128, 10


def predict(images: np.ndarray, params: list[np.ndarray], batch_size: int = 1000) -> np.ndarray:
    w1, b1, w2, b2, w3, b3 = params
    result = []
    for start in range(0, images.shape[0], batch_size):
        x = images[start : start + batch_size].reshape(-1, INPUT_SIZE).astype(np.float32) / 255.0
        h1 = np.maximum(x @ w1 + b1, 0)
        h2 = np.maximum(h1 @ w2 + b2, 0)
        result.append(np.argmax(h2 @ w3 + b3, axis=1))
    return np.concatenate(result)


def main() -> None:
    train_images, train_labels, test_images, test_labels = build_dataset()
    rng = np.random.default_rng(20260819)
    order = rng.permutation(train_images.shape[0])
    validation, training = order[:5000], order[5000:]
    params = [
        (rng.standard_normal((INPUT_SIZE, H1)) * np.sqrt(2 / INPUT_SIZE)).astype(np.float32),
        np.zeros(H1, np.float32),
        (rng.standard_normal((H1, H2)) * np.sqrt(2 / H1)).astype(np.float32),
        np.zeros(H2, np.float32),
        (rng.standard_normal((H2, CLASSES)) * np.sqrt(2 / H2)).astype(np.float32),
        np.zeros(CLASSES, np.float32),
    ]
    m = [np.zeros_like(value) for value in params]
    v = [np.zeros_like(value) for value in params]
    best = [value.copy() for value in params]
    best_accuracy = 0.0
    step = 0
    started = time.perf_counter()
    for epoch in range(1, 31):
        shuffled = rng.permutation(training)
        for offset in range(0, training.size, 128):
            indices = shuffled[offset : offset + 128]
            x = train_images[indices].reshape(-1, INPUT_SIZE).astype(np.float32) / 255.0
            labels = train_labels[indices]
            w1, b1, w2, b2, w3, b3 = params
            z1 = x @ w1 + b1
            h1 = np.maximum(z1, 0)
            z2 = h1 @ w2 + b2
            h2 = np.maximum(z2, 0)
            _, d3 = softmax_cross_entropy(h2 @ w3 + b3, labels)
            gradients = [None] * 6
            gradients[4], gradients[5] = h2.T @ d3, d3.sum(axis=0)
            d2 = d3 @ w3.T
            d2[z2 <= 0] = 0
            gradients[2], gradients[3] = h1.T @ d2, d2.sum(axis=0)
            d1 = d2 @ w2.T
            d1[z1 <= 0] = 0
            gradients[0], gradients[1] = x.T @ d1, d1.sum(axis=0)
            step += 1
            for p, grad, first, second in zip(params, gradients, m, v, strict=True):
                first *= .9; first += .1 * grad
                second *= .999; second += .001 * grad * grad
                p -= .0012 * (first / (1 - .9**step)) / (np.sqrt(second / (1 - .999**step)) + 1e-8)
        accuracy = float(np.mean(predict(train_images[validation], params) == train_labels[validation]))
        print(f"epoch {epoch:02d}: validation={accuracy:.4%}", flush=True)
        if accuracy > best_accuracy:
            best_accuracy = accuracy
            best = [value.copy() for value in params]
        elif epoch >= 16 and accuracy < best_accuracy - .001:
            break
    test_accuracy = float(np.mean(predict(test_images, best) == test_labels))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_bytes(b"".join(np.asarray(value, dtype="<f4").tobytes() for value in best))
    report = {
        "model": f"{INPUT_SIZE}-{H1}-{H2}-{CLASSES} MLP, ReLU",
        "validation_accuracy": best_accuracy,
        "test_accuracy": test_accuracy,
        "bytes": OUTPUT.stat().st_size,
        "training_seconds": time.perf_counter() - started,
    }
    (ARTIFACT_DIR / "evaluation_high_accuracy.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()

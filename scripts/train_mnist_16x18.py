#!/usr/bin/env python3
"""Build a 16x18 MNIST dataset, train a tiny MLP, and export int8 firmware data."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import struct
import time
import urllib.request
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw"
ARTIFACT_DIR = ROOT / "artifacts"
FIRMWARE_DIR = ROOT / "firmware" / "makecode"

MNIST_FILES = {
    "train-images-idx3-ubyte.gz": "f68b3c2dcbeaaa9fbdd348bbdeb94873",
    "train-labels-idx1-ubyte.gz": "d53e105ee54ea40749a09fcbcd1e9432",
    "t10k-images-idx3-ubyte.gz": "9fb629c4189551a2d022fa330f9573f3",
    "t10k-labels-idx1-ubyte.gz": "ec29112dd5afa0611ce80d1b7f02629c",
}
MNIST_BASE_URL = "https://ossci-datasets.s3.amazonaws.com/mnist/"

WIDTH = 16
HEIGHT = 18
INPUT_SIZE = WIDTH * HEIGHT
CLASSES = 10


def md5(path: Path) -> str:
    digest = hashlib.md5()  # noqa: S324 - required to verify the published MNIST files
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_mnist() -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for name, expected_md5 in MNIST_FILES.items():
        destination = RAW_DIR / name
        if destination.exists() and md5(destination) == expected_md5:
            continue
        print(f"Downloading {name} ...", flush=True)
        urllib.request.urlretrieve(MNIST_BASE_URL + name, destination)
        actual_md5 = md5(destination)
        if actual_md5 != expected_md5:
            destination.unlink(missing_ok=True)
            raise RuntimeError(f"Checksum mismatch for {name}: {actual_md5}")


def read_idx_images(path: Path) -> np.ndarray:
    with gzip.open(path, "rb") as handle:
        magic, count, rows, cols = struct.unpack(">IIII", handle.read(16))
        if magic != 2051:
            raise ValueError(f"Unexpected image magic {magic} in {path}")
        data = np.frombuffer(handle.read(), dtype=np.uint8)
    return data.reshape(count, rows, cols)


def read_idx_labels(path: Path) -> np.ndarray:
    with gzip.open(path, "rb") as handle:
        magic, count = struct.unpack(">II", handle.read(8))
        if magic != 2049:
            raise ValueError(f"Unexpected label magic {magic} in {path}")
        data = np.frombuffer(handle.read(), dtype=np.uint8)
    if data.size != count:
        raise ValueError(f"Expected {count} labels in {path}, found {data.size}")
    return data.copy()


def resize_bilinear(images: np.ndarray, out_h: int = HEIGHT, out_w: int = WIDTH) -> np.ndarray:
    """Resize N grayscale images with half-pixel aligned bilinear interpolation."""
    _, in_h, in_w = images.shape
    ys = (np.arange(out_h, dtype=np.float32) + 0.5) * in_h / out_h - 0.5
    xs = (np.arange(out_w, dtype=np.float32) + 0.5) * in_w / out_w - 0.5
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    wy = ys - y0
    wx = xs - x0
    y0 = np.clip(y0, 0, in_h - 1)
    x0 = np.clip(x0, 0, in_w - 1)
    y1 = np.clip(y0 + 1, 0, in_h - 1)
    x1 = np.clip(x0 + 1, 0, in_w - 1)

    result = np.empty((images.shape[0], out_h, out_w), dtype=np.uint8)
    source = images.astype(np.float32, copy=False)
    for oy in range(out_h):
        top = source[:, y0[oy], x0] * (1.0 - wx) + source[:, y0[oy], x1] * wx
        bottom = source[:, y1[oy], x0] * (1.0 - wx) + source[:, y1[oy], x1] * wx
        row = top * (1.0 - wy[oy]) + bottom * wy[oy]
        result[:, oy, :] = np.rint(row).clip(0, 255).astype(np.uint8)
    return result


def build_dataset() -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    dataset_path = ARTIFACT_DIR / "mnist_16x18.npz"
    if dataset_path.exists():
        with np.load(dataset_path) as data:
            return data["train_images"], data["train_labels"], data["test_images"], data["test_labels"]

    download_mnist()
    train_images = read_idx_images(RAW_DIR / "train-images-idx3-ubyte.gz")
    train_labels = read_idx_labels(RAW_DIR / "train-labels-idx1-ubyte.gz")
    test_images = read_idx_images(RAW_DIR / "t10k-images-idx3-ubyte.gz")
    test_labels = read_idx_labels(RAW_DIR / "t10k-labels-idx1-ubyte.gz")
    print("Resizing MNIST from 28x28 to 16x18 ...", flush=True)
    train_small = resize_bilinear(train_images)
    test_small = resize_bilinear(test_images)
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        dataset_path,
        train_images=train_small,
        train_labels=train_labels,
        test_images=test_small,
        test_labels=test_labels,
    )
    return train_small, train_labels, test_small, test_labels


def softmax_cross_entropy(logits: np.ndarray, labels: np.ndarray) -> tuple[float, np.ndarray]:
    shifted = logits - logits.max(axis=1, keepdims=True)
    probabilities = np.exp(shifted)
    probabilities /= probabilities.sum(axis=1, keepdims=True)
    loss = -np.log(probabilities[np.arange(labels.size), labels] + 1e-12).mean()
    probabilities[np.arange(labels.size), labels] -= 1.0
    probabilities /= labels.size
    return float(loss), probabilities


def predict_float(images: np.ndarray, model: dict[str, np.ndarray], batch_size: int = 1000) -> np.ndarray:
    predictions = []
    for start in range(0, images.shape[0], batch_size):
        x = images[start : start + batch_size].reshape(-1, INPUT_SIZE).astype(np.float32) / 255.0
        hidden = np.maximum(x @ model["w1"] + model["b1"], 0.0)
        predictions.append(np.argmax(hidden @ model["w2"] + model["b2"], axis=1))
    return np.concatenate(predictions).astype(np.uint8)


def train_model(
    images: np.ndarray,
    labels: np.ndarray,
    hidden_size: int,
    epochs: int,
    seed: int,
) -> tuple[dict[str, np.ndarray], dict[str, list[float]]]:
    rng = np.random.default_rng(seed)
    order = rng.permutation(images.shape[0])
    val_indices = order[:5000]
    train_indices = order[5000:]

    w1 = (rng.standard_normal((INPUT_SIZE, hidden_size)) * np.sqrt(2.0 / INPUT_SIZE)).astype(np.float32)
    b1 = np.zeros(hidden_size, dtype=np.float32)
    w2 = (rng.standard_normal((hidden_size, CLASSES)) * np.sqrt(2.0 / hidden_size)).astype(np.float32)
    b2 = np.zeros(CLASSES, dtype=np.float32)
    params = [w1, b1, w2, b2]
    first_moments = [np.zeros_like(p) for p in params]
    second_moments = [np.zeros_like(p) for p in params]

    batch_size = 128
    learning_rate = 1.5e-3
    beta1, beta2 = 0.9, 0.999
    adam_step = 0
    history: dict[str, list[float]] = {"loss": [], "validation_accuracy": []}
    best_accuracy = -1.0
    best_model: dict[str, np.ndarray] | None = None
    stale_epochs = 0

    for epoch in range(1, epochs + 1):
        started = time.perf_counter()
        shuffled = rng.permutation(train_indices)
        loss_sum = 0.0
        batches = 0
        for start in range(0, shuffled.size, batch_size):
            indices = shuffled[start : start + batch_size]
            x = images[indices].reshape(-1, INPUT_SIZE).astype(np.float32) / 255.0
            y = labels[indices]
            z1 = x @ w1 + b1
            hidden = np.maximum(z1, 0.0)
            logits = hidden @ w2 + b2
            loss, dlogits = softmax_cross_entropy(logits, y)
            dw2 = hidden.T @ dlogits
            db2 = dlogits.sum(axis=0)
            dhidden = dlogits @ w2.T
            dhidden[z1 <= 0.0] = 0.0
            dw1 = x.T @ dhidden
            db1 = dhidden.sum(axis=0)
            gradients = [dw1, db1, dw2, db2]

            adam_step += 1
            correction1 = 1.0 - beta1**adam_step
            correction2 = 1.0 - beta2**adam_step
            for parameter, gradient, moment1, moment2 in zip(
                params, gradients, first_moments, second_moments, strict=True
            ):
                moment1 *= beta1
                moment1 += (1.0 - beta1) * gradient
                moment2 *= beta2
                moment2 += (1.0 - beta2) * gradient * gradient
                parameter -= learning_rate * (moment1 / correction1) / (
                    np.sqrt(moment2 / correction2) + 1e-8
                )
            loss_sum += loss
            batches += 1

        current_model = {"w1": w1, "b1": b1, "w2": w2, "b2": b2}
        val_predictions = predict_float(images[val_indices], current_model)
        val_accuracy = float(np.mean(val_predictions == labels[val_indices]))
        mean_loss = loss_sum / batches
        history["loss"].append(mean_loss)
        history["validation_accuracy"].append(val_accuracy)
        elapsed = time.perf_counter() - started
        print(
            f"epoch {epoch:02d}: loss={mean_loss:.4f}, val_accuracy={val_accuracy:.4%}, {elapsed:.1f}s",
            flush=True,
        )
        if val_accuracy > best_accuracy:
            best_accuracy = val_accuracy
            best_model = {name: value.copy() for name, value in current_model.items()}
            stale_epochs = 0
        else:
            stale_epochs += 1
            if stale_epochs >= 4:
                print("Early stopping.", flush=True)
                break
    assert best_model is not None
    return best_model, history


def quantize_model(
    model: dict[str, np.ndarray], calibration_images: np.ndarray
) -> dict[str, np.ndarray | float | int]:
    input_scale = 1.0 / 255.0
    w1_scale = float(np.max(np.abs(model["w1"])) / 127.0)
    q_w1 = np.clip(np.rint(model["w1"] / w1_scale), -127, 127).astype(np.int8)
    q_b1 = np.rint(model["b1"] / (input_scale * w1_scale)).astype(np.int32)

    calibration_x = calibration_images.reshape(-1, INPUT_SIZE).astype(np.float32) / 255.0
    calibration_hidden = np.maximum(calibration_x @ model["w1"] + model["b1"], 0.0)
    activation_max = float(np.percentile(calibration_hidden, 99.99))
    hidden_scale = activation_max / 255.0

    w2_scale = float(np.max(np.abs(model["w2"])) / 127.0)
    q_w2 = np.clip(np.rint(model["w2"] / w2_scale), -127, 127).astype(np.int8)
    q_b2 = np.rint(model["b2"] / (hidden_scale * w2_scale)).astype(np.int32)

    hidden_ratio = input_scale * w1_scale / hidden_scale
    max_accumulator = int(
        max(
            np.max(q_b1.astype(np.int64) + 255 * np.maximum(q_w1, 0).astype(np.int64).sum(axis=0)),
            1,
        )
    )
    numerator = min(127, (2**31 - 1) // max_accumulator)
    denominator = int(round(numerator / hidden_ratio))
    return {
        "w1": q_w1,
        "b1": q_b1,
        "w2": q_w2,
        "b2": q_b2,
        "hidden_numerator": numerator,
        "hidden_denominator": denominator,
        "hidden_size": model["b1"].size,
        "input_scale": input_scale,
        "w1_scale": w1_scale,
        "hidden_scale": hidden_scale,
        "w2_scale": w2_scale,
    }


def predict_quantized(
    images: np.ndarray, quantized: dict[str, np.ndarray | float | int], batch_size: int = 1000
) -> np.ndarray:
    predictions = []
    q_w1 = np.asarray(quantized["w1"], dtype=np.int32)
    q_b1 = np.asarray(quantized["b1"], dtype=np.int32)
    q_w2 = np.asarray(quantized["w2"], dtype=np.int32)
    q_b2 = np.asarray(quantized["b2"], dtype=np.int32)
    numerator = int(quantized["hidden_numerator"])
    denominator = int(quantized["hidden_denominator"])
    rounding = denominator // 2
    for start in range(0, images.shape[0], batch_size):
        x = images[start : start + batch_size].reshape(-1, INPUT_SIZE).astype(np.int32)
        accumulator = x @ q_w1 + q_b1
        q_hidden = (
            np.maximum(accumulator, 0).astype(np.int64) * numerator + rounding
        ) // denominator
        q_hidden = np.clip(q_hidden, 0, 255).astype(np.int32)
        scores = q_hidden @ q_w2 + q_b2
        predictions.append(np.argmax(scores, axis=1))
    return np.concatenate(predictions).astype(np.uint8)


def confusion_matrix(labels: np.ndarray, predictions: np.ndarray) -> np.ndarray:
    matrix = np.zeros((CLASSES, CLASSES), dtype=np.int32)
    np.add.at(matrix, (labels, predictions), 1)
    return matrix


def format_cpp_array(name: str, values: np.ndarray, c_type: str, columns: int = 16) -> str:
    flat = values.reshape(-1)
    rows = []
    for start in range(0, flat.size, columns):
        rows.append("    " + ", ".join(str(int(v)) for v in flat[start : start + columns]))
    return f"static const {c_type} {name}[{flat.size}] = {{\n" + ",\n".join(rows) + "\n};\n"


def export_cpp_header(quantized: dict[str, np.ndarray | float | int]) -> None:
    output = ROOT / "firmware" / "model_data.h"
    output.parent.mkdir(parents=True, exist_ok=True)
    parts = [
        "#pragma once\n#include <stdint.h>\n\nnamespace mnist_model {\n",
        f"constexpr int kWidth = {WIDTH};\n",
        f"constexpr int kHeight = {HEIGHT};\n",
        f"constexpr int kInputSize = {INPUT_SIZE};\n",
        f"constexpr int kHiddenSize = {int(quantized['hidden_size'])};\n",
        f"constexpr int kClassCount = {CLASSES};\n",
        f"constexpr int32_t kHiddenNumerator = {int(quantized['hidden_numerator'])};\n",
        f"constexpr int32_t kHiddenDenominator = {int(quantized['hidden_denominator'])};\n\n",
        format_cpp_array("kWeights1", np.asarray(quantized["w1"]), "int8_t"),
        format_cpp_array("kBias1", np.asarray(quantized["b1"]), "int32_t", 8),
        format_cpp_array("kWeights2", np.asarray(quantized["w2"]), "int8_t"),
        format_cpp_array("kBias2", np.asarray(quantized["b2"]), "int32_t", 10),
        "}  // namespace mnist_model\n",
    ]
    output.write_text("".join(parts), encoding="utf-8")


def to_hex_bytes(values: np.ndarray) -> str:
    return np.ascontiguousarray(values).view(np.uint8).tobytes().hex()


def export_makecode_model(
    quantized: dict[str, np.ndarray | float | int],
    sample: np.ndarray,
    sample_label: int,
    output: Path | None = None,
    generator_name: str = "scripts/train_mnist_16x18.py",
) -> None:
    if output is None:
        output = FIRMWARE_DIR / "model.ts"
    output.parent.mkdir(parents=True, exist_ok=True)
    w1_hex = to_hex_bytes(np.asarray(quantized["w1"], dtype=np.int8))
    w2_hex = to_hex_bytes(np.asarray(quantized["w2"], dtype=np.int8))
    sample_hex = to_hex_bytes(sample.reshape(-1).astype(np.uint8))
    b1 = ", ".join(str(int(v)) for v in np.asarray(quantized["b1"]).reshape(-1))
    b2 = ", ".join(str(int(v)) for v in np.asarray(quantized["b2"]).reshape(-1))
    source = f'''// Auto-generated by {generator_name}. Do not edit manually.
namespace Mnist16x18 {{
    export const WIDTH = {WIDTH}
    export const HEIGHT = {HEIGHT}
    const INPUTS = {INPUT_SIZE}
    const HIDDEN = {int(quantized["hidden_size"])}
    const W1 = hex`{w1_hex}`
    const B1 = [{b1}]
    const W2 = hex`{w2_hex}`
    const B2 = [{b2}]
    const HIDDEN_NUMERATOR = {int(quantized["hidden_numerator"])}
    const HIDDEN_DENOMINATOR = {int(quantized["hidden_denominator"])}

    // pixels must contain 18 rows x 16 columns in row-major order, values 0..255.
    export function probabilities(pixels: Buffer): Buffer {{
        if (pixels.length != INPUTS) return pins.createBuffer(0)
        const hidden = pins.createBuffer(HIDDEN)
        for (let h = 0; h < HIDDEN; h++) {{
            let accumulator = B1[h]
            for (let i = 0; i < INPUTS; i++) {{
                let weight = W1[i * HIDDEN + h]
                if (weight >= 128) weight -= 256
                accumulator += pixels[i] * weight
            }}
            if (accumulator > 0) {{
                hidden[h] = Math.min(255, Math.idiv(accumulator * HIDDEN_NUMERATOR + HIDDEN_DENOMINATOR / 2, HIDDEN_DENOMINATOR))
            }} else {{
                hidden[h] = 0
            }}
        }}
        let bestClass = 0
        let bestScore = -2147483647
        for (let digit = 0; digit < 10; digit++) {{
            let score = B2[digit]
            for (let h = 0; h < HIDDEN; h++) {{
                let weight = W2[h * 10 + digit]
                if (weight >= 128) weight -= 256
                score += hidden[h] * weight
            }}
            if (score > bestScore) {{ bestScore = score; bestClass = digit }}
        }}
        const result = pins.createBuffer(10)
        let weightSum = 0
        for (let digit = 0; digit < 10; digit++) {{
            let score = B2[digit]
            for (let h = 0; h < HIDDEN; h++) {{
                let weight = W2[h * 10 + digit]
                if (weight >= 128) weight -= 256
                score += hidden[h] * weight
            }}
            const weight = Math.idiv(100000, 100 + Math.idiv(bestScore - score, 12))
            weightSum += weight
        }}
        let total = 0
        for (let digit = 0; digit < 10; digit++) {{
            let score = B2[digit]
            for (let h = 0; h < HIDDEN; h++) {{
                let weight = W2[h * 10 + digit]
                if (weight >= 128) weight -= 256
                score += hidden[h] * weight
            }}
            const weight = Math.idiv(100000, 100 + Math.idiv(bestScore - score, 12))
            const value = Math.idiv(weight * 100 + Math.idiv(weightSum, 2), weightSum)
            result[digit] = value
            total += value
        }}
        result[bestClass] += 100 - total
        return result
    }}

    export function classify(pixels: Buffer): number {{
        const values = probabilities(pixels)
        let bestClass = 0
        for (let digit = 1; digit < 10; digit++) {{
            if (values[digit] > values[bestClass]) bestClass = digit
        }}
        return bestClass
    }}

    // A known MNIST test sample for checking a freshly flashed micro:bit.
    export function selfTest(): boolean {{
        const sample = hex`{sample_hex}`
        return classify(sample) == {sample_label}
    }}
}}
'''
    output.write_text(source, encoding="utf-8")


def write_evaluation(
    history: dict[str, list[float]],
    labels: np.ndarray,
    float_predictions: np.ndarray,
    quant_predictions: np.ndarray,
    quantized: dict[str, np.ndarray | float | int],
    elapsed: float,
) -> None:
    float_accuracy = float(np.mean(float_predictions == labels))
    quant_accuracy = float(np.mean(quant_predictions == labels))
    agreement = float(np.mean(float_predictions == quant_predictions))
    matrix = confusion_matrix(labels, quant_predictions)
    per_class = (np.diag(matrix) / matrix.sum(axis=1)).tolist()
    report = {
        "dataset": "MNIST test split",
        "resolution": [HEIGHT, WIDTH],
        "test_samples": int(labels.size),
        "model": f"{INPUT_SIZE}-{int(quantized['hidden_size'])}-{CLASSES} MLP, ReLU",
        "float_test_accuracy": float_accuracy,
        "int8_test_accuracy": quant_accuracy,
        "float_int8_agreement": agreement,
        "per_class_int8_accuracy": per_class,
        "confusion_matrix_rows_actual_columns_predicted": matrix.tolist(),
        "training_history": history,
        "training_and_export_seconds": elapsed,
        "quantized_weight_bytes": int(np.asarray(quantized["w1"]).nbytes + np.asarray(quantized["w2"]).nbytes),
    }
    (ARTIFACT_DIR / "evaluation.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    table = "\n".join(
        f"| {digit} | {accuracy:.2%} |" for digit, accuracy in enumerate(per_class)
    )
    markdown = f"""# 16×18 MNIST PC評価結果

- テスト件数: {labels.size:,}
- 浮動小数点モデル正解率: **{float_accuracy:.2%}**
- 8ビット量子化モデル正解率: **{quant_accuracy:.2%}**
- 浮動小数点／量子化モデルの予測一致率: **{agreement:.2%}**
- 量子化重みサイズ: **{report['quantized_weight_bytes']:,} bytes**
- モデル: {report['model']}

## 数字別の正解率

| 数字 | 正解率 |
|---:|---:|
{table}

詳細な混同行列と学習履歴は `evaluation.json` に保存している。
"""
    (ARTIFACT_DIR / "EVALUATION.md").write_text(markdown, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--hidden-size", type=int, default=64)
    parser.add_argument("--seed", type=int, default=20260818)
    args = parser.parse_args()

    started = time.perf_counter()
    train_images, train_labels, test_images, test_labels = build_dataset()
    model, history = train_model(train_images, train_labels, args.hidden_size, args.epochs, args.seed)
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(ARTIFACT_DIR / "model_float32.npz", **model)

    quantized = quantize_model(model, train_images[:5000])
    np.savez_compressed(
        ARTIFACT_DIR / "model_int8.npz",
        **{name: value for name, value in quantized.items() if isinstance(value, np.ndarray)},
        hidden_numerator=np.int32(quantized["hidden_numerator"]),
        hidden_denominator=np.int32(quantized["hidden_denominator"]),
    )
    float_predictions = predict_float(test_images, model)
    quant_predictions = predict_quantized(test_images, quantized)
    export_cpp_header(quantized)
    export_makecode_model(quantized, test_images[0], int(test_labels[0]))
    write_evaluation(
        history,
        test_labels,
        float_predictions,
        quant_predictions,
        quantized,
        time.perf_counter() - started,
    )
    print(f"float accuracy: {np.mean(float_predictions == test_labels):.4%}")
    print(f"int8 accuracy:  {np.mean(quant_predictions == test_labels):.4%}")


if __name__ == "__main__":
    main()

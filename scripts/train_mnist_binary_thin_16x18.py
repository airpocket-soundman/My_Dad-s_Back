#!/usr/bin/env python3
"""Train a model for binary, one-cell-wide 16x18 touch-panel strokes."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

import train_mnist_16x18 as base


ROOT = Path(__file__).resolve().parents[1]
ARTIFACT_DIR = ROOT / "artifacts"
DATASET_PATH = ARTIFACT_DIR / "mnist_binary_thin_16x18.npz"
MODEL_FLOAT_PATH = ARTIFACT_DIR / "model_binary_thin_float32.npz"
MODEL_INT8_PATH = ARTIFACT_DIR / "model_binary_thin_int8.npz"
EVALUATION_JSON_PATH = ARTIFACT_DIR / "evaluation_binary_thin.json"
EVALUATION_MD_PATH = ARTIFACT_DIR / "EVALUATION_BINARY_THIN.md"
MAKECODE_MODEL_PATH = ROOT / "firmware" / "touch-panel-test-binary" / "model.ts"

THRESHOLD = 64
TARGET_MAX_WIDTH = 12
TARGET_MAX_HEIGHT = 14


def zhang_suen_thin(images: np.ndarray, chunk_size: int = 2048) -> np.ndarray:
    """Return one-pixel-wide skeletons for a batch of binary images."""
    output = np.zeros_like(images, dtype=np.bool_)
    for chunk_start in range(0, images.shape[0], chunk_size):
        chunk_end = min(chunk_start + chunk_size, images.shape[0])
        pixels = images[chunk_start:chunk_end].astype(np.bool_, copy=True)
        for _ in range(64):
            changed = False
            for phase in range(2):
                p2 = pixels[:, :-2, 1:-1]
                p3 = pixels[:, :-2, 2:]
                p4 = pixels[:, 1:-1, 2:]
                p5 = pixels[:, 2:, 2:]
                p6 = pixels[:, 2:, 1:-1]
                p7 = pixels[:, 2:, :-2]
                p8 = pixels[:, 1:-1, :-2]
                p9 = pixels[:, :-2, :-2]
                center = pixels[:, 1:-1, 1:-1]
                neighbors = (
                    p2.astype(np.uint8)
                    + p3
                    + p4
                    + p5
                    + p6
                    + p7
                    + p8
                    + p9
                )
                transitions = (
                    ((~p2) & p3).astype(np.uint8)
                    + ((~p3) & p4)
                    + ((~p4) & p5)
                    + ((~p5) & p6)
                    + ((~p6) & p7)
                    + ((~p7) & p8)
                    + ((~p8) & p9)
                    + ((~p9) & p2)
                )
                remove = center & (neighbors >= 2) & (neighbors <= 6) & (transitions == 1)
                if phase == 0:
                    remove &= ~(p2 & p4 & p6)
                    remove &= ~(p4 & p6 & p8)
                else:
                    remove &= ~(p2 & p4 & p8)
                    remove &= ~(p2 & p6 & p8)
                if np.any(remove):
                    center[remove] = False
                    changed = True
            if not changed:
                break
        else:
            raise RuntimeError("Thinning did not converge within 64 iterations")
        output[chunk_start:chunk_end] = pixels
    return output


def normalize_like_firmware(skeletons: np.ndarray) -> np.ndarray:
    """Map each skeleton into the centered 12x14 area used by the firmware."""
    normalized = np.zeros(
        (skeletons.shape[0], base.HEIGHT, base.WIDTH), dtype=np.uint8
    )
    for index, skeleton in enumerate(skeletons):
        ys, xs = np.nonzero(skeleton)
        if xs.size == 0:
            continue
        min_x, max_x = int(xs.min()), int(xs.max())
        min_y, max_y = int(ys.min()), int(ys.max())
        source_width = max_x - min_x + 1
        source_height = max_y - min_y + 1
        target_width = TARGET_MAX_WIDTH
        target_height = max(
            1, (source_height * target_width + source_width // 2) // source_width
        )
        if target_height > TARGET_MAX_HEIGHT:
            target_height = TARGET_MAX_HEIGHT
            target_width = max(
                1,
                (source_width * target_height + source_height // 2) // source_height,
            )
        offset_x = (base.WIDTH - target_width) // 2
        offset_y = (base.HEIGHT - target_height) // 2
        target_xs = offset_x + np.minimum(
            target_width - 1, ((xs - min_x) * target_width) // source_width
        )
        target_ys = offset_y + np.minimum(
            target_height - 1, ((ys - min_y) * target_height) // source_height
        )
        normalized[index, target_ys, target_xs] = 255
    return normalized


def preprocess(images: np.ndarray) -> np.ndarray:
    binary = images >= THRESHOLD
    return normalize_like_firmware(zhang_suen_thin(binary))


def build_dataset() -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    if DATASET_PATH.exists():
        with np.load(DATASET_PATH) as data:
            return (
                data["train_images"],
                data["train_labels"],
                data["test_images"],
                data["test_labels"],
            )

    base.download_mnist()
    train_images = base.read_idx_images(base.RAW_DIR / "train-images-idx3-ubyte.gz")
    train_labels = base.read_idx_labels(base.RAW_DIR / "train-labels-idx1-ubyte.gz")
    test_images = base.read_idx_images(base.RAW_DIR / "t10k-images-idx3-ubyte.gz")
    test_labels = base.read_idx_labels(base.RAW_DIR / "t10k-labels-idx1-ubyte.gz")
    print("Binarizing, thinning, and normalizing MNIST ...", flush=True)
    train_small = preprocess(train_images)
    test_small = preprocess(test_images)
    unique_values = np.unique(np.concatenate((train_small.ravel(), test_small.ravel())))
    if not np.array_equal(unique_values, np.array([0, 255], dtype=np.uint8)):
        raise RuntimeError(f"Expected binary output, found values {unique_values.tolist()}")
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        DATASET_PATH,
        train_images=train_small,
        train_labels=train_labels,
        test_images=test_small,
        test_labels=test_labels,
        threshold=np.uint8(THRESHOLD),
    )
    return train_small, train_labels, test_small, test_labels


def confusion_matrix(labels: np.ndarray, predictions: np.ndarray) -> np.ndarray:
    matrix = np.zeros((base.CLASSES, base.CLASSES), dtype=np.int32)
    np.add.at(matrix, (labels, predictions), 1)
    return matrix


def write_evaluation(
    history: dict[str, list[float]],
    labels: np.ndarray,
    float_predictions: np.ndarray,
    quant_predictions: np.ndarray,
    quantized: dict[str, np.ndarray | float | int],
    images: np.ndarray,
    elapsed: float,
) -> None:
    float_accuracy = float(np.mean(float_predictions == labels))
    quant_accuracy = float(np.mean(quant_predictions == labels))
    agreement = float(np.mean(float_predictions == quant_predictions))
    matrix = confusion_matrix(labels, quant_predictions)
    per_class = [float(matrix[i, i] / matrix[i].sum()) for i in range(base.CLASSES)]
    active_pixels = np.count_nonzero(images, axis=(1, 2))
    report = {
        "test_samples": int(labels.size),
        "preprocessing": {
            "threshold": THRESHOLD,
            "thinning": "Zhang-Suen",
            "values": [0, 255],
            "normalized_maximum_size": [TARGET_MAX_WIDTH, TARGET_MAX_HEIGHT],
            "mean_active_pixels": float(active_pixels.mean()),
        },
        "model": f"{base.INPUT_SIZE}-{int(quantized['hidden_size'])}-{base.CLASSES} MLP, ReLU",
        "float_test_accuracy": float_accuracy,
        "int8_test_accuracy": quant_accuracy,
        "float_int8_agreement": agreement,
        "per_class_int8_accuracy": per_class,
        "confusion_matrix": matrix.tolist(),
        "quantized_weight_bytes": int(
            np.asarray(quantized["w1"]).nbytes + np.asarray(quantized["w2"]).nbytes
        ),
        "training_seconds": elapsed,
        "history": history,
    }
    EVALUATION_JSON_PATH.write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    rows = "\n".join(
        f"| {digit} | {accuracy:.2%} |"
        for digit, accuracy in enumerate(per_class)
    )
    markdown = f"""# 二値・1ピクセル幅16×18 MNIST評価結果

- 前処理: 閾値{THRESHOLD}で二値化 → Zhang–Suen細線化 → 最大{TARGET_MAX_WIDTH}×{TARGET_MAX_HEIGHT}へ中央正規化
- 入力値: **0または255のみ**
- テスト件数: {labels.size:,}
- 浮動小数点モデル正解率: **{float_accuracy:.2%}**
- 8ビット量子化モデル正解率: **{quant_accuracy:.2%}**
- 浮動小数点／量子化モデルの予測一致率: **{agreement:.2%}**
- 平均ONピクセル数: **{active_pixels.mean():.1f}**
- 量子化重みサイズ: **{report['quantized_weight_bytes']:,} bytes**
- モデル: {report['model']}

## 数字別の正解率

| 数字 | 正解率 |
|---:|---:|
{rows}

詳細な混同行列と学習履歴は `evaluation_binary_thin.json` に保存している。
"""
    EVALUATION_MD_PATH.write_text(markdown, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--hidden-size", type=int, default=64)
    parser.add_argument("--seed", type=int, default=20260831)
    args = parser.parse_args()

    started = time.perf_counter()
    train_images, train_labels, test_images, test_labels = build_dataset()
    model, history = base.train_model(
        train_images, train_labels, args.hidden_size, args.epochs, args.seed
    )
    np.savez_compressed(MODEL_FLOAT_PATH, **model)
    quantized = base.quantize_model(model, train_images[:5000])
    np.savez_compressed(
        MODEL_INT8_PATH,
        **{name: value for name, value in quantized.items() if isinstance(value, np.ndarray)},
        hidden_numerator=np.int32(quantized["hidden_numerator"]),
        hidden_denominator=np.int32(quantized["hidden_denominator"]),
    )
    float_predictions = base.predict_float(test_images, model)
    quant_predictions = base.predict_quantized(test_images, quantized)
    base.export_makecode_model(
        quantized,
        test_images[0],
        int(test_labels[0]),
        output=MAKECODE_MODEL_PATH,
        generator_name="scripts/train_mnist_binary_thin_16x18.py",
    )
    write_evaluation(
        history,
        test_labels,
        float_predictions,
        quant_predictions,
        quantized,
        test_images,
        time.perf_counter() - started,
    )
    print(f"float accuracy: {np.mean(float_predictions == test_labels):.4%}")
    print(f"int8 accuracy:  {np.mean(quant_predictions == test_labels):.4%}")


if __name__ == "__main__":
    main()

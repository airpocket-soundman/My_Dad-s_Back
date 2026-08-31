#!/usr/bin/env python3
"""Evaluate the current grayscale model on thickened binary-thin MNIST."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

import train_mnist_16x18 as base


ROOT = Path(__file__).resolve().parents[1]
ARTIFACT_DIR = ROOT / "artifacts"
BINARY_DATASET_PATH = ARTIFACT_DIR / "mnist_binary_thin_16x18.npz"
OUTPUT_DATASET_PATH = ARTIFACT_DIR / "mnist_binary_thin_thickened_16x18.npz"
EVALUATION_JSON_PATH = ARTIFACT_DIR / "evaluation_current_on_thickened_binary.json"
EVALUATION_MD_PATH = ARTIFACT_DIR / "EVALUATION_CURRENT_ON_THICKENED_BINARY.md"


def thicken_like_current_firmware(images: np.ndarray) -> np.ndarray:
    """Apply plotPoint(): center=255 and four orthogonal neighbors=150."""
    active = images > 0
    neighbors = np.zeros_like(active)
    neighbors[:, 1:, :] |= active[:, :-1, :]
    neighbors[:, :-1, :] |= active[:, 1:, :]
    neighbors[:, :, 1:] |= active[:, :, :-1]
    neighbors[:, :, :-1] |= active[:, :, 1:]
    thickened = np.zeros_like(images, dtype=np.uint8)
    thickened[neighbors] = 150
    thickened[active] = 255
    return thickened


def load_quantized_model(path: Path) -> dict[str, np.ndarray | float | int]:
    with np.load(path) as data:
        model: dict[str, np.ndarray | float | int] = {
            name: data[name].copy() for name in data.files
        }
    model["hidden_size"] = np.asarray(model["b1"]).size
    return model


def image_statistics(images: np.ndarray) -> dict[str, float | int | list[int]]:
    nonzero = images[images > 0]
    return {
        "values": np.unique(images).astype(int).tolist(),
        "mean_nonzero_pixels": float(np.count_nonzero(images, axis=(1, 2)).mean()),
        "mean_total_intensity": float(images.sum(axis=(1, 2)).mean()),
        "mean_nonzero_intensity": float(nonzero.mean()),
        "mean_pixels_150": float(np.sum(images == 150, axis=(1, 2)).mean()),
        "mean_pixels_255": float(np.sum(images == 255, axis=(1, 2)).mean()),
    }


def main() -> None:
    with np.load(BINARY_DATASET_PATH) as data:
        train_images = data["train_images"]
        train_labels = data["train_labels"]
        test_images = data["test_images"]
        test_labels = data["test_labels"]

    thickened_train = thicken_like_current_firmware(train_images)
    thickened_test = thicken_like_current_firmware(test_images)
    np.savez_compressed(
        OUTPUT_DATASET_PATH,
        train_images=thickened_train,
        train_labels=train_labels,
        test_images=thickened_test,
        test_labels=test_labels,
    )

    with np.load(ARTIFACT_DIR / "model_float32.npz") as data:
        float_model = {name: data[name].copy() for name in data.files}
    int8_model = load_quantized_model(ARTIFACT_DIR / "model_int8.npz")
    float_predictions = base.predict_float(thickened_test, float_model)
    int8_predictions = base.predict_quantized(thickened_test, int8_model)
    raw_binary_predictions = base.predict_quantized(test_images, int8_model)

    float_accuracy = float(np.mean(float_predictions == test_labels))
    int8_accuracy = float(np.mean(int8_predictions == test_labels))
    raw_binary_accuracy = float(np.mean(raw_binary_predictions == test_labels))
    matrix = base.confusion_matrix(test_labels, int8_predictions)
    per_class = [float(matrix[i, i] / matrix[i].sum()) for i in range(base.CLASSES)]

    with np.load(ARTIFACT_DIR / "mnist_16x18.npz") as data:
        current_style_test = data["test_images"]

    report = {
        "test_samples": int(test_labels.size),
        "transformation": "center 255, four orthogonal neighbors 150",
        "float_accuracy": float_accuracy,
        "int8_accuracy": int8_accuracy,
        "int8_accuracy_before_thickening": raw_binary_accuracy,
        "int8_accuracy_change_percentage_points": 100.0
        * (int8_accuracy - raw_binary_accuracy),
        "float_int8_agreement": float(np.mean(float_predictions == int8_predictions)),
        "per_class_int8_accuracy": per_class,
        "confusion_matrix": matrix.tolist(),
        "thickened_binary_statistics": image_statistics(thickened_test),
        "current_training_style_statistics": image_statistics(current_style_test),
    }
    EVALUATION_JSON_PATH.write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )

    rows = "\n".join(
        f"| {digit} | {accuracy:.2%} |"
        for digit, accuracy in enumerate(per_class)
    )
    thick_stats = report["thickened_binary_statistics"]
    current_stats = report["current_training_style_statistics"]
    markdown = f"""# 現行モデル × 二値細線データ太字化 評価結果

- 太字化: ONセルを255、上下左右を150（現行ファームの`plotPoint`と同じ）
- テスト件数: {test_labels.size:,}
- 現行floatモデル精度: **{float_accuracy:.2%}**
- 現行int8モデル精度: **{int8_accuracy:.2%}**
- 太字化前の現行int8モデル精度: **{raw_binary_accuracy:.2%}**
- 太字化による変化: **{100.0 * (int8_accuracy - raw_binary_accuracy):+.2f}ポイント**
- float/int8予測一致率: **{np.mean(float_predictions == int8_predictions):.2%}**

## 画素分布

| データ | 平均非ゼロ画素数 | 平均総濃度 | 非ゼロ画素の平均濃度 | 平均255画素数 |
|---|---:|---:|---:|---:|
| 現行モデル学習形式 | {current_stats['mean_nonzero_pixels']:.1f} | {current_stats['mean_total_intensity']:.1f} | {current_stats['mean_nonzero_intensity']:.1f} | {current_stats['mean_pixels_255']:.1f} |
| 二値細線を太字化 | {thick_stats['mean_nonzero_pixels']:.1f} | {thick_stats['mean_total_intensity']:.1f} | {thick_stats['mean_nonzero_intensity']:.1f} | {thick_stats['mean_pixels_255']:.1f} |

## 数字別のint8精度

| 数字 | 精度 |
|---:|---:|
{rows}
"""
    EVALUATION_MD_PATH.write_text(markdown, encoding="utf-8")

    print(f"float accuracy: {float_accuracy:.4%}")
    print(f"int8 accuracy:  {int8_accuracy:.4%}")
    print(f"before thickening: {raw_binary_accuracy:.4%}")


if __name__ == "__main__":
    main()

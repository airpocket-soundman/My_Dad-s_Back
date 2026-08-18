const INPUTS = 16 * 18;
const HIDDEN = 64;

type FloatModel = { w1: Float32Array; b1: Float32Array; w2: Float32Array; b2: Float32Array };
let modelPromise: Promise<FloatModel> | null = null;

function loadModel() {
  if (!modelPromise) {
    modelPromise = fetch("/models/mnist-float32.bin").then(async (response) => {
      if (!response.ok) throw new Error("PC側のMNISTモデルを読み込めませんでした");
      const floats = new Float32Array(await response.arrayBuffer());
      let offset = 0;
      const take = (length: number) => { const value = floats.slice(offset, offset + length); offset += length; return value; };
      return { w1: take(INPUTS * HIDDEN), b1: take(HIDDEN), w2: take(HIDDEN * 10), b2: take(10) };
    });
  }
  return modelPromise;
}

export async function classifyOnPc(pixels: number[]) {
  if (pixels.length !== INPUTS) throw new Error("モデル入力のサイズが正しくありません");
  const model = await loadModel();
  const hidden = new Float32Array(HIDDEN);
  for (let h = 0; h < HIDDEN; h += 1) {
    let value = model.b1[h];
    for (let i = 0; i < INPUTS; i += 1) value += (pixels[i] / 255) * model.w1[i * HIDDEN + h];
    hidden[h] = Math.max(0, value);
  }
  const scores = Array.from(model.b2);
  for (let digit = 0; digit < 10; digit += 1) for (let h = 0; h < HIDDEN; h += 1) scores[digit] += hidden[h] * model.w2[h * 10 + digit];
  const maxScore = Math.max(...scores);
  const probabilities = scores.map((score) => Math.exp(score - maxScore));
  const total = probabilities.reduce((sum, value) => sum + value, 0);
  const digit = scores.indexOf(maxScore);
  return { digit, confidence: probabilities[digit] / total };
}

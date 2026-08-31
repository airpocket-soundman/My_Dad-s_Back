const INPUTS = 16 * 18;
export type PcModelMode = "standard" | "high" | "binary";
type Layer = { weights: Float32Array; bias: Float32Array; inputs: number; outputs: number };

const configurations: Record<PcModelMode, { url: string; sizes: number[] }> = {
  standard: { url: "/models/mnist-float32.bin", sizes: [INPUTS, 64, 10] },
  high: { url: "/models/mnist-high-accuracy.bin", sizes: [INPUTS, 256, 128, 10] },
  binary: { url: "/models/mnist-binary-thin-high-accuracy.bin", sizes: [INPUTS, 256, 128, 10] },
};
const modelPromises = new Map<PcModelMode, Promise<Layer[]>>();

function loadModel(mode: PcModelMode) {
  const cached = modelPromises.get(mode);
  if (cached) return cached;
  const configuration = configurations[mode];
  const promise = fetch(configuration.url).then(async (response) => {
    if (!response.ok) throw new Error("PC側のMNISTモデルを読み込めませんでした");
    const floats = new Float32Array(await response.arrayBuffer());
    let offset = 0;
    const layers: Layer[] = [];
    for (let index = 0; index < configuration.sizes.length - 1; index += 1) {
      const inputs = configuration.sizes[index], outputs = configuration.sizes[index + 1];
      const weightCount = inputs * outputs;
      const weights = floats.slice(offset, offset + weightCount); offset += weightCount;
      const bias = floats.slice(offset, offset + outputs); offset += outputs;
      layers.push({ weights, bias, inputs, outputs });
    }
    return layers;
  });
  modelPromises.set(mode, promise);
  return promise;
}

export async function classifyOnPc(pixels: number[], mode: PcModelMode) {
  if (pixels.length !== INPUTS) throw new Error("モデル入力のサイズが正しくありません");
  const layers = await loadModel(mode);
  let values = Float32Array.from(pixels, (pixel) => pixel / 255);
  layers.forEach((layer, layerIndex) => {
    const next = new Float32Array(layer.outputs);
    for (let output = 0; output < layer.outputs; output += 1) {
      let value = layer.bias[output];
      for (let input = 0; input < layer.inputs; input += 1) value += values[input] * layer.weights[input * layer.outputs + output];
      next[output] = layerIndex === layers.length - 1 ? value : Math.max(0, value);
    }
    values = next;
  });
  const scores = Array.from(values);
  const maxScore = Math.max(...scores);
  const probabilities = scores.map((score) => Math.exp(score - maxScore));
  const total = probabilities.reduce((sum, value) => sum + value, 0);
  const digit = scores.indexOf(maxScore);
  return { digit, confidence: probabilities[digit] / total };
}

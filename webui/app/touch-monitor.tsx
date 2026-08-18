"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const WIDTH = 16;
const HEIGHT = 18;
const CELL_COUNT = WIDTH * HEIGHT;
const MAX_SAMPLES = 5000;
const MAX_INFERENCE_RECORDS = 12;
const INFERENCE_HISTORY_KEY = "my-dads-back-inference-history-v1";

type ConnectionState = "idle" | "connecting" | "connected" | "demo" | "error";
type TouchSample = { time: number; x: number | null; y: number | null; touch: boolean; rawX: number | null; rawY: number | null };
type InferenceRecord = { id: string; createdAt: string; result: number; label?: number | null; source?: "model" | "raw"; pixels: number[] };
type PendingBitmap = { time: number; rows: Array<number[] | null> };
type SerialPortLike = { readable: ReadableStream<Uint8Array> | null; open(options: { baudRate: number }): Promise<void>; close(): Promise<void> };
type SerialNavigator = Navigator & { serial?: { requestPort(): Promise<SerialPortLike> } };

function clamp(value: number, min: number, max: number) { return Math.min(max, Math.max(min, value)); }

function parseLine(line: string): TouchSample | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const value = JSON.parse(trimmed) as Record<string, unknown>;
    const touch = Boolean(Number(value.touch ?? value.pressed ?? 0));
    return {
      time: Number(value.t ?? value.time ?? value.time_ms ?? performance.now()),
      x: touch ? Number(value.x) : null,
      y: touch ? Number(value.y) : null,
      touch,
      rawX: value.rawX !== undefined ? Number(value.rawX) : value.raw_x !== undefined ? Number(value.raw_x) : null,
      rawY: value.rawY !== undefined ? Number(value.rawY) : value.raw_y !== undefined ? Number(value.raw_y) : null,
    };
  } catch {
    const fields = trimmed.split(",").map((field) => field.trim());
    if (fields.length < 4 || fields.some((field, index) => index < 4 && Number.isNaN(Number(field)))) return null;
    const touch = Number(fields[3]) !== 0;
    return {
      time: Number(fields[0]), x: touch ? Number(fields[1]) : null, y: touch ? Number(fields[2]) : null, touch,
      rawX: fields[4] === undefined || fields[4] === "" ? null : Number(fields[4]),
      rawY: fields[5] === undefined || fields[5] === "" ? null : Number(fields[5]),
    };
  }
}

export function TouchMonitor() {
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [frame, setFrame] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const [inferenceResult, setInferenceResult] = useState<number | null>(null);
  const [inferenceHistory, setInferenceHistory] = useState<InferenceRecord[]>([]);
  const [copyLabel, setCopyLabel] = useState("判定用データをコピー");
  const [serialSupported, setSerialSupported] = useState(false);
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const demoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const samplesRef = useRef<TouchSample[]>([]);
  const heatRef = useRef(new Uint32Array(CELL_COUNT));
  const lastTouchRef = useRef(new Float64Array(CELL_COUNT));
  const liveRef = useRef<TouchSample>({ time: 0, x: null, y: null, touch: false, rawX: null, rawY: null });
  const packetTimesRef = useRef<number[]>([]);
  const rawLinesRef = useRef<string[]>([]);
  const rafRef = useRef<number | null>(null);
  const pausedRef = useRef(false);
  const pendingBitmapRef = useRef<PendingBitmap | null>(null);

  useEffect(() => { pausedRef.current = paused; }, [paused]);
  useEffect(() => { setSerialSupported(Boolean((navigator as SerialNavigator).serial)); }, []);
  useEffect(() => {
    let localRecords: InferenceRecord[] = [];
    try {
      const saved = localStorage.getItem(INFERENCE_HISTORY_KEY);
      if (saved) {
        localRecords = (JSON.parse(saved) as InferenceRecord[]).slice(0, MAX_INFERENCE_RECORDS);
        setInferenceHistory(localRecords);
      }
    } catch { localStorage.removeItem(INFERENCE_HISTORY_KEY); }
    void fetch("/api/inferences").then(async (response) => {
      if (!response.ok) return;
      const payload = await response.json() as { records?: InferenceRecord[] };
      if (payload.records?.length) {
        setInferenceHistory(payload.records.slice(0, MAX_INFERENCE_RECORDS));
        localStorage.setItem(INFERENCE_HISTORY_KEY, JSON.stringify(payload.records.slice(0, MAX_INFERENCE_RECORDS)));
      } else if (localRecords.length) {
        setInferenceHistory(localRecords);
      }
    }).catch(() => {});
  }, []);
  const requestFrame = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = null; setFrame((current) => current + 1); });
  }, []);
  const acceptSample = useCallback((sample: TouchSample, rawLine?: string) => {
    if (pausedRef.current) return;
    const now = performance.now();
    if (sample.touch && sample.x !== null && sample.y !== null) {
      sample.x = clamp(Math.round(sample.x), 0, WIDTH - 1);
      sample.y = clamp(Math.round(sample.y), 0, HEIGHT - 1);
      const index = sample.y * WIDTH + sample.x;
      heatRef.current[index] += 1;
      lastTouchRef.current[index] = now;
    }
    liveRef.current = sample;
    samplesRef.current.push(sample);
    if (samplesRef.current.length > MAX_SAMPLES) samplesRef.current.splice(0, 1000);
    packetTimesRef.current.push(now);
    while (packetTimesRef.current.length && packetTimesRef.current[0] < now - 1000) packetTimesRef.current.shift();
    if (rawLine) { rawLinesRef.current.push(rawLine); if (rawLinesRef.current.length > 8) rawLinesRef.current.shift(); }
    requestFrame();
  }, [requestFrame]);
  const clearSurface = useCallback(() => {
    heatRef.current.fill(0);
    lastTouchRef.current.fill(0);
    liveRef.current = { time: 0, x: null, y: null, touch: false, rawX: null, rawY: null };
    requestFrame();
  }, [requestFrame]);
  const recordInference = useCallback((result: number, modelPixels?: number[]) => {
    const record: InferenceRecord = {
      id: `${Date.now()}-${result}`,
      createdAt: new Date().toISOString(),
      result,
      source: modelPixels ? "model" : "raw",
      pixels: modelPixels ?? Array.from(lastTouchRef.current, (value) => value > 0 ? 255 : 0),
    };
    setInferenceHistory((current) => {
      const next = [record, ...current].slice(0, MAX_INFERENCE_RECORDS);
      localStorage.setItem(INFERENCE_HISTORY_KEY, JSON.stringify(next));
      return next;
    });
    void fetch("/api/inferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(record),
    }).catch(() => {});
  }, []);
  const stopDemo = useCallback(() => { if (demoTimerRef.current) clearInterval(demoTimerRef.current); demoTimerRef.current = null; }, []);
  const disconnect = useCallback(async () => {
    stopDemo();
    try { await readerRef.current?.cancel(); } catch {}
    readerRef.current = null;
    try { await portRef.current?.close(); } catch {}
    portRef.current = null;
    setConnection("idle");
  }, [stopDemo]);

  useEffect(() => () => { stopDemo(); void readerRef.current?.cancel(); }, [stopDemo]);
  useEffect(() => {
    if (connection !== "connected" && connection !== "demo") return;
    const timer = setInterval(requestFrame, 100);
    return () => clearInterval(timer);
  }, [connection, requestFrame]);

  const connect = async () => {
    const serial = (navigator as SerialNavigator).serial;
    if (!serial) { setError("このブラウザはWeb Serialに対応していません。ChromeまたはEdgeで開いてください。"); setConnection("error"); return; }
    setConnection("connecting"); setError("");
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      portRef.current = port; setConnection("connected");
      const decoder = new TextDecoder(); let pending = "";
      while (port.readable) {
        const reader = port.readable.getReader(); readerRef.current = reader;
        try {
          while (true) {
            const { value, done } = await reader.read(); if (done) break;
            pending += decoder.decode(value, { stream: true });
            const lines = pending.split(/\r?\n/); pending = lines.pop() ?? "";
            for (const line of lines) {
              if (line.startsWith("#")) {
                rawLinesRef.current.push(line);
                if (rawLinesRef.current.length > 8) rawLinesRef.current.shift();
                if (line.startsWith("#start,")) {
                  clearSurface();
                  setInferenceResult(null);
                  pendingBitmapRef.current = null;
                } else if (line.startsWith("#bitmap,")) {
                  const time = Number(line.split(",")[1]);
                  pendingBitmapRef.current = Number.isFinite(time) ? { time, rows: Array.from({ length: HEIGHT }, () => null) } : null;
                } else if (line.startsWith("#bitmap-row,")) {
                  const fields = line.split(",");
                  const time = Number(fields[1]);
                  const y = Number(fields[2]);
                  const hex = fields[3] ?? "";
                  const pendingBitmap = pendingBitmapRef.current;
                  if (pendingBitmap && pendingBitmap.time === time && Number.isInteger(y) && y >= 0 && y < HEIGHT && /^[0-9a-fA-F]{32}$/.test(hex)) {
                    pendingBitmap.rows[y] = Array.from({ length: WIDTH }, (_, x) => Number.parseInt(hex.slice(x * 2, x * 2 + 2), 16));
                  }
                } else if (line.startsWith("#result,")) {
                  const fields = line.split(",");
                  const time = Number(fields[1]);
                  const result = Number(fields[2]);
                  if (Number.isInteger(result) && result >= 0 && result <= 9) {
                    const pendingBitmap = pendingBitmapRef.current;
                    const completeBitmap = pendingBitmap && pendingBitmap.time === time && pendingBitmap.rows.every((row) => row !== null)
                      ? pendingBitmap.rows.flatMap((row) => row as number[])
                      : undefined;
                    setInferenceResult(result);
                    recordInference(result, completeBitmap);
                    pendingBitmapRef.current = null;
                  }
                }
                requestFrame();
              } else {
                const sample = parseLine(line);
                if (sample) acceptSample(sample, line);
              }
            }
          }
        } finally { reader.releaseLock(); readerRef.current = null; }
        break;
      }
    } catch (reason) {
      if ((reason as Error).name !== "NotFoundError") { setError((reason as Error).message || "シリアル接続に失敗しました。"); setConnection("error"); }
      else setConnection("idle");
    }
  };
  const clearInferenceHistory = () => {
    setInferenceHistory([]);
    localStorage.removeItem(INFERENCE_HISTORY_KEY);
    void fetch("/api/inferences", { method: "DELETE" }).catch(() => {});
  };
  const copyInferenceHistory = async () => {
    const payload = inferenceHistory.map((record, index) => ({
      no: inferenceHistory.length - index,
      time: record.createdAt,
      result: record.result,
      label: record.label ?? null,
      source: record.source ?? "raw",
      bitmapHex: Array.from({ length: HEIGHT }, (_, y) => record.pixels.slice(y * WIDTH, (y + 1) * WIDTH).map((pixel) => pixel.toString(16).padStart(2, "0")).join("")),
      bitmapBinary: Array.from({ length: HEIGHT }, (_, y) => record.pixels.slice(y * WIDTH, (y + 1) * WIDTH).map((pixel) => pixel > 0 ? 1 : 0).join("")),
    }));
    try {
      await navigator.clipboard.writeText(JSON.stringify({ width: WIDTH, height: HEIGHT, records: payload }, null, 2));
      setCopyLabel("コピーしました");
      window.setTimeout(() => setCopyLabel("判定用データをコピー"), 1800);
    } catch { setCopyLabel("コピーできませんでした"); }
  };
  const startDemo = () => {
    void disconnect().then(() => {
      setConnection("demo"); setError(""); const started = performance.now();
      demoTimerRef.current = setInterval(() => {
        const elapsed = performance.now() - started; const phase = elapsed / 850; const touching = Math.floor(elapsed / 2400) % 4 !== 3;
        const x = Math.round(7.5 + 6.4 * Math.sin(phase * 1.7)); const y = Math.round(8.5 + 7.1 * Math.sin(phase * 2.3 + 0.7));
        const sample: TouchSample = { time: Math.round(elapsed), x: touching ? x : null, y: touching ? y : null, touch: touching,
          rawX: touching ? Math.round((x / (WIDTH - 1)) * 900 + 55) : 0, rawY: touching ? Math.round((y / (HEIGHT - 1)) * 894 + 61) : 0 };
        acceptSample(sample, JSON.stringify({ t: sample.time, x, y, touch: touching ? 1 : 0, rawX: sample.rawX, rawY: sample.rawY }));
      }, 20);
    });
  };
  const clearData = () => {
    samplesRef.current = []; rawLinesRef.current = []; packetTimesRef.current = [];
    clearSurface();
  };
  const exportCsv = () => {
    const rows = ["time_ms,x,y,touch,raw_x,raw_y", ...samplesRef.current.map((sample) =>
      [sample.time, sample.x ?? "", sample.y ?? "", sample.touch ? 1 : 0, sample.rawX ?? "", sample.rawY ?? ""].join(","))];
    const url = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `touch-panel-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`; link.click(); URL.revokeObjectURL(url);
  };
  const pointerSample = (event: React.PointerEvent<HTMLDivElement>, touching: boolean) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = clamp(Math.floor(((event.clientX - bounds.left) / bounds.width) * WIDTH), 0, WIDTH - 1);
    const y = clamp(Math.floor(((event.clientY - bounds.top) / bounds.height) * HEIGHT), 0, HEIGHT - 1);
    acceptSample({ time: performance.now(), x: touching ? x : null, y: touching ? y : null, touch: touching, rawX: null, rawY: null });
  };

  const live = liveRef.current; const maxHeat = Math.max(1, ...heatRef.current);
  const cells = useMemo(() => Array.from({ length: CELL_COUNT }, (_, index) => {
    const x = index % WIDTH; const y = Math.floor(index / WIDTH); const lastTouch = lastTouchRef.current[index];
    return {
      index,
      marked: lastTouch > 0,
      heat: heatRef.current[index] / maxHeat,
      active: live.touch && live.x === x && live.y === y,
    };
  }), [frame, live.touch, live.x, live.y, maxHeat]);
  const statusLabel = connection === "connected" ? "実機接続中" : connection === "demo" ? "デモ信号" : connection === "connecting" ? "接続中" : connection === "error" ? "接続エラー" : "未接続";
  const isRunning = connection === "connected" || connection === "demo";
  return <main className="monitor-shell">
    <header className="topbar"><div className="brand-block"><span className="eyebrow">MY DAD’S BACK · SENSOR LAB</span><h1>Touch Panel Monitor</h1><p>16 × 18 センサーの接触、座標、信号品質をリアルタイムで確認</p></div><div className={`status-pill status-${connection}`}><span className="status-dot" />{statusLabel}</div></header>
    <section className="control-strip" aria-label="接続操作">
      <button className="primary-button" onClick={isRunning ? disconnect : connect} disabled={connection === "connecting"}>{isRunning ? "切断する" : "micro:bitを接続"}</button>
      <button className="ghost-button" onClick={startDemo}>{connection === "demo" ? "デモを再開" : "デモで試す"}</button><span className="control-separator" />
      <button className="icon-button" onClick={() => setPaused((value) => !value)}>{paused ? "再開" : "一時停止"}</button><button className="icon-button" onClick={clearData}>クリア</button><button className="icon-button" onClick={exportCsv} disabled={!samplesRef.current.length}>CSV保存</button>
      <div className="protocol-note"><strong>115200 baud</strong><span>JSON / CSV 自動判定</span></div>
    </section>
    {(!serialSupported || error) && <div className="notice" role="alert">{error || "Web Serial接続にはデスクトップ版ChromeまたはEdgeと、localhostまたはHTTPSが必要です。デモ表示は利用できます。"}</div>}
    <div className="dashboard-grid">
      <section className="panel sensor-panel"><div className="panel-heading"><div><span className="section-kicker">LIVE SURFACE</span><h2>タッチ面</h2></div><span className="coordinate-readout">X&nbsp;{live.touch ? String(live.x).padStart(2, "0") : "--"} / Y&nbsp;{live.touch ? String(live.y).padStart(2, "0") : "--"}</span></div>
        <div className="sensor-grid" role="application" aria-label="16列18行のタッチセンサー。ドラッグして入力を試せます"
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); pointerSample(event, true); }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) pointerSample(event, true); }}
          onPointerUp={(event) => { pointerSample(event, false); event.currentTarget.releasePointerCapture(event.pointerId); }}>
          {cells.map((cell) => (
            <span
              key={cell.index}
              className={`sensor-cell${cell.marked ? " is-marked" : ""}${cell.active ? " is-active" : ""}`}
              style={{ "--heat": cell.heat } as React.CSSProperties}
            />
          ))}
        </div><div className="axis-row"><span>0</span><span>X · 16 columns</span><span>15</span></div>
      </section>
      <aside className="side-stack">
        <section className="panel metrics-panel"><div className="panel-heading compact"><div><span className="section-kicker">SIGNAL</span><h2>入力状態</h2></div></div>
          <div className={`result-card${inferenceResult !== null ? " has-result" : ""}`}>
            <div><span>MNIST INFERENCE</span><p>{inferenceResult === null ? "文字の確定待ち" : "micro:bit 推論結果"}</p></div>
            <strong aria-label={inferenceResult === null ? "推論結果なし" : `推論結果 ${inferenceResult}`}>{inferenceResult ?? "–"}</strong>
          </div>
          <div className="touch-state"><div className={`touch-orb${live.touch ? " is-touching" : ""}`}><span>{live.touch ? "ON" : "OFF"}</span></div><div><strong>{live.touch ? "タッチ検出" : "待機中"}</strong><p>{live.touch ? `セル ${live.x}, ${live.y}` : "センサーに触れてください"}</p></div></div>
          <MetricBar label="RAW X" value={live.rawX} /><MetricBar label="RAW Y" value={live.rawY} />
          <div className="stat-row"><div><span>受信レート</span><strong>{packetTimesRef.current.length}<small> Hz</small></strong></div><div><span>サンプル</span><strong>{samplesRef.current.length.toLocaleString()}</strong></div></div>
        </section>
        <section className="panel history-panel"><div className="panel-heading compact"><div><span className="section-kicker">INFERENCE HISTORY</span><h2>推論ログ</h2></div><span className="history-count">{inferenceHistory.length} / {MAX_INFERENCE_RECORDS}</span></div>
          <div className="history-actions"><button onClick={copyInferenceHistory} disabled={!inferenceHistory.length}>{copyLabel}</button><button onClick={clearInferenceHistory} disabled={!inferenceHistory.length}>履歴消去</button></div>
          <div className="history-list">{inferenceHistory.length ? inferenceHistory.map((record, index) => (
            <article className="history-card" key={record.id} aria-label={`推論 ${record.result}`}>
              <div className="mini-grid" aria-label={`16×18モデル入力 ${inferenceHistory.length - index}`}>
                {record.pixels.map((pixel, pixelIndex) => <span className={pixel ? "on" : ""} style={{ "--level": pixel > 1 ? pixel / 255 : pixel } as React.CSSProperties} key={pixelIndex} />)}
              </div>
              <div className="history-result"><span>#{inferenceHistory.length - index}</span><strong>{record.result}</strong><small>{record.source === "model" ? "MODEL" : "RAW"}</small><time>{new Date(record.createdAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time></div>
            </article>
          )) : <p className="history-empty">推論が確定すると、ドット絵と結果をここに保存します。</p>}</div>
        </section>
      </aside>
    </div>
    <footer><span className="serial-ticker">SERIAL: {rawLinesRef.current.at(-1) ?? "待機中"}</span><span>推論履歴はこのブラウザ内に最大12件保存されます</span></footer>
  </main>;
}

function MetricBar({ label, value }: { label: string; value: number | null }) {
  const percentage = value === null ? 0 : clamp((value / 1023) * 100, 0, 100);
  return <div className="metric-bar"><div><span>{label}</span><strong>{value === null ? "----" : Math.round(value)}</strong></div><div className="bar-track"><span style={{ width: `${percentage}%` }} /></div></div>;
}

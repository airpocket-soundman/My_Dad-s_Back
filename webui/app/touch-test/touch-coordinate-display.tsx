"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const WIDTH = 16;
const HEIGHT = 18;
const CELL_COUNT = WIDTH * HEIGHT;

type ConnectionState = "idle" | "connecting" | "connected" | "error";
type TouchSample = {
  time: number;
  x: number | null;
  y: number | null;
  touch: boolean;
  rawX: number | null;
  rawY: number | null;
};
type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
};
type SerialNavigator = Navigator & {
  serial?: { requestPort(): Promise<SerialPortLike> };
};

const emptySample: TouchSample = {
  time: 0,
  x: null,
  y: null,
  touch: false,
  rawX: null,
  rawY: null,
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function parseSample(line: string): TouchSample | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const fields = trimmed.split(",").map((field) => field.trim());
  if (fields.length < 4 || fields.slice(0, 4).some((field) => Number.isNaN(Number(field)))) return null;

  const touch = Number(fields[3]) !== 0;
  const x = Number(fields[1]);
  const y = Number(fields[2]);
  const rawX = fields[4] === undefined || fields[4] === "" ? null : Number(fields[4]);
  const rawY = fields[5] === undefined || fields[5] === "" ? null : Number(fields[5]);

  return {
    time: Number(fields[0]),
    x: touch && Number.isFinite(x) ? clamp(Math.round(x), 0, WIDTH - 1) : null,
    y: touch && Number.isFinite(y) ? clamp(Math.round(y), 0, HEIGHT - 1) : null,
    touch,
    rawX: rawX !== null && Number.isFinite(rawX) ? rawX : null,
    rawY: rawY !== null && Number.isFinite(rawY) ? rawY : null,
  };
}

export function TouchCoordinateDisplay() {
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [sample, setSample] = useState<TouchSample>(emptySample);
  const [sampleCount, setSampleCount] = useState(0);
  const [receiveRate, setReceiveRate] = useState(0);
  const [frame, setFrame] = useState(0);
  const [error, setError] = useState("");
  const [serialSupported, setSerialSupported] = useState(false);
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const heatRef = useRef(new Uint32Array(CELL_COUNT));
  const packetTimesRef = useRef<number[]>([]);

  useEffect(() => {
    setSerialSupported(Boolean((navigator as SerialNavigator).serial));
    const timer = window.setInterval(() => {
      const now = performance.now();
      packetTimesRef.current = packetTimesRef.current.filter((time) => time >= now - 1000);
      setReceiveRate(packetTimesRef.current.length);
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  const acceptSample = useCallback((next: TouchSample) => {
    if (next.touch && next.x !== null && next.y !== null) {
      heatRef.current[next.y * WIDTH + next.x] += 1;
    }
    packetTimesRef.current.push(performance.now());
    setSample(next);
    setSampleCount((count) => count + 1);
    setFrame((value) => value + 1);
  }, []);

  const disconnect = useCallback(async () => {
    try { await readerRef.current?.cancel(); } catch {}
    readerRef.current = null;
    try { await portRef.current?.close(); } catch {}
    portRef.current = null;
    setConnection("idle");
  }, []);

  useEffect(() => () => {
    void readerRef.current?.cancel();
  }, []);

  const connect = async () => {
    const serial = (navigator as SerialNavigator).serial;
    if (!serial) {
      setError("Web Serialに対応したChromeまたはEdgeで開いてください。");
      setConnection("error");
      return;
    }

    setConnection("connecting");
    setError("");
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      portRef.current = port;
      setConnection("connected");

      const decoder = new TextDecoder();
      let pending = "";
      while (port.readable) {
        const reader = port.readable.getReader();
        readerRef.current = reader;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            pending += decoder.decode(value, { stream: true });
            const lines = pending.split(/\r?\n/);
            pending = lines.pop() ?? "";
            for (const line of lines) {
              const parsed = parseSample(line);
              if (parsed) acceptSample(parsed);
            }
          }
        } finally {
          reader.releaseLock();
          readerRef.current = null;
        }
        break;
      }
    } catch (reason) {
      if ((reason as Error).name === "NotFoundError") {
        setConnection("idle");
      } else {
        setError((reason as Error).message || "micro:bitへ接続できませんでした。");
        setConnection("error");
      }
    }
  };

  const clearDisplay = () => {
    heatRef.current.fill(0);
    packetTimesRef.current = [];
    setSample(emptySample);
    setSampleCount(0);
    setReceiveRate(0);
    setFrame((value) => value + 1);
  };

  const maxHeat = Math.max(1, ...heatRef.current);
  const cells = useMemo(() => Array.from({ length: CELL_COUNT }, (_, index) => {
    const x = index % WIDTH;
    const y = Math.floor(index / WIDTH);
    const heat = heatRef.current[index];
    return {
      index,
      heat,
      active: sample.touch && sample.x === x && sample.y === y,
      opacity: heat > 0 ? 0.18 + 0.72 * (heat / maxHeat) : 0,
    };
  }), [frame, maxHeat, sample.touch, sample.x, sample.y]);

  const statusLabel = connection === "connected" ? "接続中" : connection === "connecting" ? "接続しています…" : connection === "error" ? "接続エラー" : "未接続";
  const rawXPercent = sample.rawX === null ? 0 : clamp((sample.rawX / 1023) * 100, 0, 100);
  const rawYPercent = sample.rawY === null ? 0 : clamp((sample.rawY / 1023) * 100, 0, 100);

  return <main className="touch-test-page">
    <header className="touch-test-header">
      <div>
        <p>MY DAD&apos;S BACK · HARDWARE TEST</p>
        <h1>タッチ座標テスト</h1>
        <span>推論処理なし · 16 × 18 / 115200 baud</span>
      </div>
      <div className={`touch-test-status state-${connection}`}><i />{statusLabel}</div>
    </header>

    <div className="touch-test-actions">
      <button className="connect" onClick={connection === "connected" ? disconnect : connect} disabled={connection === "connecting"}>
        {connection === "connected" ? "micro:bitを切断" : "micro:bitを接続"}
      </button>
      <button className="clear" onClick={clearDisplay}>表示をクリア</button>
      {!serialSupported && <span>実機接続にはデスクトップ版Chrome / Edgeを使用してください。</span>}
    </div>

    {error && <div className="touch-test-error" role="alert">{error}</div>}

    <div className="touch-test-layout">
      <section className="touch-test-visual-panel">
        <div className="touch-test-panel-title">
          <div><small>LIVE TOUCH MAP</small><h2>接触ビジュアル</h2></div>
          <strong>X {sample.x ?? "--"} / Y {sample.y ?? "--"}</strong>
        </div>
        <div className="touch-test-grid" aria-label="16列18行のタッチ座標表示">
          {cells.map((cell) => <span key={cell.index} className={cell.active ? "active" : ""} style={{ "--cell-opacity": cell.opacity } as React.CSSProperties} />)}
        </div>
        <div className="touch-test-axis"><span>0</span><b>X · 16 columns</b><span>15</span></div>
      </section>

      <aside className="touch-test-data-panel">
        <section className={`touch-test-contact ${sample.touch ? "is-on" : ""}`}>
          <div className="touch-test-orb">{sample.touch ? "ON" : "OFF"}</div>
          <div><small>TOUCH STATE</small><strong>{sample.touch ? "接触中" : "待機中"}</strong></div>
        </section>

        <section className="touch-test-coordinate-cards">
          <div><small>X COORDINATE</small><strong>{sample.x ?? "—"}</strong><span>0–15</span></div>
          <div><small>Y COORDINATE</small><strong>{sample.y ?? "—"}</strong><span>0–17</span></div>
        </section>

        <section className="touch-test-adc">
          <div className="touch-test-adc-heading"><small>ADC READINGS</small><h2>生の読み取り値</h2></div>
          <div className="touch-test-adc-row"><div><span>RAW X</span><strong>{sample.rawX ?? "—"}</strong></div><div className="touch-test-meter"><i style={{ width: `${rawXPercent}%` }} /></div></div>
          <div className="touch-test-adc-row"><div><span>RAW Y</span><strong>{sample.rawY ?? "—"}</strong></div><div className="touch-test-meter"><i style={{ width: `${rawYPercent}%` }} /></div></div>
        </section>

        <section className="touch-test-stats">
          <div><small>受信レート</small><strong>{receiveRate}<span> Hz</span></strong></div>
          <div><small>サンプル数</small><strong>{sampleCount}</strong></div>
        </section>
      </aside>
    </div>
  </main>;
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyOnPc, type PcModelMode } from "./pc-mnist";

const WIDTH = 16, HEIGHT = 18, CELL_COUNT = WIDTH * HEIGHT, TURN_LENGTH = 3, FADE_MS = 3000, AUTO_ADVANCE_MS = 2500;
const FATHER_PORTRAITS = ["/characters/papa.png", "/characters/papa2.png", "/characters/papa3.png", "/characters/papa4.png"];
const DAUGHTER_PORTRAITS = ["/characters/sweetie.png", "/characters/sweetie2.png", "/characters/sweetie3.png", "/characters/sweetie4.png", "/characters/sweetie5.png", "/characters/sweetie6.png", "/characters/sweetie7.png"];
type ConnectionState = "idle" | "connecting" | "connected" | "demo" | "error";
type Speaker = "むすめ" | "お父さん";
type GamePhase = "prompt" | "drawing" | "thinking" | "answer" | "reveal" | "handoff";
type TouchSample = { time: number; x: number | null; y: number | null; touch: boolean; rawX: number | null; rawY: number | null };
type PendingBitmap = { time: number; rows: Array<number[] | null> };
type PendingProbabilities = { time: number; values: number[] };
type SerialPortLike = { readable: ReadableStream<Uint8Array> | null; open(options: { baudRate: number }): Promise<void>; close(): Promise<void> };
type SerialNavigator = Navigator & { serial?: { requestPort(): Promise<SerialPortLike> } };

const daughterPrompts = [
  "書いた数字を当ててね〜", "どの数字かわかる？", "これは何の数字でしょうか？", "よーく背中を感じてね！",
  "今から書くよ。準備はいい？", "ちょっとむずかしいかもよ？", "この数字、お父さんにわかるかな？",
  "一回で当てられるかな〜？", "背中に注目！ いくよー！", "次の問題です。これはなーんだ？",
  "指で大きく書くからね", "この形、覚えてるかな？", "集中してね。せーの！", "お父さん、目を閉じてね",
  "今度はちょっと速く書くよ", "ヒントなしで当ててみて！", "背中センサー、スタート！", "わたしの数字クイズだよ",
  "この問題に正解できるかな？", "ではでは、次の数字はこちら！",
];
const fatherPrompts = [
  "じゃあ数字を書くよ。これなーんだ？", "お父さんから問題です。わかるかな？", "背中に書いた数字を当ててね",
  "よーし、今度はお父さんの番だよ", "いくよ。何の数字でしょう？", "これは簡単かな？",
  "ゆっくり書くから当ててね", "次の数字、わかるかな？", "背中でしっかり感じてね",
  "お父さんからの挑戦状です！",
  "背中に一筆、いきますよ", "今から書く形を覚えてね", "準備できたら始めるよ", "目を閉じて集中してみよう",
  "少しゆっくり書いてみるね", "ノーヒントで当ててごらん", "背中の数字クイズ、スタート！", "お父さん特製の問題だよ",
  "この数字を見破れるかな？", "それでは、次の問題です！",
];
const thinkingLines: Record<Speaker, string[]> = {
  "お父さん": ["う〜ん……ちょっと待ってね", "むむむ、これは……", "背中の感覚を思い出してるよ", "ちょっと考えさせてね", "わかりそうで、わからないなあ", "たしか、こんな形だったよね", "よーし、答えを決めたぞ", "うーん、どっちだろう？", "頭の中で形を描いてみよう", "最初はこう動いて、それから……", "これは悩む問題だなあ", "背中に残った感じをたどってるよ", "右に曲がったような気がするな", "もう少しでひらめきそう！", "よし、直感を信じてみよう", "考えれば考えるほど迷うぞ"],
  "むすめ": ["えーっと、ちょっと待って", "うーん、なんだろう？", "背中がくすぐったくて難しい！", "わかりそう！ もう少し考えるね", "あの数字かなあ？", "形を思い出してみるね", "よし、たぶんわかった！", "むむむ、迷っちゃうなあ", "頭の中でなぞってみるね", "最初はこっちに動いたよね", "むずかしい問題だなあ", "背中の感じを思い出してるよ", "丸っぽかった気がする！", "もうちょっとでわかりそう", "よし、ひらめきを信じる！", "考えすぎてわからなくなってきた〜"],
};
const correctLines: Record<Speaker, string[]> = {
  "むすめ": ["正解！ {n}でした！", "ピンポーン！ {n}で大正解！", "すごい！ 答えは{n}だよ", "当たり！ よくわかったね", "せいかーい！ お父さんすごい！", "やったね、{n}で合ってるよ！", "大当たり〜！ {n}でした", "さすがお父さん、正解！", "一回でわかるなんてすごい！", "その答えでぴったり！", "正解のチャイムを鳴らしまーす！", "見えてないのにわかったの？ すごい！", "完璧！ わたしが書いたのは{n}だよ", "おみごと、{n}で正解です！"],
  "お父さん": ["正解！ {n}でした！", "ピンポーン、{n}で正解！", "大当たり！ よくわかったね", "さすが！ 答えは{n}です", "正解だよ、すごいね！", "そのとおり、{n}でした！", "大正解！ 答えは{n}！", "よく感じ取れたね、正解！", "一発で当てたね、すごい！", "その答えでぴったりだよ", "正解のベル、ピンポーン！", "背中だけでわかるなんてさすが！", "完璧です。書いたのは{n}！", "お見事、正解は{n}でした！"],
};
const wrongLines: Record<Speaker, string[]> = {
  "むすめ": ["ぶぶーっ、{n}でした！", "おしい！ 正解は{n}だよ", "ざんねん、答えは{n}でした", "ちがいまーす。{n}を書いたよ", "あとちょっと！ {n}でした", "むずかしかった？ 正解は{n}だよ", "はずれ〜！ 今のは{n}でした", "その数字じゃないよ。答えは{n}！", "お父さん、まちがえちゃったね", "うふふ、正解は{n}でした！", "今回はわたしの勝ち！ {n}だよ", "線がわかりにくかったかな？ {n}でした", "残念賞！ 答えは{n}です", "次は当ててね。今のは{n}！"],
  "お父さん": ["ぶぶーっ、正解は{n}でした！", "おしいね。答えは{n}だよ", "残念、{n}を書きました", "ちょっと難しかったかな？ {n}でした", "今回ははずれ。正解は{n}！", "次はきっと当たるよ。答えは{n}でした", "はずれです！ 今のは{n}", "その数字ではありません。正解は{n}！", "あれれ、間違えちゃったね", "お父さんの問題は難しかったかな？", "今回はお父さんの勝ち。答えは{n}！", "書き方がわかりにくかったかな。{n}でした", "残念賞をどうぞ。正解は{n}！", "次はきっと正解できるよ。今のは{n}"],
};
const handoffToFather = ["じゃあ、今度はお父さんが問題出して！", "次はお父さんの番ね！", "交代しよう。お父さん、書いてみて！", "今度はわたしが当てる番！", "お父さんからも問題を出して〜！", "三問終わったから役割交代！", "次はわたしの背中に書いてね", "お父さんの問題にも挑戦したい！", "こんどはわたしが答えるよ", "さあ、お父さん先生の出番です", "背中を交換して続けよう！", "今度はお父さんの数字クイズだね"];
const handoffToDaughter = ["じゃあ、もう一度お父さんの背中でやろう！", "次はまたお父さんが当てる番だね", "交代しよう。今度は書いてくれる？", "さあ、お父さんの背中に問題をどうぞ！", "もう一回、出題をお願い！", "三問終わったから役割交代だね", "またお父さんの背中に書いてみよう", "次は娘先生の問題に挑戦！", "こんどはお父さんが答えるよ", "さあ、出題者に戻ってください", "背中を交換してもう一勝負！", "次は娘の数字クイズだね"];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function pickLine(options: string[], current = "") {
  const candidates = options.length > 1 ? options.filter((option) => option !== current) : options;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function withDigit(template: string, digit: number) { return template.replaceAll("{n}", String(digit)); }

function parseLine(line: string): TouchSample | null {
  const fields = line.trim().split(",");
  if (fields.length < 4 || fields.slice(0, 4).some((field) => Number.isNaN(Number(field)))) return null;
  const touch = Number(fields[3]) !== 0;
  return { time: Number(fields[0]), x: touch ? Number(fields[1]) : null, y: touch ? Number(fields[2]) : null, touch, rawX: fields[4] ? Number(fields[4]) : null, rawY: fields[5] ? Number(fields[5]) : null };
}

function rankedProbabilities(probabilities: number[]) {
  return probabilities.map((probability, digit) => ({ digit, probability })).sort((a, b) => b.probability - a.probability);
}

function guessLine(who: Speaker, probabilities: number[], current: string) {
  const [top, second] = rankedProbabilities(probabilities);
  const result = top.digit, confidence = top.probability, margin = top.probability - second.probability;
  const confident = who === "お父さん"
    ? [`${result}！ 自信まんまんだよ！`, `これは${result}で間違いない！`, `わかった、答えは${result}！`, `お父さんの答えは${result}です！`, `自信あり。${result}！`, `この形は${result}だね`, `ひらめいた！ ${result}だ！`, `答えはズバリ、${result}！`, `${result}に決めた！`, `間違いなく${result}でしょう！`]
    : [`${result}！ 自信まんまん！`, `わかった、${result}！`, `答えは${result}です！`, `これはきっと${result}！`, `${result}で決まり！`, `自信あるよ、${result}！`, `この形は${result}だよね`, `ひらめいた、${result}！`, `ズバリ、${result}です！`, `絶対${result}だと思う！`];
  const unsure = who === "お父さん"
    ? [`う〜ん、${result}かな？`, `${result}だと思うけど……`, `たぶん${result}！`, `${result}かもしれないなあ`, `${result}かな、ちょっと自信ないけど`, `${result}……でどうだ！`, `${result}のような気がするなあ`, `迷うけど${result}にしよう`, `もしかすると${result}かな`, `自信は半分、答えは${result}`, `${result}だったらいいなあ`, `ええい、${result}で勝負！`]
    : [`えっと、${result}かな？`, `たぶん${result}だと思う`, `${result}かも！`, `自信ないけど${result}！`, `${result}……かなあ？`, `迷ったけど${result}にする！`, `${result}のような気がする`, `うーん、${result}にしてみる`, `もしかして${result}かな？`, `自信はないけど答えは${result}`, `${result}だったらいいな`, `よし、${result}で勝負！`];
  const ambiguous = who === "お父さん"
    ? [`${result}かな、${second.digit}かな……たぶん${result}！`, `${result}と${second.digit}で迷うなあ。${result}にする！`, `${second.digit}にも感じるけど、答えは${result}！`, `うーん、${result}か${second.digit}。ええい、${result}！`, `最初は${second.digit}かと思ったけど、${result}で勝負！`]
    : [`${result}かな、${second.digit}かな……たぶん${result}！`, `${result}と${second.digit}で迷っちゃう。${result}にする！`, `${second.digit}にも思えるけど、答えは${result}！`, `うーん、${result}か${second.digit}。よし、${result}！`, `最初は${second.digit}かなと思ったけど、${result}で勝負！`];
  if (confidence >= .75 && margin >= .35) return pickLine(confident, current);
  if (confidence < .55 || margin < .20) return pickLine(ambiguous, current);
  return pickLine(unsure, current);
}

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replace(/[〜……！]/g, ""));
  utterance.lang = "ja-JP"; utterance.rate = 1.02; window.speechSynthesis.speak(utterance);
}

function pcModelLabel(mode: PcModelMode) {
  if (mode === "high") return "高精度判定";
  if (mode === "binary") return "二値判定";
  return "標準判定";
}

export function TouchMonitor() {
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [serialSupported, setSerialSupported] = useState(true);
  const [error, setError] = useState("");
  const [frame, setFrame] = useState(0);
  const [speaker, setSpeaker] = useState<Speaker>("むすめ");
  const [phase, setPhase] = useState<GamePhase>("prompt");
  const [round, setRound] = useState(1);
  const [line, setLine] = useState(daughterPrompts[0]);
  const [lineSpeaker, setLineSpeaker] = useState<Speaker>("むすめ");
  const [microbitResult, setMicrobitResult] = useState<number | null>(null);
  const [microbitProbabilities, setMicrobitProbabilities] = useState<number[] | null>(null);
  const [pcResult, setPcResult] = useState<number | null>(null);
  const [pcConfidence, setPcConfidence] = useState<number | null>(null);
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const [soundOn, setSoundOn] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [pcModel, setPcModel] = useState<PcModelMode>("high");
  const [pcModelUsed, setPcModelUsed] = useState<PcModelMode>("high");
  const [portraits, setPortraits] = useState({ father: FATHER_PORTRAITS[0], daughter: DAUGHTER_PORTRAITS[0] });
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const demoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingBitmapRef = useRef<PendingBitmap | null>(null);
  const pendingProbabilitiesRef = useRef<PendingProbabilities | null>(null);
  const intensityRef = useRef(new Float64Array(CELL_COUNT));
  const lastSeenRef = useRef(new Float64Array(CELL_COUNT));
  const rafRef = useRef<number | null>(null);
  const serialActiveRef = useRef(false);

  useEffect(() => { setSerialSupported(Boolean((navigator as SerialNavigator).serial)); }, []);
  useEffect(() => {
    setPortraits({
      father: FATHER_PORTRAITS[Math.floor(Math.random() * FATHER_PORTRAITS.length)],
      daughter: DAUGHTER_PORTRAITS[Math.floor(Math.random() * DAUGHTER_PORTRAITS.length)],
    });
  }, []);
  useEffect(() => {
    let active = true;
    const animate = () => { if (active) { setFrame((value) => value + 1); rafRef.current = requestAnimationFrame(animate); } };
    rafRef.current = requestAnimationFrame(animate);
    return () => { active = false; if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, []);
  const say = useCallback((text: string, who?: Speaker) => { setLine(text); if (who) setLineSpeaker(who); if (soundOn) speak(text); }, [soundOn]);
  const clearDots = useCallback(() => { intensityRef.current.fill(0); lastSeenRef.current.fill(0); setFrame((value) => value + 1); }, []);
  const acceptSample = useCallback((sample: TouchSample) => {
    if (!sample.touch || sample.x === null || sample.y === null) return;
    const x = clamp(Math.round(sample.x), 0, WIDTH - 1), y = clamp(Math.round(sample.y), 0, HEIGHT - 1), index = y * WIDTH + x;
    intensityRef.current[index] = 1; lastSeenRef.current[index] = performance.now(); setPhase("drawing");
  }, []);

  const finishRound = useCallback(async (microResult: number, pixels: number[], probabilities?: number[]) => {
    const responder: Speaker = speaker === "むすめ" ? "お父さん" : "むすめ";
    const distribution = probabilities?.length === 10 ? probabilities : Array.from({ length: 10 }, (_, digit) => digit === microResult ? 1 : 0);
    setPhase("thinking"); setMicrobitResult(microResult); setMicrobitProbabilities(distribution); say(pickLine(thinkingLines[responder], line), responder);
    let pc = { digit: microResult, confidence: 0 };
    try { pc = await classifyOnPc(pixels, pcModel); } catch {}
    setPcModelUsed(pcModel);
    setPcResult(pc.digit); setPcConfidence(pc.confidence);
    void fetch("/api/inferences", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: `${Date.now()}-${microResult}`, createdAt: new Date().toISOString(), result: microResult, label: pc.digit, source: "model", pixels }) }).catch(() => {});
  }, [line, pcModel, say, speaker]);

  const advanceDialogue = useCallback(() => {
    const responder: Speaker = speaker === "むすめ" ? "お父さん" : "むすめ";
    if (phase === "thinking" && microbitResult !== null && microbitProbabilities) { setPhase("answer"); say(guessLine(responder, microbitProbabilities, line), responder); return; }
    if (phase === "answer" && microbitResult !== null && pcResult !== null) {
      const correct = microbitResult === pcResult;
      setPhase("reveal"); setScore((value) => ({ correct: value.correct + (correct ? 1 : 0), total: value.total + 1 }));
      const templates = correct ? correctLines[speaker] : wrongLines[speaker];
      say(withDigit(pickLine(templates, line), pcResult), speaker); return;
    }
    if (phase === "reveal") {
      const nextRound = round + 1, switchTurn = nextRound > TURN_LENGTH;
      if (switchTurn) {
        const nextSpeaker: Speaker = speaker === "むすめ" ? "お父さん" : "むすめ";
        setRound(1); setSpeaker(nextSpeaker); setPhase("handoff"); clearDots();
        say(pickLine(nextSpeaker === "お父さん" ? handoffToFather : handoffToDaughter, line), speaker);
      } else {
        setRound(nextRound); setPhase("prompt"); setMicrobitResult(null); setMicrobitProbabilities(null); setPcResult(null); setPcConfidence(null); clearDots();
        say(pickLine(speaker === "むすめ" ? daughterPrompts : fatherPrompts, line), speaker);
      }
      return;
    }
    if (phase === "handoff") { setPhase("prompt"); setMicrobitResult(null); setMicrobitProbabilities(null); setPcResult(null); setPcConfidence(null); say(pickLine(speaker === "むすめ" ? daughterPrompts : fatherPrompts, line), speaker); }
  }, [clearDots, line, microbitProbabilities, microbitResult, pcResult, phase, round, say, speaker]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.code === "Space" && !event.repeat) { event.preventDefault(); advanceDialogue(); } };
    window.addEventListener("keydown", onKeyDown); return () => window.removeEventListener("keydown", onKeyDown);
  }, [advanceDialogue]);

  const disconnect = useCallback(async () => {
    serialActiveRef.current = false;
    if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    try { await readerRef.current?.cancel(); } catch {} try { await portRef.current?.close(); } catch {}
    readerRef.current = null; portRef.current = null; setConnection("idle");
  }, []);
  useEffect(() => () => { serialActiveRef.current = false; void readerRef.current?.cancel(); }, []);

  const stopCamera = useCallback(() => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!cameraActive || !videoRef.current || !cameraStreamRef.current) return;
    videoRef.current.srcObject = cameraStreamRef.current;
    void videoRef.current.play();
  }, [cameraActive]);

  const toggleCamera = async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    setCameraError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (reason) {
      setCameraError((reason as Error).name === "NotAllowedError" ? "カメラの使用が許可されていません" : "カメラを開始できませんでした");
      stopCamera();
    }
  };

  const connect = async () => {
    const serial = (navigator as SerialNavigator).serial;
    if (!serial) { setError("ChromeまたはEdgeで開いてください"); setConnection("error"); return; }
    setConnection("connecting"); setError("");
    try {
      const port = await serial.requestPort(); await port.open({ baudRate: 115200 });
      portRef.current = port; serialActiveRef.current = true; setConnection("connected");
      const decoder = new TextDecoder(); let pending = "";
      while (port.readable && serialActiveRef.current) {
        const reader = port.readable.getReader(); readerRef.current = reader;
        try {
          while (serialActiveRef.current) {
            const { value, done } = await reader.read(); if (done) break;
            pending += decoder.decode(value, { stream: true }); const lines = pending.split(/\r?\n/); pending = lines.pop() ?? "";
            for (const serialLine of lines) {
              if (serialLine.startsWith("#start,")) { clearDots(); setMicrobitResult(null); setMicrobitProbabilities(null); setPcResult(null); setPhase("drawing"); }
              else if (serialLine.startsWith("#bitmap,")) { pendingBitmapRef.current = { time: Number(serialLine.split(",")[1]), rows: Array.from({ length: HEIGHT }, () => null) }; }
              else if (serialLine.startsWith("#bitmap-row,")) {
                const [, timeText, yText, hex = ""] = serialLine.split(","); const bitmap = pendingBitmapRef.current, time = Number(timeText), y = Number(yText);
                if (bitmap?.time === time && y >= 0 && y < HEIGHT && /^[0-9a-fA-F]{32}$/.test(hex)) bitmap.rows[y] = Array.from({ length: WIDTH }, (_, x) => Number.parseInt(hex.slice(x * 2, x * 2 + 2), 16));
              } else if (serialLine.startsWith("#prob,")) {
                const fields = serialLine.split(","), time = Number(fields[1]), raw = fields.slice(2, 12).map(Number), sum = raw.reduce((total, value) => total + value, 0);
                if (raw.length === 10 && raw.every((value) => Number.isFinite(value) && value >= 0) && sum > 0) pendingProbabilitiesRef.current = { time, values: raw.map((value) => value / sum) };
              } else if (serialLine.startsWith("#result,")) {
                const [, timeText, resultText] = serialLine.split(","), bitmap = pendingBitmapRef.current, result = Number(resultText);
                const pixels = bitmap?.time === Number(timeText) && bitmap.rows.every(Boolean) ? bitmap.rows.flatMap((row) => row as number[]) : Array.from(intensityRef.current, (value) => Math.round(value * 255));
                const probabilityFrame = pendingProbabilitiesRef.current, probabilities = probabilityFrame?.time === Number(timeText) ? probabilityFrame.values : undefined;
                if (Number.isInteger(result) && result >= 0 && result <= 9) void finishRound(result, pixels, probabilities); pendingBitmapRef.current = null; pendingProbabilitiesRef.current = null;
              } else { const sample = parseLine(serialLine); if (sample) acceptSample(sample); }
            }
          }
        } finally { reader.releaseLock(); readerRef.current = null; }
      }
    } catch (reason) {
      if ((reason as Error).name === "NotFoundError") setConnection("idle"); else { setError((reason as Error).message || "接続できませんでした"); setConnection("error"); }
    }
  };

  const playDemo = async () => {
    await disconnect(); clearDots(); setConnection("demo"); setPhase("drawing"); setMicrobitResult(null); setMicrobitProbabilities(null); setPcResult(null);
    const digit = [3, 6, 2, 8][(score.total + round) % 4];
    const paths: Record<number, Array<[number, number]>> = {
      2:[[4,3],[6,2],[9,2],[11,4],[10,7],[8,9],[6,11],[4,14],[7,15],[10,15],[12,15]],
      3:[[4,3],[7,2],[10,3],[11,5],[9,8],[6,8],[9,8],[11,11],[10,14],[7,15],[4,14]],
      6:[[10,2],[7,3],[5,6],[4,10],[5,14],[8,15],[11,13],[11,10],[9,8],[6,9]],
      8:[[7,2],[10,3],[11,6],[9,8],[6,8],[4,6],[5,3],[7,2],[9,8],[11,11],[10,14],[7,15],[4,13],[4,10],[6,8]],
    };
    const points = paths[digit]; let index = 0;
    const tick = () => {
      if (index < points.length) { const [x,y] = points[index++]; acceptSample({ time:performance.now(),x,y,touch:true,rawX:null,rawY:null }); demoTimerRef.current = window.setTimeout(tick, 90); }
      else { const pixels = Array.from({ length:CELL_COUNT }, () => 0); points.forEach(([x,y]) => { pixels[y*WIDTH+x] = 255; }); const second = digit === 3 ? 6 : digit === 6 ? 3 : (digit + 1) % 10; const confidence = score.total % 3 === 0 ? .48 : score.total % 3 === 1 ? .67 : .91; const probabilities = Array.from({ length:10 }, () => (1-confidence-(confidence < .55 ? .36 : .06))/8); probabilities[digit]=confidence; probabilities[second]=confidence < .55 ? .36 : .06; demoTimerRef.current = window.setTimeout(() => { void finishRound(digit,pixels,probabilities); },700); }
    }; tick();
  };

  const resetGame = () => {
    if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    demoTimerRef.current = null;
    if (connection === "demo") setConnection("idle");
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaker("むすめ");
    setLineSpeaker("むすめ");
    setLine(daughterPrompts[0]);
    setPhase("prompt");
    setRound(1);
    setScore({ correct: 0, total: 0 });
    setMicrobitResult(null);
    setMicrobitProbabilities(null);
    setPcResult(null);
    setPcConfidence(null);
    setError("");
    setPortraits({
      father: FATHER_PORTRAITS[Math.floor(Math.random() * FATHER_PORTRAITS.length)],
      daughter: DAUGHTER_PORTRAITS[Math.floor(Math.random() * DAUGHTER_PORTRAITS.length)],
    });
    clearDots();
  };

  const dots = useMemo(() => { const now = performance.now(); return Array.from({ length:CELL_COUNT }, (_,index) => ({ index, opacity:lastSeenRef.current[index] ? clamp(1-(now-lastSeenRef.current[index])/FADE_MS,0,1) : 0 })); }, [frame]);
  const isFatherBack = speaker === "むすめ";
  const bubbleHasTail = isFatherBack ? lineSpeaker === "お父さん" : lineSpeaker === "むすめ";
  const status = connection === "connected" ? "micro:bit 接続中" : connection === "demo" ? "デモプレイ" : connection === "connecting" ? "接続中…" : "未接続";
  const canAdvance = phase === "thinking" || phase === "answer" || phase === "reveal" || phase === "handoff";

  useEffect(() => {
    if (!canAdvance) return;
    const timer = window.setTimeout(advanceDialogue, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [advanceDialogue, canAdvance, phase]);

  return <main className={`game-shell${canAdvance ? " can-advance" : ""}`} onClick={canAdvance ? advanceDialogue : undefined}>
    <header className="game-header"><div><p className="game-mark">MY DAD&apos;S BACK</p><h1>{isFatherBack ? "おとうさんのせなか" : "むすめのせなか"}</h1></div><div className="game-tools"><span className={`connection-badge state-${connection}`}><i />{status}</span><button className="camera-button" onClick={toggleCamera} aria-pressed={cameraActive}>{cameraActive ? "カメラOFF" : "カメラON"}</button><button className="sound-button" onClick={() => setSoundOn((value) => !value)} aria-pressed={soundOn}>{soundOn ? "声 ON" : "声 OFF"}</button></div></header>
    <section className={`game-visual-row${cameraActive ? " has-camera" : ""}`}>{cameraActive && <aside className="camera-panel is-active"><div className="camera-label"><i />CAMERA</div><div className="camera-frame"><video ref={videoRef} muted playsInline aria-label="カメラのライブ映像" /></div></aside>}<section className="play-stage" aria-label="背中に数字を書くゲーム"><div className="portrait-wrap"><img src={isFatherBack ? portraits.father : portraits.daughter} alt={isFatherBack ? "お父さんの後ろ姿" : "娘の後ろ姿"} /><div className={`touch-overlay ${isFatherBack ? "father-zone" : "daughter-zone"}${phase === "thinking" ? " is-thinking" : ""}`} aria-label="タッチ入力表示領域">{dots.map((dot) => <span key={dot.index} style={{ opacity:dot.opacity,transform:`scale(${.55+dot.opacity*.7})` }} />)}{phase === "thinking" && <div className="thinking-ripple"><b/><b/><b/></div>}</div></div></section></section>
    <section className={`speech-card speaker-${lineSpeaker === "むすめ" ? "daughter" : "father"}${bubbleHasTail ? " has-tail" : ""}`} aria-live="polite"><div className="speaker-icon">{lineSpeaker === "むすめ" ? "娘" : "父"}</div><div><p>{line}</p>{canAdvance && <small className="advance-hint">まもなく自動で進みます</small>}</div>{phase === "reveal" && <div className="answer-chip"><span>{pcModelLabel(pcModelUsed)}</span><b>{pcResult}</b><small>{pcConfidence !== null ? `${Math.round(pcConfidence*100)}%` : ""}</small></div>}{phase === "answer" && microbitProbabilities && (() => { const [top, second] = rankedProbabilities(microbitProbabilities); return <div className="answer-chip dad"><span>micro:bit</span><b>{top.digit}</b><small>{Math.round(top.probability*100)}%／次 {second.digit}: {Math.round(second.probability*100)}%</small></div>; })()}</section>
    <nav className="game-controls" aria-label="ゲーム操作" onClick={(event) => event.stopPropagation()}><button className="connect-button" onClick={connection === "connected" ? disconnect : connect} disabled={connection === "connecting"}>{connection === "connected" ? "micro:bitを切断" : "micro:bitを接続"}</button><button className="demo-button" onClick={playDemo}>デモで遊ぶ</button><button className="reset-button" onClick={resetGame}>ゲームをリセット</button><label className="model-picker"><span>正解モデル</span><select value={pcModel} onChange={(event) => setPcModel(event.target.value as PcModelMode)}><option value="high">高精度 97.82%</option><option value="standard">標準 97.33%</option><option value="binary">二値・1px 94.54%</option></select></label>{!serialSupported && <p>実機接続はデスクトップ版Chrome / Edgeで利用できます。</p>}{error && <p className="game-error">{error}</p>}{cameraError && <p className="game-error">{cameraError}</p>}</nav>
  </main>;
}

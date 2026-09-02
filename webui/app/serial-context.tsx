"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";

export type SerialConnectionState = "idle" | "connecting" | "connected" | "error";
type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
};
type SerialNavigator = Navigator & {
  serial?: { requestPort(): Promise<SerialPortLike> };
};
type SerialLineListener = (line: string) => void;
type SerialContextValue = {
  connection: SerialConnectionState;
  serialSupported: boolean;
  error: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(listener: SerialLineListener): () => void;
};

const SerialContext = createContext<SerialContextValue | null>(null);

export function SerialProvider({ children }: { children: React.ReactNode }) {
  const [connection, setConnection] = useState<SerialConnectionState>("idle");
  const serialSupported = useSyncExternalStore(
    () => () => {},
    () => Boolean((navigator as SerialNavigator).serial),
    () => true,
  );
  const [error, setError] = useState("");
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const serialActiveRef = useRef(false);
  const listenersRef = useRef(new Set<SerialLineListener>());

  useEffect(() => {
    return () => {
      serialActiveRef.current = false;
      void readerRef.current?.cancel();
    };
  }, []);

  const subscribe = useCallback((listener: SerialLineListener) => {
    listenersRef.current.add(listener);
    return () => { listenersRef.current.delete(listener); };
  }, []);

  const disconnect = useCallback(async () => {
    serialActiveRef.current = false;
    try { await readerRef.current?.cancel(); } catch { /* The reader may already be closed. */ }
    readerRef.current = null;
    try { await portRef.current?.close(); } catch { /* The device may already be disconnected. */ }
    portRef.current = null;
    setConnection("idle");
  }, []);

  const connect = useCallback(async () => {
    if (serialActiveRef.current || connection === "connecting") return;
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
      serialActiveRef.current = true;
      setConnection("connected");

      const decoder = new TextDecoder();
      let pending = "";
      while (port.readable && serialActiveRef.current) {
        const reader = port.readable.getReader();
        readerRef.current = reader;
        try {
          while (serialActiveRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            pending += decoder.decode(value, { stream: true });
            const lines = pending.split(/\r?\n/);
            pending = lines.pop() ?? "";
            for (const line of lines) {
              for (const listener of listenersRef.current) listener(line);
            }
          }
        } finally {
          reader.releaseLock();
          readerRef.current = null;
        }
        break;
      }
      if (serialActiveRef.current) {
        serialActiveRef.current = false;
        portRef.current = null;
        setConnection("idle");
      }
    } catch (reason) {
      if (!serialActiveRef.current && portRef.current) return;
      if ((reason as Error).name === "NotFoundError") {
        setConnection("idle");
      } else {
        setError((reason as Error).message || "micro:bitへ接続できませんでした。");
        setConnection("error");
      }
    }
  }, [connection]);

  return <SerialContext.Provider value={{ connection, serialSupported, error, connect, disconnect, subscribe }}>
    {children}
  </SerialContext.Provider>;
}

export function useSerial() {
  const value = useContext(SerialContext);
  if (!value) throw new Error("useSerial must be used inside SerialProvider");
  return value;
}

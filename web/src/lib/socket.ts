import { useEffect, useRef, useState } from 'react';

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}`;
}

export type ConnState = 'connecting' | 'open' | 'closed';

/** WebSocket tự kết nối lại (lùi dần, có trần) và gọi onMessage với JSON đã parse. */
export function useJsonSocket<T>(
  path: string | null,
  onMessage: (msg: T) => void,
): { state: ConnState; send: (data: unknown) => void; closeCode: number | null } {
  const [state, setState] = useState<ConnState>('connecting');
  const [closeCode, setCloseCode] = useState<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (!path) return;
    let stopped = false;
    let attempt = 0;
    let timer: number | undefined;

    const connect = () => {
      setState('connecting');
      const ws = new WebSocket(wsUrl(path));
      wsRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        setState('open');
        setCloseCode(null);
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        try {
          handler.current(JSON.parse(ev.data) as T);
        } catch {
          /* bỏ qua tin hỏng */
        }
      };
      ws.onclose = (ev) => {
        setState('closed');
        setCloseCode(ev.code);
        if (stopped || ev.code === 4401) return; // token sai: không thử lại vô ích
        attempt++;
        // Ngẫu nhiên ±50 %: hàng nghìn người xem rớt cùng lúc không ùa vào server cùng một mili-giây.
        timer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)) * (0.5 + Math.random()));
      };
    };
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [path]);

  return {
    state,
    closeCode,
    send: (data) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(data));
    },
  };
}

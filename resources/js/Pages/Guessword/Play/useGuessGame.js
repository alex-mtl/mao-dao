import { useCallback, useEffect, useRef, useState } from 'react';

const FATAL = { 4401: 'auth', 4404: 'no_room', 4410: 'closed' };

/**
 * The browser game's connection (stream-engine/app/web_app.py): asks Laravel for a signed ticket, opens the engine's
 * websocket, sends the ticket and keeps what the engine pushes (state / mine / guess / reject), reconnecting with a
 * growing pause. Same protocol as the Telegram Mini App (docs/games/guessword.md).
 */
export default function useGuessGame(code) {
    const [status, setStatus] = useState('connecting');   // connecting | online | offline | unavailable | auth | no_room | closed
    const [me, setMe] = useState(null);
    const [state, setState] = useState(null);
    const [mine, setMine] = useState([]);
    const [place, setPlace] = useState(0);
    const [feedback, setFeedback] = useState(null);       // {kind: 'guess'|'reject', ...} for the line under the input
    const [clock, setClock] = useState(0);                // engine time - browser time, seconds
    const ws = useRef(null);
    const retry = useRef(0);
    const stopped = useRef(false);
    const timer = useRef(null);
    const roundId = useRef(null);

    const connect = useCallback(async () => {
        clearTimeout(timer.current);
        if (stopped.current) return;
        setStatus((s) => (s === 'online' ? s : 'connecting'));

        let ticket;
        try {
            const r = await fetch(route('guessword.play.ticket', code), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
            if (r.status === 503) return setStatus('unavailable');
            if (r.status === 404) return setStatus('closed');   // deleted meanwhile
            if (!r.ok) throw new Error('ticket');
            ticket = await r.json();
        } catch {
            setStatus('offline');
            timer.current = setTimeout(connect, Math.min(10000, 500 * 2 ** retry.current++));
            return;
        }

        const socket = new WebSocket(ticket.ws);
        ws.current = socket;
        socket.onopen = () => socket.send(JSON.stringify({ ticket: ticket.token }));
        socket.onmessage = (e) => {
            let m;
            try { m = JSON.parse(e.data); } catch { return; }
            if (m.type === 'hello') {
                retry.current = 0;
                setMe(m.me);
                setStatus('online');
            } else if (m.type === 'state') {
                if (m.now) setClock(m.now - Date.now() / 1000);
                if (roundId.current !== null && roundId.current !== m.roundId) {
                    setMine([]);
                    setPlace(0);
                    setFeedback(null);
                }
                roundId.current = m.roundId;
                setState(m);
            } else if (m.type === 'mine') {
                setMine(m.words || []);
                setPlace(m.place || 0);
            } else if (m.type === 'guess') {
                setMine(m.words || []);
                setPlace(m.place || 0);
                setFeedback({ kind: 'guess', word: m.word, rank: m.rank, again: !!m.again, at: Date.now() });
            } else if (m.type === 'reject') {
                setFeedback({ kind: 'reject', reason: m.reason, word: m.word, at: Date.now() });
            }
        };
        socket.onclose = (e) => {
            if (ws.current !== socket) return;
            if (FATAL[e.code]) return setStatus(FATAL[e.code]);
            setStatus('offline');
            timer.current = setTimeout(connect, Math.min(10000, 500 * 2 ** retry.current++));
        };
    }, [code]);

    useEffect(() => {
        stopped.current = false;
        connect();
        const onVisible = () => {
            if (!document.hidden && (!ws.current || ws.current.readyState > 1) && !stopped.current) {
                retry.current = 0;
                connect();
            }
        };
        document.addEventListener('visibilitychange', onVisible);

        return () => {
            stopped.current = true;
            clearTimeout(timer.current);
            document.removeEventListener('visibilitychange', onVisible);
            const s = ws.current;
            ws.current = null;
            s?.close();
        };
    }, [connect, code]);

    const send = useCallback((word) => {
        const s = ws.current;
        if (!s || s.readyState !== 1) return false;
        s.send(JSON.stringify({ word }));
        return true;
    }, []);

    return { status, me, state, mine, place, feedback, clock, send };
}

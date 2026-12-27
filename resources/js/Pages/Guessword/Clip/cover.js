// "Hard round" clip, part 4 of 4: the TikTok cover (1080x1440, 3:4: what TikTok keeps of a cover). The top ten rows of the
// game's table are cut from a real frame shortly before the win, so the colors, avatars and nicknames are exactly what the
// viewers saw; above them "chat failed / can you guess?", below the length of the round. The word itself stays hidden.
import { keyPictures, TABLE } from './build.js';
import { BRAND } from './draw.js';

export const CW = 1080, CH = 1440;
const FONT = (px) => `900 ${px}px "Arial Black", "Segoe UI Emoji", "Noto Color Emoji", Arial, sans-serif`;

// is the game's table on the frame? A thin vertical strip through the rank badges of its top rows: they are bright most of the
// way down (0.66-0.83 of the strip on real frames), the results screen and a just started round are dark there (0.00). A strip,
// not a point per row: the rows move down when the "new word" row is on top
function hasTable(pic) {
    const w = pic.width, h = pic.height, N = 100, cx = new OffscreenCanvas(1, N).getContext('2d', { willReadFrequently: true });
    cx.drawImage(pic, w * (TABLE.x + TABLE.w * 0.045), h * TABLE.y, 1, h * TABLE.row * 8, 0, 0, 1, N);
    const d = cx.getImageData(0, 0, 1, N).data;
    let lit = 0;
    for (let i = 0; i < N; i++) if (Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) > 170) lit++;
    return lit > N / 2;
}

/**
 * The frame of the table a few seconds before the round's end (LIVE s t1: the win or the "nobody guessed"). It must be inside the
 * round: without a table on it, earlier frames are tried; null when none of them has one.
 */
async function tableFrame(src, t0, t1, before) {
    for (let t = t1 - before; t >= Math.max(t0, t1 - before - 40); t -= 5) {
        let frame = null;
        for await (const pic of keyPictures(src, [t])) frame = pic;
        if (frame && hasTable(frame)) return frame;
    }
    return null;
}

/** the table a few seconds before the end of the round [t0, t1] -> the cover canvas, or null: no such frame */
export async function buildCover({ src, t0, t1, before = 8, labels, date, username }) {
    const frame = await tableFrame(src, t0, t1, before);
    if (!frame) return null;
    const cv = new OffscreenCanvas(CW, CH), ctx = cv.getContext('2d');
    ctx.fillStyle = '#0a0019';
    ctx.fillRect(0, 0, CW, CH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const line = (text, y, px, color) => { ctx.font = FONT(px); ctx.fillStyle = color; ctx.fillText(text, CW / 2, y, 1000); };
    line(`${labels.game} · ${date}`, 84, 34, BRAND.cyan);
    line(labels.title1, 195, 64, BRAND.pink);
    line(labels.title2, 355, 112, BRAND.green);
    // the table: 10 rows of the frame, scaled to 1000 px wide, in a frame like the game's
    const x = 40, y = 470, w = 1000;
    ctx.fillStyle = '#05001a';
    ctx.beginPath();
    ctx.roundRect(x, y, w, 694, 26);
    ctx.fill();
    {
        const fw = frame.width, fh = frame.height, sw = fw * TABLE.w, sh = fh * TABLE.row * 10 + fh * 0.003, k = (w - 6) / sw;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x + 3, y + 3, w - 6, 688, 24);
        ctx.clip();
        ctx.drawImage(frame, fw * TABLE.x, fh * TABLE.y - fh * 0.003, sw, sh, x + 3, y + 3, w - 6, sh * k);
        ctx.restore();
    }
    ctx.strokeStyle = '#7a3cff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(x, y, w, 694, 26);
    ctx.stroke();
    line(labels.caption, 1245, 34, '#a99bd0');
    line('@' + String(username || '').toUpperCase(), 1370, 34, BRAND.cyan);
    return cv;
}

const DISPLAY_W = 900;
const DISPLAY_H = 600;

let refImg = null;
let patchData = null;
let isSelectingROI = false;
let startX, startY, currentX, currentY;

const refCanvas = document.getElementById('refCanvas');
const targetCanvas = document.getElementById('targetCanvas');
const refCtx = refCanvas.getContext('2d');
const targetCtx = targetCanvas.getContext('2d');

document.getElementById('refImage').addEventListener('change', handleRefImage);
document.getElementById('targetImage').addEventListener('change', handleTargetImage);
document.getElementById('undoBtn').addEventListener('click', undoSelection);

refCanvas.addEventListener('mousedown', startROI);
refCanvas.addEventListener('mousemove', drawROI);
refCanvas.addEventListener('mouseup', endROI);

function resizeForDisplay(img) {
    const scale = Math.min(DISPLAY_W / img.width, DISPLAY_H / img.height, 1.0);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(img.width * scale);
    canvas.height = Math.floor(img.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { canvas, scale };
}

function getCanvasMousePos(canvas, evt) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
        x: (evt.clientX - rect.left) * scaleX,
        y: (evt.clientY - rect.top) * scaleY
    };
}

function handleRefImage(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => {
        const img = new Image();
        img.onload = () => {
            refImg = img;
            const { canvas } = resizeForDisplay(img);
            refCanvas.width = canvas.width;
            refCanvas.height = canvas.height;
            refCtx.drawImage(canvas, 0, 0);
            patchData = null;
            document.getElementById('targetImage').disabled = true;
            document.getElementById('undoBtn').disabled = true;
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function startROI(e) {
    if (!refImg || patchData) return;
    isSelectingROI = true;
    const p = getCanvasMousePos(refCanvas, e);
    startX = p.x;
    startY = p.y;
}

function drawROI(e) {
    if (!isSelectingROI) return;
    const p = getCanvasMousePos(refCanvas, e);
    currentX = p.x;
    currentY = p.y;

    refCtx.clearRect(0, 0, refCanvas.width, refCanvas.height);
    const { canvas } = resizeForDisplay(refImg);
    refCtx.drawImage(canvas, 0, 0);

    refCtx.strokeStyle = '#386ed8ff';
    refCtx.lineWidth = 2;
    refCtx.strokeRect(startX, startY, currentX - startX, currentY - startY);
}

function endROI(e) {
    if (!isSelectingROI) return;
    isSelectingROI = false;

    const p = getCanvasMousePos(refCanvas, e);
    currentX = p.x;
    currentY = p.y;

    const x = Math.min(startX, currentX);
    const y = Math.min(startY, currentY);
    const w = Math.abs(currentX - startX);
    const h = Math.abs(currentY - startY);
    if (w < 10 || h < 10) return;

    const { scale } = resizeForDisplay(refImg);
    const ox = Math.floor(x / scale);
    const oy = Math.floor(y / scale);
    const ow = Math.floor(w / scale);
    const oh = Math.floor(h / scale);

    const temp = document.createElement('canvas');
    temp.width = refImg.width;
    temp.height = refImg.height;
    const tctx = temp.getContext('2d');
    tctx.drawImage(refImg, 0, 0);

    patchData = {
        imageData: tctx.getImageData(ox, oy, ow, oh),
        width: ow,
        height: oh
    };

    refCtx.clearRect(0, 0, refCanvas.width, refCanvas.height);
    const { canvas } = resizeForDisplay(refImg);
    refCtx.drawImage(canvas, 0, 0);

    refCtx.strokeStyle = '#48df1bff';
    refCtx.lineWidth = 3;
    refCtx.strokeRect(x, y, w, h);

    document.getElementById('targetImage').disabled = false;
    document.getElementById('undoBtn').disabled = false;
}

function undoSelection() {
    patchData = null;
    targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
}

function handleTargetImage(e) {
    if (!patchData) return;
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => {
        const img = new Image();
        img.onload = () => performMatching(img);
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

/* ================= MATCHING ================= */

function edgeMap(img) {
    const g = new Uint8Array(img.width * img.height);
    for (let i = 0; i < img.data.length; i += 4)
        g[i / 4] = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];

    const e = new Uint8Array(img.width * img.height);
    for (let y = 1; y < img.height - 1; y++)
        for (let x = 1; x < img.width - 1; x++) {
            const i = y * img.width + x;
            const gx = g[i + 1] - g[i - 1];
            const gy = g[i + img.width] - g[i - img.width];
            if (Math.hypot(gx, gy) > 80) e[i] = 255;
        }
    return e;
}

function distanceTransform(e, w, h) {
    const d = new Float32Array(w * h).fill(1e9);
    for (let i = 0; i < e.length; i++) if (e[i]) d[i] = 0;
    for (let y = 1; y < h; y++)
        for (let x = 1; x < w; x++)
            d[y * w + x] = Math.min(d[y * w + x], d[y * w + x - 1] + 1, d[(y - 1) * w + x] + 1);
    for (let y = h - 2; y >= 0; y--)
        for (let x = w - 2; x >= 0; x--)
            d[y * w + x] = Math.min(d[y * w + x], d[y * w + x + 1] + 1, d[(y + 1) * w + x] + 1);
    return d;
}

function rotateImageData(img, angle) {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.translate(img.width / 2, img.height / 2);
    ctx.rotate(angle * Math.PI / 180);
    ctx.translate(-img.width / 2, -img.height / 2);
    ctx.putImageData(img, 0, 0);
    return ctx.getImageData(0, 0, img.width, img.height);
}

function chamferMatchFast(patch, scene) {
    const ep = edgeMap(patch);
    const es = edgeMap(scene);
    const dist = distanceTransform(es, scene.width, scene.height);

    const pts = [];
    for (let i = 0; i < ep.length; i++)
        if (ep[i]) pts.push({ x: i % patch.width, y: (i / patch.width) | 0 });

    if (pts.length < 60) return { score: null, loc: null };

    let best = { score: 1e9, loc: null };
    for (let y = 0; y < scene.height - patch.height; y += 10)
        for (let x = 0; x < scene.width - patch.width; x += 10) {
            let s = 0;
            for (const p of pts)
                s += dist[(y + p.y) * scene.width + (x + p.x)];
            s /= pts.length;
            if (s < best.score) best = { score: s, loc: { x, y } };
        }
    return best;
}

function performMatching(targetImg) {
    const c = document.createElement('canvas');
    c.width = targetImg.width;
    c.height = targetImg.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(targetImg, 0, 0);
    const tData = ctx.getImageData(0, 0, c.width, c.height);

    let best = { score: 1e9, loc: null, angle: 0 };

    for (let a = -20; a <= 20; a += 5) {
        const rot = rotateImageData(patchData.imageData, a);
        const r = chamferMatchFast(rot, tData);
        if (r.score !== null && r.score < best.score)
            best = { ...r, angle: a };
    }

    const { canvas, scale } = resizeForDisplay(targetImg);
    targetCanvas.width = canvas.width;
    targetCanvas.height = canvas.height;
    targetCtx.drawImage(canvas, 0, 0);

    const x = best.loc.x * scale;
    const y = best.loc.y * scale;
    const w = patchData.width * scale;
    const h = patchData.height * scale;

    /* 🔥 ROTATED GREEN BOX 🔥 */
    targetCtx.save();
    targetCtx.translate(x + w / 2, y + h / 2);
    targetCtx.rotate(best.angle * Math.PI / 180);
    targetCtx.strokeStyle = '#00e50fff';
    targetCtx.lineWidth = 3;
    targetCtx.strokeRect(-w / 2, -h / 2, w, h);
    targetCtx.restore();
}

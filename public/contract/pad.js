// 指やペンで書ける署名欄（ライブラリなし）
export function createPad(canvas, onChange) {
  const ctx = canvas.getContext("2d");
  let strokes = [], cur = null;

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }
  function redraw() {
    const r = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111"; ctx.lineWidth = 2.6;
    for (const s of strokes) drawStroke(ctx, s);
  }
  function drawStroke(c, s) {
    c.beginPath();
    s.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    if (s.length === 1) c.lineTo(s[0].x + 0.1, s[0].y + 0.1);
    c.stroke();
  }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    cur = [pos(e)]; strokes.push(cur); redraw(); onChange && onChange();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!cur) return;
    e.preventDefault();
    cur.push(pos(e)); redraw();
  });
  const end = () => { if (cur) { cur = null; onChange && onChange(); } };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  window.addEventListener("resize", () => { if (!cur) size(); });
  size();

  return {
    isEmpty: () => strokes.reduce((n, s) => n + s.length, 0) < 6,
    clear: () => { strokes = []; redraw(); onChange && onChange(); },
    // 書いた部分だけを切り出し、白い背景のPNGにする（幅は最大600px）
    toPng() {
      const pts = strokes.flat();
      if (!pts.length) return "";
      const pad = 10;
      const minX = Math.min(...pts.map((p) => p.x)) - pad, maxX = Math.max(...pts.map((p) => p.x)) + pad;
      const minY = Math.min(...pts.map((p) => p.y)) - pad, maxY = Math.max(...pts.map((p) => p.y)) + pad;
      const w = maxX - minX, h = maxY - minY;
      const scale = Math.min(2, 600 / w);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(w * scale)); out.height = Math.max(1, Math.round(h * scale));
      const o = out.getContext("2d");
      o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height);
      o.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
      o.lineCap = "round"; o.lineJoin = "round"; o.strokeStyle = "#111"; o.lineWidth = 2.6;
      for (const s of strokes) drawStroke(o, s);
      return out.toDataURL("image/png");
    }
  };
}

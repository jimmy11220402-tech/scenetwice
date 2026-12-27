// Draws the result as one tall picture to save or share. Real frames only, no file names.
(function (root) {
  "use strict";

  const W = 1080;
  const H = 1350;
  const EDGE = 64;
  const DISPLAY = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif';
  const PLAIN = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
  const ADDRESS = "jimmy11220402-tech.github.io/scenetwice";

  // big: "12 of 20", line: "videos share scenes",
  // rows: up to 2 of { label, pictures }, with up to 4 pictures each. A row of 1 or 2
  // is shown big on its own.
  function draw({ big, line, rows, found }) {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const pen = canvas.getContext("2d");
    const text = (words, x, y, size, color, font = DISPLAY, weight = 600) => {
      do pen.font = `${weight} ${size}px ${font}`;
      while (pen.measureText(words).width > W - x - EDGE && (size -= 2) > 20);
      pen.fillStyle = color;
      pen.fillText(words, x, y);
    };
    pen.fillStyle = "#dcdfe1";
    pen.fillRect(0, 0, W, H);
    pen.textBaseline = "alphabetic";
    text(big, EDGE - 6, 198, 176, found ? "#b0126a" : "#0a6549");
    text(line, EDGE, 272, 60, "#171b1e");

    const full = rows.filter((row) => row.pictures.length);
    const shown = full.slice(0, full[0]?.pictures.length > 2 ? 2 : 1);
    const gap = 16;
    const across = Math.min(4, Math.max(...shown.map((row) => row.pictures.length)));
    const boxW = (W - EDGE * 2 - gap * (across - 1)) / across;
    const boxH = shown.length === 1 ? 760 : 350;
    let y = 330;
    for (const row of shown) {
      text(row.label, EDGE, y + 32, 36, "#171b1e", PLAIN, 400);
      y += 52;
      // Wide videos make short pictures. Keep their shape, side by side.
      row.pictures.slice(0, 4).forEach((picture, n) => {
        const scale = Math.min(boxW / picture.width, boxH / picture.height);
        const [w, h] = [picture.width * scale, picture.height * scale];
        pen.drawImage(picture, EDGE + n * (w + gap), y, w, h);
      });
      y += boxH + 24;
    }

    pen.fillStyle = "#171b1e";
    pen.fillRect(0, H - 164, W, 164);
    text("Check your videos free with SceneTwice", EDGE, H - 92, 50, "#fff");
    text(ADDRESS, EDGE, H - 42, 36, "#dcdfe1", PLAIN, 400);
    return canvas;
  }

  const toFile = (canvas) =>
    new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(new File([blob], "scenetwice-result.png", { type: "image/png" })) : reject(new Error("no picture"))), "image/png")
    );

  root.SceneTwiceCard = { draw, toFile };
})(globalThis);

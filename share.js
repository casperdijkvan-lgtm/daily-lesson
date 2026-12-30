// Draws a lesson as an image: 4:5 like a social post, taller only when the text doesn't fit.
function lessonImage(text) {
  const W = 1080, pad = 112, mark = 150, serif = "ui-serif, Georgia, serif";
  const canvas = document.createElement("canvas"), c = canvas.getContext("2d");

  let cut; // a word had to be broken
  const wrap = (size, width) => {
    cut = false;
    c.font = `${size}px ${serif}`;
    return text.trim().split("\n").flatMap((paragraph) => {
      const lines = [""];
      for (let word of paragraph.split(/\s+/)) {
        const longer = lines.at(-1) ? lines.at(-1) + " " + word : word;
        if (c.measureText(longer).width <= width) { lines[lines.length - 1] = longer; continue; }
        if (lines.at(-1)) lines.push("");
        while (c.measureText(word).width > width) { // a link, for example
          cut = true;
          let n = word.length;
          while (n > 1 && c.measureText(word.slice(0, n)).width > width) n--;
          lines[lines.length - 1] = word.slice(0, n);
          lines.push("");
          word = word.slice(n);
        }
        lines[lines.length - 1] = word;
      }
      return lines;
    });
  };

  let size = 116, width = W - 2 * pad, lines;
  const height = () => mark + lines.length * size * 1.42;
  while ((lines = wrap(size, width)), (cut || height() > 1350 - 2 * pad) && size > 38) size -= 2;
  // Lines of about the same length, so a short quote doesn't end in one lonely word.
  if (lines.length < 9) for (let w = width - 10, l; (l = wrap(size, w)).length === lines.length && !cut && w > width / 2; w -= 10) lines = l;

  canvas.width = W;
  const H = canvas.height = Math.ceil(Math.max(1350, height() + 2 * pad));
  const fill = c.createLinearGradient(0, 0, W * .5, H);
  fill.addColorStop(0, "#c96a49");
  fill.addColorStop(1, "#8a3520");
  c.fillStyle = fill;
  c.fillRect(0, 0, W, H);
  // A low sun in the corner.
  c.fillStyle = "rgb(255 214 170 / .1)";
  for (const r of [620, 450, 290]) { c.beginPath(); c.arc(W - 60, 40, r, 0, 7); c.fill(); }

  const top = (H - height()) / 2;
  c.fillStyle = "#ffcfae";
  c.font = "240px Georgia, serif";
  c.fillText("\u201C", pad - 14, top + 178);
  c.fillStyle = "#fff6ee";
  c.font = `${size}px ${serif}`;
  lines.forEach((line, i) => c.fillText(line, pad, top + mark + (i + 1) * size * 1.42 - size * .4));
  return canvas;
}

async function shareLesson(text, title) {
  // Not toBlob: iPhones only open the share sheet directly from the tap.
  const png = keyBytes(lessonImage(text).toDataURL("image/png").split(",")[1]);
  const file = new File([png], (title.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "lesson") + ".png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== "AbortError") throw e; } // closed without sharing
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  say("Image saved to your downloads.");
}

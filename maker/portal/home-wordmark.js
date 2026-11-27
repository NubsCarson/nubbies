const glyphs = {
  N: ["1100011","1110011","1110011","1101011","1101011","1100111","1100111","1100011","1100011"],
  U: ["1100011","1100011","1100011","1100011","1100011","1100011","1100011","1100011","0111110"],
  B: ["1111110","1100011","1100011","1100011","1111110","1100011","1100011","1100011","1111110"],
  I: ["1111111","0011100","0011100","0011100","0011100","0011100","0011100","0011100","1111111"],
  E: ["1111111","1100000","1100000","1100000","1111110","1100000","1100000","1100000","1111111"],
  S: ["0111111","1100000","1100000","1100000","0111110","0000011","0000011","0000011","1111110"],
};
const word = "NUBBIES";
const canvas = document.querySelector(".pixel-wordmark");
const ctx = canvas.getContext("2d");
const front = [];
const depth = 9;
const margin = 4;
const letterWidth = 16;
const face = ["#ffffe3","#f1fbd1","#e6fac2","#dbf9b9","#cef2b6","#bcecd0","#a4e2ce","#90d7c6","#78c5bf"];
const sides = ["#142f47","#1d4664","#24597b","#246287","#2b6588","#316d8b","#387691","#3a8196","#4590a0"];
for (const [index, letter] of [...word].entries()) {
  for (const [row, line] of glyphs[letter].entries()) {
    for (const [column, bit] of [...line].entries()) {
      if (bit === "1") {
        const x = margin + letterWidth * index + column * 2 + Math.floor((8 - row) / 3);
        front.push({ x, y: margin + row * 2, row, index });
      }
    }
  }
}

if (ctx) {
  canvas.width = letterWidth * word.length + margin * 2 + depth;
  canvas.height = 18 + margin * 2 + depth;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const lift = new Int8Array(word.length);
  let frame = 0;
  let last = -Infinity;

  function draw(time) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < word.length; index++)
      lift[index] = time === null ? 0 : Math.round(1.2 * Math.sin(time * .0024 - index * .48));
    const sweep = time === null ? -30 : (time % 6300) / 2600 * (canvas.width + 32) - 16;
    ctx.fillStyle = "#152e49";
    for (let z = depth; z >= 0; z--)
      for (const {x,y,index} of front) ctx.fillRect(x + z - 1, y + lift[index] + z - 1, 4, 4);
    for (let z = depth; z >= 1; z--) {
      ctx.fillStyle = sides[depth - z];
      for (const {x,y,index} of front) ctx.fillRect(x + z, y + lift[index] + z, 2, 2);
    }
    for (const {x,y,row,index} of front) {
      const flash = Math.abs(x - y * .45 - sweep);
      ctx.fillStyle = flash < 3 ? "#ffffed" : flash < 7 ? face[Math.max(0,row - 3)] : face[row];
      ctx.fillRect(x,y + lift[index],2,2);
    }
  }

  function animate(time) {
    if (time - last >= 90) {
      draw(time);
      last = time;
    }
    frame = requestAnimationFrame(animate);
  }

  function syncMotion() {
    cancelAnimationFrame(frame);
    if (reduced.matches || document.hidden) {
      draw(null);
      return;
    }
    frame = requestAnimationFrame(animate);
  }

  draw(null);
  canvas.hidden = false;
  document.querySelector("h1").classList.add("wordmark-ready");
  reduced.addEventListener("change", syncMotion);
  document.addEventListener("visibilitychange", syncMotion);
  syncMotion();
}

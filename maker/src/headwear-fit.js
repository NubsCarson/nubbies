// Fit the overlapping layers without changing the hat art or its placement.
export function fitHeadwearLayers(layers, { Headwear, Hair }) {
  const tuckBraids = Headwear === "mcdonalds-crew-cap" && Hair === "butter-blonde-braids";
  const coverCrown = Headwear === "chillhouse-cottage-cap";
  if (!tuckBraids && !coverCrown) return;

  const hat = layers.get("Headwear");
  const width = hat.width;
  const height = 500; // Both registered hats end above this row on the 1254px canvas.
  const alpha = hat.getContext("2d").getImageData(0, 0, width, height).data;
  const top = new Int16Array(width).fill(-1);
  const bottom = new Int16Array(width).fill(-1);
  let left = width, right = -1;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (alpha[(y * width + x) * 4 + 3] < 192) continue;
      if (top[x] < 0) top[x] = y;
      bottom[x] = y;
      left = Math.min(left, x);
      right = x;
    }
  }
  if (right < left) return;

  const mask = new OffscreenCanvas(width, height);
  const context = mask.getContext("2d");
  const pixels = context.createImageData(width, height);
  const rightBrim = right - 18; // Tuck the braid under the curve before the brim's tip.
  for (let x = 0; x < width; x++) {
    let edge;
    if (coverCrown) {
      if (top[x] < 0) continue;
      edge = top[x] + 1;
    } else {
      if (x >= left && x <= rightBrim) continue;
      const brim = x < left ? left : rightBrim;
      edge = bottom[brim] + Math.abs(x - brim) * 2;
    }
    for (let y = 0; y < Math.min(edge, height); y++) {
      pixels.data[(y * width + x) * 4 + 3] = Math.min(255, (edge - y) * 127);
    }
  }
  context.putImageData(pixels, 0, 0);

  for (const name of coverCrown ? ["Base", "Expression"] : ["Hair"]) {
    const layer = layers.get(name);
    if (!layer) continue;
    const layerContext = layer.getContext("2d");
    layerContext.save();
    layerContext.globalCompositeOperation = "destination-out";
    layerContext.drawImage(mask, 0, 0);
    layerContext.restore();
  }
}

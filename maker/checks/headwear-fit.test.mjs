import assert from "node:assert/strict";
import test from "node:test";
import { crownTuckMask, headwearMaskHeight } from "../src/headwear-fit.js";

test("hair meets a curved brim at both temples without a projected skin gap", () => {
  const width = 128;
  const hat = new Uint8ClampedArray(width * headwearMaskHeight * 4);
  const opacity = (x, y) => (y * width + x) * 4 + 3;
  const hem = x => 200 + Math.min(x - 18, 110 - x, 30);
  for (let x = 18; x <= 110; x++) {
    for (let y = 100; y <= hem(x); y++) hat[opacity(x, y)] = 255;
  }
  const mask = crownTuckMask(hat, width);
  for (let x = 18; x <= 110; x++) {
    assert.equal(mask[opacity(x, hem(x) - 8)], 255);
    assert.equal(mask[opacity(x, hem(x) + 1)], 0);
  }
  assert.equal(mask[opacity(15, 105)], 255);
});

"use strict";

window.Runner.sprites = function ($) {
  // Regions in the supplied 1672 × 941 concept sheet, in original pixels.
  const art = $("art");
  const regions = {
    white: [339, 151, 70, 61],
    black: [864, 99, 71, 62],
    headphones: [752, 164, 61, 46],
    vending: [1106, 207, 87, 139],
    party: [666, 788, 70, 46],
    low: [385, 308, 81, 37],
    medium: [524, 277, 82, 68],
    high: [762, 249, 78, 96],
    cloud: [54, 117, 136, 46],
    tree: [48, 205, 106, 91],
    crown: [1432, 528, 61, 41],
  };
  const sprites = { uniform: $("uniform") };

  // Only clear light pixels connected to the perimeter of each tile.
  function cutout([left, top, w, h], threshold) {
    const tile = document.createElement("canvas");
    tile.width = w;
    tile.height = h;
    const brush = tile.getContext("2d");
    brush.drawImage(art, left, top, w, h, 0, 0, w, h);
    const pixels = brush.getImageData(0, 0, w, h);
    const stack = [];
    function visit(i) {
      if (pixels.data[i * 4 + 3] && pixels.data[i * 4] > threshold) {
        pixels.data[i * 4 + 3] = 0;
        stack.push(i);
      }
    }
    for (let x = 0; x < w; x++) {
      visit(x);
      visit((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      visit(y * w);
      visit(y * w + w - 1);
    }
    while (stack.length) {
      const i = stack.pop();
      if (i % w) visit(i - 1);
      if (i % w < w - 1) visit(i + 1);
      visit(i - w);
      visit(i + w);
    }
    brush.putImageData(pixels, 0, 0);
    return tile;
  }

  function prepareArt() {
    for (const [name, box] of Object.entries(regions)) {
      sprites[name] = cutout(box, ["tree", "cloud"].includes(name) ? 238 : 132);
    }
    colorCampus();
    const tree = sprites.tree.getContext("2d");
    tree.clearRect(0, 60, 22, 31);
    tree.clearRect(22, 79, 17, 12);
    document.querySelector(".crown").style.setProperty("--crown", "url(" + sprites.crown.toDataURL() + ")");
    // The same airborne pose as frame 6 on the track.
    const runner = $("award-runner");
    runner.getContext("2d").drawImage($("runner"), 887, 444, 443, 443, 0, 0, runner.width, runner.height);
    for (const icon of document.querySelectorAll("[data-icon]")) {
      const tile = sprites[icon.dataset.icon];
      icon.width = 120;
      icon.height = 100;
      const scale = Math.min(120 / tile.width, 100 / tile.height);
      const w = tile.width * scale;
      const h = tile.height * scale;
      icon.getContext("2d").drawImage(tile, (120 - w) / 2, (100 - h) / 2, w, h);
    }

  }

  // Map the original sprite tones once at load time.
  function tint(tile, stops) {
    const pen = tile.getContext("2d");
    const pixels = pen.getImageData(0, 0, tile.width, tile.height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const color = stops.find(([limit]) => data[i] <= limit)[1];
      data[i] = color >> 16;
      data[i + 1] = (color >> 8) & 255;
      data[i + 2] = color & 255;
    }
    pen.putImageData(pixels, 0, 0);
  }

  function colorCampus() {
    const wall = [
      [85, 0x142455],
      [155, 0x47599f],
      [187, 0x748ad0],
      [218, 0xabbaf7],
      [255, 0xedf4ff],
    ];
    for (const name of ["low", "medium", "high"]) tint(sprites[name], wall);
    tint(sprites.tree, [
      [165, 0x187d67],
      [185, 0x23a96d],
      [202, 0x61c955],
      [218, 0xace54e],
      [255, 0xeaff85],
    ]);
    tint(sprites.cloud, [
      [186, 0x9be1ff],
      [255, 0xffffff],
    ]);
    tint(sprites.vending, [
      [80, 0x20285b],
      [150, 0xe43570],
      [190, 0x45c5fb],
      [238, 0xff86af],
      [255, 0xffe9f3],
    ]);
    tint(sprites.headphones, [
      [85, 0x23183f],
      [175, 0xf74292],
      [255, 0xffa2dd],
    ]);
    tint(sprites.crown, [
      [120, 0x6a3914],
      [255, 0xffcd34],
    ]);
    tint(sprites.party, [
      [95, 0x23306b],
      [190, 0xff4594],
      [255, 0xffda39],
    ]);
  }

  return { art, sprites, prepareArt };
};

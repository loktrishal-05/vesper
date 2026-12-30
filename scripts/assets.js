const fs = require("node:fs");
const { Resvg } = require("@resvg/resvg-js");
for (const [source, target, width] of [
  ["assets/icon.svg", "assets/tray.png", 36],
  ["assets/icon.svg", "assets/icon.png", 1024],
]) {
  const svg = new Resvg(fs.readFileSync(source), {
    fitTo: { mode: "width", value: width },
    font: { defaultFontFamily: "Arial" },
  });
  fs.writeFileSync(target, svg.render().asPng());
}
const banner = "docs/vesper/hero.svg";
const artwork = fs.readFileSync("assets/vesper-hero.jpg").toString("base64");
const cover = new Resvg(
  fs
    .readFileSync(banner, "utf8")
    .replace(
      "../../assets/vesper-hero.jpg",
      `data:image/jpeg;base64,${artwork}`,
    ),
);
fs.writeFileSync("docs/vesper/banner.png", cover.render().asPng());

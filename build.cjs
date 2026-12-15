const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const files = [
  "evohome-plus-editor.js",
  "evohome-mode-card.js",
  "evohome-zone-card.js",
  "evohome-schedule-card.js",
];
const bundle = "// Evohome Plus Cards v1.6.0\n" + files.map((file) => {
  const source = fs.readFileSync(path.join(root, "src", file), "utf8").replace(/\r\n/g, "\n");
  return `// ${file}\n{\n${source.trimEnd()}\n}\n`;
}).join("\n");
const output = path.join(root, "dist", "evohome-plus-cards.js");

if (process.argv.includes("--check")) {
  if (!fs.existsSync(output) || fs.readFileSync(output, "utf8").replace(/\r\n/g, "\n") !== bundle) {
    console.error("Card bundle is out of date. Run node build.cjs.");
    process.exitCode = 1;
  }
} else {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, bundle);
}

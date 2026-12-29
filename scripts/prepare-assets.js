const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.join(__dirname, "..");
const PHOTO = path.join(ROOT, "assets", "gudauri-ski.jpg");
const PUBLIC = path.join(ROOT, "public");
const BRAND_PAGE = "/tmp/snap-brand/page-9.png";

async function writeWebp() {
  fs.mkdirSync(PUBLIC, { recursive: true });
  await sharp(PHOTO)
    .webp({ quality: 86, effort: 5 })
    .toFile(path.join(PUBLIC, "winter-bg.webp"));
}

async function extractSnapLogo() {
  const pad = 16;
  const left = 551 - pad;
  const top = 186 - pad;
  const width = 966 - 551 + 1 + pad * 2;
  const height = 356 - 186 + 1 + pad * 2;

  const { data, info } = await sharp(BRAND_PAGE)
    .extract({ left, top, width, height })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const dist = Math.abs(r - 22) + Math.abs(g - 51) + Math.abs(b - 111);
    const alpha = dist < 36 ? 0 : Math.min(255, Math.round((dist - 36) * 4));
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = alpha;
  }

  await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toFile(path.join(PUBLIC, "snap-community.png"));
}

async function extractWhiteRabbitLogo() {
  const pad = 10;
  const left = 424 - pad;
  const top = 179 - pad;
  const width = 547 - 424 + 1 + pad * 2;
  const height = 318 - 179 + 1 + pad * 2;

  const { data, info } = await sharp(PHOTO)
    .extract({ left, top, width, height })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const brightness = (r + g + b) / 3;
    const neutral = Math.abs(r - g) < 36 && Math.abs(g - b) < 42;
    let alpha = 0;
    if (neutral && brightness > 168) {
      alpha = Math.min(255, Math.round((brightness - 168) * 5.2));
    }
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = alpha;
  }

  await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .resize({ width: info.width * 4, kernel: "lanczos3" })
    .png()
    .toFile(path.join(PUBLIC, "white-rabbit.png"));
}

async function main() {
  await writeWebp();
  await extractSnapLogo();
  await extractWhiteRabbitLogo();
  const webp = await sharp(path.join(PUBLIC, "winter-bg.webp")).metadata();
  console.log("winter-bg.webp", webp.format, webp.width, webp.height);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import qrcode from "qrcode-generator";

/** Blank modules on every side. Scanners need four to find a printed code. */
const QUIET_ZONE = 4;

/**
 * The code for one address, quiet zone included: `true` is a black square.
 * Error correction M survives about 15% damage, which suits paper.
 */
export function qrCodeModules(address: string): boolean[][] {
  const code = qrcode(0, "M");
  code.addData(address);
  code.make();
  const count = code.getModuleCount();
  const inside = (index: number) => index >= 0 && index < count;
  return Array.from({ length: count + QUIET_ZONE * 2 }, (_, y) =>
    Array.from({ length: count + QUIET_ZONE * 2 }, (_, x) => {
      const row = y - QUIET_ZONE;
      const column = x - QUIET_ZONE;
      return inside(row) && inside(column) && code.isDark(row, column);
    })
  );
}

/** One SVG path over the black squares, one unit per square. */
export function qrCodePath(modules: boolean[][]): string {
  return modules.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
}

/** The SVG file. Always black on white, so it scans whatever it is placed on. */
export function qrCodeSvg(modules: boolean[][]): string {
  const size = modules.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="1200" height="1200" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${qrCodePath(modules)}" fill="#000"/></svg>`;
}

/** The PNG file, at least 1200 pixels wide with whole-pixel squares. */
export function qrCodePng(modules: boolean[][]): Promise<Blob> {
  const scale = Math.ceil(1200 / modules.length);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = modules.length * scale;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("This browser cannot draw the PNG."));
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) context.fillRect(x * scale, y * scale, scale, scale);
    })
  );
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("This browser cannot save the PNG."))), "image/png")
  );
}

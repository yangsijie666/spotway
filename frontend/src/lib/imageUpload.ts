/**
 * Compresses an image File client-side to at most `maxSide` px JPEG Blob
 * before streaming to POST /api/v1/media (matching backend 10 MB limit).
 * Falls back to returning the original File if canvas encoding is unavailable.
 */
export async function compressImageToBlob(
  file: File,
  maxSide = 1280,
  quality = 0.84,
): Promise<{ blob: Blob; filename: string }> {
  const defaultRes = { blob: file, filename: file.name || "upload.jpg" };
  if (typeof window === "undefined" || typeof document === "undefined") {
    return defaultRes;
  }
  try {
    const probe = document.createElement("canvas");
    if (!probe || typeof probe.toBlob !== "function" || !probe.getContext?.("2d")) {
      return defaultRes;
    }
  } catch {
    return defaultRes;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { blob: Blob; filename: string }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res);
    };
    const fallback = () => finish(defaultRes);
    const timer = window.setTimeout(fallback, 2000);

    try {
      const reader = new FileReader();
      reader.onerror = fallback;
      reader.onload = () => {
        const src = String(reader.result || "");
        if (!src) {
          fallback();
          return;
        }
        const img = new Image();
        img.onerror = fallback;
        img.onload = () => {
          if (!img.width || !img.height) {
            fallback();
            return;
          }
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx || typeof canvas.toBlob !== "function") {
            fallback();
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                fallback();
                return;
              }
              const base = (file.name || "upload").replace(/\.[^.]+$/, "");
              finish({ blob, filename: `${base}.jpg` });
            },
            "image/jpeg",
            quality,
          );
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    } catch {
      fallback();
    }
  });
}

export interface DemoPhotoDescriptor {
  url: string;
  filename: string;
  exifHint: string;
}

/**
 * 12 real editorial studio photographs & OpenCV degradations bundled in /public/demo/
 * so any visitor on Vercel can run Picksel's live CV engine in 1 click.
 * Zero metrics are hardcoded — every score is computed live on these pixels.
 */
export const DEMO_SHOOT_FILES: DemoPhotoDescriptor[] = [
  { url: "/demo/portrait_sharp.jpg", filename: "DSCF4819.JPG", exifHint: "85mm · f/1.8 · 1/500s · ISO 200" },
  { url: "/demo/portrait_over.jpg", filename: "DSCF4821.JPG", exifHint: "85mm · f/1.8 · 1/125s · ISO 800" },
  { url: "/demo/portrait_blur.jpg", filename: "DSCF4822.JPG", exifHint: "85mm · f/1.8 · 1/15s · ISO 1600" },
  { url: "/demo/portrait_under.jpg", filename: "DSCF4825.JPG", exifHint: "85mm · f/4.0 · 1/2000s · ISO 100" },
  { url: "/demo/portrait_offcenter.jpg", filename: "DSCF4826.JPG", exifHint: "50mm · f/2.2 · 1/400s · ISO 400" },
  { url: "/demo/portrait_poor.jpg", filename: "DSCF4831.JPG", exifHint: "85mm · f/2.8 · 1/60s · ISO 12800" },
  { url: "/demo/01_arch_bagus.jpg", filename: "DSCF4828.JPG", exifHint: "35mm · f/2.0 · 1/640s · ISO 200" },
  { url: "/demo/02_coast_bagus.jpg", filename: "DSCF4833.JPG", exifHint: "50mm · f/2.8 · 1/800s · ISO 160" },
  { url: "/demo/03_still_sharp.jpg", filename: "DSCF4834.JPG", exifHint: "90mm · f/2.8 · 1/320s · ISO 200" },
  { url: "/demo/04_evening_blur.jpg", filename: "DSCF4835.JPG", exifHint: "35mm · f/1.4 · 1/20s · ISO 3200" },
  { url: "/demo/05_arch_overexposed.jpg", filename: "DSCF4838.JPG", exifHint: "35mm · f/2.0 · 1/60s · ISO 800" },
  { url: "/demo/06_coast_underexposed.jpg", filename: "DSCF4840.JPG", exifHint: "50mm · f/5.6 · 1/4000s · ISO 100" },
];

export async function fetchDemoShootFiles(): Promise<Array<{ file: File; exifHint: string }>> {
  const results = await Promise.all(
    DEMO_SHOOT_FILES.map(async (item) => {
      const res = await fetch(item.url);
      if (!res.ok) throw new Error(`Gagal memuat contoh foto ${item.filename}`);
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: "image/jpeg" });
      return { file, exifHint: item.exifHint };
    })
  );
  return results;
}

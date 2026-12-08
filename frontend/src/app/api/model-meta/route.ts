import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    app: "Picksel Optical Culling Studio",
    categories: ["blur", "off_center", "poor_quality", "overexposed", "underexposed"],
    compositionModes: ["center", "thirds", "free"],
    featureCount: 24,
    engines: {
      browser: {
        id: "browser_cv_v2_local",
        description: "Client-side Canvas CV feature extraction + IndexedDB + client ZIP export (100% private, zero upload limits).",
      },
      fastapi: {
        id: "fastapi_python_ml",
        description: "Optional local/self-hosted FastAPI backend running trained scikit-learn Random Forest / SVM models + HEIC decoding.",
      },
    },
  });
}

import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    app: "Picksel",
    deployment: "vercel-hybrid-local-first",
    localPrivacy: true,
    supportedEngines: ["browser_cv_v2_local", "fastapi_python_ml"],
  });
}

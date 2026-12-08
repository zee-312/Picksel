"use client";

interface HistogramChartProps {
  bins: number[];
  clippedHighlightsPct?: number;
  darkPixelsPct?: number;
}

export function HistogramChart({
  bins,
  clippedHighlightsPct,
  darkPixelsPct,
}: HistogramChartProps) {
  if (!bins || bins.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center rounded border border-darkroom-700 bg-darkroom-900 font-mono text-[10px] text-[#757068]">
        HISTOGRAM BELUM TERSEDIA
      </div>
    );
  }

  const maxVal = Math.max(1, ...bins);
  const width = 320;
  const height = 84;
  const barW = width / bins.length;

  const clipPct = typeof clippedHighlightsPct === "number" ? clippedHighlightsPct * 100 : null;
  const darkPct = typeof darkPixelsPct === "number" ? darkPixelsPct * 100 : null;

  return (
    <div className="rounded border border-darkroom-700 bg-darkroom-900 p-2.5">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px]">
        <span className="text-[#8E8880]">HISTOGRAM LUMINANSI</span>
        {clipPct !== null && clipPct >= 5 ? (
          <span className="text-vermilion-500">CLIP &gt;250: {clipPct.toFixed(1)}%</span>
        ) : darkPct !== null && darkPct >= 35 ? (
          <span className="text-[#A7A2C8]">DARK &lt;40: {darkPct.toFixed(1)}%</span>
        ) : (
          <span className="text-[#757068]">0 — 255</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-20 w-full"
        role="img"
        aria-label="Histogram luminansi foto"
      >
        <line x1={width * (40 / 256)} y1={0} x2={width * (40 / 256)} y2={height} stroke="#292724" strokeDasharray="2 2" />
        <line x1={width * 0.5} y1={0} x2={width * 0.5} y2={height} stroke="#292724" strokeDasharray="2 2" />
        <line x1={width * (250 / 256)} y1={0} x2={width * (250 / 256)} y2={height} stroke="#292724" strokeDasharray="2 2" />

        {bins.map((val, idx) => {
          const barH = (val / maxVal) * (height - 4);
          const x = idx * barW;
          const y = height - barH;
          const isDarkZone = idx / bins.length < 40 / 256;
          const isHighlightZone = idx / bins.length > 246 / 256;
          const fill = isHighlightZone ? "#E05A34" : isDarkZone ? "#8A84A8" : "#D4CFC4";
          return (
            <rect
              key={idx}
              x={x}
              y={y}
              width={Math.max(1, barW - 0.6)}
              height={Math.max(1, barH)}
              fill={fill}
              opacity={0.9}
            />
          );
        })}
      </svg>
    </div>
  );
}

"use client";

interface HistogramChartProps {
  bins: number[];
}

export function HistogramChart({ bins }: HistogramChartProps) {
  if (!bins || bins.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center rounded-lg border border-zinc-800 bg-surface-950 text-xs text-zinc-500">
        Histogram belum tersedia
      </div>
    );
  }

  const maxVal = Math.max(1, ...bins);
  const width = 320;
  const height = 96;
  const barW = width / bins.length;

  return (
    <div className="rounded-lg border border-zinc-800 bg-surface-950 p-3">
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
        <span>Histogram Luminansi</span>
        <span className="text-zinc-500">Gelap &larr; &rarr; Terang</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-24 w-full"
        role="img"
        aria-label="Histogram luminansi foto"
      >
        <line x1={width * 0.16} y1={0} x2={width * 0.16} y2={height} stroke="#27272a" strokeDasharray="2 2" />
        <line x1={width * 0.5} y1={0} x2={width * 0.5} y2={height} stroke="#27272a" strokeDasharray="2 2" />
        <line x1={width * 0.96} y1={0} x2={width * 0.96} y2={height} stroke="#27272a" strokeDasharray="2 2" />
        {bins.map((val, idx) => {
          const barH = (val / maxVal) * (height - 4);
          const x = idx * barW;
          const y = height - barH;
          const isDarkZone = idx / bins.length < 40 / 256;
          const isHighlightZone = idx / bins.length > 250 / 256;
          const fill = isHighlightZone ? "#fb923c" : isDarkZone ? "#818cf8" : "#d4d4d8";
          return (
            <rect
              key={idx}
              x={x}
              y={y}
              width={Math.max(1, barW - 0.5)}
              height={Math.max(1, barH)}
              fill={fill}
              opacity={0.85}
            />
          );
        })}
      </svg>
    </div>
  );
}

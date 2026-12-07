import Link from "next/link";
import { ArrowLeft, Cpu, Eye, Lock, Scale, ShieldCheck } from "lucide-react";

export default function EthicsPage() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-10 space-y-8">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-surface-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-surface-800 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke Picksel
        </Link>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
          100% Pemrosesan Lokal
        </span>
      </div>

      <header className="space-y-2">
        <h1 className="text-3xl font-semibold text-white">Tentang Picksel &amp; Etika AI</h1>
        <p className="text-sm leading-relaxed text-zinc-400">
          Picksel dirancang untuk membantu fotografer mempercepat seleksi tahap awal (first-pass
          culling) dari ratusan hingga ribuan foto tanpa mengambil alih kendali artistik manusia.
        </p>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-zinc-800 bg-surface-900 p-5 space-y-2">
          <div className="flex items-center gap-2 text-blue-400">
            <Cpu className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Bagaimana AI Bekerja</h2>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">
            Setiap foto diekstrak fitur visualnya secara lokal: ketajaman area subjek (Laplacian
            variance &amp; Tenengrad), statistik histogram luminansi (% highlight terpotong &gt;250
            dan % piksel gelap &lt;40), estimasi noise &amp; artefak JPEG, serta posisi subjek
            melalui deteksi wajah dan peta saliensi. Model machine learning multi-label (Random
            Forest / SVM dibandingkan terhadap baseline aturan) menghitung probabilitas untuk 5
            kategori: <strong>Blur</strong>, <strong>Tidak Center</strong>,{" "}
            <strong>Kualitas Buruk</strong>, <strong>Overexposed</strong>, dan{" "}
            <strong>Underexposed</strong>.
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-surface-900 p-5 space-y-2">
          <div className="flex items-center gap-2 text-emerald-400">
            <Lock className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Privasi &amp; Keamanan File</h2>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">
            Seluruh foto klien, thumbnail, metadata SQLite, dan inferensi model diproses sepenuhnya
            di komputer lokal Anda. <strong>Tidak ada foto yang dikirim ke server cloud atau pihak
            ketiga.</strong> Selain itu, Picksel bersifat non-destruktif: tombol <em>Tolak</em> hanya
            menandai status di basis data lokal dan tidak pernah menghapus file asli Anda.
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-surface-900 p-5 space-y-2">
          <div className="flex items-center gap-2 text-amber-400">
            <Eye className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Batasan &amp; Subjektivitas Artistik</h2>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">
            Detektor teknis tidak selalu memahami niat artistik fotografer. Foto bergaya{" "}
            <em>low-key</em> (gelap dramatis), <em>high-key</em>, bokeh ekstrem, atau komposisi{" "}
            <em>off-center</em> yang disengaja dapat ditandai oleh AI. Untuk mengatasinya, gunakan
            slider sensitivitas, ubah mode komposisi ke <strong>Rule of Thirds</strong> atau{" "}
            <strong>Bebas</strong>, atau gunakan tombol <em>Abaikan Flag</em> / <em>Pindah Grup</em>.
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-surface-900 p-5 space-y-2">
          <div className="flex items-center gap-2 text-purple-400">
            <Scale className="h-5 w-5" />
            <h2 className="text-base font-semibold text-white">Bias, Transparansi &amp; Human-in-the-Loop</h2>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">
            Performa deteksi dapat bervariasi di berbagai kondisi pencahayaan (terang vs gelap),
            latar belakang, serta keberadaan wajah. Oleh karena itu, Picksel selalu menampilkan
            penjelasan angka fitur di balik setiap flag, menyediakan skrip evaluasi subgrup
            (<code className="text-xs text-zinc-200">ml/ethics_eval.py</code>), dan memastikan{" "}
            <strong>keputusan fotografer selalu menimpa saran AI</strong>.
          </p>
        </div>
      </section>

      <div className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-surface-900 p-4 text-xs text-zinc-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <span>
          Semua metrik evaluasi model dalam laporan proyek dihitung langsung dari data uji real
          menggunakan skrip di folder <code className="text-zinc-200">ml/</code> tanpa angka
          fabrikasi.
        </span>
      </div>
    </main>
  );
}

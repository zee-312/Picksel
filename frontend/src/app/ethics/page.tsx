import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PickselLogo } from "@/components/PickselLogo";

export default function EthicsPage() {
  return (
    <div className="min-h-screen bg-paper-100 text-[#161513]">
      <header className="border-b border-paper-300 bg-paper-100">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-6">
          <Link href="/">
            <PickselLogo theme="light" size={28} />
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded border border-[#C8C2B6] bg-white px-3.5 py-1.5 text-xs font-medium text-[#161513] hover:bg-paper-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke Studio
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-12 space-y-10">
        <header className="space-y-3 border-b border-paper-300 pb-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-vermilion-700">
            TRANSPARANSI MODEL · PRIVASI · ETIKA AI
          </p>
          <h1 className="font-serif text-4xl leading-tight text-[#161513]">
            Cara kerja Picksel dan batas deteksi teknis.
          </h1>
          <p className="max-w-2xl text-[15px] leading-relaxed text-[#524E47]">
            Picksel membantu fotografer menyaring kesalahan teknis pada tahap seleksi awal. Semua
            penilaian bersifat saran dan selalu dapat Anda timpa.
          </p>
        </header>

        <section className="grid gap-6 md:grid-cols-2">
          <article className="rounded-lg border border-paper-300 bg-white p-6 space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6E6960]">
              01 / CARA KERJA MODEL
            </p>
            <h2 className="font-serif text-xl text-[#161513]">Fitur visual terukur</h2>
            <p className="text-sm leading-relaxed text-[#524E47]">
              Picksel menghitung ketajaman pada area subjek (Laplacian variance dan Tenengrad),
              distribusi luminansi 64-bin (% highlight &gt;250 dan % piksel gelap &lt;40), estimasi
              noise sensor, artefak blok JPEG 8×8, serta posisi subjek terhadap pusat dan Rule of
              Thirds. Pada mode Python FastAPI, fitur ini diprediksi oleh model multi-label terlatih
              (Random Forest / SVM). Pada mode Browser, fitur dihitung langsung secara lokal di
              perangkat Anda.
            </p>
          </article>

          <article className="rounded-lg border border-paper-300 bg-white p-6 space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6E6960]">
              02 / PRIVASI &amp; KEAMANAN FILE
            </p>
            <h2 className="font-serif text-xl text-[#161513]">Foto klien tetap di perangkat Anda</h2>
            <p className="text-sm leading-relaxed text-[#524E47]">
              Seluruh proses baca gambar, ekstraksi fitur, penyimpanan keputusan di IndexedDB atau
              SQLite lokal, hingga pembuatan ZIP berjalan lokal. Picksel tidak mengirim foto ke API
              pihak ketiga. Menandai foto sebagai Tolak tidak pernah menghapus file asli.
            </p>
          </article>

          <article className="rounded-lg border border-paper-300 bg-white p-6 space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6E6960]">
              03 / BATASAN &amp; NIAT ARTISTIK
            </p>
            <h2 className="font-serif text-xl text-[#161513]">Teknis bukan ukuran estetika</h2>
            <p className="text-sm leading-relaxed text-[#524E47]">
              Foto bergaya <em>low-key</em>, <em>high-key</em>, bokeh dangkal, atau komposisi
              asimetris yang disengaja dapat memicu flag Underexposed, Blur, atau Tidak Center. Anda
              dapat mengubah mode komposisi ke <strong>Rule of Thirds</strong> atau{" "}
              <strong>Bebas</strong>, menggeser ambang sensitivitas, atau menggunakan tombol{" "}
              <em>Abaikan Flag</em> kapan saja.
            </p>
          </article>

          <article className="rounded-lg border border-paper-300 bg-white p-6 space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6E6960]">
              04 / BIAS &amp; INTEGRITAS METRIK
            </p>
            <h2 className="font-serif text-xl text-[#161513]">Evaluasi subgrup &amp; kendali manusia</h2>
            <p className="text-sm leading-relaxed text-[#524E47]">
              Performa deteksi dapat berbeda pada adegan terang vs gelap atau foto berwajah vs tanpa
              wajah. Proyek ini menyediakan skrip <code>ml/ethics_eval.py</code> untuk mengukur
              selisih akurasi antar-subgrup secara jujur pada data uji real tanpa angka fabrikasi.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}

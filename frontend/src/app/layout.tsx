import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Picksel — Seleksi Foto Berbantuan AI",
  description:
    "Aplikasi seleksi foto lokal berbantuan AI untuk fotografer profesional. Keputusan akhir selalu di tangan pengguna.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="dark">
      <body className="min-h-screen bg-surface-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}

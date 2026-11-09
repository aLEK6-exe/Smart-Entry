import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Smart Entry",
  description: "Entradas para eventos con escáner sin conexión.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}

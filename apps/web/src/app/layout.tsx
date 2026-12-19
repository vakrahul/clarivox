import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Clarivox | Verifiable AI Voice Interviewing",
  description:
    "Structured, natural first-round AI voice interviews with real-time disruption recovery and verbatim-verified hiring evaluations.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body className="min-h-screen bg-[#F7F7F5] text-[#171918] antialiased selection:bg-[#254EDB]/15 selection:text-[#171918]">
        {children}
      </body>
    </html>
  );
}

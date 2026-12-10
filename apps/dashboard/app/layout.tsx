import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { AppToaster } from "@/components/app-toaster";
import { GlobalApiLoader } from "@/features/loading/global-api-loader";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Dark Horse Force | Admin",
  description: "Dark Horse Safety admin platform",
  icons: {
    icon: [{ url: "/brand/logo.png", type: "image/png" }],
    shortcut: "/brand/logo.png",
    apple: "/brand/logo.png",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-dvh antialiased`}>
      <body className="h-dvh bg-background font-sans text-foreground">
        {children}
        <GlobalApiLoader />
        <AppToaster />
      </body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import "./globals.css";

const sans = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
});

export const metadata: Metadata = {
  title: "Gửi thông báo Zalo",
  description: "Phòng khám sản phụ khoa Màu Hồng",
  applicationName: "Màu Hồng",
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: "Màu Hồng",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f5",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi">
      <body className={`${sans.variable} font-sans antialiased`}>{children}</body>
    </html>
  );
}

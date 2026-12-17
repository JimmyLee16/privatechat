import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { Toast } from "@/components/ui/Toast";
import "./globals.css";

const nunito = Nunito({
  variable: "--font-nunito",
  subsets: ["latin", "vietnamese"],
});

export const metadata: Metadata = {
  applicationName: "PrivateChat",
  title: {
    default: "PrivateChat",
    template: "%s · PrivateChat",
  },
  description: "Chat gia đình mã hoá đầu-cuối — riêng tư, thân thiện",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "PrivateChat",
  },
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FBFAFE" },
    { media: "(prefers-color-scheme: dark)", color: "#14121C" },
  ],
};

// Tránh flash sai theme: set .dark theo system trước khi paint
// + áp cỡ chữ đã lưu (pc-font → --font-scale) cho mọi route, không chỉ /settings
const themeScript = `(function(){try{var d=matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d)}catch(e){document.documentElement.classList.add("dark")}try{var f=localStorage.getItem("pc-font");var m={sm:"0.9",md:"1",lg:"1.15",xl:"1.3"};if(f&&m[f]){document.documentElement.style.setProperty("--font-scale",m[f])}}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={`${nunito.variable} h-full`} suppressHydrationWarning>
      <body className="h-full font-sans antialiased select-none overscroll-none">
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {children}
        <ServiceWorkerRegister />
        <Toast />
      </body>
    </html>
  );
}

export const metadata = {
  title: 'Artist Profile Thailand Hub',
  description: 'ศูนย์รวมโปรไฟล์ศิลปินไทย ค้นหาและติดตามศิลปินที่คุณชื่นชอบ',
  manifest: '/manifest.json',
  icons: {
    icon: '/favicon.png',
    apple: '/icons/apple-touch-icon.png',
  },
};

export const viewport = {
  themeColor: '#8a1fd6',
};

export default function RootLayout({ children }) {
  return (
    <html lang="th">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `if ('serviceWorker' in navigator) {
              window.addEventListener('load', function () {
                navigator.serviceWorker.register('/sw.js');
              });
            }`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}

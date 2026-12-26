// Only MYLA's own pages may frame the app (document previews do), browsers must
// not guess file types, and full page addresses are not sent to other sites.
const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ['**'],
  serverExternalPackages: ['pdf-lib', '@pdf-lib/fontkit'],
  // The fonts that documents are drawn with are read from disk, so they must ship with the server.
  outputFileTracingIncludes: { '/**': ['./src/app/fonts/document-*.ttf'] },
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};
export default nextConfig;

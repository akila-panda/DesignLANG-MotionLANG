/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'openclaw.ai' },
      { protocol: 'https', hostname: '**' },
    ],
  },
};
export default nextConfig;

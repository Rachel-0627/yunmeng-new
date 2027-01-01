import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: '2mb' } }, // XLSX 文件仍由 action 严格限制 1MB，预留 multipart 开销
  // 已取消的会员等级页面，旧链接不报 404
  redirects: async () => [
    { source: '/dashboard/:old(partner|account/upgrade)', destination: '/dashboard/account', permanent: false },
    { source: '/ops-2f8a/tiers', destination: '/ops-2f8a/prices', permanent: false },
  ],
};

export default nextConfig;

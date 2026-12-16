import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: '2mb' } }, // XLSX 文件仍由 action 严格限制 1MB，预留 multipart 开销
};

export default nextConfig;
